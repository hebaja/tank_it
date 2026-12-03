import { describe, expect, it, vi } from 'vitest';
import {
    GameAuth,
    resolveApiBase,
    type GameAuthDeps,
    type GameSession,
} from './gameAuth';

const NOW = Date.parse('2026-12-02T12:00:00Z');

function session(overrides: Partial<GameSession> = {}): GameSession {
    return {
        accessToken: 'access',
        accessTokenExpiresAt: new Date(NOW + 15 * 60_000).toISOString(),
        refreshToken: 'refresh',
        userId: 'user-1',
        username: 'brave_red_otter',
        isGuest: true,
        ...overrides,
    };
}

function memoryStorage(initial: Record<string, string> = {}) {
    const data = new Map(Object.entries(initial));
    return {
        data,
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => void data.set(key, value),
        removeItem: (key: string) => void data.delete(key),
    };
}

function jsonResponse(body: unknown, status = 200) {
    return {
        ok: status >= 200 && status < 300,
        status,
        json: async () => body,
    } as Response;
}

function deps(overrides: Partial<GameAuthDeps> = {}): GameAuthDeps {
    return {
        fetch: vi.fn(),
        storage: memoryStorage(),
        apiBase: 'http://api.test',
        now: () => NOW,
        ...overrides,
    };
}

describe('resolveApiBase', () => {
    it('prefers the configured API URL', () => {
        expect(resolveApiBase('http://api.test/', '/hubs/game')).toBe(
            'http://api.test',
        );
    });

    it('derives the backend origin from the hub URL', () => {
        expect(
            resolveApiBase(undefined, 'http://localhost:8080/hubs/game'),
        ).toBe('http://localhost:8080');
        expect(resolveApiBase(undefined, '/hubs/game')).toBe('');
    });
});

describe('GameAuth', () => {
    it('exchanges the lobby ticket once and stores the session', async () => {
        const fetchMock = vi.fn(async () => jsonResponse(session()));
        const storage = memoryStorage();
        const auth = new GameAuth(
            'ticket-1',
            deps({ fetch: fetchMock, storage }),
        );

        expect(await auth.getAccessToken()).toBe('access');
        expect(await auth.getAccessToken()).toBe('access');

        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(
            'http://api.test/api/auth/game-ticket/exchange',
            expect.objectContaining({
                body: JSON.stringify({ code: 'ticket-1' }),
            }),
        );
        expect(JSON.parse(storage.data.get('tankit.game.session')!)).toEqual(
            session(),
        );
    });

    it('falls back to the stored session when the ticket was already used', async () => {
        const fetchMock = vi.fn(async () =>
            jsonResponse({ error: 'used' }, 401),
        );
        const storage = memoryStorage({
            'tankit.game.session': JSON.stringify(
                session({ accessToken: 'stored' }),
            ),
        });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const auth = new GameAuth(
            'ticket-1',
            deps({ fetch: fetchMock, storage }),
        );

        expect(await auth.getAccessToken()).toBe('stored');
        warn.mockRestore();
    });

    it('refreshes an expiring token exactly once for concurrent callers', async () => {
        const fetchMock = vi.fn(async () =>
            jsonResponse(
                session({
                    accessToken: 'rotated',
                    refreshToken: 'rotated-refresh',
                }),
            ),
        );
        const storage = memoryStorage({
            'tankit.game.session': JSON.stringify(
                session({
                    accessTokenExpiresAt: new Date(NOW + 5_000).toISOString(),
                }),
            ),
        });
        const auth = new GameAuth(
            undefined,
            deps({ fetch: fetchMock, storage }),
        );

        const tokens = await Promise.all([
            auth.getAccessToken(),
            auth.getAccessToken(),
        ]);

        expect(tokens).toEqual(['rotated', 'rotated']);
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(
            'http://api.test/api/auth/refresh',
            expect.objectContaining({
                body: JSON.stringify({ refreshToken: 'refresh' }),
            }),
        );
    });

    it('fails clearly without a ticket or stored session', async () => {
        const auth = new GameAuth(undefined, deps());

        await expect(auth.getAccessToken()).rejects.toThrow(
            /open the game from the lobby/,
        );
    });
});
