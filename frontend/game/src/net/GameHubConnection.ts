import * as signalR from '@microsoft/signalr';
import type {
    BarrelDestroyPayload,
    BlockDestroyPayload,
    BotRosterPayload,
    ChampionshipFinishedPayload,
    DeathWallStepPayload,
    GameMode,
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
} from './contracts';
import { addNetDelay, readNetDelay } from './netDelay';

const DEFAULT_HUB_URL =
    import.meta.env.VITE_HUB_URL ?? 'http://localhost:8080/hubs/game';

export class GameHubConnection {
    private conn: signalR.HubConnection;
    private started: Promise<void> | null = null;
    private connectionId: string | null = null;
    private onRoomRejoinedCallback?: (payload: RoomJoinedPayload) => void;
    private lastJoin?: { roomId: string; color: string; mode: GameMode };
    private connectionLost = new Set<() => void>();

    /**
     * @param accessTokenFactory Called on every (re)connect; the hub requires
     * a JWT (registered or guest account).
     */
    constructor(
        hubUrl: string = DEFAULT_HUB_URL,
        accessTokenFactory?: () => string | Promise<string>,
    ) {
        this.conn = new signalR.HubConnectionBuilder()
            .withUrl(hubUrl, accessTokenFactory ? { accessTokenFactory } : {})
            .withAutomaticReconnect([0, 2_000, 5_000, 8_000])
            .build();
        const netDelay = readNetDelay();
        if (netDelay > 0) addNetDelay(this.conn, netDelay);
        this.conn.onreconnected(async () => {
            if (!this.lastJoin) return;
            try {
                const { roomId, color, mode } = this.lastJoin;
                const joined = await this.joinRoom(roomId, color, mode);
                this.onRoomRejoinedCallback?.(joined);
            } catch (error) {
                console.warn('[GameHubConnection] room rejoin failed', error);
            }
        });
        this.conn.onreconnecting(this.notifyConnectionLost);
        this.conn.onclose(this.notifyConnectionLost);
    }

    private notifyConnectionLost = () => {
        this.connectionId = null;
        for (const callback of this.connectionLost) callback();
    };

    onConnectionLost(callback: () => void): void {
        this.connectionLost.add(callback);
    }
    offConnectionLost(callback: () => void): void {
        this.connectionLost.delete(callback);
    }

    getConnectionId(): string | null {
        return this.connectionId;
    }

    onRoomRejoined(callback: (payload: RoomJoinedPayload) => void): void {
        this.onRoomRejoinedCallback = callback;
    }

    async start(): Promise<void> {
        if (!this.started) this.started = this.conn.start();
        return this.started;
    }

    async stop(): Promise<void> {
        this.started = null;
        await this.conn.stop();
    }

    async joinRoom(
        roomId: string,
        color: string,
        mode: GameMode,
        seatTransferToken?: string,
    ): Promise<RoomJoinedPayload> {
        this.lastJoin = { roomId, color, mode };
        const joined = await this.conn.invoke<RoomJoinedPayload>(
            seatTransferToken ? 'TransferSeat' : 'JoinRoom',
            roomId,
            color,
            mode,
            ...(seatTransferToken ? [seatTransferToken] : []),
        );
        this.connectionId = joined.connectionId;
        return joined;
    }
    async leaveRoom(roomId: string, champId?: string): Promise<void> {
        await this.conn.invoke('LeaveRoom', roomId, champId ?? '');
    }

    claimBotControl(roomId: string): Promise<BotRosterPayload> {
        return this.conn.invoke('ClaimBotControl', roomId);
    }

    onBotRosterChanged(cb: (p: BotRosterPayload) => void): void {
        this.conn.on('BotRosterChanged', cb);
    }

    offBotRosterChanged(cb: (p: BotRosterPayload) => void): void {
        this.conn.off('BotRosterChanged', cb);
    }

    async finishChampionship(roomId: string): Promise<void> {
        await this.conn.invoke('FinishChampionship', roomId);
    }

    sendTankMove(payload: TankMovePayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('TankMove', payload)
            .catch((err) =>
                console.warn('[GameHubConnection] TankMove send failed', err),
            );
    }

    sendMatchEnd(payload: MatchEndPayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('MatchEnd', payload)
            .catch((err) =>
                console.warn('[GameHubConnectio] MatchEnd send failed', err),
            );
    }

    sendStartMatch(roomId: string, champId?: string): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('StartMatch', roomId, champId)
            .catch((err) =>
                console.warn('[GameHubConnection] StartMatch send failed', err),
            );
    }

    sendBlockDestroy(payload: BlockDestroyPayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('BlockDestroy', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] BlockDestroyed send failed',
                    err,
                ),
            );
    }

    sendBarrelDestroy(payload: BarrelDestroyPayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('BarrelDestroy', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] DestroyBarrel send failed',
                    err,
                ),
            );
    }

    sendTankDestroy(payload: TankDestroyPayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('TankDestroy', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] TankDestroy send failed',
                    err,
                ),
            );
    }

    sendProjectileFire(payload: ProjectilePayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('ProjectileFire', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] ProjectileFire send failed',
                    err,
                ),
            );
    }

    sendProjectileDestroy(payload: ProjectilePayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('ProjectileDestroy', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] ProjectileDestroy send failed',
                    err,
                ),
            );
    }

    sendProjectilesCollide(payload: ProjectilesCollidePayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('ProjectilesCollide', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] ProjectilesCollide send failed',
                    err,
                ),
            );
    }

    sendChampNextMatchRequested(roomId: string, champId?: string): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('StartMatch', roomId, champId)
            .catch((err) =>
                console.warn('[GameHubConnection] StartMatch send failed', err),
            );
    }

    sendProjectileFireFail(payload: TankInfoPayload): void {
        if (this.conn.state !== signalR.HubConnectionState.Connected) return;
        this.conn
            .send('ProjectileFireFail', payload)
            .catch((err) =>
                console.warn(
                    '[GameHubConnection] ProjectileFireFail send failed',
                    err,
                ),
            );
    }

    onTankMoved(cb: (p: TankMovedPayload) => void): void {
        this.conn.on('TankMoved', cb);
    }
    offTankMoved(cb: (p: TankMovedPayload) => void): void {
        this.conn.off('TankMoved', cb);
    }
    onMatchStarted(cb: (p: MatchStartedPayload) => void): void {
        this.conn.on('MatchStarted', cb);
    }
    offMatchStarted(cb: (p: MatchStartedPayload) => void): void {
        this.conn.off('MatchStarted', cb);
    }
    onDeathWallStep(cb: (p: DeathWallStepPayload) => void): void {
        this.conn.on('DeathWallStep', cb);
    }
    offDeathWallStep(cb: (p: DeathWallStepPayload) => void): void {
        this.conn.off('DeathWallStep', cb);
    }
    onBlockDestroyed(cb: (p: BlockDestroyPayload) => void): void {
        this.conn.on('BlockDestroyed', cb);
    }
    offBlockDestroyed(cb: (p: BlockDestroyPayload) => void): void {
        this.conn.off('BlockDestroyed', cb);
    }
    onBarrelDestroyed(cb: (p: BarrelDestroyPayload) => void): void {
        this.conn.on('BarrelDestroyed', cb);
    }
    offBarrelDestroyed(cb: (p: BarrelDestroyPayload) => void): void {
        this.conn.off('BarrelDestroyed', cb);
    }
    onTankDestroyed(cb: (p: TankDestroyPayload) => void): void {
        this.conn.on('TankDestroyed', cb);
    }
    offTankDestroyed(cb: (p: TankDestroyPayload) => void): void {
        this.conn.off('TankDestroyed', cb);
    }
    onProjectileFired(cb: (p: ProjectilePayload) => void): void {
        this.conn.on('ProjectileFired', cb);
    }
    offProjectileFired(cb: (p: ProjectilePayload) => void): void {
        this.conn.off('ProjectileFired', cb);
    }
    onProjectileDestroyed(cb: (p: ProjectilePayload) => void): void {
        this.conn.on('ProjectileDestroyed', cb);
    }
    offProjectileDestroyed(cb: (p: ProjectilePayload) => void): void {
        this.conn.off('ProjectileDestroyed', cb);
    }
    onProjectilesCollided(cb: (p: ProjectilesCollidePayload) => void): void {
        this.conn.on('ProjectilesCollided', cb);
    }
    offProjectilesCollided(cb: (p: ProjectilesCollidePayload) => void): void {
        this.conn.off('ProjectilesCollided', cb);
    }
    onMatchEnded(cb: (p: MatchEndedPayload) => void): void {
        this.conn.on('MatchEnded', cb);
    }
    offMatchEnded(cb: (p: MatchEndedPayload) => void): void {
        this.conn.off('MatchEnded', cb);
    }
    onPlayerJoined(cb: (p: PlayerJoinedPayload) => void): void {
        this.conn.on('PlayerJoined', cb);
    }
    offPlayerJoined(cb: (p: PlayerJoinedPayload) => void): void {
        this.conn.off('PlayerJoined', cb);
    }
    onPlayerDisconnected(cb: (p: PlayerDisconnectedPayload) => void): void {
        this.conn.on('PlayerDisconnected', cb);
    }
    offPlayerDisconnected(cb: (p: PlayerDisconnectedPayload) => void): void {
        this.conn.off('PlayerDisconnected', cb);
    }
    onPlayerReconnected(cb: (p: PlayerDisconnectedPayload) => void): void {
        this.conn.on('PlayerReconnected', cb);
    }
    offPlayerReconnected(cb: (p: PlayerDisconnectedPayload) => void): void {
        this.conn.off('PlayerReconnected', cb);
    }
    onChampionshipFinished(cb: (p: ChampionshipFinishedPayload) => void): void {
        this.conn.on('ChampionshipFinished', cb);
    }
    offChampionshipFinished(
        cb: (p: ChampionshipFinishedPayload) => void,
    ): void {
        this.conn.off('ChampionshipFinished', cb);
    }
    onProjectileFireFailed(cb: (p: TankInfoPayload) => void): void {
        this.conn.on('ProjectileFireFailed', cb);
    }
    offProjectileFireFailed(cb: (p: TankInfoPayload) => void): void {
        this.conn.off('ProjectileFireFailed', cb);
    }

    get state(): signalR.HubConnectionState {
        return this.conn.state;
    }
}
