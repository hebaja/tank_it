import { Scene } from 'phaser';
import { GameHubConnection } from '../../net/GameHubConnection';
import { GameEvent } from '../config/events';
import type { MatchHost } from '../match/MatchHost';
import { gameAuth, sessionConfig } from '../../net/sessionConfig';
import type {
    BarrelDestroyPayload,
    BlockDestroyPayload,
    BotRosterPayload,
    ChampionshipFinishedPayload,
    DeathWallStepPayload,
    MatchEndPayload,
    MatchEndedPayload,
    MatchStartedPayload,
    PlayerJoinedPayload,
    PlayerDisconnectedPayload,
    ProjectilePayload,
    ProjectilesCollidePayload,
    RoomJoinedPayload,
    TankDestroyPayload,
    TankInfoPayload,
    TankMovePayload,
    TankMovedPayload,
} from '../../net/contracts';

export class NetworkManager implements MatchHost {
    private scene: Scene;
    private hub: GameHubConnection;
    private connectionLost = false;
    public readonly ready: Promise<RoomJoinedPayload>;

    constructor(scene: Scene) {
        this.scene = scene;
        this.hub = new GameHubConnection(sessionConfig.hubUrl, () =>
            gameAuth.getAccessToken(),
        );
        this.hub.onTankMoved(this.handleTankMoved);
        this.hub.onBotRosterChanged(this.handleBotRosterChanged);
        this.hub.onConnectionLost(this.handleConnectionLost);
        this.hub.onMatchStarted(this.handleMatchStarted);
        this.hub.onDeathWallStep(this.handleDeathWallStep);
        this.hub.onBlockDestroyed(this.handleBlockDestroyed);
        this.hub.onBarrelDestroyed(this.handleBarrelDestroyed);
        this.hub.onTankDestroyed(this.handleTankDestroyed);
        this.hub.onProjectileFired(this.handleProjectileFired);
        this.hub.onProjectileDestroyed(this.handleProjectileDestroyed);
        this.hub.onProjectilesCollided(this.handleProjectilesCollided);
        this.hub.onMatchEnded(this.handleMatchEnded);
        this.hub.onPlayerJoined(this.handlePlayerJoined);
        this.hub.onPlayerDisconnected(this.handlePlayerDisconnected);
        this.hub.onPlayerReconnected(this.handlePlayerReconnected);
        this.hub.onChampionshipFinished(this.handleChampionshipFinished);
        this.hub.onProjectileFireFailed(this.handleProjectileFireFailed);
        this.hub.onRoomRejoined((dto) =>
            this.scene.events.emit(GameEvent.RoomJoined, dto),
        );
        this.scene.events.on(
            GameEvent.TankMove,
            this.handleLocalTankMove,
            this,
        );
        this.scene.events.on(GameEvent.MatchEnd, this.handleMatchEnd, this);
        this.scene.events.on(
            GameEvent.MatchRestartRequested,
            this.handleRestartRequested,
            this,
        );
        this.scene.events.on(
            GameEvent.BlockDestroy,
            this.handleBlockDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.BarrelDestroy,
            this.handleBarrelDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.TankDestroy,
            this.handleTankDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.ProjectileFire,
            this.handleProjectileFire,
            this,
        );
        this.scene.events.on(
            GameEvent.ProjectileDestroy,
            this.handleProjectileDestroy,
            this,
        );
        this.scene.events.on(
            GameEvent.ProjectilesCollide,
            this.handleProjectilesCollide,
            this,
        );
        this.scene.events.on(
            GameEvent.ChampNextMatchRequested,
            this.handleChampNextMatchRequested,
            this,
        );
        this.scene.events.on(
            GameEvent.ChampionshipFinishRequested,
            this.handleChampionshipFinishRequested,
            this,
        );
        this.scene.events.on(
            GameEvent.ProjectileFireFail,
            this.handleProjectileFireFail,
            this,
        );
        this.ready = this.hub
            .start()
            .then(() =>
                this.hub.joinRoom(
                    sessionConfig.roomId,
                    sessionConfig.localColor,
                    sessionConfig.mode,
                    sessionConfig.seatTransferToken,
                ),
            )
            .then(async (dto) => {
                const roster = await this.hub.claimBotControl(
                    sessionConfig.roomId,
                );
                dto = { ...dto, players: roster.players };
                this.scene.events.emit(GameEvent.RoomJoined, dto);
                return dto;
            })
            .catch((err): never => {
                console.warn('[NetworkManager] connect/join failed', err);
                throw err;
            });
    }

    getConnectionId(): string | null {
        return this.hub.getConnectionId();
    }

    private handleLocalTankMove = (payload: TankMovePayload) =>
        this.hub.sendTankMove(payload);
    private handleTankMoved = (payload: TankMovedPayload) =>
        this.scene.events.emit(GameEvent.TankMoved, payload);
    private handleBotRosterChanged = (payload: BotRosterPayload) =>
        this.scene.events.emit(GameEvent.BotRosterChanged, payload);
    private handleConnectionLost = () => {
        if (this.connectionLost) return;
        this.connectionLost = true;
        this.scene.events.emit(GameEvent.NetworkLost);
        // The relay has no full arena snapshot for a transparent rejoin.
        // Stop reconnecting rather than sending with a stale room/lease.
        void this.hub.stop().catch(() => {});
    };
    private handleMatchEnd = (payload: MatchEndPayload) =>
        this.hub.sendMatchEnd(payload);
    private handleMatchStarted = (payload: MatchStartedPayload) =>
        this.scene.events.emit(GameEvent.MatchStarted, payload);
    private handlePlayerJoined = (payload: PlayerJoinedPayload) =>
        this.scene.events.emit(GameEvent.PlayerJoined, payload);
    private handlePlayerDisconnected = (payload: PlayerDisconnectedPayload) =>
        this.scene.events.emit(GameEvent.PlayerDisconnected, payload);
    private handlePlayerReconnected = (payload: PlayerDisconnectedPayload) =>
        this.scene.events.emit(GameEvent.PlayerReconnected, payload);

    private handleRestartRequested = () => {
        this.hub.sendStartMatch(sessionConfig.roomId, sessionConfig.champId);
    };
    private handleDeathWallStep = (p: DeathWallStepPayload) =>
        this.scene.events.emit(GameEvent.DeathWallStep, p);
    private handleBlockDestroy = (payload: BlockDestroyPayload) =>
        this.hub.sendBlockDestroy(payload);
    private handleBlockDestroyed = (payload: BlockDestroyPayload) =>
        this.scene.events.emit(GameEvent.BlockDestroyed, payload);
    private handleBarrelDestroy = (payload: BarrelDestroyPayload) =>
        this.hub.sendBarrelDestroy(payload);
    private handleBarrelDestroyed = (payload: BarrelDestroyPayload) =>
        this.scene.events.emit(GameEvent.BarrelDestroyed, payload);
    private handleTankDestroy = (payload: TankDestroyPayload) =>
        this.hub.sendTankDestroy(payload);
    private handleTankDestroyed = (payload: TankDestroyPayload) =>
        this.scene.events.emit(GameEvent.TankDestroyed, payload);
    private handleProjectileFire = (payload: ProjectilePayload) =>
        this.hub.sendProjectileFire(payload);
    private handleProjectileFired = (payload: ProjectilePayload) =>
        this.scene.events.emit(GameEvent.ProjectileFired, payload);
    private handleProjectileDestroy = (payload: ProjectilePayload) =>
        this.hub.sendProjectileDestroy(payload);
    private handleProjectileDestroyed = (payload: ProjectilePayload) =>
        this.scene.events.emit(GameEvent.ProjectileDestroyed, payload);
    private handleProjectilesCollide = (payload: ProjectilesCollidePayload) =>
        this.hub.sendProjectilesCollide(payload);
    private handleProjectilesCollided = (payload: ProjectilesCollidePayload) =>
        this.scene.events.emit(GameEvent.ProjectilesCollided, payload);
    private handleMatchEnded = (payload: MatchEndedPayload) =>
        this.scene.events.emit(GameEvent.MatchEnded, payload);
    private handleChampNextMatchRequested = () => {
        this.hub.sendChampNextMatchRequested(
            sessionConfig.roomId,
            sessionConfig.champId,
        );
    };
    private handleChampionshipFinishRequested = (payload?: {
        roomId?: string;
    }) => {
        this.hub
            .finishChampionship(payload?.roomId ?? sessionConfig.roomId)
            .catch((err) =>
                console.warn('[NetworkManager] FinishChampionship failed', err),
            );
    };
    private handleChampionshipFinished = (
        payload: ChampionshipFinishedPayload,
    ) => this.scene.events.emit(GameEvent.ChampionshipFinished, payload);
    private handleProjectileFireFail = (payload: TankInfoPayload) =>
        this.hub.sendProjectileFireFail(payload);
    private handleProjectileFireFailed = (payload: TankInfoPayload) =>
        this.scene.events.emit(GameEvent.ProjectileFireFailed, payload);

    destroy() {
        this.scene.events.off(
            GameEvent.TankMove,
            this.handleLocalTankMove,
            this,
        );
        this.scene.events.off(GameEvent.MatchEnd, this.handleMatchEnd, this);
        this.scene.events.off(
            GameEvent.MatchRestartRequested,
            this.handleRestartRequested,
            this,
        );
        this.scene.events.off(
            GameEvent.BarrelDestroy,
            this.handleBarrelDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.TankDestroy,
            this.handleTankDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.ProjectileFire,
            this.handleProjectileFire,
            this,
        );
        this.scene.events.off(
            GameEvent.ProjectileDestroy,
            this.handleProjectileDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.ProjectilesCollide,
            this.handleProjectilesCollide,
            this,
        );
        this.scene.events.off(
            GameEvent.ProjectileFireFail,
            this.handleProjectileFireFail,
            this,
        );
        this.scene.events.off(
            GameEvent.BlockDestroy,
            this.handleBlockDestroy,
            this,
        );
        this.scene.events.off(
            GameEvent.ChampNextMatchRequested,
            this.handleChampNextMatchRequested,
            this,
        );
        this.scene.events.off(
            GameEvent.ChampionshipFinishRequested,
            this.handleChampionshipFinishRequested,
            this,
        );
        this.hub.offTankMoved(this.handleTankMoved);
        this.hub.offBotRosterChanged(this.handleBotRosterChanged);
        this.hub.offConnectionLost(this.handleConnectionLost);
        this.hub.offPlayerJoined(this.handlePlayerJoined);
        this.hub.offMatchStarted(this.handleMatchStarted);
        this.hub.offDeathWallStep(this.handleDeathWallStep);
        this.hub.offBarrelDestroyed(this.handleBarrelDestroyed);
        this.hub.offTankDestroyed(this.handleTankDestroyed);
        this.hub.offBlockDestroyed(this.handleBlockDestroyed);
        this.hub.offProjectileFired(this.handleProjectileFired);
        this.hub.offProjectileDestroyed(this.handleProjectileDestroyed);
        this.hub.offProjectilesCollided(this.handleProjectilesCollided);
        this.hub.offMatchEnded(this.handleMatchEnded);
        this.hub.offChampionshipFinished(this.handleChampionshipFinished);
        this.hub.offProjectileFireFailed(this.handleProjectileFireFailed);
        this.hub.offPlayerJoined(this.handlePlayerJoined);
        this.hub.offPlayerDisconnected(this.handlePlayerDisconnected);
        this.hub.offPlayerReconnected(this.handlePlayerReconnected);
        this.hub
            .leaveRoom(sessionConfig.roomId, sessionConfig.champId)
            .catch(() => {});
        this.hub.stop().catch(() => {});
    }
}
