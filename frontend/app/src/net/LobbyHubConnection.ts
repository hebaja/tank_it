import * as signalR from '@microsoft/signalr';
import {
    GameMode,
    BotRosterPayload,
    GameStartedPayload,
    LobbyPayload,
    PlayerJoinedPayload,
    PlayerLeftPayload,
    RoomAvailabilityPayload,
    RoomStatusPayload,
} from './contracts';

const DEFAULT_HUB_URL =
    import.meta.env.VITE_HUB_URL ?? 'http://localhost:8080/hubs/game';

export class LobbyHubConnection {
    private conn: signalR.HubConnection;
    private started: Promise<void> | null = null;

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
            .withAutomaticReconnect()
            .build();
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
    ): Promise<RoomStatusPayload> {
        return await this.conn.invoke<RoomStatusPayload>(
            'JoinRoom',
            roomId,
            color,
            mode,
        );
    }

    async getRoomAvailability(
        roomId: string,
    ): Promise<RoomAvailabilityPayload> {
        return await this.conn.invoke<RoomAvailabilityPayload>(
            'GetRoomAvailability',
            roomId,
        );
    }

    async prepareSeatTransfer(roomId: string): Promise<string> {
        return await this.conn.invoke<string>('PrepareSeatTransfer', roomId);
    }

    /** Fills the free colors of a solo room with CPU tanks; returns them. */
    async addAiOpponents(roomId: string): Promise<string[]> {
        return await this.conn.invoke<string[]>('AddAiOpponents', roomId);
    }

    async leaveRoom(roomId: string, champId?: string): Promise<void> {
        await this.conn.invoke('LeaveRoom', roomId, champId ?? '');
    }

    async startMatch(roomId: string, champId: string): Promise<void> {
        await this.conn.invoke('StartMatch', roomId, champId);
    }

    async setReady(roomId: string, ready: boolean): Promise<void> {
        await this.conn.invoke('SetReady', roomId, ready);
    }

    onLobbyUpdated(cb: (p: LobbyPayload) => void): void {
        this.conn.on('LobbyUpdated', cb);
    }

    offLobbyUpdated(cb: (p: LobbyPayload) => void): void {
        this.conn.off('LobbyUpdated', cb);
    }

    addBot(roomId: string, color: string): Promise<BotRosterPayload> {
        return this.conn.invoke('AddBot', roomId, color);
    }

    removeBot(roomId: string, color: string): Promise<BotRosterPayload> {
        return this.conn.invoke('RemoveBot', roomId, color);
    }

    onBotRosterChanged(cb: (p: BotRosterPayload) => void): void {
        this.conn.on('BotRosterChanged', cb);
    }

    offBotRosterChanged(cb: (p: BotRosterPayload) => void): void {
        this.conn.off('BotRosterChanged', cb);
    }

    onPlayerJoined(cb: (p: PlayerJoinedPayload) => void): void {
        this.conn.on('PlayerJoined', cb);
    }

    offPlayerJoined(cb: (p: PlayerJoinedPayload) => void): void {
        this.conn.off('PlayerJoined', cb);
    }

    onPlayerLeft(cb: (p: PlayerLeftPayload) => void): void {
        this.conn.on('PlayerLeft', cb);
    }

    offPlayerLeft(cb: (p: PlayerLeftPayload) => void): void {
        this.conn.off('PlayerLeft', cb);
    }

    onMatchStarted(cb: (p: GameStartedPayload) => void): void {
        this.conn.on('MatchStarted', cb);
    }

    offMatchStarted(cb: (p: GameStartedPayload) => void): void {
        this.conn.off('MatchStarted', cb);
    }

    get state(): signalR.HubConnectionState {
        return this.conn.state;
    }
}
