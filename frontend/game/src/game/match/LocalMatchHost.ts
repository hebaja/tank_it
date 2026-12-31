import type { Scene, Time } from 'phaser';
import type {
    ChampionshipFinishedPayload,
    DeathWallStepPayload,
    MatchEndedPayload,
    MatchStartedPayload,
    PlayerInfo,
    Position,
    RoomJoinedPayload,
    TankDestroyPayload,
} from '../../net/contracts';
import { sessionConfig } from '../../net/sessionConfig';
import { Color } from '../config/color';
import { GameEvent } from '../config/events';
import { GAME_CONFIG } from '../config/game';
import { LocalSeries } from './LocalSeries';
import type { MatchHost } from './MatchHost';

/** This browser drives every tank, so all of them share one connection id. */
const LOCAL_ID = 'local';

/**
 * Hosts Local Play entirely in the browser: no login, server or database.
 * It sends the scene the same events `NetworkManager` relays online. Timers run
 * on the scene clock, so they stop while the game is paused.
 */
export class LocalMatchHost implements MatchHost {
    private readonly series: LocalSeries;
    private readonly human: Color;
    private deathWall?: Time.TimerEvent;
    private settlement?: Time.TimerEvent;
    private matchCount = 0;
    private running = false;

    constructor(
        private readonly scene: Scene,
        /** Tiles where a barrel may appear. */
        private readonly freeTiles: Position[],
    ) {
        this.human = Object.values(Color).includes(sessionConfig.localColor)
            ? sessionConfig.localColor
            : Color.blue;
        this.series = new LocalSeries(sessionConfig.mode, this.human);

        const { events } = scene;
        events.on(GameEvent.TankDestroy, this.handleTankDestroy, this);
        events.on(GameEvent.ChampNextMatchRequested, this.startMatch, this);
        events.on(
            GameEvent.ChampionshipFinishRequested,
            this.handleFinishRequested,
            this,
        );
        this.startMatch();
    }

    destroy() {
        this.stopTimers();
        const { events } = this.scene;
        events.off(GameEvent.TankDestroy, this.handleTankDestroy, this);
        events.off(GameEvent.ChampNextMatchRequested, this.startMatch, this);
        events.off(
            GameEvent.ChampionshipFinishRequested,
            this.handleFinishRequested,
            this,
        );
    }

    private startMatch() {
        if (this.running) return;
        const activeColors = this.series.startMatch();
        if (!activeColors) return;

        this.running = true;
        this.matchCount++;
        const common = {
            roomId: sessionConfig.roomId,
            mode: this.series.mode,
            players: activeColors.map((color) => this.player(color)),
            tankScore: this.series.standings(),
            randomBarrelPositions: pickRandom(
                this.freeTiles,
                GAME_CONFIG.barrel.count,
            ),
        };

        // The first match enters the arena; the next ones reset it.
        if (this.matchCount === 1)
            this.scene.events.emit(GameEvent.RoomJoined, {
                ...common,
                connectionId: LOCAL_ID,
                roomCreatedAt: Date.now(),
                deathWallStep: -1,
                championshipId: LOCAL_ID,
            } satisfies RoomJoinedPayload);
        else
            this.scene.events.emit(GameEvent.MatchStarted, {
                ...common,
                champioshipId: LOCAL_ID,
                matchId: this.matchId(),
                activeColors,
            } satisfies MatchStartedPayload);

        this.scheduleDeathWall(0, GAME_CONFIG.deathWall.firstStepMs);
    }

    private player(color: Color): PlayerInfo {
        return {
            connectionId: LOCAL_ID,
            controllerConnectionId: LOCAL_ID,
            color,
            isAi: this.series.isAi(color),
            isConnected: true,
        };
    }

    private matchId(): string {
        return `${LOCAL_ID}-${this.matchCount}`;
    }

    private scheduleDeathWall(step: number, delay: number) {
        this.deathWall = this.scene.time.delayedCall(delay, () => {
            // Before the step: it may kill the last tanks and end the match,
            // which cancels the next one.
            if (step < GAME_CONFIG.deathWall.lastStep)
                this.scheduleDeathWall(
                    step + 1,
                    GAME_CONFIG.deathWall.stepIntervalMs,
                );
            this.scene.events.emit(GameEvent.DeathWallStep, {
                roomId: sessionConfig.roomId,
                step,
            } satisfies DeathWallStepPayload);
        });
    }

    private handleTankDestroy(payload: TankDestroyPayload) {
        if (!this.running) return;
        const recorded = this.series.recordDeath(
            payload.color,
            this.scene.time.now,
            payload.wallStep ?? null,
        );
        if (!recorded || this.series.aliveCount > 1) return;

        // A bullet still in flight may take the last tank too.
        this.settlement?.remove();
        if (this.series.aliveCount === 0) this.finishMatch();
        else
            this.settlement = this.scene.time.delayedCall(
                GAME_CONFIG.timing.settlementGrace,
                () => this.finishMatch(),
            );
    }

    private finishMatch() {
        this.running = false;
        this.stopTimers();
        const { matchWinner, champion, tanksScore } = this.series.finishMatch();
        this.scene.events.emit(GameEvent.MatchEnded, {
            roomId: sessionConfig.roomId,
            mode: this.series.mode,
            isChampionship: this.series.mode === 'championship',
            championshipStatus: champion ? 'completed' : 'in_progress',
            championshipId: LOCAL_ID,
            matchId: this.matchId(),
            ft: this.series.target,
            tanksScore,
            matchWinnerId: matchWinner ?? '',
            championshipWinnerId: champion ?? '',
        } satisfies MatchEndedPayload);
    }

    private handleFinishRequested() {
        this.scene.events.emit(GameEvent.ChampionshipFinished, {
            roomId: sessionConfig.roomId,
        } satisfies ChampionshipFinishedPayload);
    }

    private stopTimers() {
        this.deathWall?.remove();
        this.settlement?.remove();
        this.deathWall = undefined;
        this.settlement = undefined;
    }
}

function pickRandom<T>(items: readonly T[], count: number): T[] {
    const pool = [...items];
    const picked: T[] = [];
    while (picked.length < count && pool.length > 0)
        picked.push(...pool.splice(Math.floor(Math.random() * pool.length), 1));
    return picked;
}
