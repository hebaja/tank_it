import { beforeEach, describe, expect, it, vi } from 'vitest';
import type {
    LobbyPayload,
    RoomAvailabilityPayload,
    RoomSummary,
} from '../net/contracts';
import { renderApp, type RenderedApp } from '../test/appHarness';
import {
    jsonResponse,
    page,
    requestBody,
    seedSession,
    stubFetch,
    type FetchStub,
} from '../test/helpers';

const ME = '11111111-2222-3333-4444-555555555555';
const ANA = 'aaaaaaaa-0000-0000-0000-000000000000';

const fakeHub = vi.hoisted(() => {
    const BOT_USER_ID = '00000000-0000-0000-0000-000000000000';
    const config = {
        joinError: null as Error | null,
        startMatchError: null as Error | null,
        readyError: null as Error | null,
        addAiError: null as Error | null,
        /** Echo MatchStarted on startMatch, like the server does. */
        emitMatchStarted: false,
        availability: null as
            ((roomId: string) => RoomAvailabilityPayload) | null,
        /** Lobby the join returns; defaults to me alone, hosting. */
        lobby: null as
            ((roomId: string, color: string, mode: string) => unknown) | null,
    };
    const instances: FakeHub[] = [];

    class FakeHub {
        hubUrl: string;
        startCalls = 0;
        stopCalls = 0;
        joins: { roomId: string; color: string; mode: string }[] = [];
        leaves: { roomId: string; champId: string }[] = [];
        starts: { roomId: string; champId: string }[] = [];
        readies: { roomId: string; ready: boolean }[] = [];
        aiRequests: string[] = [];
        offEvents: string[] = [];
        handlers = new Map<string, Set<(payload: unknown) => void>>();
        /** Lobby as the last join returned it; AI seats edit it and broadcast LobbyUpdated. */
        lobby: LobbyPayload | null = null;
        botAdds: string[] = [];
        botRemoves: string[] = [];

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

        async getRoomAvailability(
            roomId: string,
        ): Promise<RoomAvailabilityPayload> {
            return (
                config.availability?.(roomId) ?? {
                    roomId,
                    isStarted: false,
                    isFull: false,
                    availableColors: ['blue', 'green', 'red', 'dark'],
                }
            );
        }

        async joinRoom(roomId: string, color: string, mode: string) {
            this.joins.push({ roomId, color, mode });
            if (config.joinError) throw config.joinError;
            const status = {
                connectionId: 'conn-me',
                roomId,
                championshipId: 'champ-1',
                mode,
                players: [{ connectionId: 'conn-me', color, userId: ME }],
                randomBarrelPositions: [],
                roomCreatedAt: 1_700_000_000_000,
                lobby: config.lobby?.(roomId, color, mode) ?? {
                    roomId,
                    mode,
                    hostUserId: ME,
                    minPlayers: 2,
                    maxPlayers: 4,
                    started: false,
                    players: [
                        {
                            userId: ME,
                            username: 'gabriel',
                            color,
                            ready: false,
                        },
                    ],
                },
            };
            this.lobby = status.lobby as LobbyPayload;
            return status;
        }

        async addBot(roomId: string, color: string) {
            this.botAdds.push(color);
            if (this.lobby)
                this.lobby = {
                    ...this.lobby,
                    players: [
                        ...this.lobby.players,
                        {
                            userId: BOT_USER_ID,
                            username: 'Tank AI',
                            color,
                            ready: true,
                            isAi: true,
                        },
                    ],
                };
            this.emit('LobbyUpdated', this.lobby);
            return { roomId, players: [] };
        }

        async removeBot(roomId: string, color: string) {
            this.botRemoves.push(color);
            if (this.lobby)
                this.lobby = {
                    ...this.lobby,
                    players: this.lobby.players.filter(
                        (p) => !(p.isAi && p.color === color),
                    ),
                };
            this.emit('LobbyUpdated', this.lobby);
            return { roomId, players: [] };
        }

        async leaveRoom(roomId: string, champId: string): Promise<void> {
            this.leaves.push({ roomId, champId: champId ?? '' });
        }

        async startMatch(roomId: string, champId: string): Promise<void> {
            this.starts.push({ roomId, champId: champId ?? '' });
            if (config.startMatchError) throw config.startMatchError;
            if (config.emitMatchStarted)
                this.emit('MatchStarted', { roomId, championshipId: champId });
        }

        async prepareSeatTransfer(roomId: string): Promise<string> {
            return `seat-${roomId}`;
        }

        async addAiOpponents(roomId: string): Promise<string[]> {
            this.aiRequests.push(roomId);
            if (config.addAiError) throw config.addAiError;
            return ['green', 'red', 'dark'];
        }

        async setReady(roomId: string, ready: boolean): Promise<void> {
            this.readies.push({ roomId, ready });
            if (config.readyError) throw config.readyError;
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
        onLobbyUpdated(cb: (payload: unknown) => void): void {
            this.on('LobbyUpdated', cb);
        }

        offLobbyUpdated(cb: (payload: unknown) => void): void {
            this.off('LobbyUpdated', cb);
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

    return { config, instances, FakeHub, BOT_USER_ID };
});

const BOT_USER_ID = fakeHub.BOT_USER_ID;

vi.mock('../net/LobbyHubConnection', () => ({
    LobbyHubConnection: fakeHub.FakeHub,
}));

function hub(): (typeof fakeHub)['instances'][number] {
    return fakeHub.instances[fakeHub.instances.length - 1];
}

function room(overrides: Partial<RoomSummary> = {}): RoomSummary {
    return {
        roomId: 'ABC123',
        mode: 'single',
        hostUsername: 'ana',
        playerCount: 1,
        maxPlayers: 4,
        takenColors: ['green'],
        createdAt: 1_700_000_000_000,
        ...overrides,
    };
}

/** Me plus Ana, with the given host and ready flags. */
function twoPlayerLobby(
    host: string,
    ready: { me: boolean; ana: boolean },
): (roomId: string, color: string, mode: string) => LobbyPayload {
    return (roomId, color, mode) => ({
        roomId,
        mode: mode as LobbyPayload['mode'],
        hostUserId: host,
        minPlayers: 2,
        maxPlayers: 4,
        started: false,
        players: [
            { userId: ANA, username: 'ana', color: 'green', ready: ready.ana },
            { userId: ME, username: 'gabriel', color, ready: ready.me },
        ],
    });
}

let openRooms: RoomSummary[] = [];
let fetchMock: FetchStub;

async function openLobby(): Promise<RenderedApp> {
    const app = await renderApp();
    await app.user.click(
        page(app.screen).getByRole('button', { name: 'Online Play' }),
    );
    await app.screen.findByRole('heading', { name: 'Ready to roll?' });
    return app;
}

async function prepareRoomCode(app: RenderedApp, code: string) {
    await app.user.type(app.screen.getByLabelText(/^Room ID/), code);
    await app.user.click(
        app.screen.getByRole('button', { name: 'Check room' }),
    );
    await app.screen.findByRole('combobox', { name: 'Available tank color' });
}

async function joinByCode(app: RenderedApp, code: string) {
    await prepareRoomCode(app, code);
    await app.user.click(app.screen.getByRole('button', { name: 'Join' }));
    return app.screen.findByRole('heading', { name: `Room: ${code}` });
}

describe('LobbyScreen', () => {
    beforeEach(() => {
        seedSession();
        fakeHub.instances.length = 0;
        fakeHub.config.joinError = null;
        fakeHub.config.startMatchError = null;
        fakeHub.config.readyError = null;
        fakeHub.config.addAiError = null;
        fakeHub.config.emitMatchStarted = false;
        fakeHub.config.availability = null;
        fakeHub.config.lobby = null;
        openRooms = [];
        fetchMock = stubFetch((url, init) => {
            if (url.endsWith('/api/rooms') && init?.method === 'POST')
                return jsonResponse(
                    room({
                        roomId: 'NEW777',
                        mode: (requestBody([url, init]) as { mode: string })
                            .mode as RoomSummary['mode'],
                        hostUsername: 'gabriel',
                        playerCount: 0,
                        takenColors: [],
                    }),
                    201,
                );
            if (url.endsWith('/api/rooms')) return jsonResponse(openRooms);
            if (url.endsWith('/api/auth/game-ticket'))
                return jsonResponse({ code: 'ticket-1' });
            throw new Error(`unexpected fetch ${url}`);
        });
    });

    it('lists open rooms and joins one', async () => {
        openRooms = [room()];
        const app = await openLobby();

        expect(await app.screen.findByText('ABC123')).toBeInTheDocument();
        expect(
            app.screen.getByText('Host: ana · 1/4 players'),
        ).toBeInTheDocument();

        await app.user.click(
            app.screen.getByRole('button', { name: 'Join room ABC123' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Room: ABC123' }),
        ).toBeInTheDocument();
        expect(hub().hubUrl).toBe('http://localhost:8080/hubs/game');
        expect(hub().joins).toEqual([
            { roomId: 'ABC123', color: 'blue', mode: 'single' },
        ]);
        const roomsCall = fetchMock.mock.calls.find(([url]) =>
            String(url).endsWith('/api/rooms'),
        );
        expect(
            (roomsCall?.[1] as RequestInit).headers as Record<string, string>,
        ).toMatchObject({ Authorization: 'Bearer stored-access-token' });
    });

    it('offers only untaken colors when joining an open room', async () => {
        openRooms = [room({ takenColors: ['blue', 'green'] })];
        const app = await openLobby();

        await app.user.click(
            app.screen.getByRole('combobox', {
                name: 'Tank color for room ABC123',
            }),
        );
        expect(
            await app.screen.findByRole('option', { name: 'Red' }),
        ).toBeInTheDocument();
        expect(
            app.screen.getByRole('option', { name: 'Dark' }),
        ).toBeInTheDocument();
        expect(app.screen.queryByRole('option', { name: 'Blue' })).toBeNull();
        expect(app.screen.queryByRole('option', { name: 'Green' })).toBeNull();
        await app.user.click(app.screen.getByRole('option', { name: 'Dark' }));
        await app.user.click(
            app.screen.getByRole('button', { name: 'Join room ABC123' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Room: ABC123' }),
        ).toBeInTheDocument();
        expect(hub().joins).toEqual([
            { roomId: 'ABC123', color: 'dark', mode: 'single' },
        ]);
    });

    it('says so when no room is open', async () => {
        const app = await openLobby();

        expect(
            await app.screen.findByText(/No open rooms right now/),
        ).toBeInTheDocument();
    });

    it('creates a room and enters it as its host', async () => {
        const app = await openLobby();

        await app.user.click(app.screen.getByLabelText('Game mode'));
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Championship' }),
        );
        await app.user.click(
            app.screen.getByRole('button', { name: 'Create room' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Room: NEW777' }),
        ).toBeInTheDocument();
        const createCall = fetchMock.mock.calls.find(
            ([, init]) => (init as RequestInit | undefined)?.method === 'POST',
        );
        expect(requestBody(createCall!)).toEqual({ mode: 'championship' });
        expect(hub().joins).toEqual([
            { roomId: 'NEW777', color: 'blue', mode: 'championship' },
        ]);
        expect(
            app.screen.getByText('Championship · 1/4 players'),
        ).toBeInTheDocument();
        expect(app.screen.getByText('Host')).toBeInTheDocument();
        expect(app.screen.getByText('you')).toBeInTheDocument();
        expect(app.screen.getAllByText('Open seat')).toHaveLength(3);
        expect(
            app.screen.getByRole('button', { name: 'Start Game' }),
        ).toBeDisabled();
        expect(
            app.screen.getByText('Waiting for at least 2 players.'),
        ).toBeInTheDocument();
    });

    it('joins a room by code with the picked tank color', async () => {
        fakeHub.config.availability = (roomId) => ({
            roomId,
            isStarted: false,
            isFull: false,
            availableColors: ['red', 'dark'],
        });
        const app = await openLobby();

        expect(
            app.screen.getByRole('button', { name: 'Check room' }),
        ).toBeDisabled();
        await prepareRoomCode(app, 'squad-42');
        await app.user.click(
            app.screen.getByRole('combobox', { name: 'Available tank color' }),
        );
        expect(app.screen.queryByRole('option', { name: 'Blue' })).toBeNull();
        expect(app.screen.queryByRole('option', { name: 'Green' })).toBeNull();
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Red' }),
        );

        await app.user.click(app.screen.getByRole('button', { name: 'Join' }));
        await app.screen.findByRole('heading', { name: 'Room: squad-42' });

        expect(hub().joins).toEqual([
            { roomId: 'squad-42', color: 'red', mode: 'single' },
        ]);
        expect(app.screen.getByText('Red')).toBeInTheDocument();
    });

    it("shows the server's reason when a join is refused", async () => {
        fakeHub.config.joinError = new Error(
            "An unexpected error occurred invoking 'JoinRoom' on the server. HubException: This room is full (4 players).",
        );
        const app = await openLobby();

        await prepareRoomCode(app, 'FULL01');
        await app.user.click(app.screen.getByRole('button', { name: 'Join' }));

        expect(
            await app.screen.findByText(
                'Failed to join: This room is full (4 players).',
            ),
        ).toBeInTheDocument();
        expect(
            app.screen.getByRole('heading', { name: 'Ready to roll?' }),
        ).toBeInTheDocument();
        expect(hub().stopCalls).toBe(1);
    });

    it('shows a full room message and does not offer joining', async () => {
        fakeHub.config.availability = (roomId) => ({
            roomId,
            isStarted: false,
            isFull: true,
            availableColors: [],
        });
        const app = await openLobby();

        await app.user.type(app.screen.getByLabelText(/^Room ID/), 'FULL01');
        await app.user.click(
            app.screen.getByRole('button', { name: 'Check room' }),
        );

        expect(
            await app.screen.findByText('This room is already full.'),
        ).toBeInTheDocument();
        expect(app.screen.queryByRole('button', { name: 'Join' })).toBeNull();
        expect(hub().joins).toEqual([]);
    });

    it('shows that a started match cannot be joined', async () => {
        fakeHub.config.availability = (roomId) => ({
            roomId,
            isStarted: true,
            isFull: false,
            availableColors: ['blue', 'green'],
        });
        const app = await openLobby();

        await app.user.type(app.screen.getByLabelText(/^Room ID/), 'STARTED');
        await app.user.click(
            app.screen.getByRole('button', { name: 'Check room' }),
        );

        expect(
            await app.screen.findByText(
                'This match has already started and cannot be joined.',
            ),
        ).toBeInTheDocument();
        expect(app.screen.queryByRole('button', { name: 'Join' })).toBeNull();
        expect(hub().joins).toEqual([]);
    });

    it('toggles my ready state through the hub', async () => {
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');
        expect(app.screen.getByText('Not ready')).toBeInTheDocument();

        await app.user.click(
            app.screen.getByRole('button', { name: "I'm ready" }),
        );
        expect(hub().readies).toEqual([{ roomId: 'ROOM01', ready: true }]);

        await app.act(async () => {
            hub().emit('LobbyUpdated', {
                roomId: 'ROOM01',
                mode: 'single',
                hostUserId: ME,
                minPlayers: 2,
                maxPlayers: 4,
                started: false,
                players: [
                    {
                        userId: ME,
                        username: 'gabriel',
                        color: 'blue',
                        ready: true,
                    },
                ],
            });
        });

        expect(app.screen.getByText('Ready')).toBeInTheDocument();
        await app.user.click(
            app.screen.getByRole('button', { name: 'Cancel ready' }),
        );
        expect(hub().readies).toEqual([
            { roomId: 'ROOM01', ready: true },
            { roomId: 'ROOM01', ready: false },
        ]);
    });

    it('ignores lobby updates for another room', async () => {
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        await app.act(async () => {
            hub().emit('LobbyUpdated', {
                roomId: 'ELSEWHERE',
                mode: 'single',
                hostUserId: ANA,
                minPlayers: 2,
                maxPlayers: 4,
                started: false,
                players: [],
            });
        });

        expect(app.screen.getByText('Host')).toBeInTheDocument();
        expect(app.screen.getByText('you')).toBeInTheDocument();
    });

    it('lets the host start once everyone is ready', async () => {
        fakeHub.config.lobby = twoPlayerLobby(ME, { me: true, ana: true });
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        const start = app.screen.getByRole('button', { name: 'Start Game' });
        expect(start).toBeEnabled();
        await app.user.click(start);

        await vi.waitFor(() =>
            expect(hub().starts).toEqual([
                { roomId: 'ROOM01', champId: 'champ-1' },
            ]),
        );
    });

    it('keeps the host waiting while a player is not ready', async () => {
        fakeHub.config.lobby = twoPlayerLobby(ME, { me: true, ana: false });
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        expect(
            app.screen.getByRole('button', { name: 'Start Game' }),
        ).toBeDisabled();
        expect(
            app.screen.getByText('Waiting for every player to be ready.'),
        ).toBeInTheDocument();
    });

    it('shows guests who hosts the room instead of a start button', async () => {
        fakeHub.config.lobby = twoPlayerLobby(ANA, { me: true, ana: true });
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        expect(app.screen.queryByRole('button', { name: 'Start Game' })).toBe(
            null,
        );
        expect(
            app.screen.getByText('Waiting for ana to start the match.'),
        ).toBeInTheDocument();
        // The host chip sits on Ana's row, not mine.
        const hostChip = app.screen.getByText('Host');
        expect(hostChip.closest('li')).toHaveTextContent('ana');
    });

    it("reports the server's reason for a failed start", async () => {
        fakeHub.config.lobby = twoPlayerLobby(ME, { me: true, ana: true });
        fakeHub.config.startMatchError = new Error(
            "An unexpected error occurred invoking 'StartMatch' on the server. HubException: Every player must be ready before the match starts.",
        );
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        await app.user.click(
            app.screen.getByRole('button', { name: 'Start Game' }),
        );

        expect(
            await app.screen.findByText(
                'Failed to start: Every player must be ready before the match starts.',
            ),
        ).toBeInTheDocument();
    });

    it('leaves the room and tears the connection down', async () => {
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        await app.user.click(
            app.screen.getByRole('button', { name: 'Leave room' }),
        );

        expect(
            await app.screen.findByRole('heading', {
                name: 'Ready to roll?',
            }),
        ).toBeInTheDocument();
        expect(hub().leaves).toEqual([
            { roomId: 'ROOM01', champId: 'champ-1' },
        ]);
        expect(hub().stopCalls).toBe(1);
        expect(hub().offEvents.sort()).toEqual([
            'LobbyUpdated',
            'MatchStarted',
        ]);
        expect(app.screen.queryByText('you')).toBeNull();
    });

    it('adds and removes an AI seat without replacing the human', async () => {
        const app = await openLobby();
        await joinByCode(app, 'ROOM01');

        await app.user.click(
            app.screen.getByRole('button', { name: 'Add Red AI' }),
        );
        expect(hub().botAdds).toEqual(['red']);
        expect(
            await app.screen.findByRole('button', { name: 'Remove red AI' }),
        ).toBeInTheDocument();
        expect(app.screen.getByText('you')).toBeInTheDocument();
        // I am still not ready, so the AI seat alone does not open the start.
        expect(
            app.screen.getByRole('button', { name: 'Start Game' }),
        ).toBeDisabled();

        await app.act(async () => {
            hub().emit('LobbyUpdated', {
                ...hub().lobby,
                players: [
                    {
                        userId: ME,
                        username: 'gabriel',
                        color: 'blue',
                        ready: true,
                    },
                    {
                        userId: BOT_USER_ID,
                        username: 'Tank AI',
                        color: 'red',
                        ready: true,
                        isAi: true,
                    },
                ],
            });
        });
        expect(
            app.screen.getByRole('button', { name: 'Start Game' }),
        ).toBeEnabled();

        await app.user.click(
            app.screen.getByRole('button', { name: 'Remove red AI' }),
        );
        expect(hub().botRemoves).toEqual(['red']);
        expect(
            await app.screen.findByRole('button', { name: 'Add Red AI' }),
        ).toBeEnabled();
        expect(
            app.screen.getByRole('button', { name: 'Start Game' }),
        ).toBeDisabled();
    });

    it('prefills mode, room and color from the query string', async () => {
        window.history.pushState(
            {},
            '',
            '/?roomId=query-room&color=red&mode=championship',
        );
        const app = await openLobby();

        await app.user.click(
            app.screen.getByRole('button', { name: 'Check room' }),
        );
        await app.screen.findByRole('combobox', {
            name: 'Available tank color',
        });
        await app.user.click(app.screen.getByRole('button', { name: 'Join' }));

        expect(
            await app.screen.findByRole('heading', {
                name: 'Room: query-room',
            }),
        ).toBeInTheDocument();
        expect(hub().joins).toEqual([
            { roomId: 'query-room', color: 'red', mode: 'championship' },
        ]);
    });

    it('passes the dev-only netDelay on to the game', async () => {
        fakeHub.config.emitMatchStarted = true;
        window.history.pushState({}, '', '/local?netDelay=150');
        const app = await renderApp();

        const original = window.location;
        const fakeLocation = { ...original, href: '' };
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: fakeLocation,
        });
        try {
            await app.user.click(
                await app.screen.findByRole('button', { name: 'Play' }),
            );
            await vi.waitFor(() => expect(fakeLocation.href).not.toBe(''));
            const url = new URL(fakeLocation.href);
            expect(url.searchParams.get('netDelay')).toBe('150');
        } finally {
            Object.defineProperty(window, 'location', {
                configurable: true,
                value: original,
            });
        }
    });

    it('local play starts a CPU match from a color and mode pick', async () => {
        fakeHub.config.emitMatchStarted = true;
        const app = await renderApp();
        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Local Play' }),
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
            page(app.screen).getByRole('button', { name: 'Local Play' }),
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
        await openLobby();

        expect(fakeHub.instances).toEqual([]);
        expect(app.screen.queryByRole('checkbox')).toBeNull();
    });
});
