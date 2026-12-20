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
        hubUrl: 'http://localhost:8080/hubs/game',
        mode: 'single',
    },
}));

const hubMock = vi.hoisted(() => {
    const hub = {
        onTankMoved: vi.fn(),
        onBotRosterChanged: vi.fn(),
        onConnectionLost: vi.fn(),
        offConnectionLost: vi.fn(),
        offBotRosterChanged: vi.fn(),
        offPlayerJoined: vi.fn(),
        claimBotControl: vi.fn(),
        onMatchStarted: vi.fn(),
        onDeathWallStep: vi.fn(),
        onBlockDestroyed: vi.fn(),
        onBarrelDestroyed: vi.fn(),
        onTankDestroyed: vi.fn(),
        onProjectileFired: vi.fn(),
        onProjectileDestroyed: vi.fn(),
        onProjectilesCollided: vi.fn(),
        onMatchEnded: vi.fn(),
        onPlayerJoined: vi.fn(),
        onPlayerDisconnected: vi.fn(),
        onPlayerReconnected: vi.fn(),
        onRoomRejoined: vi.fn(),
        onChampionshipFinished: vi.fn(),
        onProjectileFireFailed: vi.fn(),
        offTankMoved: vi.fn(),
        offMatchStarted: vi.fn(),
        offDeathWallStep: vi.fn(),
        offBlockDestroyed: vi.fn(),
        offBarrelDestroyed: vi.fn(),
        offTankDestroyed: vi.fn(),
        offProjectileFired: vi.fn(),
        offProjectileDestroyed: vi.fn(),
        offProjectilesCollided: vi.fn(),
        offMatchEnded: vi.fn(),
        offChampionshipFinished: vi.fn(),
        offProjectileFireFailed: vi.fn(),
        offPlayerDisconnected: vi.fn(),
        offPlayerReconnected: vi.fn(),
        sendTankMove: vi.fn(),
        sendMatchEnd: vi.fn(),
        sendStartMatch: vi.fn(),
        sendBlockDestroy: vi.fn(),
        sendBarrelDestroy: vi.fn(),
        sendTankDestroy: vi.fn(),
        sendProjectileFire: vi.fn(),
        sendProjectileDestroy: vi.fn(),
        sendProjectilesCollide: vi.fn(),
        finishChampionship: vi.fn(),
        sendProjectileFireFail: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        joinRoom: vi.fn(),
        leaveRoom: vi.fn(),
        getConnectionId: vi.fn(),
    };

    return {
        hub,
        GameHubConnection: vi.fn(() => hub),
    };
});

vi.mock('../../net/sessionConfig', () => sessionMock);
vi.mock('../../net/GameHubConnection', () => ({
    GameHubConnection: hubMock.GameHubConnection,
}));

import { GameEvent } from '../config/events';
import type {
    ProjectilePayload,
    ProjectilesCollidePayload,
    RoomJoinedPayload,
    TankInfoPayload,
} from '../../net/contracts';
import { NetworkManager } from './NetworkManager';

const projectile: ProjectilePayload = {
    roomId: 'room-1',
    ownerId: 'blue',
    projectileId: 'projectile-1',
    origin: { x: 10, y: 20 },
    angle: 90,
    color: 'blue',
    timestamp: 111,
    sequence: 1,
};

const collision: ProjectilesCollidePayload = {
    projectileA: projectile,
    projectileB: {
        ...projectile,
        ownerId: 'red',
        projectileId: 'projectile-2',
        color: 'red',
    },
    timestamp: 112,
};

const fireFail: TankInfoPayload = {
    roomId: 'room-1',
    color: 'blue',
};

const roomJoined: RoomJoinedPayload = {
    connectionId: 'connection-a',
    roomId: 'room-1',
    roomCreatedAt: 100,
    players: [],
    randomBarrelPositions: [],
    deathWallStep: -1,
    championshipId: '',
    mode: 'single',
};

function createScene() {
    const events = new TestEventEmitter();
    return { events } as unknown as Scene;
}

describe('NetworkManager projectile lifecycle', () => {
    it('forwards connection loss and removes the exact lifecycle callback on teardown', () => {
        const scene = createScene(),
            manager = new NetworkManager(scene),
            lost = vi.fn();
        scene.events.on(GameEvent.NetworkLost, lost);
        const callback = hubMock.hub.onConnectionLost.mock.calls[0][0];
        callback();
        callback();
        expect(lost).toHaveBeenCalledOnce();
        expect(hubMock.hub.stop).toHaveBeenCalledOnce();
        manager.destroy();
        expect(hubMock.hub.offConnectionLost).toHaveBeenCalledWith(callback);
    });
    beforeEach(() => {
        vi.clearAllMocks();
        hubMock.hub.start.mockResolvedValue(undefined);
        hubMock.hub.joinRoom.mockResolvedValue(roomJoined);
        hubMock.hub.claimBotControl.mockResolvedValue({
            roomId: roomJoined.roomId,
            players: roomJoined.players,
        });
        hubMock.hub.stop.mockResolvedValue(undefined);
        hubMock.hub.leaveRoom.mockResolvedValue(undefined);
        hubMock.hub.finishChampionship.mockResolvedValue(undefined);
        hubMock.hub.getConnectionId.mockReturnValue('connection-a');
    });

    it('subscribes to projectile callbacks from the hub', () => {
        new NetworkManager(createScene());

        expect(hubMock.hub.onProjectileFired).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.onProjectileDestroyed).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.onProjectilesCollided).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.onProjectileFireFailed).toHaveBeenCalledTimes(1);
    });

    it('forwards local scene events to the hub', () => {
        const scene = createScene();
        new NetworkManager(scene);

        scene.events.emit(GameEvent.ProjectileFire, projectile);
        scene.events.emit(GameEvent.ProjectileDestroy, projectile);
        scene.events.emit(GameEvent.ProjectilesCollide, collision);
        scene.events.emit(GameEvent.ProjectileFireFail, fireFail);

        expect(hubMock.hub.sendProjectileFire).toHaveBeenCalledWith(projectile);
        expect(hubMock.hub.sendProjectileDestroy).toHaveBeenCalledWith(
            projectile,
        );
        expect(hubMock.hub.sendProjectilesCollide).toHaveBeenCalledWith(
            collision,
        );
        expect(hubMock.hub.sendProjectileFireFail).toHaveBeenCalledWith(
            fireFail,
        );
    });

    it('forwards hub callbacks to scene events', () => {
        const scene = createScene();
        new NetworkManager(scene);

        const fired = hubMock.hub.onProjectileFired.mock.calls[0][0];
        const destroyed = hubMock.hub.onProjectileDestroyed.mock.calls[0][0];
        const collided = hubMock.hub.onProjectilesCollided.mock.calls[0][0];
        const failed = hubMock.hub.onProjectileFireFailed.mock.calls[0][0];

        const firedListener = vi.fn();
        const destroyedListener = vi.fn();
        const collidedListener = vi.fn();
        const failedListener = vi.fn();
        scene.events.on(GameEvent.ProjectileFired, firedListener);
        scene.events.on(GameEvent.ProjectileDestroyed, destroyedListener);
        scene.events.on(GameEvent.ProjectilesCollided, collidedListener);
        scene.events.on(GameEvent.ProjectileFireFailed, failedListener);

        fired(projectile);
        destroyed(projectile);
        collided(collision);
        failed(fireFail);

        expect(firedListener).toHaveBeenCalledWith(projectile);
        expect(destroyedListener).toHaveBeenCalledWith(projectile);
        expect(collidedListener).toHaveBeenCalledWith(collision);
        expect(failedListener).toHaveBeenCalledWith(fireFail);
    });

    it('emits RoomJoined and exposes the connection id when ready', async () => {
        const scene = createScene();
        const manager = new NetworkManager(scene);
        const joinedListener = vi.fn();
        scene.events.on(GameEvent.RoomJoined, joinedListener);

        const joined = await manager.ready;

        expect(joined).toEqual(roomJoined);
        expect(hubMock.hub.claimBotControl).toHaveBeenCalledWith('room-1');
        expect(joinedListener).toHaveBeenCalledWith(roomJoined);
        expect(manager.getConnectionId()).toBe('connection-a');
        expect(hubMock.hub.joinRoom).toHaveBeenCalledWith(
            'room-1',
            'blue',
            'single',
            undefined,
        );
    });

    it('removes listeners and leaves the room on destroy', () => {
        const scene = createScene();
        const manager = new NetworkManager(scene);

        manager.destroy();
        scene.events.emit(GameEvent.ProjectileFire, projectile);
        scene.events.emit(GameEvent.ProjectileFireFail, fireFail);

        expect(hubMock.hub.offProjectileFired).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.offProjectileDestroyed).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.offProjectilesCollided).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.offProjectileFireFailed).toHaveBeenCalledTimes(1);
        expect(hubMock.hub.sendProjectileFire).not.toHaveBeenCalled();
        expect(hubMock.hub.sendProjectileFireFail).not.toHaveBeenCalled();
        expect(hubMock.hub.leaveRoom).toHaveBeenCalledWith('room-1', undefined);
        expect(hubMock.hub.stop).toHaveBeenCalledTimes(1);
    });
});
