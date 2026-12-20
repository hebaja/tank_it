import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

const CONTROLS = [
    { src: '/assets/wasd.png', alt: 'WASD keys', label: 'move tank' },
    { src: '/assets/arrows.png', alt: 'Arrow keys', label: 'move tank' },
    { src: '/assets/space_bar.png', alt: 'Space bar', label: 'shoot!' },
];

/** Keyboard controls legend shown below the lobby and local play screens. */
export function GameControls() {
    return (
        <Stack
            direction="row"
            spacing={4}
            sx={{ justifyContent: 'center', alignItems: 'flex-end' }}
        >
            {CONTROLS.map((c) => (
                <Stack key={c.src} spacing={0.5} sx={{ alignItems: 'center' }}>
                    <Box
                        component="img"
                        src={c.src}
                        alt={c.alt}
                        sx={{
                            height: { xs: 72, sm: 96 },
                            imageRendering: 'pixelated',
                        }}
                    />
                    <Typography variant="body1" color="text.secondary">
                        {c.label}
                    </Typography>
                </Stack>
            ))}
        </Stack>
    );
}
