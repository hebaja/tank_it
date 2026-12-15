import { beforeEach, describe, expect, it, vi } from 'vitest';

const tankMock = vi.hoisted(() => {
    const instances: Tank[] = [];
    class Tank {
        static preload = vi.fn();
        active = true;
        args: unknown[];
        update = vi.fn();
        setEnemyTank = vi.fn();
        destroy = vi.fn(() => {
            this.active = false;
        });

        constructor(...args: unknown[]) {
            this.args = args;
            instances.push(this);
        }
    }
    return { Tank, instances };
});

const projectileMock = vi.hoisted(() => ({
    Projectile: class {
        static preload: ReturnType<typeof vi.fn> = vi.fn();
    },
}));
const ammoMock = vi.hoisted(() => ({
    AmmoGauge: class {
        static preload: ReturnType<typeof vi.fn> = vi.fn();
    },
}));

vi.mock('phaser', () => ({
    Scene: class {},
    Scenes: { Events: { UPDATE: 'update' } },
}));
vi.mock('../objects/Tank', () => tankMock);
vi.mock('../objects/Projectile', () => projectileMock);
vi.mock('../objects/AmmoGauge', () => ammoMock);

import { Color } from '../config/color';
import { TrainingScene } from './TrainingScene';

function createScene() {
    const background = { depth: 0 };
    const map = {
        widthInPixels: 960,
        heightInPixels: 960,
        addTilesetImage: vi.fn(() => ({})),
        createLayer: vi.fn(() => background),
        getObjectLayer: vi.fn(() => ({
            objects: [
                {
                    x: 32,
                    y: 32,
                    properties: [
                        { name: 'type_color', value: Color.blue },
                        { name: 'angle', value: 0 },
                    ],
                },
                {
                    x: 32,
                    y: 928,
                    properties: [
                        { name: 'type_color', value: Color.red },
                        { name: 'angle', value: 180 },
                    ],
                },
                {
                    x: 928,
                    y: 928,
                    properties: [
                        { name: 'type_color', value: Color.green },
                        { name: 'angle', value: 180 },
                    ],
                },
            ],
        })),
    };
    const tankGroup = {};
    const projectileGroup = {};
    const collider = vi.fn();
    const scene = Object.assign(new TrainingScene(), {
        load: {
            setPath: vi.fn(),
            tilemapTiledJSON: vi.fn(),
            image: vi.fn(),
        },
        scale: { width: 1280 },
        cameras: { main: { setScroll: vi.fn() } },
        make: { tilemap: vi.fn(() => map) },
        physics: {
            world: { setBounds: vi.fn() },
            add: {
                group: vi
                    .fn()
                    .mockReturnValueOnce(tankGroup)
                    .mockReturnValueOnce(projectileGroup),
                collider,
            },
        },
        events: { off: vi.fn() },
    });
    return { scene, map, tankGroup, projectileGroup, collider };
}

describe('TrainingScene base', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        tankMock.instances.length = 0;
    });

    it('preloads the arena, tanks, projectiles and required ammo UI', () => {
        const { scene } = createScene();
        scene.preload();

        expect(scene.load.setPath).toHaveBeenCalledWith('assets');
        expect(scene.load.tilemapTiledJSON).toHaveBeenCalledWith(
            'level',
            'map/tanks_map.json',
        );
        expect(tankMock.Tank.preload).toHaveBeenCalledWith(scene);
        expect(projectileMock.Projectile.preload).toHaveBeenCalledWith(scene);
        expect(ammoMock.AmmoGauge.preload).toHaveBeenCalledWith(scene);
    });

    it('reuses only the background and creates a blue agent and red target', () => {
        const { scene, map } = createScene();
        scene.create();

        expect(map.createLayer).toHaveBeenCalledExactlyOnceWith(
            'background',
            expect.any(Array),
        );
        expect(scene.physics.world.setBounds).toHaveBeenCalledWith(
            0,
            0,
            960,
            960,
        );
        expect(scene.cameras.main.setScroll).toHaveBeenCalledWith(-160, 0);
        expect(tankMock.instances).toHaveLength(2);
        const [agent, target] = tankMock.instances;
        expect(agent.args.slice(1, 5)).toEqual([32, 32, 0, Color.blue]);
        expect(agent.args[7]).toBe(true);
        expect(target.args.slice(1, 5)).toEqual([32, 928, 180, Color.red]);
        expect(target.args[7]).toBe(false);
        expect(agent.setEnemyTank).toHaveBeenCalledWith(target);
        expect(target.setEnemyTank).toHaveBeenCalledWith(agent);
        expect(scene.events.off).toHaveBeenCalledWith(
            'update',
            agent.update,
            agent,
        );
        expect(scene.events.off).toHaveBeenCalledWith(
            'update',
            target.update,
            target,
        );
    });

    it('rejects an arena without both required tank spawns', () => {
        const { scene, map } = createScene();
        map.getObjectLayer.mockReturnValue({ objects: [] });

        expect(() => scene.create()).toThrow(
            'Training requires blue and red tank spawns',
        );
        expect(tankMock.instances).toHaveLength(0);
    });

    it('destroys a hit target once without applying training rewards', () => {
        const { scene, collider } = createScene();
        scene.create();
        const [agent, target] = tankMock.instances;
        const projectile = {
            active: true,
            getOwner: () => agent,
            destroy: vi.fn(),
        };
        const hit = collider.mock.calls[1][2];

        hit(projectile, target);
        hit(projectile, target);

        expect(target.destroy).toHaveBeenCalledTimes(1);
        expect(projectile.destroy).toHaveBeenCalledTimes(1);
    });

    it('ignores a projectile colliding with its own tank', () => {
        const { scene, collider } = createScene();
        scene.create();
        const [agent] = tankMock.instances;
        const projectile = {
            active: true,
            getOwner: () => agent,
            destroy: vi.fn(),
        };

        collider.mock.calls[1][2](projectile, agent);

        expect(agent.destroy).not.toHaveBeenCalled();
        expect(projectile.destroy).not.toHaveBeenCalled();
    });

    it('destroys two active projectiles when they collide', () => {
        const { scene, collider } = createScene();
        scene.create();
        const first = { active: true, destroy: vi.fn() };
        const second = { active: true, destroy: vi.fn() };

        collider.mock.calls[2][2](first, second);

        expect(first.destroy).toHaveBeenCalledTimes(1);
        expect(second.destroy).toHaveBeenCalledTimes(1);
    });
});
