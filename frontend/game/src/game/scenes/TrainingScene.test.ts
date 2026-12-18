import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const tanks = vi.hoisted(() => {
    const instances: Tank[] = [];
    class Tank {
        static preload = vi.fn();
        active = true;
        update = vi.fn();
        setVelocity = vi.fn();
        setEnemyTank = vi.fn();
        applyAction = vi.fn();
        getObservation = vi.fn(() => [0, 0, 0.93, 1, 0, 0]);
        destroy = vi.fn(() => {
            this.active = false;
        });
        constructor(
            public args0: unknown,
            ...publicArgs: unknown[]
        ) {
            this.args = publicArgs;
            instances.push(this);
        }
        args: unknown[];
    }
    return { Tank, instances };
});
const assets = vi.hoisted(() => ({
    Projectile: { preload: vi.fn() },
    AmmoGauge: { preload: vi.fn() },
}));
vi.mock('phaser', () => ({
    Scene: class {},
    Scenes: {
        Events: {
            UPDATE: 'update',
            CREATE: 'create',
            SHUTDOWN: 'shutdown',
            POST_UPDATE: 'postupdate',
        },
    },
}));
vi.mock('../objects/Tank', () => tanks);
vi.mock('../objects/Projectile', () => ({ Projectile: assets.Projectile }));
vi.mock('../objects/AmmoGauge', () => ({ AmmoGauge: assets.AmmoGauge }));
import { TrainingScene } from './TrainingScene';

class Events {
    callbacks = new Map<string, () => void>();
    once(event: string, callback: () => void) {
        this.callbacks.set(event, callback);
    }
    off = vi.fn((event: string) => {
        this.callbacks.delete(event);
    });
    emit(event: string) {
        const callback = this.callbacks.get(event);
        this.callbacks.delete(event);
        callback?.();
    }
}
class Socket {
    static OPEN = 1;
    static instances: Socket[] = [];
    readyState = 1;
    onopen?: () => void;
    onmessage?: (event: MessageEvent) => void;
    onerror?: () => void;
    onclose?: () => void;
    send = vi.fn();
    close = vi.fn();
    constructor() {
        Socket.instances.push(this);
    }
    receive(data: unknown) {
        this.onmessage?.({ data: JSON.stringify(data) } as MessageEvent);
    }
}

function setup() {
    const objects = [
        {
            x: 32,
            y: 32,
            properties: [
                { name: 'type_color', value: 'blue' },
                { name: 'angle', value: 0 },
            ],
        },
        {
            x: 32,
            y: 928,
            properties: [
                { name: 'type_color', value: 'red' },
                { name: 'angle', value: 180 },
            ],
        },
    ];
    const groups = [
        {
            clear: vi.fn(() =>
                tanks.instances.forEach((tank) => tank.destroy()),
            ),
        },
        { clear: vi.fn() },
    ];
    const callbacks: Array<() => void> = [];
    const events = new Events();
    const collider = vi.fn();
    const map = {
        widthInPixels: 960,
        heightInPixels: 960,
        addTilesetImage: vi.fn(() => ({})),
        createLayer: vi.fn(() => ({ depth: 0 })),
        getObjectLayer: vi.fn(() => ({ objects })),
    };
    const scene = Object.assign(new TrainingScene(), {
        load: { setPath: vi.fn(), tilemapTiledJSON: vi.fn(), image: vi.fn() },
        scale: { width: 1280 },
        cameras: { main: { setScroll: vi.fn() } },
        make: { tilemap: () => map },
        physics: {
            world: { setBounds: vi.fn() },
            add: {
                group: vi
                    .fn()
                    .mockReturnValueOnce(groups[0])
                    .mockReturnValueOnce(groups[1]),
                collider,
            },
        },
        events,
        sys: { pause: vi.fn(), resume: vi.fn() },
        tweens: { startTime: 100, prevTime: 200 },
        game: { loop: { stop: vi.fn() }, headlessStep: vi.fn() },
        time: {
            delayedCall: vi.fn((_delay: number, callback: () => void) => {
                callbacks.push(callback);
                return { remove: vi.fn() };
            }),
        },
    });
    scene.create();
    events.emit('create');
    const socket = Socket.instances[0];
    socket.onopen?.();
    const last = () =>
        JSON.parse(
            socket.send.mock.calls[socket.send.mock.calls.length - 1][0],
        );
    const command = (data: object) =>
        socket.receive({ requestId: last().requestId, ...data });
    const advance = () => {
        callbacks[callbacks.length - 1]();
        events.emit('postupdate');
    };
    return {
        scene,
        socket,
        command,
        advance,
        last,
        events,
        groups,
        collider,
        map,
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.stubGlobal('window', { location: { search: '' } });
    vi.stubGlobal('WebSocket', Socket);
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'debug').mockImplementation(() => {});
    tanks.instances.length = 0;
    Socket.instances = [];
});
afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('TrainingScene episodes', () => {
    it('creates only two tanks and sends a clean reset result', () => {
        const { last, map } = setup();
        expect(tanks.instances).toHaveLength(2);
        expect(map.createLayer).toHaveBeenCalledOnce();
        expect(last()).toMatchObject({
            type: 'reset',
            requestId: 1,
            episode: 1,
            step: 0,
            result: {
                reward: 0,
                endedByDestruction: false,
                timeLimitReached: false,
            },
        });
    });
    it('holds movement and emits a fresh step result after physics', () => {
        const { scene, command, socket, events, last } = setup();
        command({ type: 'action', action: 1 });
        scene.update();
        expect(tanks.instances[0].applyAction.mock.calls).toEqual([[1], [1]]);
        const callback = vi.mocked(scene.time.delayedCall).mock
            .calls[0][1] as () => void;
        callback();
        expect(socket.send).toHaveBeenCalledTimes(1);
        tanks.instances[0].getObservation.mockReturnValue([0, 0, 0.8, 1, 0, 0]);
        events.emit('postupdate');
        expect(last()).toMatchObject({
            type: 'step_result',
            step: 1,
            result: { observation: [0, 0, 0.8, 1, 0, 0], reward: 0 },
        });
    });
    it('fires once, ignores duplicates and accepts the next action only after the result', () => {
        const { scene, command, advance } = setup();
        command({ type: 'action', action: 5 });
        scene.update();
        scene.update();
        command({ type: 'action', action: 5 });
        expect(tanks.instances[0].applyAction).toHaveBeenCalledExactlyOnceWith(
            5,
        );
        advance();
        command({ type: 'action', action: 5 });
        expect(tanks.instances[0].applyAction).toHaveBeenCalledTimes(2);
    });
    it.each([
        ['enemy', 50],
        ['agent', -50],
    ])(
        'captures final sensors before destroying %s and sends reward once',
        (victim, reward) => {
            const { command, collider, events, last } = setup();
            command({ type: 'action', action: 5 });
            const [agent, enemy] = tanks.instances;
            const tank = victim === 'enemy' ? enemy : agent;
            const projectile = {
                active: true,
                getOwner: () => (victim === 'enemy' ? agent : enemy),
                destroy: vi.fn(),
            };
            agent.getObservation.mockImplementation(() => {
                if (!agent.active || !enemy.active)
                    throw new Error('Destroyed observation');
                return [0.1, 0, 0.9, 1, 0, -0.1];
            });
            collider.mock.calls[1][2](projectile, tank);
            collider.mock.calls[1][2](projectile, tank);
            events.emit('postupdate');
            expect(last()).toMatchObject({
                result: {
                    reward,
                    endedByDestruction: true,
                    timeLimitReached: false,
                },
            });
            expect(tank.destroy).toHaveBeenCalledOnce();
            command({ type: 'reset' });
            expect(last()).toMatchObject({
                type: 'reset',
                episode: 2,
                step: 0,
                result: { reward: 0 },
            });
            expect(tanks.instances).toHaveLength(4);
        },
    );
    it('truncates at the limit and resets objects without duplicating colliders or sockets', () => {
        vi.stubGlobal('window', { location: { search: '?episodeSteps=1' } });
        const { command, advance, last, collider, groups } = setup();
        command({ type: 'action', action: 0 });
        advance();
        expect(last()).toMatchObject({
            result: {
                timeLimitReached: true,
                endedByDestruction: false,
                reward: 0,
            },
        });
        command({ type: 'reset' });
        expect(groups[0].clear).toHaveBeenCalledWith(true, true);
        expect(groups[1].clear).toHaveBeenCalledWith(true, true);
        expect(collider).toHaveBeenCalledTimes(3);
        expect(Socket.instances).toHaveLength(1);
        expect(last().episode).toBe(2);
    });
    it.each([
        { type: 'action', action: 6 },
        { type: 'action', action: '1' },
        { type: 'reset' },
        { type: 'action', action: 1, requestId: 999 },
    ])('aborts invalid command %j without inventing a transition', (data) => {
        const { command, socket } = setup();
        command(data);
        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.send).toHaveBeenCalledTimes(1);
    });
    it('stops cleanly when Python finishes a run', () => {
        const { command, socket } = setup();
        command({ type: 'stop' });
        expect(socket.close).toHaveBeenCalledOnce();
        expect(vi.getTimerCount()).toBe(0);
    });
    it('times out while paused and cleans up on scene shutdown', () => {
        const { socket, events } = setup();
        vi.advanceTimersByTime(5000);
        expect(socket.close).toHaveBeenCalledOnce();
        events.emit('shutdown');
        expect(vi.getTimerCount()).toBe(0);
    });
    it('does not charge Python waiting time to the tween clock', () => {
        const { scene, command } = setup();
        vi.advanceTimersByTime(1500);
        command({ type: 'action', action: 0 });
        expect(scene.tweens.startTime).toBe(1600);
        expect(scene.tweens.prevTime).toBe(1700);
    });

    it('advances accelerated actions through bounded physical frames and a simulation tween clock', () => {
        vi.stubGlobal('window', { location: { search: '?trainingFast=1' } });
        const { scene, command, advance, last } = setup();
        const step = vi.mocked(scene.game.headlessStep);
        step.mockImplementation(() => advance());
        command({ type: 'action', action: 1 });
        expect(scene.game.loop.stop).toHaveBeenCalledOnce();
        expect(step).toHaveBeenCalledOnce();
        expect(step.mock.calls[0][1]).toBeCloseTo(1000 / 60);
        expect(scene.tweens.getDelta(false)).toBeCloseTo(1000 / 60);
        expect(last().result.info.simulationMode).toBe('fixed-60hz');
    });

    it('aborts an accelerated action if the timer never finishes', () => {
        vi.stubGlobal('window', { location: { search: '?trainingFast=1' } });
        const { scene, command, socket } = setup();
        command({ type: 'action', action: 1 });
        expect(scene.game.headlessStep).toHaveBeenCalledTimes(20);
        expect(socket.close).toHaveBeenCalledOnce();
        expect(socket.send).toHaveBeenCalledTimes(1);
    });

    it('keeps the browser loop and tween clock unchanged in realtime mode', () => {
        const { scene, command, last } = setup();
        command({ type: 'action', action: 1 });
        expect(scene.game.loop.stop).not.toHaveBeenCalled();
        expect(scene.game.headlessStep).not.toHaveBeenCalled();
        expect(scene.tweens.getDelta).toBeUndefined();
        expect(last().result.info.simulationMode).toBe('realtime');
    });

    it('repeats seeded initial angles while varying them across episodes', () => {
        vi.stubGlobal('window', {
            location: {
                search: '?trainingAngleRange=90&trainingSeed=42&episodeSteps=1',
            },
        });
        const { command, advance } = setup();
        const angle = tanks.instances[0].args[2] as number;
        expect(angle).toBeGreaterThanOrEqual(-90);
        expect(angle).toBeLessThanOrEqual(90);
        command({ type: 'action', action: 0 });
        advance();
        command({ type: 'reset' });
        expect(tanks.instances[2].args[2]).not.toBe(angle);
        Socket.instances = [];
        setup();
        expect(tanks.instances[4].args[2]).toBe(angle);
    });

    it.each([
        'trainingAngleRange=181',
        'trainingAngleRange=bad',
        'trainingSeed=-1',
        'trainingSeed=0.5',
    ])('rejects invalid scenario configuration %s', (query) => {
        vi.stubGlobal('window', { location: { search: `?${query}` } });
        expect(() => setup()).toThrow();
    });
});
