import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tankMock = vi.hoisted(() => {
    const instances: Tank[] = [];
    class Tank {
        static preload = vi.fn();
        active = true;
        args: unknown[];
        update = vi.fn();
        setEnemyTank = vi.fn();
        setVelocity = vi.fn();
        applyAction = vi.fn();
        getObservation = vi.fn(() => [0, 0, 0.93, 1, 0, 0]);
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
    Scenes: {
        Events: { UPDATE: 'update', CREATE: 'create', SHUTDOWN: 'shutdown' },
    },
}));
vi.mock('../objects/Tank', () => tankMock);
vi.mock('../objects/Projectile', () => projectileMock);
vi.mock('../objects/AmmoGauge', () => ammoMock);

import { Color } from '../config/color';
import { TrainingScene } from './TrainingScene';

class TestSceneEvents {
    private callbacksByEvent = new Map<string, Array<() => void>>();
    off = vi.fn();

    once(event: string, callback: () => void) {
        const callbacks = this.callbacksByEvent.get(event) ?? [];
        callbacks.push(callback);
        this.callbacksByEvent.set(event, callbacks);
        return this;
    }

    emit(event: string) {
        const callbacks = this.callbacksByEvent.get(event) ?? [];
        this.callbacksByEvent.delete(event);
        callbacks.forEach((callback) => callback());
    }
}

class TestSocket {
    static readonly OPEN = 1;
    static instances: TestSocket[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: (() => void) | null = null;
    onclose: (() => void) | null = null;
    send = vi.fn();
    close = vi.fn(() => {
        this.readyState = 3;
    });

    constructor(public url: string) {
        TestSocket.instances.push(this);
    }

    open() {
        this.readyState = TestSocket.OPEN;
        this.onopen?.();
    }

    receive(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
    }
}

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
    const events = new TestSceneEvents();
    const timers: Array<{
        delay: number;
        callback: () => void;
        remove: ReturnType<typeof vi.fn>;
    }> = [];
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
        events,
        sys: { pause: vi.fn(), resume: vi.fn() },
        tweens: { startTime: 100, prevTime: 200 },
        time: {
            delayedCall: vi.fn((delay: number, callback: () => void) => {
                const timer = { delay, callback, remove: vi.fn() };
                timers.push(timer);
                return timer;
            }),
        },
    });
    return { scene, map, tankGroup, projectileGroup, collider, events, timers };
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

describe('TrainingScene Python decision loop', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        vi.stubGlobal('WebSocket', TestSocket);
        vi.spyOn(console, 'debug').mockImplementation(() => {});
        vi.spyOn(console, 'info').mockImplementation(() => {});
        TestSocket.instances = [];
        tankMock.instances.length = 0;
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    function startScene() {
        const context = createScene();
        context.scene.create();
        context.events.emit('create');
        const socket = TestSocket.instances[0];
        const [agent, target] = tankMock.instances;
        return { ...context, socket, agent, target };
    }

    it('connects only after CREATE and waits with the scene paused', () => {
        const { scene, events } = createScene();
        scene.create();
        expect(TestSocket.instances).toHaveLength(0);

        events.emit('create');

        expect(TestSocket.instances).toHaveLength(1);
        expect(TestSocket.instances[0].url).toBe('ws://127.0.0.1:8765');
        expect(scene.sys.pause).toHaveBeenCalledOnce();
    });

    it('sends one observation on open and none while waiting for the reply', () => {
        const { scene, socket, agent, target } = startScene();
        socket.open();
        scene.update();
        scene.update();

        expect(agent.getObservation).toHaveBeenCalledWith(target);
        expect(socket.send).toHaveBeenCalledExactlyOnceWith(
            JSON.stringify({
                type: 'observation',
                observation: [0, 0, 0.93, 1, 0, 0],
            }),
        );
        expect(agent.applyAction).not.toHaveBeenCalled();
        expect(scene.sys.resume).not.toHaveBeenCalled();
    });

    it('holds movement for a 100 ms simulation window then requests fresh sensors', () => {
        const { scene, socket, agent, timers } = startScene();
        socket.open();
        socket.receive({ action: 1 });
        scene.update();
        scene.update();

        expect(scene.sys.resume).toHaveBeenCalledOnce();
        expect(agent.applyAction.mock.calls).toEqual([[1], [1], [1]]);
        expect(timers[0].delay).toBe(100);
        expect(socket.send).toHaveBeenCalledTimes(1);

        agent.getObservation.mockReturnValue([0, 0, 0.8, 1, 0, 0]);
        timers[0].callback();
        scene.update();

        expect(agent.setVelocity).toHaveBeenLastCalledWith(0, 0);
        expect(agent.applyAction).toHaveBeenCalledTimes(3);
        expect(JSON.parse(socket.send.mock.calls[1][0]).observation).toEqual([
            0, 0, 0.8, 1, 0, 0,
        ]);
        expect(scene.sys.pause).toHaveBeenCalledTimes(3);

        socket.receive({ action: 3 });
        scene.update();
        expect(agent.applyAction).toHaveBeenLastCalledWith(3);
        expect(timers).toHaveLength(2);
    });

    it('fires only once per decision even across several scene frames', () => {
        const { scene, socket, agent, timers } = startScene();
        socket.open();
        socket.receive({ action: 5 });
        scene.update();
        scene.update();
        expect(agent.applyAction).toHaveBeenCalledExactlyOnceWith(5);

        socket.receive({ action: 5 });
        expect(timers).toHaveLength(1);
        expect(agent.applyAction).toHaveBeenCalledTimes(1);

        timers[0].callback();
        socket.receive({ action: 5 });
        expect(agent.applyAction).toHaveBeenCalledTimes(2);
    });

    it('keeps the idle action active for the same simulation window', () => {
        const { scene, socket, agent, timers } = startScene();
        socket.open();
        socket.receive({ action: 0 });
        scene.update();
        expect(agent.applyAction.mock.calls).toEqual([[0], [0]]);
        expect(timers[0].delay).toBe(100);
    });

    it('stops without reading destroyed tanks or requesting another decision', () => {
        const { scene, socket, agent, target, timers } = startScene();
        socket.open();
        socket.receive({ action: 1 });
        target.destroy();
        scene.update();
        timers[0].callback();

        expect(socket.close).toHaveBeenCalledOnce();
        expect(timers[0].remove).toHaveBeenCalledWith(false);
        expect(socket.send).toHaveBeenCalledTimes(1);
        expect(agent.getObservation).toHaveBeenCalledTimes(1);
        expect(agent.setVelocity).toHaveBeenLastCalledWith(0, 0);
    });

    it('times out even though the Phaser scene is paused', () => {
        const { socket } = startScene();
        socket.open();
        vi.advanceTimersByTime(5000);
        expect(socket.close).toHaveBeenCalledOnce();
        expect(console.info).toHaveBeenCalledWith(
            '[Training]',
            expect.stringContaining('5 seconds'),
        );
        expect(vi.getTimerCount()).toBe(0);
    });

    it('also times out while establishing the connection', () => {
        const { socket } = startScene();
        vi.advanceTimersByTime(5000);
        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.send).not.toHaveBeenCalled();
    });

    it('excludes connection and inference waiting time from the ammo tween clock', () => {
        const { scene, socket, timers } = startScene();
        vi.advanceTimersByTime(500);
        socket.open();
        vi.advanceTimersByTime(1000);
        socket.receive({ action: 5 });
        expect(scene.tweens.startTime).toBe(1600);
        expect(scene.tweens.prevTime).toBe(1700);

        timers[0].callback();
        vi.advanceTimersByTime(800);
        socket.receive({ action: 0 });
        expect(scene.tweens.startTime).toBe(2400);
        expect(scene.tweens.prevTime).toBe(2500);
    });

    it.each([{ action: 6 }, { action: '1' }, null])(
        'stops on a malformed action response: %j',
        (message) => {
            const { socket, agent } = startScene();
            socket.open();
            socket.receive(message);
            expect(socket.close).toHaveBeenCalledOnce();
            expect(agent.applyAction).not.toHaveBeenCalled();
        },
    );

    it('stops on invalid JSON rather than leaving an unhandled exception', () => {
        const { socket } = startScene();
        socket.open();
        expect(() =>
            socket.onmessage?.({ data: '{' } as MessageEvent),
        ).not.toThrow();
        expect(socket.close).toHaveBeenCalledOnce();
    });

    it.each(['onerror', 'onclose'] as const)('stops on socket %s', (event) => {
        const { scene, socket, agent, timers } = startScene();
        socket.open();
        socket.receive({ action: 1 });
        socket[event]?.();
        scene.update();
        expect(agent.applyAction).toHaveBeenCalledTimes(1);
        expect(agent.setVelocity).toHaveBeenLastCalledWith(0, 0);
        expect(timers[0].remove).toHaveBeenCalledWith(false);
        expect(socket.close).toHaveBeenCalledOnce();
    });

    it('cleans the connection, action timer and response timeout on shutdown', () => {
        const { scene, socket, events, timers } = startScene();
        socket.open();
        socket.receive({ action: 4 });
        events.emit('shutdown');
        scene.update();
        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.onopen).toBeNull();
        expect(socket.onmessage).toBeNull();
        expect(socket.onclose).toBeNull();
        expect(socket.onerror).toBeNull();
        expect(timers[0].remove).toHaveBeenCalledWith(false);
        expect(vi.getTimerCount()).toBe(0);
    });
});
