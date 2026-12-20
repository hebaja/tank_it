/**
 * Game-side session. The game runs on a different origin than the lobby, so it
 * cannot read the lobby's tokens: the lobby passes a single-use `ticket` in the
 * redirect URL, which is exchanged here for the game's own JWT pair. The pair
 * lives in sessionStorage so a reload of this tab keeps working.
 */

export interface GameSession {
    accessToken: string;
    accessTokenExpiresAt: string;
    refreshToken: string;
    userId: string;
    username: string;
    isGuest?: boolean;
}

const STORAGE_KEY = 'tankit.game.session';
/** Refresh slightly before expiry so a (re)connect never races it. */
const EXPIRY_SKEW_MS = 30_000;

const DEFAULT_HUB_URL =
    import.meta.env.VITE_HUB_URL ?? 'http://localhost:8080/hubs/game';

/**
 * Backend origin. Defaults to the hub URL without its `/hubs/...` path, so the
 * same-origin production build (`/hubs/game`) calls `/api/...`.
 */
export function resolveApiBase(
    configured: string | undefined = import.meta.env.VITE_API_URL,
    hubUrl: string = DEFAULT_HUB_URL,
): string {
    if (configured) return configured.replace(/\/+$/, '');
    return hubUrl.replace(/\/hubs\/.*$/, '').replace(/\/+$/, '');
}

export interface GameAuthDeps {
    fetch: typeof fetch;
    storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
    apiBase: string;
    now: () => number;
}

function defaultStorage(): GameAuthDeps['storage'] {
    try {
        return window.sessionStorage;
    } catch {
        return null;
    }
}

function defaultDeps(): GameAuthDeps {
    return {
        fetch: (...args) => fetch(...args),
        storage: defaultStorage(),
        apiBase: resolveApiBase(),
        now: () => Date.now(),
    };
}

export class GameAuth {
    private session: GameSession | null = null;
    private ready: Promise<GameSession | null> | null = null;
    private refreshing: Promise<GameSession> | null = null;

    constructor(
        private readonly ticket: string | undefined,
        private readonly deps: GameAuthDeps = defaultDeps(),
    ) {}

    /** Exchanges the ticket (once) or restores the stored session. */
    init(): Promise<GameSession | null> {
        if (!this.ready) this.ready = this.boot();
        return this.ready;
    }

    getSession(): GameSession | null {
        return this.session;
    }

    /** Token for SignalR's accessTokenFactory; refreshes when near expiry. */
    async getAccessToken(): Promise<string> {
        const current = await this.init();
        if (!current)
            throw new Error('No game session: open the game from the lobby.');
        if (!this.isExpiringSoon(current)) return current.accessToken;

        if (!this.refreshing) {
            this.refreshing = this.post('/api/auth/refresh', {
                refreshToken: current.refreshToken,
            })
                .then((fresh) => this.save(fresh))
                .catch((err) => {
                    this.clear();
                    throw err;
                })
                .finally(() => {
                    this.refreshing = null;
                });
        }
        return (await this.refreshing).accessToken;
    }

    private async boot(): Promise<GameSession | null> {
        if (this.ticket) {
            try {
                return this.save(
                    await this.post('/api/auth/game-ticket/exchange', {
                        code: this.ticket,
                    }),
                );
            } catch (err) {
                // A consumed/expired ticket (e.g. reload before the URL was
                // cleaned) falls back to the stored session below.
                console.warn('[GameAuth] ticket exchange failed', err);
            }
        }
        this.session = this.load();
        return this.session;
    }

    private isExpiringSoon(session: GameSession): boolean {
        const expiresAt = Date.parse(session.accessTokenExpiresAt);
        if (Number.isNaN(expiresAt)) return true;
        return expiresAt - this.deps.now() <= EXPIRY_SKEW_MS;
    }

    private async post(path: string, body: unknown): Promise<GameSession> {
        const res = await this.deps.fetch(`${this.deps.apiBase}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!res.ok) throw new Error(`${path} failed (${res.status})`);
        return (await res.json()) as GameSession;
    }

    private save(session: GameSession): GameSession {
        this.session = session;
        try {
            this.deps.storage?.setItem(STORAGE_KEY, JSON.stringify(session));
        } catch {
            // Storage unavailable — the session just won't survive a reload.
        }
        return session;
    }

    private load(): GameSession | null {
        try {
            const raw = this.deps.storage?.getItem(STORAGE_KEY);
            if (!raw) return null;
            const parsed = JSON.parse(raw) as GameSession;
            return parsed?.accessToken && parsed?.refreshToken ? parsed : null;
        } catch {
            return null;
        }
    }

    private clear(): void {
        this.session = null;
        this.ready = Promise.resolve(null);
        try {
            this.deps.storage?.removeItem(STORAGE_KEY);
        } catch {
            // Nothing to clean up.
        }
    }
}

/**
 * Removes the single-use ticket from the address bar so it does not linger in
 * history or get re-sent on reload.
 */
export function stripTicketFromUrl(): void {
    try {
        const url = new URL(window.location.href);
        if (
            !url.searchParams.has('ticket') &&
            !url.searchParams.has('seatTransferToken')
        )
            return;
        url.searchParams.delete('ticket');
        url.searchParams.delete('seatTransferToken');
        window.history.replaceState(window.history.state, '', url.toString());
    } catch {
        // Non-browser environment.
    }
}
