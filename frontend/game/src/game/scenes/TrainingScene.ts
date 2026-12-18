import { Scene, Scenes, Tilemaps } from 'phaser';
import { Color } from '../config/color';
import { GAME_CONFIG } from '../config/game';
import { AmmoGauge } from '../objects/AmmoGauge';
import { Projectile } from '../objects/Projectile';
import { Tank } from '../objects/Tank';
import type {
    Action,
    Observation,
    StepResult,
    TrainingMessage,
} from '../contracts';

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

    private connection?: WebSocket;
    private actionTimer?: Phaser.Time.TimerEvent;
    private responseTimeout?: ReturnType<typeof setTimeout>;
    private simulationPausedAt?: number;
    private currentAction: Action = 0;
    private controlState:
        'connecting' | 'waiting' | 'acting' | 'finishing' | 'stopped' =
        'stopped';
    private spawnLayer: Tilemaps.ObjectLayer | null = null;
    private episode = 1;
    private step = 0;
    private requestId = 0;
    private maxSteps = 300;
    private terminalObservation?: Observation;
    private reward = 0;
    private awaitingReset = false;
    private accelerated = false;
    private simulationTime = 0;
    private angleRange = 0;
    private scenarioSeed = 42;
    private scenarioRandomState = 42;
    private static readonly ACTION_DURATION_MS = 100;
    private static readonly RESPONSE_TIMEOUT_MS = 5000;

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
        const parameters = new URLSearchParams(window.location.search);
        this.accelerated = parameters.get('trainingFast') === '1';
        this.angleRange = Number(parameters.get('trainingAngleRange') ?? 0);
        this.scenarioSeed = Number(parameters.get('trainingSeed') ?? 42);
        this.scenarioRandomState = this.scenarioSeed;
        if (
            !Number.isFinite(this.angleRange) ||
            this.angleRange < 0 ||
            this.angleRange > 180
        ) {
            throw new Error('trainingAngleRange must be between 0 and 180');
        }
        if (
            !Number.isInteger(this.scenarioSeed) ||
            this.scenarioSeed < 0 ||
            this.scenarioSeed > 0xffffffff
        ) {
            throw new Error('trainingSeed must be an unsigned 32-bit integer');
        }
        const configuredSteps = parameters.get('episodeSteps');
        if (configuredSteps !== null) {
            const steps = Number(configuredSteps);
            if (!Number.isInteger(steps) || steps < 1 || steps > 10000) {
                throw new Error(
                    'episodeSteps must be an integer between 1 and 10000',
                );
            }
            this.maxSteps = steps;
        }
        const tanksSpawnLayer = this.createMap();
        this.spawnLayer = tanksSpawnLayer;
        this.createGroups();
        this.createTanks(tanksSpawnLayer);
        this.createCollisions();

        this.events.once(Scenes.Events.SHUTDOWN, () =>
            this.disconnectFromPython(),
        );
        // CREATE é emitido depois de o Phaser terminar de iniciar a cena.
        this.events.once(Scenes.Events.CREATE, () => this.connectToPython());
    }

    connectToPython() {
        if (this.connection) return;

        this.controlState = 'connecting';
        this.pauseSimulation();
        if (this.accelerated) {
            // Apenas esta cena: física/relógio avançam em frames de 60 Hz por decisão.
            // TweenManager usa Date.now por padrão; aqui a recarga usa o mesmo delta.
            this.game.loop.stop();
            this.simulationTime = performance.now();
            this.tweens.getDelta = () => 1000 / 60;
        }
        const connection = new WebSocket('ws://127.0.0.1:8765');
        this.connection = connection;
        this.startResponseTimeout();

        connection.onopen = () => this.sendResult('reset', this.makeResult());
        connection.onmessage = (event) => this.receiveCommand(event);
        connection.onerror = () =>
            this.stopControl('Connection failed. Run ai/server.py and reload.');
        connection.onclose = () =>
            this.stopControl('Python disconnected. Reload to try again.');
    }

    private sendResult(type: TrainingMessage['type'], result: StepResult) {
        if (this.connection?.readyState !== WebSocket.OPEN) {
            this.stopControl('The Python connection is not open.');
            return;
        }

        this.actionTimer?.remove(false);
        this.actionTimer = undefined;
        if (this.agentTank.active) this.agentTank.setVelocity(0, 0);
        this.controlState = 'waiting';
        // Pausa também tiros, recarga e relógio: a rede não ganha tempo extra
        // de simulação enquanto o Python calcula a próxima decisão.
        this.pauseSimulation();
        this.startResponseTimeout();
        const message: TrainingMessage = {
            type,
            requestId: ++this.requestId,
            episode: this.episode,
            step: this.step,
            result,
        };
        this.connection.send(JSON.stringify(message));
    }

    private receiveCommand(event: MessageEvent) {
        if (this.controlState !== 'waiting') return;

        let action: Action;
        try {
            const data = JSON.parse(event.data);
            if (data.requestId !== this.requestId)
                throw new Error('Unexpected response identifier');
            if (data.type === 'stop') {
                this.stopControl('Run completed.');
                return;
            }
            if (this.awaitingReset && data.type === 'reset') {
                this.resetEpisode();
                return;
            }
            if (this.awaitingReset || data.type !== 'action')
                throw new Error('Unexpected command');
            action = data.action;
            if (!Number.isInteger(action) || action < 0 || action > 5) {
                throw new Error('Invalid action message');
            }
        } catch {
            this.stopControl('Invalid response received from Python.');
            return;
        }

        clearTimeout(this.responseTimeout);
        this.responseTimeout = undefined;
        this.currentAction = action;
        this.controlState = 'acting';
        // TweenManager mede tempo real. Descontamos a espera para que a
        // recarga não avance de uma vez quando a cena for retomada.
        if (!this.accelerated) {
            const pausedFor =
                Date.now() - (this.simulationPausedAt ?? Date.now());
            this.tweens.startTime += pausedFor;
            this.tweens.prevTime += pausedFor;
        }
        this.simulationPausedAt = undefined;
        this.sys.resume();
        this.agentTank.applyAction(action);
        console.debug('[Training] Action received:', action);
        this.actionTimer = this.time.delayedCall(
            TrainingScene.ACTION_DURATION_MS,
            () => this.finishAction(),
        );
        if (this.accelerated) this.advanceSimulation();
    }

    private advanceSimulation() {
        const delta = 1000 / 60;
        // Um teto explícito detecta regressão no timer, sem travar o navegador.
        for (let frame = 0; frame < 20; frame++) {
            if (this.controlState !== 'acting') return;
            this.simulationTime += delta;
            this.game.headlessStep(this.simulationTime, delta);
        }
        this.stopControl('Accelerated action exceeded its frame budget.');
    }

    private makeResult(): StepResult {
        return {
            observation:
                this.terminalObservation ??
                this.agentTank.getObservation(this.enemyTank),
            reward: this.reward,
            endedByDestruction: this.terminalObservation !== undefined,
            timeLimitReached:
                this.step >= this.maxSteps && !this.terminalObservation,
            info: {
                scenario: 'static-blue-red-v1',
                maxSteps: this.maxSteps,
                episode: this.episode,
                step: this.step,
                outcome: this.terminalObservation
                    ? this.reward > 0
                        ? 'win'
                        : 'loss'
                    : this.step >= this.maxSteps
                      ? 'timeout'
                      : 'running',
                actionDurationMs: TrainingScene.ACTION_DURATION_MS,
                simulationMode: this.accelerated ? 'fixed-60hz' : 'realtime',
                angleRange: this.angleRange,
                scenarioSeed: this.scenarioSeed,
            },
        };
    }

    private finishAction() {
        if (this.controlState !== 'acting') return;
        this.controlState = 'finishing';
        this.actionTimer?.remove(false);
        this.actionTimer = undefined;
        // Envia somente depois da física deste frame, inclusive colisões.
        this.events.once(Scenes.Events.POST_UPDATE, this.publishStep, this);
    }

    private publishStep = () => {
        if (this.controlState !== 'finishing') return;
        this.step++;
        const result = this.makeResult();
        this.awaitingReset =
            result.endedByDestruction || result.timeLimitReached;
        this.reward = 0;
        this.sendResult('step_result', result);
    };

    private resetEpisode() {
        clearTimeout(this.responseTimeout);
        this.projectileGroup.clear(true, true);
        this.tankGroup.clear(true, true);
        this.episode++;
        this.step = 0;
        this.reward = 0;
        this.terminalObservation = undefined;
        this.awaitingReset = false;
        this.createTanks(this.spawnLayer);
        this.sendResult('reset', this.makeResult());
    }

    update() {
        if (this.controlState !== 'acting') return;
        if (!this.agentTank.active || !this.enemyTank.active) {
            this.stopControl(
                'A tank was destroyed without a terminal snapshot.',
            );
            return;
        }

        // Movimento e rotação continuam durante a janela. Atirar é um evento:
        // a ação 5 já foi aplicada uma vez em receiveCommand().
        if (this.currentAction !== 5)
            this.agentTank.applyAction(this.currentAction);
    }

    private startResponseTimeout() {
        clearTimeout(this.responseTimeout);
        // Timer do navegador: precisa funcionar mesmo com a cena pausada.
        this.responseTimeout = setTimeout(() => {
            this.stopControl(
                'Python did not respond within 5 seconds. Reload to try again.',
            );
        }, TrainingScene.RESPONSE_TIMEOUT_MS);
    }

    private pauseSimulation() {
        if (this.simulationPausedAt === undefined) {
            this.simulationPausedAt = Date.now();
        }
        this.sys.pause();
    }

    private stopControl(reason: string) {
        if (this.controlState === 'stopped') return;
        if (this.agentTank.active) this.agentTank.setVelocity(0, 0);
        this.pauseSimulation();
        this.disconnectFromPython();
        console.info('[Training]', reason);
    }

    private disconnectFromPython() {
        this.controlState = 'stopped';
        this.events.off(Scenes.Events.POST_UPDATE, this.publishStep, this);
        this.simulationPausedAt = undefined;
        clearTimeout(this.responseTimeout);
        this.responseTimeout = undefined;
        this.actionTimer?.remove(false);
        this.actionTimer = undefined;
        if (this.agentTank?.active) this.agentTank.setVelocity(0, 0);

        if (this.connection) {
            this.connection.onopen = null;
            this.connection.onmessage = null;
            this.connection.onerror = null;
            this.connection.onclose = null;
            this.connection.close();
            this.connection = undefined;
        }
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

                // O treino usa apenas os pontos azul e vermelho.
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

        // Gerador local: repetir seed repete orientações sem afetar Math.random do jogo.
        let agentAngle = agentSpawn.angle;
        if (this.angleRange > 0) {
            this.scenarioRandomState =
                (Math.imul(this.scenarioRandomState, 1664525) + 1013904223) >>>
                0;
            agentAngle +=
                ((this.scenarioRandomState / 0x100000000) * 2 - 1) *
                this.angleRange;
        }
        this.agentTank = new Tank(
            this,
            agentSpawn.x,
            agentSpawn.y,
            agentAngle,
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

                if (
                    !this.terminalObservation &&
                    (this.controlState === 'acting' ||
                        this.controlState === 'finishing')
                ) {
                    // Observação ainda é válida: nenhum tanque foi destruído.
                    this.terminalObservation = this.agentTank.getObservation(
                        this.enemyTank,
                    );
                    this.reward = tank === this.enemyTank ? 50 : -50;
                    this.finishAction();
                }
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
