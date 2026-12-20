import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import LogoutIcon from '@mui/icons-material/Logout';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import StarIcon from '@mui/icons-material/Star';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import List from '@mui/material/List';
import ListItem from '@mui/material/ListItem';
import ListItemAvatar from '@mui/material/ListItemAvatar';
import ListItemText from '@mui/material/ListItemText';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import type { LobbyPayload, LobbyPlayer } from '../../net/contracts';
import { ColorSwatch, labelForColor, TANK_COLORS } from './tanks';

interface RoomLobbyProps {
    lobby: LobbyPayload;
    myUserId: string;
    readyPending: boolean;
    starting: boolean;
    changingBots: boolean;
    onToggleReady: () => void;
    onStart: () => void;
    onAddBot: (color: string) => void;
    onRemoveBot: (color: string) => void;
    onLeave: () => void;
}

/** What still blocks the start, or null once the host may start. */
function startBlocker(lobby: LobbyPayload): string | null {
    if (lobby.players.length < lobby.minPlayers)
        return `Waiting for at least ${lobby.minPlayers} players.`;
    if (!lobby.players.every((p) => p.ready))
        return 'Waiting for every player to be ready.';
    return null;
}

/** Joined view: roster with host and ready state, ready-up and host start. */
export function RoomLobby({
    lobby,
    myUserId,
    readyPending,
    starting,
    changingBots,
    onToggleReady,
    onStart,
    onAddBot,
    onRemoveBot,
    onLeave,
}: RoomLobbyProps) {
    const me = lobby.players.find((p) => p.userId === myUserId);
    const host = lobby.players.find((p) => p.userId === lobby.hostUserId);
    const isHost = me !== undefined && me.userId === lobby.hostUserId;
    const blocker = startBlocker(lobby);
    const openSeats = Math.max(0, lobby.maxPlayers - lobby.players.length);
    const takenColors = new Set(lobby.players.map((p) => p.color));
    const freeBotColors = TANK_COLORS.filter((c) => !takenColors.has(c.value));
    const seatsLocked = changingBots || starting;

    return (
        <Card variant="outlined">
            <CardContent>
                <Stack spacing={2}>
                    <List disablePadding>
                        {lobby.players.map((p) => (
                            <PlayerRow
                                key={p.isAi ? `ai-${p.color}` : p.userId}
                                player={p}
                                isHost={p.userId === lobby.hostUserId}
                                isMe={p.userId === myUserId}
                                onRemoveBot={
                                    isHost && p.isAi
                                        ? () => onRemoveBot(p.color)
                                        : undefined
                                }
                                busy={seatsLocked}
                            />
                        ))}
                        {Array.from({ length: openSeats }, (_, i) => (
                            <ListItem
                                key={`open-${i}`}
                                divider
                                disableGutters
                                sx={{ px: 0 }}
                            >
                                <ListItemAvatar sx={{ minWidth: 44 }}>
                                    <ColorSwatch />
                                </ListItemAvatar>
                                <ListItemText
                                    primary="Open seat"
                                    slotProps={{
                                        primary: { color: 'text.secondary' },
                                    }}
                                />
                            </ListItem>
                        ))}
                    </List>

                    {isHost && freeBotColors.length > 0 && (
                        <Stack
                            direction="row"
                            spacing={1}
                            useFlexGap
                            sx={{ flexWrap: 'wrap' }}
                        >
                            {freeBotColors.map((c) => (
                                <Button
                                    key={c.value}
                                    variant="outlined"
                                    disabled={seatsLocked}
                                    onClick={() => onAddBot(c.value)}
                                >
                                    Add {c.label} AI
                                </Button>
                            ))}
                        </Stack>
                    )}

                    <Button
                        variant={me?.ready ? 'outlined' : 'contained'}
                        size="large"
                        startIcon={
                            readyPending ? (
                                <CircularProgress size={16} color="inherit" />
                            ) : (
                                <CheckCircleIcon />
                            )
                        }
                        onClick={onToggleReady}
                        disabled={readyPending || me === undefined}
                    >
                        {me?.ready ? 'Cancel ready' : "I'm ready"}
                    </Button>

                    {isHost ? (
                        <Stack spacing={0.75}>
                            <Button
                                variant="contained"
                                size="large"
                                startIcon={
                                    starting ? (
                                        <CircularProgress
                                            size={16}
                                            color="inherit"
                                        />
                                    ) : (
                                        <PlayArrowIcon />
                                    )
                                }
                                onClick={onStart}
                                disabled={seatsLocked || blocker !== null}
                            >
                                {starting ? 'Starting…' : 'Start Game'}
                            </Button>
                            {blocker && (
                                <Typography
                                    variant="body2"
                                    color="text.secondary"
                                    sx={{ textAlign: 'center' }}
                                >
                                    {blocker}
                                </Typography>
                            )}
                        </Stack>
                    ) : (
                        <Typography
                            variant="body2"
                            color="text.secondary"
                            sx={{ textAlign: 'center' }}
                        >
                            {blocker ??
                                `Waiting for ${host?.username || 'the host'} to start the match.`}
                        </Typography>
                    )}

                    <Button
                        variant="outlined"
                        color="error"
                        startIcon={<LogoutIcon />}
                        onClick={onLeave}
                    >
                        Leave room
                    </Button>
                </Stack>
            </CardContent>
        </Card>
    );
}

function PlayerRow({
    player,
    isHost,
    isMe,
    onRemoveBot,
    busy,
}: {
    player: LobbyPlayer;
    isHost: boolean;
    isMe: boolean;
    onRemoveBot?: () => void;
    busy: boolean;
}) {
    return (
        <ListItem
            divider
            disableGutters
            // Room for the ready chip on the right.
            sx={{ pr: 12 }}
            secondaryAction={
                player.isAi ? (
                    onRemoveBot ? (
                        <Button
                            size="small"
                            disabled={busy}
                            onClick={onRemoveBot}
                            aria-label={`Remove ${player.color} AI`}
                        >
                            Remove AI
                        </Button>
                    ) : (
                        <Chip label="AI" size="small" variant="outlined" />
                    )
                ) : player.ready ? (
                    <Chip
                        icon={<CheckCircleIcon />}
                        label="Ready"
                        size="small"
                        color="success"
                    />
                ) : (
                    <Chip label="Not ready" size="small" variant="outlined" />
                )
            }
        >
            <ListItemAvatar sx={{ minWidth: 44 }}>
                <ColorSwatch color={player.color} />
            </ListItemAvatar>
            <ListItemText
                primary={
                    <Stack
                        direction="row"
                        spacing={1}
                        sx={{ alignItems: 'center', flexWrap: 'wrap' }}
                    >
                        <Typography variant="body1" sx={{ fontWeight: 500 }}>
                            {player.username || labelForColor(player.color)}
                        </Typography>
                        {player.username && (
                            <Typography variant="body2" color="text.secondary">
                                {labelForColor(player.color)}
                            </Typography>
                        )}
                        {isHost && (
                            <Chip
                                icon={<StarIcon />}
                                label="Host"
                                size="small"
                                color="warning"
                                variant="outlined"
                            />
                        )}
                        {isMe && (
                            <Chip
                                label="you"
                                size="small"
                                color="primary"
                                variant="outlined"
                            />
                        )}
                    </Stack>
                }
            />
        </ListItem>
    );
}
