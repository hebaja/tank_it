import { expect, it } from 'vitest';
import { AI_CONFIG } from '../config/ai';
import {
    AiBody,
    AiController,
    AiState,
    AiWorld,
    forwardOf,
    wrapDeg,
} from './AiController';
import { NavGrid, Point, TileKind } from './NavGrid';

/**
 * The server has a C# copy of the bot for online matches. This test plays short
 * scenarios with the bot of this folder and compares its settings and keys with
 * `ai-cases.json`; `AiCasesTests.cs` in the backend plays the same scenarios and
 * expects the same.
 *
 * After changing the bot, run `yarn test -u` to write the file again. The backend
 * test then fails until the C# copy has the same change.
 */
interface AiCase {
    /** Rows of tiles: '.' empty, 'o' oil, 's' soft, 'h' hard, 'b' barrel. */
    grid: string[];
    wallStep: number;
    /** x, y, angle. The bot moves by its own keys and stops at solid tiles. */
    bot: number[];
    /** The bot cannot fire from the first to the second of these ticks. */
    reload: number[];
    /** x, y, speed in px/s on both axes, tick of death. */
    enemies: number[][];
    /** x, y, speed in px/s on both axes. */
    bullets: number[][];
    /** Returned in turn by the bot's random(). */
    random: number[];
    /**
     * Two characters per tick: first letter of the state, and the keys as one
     * base 36 digit, (turn + 1) * 6 + (drive + 1) * 2 + fire.
     */
    keys: string;
}

const SIZE = 15;
const TILE = 64;
const TICKS = 150;
const LAST_WARNED_RING = 5;
const KINDS: Record<string, TileKind> = {
    s: TileKind.Soft,
    h: TileKind.Hard,
    b: TileKind.Barrel,
};

/** Small seeded generator (mulberry32), so the scenarios never change. */
function seeded(seed: number): () => number {
    return () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function scenario(seed: number): Omit<AiCase, 'keys'> {
    const random = seeded(seed);
    const int = (min: number, max: number) =>
        min + Math.floor(random() * (max - min + 1));
    const spot = () => int(40, SIZE * TILE - 40);

    const wallStep = random() < 0.5 ? -1 : int(0, 6);
    const walls = random() * 0.35;
    const grid = Array.from({ length: SIZE }, () =>
        Array.from({ length: SIZE }, () =>
            random() < walls ? 'sshb'[int(0, 3)] : random() < 0.05 ? 'o' : '.',
        ).join(''),
    );
    const bot = [spot(), spot(), int(-180, 179)];
    // Nobody starts inside a block.
    const [col, row] = [Math.floor(bot[0] / TILE), Math.floor(bot[1] / TILE)];
    grid[row] = grid[row].slice(0, col) + '.' + grid[row].slice(col + 1);

    const reload = random() < 0.4 ? int(0, TICKS) : TICKS;
    return {
        grid,
        wallStep,
        bot,
        reload: [reload, reload + int(30, 300)],
        enemies: Array.from({ length: int(0, 3) }, () => [
            spot(),
            spot(),
            int(-100, 100),
            int(-100, 100),
            random() < 0.3 ? int(1, TICKS) : TICKS,
        ]),
        bullets: Array.from({ length: int(0, 3) }, () => {
            const from = { x: spot(), y: spot() };
            // Half of them fly at where the bot starts.
            const angle =
                random() < 0.5
                    ? Math.atan2(bot[1] - from.y, bot[0] - from.x)
                    : random() * Math.PI * 2;
            return [
                from.x,
                from.y,
                Math.round(Math.cos(angle) * 400),
                Math.round(Math.sin(angle) * 400),
            ];
        }),
        random: Array.from({ length: 7 }, () => int(0, 99) / 100),
    };
}

function play(data: Omit<AiCase, 'keys'>): string {
    const tiles = data.grid.map((row) => [...row]);
    const buildGrid = () => {
        const grid = new NavGrid(
            SIZE,
            SIZE,
            TILE,
            data.wallStep,
            LAST_WARNED_RING,
        );
        tiles.forEach((row, y) =>
            row.forEach((tile, x) => {
                if (tile === 'o') grid.setOil(x, y);
                else if (tile !== '.') grid.setKind(x, y, KINDS[tile]);
            }),
        );
        return grid;
    };

    let tick = 0;
    const at = (start: number, speed: number) => start + (speed * tick) / 60;
    const bot = { x: data.bot[0], y: data.bot[1], angle: data.bot[2] };
    const self: AiBody = {
        get x() {
            return bot.x;
        },
        get y() {
            return bot.y;
        },
        get angle() {
            return bot.angle;
        },
        active: true,
        getColor: () => 'bot',
        getCanFire: () => tick < data.reload[0] || tick >= data.reload[1],
    };
    const enemies = data.enemies.map(
        ([x, y, vx, vy, death], index): AiBody => ({
            get x() {
                return at(x, vx);
            },
            get y() {
                return at(y, vy);
            },
            angle: 0,
            get active() {
                return tick < death;
            },
            getColor: () => `enemy${index}`,
            getCanFire: () => true,
        }),
    );
    const world: AiWorld = {
        now: () => (tick * 1000) / 60,
        grid: buildGrid,
        enemiesOf: () => enemies,
        threatsTo: () =>
            data.bullets.map(([x, y, vx, vy]) => ({
                x: at(x, vx),
                y: at(y, vy),
                vx,
                vy,
            })),
    };

    let randoms = 0;
    const ai = new AiController(
        world,
        () => data.random[randoms++ % data.random.length],
    );
    let keys = '';
    for (; tick < TICKS; tick++) {
        const { turn, drive, fire } = ai.think(self);
        const digit = (turn + 1) * 6 + (drive + 1) * 2 + (fire ? 1 : 0);
        keys += ai.getState()[0] + digit.toString(36);

        bot.angle = wrapDeg(bot.angle + turn * (drive === 0 ? 2 : 3));
        const forward = forwardOf(bot.angle);
        const ahead = (distance: number): Point => ({
            x: bot.x + forward.x * distance,
            y: bot.y + forward.y * distance,
        });
        const grid = buildGrid();
        if (fire) {
            // Its shots open the way, as in a match.
            const hit = grid.firstBlocker(bot, ahead(1000));
            if (hit && grid.isShootable(hit.col, hit.row))
                tiles[hit.row][hit.col] = '.';
        }
        const next = ahead(drive * 2.5);
        const tile = grid.toTile(next);
        if (!grid.isSolid(tile.col, tile.row)) Object.assign(bot, next);
    }
    return keys;
}

it('decides the same as the C# copy of the bot', async () => {
    const cases = Array.from({ length: 150 }, (_, seed): AiCase => {
        const data = scenario(seed);
        return { ...data, keys: play(data) };
    });

    // The scenarios are only worth something if they reach every decision.
    const all = cases.map((c) => c.keys).join('');
    const states: AiState[] = [
        'idle',
        'flee',
        'dodge',
        'attack',
        'cover',
        'hunt',
    ];
    for (const state of states) expect(all).toContain(state[0]);

    const lines = cases.map((c) => JSON.stringify(c)).join(',\n');
    await expect(
        `{"config":${JSON.stringify(AI_CONFIG)},\n"cases":[\n${lines}\n]}\n`,
    ).toMatchFileSnapshot('./ai-cases.json');
});
