import { COMBAT_FEATURES, COMBAT_SCHEMA, type CombatAction } from './combat';

export interface PolicyArtifact {
    schema: string;
    formatVersion: number;
    architecture: number[];
    features: string[];
    actionDurationMs: number;
    turnDegrees: number;
    layers: { weights: number[][]; bias: number[] }[];
    parityCases?: { observation: number[]; values: number[] }[];
}

export class NeuralPolicy {
    constructor(private readonly artifact: PolicyArtifact) {
        if (
            artifact.schema !== COMBAT_SCHEMA ||
            artifact.formatVersion !== 1 ||
            JSON.stringify(artifact.architecture) !== '[36,64,64,6]' ||
            JSON.stringify(artifact.features) !==
                JSON.stringify(COMBAT_FEATURES) ||
            artifact.actionDurationMs !== 50 ||
            artifact.turnDegrees !== 6 ||
            artifact.layers?.length !== 3
        )
            throw new Error('Incompatible combat policy');
        for (let i = 0; i < 3; i++) {
            const layer = artifact.layers[i],
                inputs = artifact.architecture[i],
                outputs = artifact.architecture[i + 1];
            if (
                !Array.isArray(layer.bias) ||
                layer.bias.length !== outputs ||
                !layer.bias.every(Number.isFinite) ||
                !Array.isArray(layer.weights) ||
                layer.weights.length !== outputs ||
                !layer.weights.every(
                    (row) =>
                        Array.isArray(row) &&
                        row.length === inputs &&
                        row.every(Number.isFinite),
                )
            )
                throw new Error('Invalid combat policy weights');
        }
    }

    values(observation: readonly number[]): number[] {
        if (observation.length !== 36 || !observation.every(Number.isFinite))
            throw new Error('Invalid combat policy input');
        let values = [...observation];
        for (let l = 0; l < this.artifact.layers.length; l++) {
            const layer = this.artifact.layers[l];
            values = layer.weights.map((weights, i) => {
                let value = layer.bias[i];
                for (let j = 0; j < weights.length; j++)
                    value += weights[j] * values[j];
                return l < 2 ? Math.max(0, value) : value;
            });
        }
        if (!values.every(Number.isFinite))
            throw new Error('Combat policy produced non-finite values');
        return values;
    }

    action(observation: readonly number[]): CombatAction {
        const values = this.values(observation);
        return values.indexOf(Math.max(...values)) as CombatAction;
    }
}

let cached: Promise<NeuralPolicy> | undefined;
export function loadCombatPolicy(): Promise<NeuralPolicy> {
    if (!cached)
        cached = fetch(new URL('models/combat-v2.json', document.baseURI))
            .then(async (response) => {
                if (!response.ok)
                    throw new Error(
                        `Combat policy could not be loaded (${response.status})`,
                    );
                const artifact = await response.json();
                const policy = new NeuralPolicy(artifact);
                if (
                    !Array.isArray(artifact.parityCases) ||
                    artifact.parityCases.length < 3
                )
                    throw new Error(
                        'Combat policy is missing parity verification cases',
                    );
                for (const test of artifact.parityCases) {
                    if (
                        !Array.isArray(test.values) ||
                        test.values.length !== 6 ||
                        !test.values.every(Number.isFinite)
                    )
                        throw new Error(
                            'Combat policy has invalid parity values',
                        );
                    const values = policy.values(test.observation);
                    if (
                        values.some(
                            (value, i) =>
                                Math.abs(value - test.values[i]) >
                                1e-4 * Math.max(1, Math.abs(value)),
                        ) ||
                        values.indexOf(Math.max(...values)) !==
                            test.values.indexOf(Math.max(...test.values))
                    )
                        throw new Error(
                            'Combat policy failed PyTorch parity verification',
                        );
                }
                return policy;
            })
            .catch((error) => {
                cached = undefined;
                throw error;
            });
    return cached;
}
