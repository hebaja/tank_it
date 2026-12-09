import { request } from '../auth/api';
import type { GameMode, RoomSummary } from './contracts';

/** Rooms with a free seat whose match has not started, newest first. */
export function listRooms(accessToken: string): Promise<RoomSummary[]> {
    return request<RoomSummary[]>('GET', '/api/rooms', { accessToken });
}

/** Creates a room hosted by the caller; join it next with its `roomId`. */
export function createRoom(
    mode: GameMode,
    accessToken: string,
): Promise<RoomSummary> {
    return request<RoomSummary>('POST', '/api/rooms', {
        body: { mode },
        accessToken,
    });
}
