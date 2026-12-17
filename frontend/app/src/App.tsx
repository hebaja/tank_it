import Box from '@mui/material/Box';
import Container from '@mui/material/Container';
import CssBaseline from '@mui/material/CssBaseline';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';
import { ThemeProvider } from '@mui/material/styles';
import { useEffect, useState } from 'react';
import {
    BrowserRouter,
    Navigate,
    Outlet,
    Route,
    Routes,
    useLocation,
    useNavigate,
} from 'react-router';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { LinkedAccounts } from './auth/LinkedAccounts';
import { OAuthButtons } from './auth/OAuthButtons';
import { isOAuthCallbackPath } from './auth/oauthCallback';
import { LoginScreen } from './screens/LoginScreen';
import { OAuthCallbackScreen } from './screens/OAuthCallbackScreen';
import { RegisterScreen } from './screens/RegisterScreen';
import { LandingScreen } from './screens/LandingScreen';
import { TopBar } from './components/TopBar';
import { LobbyScreen } from './screens/LobbyScreen';
import { LocalPlayScreen } from './screens/LocalPlayScreen';
import { TermsProvider } from './terms/TermsContext';
import theme from './theme';

type AuthView = 'login' | 'register';

function FullPage({ label }: { label: string }) {
    return (
        <Stack
            spacing={2}
            sx={{
                minHeight: '100vh',
                alignItems: 'center',
                justifyContent: 'center',
            }}
            role="status"
            aria-live="polite"
        >
            <Typography variant="body2" color="text.secondary">
                {label}
            </Typography>
        </Stack>
    );
}

function AuthScreen() {
    const [view, setView] = useState<AuthView>('login');

    return (
        <Stack
            spacing={3}
            sx={{
                flexGrow: 1,
                px: 2,
                py: 4,
                alignItems: 'center',
                justifyContent: 'center',
            }}
        >
            <Typography
                variant="body2"
                color="text.secondary"
                sx={{ textAlign: 'center' }}
            >
                Online tank battles with friends — sign in to get rolling.
            </Typography>

            {view === 'login' ? (
                <LoginScreen onSwitchToRegister={() => setView('register')} />
            ) : (
                <RegisterScreen onSwitchToLogin={() => setView('login')} />
            )}

            {/* OAuth/startup notices render as Alerts inside the form cards. */}
            <Stack sx={{ width: '100%', maxWidth: 460 }}>
                <OAuthButtons />
            </Stack>
        </Stack>
    );
}

const TITLES: Record<string, string> = {
    '/lobby': 'Tank It! — Lobby',
    '/login': 'Tank It! — Sign in',
    '/local': 'Tank It! — Local play',
};

interface AppLayoutProps {
    onHome: () => void;
    onLoginLogout: () => void;
    onLocalPlay: () => void;
    onOnlinePlay: () => void;
}

/** Page frame shared by every route: the top bar above the page. */
function AppLayout(props: AppLayoutProps) {
    return (
        <Box
            sx={{
                minHeight: '100vh',
                display: 'flex',
                flexDirection: 'column',
                bgcolor: 'background.default',
            }}
        >
            <TopBar {...props} />
            <Box
                component="main"
                sx={{ flexGrow: 1, display: 'flex', flexDirection: 'column' }}
            >
                <Outlet />
            </Box>
        </Box>
    );
}

/** Lobby route: a direct visit gets a guest session just like Online Play. */
function LobbyRoute() {
    const { ensureSession } = useAuth();

    useEffect(() => {
        // The lobby retries (and surfaces the error) when joining if this fails.
        ensureSession().catch(() => {});
    }, [ensureSession]);

    return (
        <Container maxWidth="sm" sx={{ py: { xs: 3, sm: 5 } }}>
            <Stack spacing={3}>
                <LobbyScreen />
                <LinkedAccounts />
            </Stack>
        </Container>
    );
}

/** Local play route: CPU tanks, no session needed. */
function LocalPlayRoute() {
    return (
        <Container maxWidth="sm" sx={{ py: { xs: 3, sm: 5 } }}>
            <LocalPlayScreen />
        </Container>
    );
}

function AppRoutes() {
    const { status, logout, notice, ensureSession } = useAuth();
    const navigate = useNavigate();
    const { pathname, search } = useLocation();

    // Open the auth screen when an OAuth failure notice arrives at boot.
    useEffect(() => {
        if (status === 'anonymous' && notice && pathname === '/') {
            navigate('/login', { replace: true });
        }
    }, [status, notice, pathname, navigate]);

    useEffect(() => {
        document.title =
            pathname === '/lobby' && status === 'anonymous'
                ? 'Tank It!'
                : (TITLES[pathname] ?? 'Tank It!');
    }, [pathname, status]);

    const handleLoginLogout = () => {
        if (status === 'authenticated') {
            logout();
            navigate('/');
            return;
        }
        navigate('/login');
    };

    const handleOnlinePlay = () => {
        // Online play is open to everyone — no sign-in required. Visitors
        // without a session silently get a guest account; the lobby retries
        // (and surfaces the error) when joining if this fails.
        ensureSession().catch(() => {});
        // Keep the query string: the game sends players back to
        // /?roomId=…&color=…&mode=… and the lobby prefills from it.
        navigate({ pathname: '/lobby', search });
    };

    const handleLocalPlay = () => {
        navigate('/local');
    };

    if (status === 'loading') {
        return isOAuthCallbackPath() ? (
            <OAuthCallbackScreen />
        ) : (
            <FullPage label="Loading Tank It!…" />
        );
    }

    return (
        <Routes>
            <Route
                element={
                    <AppLayout
                        onHome={() => navigate('/')}
                        onLoginLogout={handleLoginLogout}
                        onLocalPlay={handleLocalPlay}
                        onOnlinePlay={handleOnlinePlay}
                    />
                }
            >
                <Route
                    path="/"
                    element={
                        <LandingScreen
                            onLoginLogout={handleLoginLogout}
                            onLocalPlay={handleLocalPlay}
                            onOnlinePlay={handleOnlinePlay}
                        />
                    }
                />
                <Route
                    path="/login"
                    element={
                        // Authenticated users can't stay on the auth screen.
                        status === 'authenticated' ? (
                            <Navigate to="/" replace />
                        ) : (
                            <AuthScreen />
                        )
                    }
                />
                {/* Online play is open without a session. */}
                <Route path="/lobby" element={<LobbyRoute />} />
                <Route path="/local" element={<LocalPlayRoute />} />
            </Route>
            {/* Boot already rewrote the URL with history.replaceState, which
                the router does not observe; sync it back to home. */}
            <Route
                path="/auth/callback"
                element={<Navigate to="/" replace />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
    );
}

export default function App() {
    return (
        <ThemeProvider theme={theme}>
            <CssBaseline />
            <TermsProvider>
                <AuthProvider>
                    <BrowserRouter>
                        <AppRoutes />
                    </BrowserRouter>
                </AuthProvider>
            </TermsProvider>
        </ThemeProvider>
    );
}
