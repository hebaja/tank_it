import type { Scene } from 'phaser';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
    sessionConfig: { roomId: 'local', localColor: 'red', mode: 'single' },
}));
vi.mock('../../net/sessionConfig', () => session);

import type {
    MatchEndedPayload,
    MatchStartedPayload,
    RoomJoinedPayload,
} from '../../net/contracts';
import { Color } from '../config/color';
import { GameEvent } from '../config/events';
import { LocalMatchHost } from './LocalMatchHost';

/** Scene double: an event bus and a clock that the test moves by hand. */
class FakeScene {
    readonly emitted: { event: string; payload: unknown }[] = [];
    private listeners: { event: string; cb: unknown; context: unknown }[] = [];
    private timers: { at: number; cb: () => void }[] = [];

    readonly events = {
        on: (event: string, cb: unknown, context: unknown) =>
            this.listeners.push({ event, cb, context }),
        off: (event: string, cb: unknown, context: unknown) => {
            this.listeners = this.listeners.filter(
                (l) =>
                    l.event !== event || l.cb !== cb || l.context !== context,
            );
        },
        emit: (event: string, payload?: unknown) => {
            this.emitted.push({ event, payload });
            for (const l of [...this.listeners])
                if (l.event === event)
                    (l.cb as (p: unknown) => void).call(l.context, payload);
        },
    };

    readonly time = {
        now: 0,
        delayedCall: (delay: number, cb: () => void) => {
            const timer = { at: this.time.now + delay, cb };
            this.timers.push(timer);
            return {
                remove: () => {
                    this.timers = this.timers.filter((t) => t !== timer);
                },
            };
        },
    };

    advance(ms: number) {
        const end = this.time.now + ms;
        for (;;) {
            const next = this.timers
                .filter((t) => t.at <= end)
                .sort((a, b) => a.at - b.at)[0];
            if (!next) break;
            this.timers = this.timers.filter((t) => t !== next);
            this.time.now = next.at;
            next.cb();
        }
        this.time.now = end;
    }

    payloads<T>(event: string): T[] {
        return this.emitted
            .filter((e) => e.event === event)
            .map((e) => e.payload as T);
    }

    kill(color: Color) {
        this.events.emit(GameEvent.TankDestroy, { color, wallStep: null });
    }

    get listenerCount() {
        return this.listeners.length;
    }
}

const freeTiles = Array.from({ length: 30 }, (_, i) => ({ x: i, y: 1 }));

function start(mode = 'single') {
    session.sessionConfig.mode = mode;
    const scene = new FakeScene();
    const host = new LocalMatchHost(scene as unknown as Scene, freeTiles);
    return { scene, host };
}

describe('LocalMatchHost', () => {
    beforeEach(() => {
        session.sessionConfig.localColor = 'red';
    });

    it('opens the arena with the picked tank, three bots and ten barrels', () => {
        const { scene } = start();

        const [joined] = scene.payloads<RoomJoinedPayload>(
            GameEvent.RoomJoined,
        );
        expect(joined.players.map((p) => [p.color, p.isAi])).toEqual([
            ['blue', true],
            ['red', false],
            ['green', true],
            ['dark', true],
        ]);
        // Every tank is driven by this browser.
        for (const player of joined.players)
            expect(player.controllerConnectionId).toBe(joined.connectionId);
        const tiles = joined.randomBarrelPositions.map((p) => `${p.x},${p.y}`);
        expect(new Set(tiles).size).toBe(10);
    });

    it('falls back to blue for an unknown color', () => {
        session.sessionConfig.localColor = 'pink';
        const { scene } = start();

        const [joined] = scene.payloads<RoomJoinedPayload>(
            GameEvent.RoomJoined,
        );
        expect(joined.players.find((p) => !p.isAi)?.color).toBe('blue');
    });

    it('moves the wall after 25 s and then every 10 s, up to step 6', () => {
        const { scene } = start();
        const steps = () =>
            scene
                .payloads<{ step: number }>(GameEvent.DeathWallStep)
                .map((p) => p.step);

        scene.advance(24_999);
        expect(steps()).toEqual([]);
        scene.advance(1);
        expect(steps()).toEqual([0]);
        scene.advance(10_000);
        expect(steps()).toEqual([0, 1]);
        scene.advance(200_000);
        expect(steps()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    });

    it('ends the match shortly after one tank is left and stops the wall', () => {
        const { scene } = start();
        for (const color of [Color.blue, Color.green, Color.dark]) {
            scene.advance(1000);
            scene.kill(color);
        }
        expect(scene.payloads(GameEvent.MatchEnded)).toHaveLength(0);

        scene.advance(1500);

        const [ended] = scene.payloads<MatchEndedPayload>(GameEvent.MatchEnded);
        expect(ended).toMatchObject({
            isChampionship: false,
            ft: 3,
            matchWinnerId: 'red',
            championshipWinnerId: '',
        });
        scene.advance(300_000);
        expect(scene.payloads(GameEvent.DeathWallStep)).toHaveLength(0);
        expect(scene.payloads(GameEvent.MatchEnded)).toHaveLength(1);
    });

    it('stops the wall when one of its steps ends the match', () => {
        const { scene } = start();
        scene.events.on(
            GameEvent.DeathWallStep,
            () => Object.values(Color).forEach((color) => scene.kill(color)),
            undefined,
        );

        scene.advance(25_000);
        expect(scene.payloads(GameEvent.MatchEnded)).toHaveLength(1);
        scene.advance(100_000);

        expect(scene.payloads(GameEvent.DeathWallStep)).toHaveLength(1);
    });

    it('counts a last tank that dies before the match is settled', () => {
        const { scene } = start();
        scene.kill(Color.blue);
        scene.advance(1000);
        scene.kill(Color.green);
        scene.advance(1000);
        scene.kill(Color.dark);
        scene.advance(100);
        scene.kill(Color.red);

        const [ended] = scene.payloads<MatchEndedPayload>(GameEvent.MatchEnded);
        expect(ended.matchWinnerId).toBe('');
        scene.advance(5000);
        expect(scene.payloads(GameEvent.MatchEnded)).toHaveLength(1);
    });

    it('starts the next match with the score so far, but not mid-match', () => {
        const { scene } = start('championship');
        scene.events.emit(GameEvent.ChampNextMatchRequested);
        expect(scene.payloads(GameEvent.MatchStarted)).toHaveLength(0);

        for (const color of [Color.blue, Color.green, Color.dark]) {
            scene.kill(color);
            scene.advance(1000);
        }
        scene.advance(1500);
        scene.events.emit(GameEvent.ChampNextMatchRequested);

        const [next] = scene.payloads<MatchStartedPayload>(
            GameEvent.MatchStarted,
        );
        expect(next.activeColors).toHaveLength(4);
        expect(next.tankScore.find((t) => t.color === 'red')?.score).toBe(3);
        // The wall starts over with the match.
        scene.advance(25_000);
        expect(scene.payloads(GameEvent.DeathWallStep)).toHaveLength(1);
    });

    it('leaves the game when the player asks to finish', () => {
        const { scene } = start();

        scene.events.emit(GameEvent.ChampionshipFinishRequested);

        expect(scene.payloads(GameEvent.ChampionshipFinished)).toEqual([
            { roomId: 'local' },
        ]);
    });

    it('stops listening and counting once destroyed', () => {
        const { scene, host } = start();

        host.destroy();
        scene.advance(100_000);

        expect(scene.listenerCount).toBe(0);
        expect(scene.payloads(GameEvent.DeathWallStep)).toHaveLength(0);
    });
});
