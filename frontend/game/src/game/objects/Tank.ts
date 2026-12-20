import { Physics, Input, Scenes, Scene } from 'phaser';
import { Math as PhaserMath } from 'phaser';
import { Projectile } from './Projectile';
import { AmmoGauge } from './AmmoGauge';
import { Color } from '../config/color';
import { SPAWN_CORNERS } from '../config/layout';
import { GAME_CONFIG } from '../config/game';
import { GameEvent } from '../config/events';
import { sessionConfig } from '../../net/sessionConfig';
import {
    Position,
    AmmoStatePayload,
    ProjectilePayload,
    TankMovedPayload,
    TankMovePayload,
} from '../../net/contracts';

/** One frame of driving input, produced by a `TankBrain` (CPU). */
export interface TankIntent {
    /** -1 = counter-clockwise, 1 = clockwise. */
    turn: -1 | 0 | 1;
    /** 1 = forward (gun side), -1 = reverse. */
    drive: -1 | 0 | 1;
    /** True on the frame the tank should shoot. */
    fire: boolean;
}

/** Decides the intent of a CPU-controlled tank every frame. */
export interface TankBrain {
    think(tank: Tank): TankIntent;
    destroy?(): void;
}

type TankControls = {
    A: Input.Keyboard.Key;
    D: Input.Keyboard.Key;
    W: Input.Keyboard.Key;
    S: Input.Keyboard.Key;
    LEFT: Input.Keyboard.Key;
    RIGHT: Input.Keyboard.Key;
    UP: Input.Keyboard.Key;
    DOWN: Input.Keyboard.Key;
    SPACE: Input.Keyboard.Key;
};

export class Tank extends Physics.Arcade.Sprite {
    private controls: TankControls;
    private projectile: Projectile | null = null;
    private ammoGauge: AmmoGauge;
    private sparkShot?: Phaser.GameObjects.Sprite;
    private speed: number = GAME_CONFIG.tank.speed;
    private turnSpeed: number = GAME_CONFIG.tank.turnSpeed;
    private isSlow: boolean = false;
    private color: Color;
    private isLocal: boolean;
    private projectileGroup: Phaser.Physics.Arcade.Group;
    private lastSentAt = 0;
    private lastSentX = 0;
    private lastSentY = 0;
    private lastSentAngle = 0;
    private sequence = 0;
    private controlMode: 'human' | 'ai' | 'external' = 'human';
    private brain?: TankBrain;
    private enemyTank: Tank | null = null;
    private nextAiShotAt: number = 0;
    private accumulatedReward: number = 0;
    private static readonly SEND_INTERVAL_MS = 5;
    private static readonly POS_EPSILON = 0.5;
    private static readonly ANGLE_EPSILON = 0.5;

    private pendingRemote?: { x: number; y: number; angle: number };
    private remoteVelocity = { x: 0, y: 0 };
    private remoteUpdatedAt = -Infinity;

    static preload(scene: Scene) {
        scene.load.image(Color.blue, 'sprites/tank_blue.png');
        scene.load.image(Color.red, 'sprites/tank_red.png');
        scene.load.image(Color.green, 'sprites/tank_green.png');
        scene.load.image(Color.dark, 'sprites/tank_dark.png');
        scene.load.image('spark', 'sprites/shot_orange.png');
    }

    constructor(
        scene: Scene,
        x: number,
        y: number,
        angle: number,
        color: Color,
        group: Phaser.Physics.Arcade.Group,
        projectileGroup: Phaser.Physics.Arcade.Group,
        isLocal: boolean,
    ) {
        super(scene, x, y, color);
        const keyboard = scene.input.keyboard;
        if (!keyboard) {
            throw new Error('Keyboard plugin not available');
        }
        scene.physics.add.existing(this);
        scene.add.existing(this);
        group.add(this);
        scene.events.on(Scenes.Events.UPDATE, this.update, this);
        this.setCollideWorldBounds(true);
        this.depth = GAME_CONFIG.depth.tank;
        this.color = color;
        this.projectileGroup = projectileGroup;
        this.isLocal = isLocal;
        this.angle = angle;

        // Remote tanks get their position from the network every frame.
        // Arcade splits separation 50/50 between dynamic bodies, so the
        // remote half is overwritten by applyRemoteState() and the local
        // tank sinks deeper each frame. Making remote bodies immovable
        // puts the full separation on the local tank.
        if (!isLocal) {
            const body = this.body as Phaser.Physics.Arcade.Body;
            body.setImmovable(true);
            body.pushable = false;
        }

        if (this.isLocal)
            this.controls = keyboard.addKeys({
                A: Input.Keyboard.KeyCodes.A,
                D: Input.Keyboard.KeyCodes.D,
                W: Input.Keyboard.KeyCodes.W,
                S: Input.Keyboard.KeyCodes.S,
                LEFT: Input.Keyboard.KeyCodes.LEFT,
                RIGHT: Input.Keyboard.KeyCodes.RIGHT,
                UP: Input.Keyboard.KeyCodes.UP,
                DOWN: Input.Keyboard.KeyCodes.DOWN,
                SPACE: Input.Keyboard.KeyCodes.SPACE,
            }) as TankControls;
        this.ammoGauge = new AmmoGauge(scene, color, SPAWN_CORNERS[color]);
    }

    destroy(fromScene?: boolean): void {
        this.scene?.events.off(Scenes.Events.UPDATE, this.update, this);
        this.ammoGauge?.destroy();
        this.brain?.destroy?.();
        this.brain = undefined;
        this.sparkShot?.destroy();
        super.destroy(fromScene);
    }

    moveForward() {
        const velocity = this.scene.physics.velocityFromAngle(
            this.angle - 90 + 180,
            this.speed,
        );
        this.setVelocity(velocity.x, velocity.y);
    }

    moveBackward() {
        const velocity = this.scene.physics.velocityFromAngle(
            this.angle - 90,
            this.speed,
        );
        this.setVelocity(velocity.x, velocity.y);
    }

    turnLeft(turnSpeed = this.turnSpeed) {
        this.angle -= turnSpeed;
    }

    turnRight(turnSpeed = this.turnSpeed) {
        this.angle += turnSpeed;
    }

    addReward(value: number) {
        this.accumulatedReward += value;
    }

    consumeReward(): number {
        const reward = this.accumulatedReward;
        this.accumulatedReward = 0;
        return reward;
    }

    isEpisodeDone(): boolean {
        const enemyDestroyed =
            this.enemyTank !== null && !this.enemyTank.active;

        return !this.active || enemyDestroyed;
    }

    applyAction(action: number, turnSpeed = this.turnSpeed) {
        switch (action) {
            case 0:
                this.setVelocity(0, 0);
                break;
            case 1:
                this.moveForward();
                break;
            case 2:
                this.moveBackward();
                break;
            case 3:
                this.turnLeft(turnSpeed);
                break;
            case 4:
                this.turnRight(turnSpeed);
                break;
            case 5:
                this.fire();
                break;
        }
    }

    humanControl(isMoving = false) {
        const turnSpeed = isMoving ? this.turnSpeed + 1 : this.turnSpeed;
        if (this.controls.A.isDown || this.controls.LEFT.isDown) {
            this.applyAction(3, turnSpeed);
        }
        if (this.controls.D.isDown || this.controls.RIGHT.isDown) {
            this.applyAction(4, turnSpeed);
        }
        if (this.controls.S.isDown || this.controls.DOWN.isDown) {
            this.applyAction(2);
        }
        if (this.controls.W.isDown || this.controls.UP.isDown) {
            this.applyAction(1);
        }
        if (Input.Keyboard.JustDown(this.controls.SPACE)) {
            this.applyAction(5);
        }
    }

    aiControl() {
        if (!this.enemyTank || !this.enemyTank.active) return;
        const observation = this.getObservation(this.enemyTank);
        const deltaAngle = observation[5];
        const canFire = observation[3];
        if (deltaAngle > 0.01) {
            this.applyAction(4);
        } else if (deltaAngle < -0.01) {
            this.applyAction(3);
        } else if (canFire && this.scene.time.now >= this.nextAiShotAt) {
            this.applyAction(5);
            this.nextAiShotAt = this.scene.time.now + 300;
        }
    }

    /** Drives the tank from a CPU brain's intent (see `TankBrain`). */
    private applyIntent(intent: TankIntent, isMoving: boolean) {
        if (intent.turn !== 0) {
            const step = isMoving ? this.turnSpeed + 1 : this.turnSpeed;
            this.angle += intent.turn * step;
        }
        if (intent.drive !== 0) {
            // The gun points at angle + 90 (see getProjectileOrigin).
            const velocity = this.scene.physics.velocityFromAngle(
                intent.drive > 0 ? this.angle + 90 : this.angle - 90,
                this.speed,
            );
            this.setVelocity(velocity.x, velocity.y);
        }
        if (intent.fire) this.fire();
    }

    setBrain(brain: TankBrain | undefined) {
        this.brain?.destroy?.();
        this.brain = brain;
    }

    setEnemyTank(enemyTank: Tank) {
        this.enemyTank = enemyTank;
    }

    setControlMode(mode: 'human' | 'ai' | 'external') {
        this.controlMode = mode;
    }

    getAmmoFraction(): number {
        return this.ammoGauge.getAmmoFraction();
    }

    canShoot(): boolean {
        return this.ammoGauge.getCanFire();
    }

    getCanFire(): boolean {
        return this.ammoGauge.getCanFire();
    }

    getIsSlow(): boolean {
        return this.isSlow;
    }

    getCombatVelocity(): { x: number; y: number } {
        if (this.isLocal)
            return {
                x: this.body?.velocity.x ?? 0,
                y: this.body?.velocity.y ?? 0,
            };
        return this.scene.time.now - this.remoteUpdatedAt < 150
            ? { ...this.remoteVelocity }
            : { x: 0, y: 0 };
    }

    setLocallyControlled(value: boolean) {
        this.setVelocity(0, 0);
        this.isLocal = value;
        const body = this.body as Phaser.Physics.Arcade.Body;
        body.setImmovable(!value);
        body.pushable = value;
    }

    getObservation(
        enemyTank: Tank,
    ): [number, number, number, number, number, number] {
        const dx =
            (enemyTank.x - this.x) / this.scene.physics.world.bounds.width;
        const dy =
            (enemyTank.y - this.y) / this.scene.physics.world.bounds.height;
        const angle = this.angle / 180;
        const canFire = this.ammoGauge.getCanFire() ? 1 : 0;
        const isSlow = this.isSlow ? 1 : 0;
        const targetAngle =
            (Math.atan2(enemyTank.y - this.y, enemyTank.x - this.x) * 180) /
            Math.PI;
        const cannonAngle = this.angle + 90;
        let deltaAngle = targetAngle - cannonAngle;
        if (deltaAngle > 180) deltaAngle -= 360;
        else if (deltaAngle < -180) deltaAngle += 360;
        return [angle, dx, dy, canFire, isSlow, deltaAngle / 180];
    }

    update() {
        if (!this.active || !this.scene) return;
        const isMoving =
            this.body?.velocity.x !== 0 || this.body?.velocity.y !== 0;

        if (this.body && this.controlMode !== 'external')
            this.setVelocity(0, 0);
        if (this.isSlow) {
            this.turnSpeed = GAME_CONFIG.tank.turnSpeedSlow;
            this.speed = GAME_CONFIG.tank.speedSlow;
        } else {
            this.turnSpeed = GAME_CONFIG.tank.turnSpeed;
            this.speed = GAME_CONFIG.tank.speed;
        }
        if (this.isLocal && this.body) {
            if (this.controlMode === 'human') {
                this.humanControl(isMoving);
            }
            if (this.controlMode === 'ai') {
                if (this.brain)
                    this.applyIntent(this.brain.think(this), isMoving);
                else this.aiControl();
            }
            this.maybeSendTankMove();
        } else {
            this.applyRemoteState();
        }
        if (this.sparkShot) {
            const tip = this.getProjectileOrigin(36);
            this.sparkShot.setPosition(tip.x, tip.y);
        }
    }

    private maybeSendTankMove() {
        const now = this.scene.time.now;

        if (now - this.lastSentAt < Tank.SEND_INTERVAL_MS) return;

        const dx = Math.abs(this.x - this.lastSentX),
            dy = Math.abs(this.y - this.lastSentY);
        const da = Math.abs(this.angle - this.lastSentAngle);

        if (
            dx < Tank.POS_EPSILON &&
            dy < Tank.POS_EPSILON &&
            da < Tank.ANGLE_EPSILON
        )
            return;

        this.lastSentAt = now;
        this.lastSentX = this.x;
        this.lastSentY = this.y;
        this.lastSentAngle = this.angle;
        this.scene.events.emit(GameEvent.TankMove, {
            roomId: sessionConfig.roomId,
            playerId: this.color,
            position: { x: this.x, y: this.y },
            rotation: this.angle,
            sequence: this.sequence++,
            timestamp: Date.now(),
        } satisfies TankMovePayload);
    }

    getProjectile(): Projectile | null {
        return this.projectile;
    }

    getProjectileOrigin(distance: number): Position {
        const tipX =
            this.x - Math.cos(PhaserMath.DegToRad(this.angle - 90)) * distance;
        const tipY =
            this.y - Math.sin(PhaserMath.DegToRad(this.angle - 90)) * distance;

        return {
            x: tipX,
            y: tipY,
        };
    }

    setSparkShot() {
        this.sparkShot?.destroy();
        const tip = this.getProjectileOrigin(36);
        this.sparkShot = this.scene.add.sprite(tip.x, tip.y, 'spark');
        this.sparkShot.angle = this.angle;
        this.sparkShot.depth = GAME_CONFIG.depth.spark;
    }

    setSlow(value: boolean) {
        this.isSlow = value;
    }

    fire(payload?: ProjectilePayload) {
        if (!this.active || !this.scene) return;
        if (!this.ammoGauge.getCanFire()) {
            this.scene.events.emit(GameEvent.ProjectileFireFail, {
                roomId: sessionConfig.roomId,
                color: this.color,
            });
            return;
        }
        this.spawnProjectile(payload);
        if (this.isLocal) this.ammoGauge.consumeGauge();
    }

    spawnProjectile(payload?: ProjectilePayload) {
        if (!this.active || !this.scene) return;
        const projectileId = payload
            ? payload.projectileId
            : crypto.randomUUID();
        const origin = payload ? payload.origin : this.getProjectileOrigin(20);
        const angle = payload ? payload.angle : this.angle;
        this.setSparkShot();
        this.scene.time.delayedCall(GAME_CONFIG.timing.sparkLifetime, () => {
            this.sparkShot?.destroy();
            this.sparkShot = undefined;
        });

        this.projectile = new Projectile(
            this.scene,
            projectileId,
            origin,
            angle,
            this.color,
            this.projectileGroup,
            this,
            Date.now(),
        );
        this.projectile.depth = GAME_CONFIG.depth.projectile;

        if (this.isLocal && !payload)
            this.scene.events.emit(GameEvent.ProjectileFire, {
                roomId: sessionConfig.roomId,
                ownerId: this.color,
                projectileId: this.projectile.getId(),
                origin: origin,
                angle: angle,
                color: this.color,
                timestamp: Date.now(),
                sequence: this.sequence,
            } satisfies ProjectilePayload);
        this.scene.events.emit(GameEvent.ProjectileFireSfx);
        this.projectile.once('destroy', () => {
            this.projectile = null;
        });
    }

    private applyRemoteState() {
        if (!this.pendingRemote) return;
        this.x = this.pendingRemote.x;
        this.y = this.pendingRemote.y;
        this.angle = this.pendingRemote.angle;
    }

    receiveRemoteState(payload: TankMovedPayload) {
        const elapsed = (this.scene.time.now - this.remoteUpdatedAt) / 1000;
        if (this.pendingRemote && elapsed > 0 && elapsed < 1) {
            this.remoteVelocity = {
                x: Math.max(
                    -150,
                    Math.min(
                        150,
                        (payload.position.x - this.pendingRemote.x) / elapsed,
                    ),
                ),
                y: Math.max(
                    -150,
                    Math.min(
                        150,
                        (payload.position.y - this.pendingRemote.y) / elapsed,
                    ),
                ),
            };
        }
        this.remoteUpdatedAt = this.scene.time.now;
        this.pendingRemote = {
            x: payload.position.x,
            y: payload.position.y,
            angle: payload.rotation,
        };
    }

    restoreState(
        x: number,
        y: number,
        angle: number,
        ammoState?: AmmoStatePayload,
    ) {
        this.setPosition(x, y);
        this.angle = angle;
        this.lastSentX = x;
        this.lastSentY = y;
        this.lastSentAngle = angle;
        this.lastSentAt = this.scene.time.now;
        if (ammoState) this.restoreAmmoState(ammoState);
    }

    restoreAmmoState(ammoState: AmmoStatePayload) {
        this.ammoGauge.restoreState(ammoState);
    }

    fireRemoteProjectile(payload: ProjectilePayload) {
        // The owner already validated ammo. Local clock drift must not erase a
        // valid shot, and a delayed pre-transfer packet must never be re-sent.
        this.spawnProjectile(payload);
        this.ammoGauge.consumeGauge();
    }

    getColor(): Color {
        return this.color;
    }

    getIsLocal(): boolean {
        return this.isLocal;
    }
}
