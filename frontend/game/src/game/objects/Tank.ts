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

/**
 * Who drives a tank:
 * - `keyboard`: the human playing on this client.
 * - `ai`: a CPU bot simulated on this client.
 * - `remote`: another client; its pose arrives over the network.
 */
export type TankControl = 'keyboard' | 'ai' | 'remote';

/** One frame of driving input, shared by keyboard and AI control. */
export interface TankIntent {
    /** -1 = counter-clockwise, 1 = clockwise. */
    turn: -1 | 0 | 1;
    /** 1 = forward (gun side), -1 = reverse. */
    drive: -1 | 0 | 1;
    /** True on the frame the tank should shoot. */
    fire: boolean;
}

/** Decides the intent of an AI-controlled tank every frame. */
export interface TankBrain {
    think(tank: Tank): TankIntent;
    destroy?(): void;
}

const IDLE: TankIntent = { turn: 0, drive: 0, fire: false };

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
    private controls?: TankControls;
    private brain?: TankBrain;
    private projectile: Projectile | null = null;
    private ammoGauge: AmmoGauge;
    private sparkShot?: Phaser.GameObjects.Sprite;
    private speed: number = GAME_CONFIG.tank.speed;
    private turnSpeed: number = GAME_CONFIG.tank.turnSpeed;
    private isSlow: boolean = false;
    private color: Color;
    private control: TankControl;
    private projectileGroup: Phaser.Physics.Arcade.Group;
    private lastSentAt = 0;
    private lastSentX = 0;
    private lastSentY = 0;
    private lastSentAngle = 0;
    private sequence = 0;
    private static readonly SEND_INTERVAL_MS = 5;
    private static readonly POS_EPSILON = 0.5;
    private static readonly ANGLE_EPSILON = 0.5;

    private pendingRemote?: { x: number; y: number; angle: number };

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
        control: TankControl,
    ) {
        super(scene, x, y, color);
        const keyboard = scene.input.keyboard;
        if (control === 'keyboard' && !keyboard) {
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
        this.control = control;
        this.angle = angle;

        // Remote tanks get their position from the network every frame.
        // Arcade splits separation 50/50 between dynamic bodies, so the
        // remote half is overwritten by applyRemoteState() and the local
        // tank sinks deeper each frame. Making remote bodies immovable
        // puts the full separation on the local tank.
        if (control === 'remote') {
            const body = this.body as Phaser.Physics.Arcade.Body;
            body.setImmovable(true);
            body.pushable = false;
        }

        if (control === 'keyboard' && keyboard)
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

    update() {
        const isMoving =
            this.body?.velocity.x !== 0 || this.body?.velocity.y !== 0;

        if (this.body) this.setVelocity(0, 0);
        if (this.isSlow) {
            this.turnSpeed = GAME_CONFIG.tank.turnSpeedSlow;
            this.speed = GAME_CONFIG.tank.speedSlow;
        } else {
            this.turnSpeed = GAME_CONFIG.tank.turnSpeed;
            this.speed = GAME_CONFIG.tank.speed;
        }

        if (this.getIsLocal() && this.body) {
            const intent = this.readIntent();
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
            // CPU tanks only exist in solo rooms: nobody else needs their pose.
            if (this.control === 'keyboard') this.maybeSendTankMove();

            if (intent.fire) {
                this.fire();
            }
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

    private readIntent(): TankIntent {
        if (this.control === 'ai') return this.brain?.think(this) ?? IDLE;

        const c = this.controls;
        if (!c) return IDLE;
        const left = c.A.isDown || c.LEFT.isDown;
        const right = c.D.isDown || c.RIGHT.isDown;
        const forward = c.W.isDown || c.UP.isDown;
        const reverse = c.S.isDown || c.DOWN.isDown;
        return {
            // Opposite keys held together: left and reverse used to be
            // applied first and then overridden, so right/forward win.
            turn: left && right ? 0 : right ? 1 : left ? -1 : 0,
            drive: forward ? 1 : reverse ? -1 : 0,
            fire: Input.Keyboard.JustDown(c.SPACE),
        };
    }

    setBrain(brain: TankBrain | undefined) {
        this.brain?.destroy?.();
        this.brain = brain;
    }

    getControl(): TankControl {
        return this.control;
    }

    getCanFire(): boolean {
        return this.ammoGauge.getCanFire();
    }

    setSlow(value: boolean) {
        this.isSlow = value;
    }

    fire(payload?: ProjectilePayload) {
        if (!this.ammoGauge.getCanFire()) {
            this.scene.events.emit(GameEvent.ProjectileFireFail, {
                roomId: sessionConfig.roomId,
                color: this.color,
            });
            return;
        }
        this.spawnProjectile(payload);
        if (this.getIsLocal()) this.ammoGauge.consumeGauge();
    }

    spawnProjectile(payload?: ProjectilePayload) {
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

        if (this.getIsLocal())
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
        this.fire(payload);
        this.ammoGauge.consumeGauge();
    }

    getColor(): Color {
        return this.color;
    }

    /** True when this client simulates the tank (human or CPU). */
    getIsLocal(): boolean {
        return this.control !== 'remote';
    }
}
