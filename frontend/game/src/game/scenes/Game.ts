import { Scene, Scenes, Tilemaps } from 'phaser';
import { Tank } from '../objects/Tank';
import { Projectile } from '../objects/Projectile';
import { ExplosionManager } from '../managers/ExplosionManager';
import { Barrel } from '../objects/Barrel';
import { AmmoGauge } from '../objects/AmmoGauge';
import { DeathWallManager } from '../managers/DeathWallManager';
import { MatchManager } from '../managers/MatchManager';
import { SpeedSystem } from '../systems/SpeedSystem';
import { GAME_CONFIG } from '../config/game';
import { GameEvent } from '../config/events';
import { Color } from '../config/color';
import { NetworkManager } from '../managers/NetworkManager';
import { sessionConfig } from '../../net/sessionConfig';
import type {
    Position,
    BlockDestroyPayload,
    PlayerInfo,
    PlayerJoinedPayload,
    PlayerDisconnectedPayload,
    RoomJoinedPayload,
    TankMovedPayload,
    DeathWallStepPayload,
    BarrelDestroyPayload,
    TankDestroyPayload,
    ProjectilePayload,
    ProjectilesCollidePayload,
    MatchEndedPayload,
    MatchStartedPayload,
    ChampionshipFinishedPayload,
    BotRosterPayload,
} from '../../net/contracts';
import { MusicTrack, SoundManager } from '../managers/SoundManager';
import { redirectToLobby } from '../../net/lobbyRedirect';
import { SoundPanel } from '../objects/SoundPanel';
import type { CombatWorld } from '../ai/combat';
import { NeuralCombatManager } from '../ai/NeuralCombatManager';
import { AiController } from '../ai/AiController';
import { SceneAiWorld } from '../ai/SceneAiWorld';

export class Game extends Scene {
    barrelGroup: Phaser.Physics.Arcade.Group;
    tankGroup: Phaser.Physics.Arcade.Group;
    projectileGroup: Phaser.Physics.Arcade.Group;
    matchManager: MatchManager;
    speedSystem: SpeedSystem;
    protected explosionManager: ExplosionManager;
    protected deathWallManager: DeathWallManager;
    private networkManager: NetworkManager;
    private soundManager: SoundManager;
    protected tankRoster: Map<string, Tank>;
    protected spawnPoints: Map<Color, { x: number; y: number; angle: number }> =
        new Map();
    protected barrelPos: Position[] = [];
    protected map: Tilemaps.Tilemap;
    protected blocksLayer: Tilemaps.TilemapLayer | Tilemaps.TilemapGPULayer;
    protected blocksHardLayer: Tilemaps.TilemapLayer | Tilemaps.TilemapGPULayer;
    private isShuttingDown: boolean = false;
    protected blocksInitialState: number[][];
    private musicTrack: MusicTrack;
    private championshipId: string;
    private activeColors: Set<Color> | null = null;
    private neuralManager?: NeuralCombatManager;
    private aiColors = new Set<string>();
    /** Rule-based CPU brains for the solo `cpu-` room. */
    private aiWorld: SceneAiWorld;
    private orphanColors = new Set<string>();
    private clientConnectionId?: string;
    private networkLost = false;

    protected networkEnabled = true;
    protected presentationEnabled = true;
    protected arenaGeneration = 0;
    protected combatStartedAt = 0;

    constructor(key = 'Game') {
        super(key);
    }

    init() {
        this.isShuttingDown = false;
        this.networkLost = false;
        this.musicTrack = SoundManager.pickMusicTrack();
    }

    preload() {
        this.load.setPath('assets');
        this.load.tilemapTiledJSON('level', 'map/tanks_map.json');
        this.load.image('main_tileset', 'map/main_tileset.png');
        this.load.font(
            'press-start-2p-regular',
            'fonts/PressStart2P-Regular.ttf',
        );

        Tank.preload(this);
        Projectile.preload(this);
        ExplosionManager.preload(this);
        Barrel.preload(this);
        SpeedSystem.preload(this);
        AmmoGauge.preload(this);
        if (this.presentationEnabled) {
            SoundManager.preload(this);
            SoundPanel.preload(this);
        }
    }

    create() {
        const { map, tanksSpawnLayer } = this.createMap();
        this.map = map;
        this.createGroups();
        this.collectSpawnPoints(tanksSpawnLayer);
        this.createManagers();
        this.aiWorld = new SceneAiWorld({
            scene: this,
            map: this.map,
            blocksLayer: this.blocksLayer,
            blocksHardLayer: this.blocksHardLayer,
            tankGroup: this.tankGroup,
            projectileGroup: this.projectileGroup,
            barrelGroup: this.barrelGroup,
            speedSystem: this.speedSystem,
            deathWall: () => this.deathWallManager,
        });
        this.createCollisions();
        this.registerSceneEvents();

        this.events.on(GameEvent.TankMoved, this.handleTankMoved, this);
        this.events.on(GameEvent.RoomJoined, this.handleRoomJoined, this);
        this.events.on(GameEvent.NetworkLost, this.handleNetworkLost, this);
        this.events.on(
            GameEvent.BotRosterChanged,
            this.handleBotRosterChanged,
            this,
        );
        this.events.on(GameEvent.MatchStarted, this.handleMatchStarted, this);
        this.events.on(GameEvent.DeathWallStep, this.handleDeathWallStep, this);
        this.events.on(
            GameEvent.BlockDestroyed,
            this.handleBlockDestroyed,
            this,
        );
        this.events.on(
            GameEvent.BarrelDestroyed,
            this.handleBarrelDestroyed,
            this,
        );
        this.events.on(GameEvent.TankDestroyed, this.handleTankDestroyed, this);
        this.events.on(
            GameEvent.ProjectileFired,
            this.handleProjectileFired,
            this,
        );
        this.events.on(
            GameEvent.ProjectileDestroyed,
            this.handleProjectileDestroyed,
            this,
        );
        this.events.on(
            GameEvent.ProjectilesCollided,
            this.handleProjectilesCollided,
            this,
        );
        this.events.on(GameEvent.PlayerJoined, this.handlePlayerJoined, this);
        this.events.on(
            GameEvent.PlayerDisconnected,
            this.handlePlayerDisconnected,
            this,
        );
        this.events.on(
            GameEvent.PlayerReconnected,
            this.handlePlayerReconnected,
            this,
        );
        this.events.on(GameEvent.MatchEnded, this.handleMatchEnded, this);
        this.events.on(
            GameEvent.ChampionshipFinished,
            this.handleChampionshipFinished,
            this,
        );
        this.events.on(
            GameEvent.ProjectileFireFailed,
            this.handleProjectileFireFailed,
            this,
        );
        if (this.networkEnabled) this.networkManager = new NetworkManager(this);
        if (this.presentationEnabled) new SoundPanel(this);
    }

    protected createMap() {
        const map = this.make.tilemap({ key: 'level' });

        if (!map) throw new Error('Map could not be initialized');

        const HORIZONTAL_MARGIN = (this.scale.width - map.widthInPixels) / 2;

        this.cameras.main.setScroll(-HORIZONTAL_MARGIN, 0);
        this.physics.world.setBounds(
            0,
            0,
            map.widthInPixels,
            map.heightInPixels,
        );

        const terrainTileset = map.addTilesetImage(
            'main_tileset',
            'main_tileset',
        );
        const blocksTileset = map.addTilesetImage(
            'main_tileset',
            'main_tileset',
        );
        const blocksHardTileset = map.addTilesetImage(
            'main_tileset',
            'main_tileset',
        );

        if (!terrainTileset || !blocksTileset || !blocksHardTileset)
            throw new Error('Tileset not found');

        const backgroundLayer = map.createLayer('background', [terrainTileset]);
        this.blocksLayer = map.createLayer('blocks', [blocksTileset]);
        this.blocksHardLayer = map.createLayer('blocks_hard', [
            blocksHardTileset,
        ]);
        const tanksSpawnLayer = map.getObjectLayer('tanks_spawn');

        backgroundLayer.depth = GAME_CONFIG.depth.background;
        this.blocksLayer.depth = GAME_CONFIG.depth.blocks;
        this.blocksHardLayer.depth = GAME_CONFIG.depth.blocks;

        this.blocksLayer.setCollisionByExclusion([-1]);
        this.blocksHardLayer.setCollisionByExclusion([-1]);

        const w = this.blocksLayer.width;
        const h = this.blocksLayer.height;
        this.blocksInitialState = [];
        for (let row = 0; row < h; row++) {
            this.blocksInitialState[row] = [];
            for (let col = 0; col < w; col++) {
                this.blocksInitialState[row][col] =
                    this.blocksLayer.getTileAt(col, row)?.index ?? -1;
            }
        }
        return { map, tanksSpawnLayer };
    }

    protected createManagers() {
        this.matchManager = new MatchManager(this);
        this.matchManager.reset();
        this.explosionManager = new ExplosionManager(this);
        this.speedSystem = new SpeedSystem(this, this.tankGroup);
        if (this.networkEnabled)
            this.neuralManager = new NeuralCombatManager(
                this,
                () =>
                    [...this.tankRoster.values()].filter((t) =>
                        this.aiColors.has(t.getColor()),
                    ),
                () => this.readCombatWorld(),
            );
        if (this.presentationEnabled)
            this.soundManager = new SoundManager(this, this.musicTrack);
    }

    protected createBarrels(map: Tilemaps.Tilemap) {
        this.barrelGroup.clear(true, true);

        const barrels = Barrel.generateRandomBarrels(this, this.barrelPos, map);
        for (let i = 0; i < barrels.length; i++)
            this.barrelGroup.add(barrels[i]);

        this.barrelGroup.children.forEach((child) =>
            (child as Barrel).setImmovable(true),
        );
    }

    protected createGroups() {
        this.projectileGroup = this.physics.add.group();
        this.barrelGroup = this.physics.add.group();
        this.tankGroup = this.physics.add.group();
    }

    protected createCollisions() {
        this.registerPassiveColliders();
        this.registerActiveColliders();
    }

    private registerPassiveColliders() {
        this.physics.add.collider(this.tankGroup, this.blocksLayer);
        this.physics.add.collider(this.tankGroup, this.blocksHardLayer);
        this.physics.add.collider(this.tankGroup, this.tankGroup);
        this.physics.add.collider(this.tankGroup, this.barrelGroup);
    }

    private registerActiveColliders() {
        this.physics.add.collider(
            this.projectileGroup,
            this.blocksLayer,
            (p, b) => {
                const proj = p as Projectile;
                const tile = b as Phaser.Tilemaps.Tile;

                if (proj.getOwner()?.getIsLocal()) {
                    this.destroyBlock(
                        tile.getCenterX(),
                        tile.getCenterY(),
                        tile.x,
                        tile.y,
                    );
                    this.events.emit(GameEvent.BlockDestroy, {
                        roomId: sessionConfig.roomId,
                        tileX: tile.x,
                        tileY: tile.y,
                        position: {
                            x: tile.getCenterX(),
                            y: tile.getCenterY(),
                        },
                    });
                }
                this.events.emit(GameEvent.BlockDestroySfx);
                this.destroyProjectile(proj);
            },
        );

        this.physics.add.collider(
            this.projectileGroup,
            this.blocksHardLayer,
            (p) => {
                const proj = p as Projectile;
                this.events.emit(GameEvent.ExplosionSmoke, {
                    x: proj.x,
                    y: proj.y,
                    type: 'explosion_smoke',
                });
                proj.destroy();
            },
        );

        this.physics.add.collider(
            this.projectileGroup,
            this.barrelGroup,
            (p, b) => {
                const proj = p as Projectile;
                const barrel = b as Barrel;
                if (!proj.active || !barrel.active) return;

                if (proj.getOwner()?.getIsLocal()) {
                    this.onCombatEvent('barrel', proj.getOwner(), barrel);
                    this.destroyBarrel(barrel);
                    this.events.emit(GameEvent.BarrelDestroy, {
                        roomId: sessionConfig.roomId,
                        index: barrel.getIndex(),
                    });
                }
                this.events.emit(GameEvent.BarrelDestroySfx);
                this.destroyProjectile(proj);
            },
        );

        this.physics.add.collider(
            this.projectileGroup,
            this.tankGroup,
            (p, t) => {
                const proj = p as Projectile;
                const tank = t as Tank;
                const owner = proj.getOwner();
                if (owner === tank) return;

                const isVictim = tank.getIsLocal();
                const isKiller = owner?.getIsLocal() ?? false;

                if (tank.active && (isVictim || isKiller)) {
                    this.onCombatEvent('hit', owner, tank);
                    if (isKiller) owner?.addReward(50);
                    tank.addReward(-50);
                    this.events.emit(GameEvent.TankDestroy, {
                        roomId: sessionConfig.roomId,
                        championshipId: this.championshipId,
                        color: tank.getColor(),
                        x: tank.x,
                        y: tank.y,
                        wallStep: null,
                    });
                }
                this.events.emit(GameEvent.TankDestroySfx);
                if (isVictim || isKiller) this.destroyTank(tank);
                this.destroyProjectile(proj);
            },
        );

        this.physics.add.collider(
            this.projectileGroup,
            this.projectileGroup,
            (p1, p2) => {
                const projA = p1 as Projectile;
                const projB = p2 as Projectile;
                if (!projA.active || !projB.active) return;
                this.onCombatEvent('intercept', projA.getOwner(), projB);
                this.onCombatEvent('intercept', projB.getOwner(), projA);
                this.events.emit(GameEvent.Explosion, {
                    x: (projA.x + projB.x) / 2,
                    y: (projA.y + projB.y) / 2,
                    type: 'explosion',
                });
                this.events.emit(GameEvent.ProjectileHitProjectile);
                if (
                    projA.getOwner()?.getIsLocal() ||
                    projB.getOwner()?.getIsLocal()
                )
                    this.events.emit(GameEvent.ProjectilesCollide, {
                        projectileA: this.fillProjectilePayload(projA),
                        projectileB: this.fillProjectilePayload(projB),
                        position: {
                            x: (projA.x + projB.x) / 2,
                            y: (projA.y + projB.y) / 2,
                        },
                        timestamp: Date.now(),
                    });
                projA.destroy();
                projB.destroy();
            },
        );
    }

    fillProjectilePayload(proj: Projectile): ProjectilePayload {
        return {
            roomId: sessionConfig.roomId,
            ownerId: proj.getOwner()?.getColor() ?? '',
            projectileId: proj.getId(),
            origin: {
                x: proj.x,
                y: proj.y,
            },
            angle: proj.angle,
            color: proj.getColor(),
            timestamp: proj.getTimestamp(),
            sequence: 0,
        };
    }

    private destroyBlock(x: number, y: number, tileX: number, tileY: number) {
        this.events.emit(GameEvent.Explosion, {
            x: x,
            y: y,
            type: 'explosion',
        });
        this.blocksLayer.removeTileAt(tileX, tileY);
    }

    private destroyBarrel(barrel: Barrel) {
        const generation = this.arenaGeneration;
        const { x, y } = barrel;
        this.events.emit(GameEvent.Explosion, {
            x: barrel.x,
            y: barrel.y,
            type: 'explosion',
        });
        barrel.destroy();
        this.time.delayedCall(GAME_CONFIG.timing.oilSpawnDelay, () => {
            if (generation === this.arenaGeneration)
                this.speedSystem.addOil(x, y);
        });
    }

    protected destroyTank(tank: Tank) {
        if (!tank.active) return;
        this.onTankEliminated(tank);
        tank.destroy();
        this.events.emit(GameEvent.Explosion, {
            x: tank.x,
            y: tank.y,
            type: 'explosion',
        });
        this.matchManager.checkEnd(this.tankGroup);
    }

    protected onTankEliminated(_tank: Tank): void {
        void _tank;
    }

    protected onCombatEvent(
        _kind: 'hit' | 'barrel' | 'intercept',
        _owner: Tank | null,
        _target: Tank | Barrel | Projectile,
    ): void {
        void _kind;
        void _owner;
        void _target;
    }

    readCombatWorld(): CombatWorld {
        const columns = this.map.width,
            rows = this.map.height;
        const deathStep = this.deathWallManager?.getStep() ?? -1;
        const cells: number[] = Array.from(
            { length: columns * rows },
            (_, i) => {
                const x = i % columns,
                    y = Math.floor(i / columns);
                if (
                    Math.min(x, y, columns - 1 - x, rows - 1 - y) <
                    Math.min(6, deathStep)
                )
                    return 3;
                if ((this.blocksHardLayer.getTileAt(x, y)?.index ?? -1) !== -1)
                    return 2;
                return (this.blocksLayer.getTileAt(x, y)?.index ?? -1) !== -1
                    ? 1
                    : 0;
            },
        );
        for (const item of this.barrelGroup.getChildren()) {
            const barrel = item as Barrel;
            if (!barrel.active) continue;
            const index =
                Math.floor(barrel.y / this.map.tileHeight) * columns +
                Math.floor(barrel.x / this.map.tileWidth);
            if (cells[index] === 0) cells[index] = 4;
        }
        return {
            width: this.map.widthInPixels,
            height: this.map.heightInPixels,
            tileSize: this.map.tileWidth,
            columns,
            rows,
            cells,
            deathStep,
            time: this.time.now - this.combatStartedAt,
            oils: this.speedSystem.getOilPositions(),
            tanks: this.tankGroup
                .getChildren()
                .filter((t) => t.active)
                .map((t) => {
                    const tank = t as Tank;
                    const body = tank.body as Phaser.Physics.Arcade.Body;
                    const velocity = tank.getCombatVelocity();
                    return {
                        id: tank.getColor(),
                        x: tank.x,
                        y: tank.y,
                        angle: tank.angle,
                        vx: velocity.x,
                        vy: velocity.y,
                        canFire: tank.canShoot(),
                        ammo: tank.getAmmoFraction(),
                        slow: tank.getIsSlow(),
                        blocked:
                            body.blocked.left ||
                            body.blocked.right ||
                            body.blocked.up ||
                            body.blocked.down ||
                            body.touching.left ||
                            body.touching.right ||
                            body.touching.up ||
                            body.touching.down,
                    };
                }),
            bullets: this.projectileGroup
                .getChildren()
                .filter((p) => p.active)
                .map((p) => {
                    const projectile = p as Projectile;
                    const body = projectile.body as Phaser.Physics.Arcade.Body;
                    return {
                        x: projectile.x,
                        y: projectile.y,
                        ownerId: projectile.getOwner()?.getColor() ?? '',
                        vx: body.velocity.x,
                        vy: body.velocity.y,
                    };
                }),
        };
    }

    private destroyProjectile(proj: Projectile) {
        const owner = proj.getOwner();
        const projectileId = proj.getId();
        const color = proj.getColor();
        const x = proj.x;
        const y = proj.y;
        const angle = proj.angle;
        proj.destroy();
        if (!owner?.getIsLocal()) return;

        this.events.emit(GameEvent.ProjectileDestroy, {
            roomId: sessionConfig.roomId,
            ownerId: owner.getColor(),
            projectileId: projectileId,
            origin: { x, y },
            angle: angle,
            color: color,
            timestamp: Date.now(),
            sequence: 0,
        } satisfies ProjectilePayload);
    }

    private registerSceneEvents() {
        this.events.once(Scenes.Events.SHUTDOWN, this.shutdown, this);
        this.events.on(
            GameEvent.TileDestroy,
            ({ tile, step }: { tile: Tilemaps.Tile; step: number }) => {
                this.tankGroup.getChildren().forEach((t) => {
                    const tank: Tank = t as Tank;
                    const body = tank.body;
                    if (!body) return;
                    if (
                        tile.intersects(
                            body.left,
                            body.top,
                            body.right,
                            body.bottom,
                        )
                    ) {
                        this.events.emit(GameEvent.Explosion, {
                            x: tank.x,
                            y: tank.y,
                            type: GameEvent.Explosion,
                        });
                        if (
                            tank.active &&
                            (tank.getIsLocal() ||
                                this.orphanColors.has(tank.getColor()))
                        ) {
                            this.events.emit(GameEvent.TankDestroy, {
                                roomId: sessionConfig.roomId,
                                championshipId: this.championshipId,
                                color: tank.getColor(),
                                x: tank.x,
                                y: tank.y,
                                wallStep: step,
                            });
                        }
                        this.destroyTank(tank);
                    }
                });
            },
        );
    }

    shutdown() {
        this.isShuttingDown = true;
        this.neuralManager?.destroy();
        this.explosionManager.destroy();
        this.deathWallManager?.destroy();
        this.speedSystem.destroy();
        this.events.off(GameEvent.TileDestroy);
        this.networkManager?.destroy();
        this.soundManager?.destroy();
        this.events.off(GameEvent.TankMoved, this.handleTankMoved, this);
        this.events.off(GameEvent.RoomJoined, this.handleRoomJoined, this);
        this.events.off(GameEvent.NetworkLost, this.handleNetworkLost, this);
        this.events.off(
            GameEvent.BotRosterChanged,
            this.handleBotRosterChanged,
            this,
        );
        this.events.off(GameEvent.MatchStarted, this.handleMatchStarted, this);
        this.events.off(
            GameEvent.DeathWallStep,
            this.handleDeathWallStep,
            this,
        );
        this.events.off(
            GameEvent.BlockDestroyed,
            this.handleBlockDestroyed,
            this,
        );
        this.events.off(
            GameEvent.BarrelDestroyed,
            this.handleBarrelDestroyed,
            this,
        );
        this.events.off(
            GameEvent.TankDestroyed,
            this.handleTankDestroyed,
            this,
        );
        this.events.off(
            GameEvent.ProjectileFired,
            this.handleProjectileFired,
            this,
        );
        this.events.off(
            GameEvent.ProjectileDestroyed,
            this.handleProjectileDestroyed,
            this,
        );
        this.events.off(
            GameEvent.ProjectilesCollided,
            this.handleProjectilesCollided,
            this,
        );
        this.events.off(GameEvent.PlayerJoined, this.handlePlayerJoined, this);
        this.events.off(
            GameEvent.PlayerDisconnected,
            this.handlePlayerDisconnected,
            this,
        );
        this.events.off(
            GameEvent.PlayerReconnected,
            this.handlePlayerReconnected,
            this,
        );
        this.events.off(
            GameEvent.ChampionshipFinished,
            this.handleChampionshipFinished,
            this,
        );
    }

    protected collectSpawnPoints(tanksSpawnLayer: Tilemaps.ObjectLayer | null) {
        this.tankRoster = new Map();
        this.spawnPoints.clear();

        tanksSpawnLayer?.objects.forEach((obj) => {
            const properties = obj.properties as
                { name: string; value: unknown }[] | undefined;
            const colorValue = properties?.find(
                (property) => property.name === 'type_color',
            )?.value;
            const angle = properties?.find(
                (property) => property.name === 'angle',
            )?.value;

            if (
                typeof colorValue !== 'string' ||
                !Object.values(Color).includes(colorValue as Color) ||
                typeof angle !== 'number'
            ) {
                return;
            }

            this.spawnPoints.set(colorValue as Color, {
                x: obj.x ?? 0,
                y: obj.y ?? 0,
                angle,
            });
        });
        this.linkEnemyTanks();
    }

    /** AI aims at the other side; link blue and red once both tanks exist. */
    private linkEnemyTanks() {
        if (this.tankRoster.get(Color.blue) && this.tankRoster.get(Color.red)) {
            const blueTank = this.tankRoster.get(Color.blue)!;
            const redTank = this.tankRoster.get(Color.red)!;
            blueTank.setEnemyTank(redTank);
            redTank.setEnemyTank(blueTank);
        }
    }

    private handleTankMoved = (payload: TankMovedPayload) =>
        this.tankRoster.get(payload.playerId)?.receiveRemoteState(payload);

    private handleRoomJoined = (payload: RoomJoinedPayload) => {
        this.combatStartedAt = this.time.now;
        this.clientConnectionId = payload.connectionId;
        this.barrelPos = payload.randomBarrelPositions;
        this.championshipId = payload.championshipId;

        if (payload.matchEnded) {
            this.events.emit(GameEvent.MatchEnded, payload.matchEnded);
            return;
        }

        const playersByColor = new Map<string, PlayerInfo>();
        for (const player of payload.players)
            if (!playersByColor.has(player.color))
                playersByColor.set(player.color, player);

        if (payload.matchState) {
            this.activeColors = new Set(
                payload.matchState.tanks
                    .filter((tank) => tank.isAlive)
                    .map((tank) => tank.color as Color),
            );

            for (const tankState of payload.matchState.tanks) {
                if (!tankState.isAlive) {
                    // A transport reconnect keeps the scene, so drop tanks
                    // that died while this client was offline.
                    const color = tankState.color as Color;
                    this.tankRoster.get(color)?.destroy();
                    this.tankRoster.delete(color);
                    continue;
                }

                const color = tankState.color as Color;
                const tank = this.ensureTank(
                    color,
                    color === sessionConfig.localColor,
                );
                if (tank) {
                    if (tankState.position && tankState.rotation != null)
                        tank.restoreState(
                            tankState.position.x,
                            tankState.position.y,
                            tankState.rotation,
                        );
                    tank.restoreAmmoState(tankState);
                }
            }
        } else if (playersByColor.size !== payload.players.length) {
            console.warn(
                `[RoomJoined] Duplicate player colors in room ${payload.roomId}; spawning one tank per color`,
            );
        }

        for (const player of playersByColor.values()) {
            if (!this.isActive(player.color as Color)) continue;
            this.configurePlayer(player);
            if (!payload.matchState)
                this.tankRoster
                    .get(player.color as Color)
                    ?.setAlpha(player.isConnected === false ? 0.45 : 1);
        }

        this.updateControllerPresence(payload.players);

        if (payload.mode === 'championship')
            this.events.emit(
                GameEvent.UpdateChampionshipSceneScore,
                payload.tankScore ?? [],
            );

        if (this.map) {
            this.createBarrels(this.map);
            this.speedSystem.clearOilGroup();
            const destroyedBarrels = new Set(
                payload.destroyedBarrelIndices ?? [],
            );
            this.barrelGroup.getChildren().forEach((child) => {
                const barrel = child as Barrel;
                const index = barrel.getIndex();
                if (!destroyedBarrels.has(index)) return;
                barrel.destroy();
                const position = this.barrelPos[index];
                if (!position) return;
                this.speedSystem.addOil(
                    this.map.tileToWorldX(position.x)! + this.map.tileWidth / 2,
                    this.map.tileToWorldY(position.y)! +
                        this.map.tileHeight / 2,
                );
            });
            for (const tile of payload.destroyedBlockTiles ?? [])
                this.blocksLayer.removeTileAt(tile.tileX, tile.tileY);

            if (!this.deathWallManager) {
                this.deathWallManager = new DeathWallManager(
                    this,
                    this.map,
                    this.tankGroup,
                    this.projectileGroup,
                    payload.deathWallStep,
                    (proj) => this.destroyProjectile(proj),
                );
            } else {
                this.deathWallManager.reset(payload.deathWallStep);
            }
        }
    };

    private handlePlayerJoined = (payload: PlayerJoinedPayload) => {
        const color = payload.color as Color;
        if (!this.isActive(color) || payload.isAlive === false) return;
        const tank = this.ensureTank(color, false);
        if (tank) {
            if (payload.position && payload.rotation != null)
                tank.restoreState(
                    payload.position.x,
                    payload.position.y,
                    payload.rotation,
                );
            if (
                payload.ammoCount != null &&
                payload.ammoGaugeWidth != null &&
                payload.canFire != null &&
                payload.rechargeRemainingMs != null
            )
                tank.restoreAmmoState({
                    ammoCount: payload.ammoCount,
                    ammoGaugeWidth: payload.ammoGaugeWidth,
                    canFire: payload.canFire,
                    rechargeRemainingMs: payload.rechargeRemainingMs,
                });
        }
    };

    private handlePlayerDisconnected = (payload: PlayerDisconnectedPayload) =>
        this.tankRoster.get(payload.color)?.setAlpha(0.45);

    private handlePlayerReconnected = (payload: PlayerDisconnectedPayload) =>
        this.tankRoster.get(payload.color)?.setAlpha(1);

    /** Solo rooms created by Local Play (see `LobbyScreen`) are CPU-only. */
    private isCpuRoom(): boolean {
        return sessionConfig.roomId.startsWith('cpu-');
    }

    private configurePlayer(player: PlayerInfo) {
        const local = player.isAi
            ? player.controllerConnectionId === this.clientConnectionId
            : player.color === sessionConfig.localColor;
        const tank = this.ensureTank(player.color as Color, local);
        if (!tank?.active) return;
        tank.setLocallyControlled(local);
        if (player.isAi && this.isCpuRoom()) {
            // Local Play CPU: the rule-based brain drives it on this client.
            tank.setControlMode('ai');
            tank.setBrain(local ? new AiController(this.aiWorld) : undefined);
            return;
        }
        if (player.isAi) this.aiColors.add(player.color);
        tank.setControlMode(player.isAi ? 'external' : 'human');
    }

    private updateControllerPresence(players: PlayerInfo[]) {
        const controlled = new Set(
            players.filter((p) => p.controllerConnectionId).map((p) => p.color),
        );
        this.orphanColors = new Set(
            [...this.tankRoster.keys()].filter(
                (color) => !controlled.has(color),
            ),
        );
    }

    private handleNetworkLost = () => {
        if (this.isShuttingDown || this.networkLost) return;
        this.networkLost = true;
        this.clientConnectionId = undefined;
        this.neuralManager?.clear();
        for (const color of this.aiColors) {
            const tank = this.tankRoster.get(color);
            if (tank?.active) tank.setLocallyControlled(false);
        }
        this.add
            .text(
                160,
                420,
                'Connection lost.\nReturn to the lobby to rejoin.',
                {
                    fontSize: '24px',
                    color: '#ffffff',
                    backgroundColor: '#8b0000',
                },
            )
            .setScrollFactor(0)
            .setDepth(10000);
        this.scene.pause();
    };

    private handleBotRosterChanged = (payload: BotRosterPayload) => {
        if (payload.roomId !== sessionConfig.roomId || !this.clientConnectionId)
            return;
        this.neuralManager?.clear();
        for (const player of payload.players) {
            if (this.isActive(player.color as Color))
                this.configurePlayer(player);
        }
        this.updateControllerPresence(payload.players);
    };

    update() {
        this.neuralManager?.update();
    }

    private isActive(color: Color): boolean {
        return this.activeColors === null || this.activeColors.has(color);
    }

    protected ensureTank(color: Color, isLocal: boolean): Tank | undefined {
        const existing = this.tankRoster.get(color);

        if (existing) return existing;

        const spawn = this.spawnPoints.get(color);
        if (!spawn) {
            console.warn(`[TankSpawn] No spawn point for color ${color}`);
            return undefined;
        }
        const tank = new Tank(
            this,
            spawn.x,
            spawn.y,
            spawn.angle,
            color,
            this.tankGroup,
            this.projectileGroup,
            isLocal,
        );
        this.tankRoster.set(color, tank);
        this.linkEnemyTanks();

        return tank;
    }

    private handleMatchStarted = (payload: MatchStartedPayload) => {
        if (this.isShuttingDown) return;
        this.arenaGeneration++;
        this.neuralManager?.clear();
        this.aiColors.clear();
        this.combatStartedAt = this.time.now;
        this.matchManager.reset();

        this.scene.resume();
        this.scene.stop('Overlay');
        this.tankGroup.clear(true, true);
        this.tankRoster.clear();
        this.projectileGroup.clear(true, true);
        this.speedSystem.clearOilGroup();
        this.deathWallManager?.reset();

        const nextTrack = SoundManager.pickMusicTrack(this.musicTrack);
        this.musicTrack = nextTrack;
        this.soundManager.changeMusic(nextTrack);

        this.barrelPos = payload.randomBarrelPositions;
        this.createBarrels(this.map);

        this.activeColors =
            payload.activeColors && payload.activeColors.length > 0
                ? new Set(payload.activeColors)
                : null;

        for (let row = 0; row < this.blocksInitialState.length; row++) {
            for (
                let col = 0;
                col < this.blocksInitialState[row].length;
                col++
            ) {
                const idx = this.blocksInitialState[row][col];
                if (idx === -1) {
                    this.blocksLayer.removeTileAt(col, row);
                } else {
                    this.blocksLayer.putTileAt(idx, col, row);
                }
            }
        }

        const playersByColor = new Map<string, PlayerInfo>();

        for (const player of payload.players)
            if (!playersByColor.has(player.color))
                playersByColor.set(player.color, player);

        if (playersByColor.size !== payload.players.length)
            console.warn(
                `[RoomJoined] Duplicate player colors in room ${payload.roomId}; spawning one tank per color`,
            );

        for (const player of playersByColor.values()) {
            const color = player.color as Color;
            if (!this.isActive(color)) continue;
            this.configurePlayer(player);
        }
        this.updateControllerPresence(payload.players);
        if (payload.mode === 'championship')
            this.events.emit(
                GameEvent.UpdateChampionshipSceneScore,
                payload.tankScore,
            );
    };

    private handleDeathWallStep = (p: DeathWallStepPayload) =>
        this.deathWallManager?.applyStep(p.step);

    private handleBlockDestroyed = (payload: BlockDestroyPayload) => {
        this.destroyBlock(
            payload.position.x,
            payload.position.y,
            payload.tileX,
            payload.tileY,
        );
    };

    private handleBarrelDestroyed = (payload: BarrelDestroyPayload) => {
        const barrel = this.barrelGroup
            .getChildren()
            .find((c) => (c as Barrel).getIndex() === payload.index) as
            Barrel | undefined;
        if (!barrel) return;
        this.destroyBarrel(barrel);
    };

    private handleTankDestroyed = (payload: TankDestroyPayload) => {
        const tank = this.tankGroup
            .getChildren()
            .find((c) => (c as Tank).getColor() === payload.color) as
            Tank | undefined;
        if (!tank) return;
        this.destroyTank(tank);
    };

    private handleProjectileFired = (payload: ProjectilePayload) => {
        this.tankRoster.get(payload.color)?.fireRemoteProjectile(payload);
    };

    private handleProjectileDestroyed = (payload: ProjectilePayload) => {
        const proj = this.projectileGroup
            .getChildren()
            .find((c) => (c as Projectile).getId() === payload.projectileId) as
            Projectile | undefined;
        if (!proj) return;
        const { x, y } = payload.origin;
        if (this.deathWallManager?.isWallNear(x, y))
            this.events.emit(GameEvent.Explosion, {
                x,
                y,
                type: GameEvent.Explosion,
            });
        proj.destroy();
    };

    private handleProjectilesCollided = (
        payload: ProjectilesCollidePayload,
    ) => {
        const ids = [
            payload.projectileA.projectileId,
            payload.projectileB.projectileId,
        ];

        const projectiles = this.projectileGroup
            .getChildren()
            .filter((c) =>
                ids.includes((c as Projectile).getId()),
            ) as Projectile[];

        // Already handled locally: the explosion and SFX were emitted by the
        // local collider, so do not replay them for our own broadcast.
        if (projectiles.length === 0) return;

        const position = payload.position ?? {
            x:
                projectiles.reduce((sum, proj) => sum + proj.x, 0) /
                projectiles.length,
            y:
                projectiles.reduce((sum, proj) => sum + proj.y, 0) /
                projectiles.length,
        };

        this.events.emit(GameEvent.Explosion, {
            x: position.x,
            y: position.y,
            type: GameEvent.Explosion,
        });
        this.events.emit(GameEvent.ProjectileHitProjectile);
        projectiles.forEach((proj) => proj.destroy());
    };

    private handleMatchEnded = (payload: MatchEndedPayload) => {
        this.time.delayedCall(GAME_CONFIG.timing.matchEndOverlayDelay, () => {
            this.scene.pause();
            this.scene.launch('Overlay', payload);
        });
    };

    private handleChampionshipFinished = (
        payload: ChampionshipFinishedPayload,
    ) => {
        if (this.isShuttingDown) return;
        if (payload.roomId !== sessionConfig.roomId) return;

        this.isShuttingDown = true;
        redirectToLobby();
    };

    private handleProjectileFireFailed = () => {
        this.events.emit(GameEvent.ProjectileFireFail);
    };
}
