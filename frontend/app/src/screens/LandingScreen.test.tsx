import { within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderApp, type RenderedApp } from '../test/appHarness';
import { page, seedSession } from '../test/helpers';

async function openLanding(app: RenderedApp) {
    await app.screen.findByRole('heading', { name: 'Tank It!' });
}

describe('LandingScreen', () => {
    it('shows the guest state and all action buttons', async () => {
        const app = await renderApp();
        await openLanding(app);

        expect(
            app.screen.getByRole('img', { name: /blue and red tanks/i }),
        ).toBeInTheDocument();
        expect(app.screen.getByText('Guest')).toBeInTheDocument();
        expect(
            page(app.screen).getByRole('button', { name: 'Login' }),
        ).toBeInTheDocument();
        expect(
            page(app.screen).getByRole('button', { name: 'Local Play' }),
        ).toBeInTheDocument();
        expect(
            page(app.screen).getByRole('button', { name: 'Online Play' }),
        ).toBeInTheDocument();
        expect(
            app.screen.getByRole('button', { name: 'Terms & Conditions' }),
        ).toBeInTheDocument();
        expect(app.screen.queryByRole('button', { name: 'Logout' })).toBeNull();
        expect(app.screen.queryByText('gabriel')).toBeNull();
    });

    it('opens the auth screen from Login', async () => {
        const app = await renderApp();
        await openLanding(app);

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Login' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Welcome back' }),
        ).toBeInTheDocument();
        expect(window.location.pathname).toBe('/login');
    });

    it('opens the lobby from Online Play when logged out', async () => {
        const app = await renderApp();
        await openLanding(app);

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Online Play' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Ready to roll?' }),
        ).toBeInTheDocument();
        expect(window.location.pathname).toBe('/lobby');
    });

    it('opens the local play screen from Local Play', async () => {
        const app = await renderApp();
        await openLanding(app);

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Local Play' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Local play' }),
        ).toBeInTheDocument();
        expect(
            app.screen.getByRole('button', { name: 'Play' }),
        ).toBeInTheDocument();
    });

    it('opens the rendered Terms & Conditions from the landing page', async () => {
        const app = await renderApp();
        await openLanding(app);

        await app.user.click(
            app.screen.getByRole('button', { name: 'Terms & Conditions' }),
        );

        const dialog = await app.screen.findByRole('dialog', {
            name: 'Terms & Conditions',
        });
        expect(
            within(dialog).getByRole('heading', {
                name: 'Tank It! — Terms & Conditions',
            }),
        ).toBeInTheDocument();

        await app.user.click(
            within(dialog).getByRole('button', { name: 'Close' }),
        );
        await app.waitFor(() => {
            expect(app.screen.queryByRole('dialog')).toBeNull();
        });
    });

    it('shows the signed-in user and opens the lobby', async () => {
        seedSession();
        const app = await renderApp();
        await openLanding(app);

        expect(app.screen.getByText('gabriel')).toBeInTheDocument();
        expect(
            page(app.screen).getByRole('button', { name: 'Logout' }),
        ).toBeInTheDocument();
        expect(app.screen.queryByRole('button', { name: 'Login' })).toBeNull();

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Online Play' }),
        );

        expect(
            await app.screen.findByRole('heading', { name: 'Ready to roll?' }),
        ).toBeInTheDocument();
    });

    it('logs out back to the guest landing', async () => {
        seedSession();
        const app = await renderApp();
        await openLanding(app);

        await app.user.click(
            page(app.screen).getByRole('button', { name: 'Logout' }),
        );

        expect(await app.screen.findByText('Guest')).toBeInTheDocument();
        expect(window.location.pathname).toBe('/');
        expect(localStorage.getItem('tankit.accessToken')).toBeNull();
        expect(localStorage.getItem('tankit.refreshToken')).toBeNull();
        expect(localStorage.getItem('tankit.user')).toBeNull();
    });
});
