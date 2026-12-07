import { Physics, Scene, Tilemaps } from 'phaser';
import { GAME_CONFIG } from '../config/game';
import { GameEvent } from '../config/events';
import { Projectile } from '../objects/Projectile';

const DEATH_WALL_RINGS = 6; // must match DeathWallTimer.MaxStep on backend

export class DeathWallManager {
    private scene: Scene;
    private ringEnd: number = 0;
    private step: number = -1;
    private destroyedIndex: number;
    private dangerLayer: Tilemaps.TilemapLayer | Tilemaps.TilemapGPULayer;
    private effect: Phaser.Tweens.Tween[] = [];
    private destroyed: Set<Tilemaps.Tile> = new Set();
    private readonly dangerIndex: number;
    private generation: number = 0;

    constructor(
        scene: Scene,
        map: Tilemaps.Tilemap,
        tankGroup: Physics.Arcade.Group,
        projectileGroup: Physics.Arcade.Group,
        initialStep: number = -1,
        private readonly onProjectileDestroyed: (proj: Projectile) => void,
    ) {
        this.scene = scene;
        const dangerTileset = map.addTilesetImage(
            'main_tileset',
            'main_tileset',
        );
        if (!dangerTileset) throw new Error('Tileset not found');
        this.destroyedIndex = dangerTileset.firstgid + 45;
        this.dangerLayer = map
            .createLayer('danger_layer', [dangerTileset])
            .setDepth(GAME_CONFIG.depth.dangerLayer);
        this.ringEnd = this.dangerLayer.width / 64 - 1;
        this.dangerLayer.forEachTile((tile) => tile.setAlpha(0.0));
        this.dangerIndex = this.destroyedIndex - 1;

        scene.physics.add.collider(this.dangerLayer, tankGroup);
        scene.physics.add.collider(this.dangerLayer, projectileGroup, (p) => {
            const proj = p as Projectile;
            scene.events.emit(GameEvent.Explosion, {
                x: proj.x,
                y: proj.y,
                type: GameEvent.Explosion,
            });
            this.onProjectileDestroyed(proj);
        });

        if (initialStep >= 0) this.catchUp(initialStep);
    }

    /** Last applied step; -1 before the first one. */
    getStep(): number {
        return this.step;
    }

    /** Number of rings the wall warns about before its final step. */
    static readonly rings = DEATH_WALL_RINGS;

    applyStep(step: number): void {
        if (step <= this.step) return;

        const isFinalStep = step >= DEATH_WALL_RINGS;

        this.explodeWarned(
            isFinalStep
                ? () => this.scene.events.emit(GameEvent.DangerWarningFinish)
                : undefined,
        );
        this.step = step;
        if (!isFinalStep) {
            this.scene.events.emit(GameEvent.DangerWarning);
            this.forEachRingTile(step, (tile) =>
                this.triggerDangerEffect(tile),
            );
        }
    }

    destroy(): void {
        this.effect.forEach((e) => {
            e.stop();
            e.remove();
        });
        this.effect = [];
    }

    isWallNear(x: number, y: number, pad = 8): boolean {
        return (
            this.dangerLayer.getTilesWithinWorldXY(
                x - pad,
                y - pad,
                pad * 2,
                pad * 2,
                { isColliding: true },
            ).length > 0
        );
    }

    private catchUp(step: number) {
        for (let ring = 0; ring < Math.min(step, DEATH_WALL_RINGS); ring++)
            this.forEachRingTile(ring, (tile) => this.markDestroyed(tile));
        this.step = step;
        if (step < DEATH_WALL_RINGS)
            this.forEachRingTile(step, (tile) =>
                this.triggerDangerEffect(tile),
            );
    }

    private explodeWarned(onDone?: () => void) {
        const tweens = this.effect;
        const generation = this.generation;
        let pending = tweens.length;

        if (tweens.length > 0)
            this.scene.events.emit(GameEvent.DeathWallExplode);
        this.effect = [];
        tweens.forEach((effect) => {
            const tile = effect.targets[0] as Tilemaps.Tile;
            effect.stop();
            effect.remove();
            tile.setAlpha(0.0);

            this.scene.events.emit(GameEvent.TileDestroy, {
                tile,
                step: this.step,
            });
            this.scene.events.emit(GameEvent.Explosion, {
                x: tile.pixelX + tile.width / 2,
                y: tile.pixelY + tile.width / 2,
                type: GameEvent.Explosion,
                onComplete: () => {
                    if (generation !== this.generation) return;
                    this.markDestroyed(tile);
                    if (--pending === 0) onDone?.();
                },
            });
        });
    }

    private markDestroyed(tile: Tilemaps.Tile) {
        tile.index = this.destroyedIndex;
        tile.setCollision(true);
        tile.setAlpha(1.0);
        this.destroyed.add(tile);
    }

    private forEachRingTile(ring: number, fn: (tile: Tilemaps.Tile) => void) {
        const min = ring;
        const max = this.ringEnd - ring;
        this.dangerLayer.forEachTile((tile) => {
            const inside =
                tile.x >= min &&
                tile.x <= max &&
                tile.y >= min &&
                tile.y <= max;
            const onEdge =
                tile.x === min ||
                tile.x === max ||
                tile.y === min ||
                tile.y === max;
            if (inside && onEdge) fn(tile);
        });
    }

    private triggerDangerEffect(tile: Tilemaps.Tile) {
        if (this.destroyed.has(tile)) return;
        tile.setAlpha(0.5);
        this.effect.push(
            this.scene.tweens.add({
                targets: tile,
                alpha: 0.1,
                duration: 500,
                ease: 'Sine.easeInOut',
                yoyo: true,
                repeat: -1,
            }),
        );
    }

    private stopEffects(): void {
        this.effect.forEach((e) => {
            e.stop();
            e.remove();
        });
        this.effect = [];
    }

    reset(initialStep: number = -1) {
        this.generation++;
        this.stopEffects();
        this.destroyed.clear();
        this.step = -1;

        this.scene.events.emit(GameEvent.DangerWarningFinish);
        this.dangerLayer.forEachTile((tile) => {
            tile.index = this.dangerIndex;
            tile.setCollision(false);
            tile.setAlpha(0);
        });
        if (initialStep >= 0) this.catchUp(initialStep);
    }
}
