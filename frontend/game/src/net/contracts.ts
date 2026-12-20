import { Color } from '../game/config/color';

export type GameMode = 'single' | 'championship';

export interface TankMovePayload {
    roomId: string;
    playerId: string;
    position: { x: number; y: number };
    rotation: number;
    timestamp: number;
    sequence: number;
}

export interface PlayerInfo {
    connectionId: string;
    color: string;
    userId?: string;
    username?: string;
    isConnected?: boolean;
    isAi?: boolean;
    controllerConnectionId?: string | null;
}

export interface BotRosterPayload {
    roomId: string;
    players: PlayerInfo[];
}

export interface TankInfoPayload {
    roomId: string;
    color: string;
}

export interface RoomJoinedPayload {
    connectionId: string;
    roomId: string;
    roomCreatedAt: number;
    players: PlayerInfo[];
    deathWallStep: number;
    randomBarrelPositions: Position[];
    championshipId: string;
    mode: GameMode;
    matchState?: MatchStatePayload | null;
    matchEnded?: MatchEndedPayload | null;
    destroyedBlockTiles?: { tileX: number; tileY: number }[];
    destroyedBarrelIndices?: number[];
    tankScore?: TankScoreInfo[];
    /** CPU seats in this room; this client simulates their tanks. */
    aiColors?: Color[];
}

export interface MatchTankStatePayload {
    color: string;
    isAlive: boolean;
    position?: Position | null;
    rotation?: number | null;
    ammoCount: number;
    ammoGaugeWidth: number;
    canFire: boolean;
    rechargeRemainingMs: number;
}

export interface MatchStatePayload {
    matchId: string;
    tanks: MatchTankStatePayload[];
}

export interface PlayerJoinedPayload {
    connectionId: string;
    color: string;
    userId?: string;
    username?: string;
    championshipId?: string;
    isAlive?: boolean;
    position?: Position | null;
    rotation?: number | null;
    ammoCount?: number;
    ammoGaugeWidth?: number;
    canFire?: boolean;
    rechargeRemainingMs?: number;
}

export interface AmmoStatePayload {
    ammoCount: number;
    ammoGaugeWidth: number;
    canFire: boolean;
    rechargeRemainingMs: number;
}

export interface PlayerDisconnectedPayload {
    userId: string;
    color: Color;
    gracePeriodSeconds: number;
}

export type TankMovedPayload = TankMovePayload;

export interface BlockDestroyPayload {
    roomId: string;
    tileX: number;
    tileY: number;
    position: Position;
}

export type Position = {
    x: number;
    y: number;
};

export interface MatchEndPayload {
    roomId: string;
    championshipId: string;
}

export interface MatchStartedPayload {
    roomId: string;
    champioshipId: string;
    mode: GameMode;
    matchId: string;
    players: PlayerInfo[];
    tankScore: TankScoreInfo[];
    activeColors: Color[];
    /** Active colors driven by the CPU; this client simulates their tanks. */
    aiColors?: Color[];
    randomBarrelPositions: Position[];
}

export interface DeathWallStepPayload {
    roomId: string;
    step: number;
}

export interface BarrelDestroyPayload {
    roomId: string;
    index: number;
}

export interface TankDestroyPayload {
    roomId: string;
    championshipId: string;
    color: Color;
    x: number;
    y: number;
    wallStep?: number | null;
}

export interface ProjectilePayload {
    roomId: string;
    ownerId: string;
    projectileId: string;
    origin: Position;
    angle: number;
    color: string;
    timestamp: number;
    sequence: number;
}

export interface ProjectilesCollidePayload {
    projectileA: ProjectilePayload;
    projectileB: ProjectilePayload;
    /** Collision midpoint; optional for clients that predate this field. */
    position?: Position;
    timestamp: number;
}

export interface MatchEndedPayload {
    roomId: string;
    mode: GameMode;
    championshipStatus: string;
    isChampionship: boolean;
    championshipId: string;
    matchId: string;
    ft: number;
    tanksScore: TankScoreInfo[];
    matchWinnerId: string;
    championshipWinnerId: string;
}

export interface TankScoreInfo {
    /** Tank color name (also the token texture suffix). */
    label: string;
    /** Username of the player, or "AI". */
    user: string;
    userId?: string | null;
    color: string;
    score: number;
    placement: number;
    isMatchWinner: boolean;
    isChampionshipWinner: boolean;
}

export interface ChampionshipFinishedPayload {
    roomId: string;
}
