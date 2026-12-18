import type { Tank } from './objects/Tank';

export type Observation = ReturnType<Tank['getObservation']>;
export type Action = 0 | 1 | 2 | 3 | 4 | 5;

export interface StepResult {
    observation: Observation;
    reward: number;
    endedByDestruction: boolean;
    timeLimitReached: boolean;
    info: Record<string, unknown>;
}

export interface TrainingMessage {
    type: 'reset' | 'step_result';
    requestId: number;
    episode: number;
    step: number;
    result: StepResult;
}
