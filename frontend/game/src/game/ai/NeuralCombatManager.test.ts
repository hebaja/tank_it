import type { Scene } from 'phaser';
import type { Tank } from '../objects/Tank';
import type { CombatWorld } from './combat';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    load: vi.fn(),
    observe: vi.fn(() => Array(36).fill(0)),
}));
vi.mock('./NeuralPolicy', () => ({ loadCombatPolicy: mocks.load }));
vi.mock('./combat', () => ({ observeCombat: mocks.observe }));
import { NeuralCombatManager } from './NeuralCombatManager';

function harness(local = true) {
    const tank = {
        active: true,
        getIsLocal: () => local,
        getIsSlow: () => false,
        getColor: () => 'red',
        setVelocity: vi.fn(),
        applyAction: vi.fn(),
    } as unknown as Tank;
    const notice = {
        setScrollFactor: vi.fn().mockReturnThis(),
        setDepth: vi.fn().mockReturnThis(),
        destroy: vi.fn(),
    };
    const scene = {
        time: { now: 0 },
        add: { text: vi.fn(() => notice) },
    } as unknown as Scene;
    const policy = { action: vi.fn(() => 1) };
    mocks.load.mockResolvedValue(policy);
    const manager = new NeuralCombatManager(
        scene,
        () => [tank],
        () => ({}) as CombatWorld,
    );
    return { manager, tank, scene, policy, notice };
}

describe('neural combat authority and lifecycle', () => {
    beforeEach(() => vi.clearAllMocks());
    it('loads once, decides every 50 ms and sustains translation in between', async () => {
        const { manager, tank, scene, policy } = harness();
        manager.update();
        await Promise.resolve();
        manager.update();
        expect(mocks.load).toHaveBeenCalledTimes(1);
        expect(policy.action).toHaveBeenCalledTimes(1);
        scene.time.now = 25;
        manager.update();
        expect(policy.action).toHaveBeenCalledTimes(1);
        expect(tank.applyAction).toHaveBeenCalledTimes(2);
        scene.time.now = 50;
        manager.update();
        expect(policy.action).toHaveBeenCalledTimes(2);
        manager.clear();
        expect(tank.setVelocity).toHaveBeenLastCalledWith(0, 0);
    });
    it('does not load or apply a policy for a remote bot', () => {
        const { manager, tank } = harness(false);
        manager.update();
        expect(mocks.load).not.toHaveBeenCalled();
        expect(tank.applyAction).not.toHaveBeenCalled();
    });
    it('does not activate a policy which arrives after destruction', async () => {
        const { manager, tank } = harness();
        manager.update();
        manager.destroy();
        await Promise.resolve();
        manager.update();
        expect(tank.applyAction).not.toHaveBeenCalled();
    });
    it('fails visibly in English without running a scripted fallback', async () => {
        const { manager, tank, scene, notice } = harness();
        mocks.load.mockRejectedValue(new Error('Invalid policy'));
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            manager.update();
            await Promise.resolve();
            await Promise.resolve();
            manager.update();
            expect(scene.add.text).toHaveBeenCalledWith(
                160,
                420,
                expect.stringContaining('AI model unavailable'),
                expect.any(Object),
            );
            expect(tank.applyAction).not.toHaveBeenCalled();
            manager.destroy();
            expect(notice.destroy).toHaveBeenCalledOnce();
        } finally {
            error.mockRestore();
        }
    });
});
