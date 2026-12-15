import { Scene, Scenes, Tilemaps } from 'phaser';
import { Color } from '../config/color';
import { GAME_CONFIG } from '../config/game';
import { AmmoGauge } from '../objects/AmmoGauge';
import { Projectile } from '../objects/Projectile';
import { Tank } from '../objects/Tank';

interface SpawnPoint {
    x: number;
    y: number;
    angle: number;
}

interface MapProperty {
    name: string;
    value: unknown;
}

export class TrainingScene extends Scene {
    tankGroup: Phaser.Physics.Arcade.Group;
    projectileGroup: Phaser.Physics.Arcade.Group;
    agentTank: Tank;
    enemyTank: Tank;

    constructor() {
        super('TrainingScene');
    }

    preload() {
        this.load.setPath('assets');
        this.load.tilemapTiledJSON('level', 'map/tanks_map.json');
        this.load.image('main_tileset', 'map/main_tileset.png');

        Tank.preload(this);
        Projectile.preload(this);
        AmmoGauge.preload(this);
    }

    create() {
        const tanksSpawnLayer = this.createMap();
        this.createGroups();
        this.createTanks(tanksSpawnLayer);
        this.createCollisions();

        this.connectToPython();
    }

    connectToPython() {
        const connection = new WebSocket('ws://127.0.0.1:8765');

        connection.onopen = () => {
            const observation = this.agentTank.getObservation(this.enemyTank);

            const message = {
                type: 'observation',
                observation: observation,
            };

            connection.send(JSON.stringify(message));
        };
        connection.onmessage = (event) => {
            const data = JSON.parse(event.data);
            this.agentTank.applyAction(data.action);
        };
    }

    private createMap(): Tilemaps.ObjectLayer | null {
        const map = this.make.tilemap({ key: 'level' });
        const tileset = map.addTilesetImage('main_tileset', 'main_tileset');
        if (!tileset) throw new Error('Training tileset not found');

        // O primeiro duelo usa apenas o piso, sem paredes, barris ou óleo.
        const backgroundLayer = map.createLayer('background', [tileset]);
        if (!backgroundLayer) throw new Error('Training background not found');
        backgroundLayer.depth = GAME_CONFIG.depth.background;

        const horizontalMargin = (this.scale.width - map.widthInPixels) / 2;
        this.cameras.main.setScroll(-horizontalMargin, 0);
        this.physics.world.setBounds(
            0,
            0,
            map.widthInPixels,
            map.heightInPixels,
        );

        return map.getObjectLayer('tanks_spawn');
    }

    private createGroups() {
        this.tankGroup = this.physics.add.group();
        this.projectileGroup = this.physics.add.group();
    }

    private createTanks(tanksSpawnLayer: Tilemaps.ObjectLayer | null) {
        const spawns = new Map<Color, SpawnPoint>();

        if (tanksSpawnLayer) {
            for (const spawnObject of tanksSpawnLayer.objects) {
                const properties: MapProperty[] | undefined =
                    spawnObject.properties;
                if (!properties) continue;

                const colorProperty = properties.find(
                    (property) => property.name === 'type_color',
                );
                const angleProperty = properties.find(
                    (property) => property.name === 'angle',
                );
                if (!colorProperty || !angleProperty) continue;

                const color = colorProperty.value;
                const angle = angleProperty.value;

                // O treino usa apeas os pontos azul e vermelho.
                if (color !== Color.blue && color !== Color.red) continue;
                if (typeof angle !== 'number') continue;

                const spawnPoint: SpawnPoint = {
                    x: spawnObject.x ?? 0,
                    y: spawnObject.y ?? 0,
                    angle: angle,
                };

                spawns.set(color, spawnPoint);
            }
        }

        const agentSpawn = spawns.get(Color.blue);
        const enemySpawn = spawns.get(Color.red);
        if (!agentSpawn || !enemySpawn) {
            throw new Error('Training requires blue and red tank spawns');
        }

        this.agentTank = new Tank(
            this,
            agentSpawn.x,
            agentSpawn.y,
            agentSpawn.angle,
            Color.blue,
            this.tankGroup,
            this.projectileGroup,
            true,
        );
        this.enemyTank = new Tank(
            this,
            enemySpawn.x,
            enemySpawn.y,
            enemySpawn.angle,
            Color.red,
            this.tankGroup,
            this.projectileGroup,
            false,
        );
        this.agentTank.setEnemyTank(this.enemyTank);
        this.enemyTank.setEnemyTank(this.agentTank);

        // Tank se inscreve no UPDATE automaticamente. Aqui o controle será
        // implementado pela cena de treino, sem executar o bot de regras.
        this.events.off(
            Scenes.Events.UPDATE,
            this.agentTank.update,
            this.agentTank,
        );
        this.events.off(
            Scenes.Events.UPDATE,
            this.enemyTank.update,
            this.enemyTank,
        );
    }

    private createCollisions() {
        this.physics.add.collider(this.tankGroup, this.tankGroup);
        this.physics.add.collider(
            this.projectileGroup,
            this.tankGroup,
            (p, t) => {
                const projectile = p as Projectile;
                const tank = t as Tank;
                if (
                    !projectile.active ||
                    !tank.active ||
                    projectile.getOwner() === tank
                ) {
                    return;
                }

                // TODO: registrar recompensa e observação final antes da destruição.
                tank.destroy();
                projectile.destroy();
            },
        );
        this.physics.add.collider(
            this.projectileGroup,
            this.projectileGroup,
            (a, b) => {
                const first = a as Projectile;
                const second = b as Projectile;
                if (!first.active || !second.active) return;
                first.destroy();
                second.destroy();
            },
        );
    }
}
