import Alert from '@mui/material/Alert';
import CircularProgress from '@mui/material/CircularProgress';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useEffect, useRef, useState } from 'react';
import { createGameTicket } from '../auth/api';
import { useAuth } from '../auth/AuthContext';
import { hubErrorMessage } from '../net/hubError';
import { LobbyHubConnection } from '../net/LobbyHubConnection';
import type { GameMode, LobbyPayload } from '../net/contracts';
import { createRoom } from '../net/roomsApi';
import { RoomBrowser, type BrowserAction } from './lobby/RoomBrowser';
import { RoomLobby } from './lobby/RoomLobby';
import { labelForMode, TANK_COLORS } from './lobby/tanks';

const HUB_URL =
    import.meta.env.VITE_HUB_URL ?? 'http://localhost:8080/hubs/game';
const GAME_URL = import.meta.env.VITE_GAME_URL ?? 'http://localhost:5173';

/** The game sends players back with their room, color and mode. */
function readQuery() {
    const params = new URLSearchParams(window.location.search);
    const colorParam = params.get('color');
    const color = TANK_COLORS.some((c) => c.value === colorParam)
        ? (colorParam as string)
        : 'blue';
    return {
        roomId: params.get('roomId') ?? '',
        color,
        mode:
            params.get('mode') === 'championship'
                ? ('championship' as const)
                : ('single' as const),
    };
}

/** Browse/create/join rooms, then the room lobby until the host starts. */
export function LobbyScreen() {
    const { getAccessToken } = useAuth();
    const getAccessTokenRef = useRef(getAccessToken);
    getAccessTokenRef.current = getAccessToken;
    const initial = useRef(readQuery()).current;
    const [roomCode, setRoomCode] = useState(initial.roomId);
    const [color, setColor] = useState<string>(initial.color);
    const [mode, setMode] = useState<GameMode>(initial.mode);
    const [pending, setPending] = useState<BrowserAction | null>(null);
    const [currentRoom, setCurrentRoom] = useState('');
    const [championshipId, setChampionshipId] = useState('');
    const [lobby, setLobby] = useState<LobbyPayload | null>(null);
    const [myUserId, setMyUserId] = useState('');
    const [readyPending, setReadyPending] = useState(false);
    const [starting, setStarting] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const hubRef = useRef<LobbyHubConnection | null>(null);
    // Hub handlers outlive renders, so they read the room from here.
    const roomRef = useRef({
        roomId: '',
        color: initial.color,
        championshipId: '',
        mode: initial.mode as GameMode,
    });

    const redirectToGame = async () => {
        const current = roomRef.current;
        if (!current.roomId || !current.color) return;
        const params = new URLSearchParams({
            roomId: current.roomId,
            color: current.color,
            mode: current.mode,
        });
        if (current.championshipId)
            params.set('champId', current.championshipId);

        const activeConnection = hubRef.current;
        if (!activeConnection) {
            setError('Could not prepare game connection.');
            return;
        }

        try {
            const seatTransferToken =
                await activeConnection.prepareSeatTransfer(current.roomId);
            params.set('seatTransferToken', seatTransferToken);
        } catch (err) {
            setError(
                `Could not prepare game connection: ${hubErrorMessage(err)}`,
            );
            return;
        }

        try {
            // The game runs on another origin and cannot read our tokens; a
            // single-use ticket lets it get its own session.
            const token = await getAccessTokenRef.current();
            params.set('ticket', await createGameTicket(token));
        } catch (err) {
            // Still redirect so every player moves together. Without a ticket
            // the game falls back to a session it may already hold (e.g. after
            // a reload) or reports the failure.
            console.error('[Lobby] could not create game ticket', err);
        }
        window.location.href = `${GAME_URL}?${params.toString()}`;
    };

    // Stable identities so on()/off() pair up across renders.
    const onLobbyUpdated = useRef((payload: LobbyPayload) => {
        if (payload.roomId === roomRef.current.roomId) setLobby(payload);
    });
    const onMatchStarted = useRef(() => {
        void redirectToGame();
    });

    function detach(conn: LobbyHubConnection) {
        conn.offLobbyUpdated(onLobbyUpdated.current);
        conn.offMatchStarted(onMatchStarted.current);
    }

    useEffect(
        () => () => {
            const active = hubRef.current;
            if (!active) return;
            detach(active);
            active.stop().catch(() => {});
            hubRef.current = null;
        },
        [],
    );

    async function enterRoom(roomId: string, joinMode: GameMode) {
        const conn = new LobbyHubConnection(HUB_URL, () =>
            getAccessTokenRef.current(),
        );
        roomRef.current = { roomId, color, championshipId: '', mode: joinMode };
        // Subscribe before joining: the hub broadcasts the lobby right after
        // seating us, possibly before the join call itself returns.
        conn.onLobbyUpdated(onLobbyUpdated.current);
        conn.onMatchStarted(onMatchStarted.current);
        try {
            await conn.start();
            const status = await conn.joinRoom(roomId, color, joinMode);

            roomRef.current = {
                roomId: status.roomId,
                color,
                championshipId: status.championshipId ?? '',
                mode: status.mode ?? joinMode,
            };
            hubRef.current = conn;
            setMyUserId(
                status.players.find(
                    (p) => p.connectionId === status.connectionId,
                )?.userId ?? '',
            );
            setCurrentRoom(status.roomId);
            setChampionshipId(status.championshipId ?? '');
            // A broadcast that already arrived is at least as fresh.
            setLobby((prev) => prev ?? status.lobby ?? null);
        } catch (err) {
            detach(conn);
            roomRef.current.roomId = '';
            await conn.stop().catch(() => {});
            throw err;
        }
    }

    async function handleCreate() {
        setError(null);
        setPending('create');
        try {
            const token = await getAccessTokenRef.current();
            const room = await createRoom(mode, token);
            await enterRoom(room.roomId, room.mode);
        } catch (err) {
            setError(`Failed to create a room: ${hubErrorMessage(err)}`);
        } finally {
            setPending(null);
        }
    }

    async function handleJoin(roomId: string) {
        if (!roomId) return;
        setError(null);
        setPending('join');
        try {
            await enterRoom(roomId, mode);
        } catch (err) {
            setError(`Failed to join: ${hubErrorMessage(err)}`);
        } finally {
            setPending(null);
        }
    }

    async function leaveRoom() {
        const conn = hubRef.current;
        if (!conn) return;
        try {
            await conn.leaveRoom(currentRoom, championshipId);
        } catch {
            // Leave failures are non-fatal — we tear down locally either way.
        } finally {
            detach(conn);
            await conn.stop().catch(() => {});
            hubRef.current = null;
            roomRef.current.roomId = '';
            setCurrentRoom('');
            setChampionshipId('');
            setLobby(null);
            setMyUserId('');
            setError(null);
        }
    }

    async function toggleReady() {
        const conn = hubRef.current;
        if (!conn || !lobby) return;
        const ready = !lobby.players.find((p) => p.userId === myUserId)?.ready;
        setError(null);
        setReadyPending(true);
        try {
            await conn.setReady(currentRoom, ready);
        } catch (err) {
            setError(`Failed to update ready state: ${hubErrorMessage(err)}`);
        } finally {
            setReadyPending(false);
        }
    }

    function startMatch() {
        const conn = hubRef.current;
        if (!conn || !currentRoom) return;
        setError(null);
        setStarting(true);
        conn.startMatch(currentRoom, championshipId)
            .catch((err) =>
                setError(`Failed to start: ${hubErrorMessage(err)}`),
            )
            .finally(() => setStarting(false));
    }

    const joined = currentRoom !== '';

    return (
        <Stack spacing={2.5}>
            <Stack spacing={0.5} sx={{ textAlign: 'center' }}>
                <Typography variant="h4" sx={{ fontWeight: 800 }}>
                    {joined ? `Room: ${currentRoom}` : 'Ready to roll?'}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                    {joined && lobby
                        ? `${labelForMode(lobby.mode)} · ${lobby.players.length}/${lobby.maxPlayers} players`
                        : 'Pick your tank, then create a room or join one.'}
                </Typography>
            </Stack>

            {error && <Alert severity="error">{error}</Alert>}

            {!joined ? (
                <RoomBrowser
                    color={color}
                    onColorChange={setColor}
                    mode={mode}
                    onModeChange={setMode}
                    roomCode={roomCode}
                    onRoomCodeChange={setRoomCode}
                    pending={pending}
                    onCreate={() => void handleCreate()}
                    onJoin={(roomId) => void handleJoin(roomId)}
                />
            ) : lobby ? (
                <RoomLobby
                    lobby={lobby}
                    myUserId={myUserId}
                    readyPending={readyPending}
                    starting={starting}
                    onToggleReady={() => void toggleReady()}
                    onStart={startMatch}
                    onLeave={() => void leaveRoom()}
                />
            ) : (
                <Stack sx={{ alignItems: 'center', py: 4 }}>
                    <CircularProgress aria-label="Loading room" />
                </Stack>
            )}
        </Stack>
    );
}
