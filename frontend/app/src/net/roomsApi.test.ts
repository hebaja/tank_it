import { describe, expect, it } from 'vitest';
import {
    API_ORIGIN,
    fetchUrls,
    jsonResponse,
    requestBody,
    stubFetch,
} from '../test/helpers';
import { createRoom, listRooms } from './roomsApi';

const ROOM = {
    roomId: 'K7Q2XD',
    mode: 'single',
    hostUsername: 'gabriel',
    playerCount: 0,
    maxPlayers: 4,
    takenColors: [],
    createdAt: 1,
};

describe('roomsApi', () => {
    it('lists rooms with the bearer token', async () => {
        const fetchMock = stubFetch(() => jsonResponse([ROOM]));

        await expect(listRooms('jwt')).resolves.toEqual([ROOM]);

        expect(fetchUrls(fetchMock)).toEqual([`${API_ORIGIN}/api/rooms`]);
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.method).toBe('GET');
        expect(init.body).toBeUndefined();
        expect(init.headers).toEqual({ Authorization: 'Bearer jwt' });
    });

    it('creates a room in the requested mode', async () => {
        const fetchMock = stubFetch(() =>
            jsonResponse({ ...ROOM, mode: 'championship' }, 201),
        );

        const room = await createRoom('championship', 'jwt');

        expect(room.mode).toBe('championship');
        const init = fetchMock.mock.calls[0][1] as RequestInit;
        expect(init.method).toBe('POST');
        expect(requestBody(fetchMock.mock.calls[0])).toEqual({
            mode: 'championship',
        });
    });

    it("surfaces the backend's error message", async () => {
        stubFetch(() =>
            jsonResponse({ error: "Unknown game mode 'battle'." }, 400),
        );

        await expect(createRoom('single', 'jwt')).rejects.toThrow(
            "Unknown game mode 'battle'.",
        );
    });
});
