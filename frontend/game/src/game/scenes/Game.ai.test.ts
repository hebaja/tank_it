import { beforeEach, describe, expect, it, vi } from 'vitest';

const tankMock = vi.hoisted(() => {
    class Tank {
        active = true;
        color: string;
        isLocal: boolean;
        setEnemyTank = vi.fn();
        setControlMode = vi.fn();
        setBrain = vi.fn();
        addReward = vi.fn();
        setLocallyControlled = vi.fn((value: boolean) => {
            this.isLocal = value;
        });

        constructor(...args: unknown[]) {
            this.color = args[4] as string;
            this.isLocal = args[7] as boolean;
        }

        getColor() {
            return this.color;
        }

        getIsLocal() {
            return this.isLocal;
        }
    }

    return { Tank };
});

vi.mock('phaser', () => ({ Scene: class {}, Scenes: { Events: {} } }));
vi.mock('../objects/Tank', () => tankMock);
vi.mock('../objects/Projectile', () => ({ Projectile: class {} }));
vi.mock('../objects/Barrel', () => ({ Barrel: class {} }));
vi.mock('../objects/AmmoGauge', () => ({ AmmoGauge: class {} }));
vi.mock('../objects/SoundPanel', () => ({ SoundPanel: class {} }));
vi.mock('../managers/ExplosionManager', () => ({ ExplosionManager: class {} }));
vi.mock('../managers/DeathWallManager', () => ({ DeathWallManager: class {} }));
vi.mock('../managers/MatchManager', () => ({ MatchManager: class {} }));
vi.mock('../managers/NetworkManager', () => ({ NetworkManager: class {} }));
vi.mock('../managers/SoundManager', () => ({ SoundManager: class {} }));
vi.mock('../systems/SpeedSystem', () => ({ SpeedSystem: class {} }));
vi.mock('../../net/sessionConfig', () => ({
    sessionConfig: { roomId: 'room-1', localColor: 'blue' },
}));
vi.mock('../../net/lobbyRedirect', () => ({ redirectToLobby: vi.fn() }));

import { Color } from '../config/color';
import { GameEvent } from '../config/events';
import { AiController } from '../ai/AiController';
import { Game } from './Game';

type FakeTank = InstanceType<typeof tankMock.Tank>;
type HitCallback = (
    projectile: { getOwner(): FakeTank },
    tank: FakeTank,
) => void;

type GameHarness = {
    tankRoster: Map<string, FakeTank>;
    spawnPoints: Map<Color, { x: number; y: number; angle: number }>;
    tankGroup: object;
    projectileGroup: object;
    physics: { add: { collider: ReturnType<typeof vi.fn> } };
    events: { emit: ReturnType<typeof vi.fn> };
    destroyTank: ReturnType<typeof vi.fn>;
    ensureTank(color: Color, isLocal: boolean): FakeTank;
    registerActiveColliders(): void;
    registerSceneEvents(): void;
    updateControllerPresence(
        players: { color: string; controllerConnectionId?: string | null }[],
    ): void;
    handleNetworkLost(): void;
    configurePlayer(player: {
        color: string;
        isAi: boolean;
        controllerConnectionId?: string | null;
    }): void;
};

function createGame(): GameHarness {
    return Object.assign(new Game(), {
        tankRoster: new Map(),
        spawnPoints: new Map([
            [Color.blue, { x: 100, y: 100, angle: 0 }],
            [Color.red, { x: 100, y: 900, angle: 180 }],
            [Color.green, { x: 900, y: 900, angle: 180 }],
        ]),
        tankGroup: {},
        projectileGroup: {},
        barrelGroup: {},
        blocksLayer: {},
        blocksHardLayer: {},
        championshipId: 'championship-1',
        physics: { add: { collider: vi.fn() } },
        events: { emit: vi.fn(), on: vi.fn(), once: vi.fn() },
        destroyTank: vi.fn((tank: FakeTank) => {
            tank.active = false;
        }),
        destroyProjectile: vi.fn(),
    }) as unknown as GameHarness;
}

function getHitCallback(game: GameHarness): HitCallback {
    game.registerActiveColliders();
    const collider = game.physics.add.collider.mock.calls.find(
        ([projectiles, tanks]) =>
            projectiles === game.projectileGroup && tanks === game.tankGroup,
    );
    expect(collider).toBeDefined();
    return collider![2] as HitCallback;
}

describe('Game AI integration after develop merge', () => {
    it('reports an orphaned remote tank death on the wall, but not deaths still owned by a live peer', () => {
        const game = createGame();
        const remote = game.ensureTank(Color.red, false);
        Object.assign(remote, {
            body: { left: 0, right: 10, top: 0, bottom: 10 },
        });
        const on = vi.fn();
        Object.assign(game, {
            tankGroup: { getChildren: () => [remote] },
            events: { emit: game.events.emit, on, once: vi.fn() },
        });
        game.registerSceneEvents();
        const callback = on.mock.calls.find(
            ([event]) => event === GameEvent.TileDestroy,
        )![1];
        const tile = { intersects: () => true };
        game.updateControllerPresence([
            { color: Color.red, controllerConnectionId: 'remote-game' },
        ]);
        callback({ tile, step: 2 });
        expect(game.events.emit).not.toHaveBeenCalledWith(
            GameEvent.TankDestroy,
            expect.anything(),
        );
        remote.active = true;
        game.updateControllerPresence([
            { color: Color.red, controllerConnectionId: null },
        ]);
        callback({ tile, step: 2 });
        expect(game.events.emit).toHaveBeenCalledWith(
            GameEvent.TankDestroy,
            expect.objectContaining({ color: Color.red, wallStep: 2 }),
        );
    });
    beforeEach(() => vi.clearAllMocks());
    it('revokes local bot physics and pauses once when its connection loses authority', () => {
        const game = createGame(),
            pause = vi.fn();
        const text = {
            setScrollFactor: vi.fn().mockReturnThis(),
            setDepth: vi.fn().mockReturnThis(),
        };
        const human = game.ensureTank(Color.blue, true),
            bot = game.ensureTank(Color.red, true);
        Object.assign(game, {
            aiColors: new Set([Color.red]),
            scene: { pause },
            add: { text: vi.fn(() => text) },
        });
        game.handleNetworkLost();
        game.handleNetworkLost();
        expect(pause).toHaveBeenCalledOnce();
        expect(bot.getIsLocal()).toBe(false);
        expect(human.getIsLocal()).toBe(true);
    });

    it('drives online bots with the rule-based brain on the lease holder only', () => {
        const game = createGame();
        Object.assign(game, { clientConnectionId: 'me' });
        const bot = {
            color: Color.red,
            isAi: true,
            controllerConnectionId: 'me',
        };

        game.configurePlayer(bot);
        const tank = game.tankRoster.get(Color.red)!;
        expect(tank.setControlMode).toHaveBeenLastCalledWith('ai');
        expect(tank.setBrain).toHaveBeenLastCalledWith(
            expect.any(AiController),
        );
        expect(tank.getIsLocal()).toBe(true);

        // Another client takes over the bots.
        game.configurePlayer({ ...bot, controllerConnectionId: 'other' });
        expect(tank.setBrain).toHaveBeenLastCalledWith(undefined);
        expect(tank.getIsLocal()).toBe(false);
    });

    it('leaves human tanks without a brain', () => {
        const game = createGame();
        game.configurePlayer({ color: Color.blue, isAi: false });
        const tank = game.tankRoster.get(Color.blue)!;
        expect(tank.setControlMode).toHaveBeenLastCalledWith('human');
        expect(tank.setBrain).not.toHaveBeenCalled();
    });

    it.each([
        [Color.blue, Color.red],
        [Color.red, Color.blue],
    ])('links AI enemies when tanks spawn in order %s, %s', (first, second) => {
        const game = createGame();
        game.ensureTank(first, first === Color.blue);
        game.ensureTank(second, second === Color.blue);
        const blue = game.tankRoster.get(Color.blue)!;
        const red = game.tankRoster.get(Color.red)!;

        expect(blue.setEnemyTank).toHaveBeenCalledWith(red);
        expect(red.setEnemyTank).toHaveBeenCalledWith(blue);
        expect(game.ensureTank(first, first === Color.blue)).toBe(
            game.tankRoster.get(first),
        );
        expect(game.tankRoster.size).toBe(2);
    });

    it('awards local kill rewards only once while keeping the new destroy payload', () => {
        const game = createGame();
        const owner = game.ensureTank(Color.blue, true);
        const victim = game.ensureTank(Color.red, false);
        const hit = getHitCallback(game);
        const projectile = { getOwner: () => owner };

        hit(projectile, victim);
        hit(projectile, victim);

        expect(owner.addReward).toHaveBeenCalledExactlyOnceWith(50);
        expect(victim.addReward).toHaveBeenCalledExactlyOnceWith(-50);
        expect(game.events.emit).toHaveBeenCalledWith(
            GameEvent.TankDestroy,
            expect.objectContaining({
                roomId: 'room-1',
                championshipId: 'championship-1',
                color: Color.red,
                wallStep: null,
            }),
        );
    });

    it('does not settle remote-only collisions on an unrelated client', () => {
        const game = createGame();
        const owner = game.ensureTank(Color.red, false);
        const victim = game.ensureTank(Color.green, false);

        getHitCallback(game)({ getOwner: () => owner }, victim);

        expect(owner.addReward).not.toHaveBeenCalled();
        expect(victim.addReward).not.toHaveBeenCalled();
        expect(game.destroyTank).not.toHaveBeenCalled();
    });
});
