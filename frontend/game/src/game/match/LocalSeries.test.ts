import { describe, expect, it } from 'vitest';
import { Color } from '../config/color';
import { LocalSeries } from './LocalSeries';

/** Plays one match where the tanks die in this order, one second apart. */
function play(series: LocalSeries, ...deaths: Color[]) {
    series.startMatch();
    deaths.forEach((color, i) => series.recordDeath(color, i * 1000, null));
    return series.finishMatch();
}

function scores(result: { tanksScore: { color: string; score: number }[] }) {
    return Object.fromEntries(
        result.tanksScore.map(({ color, score }) => [color, score]),
    );
}

describe('LocalSeries', () => {
    it('scores a single match by order of death', () => {
        const series = new LocalSeries('single', Color.blue);

        const result = play(series, Color.red, Color.dark, Color.green);

        expect(scores(result)).toEqual({ red: 0, dark: 1, green: 2, blue: 3 });
        expect(result.matchWinner).toBe(Color.blue);
        expect(result.champion).toBeNull();
        expect(result.tanksScore.find((t) => t.color === 'blue')).toMatchObject(
            { user: 'You', placement: 0, isMatchWinner: true },
        );
        expect(series.target).toBe(3);
    });

    it('gives tanks that die within the tie window the best score among them', () => {
        const series = new LocalSeries('single', Color.blue);
        series.startMatch();
        series.recordDeath(Color.red, 0, null);
        series.recordDeath(Color.dark, 500, null);
        series.recordDeath(Color.green, 1001, null);

        expect(scores(series.finishMatch())).toEqual({
            red: 1,
            dark: 1,
            green: 2,
            blue: 3,
        });
    });

    it('ties deaths of the same wall step and splits those of different steps', () => {
        const series = new LocalSeries('single', Color.blue);
        series.startMatch();
        series.recordDeath(Color.red, 0, 1);
        series.recordDeath(Color.dark, 900, 1);
        series.recordDeath(Color.green, 901, 2);

        expect(scores(series.finishMatch())).toEqual({
            red: 1,
            dark: 1,
            green: 2,
            blue: 3,
        });
    });

    it('has no match winner when the last tanks die together', () => {
        const series = new LocalSeries('single', Color.blue);
        series.startMatch();
        series.recordDeath(Color.red, 0, null);
        series.recordDeath(Color.dark, 1000, null);
        series.recordDeath(Color.green, 5000, null);
        series.recordDeath(Color.blue, 5100, null);

        const result = series.finishMatch();

        expect(result.matchWinner).toBeNull();
        expect(scores(result)).toEqual({ red: 0, dark: 1, green: 3, blue: 3 });
    });

    it('ignores a second death of the same tank', () => {
        const series = new LocalSeries('single', Color.blue);
        series.startMatch();

        expect(series.recordDeath(Color.red, 0, null)).toBe(true);
        expect(series.recordDeath(Color.red, 1, null)).toBe(false);
        expect(series.aliveCount).toBe(3);
    });

    it('adds up championship points until one tank reaches ten', () => {
        const series = new LocalSeries('championship', Color.blue);
        const order = [Color.red, Color.dark, Color.green];

        for (let i = 0; i < 3; i++)
            expect(play(series, ...order).champion).toBeNull();
        const last = play(series, ...order);

        expect(last.champion).toBe(Color.blue);
        expect(scores(last)).toEqual({ red: 0, dark: 4, green: 8, blue: 12 });
        expect(series.startMatch()).toBeNull();
    });

    it('replays an exact tie at the target with the leaders only', () => {
        const series = new LocalSeries('championship', Color.blue);
        // blue and green: 3 + 2 + 3 + 2 = 10 each.
        play(series, Color.red, Color.dark, Color.green);
        play(series, Color.red, Color.dark, Color.blue);
        play(series, Color.red, Color.dark, Color.green);
        const tied = play(series, Color.red, Color.dark, Color.blue);
        expect(tied.champion).toBeNull();

        expect(series.startMatch()).toEqual([Color.blue, Color.green]);
        series.recordDeath(Color.blue, 0, null);
        const decided = series.finishMatch();

        expect(decided.champion).toBe(Color.green);
        expect(scores(decided)).toEqual({
            red: 0,
            dark: 4,
            blue: 10,
            green: 11,
        });
    });
});
