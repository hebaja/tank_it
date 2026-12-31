import type { GameMode, TankScoreInfo } from '../../net/contracts';
import { Color } from '../config/color';

/** Deaths this close together share the same score. */
const TIE_WINDOW_MS = 500;
/** Championship target for four tanks (GDD §6). */
const CHAMPIONSHIP_TARGET = 10;

interface Seat {
    color: Color;
    isAi: boolean;
    points: number;
    eliminated: boolean;
}

interface Death {
    color: Color;
    at: number;
    wallStep: number | null;
}

export interface MatchResult {
    matchWinner: Color | null;
    champion: Color | null;
    tanksScore: TankScoreInfo[];
}

/**
 * Scoring of a local single match or championship: one human against three CPU
 * tanks. Same rules as the backend's `MatchSettlementService`.
 */
export class LocalSeries {
    private readonly seats: Seat[];
    private playing: Color[] = [];
    private deaths: Death[] = [];
    private champion: Color | null = null;

    constructor(
        readonly mode: GameMode,
        human: Color,
    ) {
        this.seats = Object.values(Color).map((color) => ({
            color,
            isAi: color !== human,
            points: 0,
            eliminated: false,
        }));
    }

    /** Points that end the series; for a single match, the winner's score. */
    get target(): number {
        return this.mode === 'championship'
            ? CHAMPIONSHIP_TARGET
            : this.seats.length - 1;
    }

    get aliveCount(): number {
        return this.playing.length - this.deaths.length;
    }

    isAi(color: Color): boolean {
        return this.seats.some((seat) => seat.color === color && seat.isAi);
    }

    /** Colors that play the next match, or null when the series is over. */
    startMatch(): Color[] | null {
        if (this.champion) return null;
        this.deaths = [];
        this.playing = this.seats
            .filter((seat) => !seat.eliminated)
            .map((seat) => seat.color);
        return this.playing;
    }

    /** Returns false when the tank is not playing or is already dead. */
    recordDeath(color: Color, at: number, wallStep: number | null): boolean {
        if (
            !this.playing.includes(color) ||
            this.deaths.some((death) => death.color === color)
        )
            return false;
        this.deaths.push({ color, at, wallStep });
        return true;
    }

    finishMatch(): MatchResult {
        const points = this.matchPoints();
        const matchWinner =
            this.playing.find(
                (color) => !this.deaths.some((death) => death.color === color),
            ) ?? null;

        if (this.mode === 'championship') {
            for (const seat of this.seats)
                seat.points += points.get(seat.color) ?? 0;
            this.settleChampionship();
        }

        return {
            matchWinner,
            champion: this.champion,
            tanksScore: this.scoreboard(points, matchWinner),
        };
    }

    /** Accumulated points, shown next to each tank during a championship. */
    standings(): TankScoreInfo[] {
        return this.scoreboard(new Map(), null);
    }

    /**
     * First to die gets 0 and the winner gets N-1. Tanks that die together all
     * get the score of the last one among them.
     */
    private matchPoints(): Map<Color, number> {
        const points = new Map<Color, number>();
        for (let first = 0; first < this.deaths.length;) {
            let next = first + 1;
            while (
                next < this.deaths.length &&
                diedTogether(this.deaths[first], this.deaths[next])
            )
                next++;
            for (const death of this.deaths.slice(first, next))
                points.set(death.color, next - 1);
            first = next;
        }
        for (const color of this.playing)
            if (!points.has(color)) points.set(color, this.playing.length - 1);
        return points;
    }

    private settleChampionship() {
        const best = Math.max(...this.seats.map((seat) => seat.points));
        if (best < CHAMPIONSHIP_TARGET) return;

        const leaders = this.seats.filter((seat) => seat.points === best);
        if (leaders.length === 1) {
            this.champion = leaders[0].color;
            return;
        }
        // Exact tie: only the leaders play on until one of them is ahead.
        for (const seat of this.seats)
            if (!leaders.includes(seat)) seat.eliminated = true;
    }

    private scoreboard(
        points: Map<Color, number>,
        matchWinner: Color | null,
    ): TankScoreInfo[] {
        return this.seats.map((seat) => {
            const scored = points.get(seat.color) ?? 0;
            return {
                label: seat.color,
                user: seat.isAi ? 'AI' : 'You',
                color: seat.color,
                score: this.mode === 'championship' ? seat.points : scored,
                placement: Math.max(0, this.playing.length - 1 - scored),
                isMatchWinner: seat.color === matchWinner,
                isChampionshipWinner: seat.color === this.champion,
            };
        });
    }
}

function diedTogether(first: Death, other: Death): boolean {
    if (first.wallStep !== null && other.wallStep !== null)
        return first.wallStep === other.wallStep;
    return other.at - first.at <= TIE_WINDOW_MS;
}
