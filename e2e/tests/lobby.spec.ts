import {
    expect,
    test,
    type APIRequestContext,
    type Browser,
    type Page,
} from '@playwright/test';
import {
    chooseColor,
    createAccount,
    createRoom,
    freshRoomId,
    joinRoom,
    openLobby,
} from './helpers';

/** Two signed-in players, each in their own browser context. */
async function twoPlayers(
    browser: Browser,
    request: APIRequestContext,
    run: (host: Page, guest: Page) => Promise<void>,
): Promise<void> {
    const hostContext = await browser.newContext();
    const guestContext = await browser.newContext();
    try {
        const host = await hostContext.newPage();
        const guest = await guestContext.newPage();
        await openLobby(host, await createAccount(request));
        await openLobby(guest, await createAccount(request));
        await run(host, guest);
    } finally {
        await hostContext.close();
        await guestContext.close();
    }
}

test.describe('lobby', () => {
    test('creates a room and hosts it', async ({ page, request }) => {
        await openLobby(page, await createAccount(request));

        const roomId = await createRoom(page);

        expect(roomId).toMatch(/^[A-Z2-9]{6}$/);
        await expect(page.getByText('Host', { exact: true })).toBeVisible();
        await expect(page.getByText('you', { exact: true })).toBeVisible();
        await expect(page.getByText('Open seat')).toHaveCount(3);
        await expect(
            page.getByRole('button', { name: 'Start Game' }),
        ).toBeDisabled();
        await expect(
            page.getByText('Waiting for at least 2 players.'),
        ).toBeVisible();
    });

    test('joins a custom room with the picked tank color', async ({
        page,
        request,
    }) => {
        const roomId = freshRoomId();
        await openLobby(page, await createAccount(request));

        await joinRoom(page, { roomId, color: 'Red' });

        await expect(
            page.getByRole('heading', { name: `Room: ${roomId}` }),
        ).toBeVisible();
        await expect(page.getByText('Red', { exact: true })).toBeVisible();
        await expect(page.getByText('you', { exact: true })).toBeVisible();
    });

    test('lists an open room and joins it from the list', async ({
        browser,
        request,
    }) => {
        await twoPlayers(browser, request, async (host, guest) => {
            const roomId = await createRoom(host, { color: 'Blue' });

            // The host holds Blue, so the guest needs another color.
            await chooseColor(guest, 'Red');
            // The list polls; refresh so the test does not wait for it.
            await guest.getByRole('button', { name: 'Refresh rooms' }).click();
            await guest
                .getByRole('button', { name: `Join room ${roomId}` })
                .click();

            await expect(
                guest.getByRole('heading', { name: `Room: ${roomId}` }),
            ).toBeVisible();
            await expect(host.getByText('Red', { exact: true })).toBeVisible();
        });
    });

    test('shows a second player joining and leaving the room', async ({
        browser,
        request,
    }) => {
        const roomId = freshRoomId();
        await twoPlayers(browser, request, async (host, guest) => {
            await joinRoom(host, { roomId, color: 'Blue' });
            await joinRoom(guest, { roomId, color: 'Red' });

            // The hub broadcast is what puts the guest on the host's list.
            await expect(host.getByText('Red', { exact: true })).toBeVisible();
            await expect(
                guest.getByText('Blue', { exact: true }),
            ).toBeVisible();
            // The first player in hosts the room.
            await expect(
                guest.locator('li', { hasText: 'Host' }),
            ).toContainText('Blue');

            await guest.getByRole('button', { name: 'Leave room' }).click();
            await expect(
                guest.getByRole('heading', { name: 'Ready to roll?' }),
            ).toBeVisible();
            await expect(host.getByText('Red', { exact: true })).toHaveCount(0);
            await expect(host.getByText('Blue', { exact: true })).toBeVisible();
        });
    });

    test('leaves the room and returns to the join form', async ({
        page,
        request,
    }) => {
        const roomId = freshRoomId();
        await openLobby(page, await createAccount(request));

        await joinRoom(page, { roomId });
        await expect(
            page.getByRole('heading', { name: `Room: ${roomId}` }),
        ).toBeVisible();

        await page.getByRole('button', { name: 'Leave room' }).click();

        await expect(
            page.getByRole('heading', { name: 'Ready to roll?' }),
        ).toBeVisible();
        await expect(
            page.getByRole('button', { name: 'Join', exact: true }),
        ).toBeEnabled();
        await expect(page.getByText('you', { exact: true })).toHaveCount(0);
    });

    test('the host starts once everyone is ready and both move to the game', async ({
        browser,
        request,
    }) => {
        const roomId = freshRoomId();
        await twoPlayers(browser, request, async (host, guest) => {
            await joinRoom(host, { roomId, color: 'Blue' });
            await joinRoom(guest, { roomId, color: 'Red' });
            await expect(host.getByText('Red', { exact: true })).toBeVisible();

            // Only the host gets a start button, and it waits for everyone.
            await expect(
                guest.getByRole('button', { name: 'Start Game' }),
            ).toHaveCount(0);
            const start = host.getByRole('button', { name: 'Start Game' });
            await host.getByRole('button', { name: "I'm ready" }).click();
            await expect(start).toBeDisabled();

            await guest.getByRole('button', { name: "I'm ready" }).click();
            await expect(start).toBeEnabled();
            await start.click();

            for (const page of [host, guest]) {
                await page.waitForURL(
                    (url) => url.searchParams.get('roomId') === roomId,
                );
            }
        });
    });
});
