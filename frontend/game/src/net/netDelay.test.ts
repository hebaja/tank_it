import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HubConnection } from '@microsoft/signalr';
import { addNetDelay, readNetDelay } from './netDelay';

describe('readNetDelay', () => {
    it.each([
        ['?netDelay=150', 150],
        ['?roomId=a&netDelay=40', 40],
        ['?netDelay=999999', 5000],
        ['?netDelay=-10', 0],
        ['?netDelay=abc', 0],
        ['', 0],
    ])('reads %s as %d ms on the dev server', (search, expected) => {
        expect(readNetDelay(search, true)).toBe(expected);
    });

    it('is off in production builds', () => {
        expect(readNetDelay('?netDelay=150', false)).toBe(0);
    });
});

describe('addNetDelay', () => {
    const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
    const sent: unknown[][] = [];
    const emit = (event: string, payload: unknown) =>
        handlers.get(event)?.forEach((handler) => handler(payload));
    let conn: Pick<HubConnection, 'send' | 'invoke' | 'on' | 'off'>;

    beforeEach(() => {
        vi.useFakeTimers();
        handlers.clear();
        sent.length = 0;
        conn = {
            send: async (...args) => void sent.push(args),
            invoke: async () => 'joined' as never,
            on: (event: string, handler: (...args: unknown[]) => void) => {
                if (!handlers.has(event)) handlers.set(event, new Set());
                handlers.get(event)!.add(handler);
            },
            off: (event: string, handler?: (...args: unknown[]) => void) => {
                if (handler) handlers.get(event)?.delete(handler);
                else handlers.delete(event);
            },
        };
        addNetDelay(conn, 150);
    });
    afterEach(() => vi.useRealTimers());

    it('sends after half of the delay, in order', async () => {
        void conn.send('TankMove', 1);
        void conn.send('TankMove', 2);

        await vi.advanceTimersByTimeAsync(74);
        expect(sent).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(sent).toEqual([
            ['TankMove', 1],
            ['TankMove', 2],
        ]);
    });

    it('delivers events after half of the delay, in order', async () => {
        const received: unknown[] = [];
        conn.on('TankMoved', (payload) => received.push(payload));

        emit('TankMoved', 1);
        emit('TankMoved', 2);

        await vi.advanceTimersByTimeAsync(74);
        expect(received).toEqual([]);
        await vi.advanceTimersByTimeAsync(1);
        expect(received).toEqual([1, 2]);
    });

    it('makes a call and its answer take the whole delay', async () => {
        const done = vi.fn();
        void conn.invoke('JoinRoom').then(done);

        await vi.advanceTimersByTimeAsync(149);
        expect(done).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        expect(done).toHaveBeenCalledWith('joined');
    });

    it('drops an event whose handler was removed while it was on its way', async () => {
        const handler = vi.fn();
        conn.on('TankMoved', handler);
        emit('TankMoved', 1);
        conn.off('TankMoved', handler);

        await vi.runAllTimersAsync();
        expect(handler).not.toHaveBeenCalled();
        expect(handlers.get('TankMoved')?.size).toBe(0);
    });
});
