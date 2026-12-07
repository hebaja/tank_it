import { Scene, Scenes } from 'phaser';
import { Tank } from '../objects/Tank';
import { Oil } from '../objects/Oil';

export class SpeedSystem {
    private scene: Scene;
    private oilGroup: Phaser.Physics.Arcade.Group;
    private updateCallback: () => void;

    static preload(scene: Scene) {
        Oil.preload(scene);
    }

    constructor(scene: Scene, tankGroup: Phaser.Physics.Arcade.Group) {
        this.scene = scene;
        this.oilGroup = scene.physics.add.group();

        this.updateCallback = () => {
            tankGroup.getChildren().forEach((t) => {
                if (t instanceof Tank) {
                    let onOil = false;
                    this.oilGroup.getChildren().forEach((oil) => {
                        this.scene.physics.world.overlap(
                            t,
                            oil,
                            () => (onOil = true),
                        );
                    });
                    t.setSlow(onOil);
                }
            });
        };
        scene.events.on(Scenes.Events.UPDATE, this.updateCallback);
        scene.physics.add.overlap(tankGroup, this.oilGroup, (t) => {
            (t as Tank).setSlow(true);
        });
    }

    addOil(x: number, y: number) {
        const oil = new Oil(this.scene, x, y);
        this.oilGroup.add(oil);
    }

    getOilPositions(): { x: number; y: number }[] {
        return this.oilGroup
            .getChildren()
            .map((o) => o as Phaser.GameObjects.Sprite)
            .map((o) => ({ x: o.x, y: o.y }));
    }

    clearOilGroup() {
        this.oilGroup.clear(true, true);
    }

    destroy(): void {
        this.scene.events.off(Scenes.Events.UPDATE, this.updateCallback);
        this.oilGroup.destroy(true);
    }
}
