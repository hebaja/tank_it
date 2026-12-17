import { describe, expect, it } from 'vitest';
import { renderApp } from '../test/appHarness';
import {
    API_ORIGIN,
    fetchUrls,
    jsonResponse,
    makeAuthResponse,
    page,
    seedSession,
    stubFetch,
    topBar,
} from '../test/helpers';

describe('URL routing', () => {
    it('renders the auth screen on a direct visit to /login', async () => {
        const app = await renderApp({ path: '/login' });

        expect(
            await app.screen.findByRole('heading', { name: 'Welcome back' }),
        ).toBeInTheDocument();
        expect(document.title).toBe('Tank It! — Sign in');
    });

    it('returns home from the auth screen with the top bar logo', async () => {
        const app = await renderApp({ path: '/login' });
        await app.screen.findByRole('heading', { name: 'Welcome back' });

        await app.user.click(
            topBar(app.screen).getByRole('button', { name: 'Home' }),
        );

        expect(
            await page(app.screen).findByRole('button', {
                name: 'Online Play',
            }),
        ).toBeInTheDocument();
        expect(window.location.pathname).toBe('/');
    });

    it('sends signed-in users away from /login', async () => {
        seedSession();
        const app = await renderApp({ path: '/login' });

        expect(
            await page(app.screen).findByRole('button', { name: 'Logout' }),
        ).toBeInTheDocument();
        expect(window.location.pathname).toBe('/');
    });

    it('creates a guest session on a direct visit to /lobby', async () => {
        const guest = makeAuthResponse({
            userId: '99999999-2222-3333-4444-555555555555',
            username: 'brave_red_otter',
            isGuest: true,
        });
        const fetchMock = stubFetch((url) => {
            if (url.endsWith('/api/auth/guest')) return jsonResponse(guest);
            if (url.endsWith('/api/rooms')) return jsonResponse([]);
            throw new Error(`unexpected request: ${url}`);
        });
        const app = await renderApp({ path: '/lobby' });

        expect(
            await app.screen.findByRole('heading', { name: 'Ready to roll?' }),
        ).toBeInTheDocument();
        expect(
            await app.screen.findByText('brave_red_otter'),
        ).toBeInTheDocument();
        expect(fetchUrls(fetchMock)[0]).toBe(`${API_ORIGIN}/api/auth/guest`);
    });

    it('lets a guest in the lobby open the sign-in screen from the top bar', async () => {
        seedSession({ username: 'lucky_cat', isGuest: true });
        stubFetch((url) => {
            throw new Error(`unexpected request: ${url}`);
        });
        const app = await renderApp({ path: '/lobby' });
        await app.screen.findByRole('heading', { name: 'Ready to roll?' });

        expect(
            app.screen.getByRole('button', { name: 'Local Play' }),
        ).toBeInTheDocument();
        expect(
            app.screen.getByRole('button', { name: 'Online Play' }),
        ).toBeInTheDocument();

        await app.user.click(app.screen.getByRole('button', { name: 'Login' }));

        expect(
            await app.screen.findByRole('heading', { name: 'Welcome back' }),
        ).toBeInTheDocument();
        expect(window.location.pathname).toBe('/login');
    });

    it.each(['/', '/login', '/lobby'])(
        'shows the top bar on %s',
        async (path) => {
            seedSession({ username: 'lucky_cat', isGuest: true });
            stubFetch((url) => {
                throw new Error(`unexpected request: ${url}`);
            });
            const app = await renderApp({ path });
            const bar = topBar(app.screen);

            for (const name of ['Home', 'Login', 'Local Play', 'Online Play']) {
                expect(bar.getByRole('button', { name })).toBeInTheDocument();
            }
            expect(app.screen.getByText('lucky_cat')).toBeInTheDocument();
        },
    );

    it('redirects unknown paths home', async () => {
        const app = await renderApp({ path: '/nope' });

        expect(
            await page(app.screen).findByRole('button', {
                name: 'Online Play',
            }),
        ).toBeInTheDocument();
        expect(window.location.pathname).toBe('/');
    });
});
