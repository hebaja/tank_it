import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import CircularProgress from '@mui/material/CircularProgress';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { GameControls } from '../components/GameControls';
import { useEffect, useRef, useState } from 'react';
import { createGameTicket } from '../auth/api';
import { useAuth } from '../auth/AuthContext';
import { hubErrorMessage } from '../net/hubError';
import { LobbyHubConnection } from '../net/LobbyHubConnection';
import type {
    GameMode,
    LobbyPayload,
    RoomAvailabilityPayload,
} from '../net/contracts';
import { createRoom } from '../net/roomsApi';
import { RoomBrowser, type BrowserAction } from './lobby/RoomBrowser';
import { RoomLobby } from './lobby/RoomLobby';
import { GAME_MODES, labelForMode, TANK_COLORS } from './lobby/tanks';

const HUB_URL =
    import.meta.env.VITE_HUB_URL ?? 'http://localhost:8080/hubs/game';
const GAME_URL = import.meta.env.VITE_GAME_URL ?? 'http://localhost:5173';

function readQuery() {
    const params = new URLSearchParams(window.location.search);
    const colorParam = params.get('color');
    const color = TANK_COLORS.some((item) => item.value === colorParam)
        ? colorParam!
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

/** CPU rooms are private: each solo game gets its own room. */
function newCpuRoomId(): string {
    return `cpu-${crypto.randomUUID().slice(0, 8)}`;
}

interface LobbyScreenProps {
    /**
     * Local play: the player only picks a color; a private room with 3 CPU
     * tanks is created and the match starts right away.
     */
    local?: boolean;
}

export function LobbyScreen({ local = false }: LobbyScreenProps) {
    const { getAccessToken } = useAuth();
    const getAccessTokenRef = useRef(getAccessToken);
    getAccessTokenRef.current = getAccessToken;
    const initial = useRef(readQuery()).current;
    const [roomCode, setRoomCode] = useState(initial.roomId);
    const [color, setColor] = useState(initial.color);
    const [mode, setMode] = useState<GameMode>(initial.mode);
    const [pending, setPending] = useState<BrowserAction | null>(null);
    const [currentRoom, setCurrentRoom] = useState('');
    const [championshipId, setChampionshipId] = useState('');
    const [lobby, setLobby] = useState<LobbyPayload | null>(null);
    const [myUserId, setMyUserId] = useState('');
    const [readyPending, setReadyPending] = useState(false);
    const [starting, setStarting] = useState(false);
    const [localStarting, setLocalStarting] = useState(false);
    const [changingBots, setChangingBots] = useState(false);
    const [checkingAvailability, setCheckingAvailability] = useState(false);
    const [availability, setAvailability] =
        useState<RoomAvailabilityPayload | null>(null);
    const [error, setError] = useState<string | null>(null);

    const hubRef = useRef<LobbyHubConnection | null>(null);
    const roomCodeRef = useRef(roomCode);
    roomCodeRef.current = roomCode;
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
        // Dev-only latency simulation, read by the game (see its README).
        const netDelay = new URLSearchParams(window.location.search).get(
            'netDelay',
        );
        if (import.meta.env.DEV && netDelay) params.set('netDelay', netDelay);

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
            const token = await getAccessTokenRef.current();
            params.set('ticket', await createGameTicket(token));
        } catch (err) {
            console.error('[Lobby] could not create game ticket', err);
        }
        window.location.href = `${GAME_URL}?${params.toString()}`;
    };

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

    async function checkRoomAvailability(targetRoom = roomCode) {
        const requestedRoom = targetRoom.trim();
        if (!requestedRoom) return;

        setCheckingAvailability(true);
        setError(null);
        const conn = new LobbyHubConnection(HUB_URL, () =>
            getAccessTokenRef.current(),
        );
        try {
            await conn.start();
            const result = await conn.getRoomAvailability(requestedRoom);
            if (roomCodeRef.current.trim() !== requestedRoom) return;

            setAvailability(result);
            setColor((current) =>
                result.availableColors.includes(current)
                    ? current
                    : (result.availableColors[0] ?? ''),
            );
        } catch (err) {
            if (roomCodeRef.current.trim() === requestedRoom) {
                setAvailability(null);
                setError(`Could not check room: ${hubErrorMessage(err)}`);
            }
        } finally {
            await conn.stop().catch(() => {});
            setCheckingAvailability(false);
        }
    }

    async function enterRoom(
        roomId: string,
        joinMode: GameMode,
        selectedColor: string,
    ) {
        const conn = new LobbyHubConnection(HUB_URL, () =>
            getAccessTokenRef.current(),
        );
        roomRef.current = {
            roomId,
            color: selectedColor,
            championshipId: '',
            mode: joinMode,
        };
        conn.onLobbyUpdated(onLobbyUpdated.current);

        conn.onMatchStarted(onMatchStarted.current);
        try {
            await conn.start();
            const currentAvailability = await conn.getRoomAvailability(roomId);
            if (currentAvailability.isStarted)
                throw new Error(
                    'This match has already started and cannot be joined.',
                );
            if (currentAvailability.isFull)
                throw new Error('This room is already full.');
            if (!currentAvailability.availableColors.includes(selectedColor))
                throw new Error('That tank color is already taken.');
            const status = await conn.joinRoom(roomId, selectedColor, joinMode);

            roomRef.current = {
                roomId: status.roomId,
                color: selectedColor,
                championshipId: status.championshipId ?? '',
                mode: status.mode ?? joinMode,
            };
            setColor(selectedColor);
            hubRef.current = conn;
            setMyUserId(
                status.players.find(
                    (player) => player.connectionId === status.connectionId,
                )?.userId ?? '',
            );
            setCurrentRoom(status.roomId);
            setChampionshipId(status.championshipId ?? '');
            setAvailability(null);
            setLobby((previous) => previous ?? status.lobby ?? null);
        } catch (err) {
            detach(conn);
            roomRef.current.roomId = '';
            await conn.stop().catch(() => {});
            throw err;
        }
    }

    async function handleCreate() {
        setError(null);
        const selectedColor = color;
        const selectedMode = mode;
        setPending('create');
        try {
            const token = await getAccessTokenRef.current();
            const room = await createRoom(selectedMode, token);
            await enterRoom(room.roomId, room.mode, selectedColor);
        } catch (err) {
            setError(`Failed to create a room: ${hubErrorMessage(err)}`);
        } finally {
            setPending(null);
        }
    }

    async function handleJoin(roomId: string, selectedColor: string) {
        if (!roomId) return;
        setError(null);
        setPending('join');
        try {
            await enterRoom(roomId, mode, selectedColor);
        } catch (err) {
            setError(`Failed to join: ${hubErrorMessage(err)}`);
        } finally {
            setPending(null);
        }
    }

    /** Local play: private CPU room, 3 CPU seats, match starts at once. */
    async function playLocal() {
        setError(null);
        setLocalStarting(true);
        const roomId = newCpuRoomId();
        const conn = new LobbyHubConnection(HUB_URL, () =>
            getAccessTokenRef.current(),
        );
        conn.onMatchStarted(onMatchStarted.current);
        try {
            await conn.start();
            const status = await conn.joinRoom(roomId, color, mode);
            hubRef.current = conn;
            await conn.addAiOpponents(status.roomId);

            roomRef.current = {
                roomId: status.roomId,
                color,
                championshipId: status.championshipId ?? '',
                mode: status.mode ?? mode,
            };
            setCurrentRoom(status.roomId);
            setChampionshipId(status.championshipId ?? '');
            // Local play skips the waiting room: MatchStarted redirects.
            await conn.startMatch(status.roomId, status.championshipId ?? '');
        } catch (err) {
            setError(`Failed to join: ${hubErrorMessage(err)}`);
            detach(conn);
            // Joined but could not set up the CPU match: don't leave a seat behind.
            await conn.leaveRoom(roomId).catch(() => {});
            await conn.stop().catch(() => {});
            if (hubRef.current === conn) hubRef.current = null;
            roomRef.current.roomId = '';
            setCurrentRoom('');
            setChampionshipId('');
        } finally {
            setLocalStarting(false);
        }
    }

    async function leaveRoom() {
        const conn = hubRef.current;
        if (!conn) return;
        try {
            await conn.leaveRoom(currentRoom, championshipId);
        } catch {
            // Always tear down the local connection, even if leaving failed.
        } finally {
            detach(conn);
            await conn.stop().catch(() => {});
            hubRef.current = null;
            roomRef.current.roomId = '';
            setCurrentRoom('');
            setChampionshipId('');
            setLobby(null);
            setAvailability(null);
            setRoomCode('');
            setMyUserId('');
            setError(null);
        }
    }

    async function toggleReady() {
        const conn = hubRef.current;
        if (!conn || !lobby) return;
        const ready = !lobby.players.find(
            (player) => player.userId === myUserId,
        )?.ready;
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

    /** Host adds or removes an AI seat; the room's LobbyUpdated broadcast refreshes the roster. */
    async function changeBot(botColor: string, remove = false) {
        const conn = hubRef.current;
        if (!conn || !currentRoom || changingBots) return;
        setChangingBots(true);
        setError(null);
        try {
            if (remove) await conn.removeBot(currentRoom, botColor);
            else await conn.addBot(currentRoom, botColor);
        } catch (err) {
            setError(
                `Failed to update AI participants: ${hubErrorMessage(err)}`,
            );
        } finally {
            setChangingBots(false);
        }
    }

    const joined = currentRoom !== '';

    if (local) {
        const busy = localStarting || joined;
        return (
            <Stack spacing={2.5}>
                <Stack spacing={0.5} sx={{ textAlign: 'center' }}>
                    <Typography variant="h4" sx={{ fontWeight: 800 }}>
                        Local play
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                        Pick your tank color and mode. Three CPU tanks join you.
                    </Typography>
                </Stack>

                {error && <Alert severity="error">{error}</Alert>}

                <Card variant="outlined">
                    <CardContent>
                        <Stack spacing={2.5}>
                            <TextField
                                id="color"
                                select
                                label="Tank color"
                                value={color}
                                onChange={(e) => setColor(e.target.value)}
                                disabled={busy}
                                fullWidth
                            >
                                {TANK_COLORS.map((c) => (
                                    <MenuItem key={c.value} value={c.value}>
                                        <Box
                                            component="span"
                                            sx={{
                                                display: 'inline-block',
                                                width: 14,
                                                height: 14,
                                                borderRadius: '3px',
                                                border: '1px solid',
                                                borderColor: 'divider',
                                                bgcolor: c.hex,
                                                mr: 1.5,
                                                verticalAlign: 'middle',
                                            }}
                                        />
                                        {c.label}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <TextField
                                id="mode"
                                select
                                label="Game mode"
                                value={mode}
                                onChange={(e) =>
                                    setMode(e.target.value as GameMode)
                                }
                                disabled={busy}
                                fullWidth
                            >
                                {GAME_MODES.map((m) => (
                                    <MenuItem key={m.value} value={m.value}>
                                        {m.label}
                                    </MenuItem>
                                ))}
                            </TextField>
                            <Button
                                variant="contained"
                                size="large"
                                startIcon={
                                    busy ? (
                                        <CircularProgress
                                            size={16}
                                            color="inherit"
                                        />
                                    ) : (
                                        <PlayArrowIcon />
                                    )
                                }
                                onClick={() => void playLocal()}
                                disabled={busy}
                            >
                                {busy ? 'Starting…' : 'Play'}
                            </Button>
                        </Stack>
                    </CardContent>
                </Card>
            </Stack>
        );
    }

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
                    onRoomCodeChange={(value) => {
                        setRoomCode(value);
                        setAvailability(null);
                        setError(null);
                    }}
                    availability={availability}
                    checkingAvailability={checkingAvailability}
                    onCheckAvailability={(value) =>
                        void checkRoomAvailability(value)
                    }
                    pending={pending}
                    onCreate={() => void handleCreate()}
                    onJoin={(roomId, selectedColor) =>
                        void handleJoin(roomId, selectedColor)
                    }
                />
            ) : lobby ? (
                <RoomLobby
                    lobby={lobby}
                    myUserId={myUserId}
                    readyPending={readyPending}
                    starting={starting}
                    changingBots={changingBots}
                    onToggleReady={() => void toggleReady()}
                    onStart={startMatch}
                    onAddBot={(botColor) => void changeBot(botColor)}
                    onRemoveBot={(botColor) => void changeBot(botColor, true)}
                    onLeave={() => void leaveRoom()}
                />
            ) : (
                <Stack sx={{ alignItems: 'center', py: 4 }}>
                    <CircularProgress aria-label="Loading room" />
                </Stack>
            )}

            <GameControls />
        </Stack>
    );
}
