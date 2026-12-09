import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { useAuth } from '../auth/AuthContext';
import { useTerms } from '../terms/TermsContext';

interface LandingScreenProps {
    onLoginLogout: () => void;
    onLocalPlay: () => void;
    onOnlinePlay: () => void;
}

/** Main landing page: hero image on the left, action buttons on the right. */
export function LandingScreen({
    onLoginLogout,
    onLocalPlay,
    onOnlinePlay,
}: LandingScreenProps) {
    const { status } = useAuth();
    const { openTerms } = useTerms();
    const authenticated = status === 'authenticated';

    return (
        <Box
            sx={{
                flexGrow: 1,
                display: 'flex',
                flexDirection: 'column',
                px: { xs: 2, sm: 3, md: 4 },
                py: { xs: 2, sm: 3 },
            }}
        >
            <Container
                maxWidth={false}
                sx={{
                    flexGrow: 1,
                    display: 'flex',
                    flexDirection: { xs: 'column', md: 'row' },
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: { xs: 3, md: 6 },
                    py: { xs: 2, md: 4 },
                }}
            >
                <Typography
                    component="h1"
                    variant="h1"
                    sx={{
                        position: 'absolute',
                        width: '1px',
                        height: '1px',
                        padding: 0,
                        margin: -1,
                        overflow: 'hidden',
                        clip: 'rect(0, 0, 0, 0)',
                        whiteSpace: 'nowrap',
                        border: 0,
                    }}
                >
                    Tank It!
                </Typography>

                <Box
                    component="img"
                    src="/assets/landing_main_image.png"
                    alt="Tank It! — blue and red tanks facing off"
                    sx={{
                        width: '100%',
                        // From md up, also cap the width by the height left
                        // under the top bar (image aspect ≈ 1.777), so the
                        // landing never needs a scrollbar.
                        maxWidth: {
                            xs: 420,
                            sm: 560,
                            md: 'min(1100px, calc((100vh - 190px) * 1.777))',
                        },
                        // Side by side with the buttons, shrink to the width
                        // left over instead of squeezing the button column.
                        minWidth: 0,
                        flex: { md: '1 1 0' },
                        height: 'auto',
                        display: 'block',
                        borderRadius: 2,
                        border: '1px solid',
                        borderColor: 'divider',
                    }}
                />

                <Stack
                    spacing={2}
                    sx={{
                        width: '100%',
                        maxWidth: 320,
                        flexShrink: 0,
                        alignItems: 'stretch',
                    }}
                >
                    <Button
                        variant="contained"
                        size="large"
                        onClick={onLoginLogout}
                        color="primary"
                        fullWidth
                    >
                        {authenticated ? 'Logout' : 'Login'}
                    </Button>
                    <Button
                        variant="contained"
                        size="large"
                        onClick={onLocalPlay}
                        color="info"
                        fullWidth
                    >
                        Local Play
                    </Button>
                    <Button
                        variant="contained"
                        size="large"
                        onClick={onOnlinePlay}
                        color="warning"
                        fullWidth
                    >
                        Online Play
                    </Button>
                    <Box sx={{ flexGrow: 1, minHeight: { xs: 8, md: 16 } }} />
                    <Button
                        variant="text"
                        size="large"
                        onClick={openTerms}
                        fullWidth
                    >
                        Terms &amp; Conditions
                    </Button>
                </Stack>
            </Container>
        </Box>
    );
}
