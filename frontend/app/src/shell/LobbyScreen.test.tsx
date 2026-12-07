import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp, type RenderedApp } from '../test/appHarness';
import { seedSession } from '../test/helpers';

interface FakePlayer {
    connectionId: string;
    color: string;
}

const fakeHub = vi.hoisted(() => {
    const config = {
        joinError: null as Error | null,
        startMatchError: null as Error | null,
        players: null as FakePlayer[] | null,
        addAiError: null as Error | null,
        /** Echo MatchStarted on startMatch, like the server does. */
        emitMatchStarted: false,
    };
    const instances: FakeHub[] = [];

    class FakeHub {
        hubUrl: string;
        startCalls = 0;
        stopCalls = 0;
        joins: { roomId: string; color: string; mode: string }[] = [];
        leaves: { roomId: string; champId: string }[] = [];
        starts: { roomId: string; champId: string }[] = [];
        aiRequests: string[] = [];
        offEvents: string[] = [];
        handlers = new Map<string, Set<(payload: unknown) => void>>();

        constructor(hubUrl: string) {
            this.hubUrl = hubUrl;
            instances.push(this);
        }

        async start(): Promise<void> {
            this.startCalls += 1;
        }

        async stop(): Promise<void> {
            this.stopCalls += 1;
        }

        async joinRoom(roomId: string, color: string, mode: string) {
            this.joins.push({ roomId, color, mode });
            if (config.joinError) throw config.joinError;
            return {
                connectionId: 'conn-me',
                roomId,
                championshipId: 'champ-1',
                mode,
                players: config.players ?? [{ connectionId: 'conn-me', color }],
                randomBarrelPositions: [],
                roomCreatedAt: 1_700_000_000_000,
            };
        }

        async addAiOpponents(roomId: string): Promise<string[]> {
            this.aiRequests.push(roomId);
            if (config.addAiError) throw config.addAiError;
            return ['green', 'red', 'dark'];
        }

        async leaveRoom(roomId: string, champId: string): Promise<void> {
            this.leaves.push({ roomId, champId: champId ?? '' });
        }

        async startMatch(roomId: string, champId: string): Promise<void> {
            this.starts.push({ roomId, champId: champId ?? '' });
            if (config.startMatchError) throw config.startMatchError;
            if (config.emitMatchStarted)
                this.emit('MatchStarted', { roomId, mode: 'single' });
        }

        on(event: string, handler: (payload: unknown) => void): void {
            if (!this.handlers.has(event)) this.handlers.set(event, new Set());
            this.handlers.get(event)?.add(handler);
        }

        off(event: string, handler: (payload: unknown) => void): void {
            this.offEvents.push(event);
            this.handlers.get(event)?.delete(handler);
        }

        // Typed wrappers LobbyHubConnection exposes; they delegate to on/off so
        // the subscription bookkeeping below stays observable.
        onPlayerJoined(cb: (payload: unknown) => void): void {
            this.on('PlayerJoined', cb);
        }

        offPlayerJoined(cb: (payload: unknown) => void): void {
            this.off('PlayerJoined', cb);
        }

        onPlayerLeft(cb: (payload: unknown) => void): void {
            this.on('PlayerLeft', cb);
        }

        offPlayerLeft(cb: (payload: unknown) => void): void {
            this.off('PlayerLeft', cb);
        }

        onMatchStarted(cb: (payload: unknown) => void): void {
            this.on('MatchStarted', cb);
        }

        offMatchStarted(cb: (payload: unknown) => void): void {
            this.off('MatchStarted', cb);
        }

        emit(event: string, payload: unknown): void {
            this.handlers.get(event)?.forEach((handler) => handler(payload));
        }
    }

    return { config, instances, FakeHub };
});

vi.mock('../net/LobbyHubConnection', () => ({
    LobbyHubConnection: fakeHub.FakeHub,
}));
vi.mock('../auth/api', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../auth/api')>()),
    createGameTicket: vi.fn(async () => 'ticket-1'),
}));

function hub(): (typeof fakeHub)['instances'][number] {
    return fakeHub.instances[fakeHub.instances.length - 1];
}

async function joinDefaultRoom(app: RenderedApp) {
    await app.user.click(app.screen.getByRole('button', { name: 'Join' }));
    return app.screen.findByRole('heading', { name: 'Room: local-dev-room' });
}

describe('LobbyScreen', () => {
    beforeEach(() => {
        seedSession();
        fakeHub.instances.length = 0;
        fakeHub.config.joinError = null;
        fakeHub.config.startMatchError = null;
        fakeHub.config.players = null;
        fakeHub.config.addAiError = null;
        fakeHub.config.emitMatchStarted = false;
    });

    it('local play starts a CPU match from a color and mode pick', async () => {
        fakeHub.config.emitMatchStarted = true;
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Local Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Local play' });
        // No room to type: it is private.
        expect(app.screen.queryByLabelText(/^Room ID/)).toBeNull();

        await app.user.click(
            app.screen.getByRole('combobox', { name: 'Tank color' }),
        );
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Red' }),
        );
        await app.user.click(
            app.screen.getByRole('combobox', { name: 'Game mode' }),
        );
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Championship' }),
        );

        const original = window.location;
        const fakeLocation = { ...original, href: '' };
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: fakeLocation,
        });
        try {
            await app.user.click(
                app.screen.getByRole('button', { name: 'Play' }),
            );
            await vi.waitFor(() => expect(fakeLocation.href).not.toBe(''));

            const [join] = hub().joins;
            expect(join.roomId).toMatch(/^cpu-/);
            expect(join).toMatchObject({
                color: 'red',
                mode: 'championship',
            });
            expect(hub().aiRequests).toEqual([join.roomId]);
            expect(hub().starts).toEqual([
                { roomId: join.roomId, champId: 'champ-1' },
            ]);

            // The game must open the CPU room with the picked color.
            const url = new URL(fakeLocation.href);
            expect(url.searchParams.get('roomId')).toBe(join.roomId);
            expect(url.searchParams.get('color')).toBe('red');
            expect(url.searchParams.get('mode')).toBe('championship');
            expect(url.searchParams.get('champId')).toBe('champ-1');
        } finally {
            Object.defineProperty(window, 'location', {
                configurable: true,
                value: original,
            });
        }
    });

    it('local play leaves the room when the CPU tanks cannot be added', async () => {
        fakeHub.config.addAiError = new Error('nope');
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Local Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Local play' });

        await app.user.click(app.screen.getByRole('button', { name: 'Play' }));

        expect(
            await app.screen.findByText('Failed to join: nope'),
        ).toBeInTheDocument();
        expect(hub().leaves).toHaveLength(1);
        expect(hub().stopCalls).toBe(1);
        expect(hub().starts).toEqual([]);
        expect(app.screen.getByRole('button', { name: 'Play' })).toBeEnabled();
    });

    it('online lobby has no CPU option', async () => {
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await joinDefaultRoom(app);

        expect(hub().aiRequests).toEqual([]);
        expect(app.screen.queryByRole('checkbox')).toBeNull();
    });

    it('joins the default room and marks me in the player list', async () => {
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });

        await joinDefaultRoom(app);

        expect(hub().hubUrl).toBe('http://localhost:8080/hubs/game');
        expect(hub().startCalls).toBe(1);
        expect(hub().joins).toEqual([
            { roomId: 'local-dev-room', color: 'blue', mode: 'single' },
        ]);
        expect(app.screen.getByText('Blue')).toBeInTheDocument();
        expect(app.screen.getByText('you')).toBeInTheDocument();
        expect(app.screen.queryByRole('button', { name: 'Join' })).toBeNull();
    });

    it('joins a custom room with the picked tank color', async () => {
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });

        await app.user.clear(app.screen.getByLabelText(/^Room ID/));
        await app.user.type(app.screen.getByLabelText(/^Room ID/), 'squad-42');
        await app.user.click(
            app.screen.getByRole('combobox', { name: 'Tank color' }),
        );
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Red' }),
        );

        await app.user.click(app.screen.getByRole('button', { name: 'Join' }));

        expect(
            await app.screen.findByRole('heading', {
                name: 'Room: squad-42',
            }),
        ).toBeInTheDocument();
        expect(hub().joins).toEqual([
            { roomId: 'squad-42', color: 'red', mode: 'single' },
        ]);
        expect(app.screen.getByText('Red')).toBeInTheDocument();
        expect(app.screen.getByText('you')).toBeInTheDocument();
    });

    it('shows players as the hub reports them joining and leaving', async () => {
        fakeHub.config.players = [{ connectionId: 'conn-me', color: 'blue' }];
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });
        await joinDefaultRoom(app);

        await app.act(async () => {
            hub().emit('PlayerJoined', {
                connectionId: 'conn-other',
                color: 'green',
            });
        });
        expect(await app.screen.findByText('Green')).toBeInTheDocument();

        // The same connection reporting twice must not duplicate the row.
        await app.act(async () => {
            hub().emit('PlayerJoined', {
                connectionId: 'conn-other',
                color: 'green',
            });
        });
        expect(app.screen.getAllByText('Green')).toHaveLength(1);

        await app.act(async () => {
            hub().emit('PlayerLeft', { connectionId: 'conn-other' });
        });
        expect(app.screen.queryByText('Green')).toBeNull();
        expect(app.screen.getByText('Blue')).toBeInTheDocument();
    });

    it('surfaces a hub failure and stays on the join form', async () => {
        fakeHub.config.joinError = new Error('roomId is required');
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });

        await app.user.click(app.screen.getByRole('button', { name: 'Join' }));

        expect(
            await app.screen.findByText('Failed to join: roomId is required'),
        ).toBeInTheDocument();
        expect(
            app.screen.getByRole('heading', { name: 'Ready to roll?' }),
        ).toBeInTheDocument();
        expect(app.screen.getByRole('button', { name: 'Join' })).toBeEnabled();
    });

    it('leaves the room and tears the connection down', async () => {
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });
        await joinDefaultRoom(app);

        await app.user.click(
            app.screen.getByRole('button', { name: 'Leave room' }),
        );

        expect(
            await app.screen.findByRole('heading', {
                name: 'Ready to roll?',
            }),
        ).toBeInTheDocument();
        expect(hub().leaves).toEqual([
            { roomId: 'local-dev-room', champId: 'champ-1' },
        ]);
        expect(hub().stopCalls).toBe(1);
        expect(hub().offEvents.sort()).toEqual([
            'MatchStarted',
            'PlayerJoined',
            'PlayerLeft',
        ]);
        // The join form is back, and its color select also reads "Blue", so
        // assert on the "you" marker that only the player list renders.
        expect(app.screen.queryByText('you')).toBeNull();
    });

    it('starts the match through the hub', async () => {
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });
        await joinDefaultRoom(app);

        await app.user.click(
            app.screen.getByRole('button', { name: 'Start Game' }),
        );

        await vi.waitFor(() =>
            expect(hub().starts).toEqual([
                { roomId: 'local-dev-room', champId: 'champ-1' },
            ]),
        );
        expect(app.screen.queryByText('Failed to start game')).toBeNull();
    });

    it('reports a failed match start', async () => {
        fakeHub.config.startMatchError = new Error('not allowed');
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });
        await joinDefaultRoom(app);

        await app.user.click(
            app.screen.getByRole('button', { name: 'Start Game' }),
        );

        expect(
            await app.screen.findByText('Failed to start game'),
        ).toBeInTheDocument();
    });

    it('joins in championship mode and forwards the championship id', async () => {
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });

        await app.user.click(app.screen.getByLabelText('Game mode'));
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Championship' }),
        );
        await app.user.click(app.screen.getByRole('button', { name: 'Join' }));
        expect(
            await app.screen.findByRole('heading', {
                name: 'Room: local-dev-room',
            }),
        ).toBeInTheDocument();

        await app.user.click(
            app.screen.getByRole('button', { name: 'Start Game' }),
        );

        await vi.waitFor(() =>
            expect(hub().starts).toEqual([
                { roomId: 'local-dev-room', champId: 'champ-1' },
            ]),
        );
        expect(hub().joins).toEqual([
            { roomId: 'local-dev-room', color: 'blue', mode: 'championship' },
        ]);
        expect(app.screen.getByText(/Championship/)).toBeInTheDocument();
    });

    it('prefills mode, room and color from the query string', async () => {
        window.history.pushState(
            {},
            '',
            '/?roomId=query-room&color=red&mode=championship',
        );
        try {
            const app = await renderApp();
            await app.user.click(
                app.screen.getByRole('button', { name: 'Online Play' }),
            );
            await app.screen.findByRole('heading', { name: 'Ready to roll?' });

            await app.user.click(
                app.screen.getByRole('button', { name: 'Join' }),
            );
            expect(
                await app.screen.findByRole('heading', {
                    name: 'Room: query-room',
                }),
            ).toBeInTheDocument();
            expect(hub().joins).toEqual([
                { roomId: 'query-room', color: 'red', mode: 'championship' },
            ]);
            expect(app.screen.getByText('Red')).toBeInTheDocument();
        } finally {
            window.history.pushState({}, '', '/');
        }
    });

    it('keeps one row per tank color when a duplicate seat joins', async () => {
        fakeHub.config.players = [
            { connectionId: 'conn-me', color: 'blue' },
            { connectionId: 'conn-other', color: 'blue' },
        ];
        const app = await renderApp();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });
        await joinDefaultRoom(app);

        expect(app.screen.getAllByText('Blue')).toHaveLength(1);
        expect(app.screen.getAllByText('you')).toHaveLength(1);
        expect(app.screen.getByText('you')).toBeInTheDocument();
    });
});
