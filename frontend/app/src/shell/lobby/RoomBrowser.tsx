import AddIcon from '@mui/icons-material/Add';
import RefreshIcon from '@mui/icons-material/Refresh';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import Divider from '@mui/material/Divider';
import IconButton from '@mui/material/IconButton';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemText from '@mui/material/ListItemText';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../auth/AuthContext';
import type {
    GameMode,
    RoomAvailabilityPayload,
    RoomSummary,
} from '../../net/contracts';
import { listRooms } from '../../net/roomsApi';
import { ColorSwatch, GAME_MODES, labelForMode, TANK_COLORS } from './tanks';

const ROOMS_POLL_MS = 5_000;

export type BrowserAction = 'create' | 'join';

interface RoomBrowserProps {
    color: string;
    onColorChange: (color: string) => void;
    mode: GameMode;
    onModeChange: (mode: GameMode) => void;
    roomCode: string;
    onRoomCodeChange: (roomCode: string) => void;
    availability: RoomAvailabilityPayload | null;
    checkingAvailability: boolean;
    onCheckAvailability: (roomCode: string) => void;
    pending: BrowserAction | null;
    onCreate: () => void;
    onJoin: (roomId: string, color: string) => void;
}

/** Pre-join view: pick a tank, then create a room, type a code or pick an open room. */
export function RoomBrowser({
    color,
    onColorChange,
    mode,
    onModeChange,
    roomCode,
    onRoomCodeChange,
    availability,
    checkingAvailability,
    onCheckAvailability,
    pending,
    onCreate,
    onJoin,
}: RoomBrowserProps) {
    const busy = pending !== null;
    const roomAvailability =
        availability?.roomId === roomCode.trim() ? availability : null;
    const canJoinByCode =
        !busy &&
        roomAvailability !== null &&
        !roomAvailability.isStarted &&
        !roomAvailability.isFull &&
        roomAvailability.availableColors.includes(color);

    return (
        <Stack spacing={2.5}>
            <Card variant="outlined">
                <CardContent>
                    <Stack spacing={2.5} divider={<Divider flexItem />}>
                        <TextField
                            id="color"
                            select
                            label="Color for a new room"
                            value={color}
                            onChange={(e) => onColorChange(e.target.value)}
                            fullWidth
                        >
                            {TANK_COLORS.map((c) => (
                                <MenuItem key={c.value} value={c.value}>
                                    <Stack
                                        direction="row"
                                        spacing={1.5}
                                        sx={{ alignItems: 'center' }}
                                    >
                                        <ColorSwatch
                                            color={c.value}
                                            size={14}
                                        />
                                        <span>{c.label}</span>
                                    </Stack>
                                </MenuItem>
                            ))}
                        </TextField>

                        <Stack spacing={1.5}>
                            <Typography variant="subtitle2">
                                Create a room
                            </Typography>
                            <Stack
                                direction={{ xs: 'column', sm: 'row' }}
                                spacing={1.5}
                            >
                                <TextField
                                    id="mode"
                                    select
                                    label="Game mode"
                                    value={mode}
                                    onChange={(e) =>
                                        onModeChange(e.target.value as GameMode)
                                    }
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
                                    onClick={onCreate}
                                    disabled={busy}
                                    startIcon={
                                        pending === 'create' ? (
                                            <CircularProgress
                                                size={16}
                                                color="inherit"
                                            />
                                        ) : (
                                            <AddIcon />
                                        )
                                    }
                                    sx={{ flexShrink: 0, minWidth: 150 }}
                                >
                                    {pending === 'create'
                                        ? 'Creating…'
                                        : 'Create room'}
                                </Button>
                            </Stack>
                        </Stack>

                        <Stack spacing={1.5}>
                            <Typography variant="subtitle2">
                                Join with a code
                            </Typography>
                            <Stack
                                direction={{ xs: 'column', sm: 'row' }}
                                spacing={1.5}
                            >
                                <TextField
                                    id="room-id"
                                    label="Room ID"
                                    placeholder="e.g. K7Q2XD"
                                    value={roomCode}
                                    onChange={(e) =>
                                        onRoomCodeChange(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                        if (
                                            e.key === 'Enter' &&
                                            roomCode.trim()
                                        )
                                            onCheckAvailability(
                                                roomCode.trim(),
                                            );
                                    }}
                                    fullWidth
                                />
                                <Button
                                    variant="outlined"
                                    onClick={() =>
                                        onCheckAvailability(roomCode.trim())
                                    }
                                    disabled={
                                        busy ||
                                        !roomCode.trim() ||
                                        checkingAvailability
                                    }
                                    endIcon={
                                        checkingAvailability ? (
                                            <CircularProgress
                                                size={16}
                                                color="inherit"
                                            />
                                        ) : undefined
                                    }
                                    sx={{ flexShrink: 0, minWidth: 150 }}
                                >
                                    {checkingAvailability
                                        ? 'Checking…'
                                        : 'Check room'}
                                </Button>
                            </Stack>
                            {roomAvailability?.isStarted && (
                                <Typography variant="body2" color="error">
                                    This match has already started and cannot be
                                    joined.
                                </Typography>
                            )}
                            {roomAvailability &&
                                !roomAvailability.isStarted &&
                                roomAvailability.isFull && (
                                    <Typography variant="body2" color="error">
                                        This room is already full.
                                    </Typography>
                                )}
                            {roomAvailability &&
                                !roomAvailability.isStarted &&
                                !roomAvailability.isFull && (
                                    <Stack
                                        direction={{ xs: 'column', sm: 'row' }}
                                        spacing={1.5}
                                    >
                                        <TextField
                                            id="join-color"
                                            select
                                            label="Available tank color"
                                            value={color}
                                            onChange={(e) =>
                                                onColorChange(e.target.value)
                                            }
                                            fullWidth
                                        >
                                            {TANK_COLORS.filter((item) =>
                                                roomAvailability.availableColors.includes(
                                                    item.value,
                                                ),
                                            ).map((item) => (
                                                <MenuItem
                                                    key={item.value}
                                                    value={item.value}
                                                >
                                                    <Stack
                                                        direction="row"
                                                        spacing={1.5}
                                                        sx={{
                                                            alignItems:
                                                                'center',
                                                        }}
                                                    >
                                                        <ColorSwatch
                                                            color={item.value}
                                                            size={14}
                                                        />
                                                        <span>
                                                            {item.label}
                                                        </span>
                                                    </Stack>
                                                </MenuItem>
                                            ))}
                                        </TextField>
                                        <Button
                                            variant="contained"
                                            onClick={() =>
                                                onJoin(roomCode.trim(), color)
                                            }
                                            disabled={!canJoinByCode}
                                            sx={{
                                                flexShrink: 0,
                                                minWidth: 150,
                                            }}
                                        >
                                            {pending === 'join'
                                                ? 'Joining…'
                                                : 'Join'}
                                        </Button>
                                    </Stack>
                                )}
                        </Stack>
                    </Stack>
                </CardContent>
            </Card>

            <OpenRooms color={color} disabled={busy} onJoin={onJoin} />
        </Stack>
    );
}

function useOpenRooms() {
    const { getAccessToken } = useAuth();
    const getAccessTokenRef = useRef(getAccessToken);
    getAccessTokenRef.current = getAccessToken;
    const mounted = useRef(false);
    const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const refresh = useCallback(async () => {
        setLoading(true);
        try {
            const next = await listRooms(await getAccessTokenRef.current());
            if (!mounted.current) return;
            setRooms(next);
            setError(null);
        } catch (err) {
            if (!mounted.current) return;
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            if (mounted.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        mounted.current = true;
        void refresh();
        const timer = window.setInterval(() => void refresh(), ROOMS_POLL_MS);
        return () => {
            mounted.current = false;
            window.clearInterval(timer);
        };
    }, [refresh]);

    return { rooms, error, loading, refresh };
}

function OpenRooms({
    color,
    disabled,
    onJoin,
}: {
    color: string;
    disabled: boolean;
    onJoin: (roomId: string, color: string) => void;
}) {
    const { rooms, error, loading, refresh } = useOpenRooms();

    return (
        <Card variant="outlined">
            <CardContent>
                <Stack spacing={1}>
                    <Stack
                        direction="row"
                        sx={{
                            alignItems: 'center',
                            justifyContent: 'space-between',
                        }}
                    >
                        <Typography variant="subtitle2">Open rooms</Typography>
                        <Tooltip title="Refresh">
                            <span>
                                <IconButton
                                    size="small"
                                    aria-label="Refresh rooms"
                                    onClick={() => void refresh()}
                                    disabled={loading}
                                >
                                    <RefreshIcon fontSize="small" />
                                </IconButton>
                            </span>
                        </Tooltip>
                    </Stack>

                    {error ? (
                        <Typography variant="body2" color="error">
                            Could not load rooms: {error}
                        </Typography>
                    ) : rooms === null ? (
                        <Typography variant="body2" color="text.secondary">
                            Looking for rooms…
                        </Typography>
                    ) : rooms.length === 0 ? (
                        <Typography variant="body2" color="text.secondary">
                            No open rooms right now. Create one and share its
                            code.
                        </Typography>
                    ) : (
                        <List disablePadding>
                            {rooms.map((room) => (
                                <OpenRoomRow
                                    key={room.roomId}
                                    room={room}
                                    color={color}
                                    disabled={disabled}
                                    onJoin={onJoin}
                                />
                            ))}
                        </List>
                    )}
                </Stack>
            </CardContent>
        </Card>
    );
}

function OpenRoomRow({
    room,
    color,
    disabled,
    onJoin,
}: {
    room: RoomSummary;
    color: string;
    disabled: boolean;
    onJoin: (roomId: string, color: string) => void;
}) {
    const availableColors = TANK_COLORS.filter(
        (item) => !room.takenColors.includes(item.value),
    );
    const [selectedColor, setSelectedColor] = useState<string>(
        () =>
            availableColors.find((item) => item.value === color)?.value ??
            availableColors[0]?.value ??
            '',
    );
    const colorAvailable = availableColors.some(
        (item) => item.value === selectedColor,
    );
    useEffect(() => {
        if (!colorAvailable)
            setSelectedColor(
                availableColors.find((item) => item.value === color)?.value ??
                    availableColors[0]?.value ??
                    '',
            );
    }, [color, colorAvailable, room.takenColors]);

    const details = [
        `Host: ${room.hostUsername}`,
        `${room.playerCount}/${room.maxPlayers} players`,
    ];
    if (!availableColors.length) details.push('Room is full');

    return (
        <ListItem
            divider
            disableGutters
            secondaryAction={
                <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: 'center' }}
                >
                    <TextField
                        select
                        size="small"
                        slotProps={{
                            select: {
                                SelectDisplayProps: {
                                    'aria-label': `Tank color for room ${room.roomId}`,
                                },
                            },
                        }}
                        value={selectedColor}
                        onChange={(event) =>
                            setSelectedColor(event.target.value)
                        }
                        disabled={disabled || !availableColors.length}
                        sx={{ minWidth: 120 }}
                    >
                        {availableColors.map((item) => (
                            <MenuItem key={item.value} value={item.value}>
                                {item.label}
                            </MenuItem>
                        ))}
                    </TextField>
                    <Button
                        size="small"
                        variant="outlined"
                        aria-label={`Join room ${room.roomId}`}
                        disabled={disabled || !colorAvailable}
                        onClick={() => onJoin(room.roomId, selectedColor)}
                    >
                        Join
                    </Button>
                </Stack>
            }
            sx={{ pr: 25 }}
        >
            <ListItemText
                primary={
                    <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                    >
                        <Typography
                            component="span"
                            sx={{
                                fontFamily: 'monospace',
                                fontWeight: 700,
                                letterSpacing: 1,
                            }}
                        >
                            {room.roomId}
                        </Typography>
                        <Chip
                            label={labelForMode(room.mode)}
                            size="small"
                            variant="outlined"
                        />
                        <Stack direction="row" spacing={0.5}>
                            {room.takenColors.map((taken) => (
                                <ColorSwatch
                                    key={taken}
                                    color={taken}
                                    size={12}
                                />
                            ))}
                        </Stack>
                    </Stack>
                }
                secondary={details.join(' · ')}
            />
        </ListItem>
    );
}
