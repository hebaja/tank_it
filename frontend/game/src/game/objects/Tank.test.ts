import type { Scene } from 'phaser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class TestEventEmitter {
    private listeners = new Map<
        string,
        Array<{ callback: (...args: unknown[]) => void; context?: unknown }>
    >();

    on(
        event: string,
        callback: (...args: unknown[]) => void,
        context?: unknown,
    ) {
        const listeners = this.listeners.get(event) ?? [];
        listeners.push({ callback, context });
        this.listeners.set(event, listeners);
        return this;
    }

    off(
        event: string,
        callback: (...args: unknown[]) => void,
        context?: unknown,
    ) {
        const listeners = this.listeners.get(event) ?? [];
        this.listeners.set(
            event,
            listeners.filter(
                (listener) =>
                    listener.callback !== callback ||
                    listener.context !== context,
            ),
        );
        return this;
    }

    emit(event: string, ...args: unknown[]) {
        const listeners = this.listeners.get(event) ?? [];
        listeners.forEach((listener) =>
            listener.callback.apply(listener.context, args),
        );
        return this;
    }
}

const sessionMock = vi.hoisted(() => ({
    sessionConfig: {
        roomId: 'room-1',
        localColor: 'blue',
    },
}));

const phaserMock = vi.hoisted(() => {
    class Sprite {
        scene: unknown;
        x: number;
        y: number;
        angle = 0;
        body = {
            velocity: { x: 0, y: 0 },
            setImmovable: vi.fn(),
            pushable: true,
        };
        active = true;

        constructor(scene: unknown, x: number, y: number) {
            this.scene = scene;
            this.x = x;
            this.y = y;
        }

        setCollideWorldBounds() {}
        setVelocity() {}
        destroy() {
            this.active = false;
        }
    }

    return {
        Sprite,
        Physics: { Arcade: { Sprite } },
        Input: {
            Keyboard: {
                KeyCodes: {
                    A: 'A',
                    D: 'D',
                    W: 'W',
                    S: 'S',
                    LEFT: 'LEFT',
                    RIGHT: 'RIGHT',
                    UP: 'UP',
                    DOWN: 'DOWN',
                    SPACE: 'SPACE',
                },
                JustDown: vi.fn(),
            },
        },
        Scenes: { Events: { UPDATE: 'update' } },
        Math: {
            DegToRad: (degrees: number) => (degrees * Math.PI) / 180,
        },
    };
});

const ammoMock = vi.hoisted(() => {
    const instances: FakeAmmoGauge[] = [];

    class FakeAmmoGauge {
        canFire = true;
        consumeGauge = vi.fn();
        destroy = vi.fn();

        constructor() {
            instances.push(this);
        }

        getCanFire() {
            return this.canFire;
        }
    }

    return { AmmoGauge: FakeAmmoGauge, instances };
});

const projectileMock = vi.hoisted(() => {
    const instances: FakeProjectile[] = [];

    class FakeProjectile {
        id: string;
        args: unknown[];
        depth = 0;
        destroyed = false;
        private destroyListeners: Array<() => void> = [];

        constructor(...args: unknown[]) {
            this.args = args;
            this.id = args[1] as string;
            instances.push(this);
        }

        getId() {
            return this.id;
        }

        once(event: string, callback: () => void) {
            if (event === 'destroy') this.destroyListeners.push(callback);
        }

        destroy() {
            this.destroyed = true;
            this.destroyListeners.forEach((callback) => callback());
        }
    }

    return { Projectile: FakeProjectile, instances };
});

vi.mock('phaser', () => ({
    Physics: phaserMock.Physics,
    Input: phaserMock.Input,
    Scenes: phaserMock.Scenes,
    Math: phaserMock.Math,
}));
vi.mock('./AmmoGauge', () => ({ AmmoGauge: ammoMock.AmmoGauge }));
vi.mock('./Projectile', () => ({ Projectile: projectileMock.Projectile }));
vi.mock('../../net/sessionConfig', () => sessionMock);

import type { ProjectilePayload } from '../../net/contracts';
import { GameEvent } from '../config/events';
import { Color } from '../config/color';
import type { TankMovedPayload } from '../../net/contracts';
import { Tank } from './Tank';

const payload: ProjectilePayload = {
    roomId: 'room-1',
    ownerId: 'red',
    projectileId: 'remote-projectile',
    origin: { x: 500, y: 600 },
    angle: 180,
    color: 'red',
    timestamp: 999,
    sequence: 4,
};

function createScene(
    events: TestEventEmitter = new TestEventEmitter(),
    keys = {
        A: { isDown: false },
        D: { isDown: false },
        W: { isDown: false },
        S: { isDown: false },
        LEFT: { isDown: false },
        RIGHT: { isDown: false },
        UP: { isDown: false },
        DOWN: { isDown: false },
        SPACE: { isDown: false },
    },
) {
    const spark = {
        destroy: vi.fn(),
        setPosition: vi.fn(),
        angle: 0,
        depth: 0,
    };

    return {
        events,
        input: {
            keyboard: {
                addKeys: vi.fn(() => ({
                    ...keys,
                })),
            },
        },
        physics: {
            add: { existing: vi.fn() },
            world: { bounds: { width: 1000, height: 1000 } },
            velocityFromAngle: vi.fn((angle: number, speed: number) => ({
                x: angle,
                y: speed,
            })),
        },
        add: {
            existing: vi.fn(),
            sprite: vi.fn(() => spark),
        },
        time: {
            now: 0,
            delayedCall: vi.fn(),
        },
    } as unknown as Scene;
}

function createTank(isLocal: boolean) {
    const scene = createScene();
    const tank = new Tank(
        scene,
        100,
        200,
        90,
        Color.blue,
        { add: vi.fn() } as never,
        { add: vi.fn() } as never,
        isLocal,
    );

    return {
        tank,
        scene,
        ammo: ammoMock.instances[ammoMock.instances.length - 1],
    };
}

describe('Tank', () => {
    it('preserves external velocity instead of resetting it every update', () => {
        const { tank } = createTank(true);
        tank.setControlMode('external');
        const velocity = vi.spyOn(tank, 'setVelocity');
        const human = vi.spyOn(tank, 'humanControl');
        const ai = vi.spyOn(tank, 'aiControl');
        tank.update();
        expect(velocity).not.toHaveBeenCalled();
        expect(human).not.toHaveBeenCalled();
        expect(ai).not.toHaveBeenCalled();
    });

    it('estimates remote combat velocity without driving the remote physics body', () => {
        const { tank, scene } = createTank(false);
        const payload = {
            roomId: 'room-1',
            playerId: 'blue',
            position: { x: 100, y: 200 },
            rotation: 90,
            timestamp: 0,
            sequence: 1,
        };
        tank.receiveRemoteState(payload);
        scene.time.now = 100;
        tank.receiveRemoteState({
            ...payload,
            position: { x: 110, y: 200 },
            sequence: 2,
        });
        expect(tank.getCombatVelocity()).toEqual({ x: 100, y: 0 });
        scene.time.now = 300;
        expect(tank.getCombatVelocity()).toEqual({ x: 0, y: 0 });
        expect(tank.body?.velocity.x).toBe(0);
    });
    beforeEach(() => {
        vi.clearAllMocks();
        ammoMock.instances.length = 0;
        projectileMock.instances.length = 0;
    });

    it('local fire consumes ammo once and emits a fire payload', () => {
        const events = new TestEventEmitter();
        const fireListener = vi.fn();
        events.on(GameEvent.ProjectileFire, fireListener);

        const tank = new Tank(
            createScene(events),
            100,
            200,
            90,
            Color.blue,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            true,
        );
        const ammo = ammoMock.instances[0];

        tank.fire();

        expect(ammo.consumeGauge).toHaveBeenCalledTimes(1);
        expect(projectileMock.instances).toHaveLength(1);
        expect(fireListener).toHaveBeenCalledTimes(1);

        const fired = fireListener.mock.calls[0][0] as ProjectilePayload;
        expect(fired.roomId).toBe('room-1');
        expect(fired.ownerId).toBe(Color.blue);
        expect(fired.color).toBe(Color.blue);
        expect(fired.origin.x).toBeCloseTo(80, 6);
        expect(fired.origin.y).toBeCloseTo(200, 6);
        expect(fired.angle).toBe(90);
        expect(fired.sequence).toBe(0);
    });

    it('does not fire locally while the ammo gauge is locked', () => {
        const events = new TestEventEmitter();
        const failListener = vi.fn();
        events.on(GameEvent.ProjectileFireFail, failListener);

        const tank = new Tank(
            createScene(events),
            100,
            200,
            0,
            Color.blue,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            true,
        );
        const ammo = ammoMock.instances[0];
        ammo.canFire = false;

        tank.fire();

        expect(failListener).toHaveBeenCalledTimes(1);
        expect(projectileMock.instances).toHaveLength(0);
        expect(ammo.consumeGauge).not.toHaveBeenCalled();
    });

    it('remote fire consumes ammo once without emitting a local payload', () => {
        const events = new TestEventEmitter();
        const fireListener = vi.fn();
        events.on(GameEvent.ProjectileFire, fireListener);

        const tank = new Tank(
            createScene(events),
            100,
            200,
            0,
            Color.red,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            false,
        );
        const ammo = ammoMock.instances[0];

        tank.fireRemoteProjectile(payload);

        expect(fireListener).not.toHaveBeenCalled();
        expect(ammo.consumeGauge).toHaveBeenCalledTimes(1);
        expect(projectileMock.instances).toHaveLength(1);
    });

    it('makes remote tank bodies immovable and leaves local bodies pushable', () => {
        const remote = createTank(false).tank;
        const local = createTank(true).tank;
        const remoteBody = remote.body as unknown as {
            setImmovable: ReturnType<typeof vi.fn>;
            pushable: boolean;
        };
        const localBody = local.body as unknown as {
            setImmovable: ReturnType<typeof vi.fn>;
            pushable: boolean;
        };

        expect(remoteBody.setImmovable).toHaveBeenCalledWith(true);
        expect(remoteBody.pushable).toBe(false);
        expect(localBody.setImmovable).not.toHaveBeenCalled();
        expect(localBody.pushable).toBe(true);
    });

    it('does not drop an authoritative remote shot because of local reload drift', () => {
        const { tank, ammo } = createTank(false);
        ammo.canFire = false;
        tank.fireRemoteProjectile(payload);
        expect(projectileMock.instances).toHaveLength(1);
        expect(ammo.consumeGauge).toHaveBeenCalledTimes(1);
    });

    it('does not re-broadcast a delayed remote shot after a bot ownership transfer', () => {
        const { tank, scene, ammo } = createTank(false);
        const sent = vi.fn();
        scene.events.on(GameEvent.ProjectileFire, sent);
        tank.setLocallyControlled(true);
        tank.setControlMode('external');
        tank.fireRemoteProjectile(payload);
        expect(sent).not.toHaveBeenCalled();
        expect(ammo.consumeGauge).toHaveBeenCalledTimes(1);
    });

    it('uses the server-provided origin and angle for remote shots', () => {
        const { tank } = createTank(false);

        tank.fireRemoteProjectile(payload);

        const args = projectileMock.instances[0].args;
        expect(args[1]).toBe('remote-projectile');
        expect(args[2]).toEqual({ x: 500, y: 600 });
        expect(args[3]).toBe(180);
    });

    it.each([
        [0, 100, 220],
        [90, 80, 200],
        [180, 100, 180],
        [270, 120, 200],
    ])('computes the projectile origin at angle %s', (angle, x, y) => {
        const { tank } = createTank(true);
        tank.angle = angle;

        const origin = tank.getProjectileOrigin(20);

        expect(origin.x).toBeCloseTo(x, 6);
        expect(origin.y).toBeCloseTo(y, 6);
    });

    it('moves local tanks from input and emits sequenced movement state', () => {
        const events = new TestEventEmitter();
        const moveListener = vi.fn();
        events.on(GameEvent.TankMove, moveListener);
        const keys = {
            A: { isDown: true },
            D: { isDown: false },
            W: { isDown: false },
            S: { isDown: true },
            LEFT: { isDown: false },
            RIGHT: { isDown: false },
            UP: { isDown: false },
            DOWN: { isDown: false },
            SPACE: { isDown: false },
        };
        const scene = createScene(events, keys);
        (scene as unknown as { time: { now: number } }).time.now = 100;
        const tank = new Tank(
            scene,
            100,
            200,
            90,
            Color.blue,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            true,
        );

        Object.assign(tank, { controlMode: 'human' });
        tank.update();

        expect(tank.angle).toBe(88);
        expect(scene.physics.velocityFromAngle).toHaveBeenCalledWith(-2, 150);
        expect(moveListener).toHaveBeenCalledWith(
            expect.objectContaining({
                roomId: 'room-1',
                playerId: Color.blue,
                position: { x: 100, y: 200 },
                rotation: 88,
                sequence: 0,
            }),
        );
    });

    it('keeps arrow-key controls and the moving turn boost in human mode', () => {
        const { tank, scene } = createTank(true);
        const keys = vi.mocked(scene.input.keyboard!.addKeys).mock.results[0]
            .value as {
            LEFT: { isDown: boolean };
            UP: { isDown: boolean };
        };
        keys.LEFT.isDown = true;
        keys.UP.isDown = true;
        tank.body!.velocity.x = 10;
        Object.assign(tank, { controlMode: 'human' });

        tank.update();

        expect(tank.angle).toBe(87);
        expect(scene.physics.velocityFromAngle).toHaveBeenCalledWith(177, 150);
    });

    it('keeps keyboard input separate from AI control', () => {
        const { tank, scene } = createTank(true);
        const keys = vi.mocked(scene.input.keyboard!.addKeys).mock.results[0]
            .value as { A: { isDown: boolean } };
        keys.A.isDown = true;

        tank.setControlMode('ai');
        tank.update();

        expect(tank.angle).toBe(90);
        expect(scene.physics.velocityFromAngle).not.toHaveBeenCalled();
    });

    it('preserves normalized observations and the shortest aiming angle', () => {
        const { tank } = createTank(true);
        const enemy = createTank(false).tank;
        enemy.y = 500;

        expect(tank.getObservation(enemy)).toEqual([0.5, 0, 0.3, 1, 0, -0.5]);

        tank.angle = 180;
        enemy.x = 400;
        enemy.y = 200;
        expect(tank.getObservation(enemy)).toEqual([1, 0.3, 0, 1, 0, 0.5]);
    });

    it('consumes accumulated rewards only once', () => {
        const { tank } = createTank(true);
        tank.addReward(50);
        tank.addReward(-10);

        expect(tank.consumeReward()).toBe(40);
        expect(tank.consumeReward()).toBe(0);
    });

    it('spaces aligned AI shots and stops acting when the enemy is destroyed', () => {
        const { tank, scene } = createTank(true);
        const enemy = createTank(false).tank;
        tank.angle = 0;
        enemy.y = 500;
        tank.setEnemyTank(enemy);
        const fire = vi.spyOn(tank, 'fire').mockImplementation(() => {});

        tank.aiControl();
        tank.aiControl();
        expect(fire).toHaveBeenCalledTimes(1);

        (scene.time as unknown as { now: number }).now = 300;
        tank.aiControl();
        expect(fire).toHaveBeenCalledTimes(2);
        expect(tank.isEpisodeDone()).toBe(false);

        enemy.destroy();
        tank.aiControl();
        expect(fire).toHaveBeenCalledTimes(2);
        expect(tank.isEpisodeDone()).toBe(true);
    });

    it('applies the latest received state to remote tanks during update', () => {
        const scene = createScene();
        const tank = new Tank(
            scene,
            100,
            200,
            90,
            Color.red,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            false,
        );
        const remote: TankMovedPayload = {
            roomId: 'room-1',
            playerId: Color.red,
            position: { x: 320, y: 440 },
            rotation: 180,
            sequence: 2,
            timestamp: 123,
        };

        tank.receiveRemoteState(remote);
        tank.update();

        expect(tank.x).toBe(320);
        expect(tank.y).toBe(440);
        expect(tank.angle).toBe(180);
    });

    it('drives ai tanks from their brain without a keyboard', () => {
        const events = new TestEventEmitter();
        const fireListener = vi.fn();
        events.on(GameEvent.ProjectileFire, fireListener);
        const scene = createScene(events);
        (scene as unknown as { time: { now: number } }).time.now = 100;
        const tank = new Tank(
            scene,
            100,
            200,
            90,
            Color.green,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            true,
        );
        const think = vi.fn(() => ({
            turn: 1 as const,
            drive: 1 as const,
            fire: true,
        }));
        tank.setControlMode('ai');
        tank.setBrain({ think });

        tank.update();

        expect(think).toHaveBeenCalledWith(tank);
        expect(tank.angle).toBe(92);
        expect(scene.physics.velocityFromAngle).toHaveBeenCalledWith(182, 150);
        expect(fireListener).toHaveBeenCalledWith(
            expect.objectContaining({ ownerId: Color.green }),
        );
        expect(ammoMock.instances[0].consumeGauge).toHaveBeenCalledTimes(1);
        expect(tank.getIsLocal()).toBe(true);
    });

    it('reports a failed ai shot with the ai color', () => {
        const events = new TestEventEmitter();
        const failListener = vi.fn();
        events.on(GameEvent.ProjectileFireFail, failListener);
        const tank = new Tank(
            createScene(events),
            100,
            200,
            0,
            Color.red,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            true,
        );
        ammoMock.instances[0].canFire = false;

        tank.fire();

        expect(failListener).toHaveBeenCalledWith({
            roomId: 'room-1',
            color: Color.red,
        });
    });

    it('destroys its brain with the tank', () => {
        const tank = new Tank(
            createScene(),
            100,
            200,
            0,
            Color.red,
            { add: vi.fn() } as never,
            { add: vi.fn() } as never,
            true,
        );
        const destroy = vi.fn();
        tank.setBrain({ think: vi.fn(), destroy } as never);

        tank.destroy();

        expect(destroy).toHaveBeenCalledTimes(1);
    });
});
