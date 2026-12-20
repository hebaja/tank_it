// Deterministic mechanics fixtures. These are NOT learned-policy win-rate tests.
import assert from 'node:assert/strict';
import { launchBrowser, delay } from './browser_client.mjs';

const browser = await launchBrowser();
try {
    const page = await browser.tab();
    const base = process.env.AI_GAME_URL ?? 'http://127.0.0.1:5178/';
    await page.navigate(
        `${base}?practice=1&players=4&aiDiagnostics=1&trainingSeed=42`,
    );
    const s = "window.__tankitGame?.scene.getScene('FullArena')";
    await page.waitFor(`!!${s}?.practiceAI?.policy`);
    const roster = await page.evaluate(
        `(()=>{const s=${s};return [...s.tankRoster.values()].map(t=>({color:t.getColor(),control:t.controlMode,local:t.getIsLocal()}));})()`,
    );
    assert.equal(roster.filter((t) => t.control === 'human').length, 1);
    assert.equal(roster.filter((t) => t.control === 'external').length, 3);
    // Stop bots only during injected mechanical fixtures, after actual model load.
    await page.evaluate(`${s}.practiceAI.destroy()`);
    const soft = await page.evaluate(
        `(()=>{const s=${s},before=s.readCombatWorld(),i=before.cells.indexOf(1),x=i%before.columns,y=Math.floor(i/before.columns);s.blocksLayer.removeTileAt(x,y);return {index:i,before:before.cells[i],after:s.readCombatWorld().cells[i]};})()`,
    );
    assert.equal(soft.before, 1);
    assert.equal(soft.after, 0);
    const oilsBefore = await page.evaluate(
        `${s}.readCombatWorld().oils.length`,
    );
    await page.evaluate(
        `(()=>{const s=${s},b=s.barrelGroup.getChildren().find(b=>b.active);s.destroyBarrel(b);})()`,
    );
    await page.waitFor(`${s}.readCombatWorld().oils.length>${oilsBefore}`);
    await page.evaluate(
        `(()=>{const s=${s},t=s.tankRoster.get(s.agent);s.speedSystem.addOil(t.x,t.y);})()`,
    );
    await page.waitFor(`${s}.tankRoster.get(${s}.agent).getIsSlow()`);
    await page.evaluate(`${s}.deathWallManager.applyStep(0)`);
    const danger = await page.evaluate(
        `(()=>{const s=${s};return s.readCombatWorld().deathStep;})()`,
    );
    assert.equal(danger, 0);
    await page.evaluate(`${s}.deathWallManager.applyStep(1)`);
    assert.equal(
        await page.evaluate(`${s}.tankRoster.get(${s}.agent).active`),
        false,
    );
    const generation = await page.evaluate(`${s}.arenaGeneration`);
    await page.command('Input.dispatchKeyEvent', {
        type: 'keyDown',
        key: 'r',
        code: 'KeyR',
        windowsVirtualKeyCode: 82,
    });
    await page.command('Input.dispatchKeyEvent', {
        type: 'keyUp',
        key: 'r',
        code: 'KeyR',
        windowsVirtualKeyCode: 82,
    });
    await page.waitFor(`${s}.arenaGeneration>${generation}`);
    const reset = await page.evaluate(
        `(()=>{const s=${s},w=s.readCombatWorld();return {tanks:w.tanks.length,ammo:w.tanks.every(t=>t.ammo===1),oil:w.oils.length,wall:w.deathStep,soft:w.cells[${soft.index}]};})()`,
    );
    assert.deepEqual(reset, {
        tanks: 4,
        ammo: true,
        oil: 0,
        wall: -1,
        soft: 1,
    });
    // Queue oil, reset before its 400 ms delay, then let scene time pass normally.
    await page.evaluate(
        `(()=>{const s=${s};s.destroyBarrel(s.barrelGroup.getChildren().find(b=>b.active));s.resetRound();})()`,
    );
    await delay(800);
    assert.equal(
        await page.evaluate(`${s}.readCombatWorld().oils.length`),
        0,
        'Previous-round oil leaked into the new arena',
    );
    assert.deepEqual(page.errors, []);
    console.log(
        JSON.stringify({
            status: 'passed',
            neuralArtifactLoaded: true,
            practiceRoster: roster,
            destructibleMap: true,
            barrelOil: true,
            oilSlowdown: true,
            deathWall: true,
            keyboardReset: true,
            cleanRound: true,
        }),
    );
} finally {
    await browser.close();
}
