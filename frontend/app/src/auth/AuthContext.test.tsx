import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/appHarness';
import {
    API_ORIGIN,
    fetchUrls,
    jsonResponse,
    makeAuthResponse,
    requestBody,
    seedSession,
    stubFetch,
    page,
} from '../test/helpers';

function unexpectedFetch(url: string): never {
    throw new Error(`unexpected request: ${url}`);
}

/** Auth calls only; the lobby also lists rooms once it opens. */
function authUrls(fetchMock: Parameters<typeof fetchUrls>[0]): string[] {
    return fetchUrls(fetchMock).filter((url) => url.includes('/api/auth/'));
}

describe('AuthContext guest sessions', () => {
    it('creates a guest account once when an anonymous visitor plays online', async () => {
        const guest = makeAuthResponse({
            userId: '99999999-2222-3333-4444-555555555555',
            username: 'brave_red_otter',
            isGuest: true,
        });
        const fetchMock = stubFetch((url) => {
            if (url.endsWith('/api/auth/guest')) return jsonResponse(guest);
            if (url.endsWith('/api/rooms')) return jsonResponse([]);
            return unexpectedFetch(url);
        });
        const app = await renderApp();
        await app.screen.findByRole('heading', { name: 'Tank It!' });

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Online Play' }),
        );

        expect(
            await app.screen.findByText('brave_red_otter'),
        ).toBeInTheDocument();
        // The lobby's room list asks for a token too; one guest serves both.
        expect(authUrls(fetchMock)).toEqual([`${API_ORIGIN}/api/auth/guest`]);
        const guestCall = fetchMock.mock.calls.find(([url]) =>
            String(url).endsWith('/api/auth/guest'),
        );
        const body = requestBody(guestCall!) as {
            username: string;
        };
        expect(body.username).toMatch(/^[a-z]+(_[a-z]+)+$/);
        expect(JSON.parse(localStorage.getItem('tankit.user') ?? '{}')).toEqual(
            {
                id: guest.userId,
                username: 'brave_red_otter',
                isGuest: true,
            },
        );
        // A guest cannot sign out (it would throw its identity away); the
        // top bar offers Login instead.
        expect(app.screen.queryByRole('button', { name: 'Logout' })).toBeNull();
        expect(
            app.screen.getByRole('button', { name: 'Login' }),
        ).toBeInTheDocument();
    });

    it('reuses a stored guest session instead of creating another one', async () => {
        seedSession({ username: 'lucky_cat', isGuest: true });
        const fetchMock = stubFetch((url) =>
            url.endsWith('/api/rooms')
                ? jsonResponse([])
                : unexpectedFetch(url),
        );
        const app = await renderApp();

        expect(await app.screen.findByText('lucky_cat')).toBeInTheDocument();
        // Guests still see Login (not Logout) on the landing page.
        expect(
            page(app.screen).getByRole('button', { name: 'Login' }),
        ).toBeInTheDocument();

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByText(/No open rooms right now/);

        expect(authUrls(fetchMock)).toEqual([]);
    });
});

describe('AuthContext boot', () => {
    it('starts anonymous when nothing is stored', async () => {
        const fetchMock = stubFetch(unexpectedFetch);
        const app = await renderApp();

        expect(
            await app.screen.findByRole('heading', { name: 'Tank It!' }),
        ).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(document.title).toBe('Tank It!');
    });

    it('restores a persisted session without touching the API', async () => {
        seedSession();
        const fetchMock = stubFetch(unexpectedFetch);

        const app = await renderApp();

        expect(await app.screen.findByText('gabriel')).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
        expect(app.screen.getByText('gabriel')).toBeInTheDocument();
    });

    it('refreshes an expiring token exactly once (StrictMode double mount)', async () => {
        const stored = seedSession({
            accessTokenExpiresAt: new Date(Date.now() + 10_000).toISOString(),
        });
        const rotated = makeAuthResponse({
            accessToken: 'rotated-access',
            refreshToken: 'rotated-refresh',
            accessTokenExpiresAt: new Date(
                Date.now() + 15 * 60_000,
            ).toISOString(),
        });
        const fetchMock = stubFetch((url) => {
            if (url.endsWith('/api/auth/refresh')) return jsonResponse(rotated);
            return unexpectedFetch(url);
        });

        const app = await renderApp();

        expect(await app.screen.findByText('gabriel')).toBeInTheDocument();
        // The backend rotates refresh tokens — a second call would 401.
        expect(fetchUrls(fetchMock)).toEqual([
            `${API_ORIGIN}/api/auth/refresh`,
        ]);
        expect(requestBody(fetchMock.mock.calls[0])).toEqual({
            refreshToken: stored.refreshToken,
        });
        expect(localStorage.getItem('tankit.accessToken')).toBe(
            'rotated-access',
        );
        expect(localStorage.getItem('tankit.refreshToken')).toBe(
            'rotated-refresh',
        );
    });

    it('drops the stored session when the refresh is rejected', async () => {
        seedSession({
            accessTokenExpiresAt: new Date(Date.now() + 10_000).toISOString(),
        });
        stubFetch((url) => {
            if (url.endsWith('/api/auth/refresh')) {
                return jsonResponse(
                    { error: 'Invalid or expired refresh token.' },
                    401,
                );
            }
            return unexpectedFetch(url);
        });

        const app = await renderApp();

        expect(
            await app.screen.findByRole('heading', { name: 'Tank It!' }),
        ).toBeInTheDocument();
        expect(localStorage.getItem('tankit.accessToken')).toBeNull();
        expect(localStorage.getItem('tankit.refreshToken')).toBeNull();
        expect(localStorage.getItem('tankit.user')).toBeNull();
    });

    it('shows an OAuth failure as a dismissible notice', async () => {
        window.history.replaceState(
            null,
            '',
            '/auth/callback?error=access_denied',
        );
        const fetchMock = stubFetch(unexpectedFetch);

        const app = await renderApp();

        expect(
            await app.screen.findByText(
                'Sign-in was cancelled at the provider.',
            ),
        ).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
        // A failed sign-in opens the auth screen to show the notice.
        expect(window.location.pathname).toBe('/login');
        expect(window.location.search).toBe('');

        // MUI's Alert close button is labelled by `closeText` ("Close").
        await app.user.click(app.screen.getByRole('button', { name: 'Close' }));
        expect(
            app.screen.queryByText('Sign-in was cancelled at the provider.'),
        ).toBeNull();
    });

    it('exchanges an OAuth callback code and strips it from the URL', async () => {
        const fresh = makeAuthResponse({
            accessToken: 'oauth-access',
            refreshToken: 'oauth-refresh',
            userId: '22222222-3333-4444-5555-666666666666',
            username: 'oauth-pilot',
        });
        const fetchMock = stubFetch((url) => {
            if (url.endsWith('/api/auth/exchange')) return jsonResponse(fresh);
            return unexpectedFetch(url);
        });
        window.history.replaceState(
            null,
            '',
            '/auth/callback?code=single-use-code',
        );

        const app = await renderApp();

        expect(await app.screen.findByText('oauth-pilot')).toBeInTheDocument();
        expect(fetchUrls(fetchMock)).toEqual([
            `${API_ORIGIN}/api/auth/exchange`,
        ]);
        expect(requestBody(fetchMock.mock.calls[0])).toEqual({
            code: 'single-use-code',
        });
        expect(localStorage.getItem('tankit.accessToken')).toBe('oauth-access');
        expect(localStorage.getItem('tankit.refreshToken')).toBe(
            'oauth-refresh',
        );
        expect(window.location.pathname).toBe('/');
        expect(window.location.search).toBe('');
        expect(app.screen.getByText('oauth-pilot')).toBeInTheDocument();
    });

    it('shows the exchange error when the OAuth code is rejected', async () => {
        stubFetch((url) => {
            if (url.endsWith('/api/auth/exchange')) {
                return jsonResponse(
                    { error: 'Invalid or expired sign-in code.' },
                    401,
                );
            }
            return unexpectedFetch(url);
        });
        window.history.replaceState(null, '', '/auth/callback?code=reused');

        const app = await renderApp();

        expect(
            await app.screen.findByText('Invalid or expired sign-in code.'),
        ).toBeInTheDocument();
        // A failed sign-in opens the auth screen to show the notice.
        expect(window.location.pathname).toBe('/login');
        expect(localStorage.getItem('tankit.accessToken')).toBeNull();
    });

    it('signs out back to the sign-in screen and clears storage', async () => {
        seedSession();
        stubFetch(unexpectedFetch);

        const app = await renderApp();
        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Online Play' }),
        );
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });

        await app.user.click(
            app.screen.getByRole('button', { name: 'Logout' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Tank It!' }),
        ).toBeInTheDocument();
        expect(localStorage.getItem('tankit.accessToken')).toBeNull();
        expect(localStorage.getItem('tankit.refreshToken')).toBeNull();
        expect(localStorage.getItem('tankit.user')).toBeNull();
        expect(document.title).toBe('Tank It!');
    });
});
