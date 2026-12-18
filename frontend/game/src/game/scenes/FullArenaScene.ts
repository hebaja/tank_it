import { Scenes } from 'phaser';
import { Game } from './Game';
import { Color } from '../config/color';
import { GameEvent } from '../config/events';
import { DeathWallManager } from '../managers/DeathWallManager';
import type { Tank } from '../objects/Tank';
import type { Barrel } from '../objects/Barrel';
import type { Projectile } from '../objects/Projectile';
import { CombatMotor } from '../ai/CombatMotor';
import { NeuralCombatManager } from '../ai/NeuralCombatManager';
import {
    COMBAT_SCHEMA,
    demonstrationAction,
    observeCombat,
    wallSchedule,
    type CombatAction,
} from '../ai/combat';

/** The real Game arena, without SignalR; used for full-map training and practice. */
export class FullArenaScene extends Game {
    protected networkEnabled = false;
    private training: boolean;
    private accelerated: boolean;
    private motor = new CombatMotor();
    private practiceAI?: NeuralCombatManager;
    private agent: Color = Color.blue;
    private players = 4;
    private seed = 42;
    private initialSeed = 42;
    private opponent = 'scripted';
    private maxSteps = 1800;
    private opponentSeed = 1;
    private episode = 0;
    private step = 0;
    private requestId = 0;
    private reward = 0;
    private outcome = 'running';
    private finalObservation?: number[];
    private connection?: WebSocket;
    private actionTimer?: Phaser.Time.TimerEvent;
    private responseTimeout?: ReturnType<typeof setTimeout>;
    private waitingAt = 0;
    private state: 'waiting' | 'acting' | 'finishing' | 'stopped' = 'stopped';
    private simulationTime = 0;
    private roundStartedAt = 0;
    private nextWallAt = 25000;
    private wallStartMs = 25000;
    private wallIntervalMs = 10000;
    private curriculumEvery = 0;
    private activeWallStartMs = 25000;
    private activeWallIntervalMs = 10000;
    private wallStep = -1;
    private lastOpponentDecision = -Infinity;
    private currentAction: CombatAction = 0;
    private wasSlow = false;
    private roundNotice?: Phaser.GameObjects.Text;
    private episodeStats = {
        kills: 0,
        interceptions: 0,
        barrels: 0,
        oilEntries: 0,
        wallContacts: 0,
    };

    constructor() {
        super('FullArena');
        const params = new URLSearchParams(window.location.search);
        this.training = params.get('fullTraining') === '1';
        this.accelerated = this.training && params.get('trainingFast') === '1';
        this.presentationEnabled = !this.training;
    }

    create() {
        const params = new URLSearchParams(window.location.search);
        this.players = Number(params.get('players') ?? 4);
        this.seed = Number(params.get('trainingSeed') ?? 42);
        this.initialSeed = this.seed;
        this.maxSteps = Number(params.get('episodeSteps') ?? 1800);
        this.wallStartMs = Number(params.get('wallStartMs') ?? 25000);
        this.wallIntervalMs = Number(params.get('wallIntervalMs') ?? 10000);
        this.curriculumEvery = Number(params.get('curriculumEvery') ?? 0);
        wallSchedule(
            1,
            this.curriculumEvery,
            this.wallStartMs,
            this.wallIntervalMs,
        );
        this.opponent = params.get('opponent') ?? 'scripted';
        if (
            ![2, 3, 4].includes(this.players) ||
            !Number.isInteger(this.seed) ||
            this.seed < 0 ||
            this.seed > 0xffffffff ||
            !Number.isInteger(this.maxSteps) ||
            this.maxSteps < 1 ||
            this.maxSteps > 10000 ||
            !Number.isInteger(this.wallStartMs) ||
            this.wallStartMs < 1000 ||
            !Number.isInteger(this.wallIntervalMs) ||
            this.wallIntervalMs < 1000 ||
            !['random', 'scripted', 'mixed'].includes(this.opponent)
        )
            throw new Error('Invalid full-arena configuration');
        super.create();
        this.deathWallManager = new DeathWallManager(
            this,
            this.map,
            this.tankGroup,
            this.projectileGroup,
            -1,
            (p) => p.destroy(),
        );
        this.events.on(GameEvent.MatchEnd, this.handleLocalMatchEnd, this);
        this.events.once(Scenes.Events.SHUTDOWN, () => {
            this.disconnect();
            this.events.off(GameEvent.MatchEnd, this.handleLocalMatchEnd, this);
        });
        this.resetRound();
        if (this.training)
            this.events.once(Scenes.Events.CREATE, () => this.connect());
        else {
            this.state = 'acting';
            this.practiceAI = new NeuralCombatManager(
                this,
                () =>
                    [...this.tankRoster.values()].filter(
                        (t) => t.getColor() !== this.agent,
                    ),
                () => this.readCombatWorld(),
            );
            this.input.keyboard?.on('keydown-R', () => this.resetRound());
        }
    }

    private random() {
        this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
        return this.seed / 0x100000000;
    }

    private resetRound() {
        this.actionTimer?.remove(false);
        this.arenaGeneration++;
        this.motor.clear();
        this.practiceAI?.clear();
        this.tankGroup.clear(true, true);
        this.tankRoster.clear();
        this.projectileGroup.clear(true, true);
        this.speedSystem.clearOilGroup();
        this.matchManager.reset();
        this.deathWallManager.reset();
        this.roundNotice?.destroy();
        for (let y = 0; y < this.blocksInitialState.length; y++)
            for (let x = 0; x < this.blocksInitialState[y].length; x++) {
                const value = this.blocksInitialState[y][x];
                if (value === -1) this.blocksLayer.removeTileAt(x, y);
                else this.blocksLayer.putTileAt(value, x, y);
            }
        this.blocksLayer.setCollisionByExclusion([-1]);
        const free: { x: number; y: number }[] = [];
        for (let y = 0; y < this.map.height; y++)
            for (let x = 0; x < this.map.width; x++) {
                if (
                    (this.blocksLayer.getTileAt(x, y)?.index ?? -1) !== -1 ||
                    (this.blocksHardLayer.getTileAt(x, y)?.index ?? -1) !== -1
                )
                    continue;
                if (
                    [...this.spawnPoints.values()].some(
                        (p) =>
                            Math.floor(p.x / 64) === x &&
                            Math.floor(p.y / 64) === y,
                    )
                )
                    continue;
                free.push({ x, y });
            }
        this.barrelPos = [];
        while (this.barrelPos.length < 10 && free.length)
            this.barrelPos.push(
                free.splice(Math.floor(this.random() * free.length), 1)[0],
            );
        this.createBarrels(this.map);
        const colors = [Color.blue, Color.red, Color.green, Color.dark];
        for (let i = colors.length - 1; i > 0; i--) {
            const j = Math.floor(this.random() * (i + 1));
            [colors[i], colors[j]] = [colors[j], colors[i]];
        }
        this.agent = colors[0];
        for (const color of colors.slice(0, this.players)) {
            const tank = this.ensureTank(color, true)!;
            tank.setControlMode(
                !this.training && color === this.agent ? 'human' : 'external',
            );
        }
        this.episode++;
        this.step = 0;
        this.reward = 0;
        this.outcome = 'running';
        this.opponentSeed =
            (this.initialSeed ^ Math.imul(this.episode, 2654435761)) >>> 0;
        this.finalObservation = undefined;
        this.wasSlow = false;
        this.episodeStats = {
            kills: 0,
            interceptions: 0,
            barrels: 0,
            oilEntries: 0,
            wallContacts: 0,
        };
        this.roundStartedAt = this.time.now;
        this.combatStartedAt = this.roundStartedAt;
        const schedule = wallSchedule(
            this.episode,
            this.curriculumEvery,
            this.wallStartMs,
            this.wallIntervalMs,
        );
        this.activeWallStartMs = schedule.start;
        this.activeWallIntervalMs = schedule.interval;
        this.nextWallAt = schedule.start;
        this.wallStep = -1;
        this.lastOpponentDecision = -Infinity;
        if (!this.training) this.state = 'acting';
    }

    private connect() {
        this.state = 'waiting';
        if (this.sys.isActive()) this.sys.pause();
        this.waitingAt = Date.now();
        if (this.accelerated) {
            this.game.loop.stop();
            this.simulationTime = performance.now();
            this.tweens.getDelta = () => 1000 / 60;
        }
        const port = Number(
            new URLSearchParams(window.location.search).get('aiPort') ?? 8765,
        );
        if (!Number.isInteger(port) || port < 1 || port > 65535)
            throw new Error('Invalid local AI server port');
        this.connection = new WebSocket(`ws://127.0.0.1:${port}`);
        this.connection.onopen = () => this.send('reset');
        this.connection.onmessage = (event) => this.receive(event);
        this.connection.onerror = () =>
            this.stop('Full-arena Python connection failed');
        this.connection.onclose = () =>
            this.stop('Full-arena Python connection closed');
        this.armTimeout();
    }

    private armTimeout() {
        clearTimeout(this.responseTimeout);
        this.responseTimeout = setTimeout(
            () => this.stop('Full-arena response timed out'),
            10000,
        );
    }

    private result() {
        const observation =
            this.finalObservation ??
            observeCombat(this.readCombatWorld(), this.agent);
        const terminal = this.outcome === 'win' || this.outcome === 'loss';
        return {
            observation,
            reward: this.reward,
            endedByDestruction: terminal,
            timeLimitReached: !terminal && this.step >= this.maxSteps,
            info: {
                schema: COMBAT_SCHEMA,
                scenario: 'full-arena-v1',
                episode: this.episode,
                step: this.step,
                players: this.players,
                agentColor: this.agent,
                opponent: this.opponent,
                scenarioSeed: this.initialSeed,
                maxSteps: this.maxSteps,
                wallStartMs: this.activeWallStartMs,
                wallIntervalMs: this.activeWallIntervalMs,
                curriculumEvery: this.curriculumEvery,
                simulationMode: this.accelerated ? 'fixed-60hz' : 'realtime',
                outcome: terminal
                    ? this.outcome
                    : this.step >= this.maxSteps
                      ? 'timeout'
                      : 'running',
                teacherAction: demonstrationAction(observation),
                ...this.episodeStats,
            },
        };
    }

    private send(type: 'reset' | 'step_result') {
        if (this.connection?.readyState !== WebSocket.OPEN)
            return this.stop('Full-arena connection is not open');
        this.state = 'waiting';
        this.waitingAt = Date.now();
        if (this.sys.isActive()) this.sys.pause();
        this.armTimeout();
        this.connection.send(
            JSON.stringify({
                type,
                requestId: ++this.requestId,
                episode: this.episode,
                step: this.step,
                result: this.result(),
            }),
        );
        this.reward = 0;
    }

    private receive(event: MessageEvent) {
        if (this.state !== 'waiting') return;
        try {
            const command = JSON.parse(event.data);
            if (command.requestId !== this.requestId)
                throw new Error('Unexpected full-arena response identifier');
            if (command.type === 'stop')
                return this.stop('Full-arena run completed');
            const ended =
                this.outcome !== 'running' || this.step >= this.maxSteps;
            if (command.type === 'reset' && ended) {
                this.resetRound();
                this.send('reset');
                return;
            }
            if (
                ended ||
                command.type !== 'action' ||
                !Number.isInteger(command.action) ||
                command.action < 0 ||
                command.action > 5
            )
                throw new Error('Invalid full-arena command');
            clearTimeout(this.responseTimeout);
            if (!this.accelerated) {
                const delay = Date.now() - this.waitingAt;
                this.tweens.startTime += delay;
                this.tweens.prevTime += delay;
            }
            this.currentAction = command.action;
            this.motor.set(
                this.tankRoster.get(this.agent)!,
                this.currentAction,
            );
            this.state = 'acting';
            this.sys.resume();
            this.actionTimer = this.time.delayedCall(
                CombatMotor.ACTION_MS,
                () => this.finishAction(),
            );
            if (this.accelerated)
                for (
                    let frame = 0;
                    frame < 20 && this.state === 'acting';
                    frame++
                ) {
                    this.simulationTime += 1000 / 60;
                    this.game.headlessStep(this.simulationTime, 1000 / 60);
                }
            if (this.accelerated && this.state === 'acting')
                this.stop('Full-arena action exceeded its frame budget');
        } catch (error) {
            console.error('[FullArena] Command failed', error);
            this.stop(
                `Full-arena command failed: ${error instanceof Error ? error.stack : String(error)}`,
            );
        }
    }

    private finishAction() {
        if (this.state !== 'acting') return;
        this.actionTimer?.remove(false);
        this.state = 'finishing';
        this.events.once(Scenes.Events.POST_UPDATE, this.publishStep, this);
    }

    private publishStep = () => {
        this.step++;
        const body = this.tankRoster.get(this.agent)?.body as
            Phaser.Physics.Arcade.Body | undefined;
        if (
            body &&
            (this.currentAction === 1 || this.currentAction === 2) &&
            (body.blocked.left ||
                body.blocked.right ||
                body.blocked.up ||
                body.blocked.down ||
                body.touching.left ||
                body.touching.right ||
                body.touching.up ||
                body.touching.down)
        ) {
            this.reward -= 0.5;
            this.episodeStats.wallContacts++;
        }
        this.send('step_result');
    };

    update() {
        if (this.state !== 'acting') return;
        this.motor.update();
        this.practiceAI?.update();
        const elapsed = this.time.now - this.roundStartedAt;
        while (elapsed >= this.nextWallAt && this.wallStep < 6) {
            this.deathWallManager.applyStep(++this.wallStep);
            this.nextWallAt += this.activeWallIntervalMs;
        }
        const agent = this.tankRoster.get(this.agent);
        if (agent?.active && agent.getIsSlow() && !this.wasSlow) {
            this.reward -= 1;
            this.episodeStats.oilEntries++;
        }
        this.wasSlow = agent?.getIsSlow() ?? false;
        if (!this.training) return;
        if (this.time.now - this.lastOpponentDecision < CombatMotor.ACTION_MS)
            return;
        this.lastOpponentDecision = this.time.now;
        const world = this.readCombatWorld();
        for (const tank of this.tankRoster.values()) {
            if (!tank.active || tank.getColor() === this.agent) continue;
            this.opponentSeed =
                (Math.imul(this.opponentSeed, 1664525) + 1013904223) >>> 0;
            const roll = this.opponentSeed / 0x100000000;
            const action =
                this.opponent === 'random' ||
                (this.opponent === 'mixed' && roll < 0.25)
                    ? (Math.floor(roll * 6) as CombatAction)
                    : demonstrationAction(
                          observeCombat(world, tank.getColor()),
                      );
            this.motor.set(tank, action);
        }
    }

    protected onCombatEvent(
        kind: 'hit' | 'barrel' | 'intercept',
        owner: Tank | null,
        target: Tank | Barrel | Projectile,
    ) {
        if (kind === 'hit') {
            if (owner?.getColor() === this.agent) {
                this.reward += 60;
                this.episodeStats.kills++;
            }
            if ((target as Tank).getColor() === this.agent) this.reward -= 10;
        } else if (owner?.getColor() === this.agent && kind === 'intercept') {
            if ((target as Projectile).getOwner()?.getColor() !== this.agent) {
                this.reward += 3;
                this.episodeStats.interceptions++;
            }
        } else if (owner?.getColor() === this.agent && kind === 'barrel') {
            const barrel = target as Barrel;
            if (
                [...this.tankRoster.values()].some(
                    (t) =>
                        t.active &&
                        t.getColor() !== this.agent &&
                        Math.hypot(t.x - barrel.x, t.y - barrel.y) < 160,
                )
            ) {
                this.reward += 5;
                this.episodeStats.barrels++;
            }
        }
    }

    protected onTankEliminated(tank: Tank) {
        if (this.outcome !== 'running') return;
        const remaining = [...this.tankRoster.values()].filter(
            (t) => t.active && t !== tank,
        );
        if (
            tank.getColor() === this.agent ||
            (remaining.length === 1 && remaining[0].getColor() === this.agent)
        ) {
            this.finalObservation = observeCombat(
                this.readCombatWorld(),
                this.agent,
            );
            this.outcome = tank.getColor() === this.agent ? 'loss' : 'win';
            if (this.outcome === 'loss') this.reward -= 50;
            if (this.training) this.finishAction();
        }
    }

    private handleLocalMatchEnd() {
        if (this.training) return;
        this.motor.clear();
        this.practiceAI?.clear();
        this.state = 'stopped';
        const winner =
            [...this.tankRoster.values()].find((t) => t.active)?.getColor() ??
            'none';
        this.roundNotice = this.add
            .text(240, 420, `Winner: ${winner}\nPress R to play again`, {
                fontSize: '24px',
                color: '#ffffff',
                backgroundColor: '#000000',
            })
            .setDepth(1000);
    }

    private stop(reason: string) {
        if (this.state === 'stopped') return;
        this.state = 'stopped';
        this.motor.clear();
        if (this.sys.isActive()) this.sys.pause();
        this.disconnect();
        console.info('[FullArena]', reason);
    }

    private disconnect() {
        this.practiceAI?.destroy();
        this.actionTimer?.remove(false);
        clearTimeout(this.responseTimeout);
        this.events.off(Scenes.Events.POST_UPDATE, this.publishStep, this);
        if (this.connection) {
            this.connection.onopen = null;
            this.connection.onmessage = null;
            this.connection.onerror = null;
            this.connection.onclose = null;
            this.connection.close();
            this.connection = undefined;
        }
    }
}
