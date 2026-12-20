export type GameMode = 'single' | 'championship';

export interface PlayerInfo {
    connectionId: string;
    color: string;
    userId?: string;
    username?: string;
    isAi?: boolean;
    controllerConnectionId?: string | null;
}

export interface BotRosterPayload {
    roomId: string;
    players: PlayerInfo[];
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
    lobby?: LobbyPayload;
}

/** One seat per user, in join order. */
export interface LobbyPlayer {
    userId: string;
    username: string;
    color: string;
    ready: boolean;
    /** AI seats have no user; the host adds and removes them. */
    isAi?: boolean;
}

/** Whole pre-match room state; the hub resends it on every change. */
export interface LobbyPayload {
    roomId: string;
    mode: GameMode;
    hostUserId: string | null;
    minPlayers: number;
    maxPlayers: number;
    started: boolean;
    players: LobbyPlayer[];
}

/** A room as GET/POST /api/rooms return it. */
export interface RoomSummary {
    roomId: string;
    mode: GameMode;
    hostUsername: string;
    playerCount: number;
    maxPlayers: number;
    takenColors: string[];
    createdAt: number;
}

export interface RoomAvailabilityPayload {
    roomId: string;
    isStarted: boolean;
    isFull: boolean;
    availableColors: string[];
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
