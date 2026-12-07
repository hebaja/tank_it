export type GameMode = 'single' | 'championship';

export interface PlayerInfo {
    connectionId: string;
    color: string;
    userId?: string;
    username?: string;
}

export interface RoomStatusPayload {
    connectionId: string;
    roomId: string;
    championshipId: string;
    mode: GameMode;
    players: PlayerInfo[];
    randomBarrelPositions: BarrelPos[];
    roomCreatedAt: number;
    /** Colors of CPU seats in this room. */
    aiColors?: string[];
}

export interface PlayerJoinedPayload {
    connectionId: string;
    color: string;
    userId?: string;
    username?: string;
}

export interface PlayerLeftPayload {
    connectionId: string;
}

export type BarrelPos = {
    x: number;
    y: number;
};

export interface GameStartedPayload {
    roomId: string;
    mode?: GameMode;
}
