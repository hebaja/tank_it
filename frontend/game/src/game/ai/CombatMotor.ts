import type { Tank } from '../objects/Tank';
import type { CombatAction } from './combat';

/** Rotations and shots are pulses; translation persists for the decision window. */
export class CombatMotor {
    static readonly ACTION_MS = 50;
    private actions = new Map<Tank, CombatAction>();

    set(tank: Tank, action: CombatAction) {
        if (!tank.active) return;
        this.actions.set(tank, action);
        tank.setVelocity(0, 0);
        tank.applyAction(action, tank.getIsSlow() ? 3 : 6);
    }

    update() {
        for (const [tank, action] of this.actions) {
            if (!tank.active || !tank.getIsLocal()) {
                this.actions.delete(tank);
                continue;
            }
            if (action === 1 || action === 2) tank.applyAction(action);
        }
    }

    clear() {
        for (const tank of this.actions.keys())
            if (tank.active) tank.setVelocity(0, 0);
        this.actions.clear();
    }
}
