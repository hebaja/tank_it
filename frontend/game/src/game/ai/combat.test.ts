import { describe, expect, it, vi } from 'vitest';
import {
    COMBAT_FEATURES,
    demonstrationAction,
    lineOfSight,
    observeCombat,
    waypoint,
    wallSchedule,
    type CombatWorld,
} from './combat';
import { CombatMotor } from './CombatMotor';
import type { Tank } from '../objects/Tank';

function world(): CombatWorld {
    const tank = {
        id: 'blue',
        x: 96,
        y: 96,
        angle: 0,
        vx: 0,
        vy: 0,
        canFire: true,
        ammo: 1,
        slow: false,
        blocked: false,
    };
    return {
        width: 448,
        height: 448,
        tileSize: 64,
        columns: 7,
        rows: 7,
        cells: Array(49).fill(0),
        tanks: [tank, { ...tank, id: 'red', y: 352, angle: 180 }],
        bullets: [],
        oils: [],
        deathStep: -1,
        time: 0,
    };
}

describe('combat-v2 sensors and demonstrator', () => {
    it('mixes real match timings with explicit hazard episodes without changing defaults', () => {
        expect(wallSchedule(1, 0, 25000, 10000)).toEqual({
            start: 25000,
            interval: 10000,
        });
        expect(wallSchedule(1, 0, 1000, 3000)).toEqual({
            start: 1000,
            interval: 3000,
        });
        expect(wallSchedule(3, 4, 1000, 3000)).toEqual({
            start: 25000,
            interval: 10000,
        });
        expect(wallSchedule(4, 4, 1000, 3000)).toEqual({
            start: 1000,
            interval: 3000,
        });
        expect(() => wallSchedule(1, -1, 1000, 3000)).toThrow(
            'Invalid wall curriculum',
        );
    });
    it('represents the route directly relative to the cannon, not tiny world deltas', () => {
        const state = world();
        const aligned = observeCombat(state, 'blue');
        expect(aligned[14]).toBeCloseTo(0);
        expect(aligned[15]).toBeCloseTo(1);
        state.tanks[0].angle = 90;
        const turned = observeCombat(state, 'blue');
        expect(turned[14]).toBeCloseTo(-1);
        expect(turned[15]).toBeCloseTo(0);
        expect(demonstrationAction(turned)).toBe(3);
    });
    it('has a fixed finite normalized schema and points at the real target', () => {
        const observation = observeCombat(world(), 'blue');
        expect(observation).toHaveLength(COMBAT_FEATURES.length);
        expect(observation).toHaveLength(36);
        expect(
            observation.every((n) => Number.isFinite(n) && n >= -1 && n <= 1),
        ).toBe(true);
        expect(observation[8]).toBeCloseTo(0);
        expect(observation[9]).toBeCloseTo(1);
        expect(demonstrationAction(observation)).toBe(5);
    });
    it('refreshes rays and visibility after a destructible wall disappears', () => {
        const state = world();
        state.cells[3 * 7 + 1] = 1;
        expect(lineOfSight(state, state.tanks[0], state.tanks[1])).toBe(false);
        expect(observeCombat(state, 'blue')[32]).toBe(1);
        state.cells[3 * 7 + 1] = 0;
        expect(observeCombat(state, 'blue')[32]).toBe(0);
        expect(lineOfSight(state, state.tanks[0], state.tanks[1])).toBe(true);
    });
    it('routes around hard walls instead of treating them as shootable', () => {
        const state = world();
        state.cells[2 * 7 + 1] = 2;
        const next = waypoint(state, state.tanks[0], state.tanks[1]);
        expect(next).not.toEqual({ x: 96, y: 160 });
        expect(next.y).toBe(96);
    });
    it('observes enemy bullets and marks the warned edge as unsafe', () => {
        const state = world();
        state.deathStep = 1;
        state.bullets = [{ x: 96, y: 200, vx: 0, vy: -400, ownerId: 'red' }];
        const s = observeCombat(state, 'blue');
        expect(s[24]).toBeGreaterThan(0);
        expect(s[26]).toBe(-1);
        expect(s[31]).toBe(1);
        expect(() => observeCombat(state, 'missing')).toThrow('active tank');
    });
    it('routes away from oil when an equally short dry path is available', () => {
        const state = world();
        state.tanks[1].x = 224;
        state.tanks[1].y = 224;
        const original = waypoint(state, state.tanks[0], state.tanks[1]);
        state.oils = [original];
        const dry = waypoint(state, state.tanks[0], state.tanks[1]);
        expect(dry).not.toEqual(original);
        const observation = observeCombat(state, 'blue');
        expect(
            Math.abs(observation[27]) + Math.abs(observation[28]),
        ).toBeGreaterThan(0);
    });
});

describe('CombatMotor', () => {
    function tank() {
        return {
            active: true,
            setVelocity: vi.fn(),
            applyAction: vi.fn(),
            getIsSlow: () => false,
            getIsLocal: () => true,
        } as unknown as Tank;
    }
    it('pulses turning and shooting only once, independent of frame count', () => {
        const t = tank(),
            motor = new CombatMotor();
        motor.set(t, 3);
        motor.update();
        motor.update();
        expect(t.applyAction).toHaveBeenCalledExactlyOnceWith(3, 6);
        motor.set(t, 5);
        motor.update();
        expect(t.applyAction).toHaveBeenCalledTimes(2);
    });
    it('maintains translation and stops retained actions on clear', () => {
        const t = tank(),
            motor = new CombatMotor();
        motor.set(t, 1);
        motor.update();
        motor.update();
        expect(t.applyAction).toHaveBeenCalledTimes(3);
        motor.clear();
        motor.update();
        expect(t.applyAction).toHaveBeenCalledTimes(3);
        expect(t.setVelocity).toHaveBeenLastCalledWith(0, 0);
    });
    it('abandons retained translation after ownership is lost', () => {
        const t = tank(),
            motor = new CombatMotor();
        motor.set(t, 1);
        vi.spyOn(t, 'getIsLocal').mockReturnValue(false);
        motor.update();
        expect(t.applyAction).toHaveBeenCalledTimes(1);
    });
});
