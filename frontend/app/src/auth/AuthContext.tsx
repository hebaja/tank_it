import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react';
import {
    ApiError,
    exchangeOAuthCode,
    guest as guestApi,
    login as loginApi,
    refresh as refreshApi,
    register as registerApi,
} from './api';
import {
    finishOAuthCallback,
    friendlyOAuthError,
    readOAuthCallbackParams,
} from './oauthCallback';
import { generateGuestName } from './guestName';
import {
    clearSession,
    isExpiringSoon,
    loadSession,
    saveSession,
} from './tokenStore';
import type { LoginInput, RegisterInput, Session } from './types';

/**
 * `guest` has a session (anonymous account from POST /api/auth/guest) but is
 * not signed in: the auth screens stay reachable so the player can register.
 */
type AuthStatus = 'loading' | 'authenticated' | 'guest' | 'anonymous';

interface AuthContextValue {
    status: AuthStatus;
    session: Session | null;
    /**
     * Returns the current session, creating a guest account when there is
     * none. Used before anything that needs an identity (online play).
     */
    ensureSession: () => Promise<Session>;
    /** A non-expired access token, refreshing or creating a guest as needed. */
    getAccessToken: () => Promise<string>;
    /** One-shot message to surface on the auth screens (e.g. OAuth failure). */
    notice: string | null;
    dismissNotice: () => void;
    login: (input: LoginInput) => Promise<void>;
    register: (input: RegisterInput) => Promise<void>;
    logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/**
 * Resolves the session once at app start: pending OAuth redirect first, then
 * the persisted session (refreshing it if the access token is about to expire).
 * Guarded so React StrictMode's double-mount can't fire a duplicate refresh
 * (the backend rotates refresh tokens — a second concurrent call would 401).
 */
interface BootResult {
    session: Session | null;
    error?: string;
}

let bootPromise: Promise<BootResult> | null = null;

function boot(): Promise<BootResult> {
    if (!bootPromise) {
        bootPromise = (async () => {
            const oauth = readOAuthCallbackParams();
            if (oauth) {
                if (oauth.code) {
                    try {
                        const fresh = await exchangeOAuthCode(oauth.code);
                        saveSession(fresh);
                        finishOAuthCallback();
                        return { session: fresh };
                    } catch (err) {
                        finishOAuthCallback();
                        return {
                            session: null,
                            error:
                                err instanceof ApiError
                                    ? err.message
                                    : friendlyOAuthError('oauth_failed'),
                        };
                    }
                }

                finishOAuthCallback();

                if (oauth.error) {
                    return {
                        session: null,
                        error: friendlyOAuthError(oauth.error),
                    };
                }

                if (oauth.linked) {
                    // A link started from an authenticated session; restore it.
                    const linkedSession = loadSession();
                    return linkedSession
                        ? { session: linkedSession }
                        : {
                              session: null,
                              error: 'Session expired. Sign in again.',
                          };
                }

                // A direct visit to the callback route with no parameters is
                // not an auth failure: keep an existing signed-in session.
                const currentSession = loadSession();
                return currentSession
                    ? { session: currentSession }
                    : {
                          session: null,
                          error: 'OAuth response was missing a code. Please try again.',
                      };
            }

            const stored = loadSession();
            if (!stored) return { session: null };
            if (!isExpiringSoon(stored)) return { session: stored };

            try {
                const fresh = await refreshApi(stored.refreshToken);
                saveSession(fresh);
                return { session: { ...fresh } };
            } catch {
                clearSession();
                return { session: null };
            }
        })();
    }
    return bootPromise;
}

/** Called after login/register/logout so a later mount re-reads storage
 *  instead of replaying the cached boot result. */
function invalidateBoot(): void {
    bootPromise = null;
}

function statusFor(session: Session | null): AuthStatus {
    if (!session) return 'anonymous';
    return session.isGuest ? 'guest' : 'authenticated';
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [status, setStatus] = useState<AuthStatus>('loading');
    const [session, setSession] = useState<Session | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const mounted = useRef(true);
    const sessionRef = useRef<Session | null>(null);
    // Single-flight: the backend rotates refresh tokens, and guest creation
    // must not run twice for the same visitor.
    const pending = useRef<Promise<Session> | null>(null);

    const applySession = useCallback((next: Session | null) => {
        sessionRef.current = next;
        setSession(next);
        setStatus(statusFor(next));
    }, []);

    useEffect(() => {
        mounted.current = true;
        boot().then((result) => {
            if (!mounted.current) return;
            // A guest session may have been created while booting.
            if (sessionRef.current && !result.session) return;
            applySession(result.session);
            setNotice(result.error ?? null);
        });
        return () => {
            mounted.current = false;
        };
    }, [applySession]);

    const login = useCallback(
        async (input: LoginInput) => {
            const result = await loginApi(input);
            const next: Session = { ...result };
            saveSession(next);
            invalidateBoot();
            applySession(next);
            setNotice(null);
        },
        [applySession],
    );

    const register = useCallback(
        async (input: RegisterInput) => {
            const result = await registerApi(input);
            const next: Session = { ...result };
            saveSession(next);
            invalidateBoot();
            applySession(next);
            setNotice(null);
        },
        [applySession],
    );

    const logout = useCallback(() => {
        clearSession();
        invalidateBoot();
        applySession(null);
        setNotice(null);
    }, [applySession]);

    const runOnce = useCallback(
        (task: () => Promise<Session>): Promise<Session> => {
            if (!pending.current) {
                pending.current = task().finally(() => {
                    pending.current = null;
                });
            }
            return pending.current;
        },
        [],
    );

    const ensureSession = useCallback(async (): Promise<Session> => {
        await boot();
        const current = sessionRef.current ?? loadSession();
        if (current) {
            if (!sessionRef.current) applySession(current);
            return current;
        }

        return runOnce(async () => {
            const result = await guestApi(generateGuestName());
            const next: Session = { ...result };
            saveSession(next);
            invalidateBoot();
            applySession(next);
            return next;
        });
    }, [applySession, runOnce]);

    const getAccessToken = useCallback(async (): Promise<string> => {
        const current = await ensureSession();
        if (!isExpiringSoon(current)) return current.accessToken;

        const fresh = await runOnce(async () => {
            const latest = sessionRef.current ?? current;
            if (!isExpiringSoon(latest)) return latest;
            try {
                const result = await refreshApi(latest.refreshToken);
                const next: Session = { ...result };
                saveSession(next);
                invalidateBoot();
                applySession(next);
                return next;
            } catch (err) {
                clearSession();
                invalidateBoot();
                applySession(null);
                throw err;
            }
        });
        return fresh.accessToken;
    }, [applySession, ensureSession, runOnce]);

    const dismissNotice = useCallback(() => setNotice(null), []);

    const value = useMemo<AuthContextValue>(
        () => ({
            status,
            session,
            ensureSession,
            getAccessToken,
            notice,
            dismissNotice,
            login,
            register,
            logout,
        }),
        [
            status,
            session,
            ensureSession,
            getAccessToken,
            notice,
            dismissNotice,
            login,
            register,
            logout,
        ],
    );

    return (
        <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    );
}

export function useAuth(): AuthContextValue {
    const ctx = useContext(AuthContext);
    if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
    return ctx;
}
