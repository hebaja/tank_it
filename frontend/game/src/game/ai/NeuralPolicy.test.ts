import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    loadCombatPolicy,
    NeuralPolicy,
    type PolicyArtifact,
} from './NeuralPolicy';
import { COMBAT_FEATURES, COMBAT_SCHEMA } from './combat';
import { readFileSync } from 'node:fs';

function artifact(): PolicyArtifact {
    return {
        schema: COMBAT_SCHEMA,
        formatVersion: 1,
        architecture: [36, 64, 64, 6],
        features: [...COMBAT_FEATURES],
        actionDurationMs: 50,
        turnDegrees: 6,
        layers: [
            [36, 64],
            [64, 64],
            [64, 6],
        ].map(([inputs, outputs]) => ({
            weights: Array.from({ length: outputs }, () =>
                Array(inputs).fill(0),
            ),
            bias: Array(outputs).fill(0),
        })),
    };
}

describe('released neural policy', () => {
    it('reproduces all committed PyTorch golden cases, including the chosen action', () => {
        const data = JSON.parse(
            readFileSync(
                new URL(
                    '../../../public/models/combat-v2.json',
                    import.meta.url,
                ),
                'utf8',
            ),
        ) as PolicyArtifact;
        const policy = new NeuralPolicy(data);
        expect(data.parityCases).toHaveLength(32);
        for (const sample of data.parityCases!) {
            const values = policy.values(sample.observation);
            values.forEach((value, i) =>
                expect(Math.abs(value - sample.values[i])).toBeLessThanOrEqual(
                    1e-4 * Math.max(1, Math.abs(value)),
                ),
            );
            expect(policy.action(sample.observation)).toBe(
                sample.values.indexOf(Math.max(...sample.values)),
            );
        }
    });
    afterEach(() => vi.unstubAllGlobals());
    it('requires valid PyTorch parity data and never accepts missing/NaN outputs', async () => {
        vi.stubGlobal('document', { baseURI: 'http://localhost/' });
        const data = artifact();
        const fetch = vi.fn(async () => ({ ok: true, json: async () => data }));
        vi.stubGlobal('fetch', fetch);
        await expect(loadCombatPolicy()).rejects.toThrow('missing parity');
        data.parityCases = Array.from({ length: 3 }, () => ({
            observation: Array(36).fill(0),
            values: Array(6).fill(NaN),
        }));
        await expect(loadCombatPolicy()).rejects.toThrow('invalid parity');
        data.parityCases.forEach((test) => {
            test.values = Array(6).fill(0);
        });
        const policy = await loadCombatPolicy();
        expect(policy.action(Array(36).fill(0))).toBe(0);
        await loadCombatPolicy();
        expect(fetch).toHaveBeenCalledTimes(3);
    });
    it('reproduces dense layers, hidden ReLU and a linear output before argmax', () => {
        const data = artifact();
        data.layers[0].weights[0][0] = 2;
        data.layers[0].weights[1][0] = -2;
        data.layers[1].weights[0][0] = 3;
        data.layers[1].weights[0][1] = 10;
        data.layers[2].weights[4][0] = 2;
        data.layers[2].bias[3] = -5;
        const policy = new NeuralPolicy(data);
        expect(policy.values([1, ...Array(35).fill(0)])).toEqual([
            0, 0, 0, -5, 12, 0,
        ]);
        expect(policy.action([1, ...Array(35).fill(0)])).toBe(4);
    });

    it('rejects mismatched feature order, muscles, non-finite weights and legacy observations', () => {
        const reordered = artifact();
        reordered.features.reverse();
        expect(() => new NeuralPolicy(reordered)).toThrow(
            'Incompatible combat policy',
        );
        const muscles = artifact();
        muscles.turnDegrees = 3;
        expect(() => new NeuralPolicy(muscles)).toThrow();
        const bad = artifact();
        bad.layers[0].weights[0][0] = NaN;
        expect(() => new NeuralPolicy(bad)).toThrow(
            'Invalid combat policy weights',
        );
        expect(() =>
            new NeuralPolicy(artifact()).values(Array(6).fill(0)),
        ).toThrow();
    });
});
