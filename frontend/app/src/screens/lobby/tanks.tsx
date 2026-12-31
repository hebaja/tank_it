import Box from '@mui/material/Box';
import type { GameMode } from '../../net/contracts';

export const TANK_COLORS = [
    { value: 'blue', label: 'Blue', hex: '#1e88e5' },
    { value: 'green', label: 'Green', hex: '#43a047' },
    { value: 'red', label: 'Red', hex: '#e53935' },
    { value: 'dark', label: 'Dark', hex: '#37474f' },
] as const;

export const GAME_MODES = [
    { value: 'single', label: 'Single match' },
    { value: 'championship', label: 'Championship' },
] as const;

/** Tank color and mode from the query string the game sends players back with. */
export function readTankQuery(): { color: string; mode: GameMode } {
    const params = new URLSearchParams(window.location.search);
    const color = params.get('color');
    return {
        color: TANK_COLORS.find((c) => c.value === color)?.value ?? 'blue',
        mode: params.get('mode') === 'championship' ? 'championship' : 'single',
    };
}

export function colorHex(color: string): string {
    return TANK_COLORS.find((c) => c.value === color)?.hex ?? '#37474f';
}

export function labelForColor(color: string): string {
    const match = TANK_COLORS.find((c) => c.value === color);
    return match ? match.label : color.charAt(0).toUpperCase() + color.slice(1);
}

export function labelForMode(mode: GameMode): string {
    return GAME_MODES.find((m) => m.value === mode)?.label ?? mode;
}

/** Square tank-color chip; an empty seat renders as a dashed outline. */
export function ColorSwatch({
    color,
    size = 22,
}: {
    color?: string;
    size?: number;
}) {
    return (
        <Box
            component="span"
            sx={{
                display: 'inline-block',
                flexShrink: 0,
                width: size,
                height: size,
                borderRadius: '4px',
                border: '2px',
                borderStyle: color ? 'solid' : 'dashed',
                borderColor: 'divider',
                bgcolor: color ? colorHex(color) : 'transparent',
                verticalAlign: 'middle',
            }}
        />
    );
}
