import type { Tank } from './objects/Tank';

export interface StepResult {
    observation: ReturnType<Tank['getObservation']>;
    reward: number;
    endedByDestruction: boolean;
    timeLimitReached: boolean;
    info: Record<string, unknown>;
}
