import AppBar from '@mui/material/AppBar';
import Avatar from '@mui/material/Avatar';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import ButtonBase from '@mui/material/ButtonBase';
import Container from '@mui/material/Container';
import Toolbar from '@mui/material/Toolbar';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import { useAuth } from '../auth/AuthContext';

interface TopBarProps {
    onHome: () => void;
    onLoginLogout: () => void;
    onLocalPlay: () => void;
    onOnlinePlay: () => void;
}

/**
 * App-wide brand bar: navigation on the left, the current user on the right.
 */
export function TopBar({
    onHome,
    onLoginLogout,
    onLocalPlay,
    onOnlinePlay,
}: TopBarProps) {
    const { session, status } = useAuth();
    const username = session?.username ?? 'Guest';
    const initial = username.charAt(0).toUpperCase() || '?';
    // Guests have no account to sign out of; they get "Login" instead.
    const signedIn = status === 'authenticated';

    return (
        <AppBar
            position="sticky"
            color="transparent"
            elevation={0}
            sx={{
                borderBottom: 1,
                borderColor: 'divider',
                backdropFilter: 'blur(8px)',
            }}
        >
            <Toolbar disableGutters>
                <Container
                    maxWidth={false}
                    sx={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 2,
                        py: 1,
                        px: { xs: 2, sm: 3, md: 4 },
                    }}
                >
                    <Box
                        component="nav"
                        aria-label="Main"
                        sx={{
                            display: 'flex',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: { xs: 0.5, sm: 1 },
                            minWidth: 0,
                        }}
                    >
                        <ButtonBase
                            onClick={onHome}
                            aria-label="Home"
                            sx={{ gap: 1, borderRadius: 1, mr: 1 }}
                        >
                            <Avatar
                                sx={{
                                    bgcolor: 'primary.main',
                                    width: 32,
                                    height: 32,
                                    fontSize: 16,
                                    fontWeight: 700,
                                }}
                            >
                                T
                            </Avatar>
                            <Typography
                                variant="h6"
                                component="span"
                                sx={{
                                    fontWeight: 800,
                                    display: { xs: 'none', sm: 'block' },
                                }}
                            >
                                Tank It!
                            </Typography>
                        </ButtonBase>
                        <Button
                            color="inherit"
                            size="small"
                            onClick={onLoginLogout}
                        >
                            {signedIn ? 'Logout' : 'Login'}
                        </Button>
                        <Button
                            color="inherit"
                            size="small"
                            onClick={onLocalPlay}
                        >
                            Local Play
                        </Button>
                        <Button
                            color="inherit"
                            size="small"
                            onClick={onOnlinePlay}
                        >
                            Online Play
                        </Button>
                    </Box>
                    <Tooltip title={signedIn ? 'Signed in' : 'Guest'}>
                        <Box
                            sx={{
                                display: 'flex',
                                alignItems: 'center',
                                gap: 1,
                                flexShrink: 0,
                            }}
                        >
                            <Avatar
                                sx={{
                                    bgcolor: 'grey.800',
                                    width: 28,
                                    height: 28,
                                    fontSize: 14,
                                }}
                            >
                                {initial}
                            </Avatar>
                            <Typography
                                variant="body2"
                                color="text.secondary"
                                sx={{ maxWidth: 140 }}
                                noWrap
                            >
                                {username}
                            </Typography>
                        </Box>
                    </Tooltip>
                </Container>
            </Toolbar>
        </AppBar>
    );
}
