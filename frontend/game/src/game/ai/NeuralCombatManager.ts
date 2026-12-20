import type { Scene } from 'phaser';
import type { Tank } from '../objects/Tank';
import { CombatMotor } from './CombatMotor';
import { observeCombat, type CombatWorld } from './combat';
import { loadCombatPolicy, type NeuralPolicy } from './NeuralPolicy';

/** Only a server-authorized local bot list may be passed in a network match. */
export class NeuralCombatManager {
    private motor = new CombatMotor();
    private policy?: NeuralPolicy;
    private loading = false;
    private failed = false;
    private lastDecision = -Infinity;
    private destroyed = false;
    private failureNotice?: Phaser.GameObjects.Text;

    constructor(
        private scene: Scene,
        private tanks: () => Tank[],
        private world: () => CombatWorld,
    ) {}

    update() {
        const tanks = this.tanks().filter((t) => t.active && t.getIsLocal());
        if (!tanks.length || this.destroyed) return;
        if (!this.policy) {
            if (!this.loading && !this.failed) {
                this.loading = true;
                void loadCombatPolicy()
                    .then((policy) => {
                        if (!this.destroyed) this.policy = policy;
                    })
                    .catch((error) => {
                        if (this.destroyed) return;
                        this.failed = true;
                        this.failureNotice = this.scene.add
                            .text(
                                160,
                                420,
                                'AI model unavailable. Bots were stopped.\nReload after checking the model file.',
                                {
                                    fontSize: '20px',
                                    color: '#ffffff',
                                    backgroundColor: '#8b0000',
                                },
                            )
                            .setScrollFactor(0)
                            .setDepth(10000);
                        console.error(
                            '[AI] Neural policy unavailable; bots were stopped.',
                            error,
                        );
                    });
            }
            return;
        }
        this.motor.update();
        if (this.scene.time.now - this.lastDecision < CombatMotor.ACTION_MS)
            return;
        this.lastDecision = this.scene.time.now;
        const world = this.world();
        for (const tank of tanks)
            this.motor.set(
                tank,
                this.policy.action(observeCombat(world, tank.getColor())),
            );
    }

    clear() {
        this.motor.clear();
        this.lastDecision = -Infinity;
    }
    destroy() {
        this.destroyed = true;
        this.clear();
        this.failureNotice?.destroy();
    }
}
