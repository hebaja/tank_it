import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test/appHarness';
import { fetchUrls, stubFetch } from '../test/helpers';

describe('LocalPlayScreen', () => {
    const original = window.location;
    let fetchMock: ReturnType<typeof stubFetch>;

    beforeEach(() => {
        fetchMock = stubFetch((url) => {
            throw new Error(`unexpected request: ${url}`);
        });
    });

    afterEach(() => {
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: original,
        });
    });

    /** Clicks Play and returns the URL the browser would open. */
    async function play(app: Awaited<ReturnType<typeof renderApp>>) {
        const button = app.screen.getByRole('button', { name: 'Play' });
        const location = { ...original, href: '' };
        Object.defineProperty(window, 'location', {
            configurable: true,
            value: location,
        });
        await app.user.click(button);
        await vi.waitFor(() => expect(location.href).not.toBe(''));
        return new URL(location.href);
    }

    it('opens the local game with the picked color and mode, without a session', async () => {
        const app = await renderApp({ path: '/local' });
        await app.screen.findByRole('heading', { name: 'Local play' });

        await app.user.click(
            app.screen.getByRole('combobox', { name: 'Tank color' }),
        );
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Red' }),
        );
        await app.user.click(
            app.screen.getByRole('combobox', { name: 'Game mode' }),
        );
        await app.user.click(
            await app.screen.findByRole('option', { name: 'Championship' }),
        );
        const url = await play(app);

        expect(Object.fromEntries(url.searchParams)).toEqual({
            local: '1',
            color: 'red',
            mode: 'championship',
        });
        expect(fetchUrls(fetchMock)).toEqual([]);
        expect(localStorage.getItem('tankit.accessToken')).toBeNull();
    });

    it('keeps the choices the game sends the player back with', async () => {
        const app = await renderApp({
            path: '/local?color=green&mode=championship',
        });
        await app.screen.findByRole('heading', { name: 'Local play' });

        const url = await play(app);

        expect(url.searchParams.get('color')).toBe('green');
        expect(url.searchParams.get('mode')).toBe('championship');
    });
});
