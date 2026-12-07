import { beforeEach, describe, expect, it } from 'vitest';
import {
    AiBody,
    AiController,
    AiWorld,
    Threat,
    hullAngleTowards,
    wrapDeg,
} from './AiController';
import { NavGrid, TileKind } from './NavGrid';

class FakeTank implements AiBody {
    active = true;
    canFire = true;
    constructor(
        public color: string,
        public x: number,
        public y: number,
        public angle = 0,
    ) {}
    getColor() {
        return this.color;
    }
    getCanFire() {
        return this.canFire;
    }
}

class FakeWorld implements AiWorld {
    time = 0;
    tanks: FakeTank[] = [];
    threats: Threat[] = [];
    makeGrid: () => NavGrid = () => new NavGrid(15, 15, 64);
    now() {
        return this.time;
    }
    grid() {
        return this.makeGrid();
    }
    enemiesOf(self: AiBody) {
        return this.tanks.filter((t) => t.getColor() !== self.getColor());
    }
    threatsTo() {
        return this.threats;
    }
}

/** Tile centre in px. */
const c = (tile: number) => tile * 64 + 32;

describe('AiController', () => {
    let world: FakeWorld;
    let bot: FakeTank;
    let ai: AiController;

    beforeEach(() => {
        world = new FakeWorld();
        bot = new FakeTank('green', c(7), c(7));
        world.tanks.push(bot);
        // No aim error: random() = 0.5 maps to 0.
        ai = new AiController(world, () => 0.5);
    });

    it('turns towards a visible enemy and fires once aligned', () => {
        const enemy = new FakeTank('blue', c(7), c(2));
        world.tanks.push(enemy);
        bot.angle = hullAngleTowards(bot, enemy);

        const intent = ai.think(bot);

        expect(ai.getState()).toBe('attack');
        expect(intent.fire).toBe(true);
        expect(intent.turn).toBe(0);
    });

    it('turns before firing when not aligned', () => {
        const enemy = new FakeTank('blue', c(12), c(7));
        world.tanks.push(enemy);
        bot.angle = wrapDeg(hullAngleTowards(bot, enemy) - 40);

        const intent = ai.think(bot);

        expect(ai.getState()).toBe('attack');
        expect(intent.fire).toBe(false);
        expect(intent.turn).toBe(1);
    });

    it('respects the fire cooldown', () => {
        const enemy = new FakeTank('blue', c(7), c(2));
        world.tanks.push(enemy);
        bot.angle = hullAngleTowards(bot, enemy);

        expect(ai.think(bot).fire).toBe(true);
        world.time += 16;
        expect(ai.think(bot).fire).toBe(false);
    });

    it('hunts along a path when no enemy is visible', () => {
        world.makeGrid = () => {
            const g = new NavGrid(15, 15, 64);
            for (let row = 3; row <= 11; row++)
                g.setKind(9, row, TileKind.Hard);
            return g;
        };
        world.tanks.push(new FakeTank('blue', c(12), c(7)));

        ai.think(bot);

        expect(ai.getState()).toBe('hunt');
    });

    it('shoots a soft block that is in its path', () => {
        world.makeGrid = () => {
            const g = new NavGrid(15, 15, 64);
            for (let row = 0; row < 15; row++) g.setKind(8, row, TileKind.Hard);
            g.setKind(8, 7, TileKind.Soft);
            return g;
        };
        world.tanks.push(new FakeTank('blue', c(12), c(7)));
        bot.angle = hullAngleTowards(bot, { x: c(8), y: c(7) });

        const intent = ai.think(bot);

        expect(ai.getState()).toBe('hunt');
        expect(intent.fire).toBe(true);
        expect(intent.drive).toBe(0);
    });

    it('flees a tile the death wall is about to explode', () => {
        bot.x = c(1);
        bot.y = c(7);
        world.makeGrid = () => new NavGrid(15, 15, 64, 1, 5);
        world.tanks.push(new FakeTank('blue', c(7), c(7)));
        // Facing the centre (east).
        bot.angle = hullAngleTowards(bot, { x: c(2), y: c(7) });

        const intent = ai.think(bot);

        expect(ai.getState()).toBe('flee');
        expect(intent.drive).toBe(1);
    });

    it('dodges a projectile heading at it', () => {
        world.tanks.push(new FakeTank('blue', c(1), c(1)));
        // Coming from the west along the bot's row.
        world.threats = [{ x: c(4), y: c(7), vx: 400, vy: 0 }];
        // Hull pointing north: moving along it leaves the line of fire.
        bot.angle = hullAngleTowards(bot, { x: c(7), y: c(6) });

        const intent = ai.think(bot);

        expect(ai.getState()).toBe('dodge');
        expect(intent.drive).not.toBe(0);
        expect(intent.fire).toBe(false);
    });

    it('ignores projectiles flying away', () => {
        world.tanks.push(new FakeTank('blue', c(1), c(1)));
        world.threats = [{ x: c(4), y: c(7), vx: -400, vy: 0 }];

        ai.think(bot);

        expect(ai.getState()).not.toBe('dodge');
    });

    it('takes cover while reloading if an enemy can see it', () => {
        world.makeGrid = () => {
            const g = new NavGrid(15, 15, 64);
            g.setKind(8, 6, TileKind.Hard);
            return g;
        };
        world.tanks.push(new FakeTank('blue', c(12), c(6)));
        bot.canFire = false;

        ai.think(bot);

        expect(ai.getState()).toBe('cover');
    });

    it('backs out when stuck driving into something', () => {
        world.makeGrid = () => {
            const g = new NavGrid(15, 15, 64);
            for (let row = 3; row <= 11; row++)
                g.setKind(9, row, TileKind.Hard);
            return g;
        };
        world.tanks.push(new FakeTank('blue', c(12), c(7)));
        // Face the first waypoint so the bot starts by driving forward.
        const first = world
            .grid()
            .findPath({ col: 7, row: 7 }, { col: 12, row: 7 })[0];
        bot.angle = hullAngleTowards(bot, {
            x: c(first.col),
            y: c(first.row),
        });

        expect(ai.think(bot).drive).toBe(1);

        // The bot never actually moves.
        const drives: number[] = [];
        for (let t = 16; t <= 800; t += 16) {
            world.time = t;
            drives.push(ai.think(bot).drive);
        }

        expect(drives.slice(0, 40).every((d) => d === 1)).toBe(true);
        expect(drives[drives.length - 1]).toBe(-1);
    });

    it('does nothing without enemies', () => {
        const intent = ai.think(bot);

        expect(ai.getState()).toBe('idle');
        expect(intent).toEqual({ turn: 0, drive: 0, fire: false });
    });
});
