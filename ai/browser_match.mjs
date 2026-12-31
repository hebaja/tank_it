// Invoked by the opt-in C# integration test, with isolated test tokens in env.
import assert from 'node:assert/strict';
import { launchBrowser, delay } from './browser_client.mjs';

const browser = await launchBrowser();
try {
    const makePage = async (color, token) => {
        const page = await browser.tab();
        const params = new URLSearchParams({
            roomId: process.env.AI_TEST_ROOM,
            color,
            hubUrl: process.env.AI_TEST_HUB_URL,
            champId: process.env.AI_TEST_CHAMP,
            aiDiagnostics: '1',
            mode: process.env.AI_TEST_MODE ?? 'single',
        });
        const session = {
            accessToken: token,
            refreshToken: 'isolated-test-only',
            accessTokenExpiresAt: new Date(Date.now() + 3600000).toISOString(),
            userId: color,
            username: `Test ${color}`,
        };
        await page.navigate(
            `${process.env.TANKIT_BROWSER_GAME_URL}?${params}`,
            `sessionStorage.setItem('tankit.game.session',${JSON.stringify(JSON.stringify(session))});`,
        );
        await page.waitFor(
            `window.__tankitGame?.scene.getScene('Game')?.tankRoster?.size===4`,
        );
        return page;
    };
    const blue = await makePage('blue', process.env.AI_TEST_TOKEN_BLUE);
    const green = await makePage('green', process.env.AI_TEST_TOKEN_GREEN);
    const scene = "window.__tankitGame.scene.getScene('Game')";
    const diagnostic = `(()=>{const s=${scene};return {active:s.sys.isActive(),overlay:window.__tankitGame.scene.isActive('Overlay'),generation:s.arenaGeneration,ended:s.matchManager.ended,networkLost:s.networkLost,wall:s.deathWallManager.getStep(),orphans:[...s.orphanColors],tanks:[...s.tankRoster.values()].map(t=>({color:t.getColor(),active:t.active,local:t.getIsLocal(),x:t.x,y:t.y}))};})()`;
    await blue.waitFor(`!!${scene}.tankRoster.get('red').brain`);
    assert.equal(
        await blue.evaluate(`${scene}.tankRoster.get('blue').controlMode`),
        'human',
    );
    assert.equal(
        await green.evaluate(`${scene}.tankRoster.get('red').getIsLocal()`),
        false,
    );
    await blue.command('Page.bringToFront');
    const initial = await blue.evaluate(
        `[${scene}.tankRoster.get('blue').x,${scene}.tankRoster.get('blue').y]`,
    );
    await blue.command('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'w',
        code: 'KeyW',
        windowsVirtualKeyCode: 87,
    });
    await blue.waitFor(
        `(()=>{const t=${scene}.tankRoster.get('blue');return Math.hypot(t.x-${initial[0]},t.y-${initial[1]})>5})()`,
        3000,
    );
    const keyState = await blue.evaluate(
        `(()=>{const s=${scene},t=s.tankRoster.get('blue');return {key:t.controls.W.isDown,local:t.getIsLocal(),active:t.active,sceneActive:s.sys.isActive(),velocity:{x:t.body?.velocity.x,y:t.body?.velocity.y},blocked:t.body?.blocked,fps:window.__tankitGame.loop.actualFps}})()`,
    );
    await blue.command('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'w',
        code: 'KeyW',
        windowsVirtualKeyCode: 87,
    });
    const moved = await blue.evaluate(
        `[${scene}.tankRoster.get('blue').x,${scene}.tankRoster.get('blue').y]`,
    );
    assert(
        Math.hypot(initial[0] - moved[0], initial[1] - moved[1]) > 5,
        `Human keyboard movement was lost: ${JSON.stringify({ initial, moved, keyState })}`,
    );
    const original = await blue.evaluate(
        `Object.fromEntries(['red','dark'].map(c=>{const t=${scene}.tankRoster.get(c);return[c,[t.x,t.y,t.angle]]}))`,
    );
    await delay(750);
    const current = await blue.evaluate(
        `Object.fromEntries(['red','dark'].map(c=>{const t=${scene}.tankRoster.get(c);return[c,[t.x,t.y,t.angle]]}))`,
    );
    assert.notDeepEqual(original, current, 'Bots did not act');
    await blue.close();
    await green.waitFor(
        `${scene}.tankRoster.get('red').getIsLocal() && !!${scene}.tankRoster.get('red').brain`,
    );
    // Continue the actual match; no forced winner, teleports or scripted fallback.
    await green.waitFor(
        `window.__tankitGame.scene.isActive('Overlay')`,
        110000,
        diagnostic,
    );
    assert.deepEqual(green.errors, []);
    if (process.env.AI_TEST_MODE === 'championship') {
        const generation = await green.evaluate(`${scene}.arenaGeneration`);
        await green.evaluate(
            `${scene}.events.emit('champ_next_match_requested')`,
        );
        await green.waitFor(
            `${scene}.arenaGeneration > ${generation} && ${scene}.sys.isActive()`,
        );
        assert.equal(
            await green.evaluate(`${scene}.matchManager.ended`),
            false,
        );
        await green.waitFor(
            `window.__tankitGame.scene.isActive('Overlay')`,
            110000,
            diagnostic,
        );
        assert.deepEqual(green.errors, []);
    }
    console.log(
        JSON.stringify({
            status: 'passed',
            humanKeyboard: true,
            ruleBasedBots: true,
            leaseTransferred: true,
            completeMatch: true,
            rounds: process.env.AI_TEST_MODE === 'championship' ? 2 : 1,
        }),
    );
} finally {
    await browser.close();
}
