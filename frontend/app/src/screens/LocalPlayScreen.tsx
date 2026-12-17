import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import Button from '@mui/material/Button';
import Card from '@mui/material/Card';
import CardContent from '@mui/material/CardContent';
import MenuItem from '@mui/material/MenuItem';
import Stack from '@mui/material/Stack';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { GameControls } from '../components/GameControls';
import { useState } from 'react';
import type { GameMode } from '../net/contracts';
import { ColorSwatch, GAME_MODES, TANK_COLORS } from './lobby/tanks';

/**
 * Local play against CPU tanks. Mock screen: the player can pick a color and
 * mode, but Play does nothing yet.
 */
export function LocalPlayScreen() {
    const [color, setColor] = useState<string>('blue');
    const [mode, setMode] = useState<GameMode>('single');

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

            <Card variant="outlined">
                <CardContent>
                    <Stack spacing={2.5}>
                        <TextField
                            id="color"
                            select
                            label="Tank color"
                            value={color}
                            onChange={(e) => setColor(e.target.value)}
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
                        <TextField
                            id="mode"
                            select
                            label="Game mode"
                            value={mode}
                            onChange={(e) =>
                                setMode(e.target.value as GameMode)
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
                            size="large"
                            startIcon={<PlayArrowIcon />}
                        >
                            Play
                        </Button>
                    </Stack>
                </CardContent>
            </Card>

            <GameControls />
        </Stack>
    );
}
