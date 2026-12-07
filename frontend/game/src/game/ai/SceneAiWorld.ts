import type { Scene, Tilemaps } from 'phaser';
import type { Tank } from '../objects/Tank';
import type { Projectile } from '../objects/Projectile';
import type { Barrel } from '../objects/Barrel';
import { DeathWallManager } from '../managers/DeathWallManager';
import type { SpeedSystem } from '../systems/SpeedSystem';
import type { AiBody, AiWorld, Threat } from './AiController';
import { NavGrid, TileKind } from './NavGrid';

type Layer = Tilemaps.TilemapLayer | Tilemaps.TilemapGPULayer;

export interface SceneAiSources {
    scene: Scene;
    map: Tilemaps.Tilemap;
    blocksLayer: Layer;
    blocksHardLayer: Layer;
    tankGroup: Phaser.Physics.Arcade.Group;
    projectileGroup: Phaser.Physics.Arcade.Group;
    barrelGroup: Phaser.Physics.Arcade.Group;
    speedSystem: SpeedSystem;
    deathWall: () => DeathWallManager | undefined;
}

/** Exposes the Game scene to bots as an {@link AiWorld}. */
export class SceneAiWorld implements AiWorld {
    constructor(private readonly src: SceneAiSources) {}

    now(): number {
        return this.src.scene.time.now;
    }

    grid(): NavGrid {
        const { map, blocksLayer, blocksHardLayer } = this.src;
        const grid = new NavGrid(
            map.width,
            map.height,
            map.tileWidth,
            this.src.deathWall()?.getStep() ?? -1,
            DeathWallManager.rings - 1,
        );

        for (let row = 0; row < map.height; row++)
            for (let col = 0; col < map.width; col++) {
                if (blocksHardLayer.getTileAt(col, row))
                    grid.setKind(col, row, TileKind.Hard);
                else if (blocksLayer.getTileAt(col, row))
                    grid.setKind(col, row, TileKind.Soft);
            }

        for (const b of this.src.barrelGroup.getChildren()) {
            const barrel = b as Barrel;
            if (!barrel.active) continue;
            const t = grid.toTile(barrel);
            grid.setKind(t.col, t.row, TileKind.Barrel);
        }

        for (const oil of this.src.speedSystem.getOilPositions()) {
            const t = grid.toTile(oil);
            grid.setOil(t.col, t.row);
        }

        return grid;
    }

    enemiesOf(self: AiBody): AiBody[] {
        return (this.src.tankGroup.getChildren() as Tank[]).filter(
            (t) => t.active && t.getColor() !== self.getColor(),
        );
    }

    threatsTo(self: AiBody): Threat[] {
        const threats: Threat[] = [];
        for (const p of this.src.projectileGroup.getChildren()) {
            const proj = p as Projectile;
            if (!proj.active || !proj.body) continue;
            if (proj.getOwner()?.getColor() === self.getColor()) continue;
            threats.push({
                x: proj.x,
                y: proj.y,
                vx: proj.body.velocity.x,
                vy: proj.body.velocity.y,
            });
        }
        return threats;
    }
}
