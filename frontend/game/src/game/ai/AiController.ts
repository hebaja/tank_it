import { AI_CONFIG } from '../config/ai';
import { GAME_CONFIG } from '../config/game';
import type { TankBrain, TankIntent } from '../objects/Tank';
import { NavGrid, Point, TileCoord, TileKind } from './NavGrid';

/** What a bot needs to know about a tank (itself or an enemy). */
export interface AiBody {
    x: number;
    y: number;
    angle: number;
    active: boolean;
    getColor(): string;
    getCanFire(): boolean;
}

/** A projectile that may hit the bot. Velocity in px/s. */
export interface Threat {
    x: number;
    y: number;
    vx: number;
    vy: number;
}

/** The bot's view of the match, implemented by the Game scene. */
export interface AiWorld {
    /** Scene time in ms. */
    now(): number;
    /** Fresh snapshot of the arena. */
    grid(): NavGrid;
    /** Other tanks still alive. */
    enemiesOf(self: AiBody): AiBody[];
    /** Projectiles in flight that were not fired by `self`. */
    threatsTo(self: AiBody): Threat[];
}

export type AiState = 'idle' | 'flee' | 'dodge' | 'attack' | 'cover' | 'hunt';

const IDLE: TankIntent = { turn: 0, drive: 0, fire: false };

/**
 * Rule-based brain for a CPU tank. Re-evaluates the situation every
 * `thinkIntervalMs` (its reaction time) and steers every frame in between.
 *
 * Priorities, highest first:
 * 1. flee  – standing where the death wall explodes next: get out.
 * 2. dodge – a projectile is about to hit: sidestep.
 * 3. cover – out of ammo and seen by an enemy: hide until reloaded.
 * 4. attack – an enemy is in line of sight: face it (with lead) and shoot.
 * 5. hunt  – path towards the nearest enemy, shooting blocks in the way.
 *
 * The server has a C# copy for online matches: change both (see
 * `aiCases.test.ts`).
 */
export class AiController implements TankBrain {
    private state: AiState = 'idle';
    private grid?: NavGrid;
    private path: TileCoord[] = [];
    private target?: AiBody;
    private aimAngle = 0;
    private aimTolerance = 0;
    private aimError = 0;
    private dodge: TankIntent = IDLE;
    private nextThinkAt = 0;
    private lastFireAt = Number.NEGATIVE_INFINITY;
    private lastTargetSample?: {
        color: string;
        x: number;
        y: number;
        t: number;
    };
    private progress = { x: 0, y: 0, t: 0 };
    private unstuckUntil = 0;
    private unstuckTurn: -1 | 1 = 1;

    constructor(
        private readonly world: AiWorld,
        private readonly random: () => number = Math.random,
    ) {}

    getState(): AiState {
        return this.state;
    }

    think(self: AiBody): TankIntent {
        const now = this.world.now();
        if (now >= this.nextThinkAt) {
            this.decide(self, now);
            this.nextThinkAt = now + AI_CONFIG.thinkIntervalMs;
        }
        return this.act(self, now);
    }

    // ---- decisions ------------------------------------------------------

    private decide(self: AiBody, now: number) {
        const grid = this.world.grid();
        this.grid = grid;
        const here = grid.toTile(self);
        const enemies = this.world.enemiesOf(self).filter((e) => e.active);

        if (grid.isDoomed(here.col, here.row)) {
            this.state = 'flee';
            this.path =
                grid.findNearest(
                    here,
                    (c, r) =>
                        grid.kind(c, r) === TileKind.Empty &&
                        !grid.isDoomed(c, r),
                    Infinity,
                    true,
                ) ?? [];
            return;
        }

        const threat = this.incomingThreat(self, grid);
        if (threat) {
            this.state = 'dodge';
            this.dodge = this.dodgeIntent(self, threat, grid);
            return;
        }

        if (enemies.length === 0) {
            this.state = 'idle';
            this.path = [];
            return;
        }

        const visible = enemies
            .filter(
                (e) =>
                    distance(self, e) <= AI_CONFIG.maxShootRangePx &&
                    grid.hasLineOfSight(self, e),
            )
            .sort((a, b) => distance(self, a) - distance(self, b));

        if (!self.getCanFire()) {
            if (visible.length > 0) {
                this.state = 'cover';
                this.path =
                    grid.findNearest(
                        here,
                        (c, r) =>
                            grid.kind(c, r) === TileKind.Empty &&
                            enemies.every(
                                (e) =>
                                    !grid.hasLineOfSight(
                                        grid.center({ col: c, row: r }),
                                        e,
                                    ),
                            ),
                        AI_CONFIG.coverSearchTiles,
                    ) ?? [];
            } else {
                // Nobody sees us: wait for the gauge to refill.
                this.state = 'idle';
                this.path = [];
            }
            return;
        }

        if (visible.length > 0) {
            this.state = 'attack';
            this.path = [];
            this.aimAt(self, visible[0], now);
            return;
        }

        this.state = 'hunt';
        this.target = nearest(self, enemies);
        this.path = grid.findPath(here, grid.toTile(this.target));
    }

    /** Sets `aimAngle` towards where `target` will be when the shot lands. */
    private aimAt(self: AiBody, target: AiBody, now: number) {
        let aimPoint: Point = { x: target.x, y: target.y };
        const sample = this.lastTargetSample;
        if (
            sample &&
            sample.color === target.getColor() &&
            now > sample.t &&
            now - sample.t < 1000
        ) {
            const dt = (now - sample.t) / 1000;
            const vx = (target.x - sample.x) / dt;
            const vy = (target.y - sample.y) / dt;
            const flight = distance(self, target) / PROJECTILE_SPEED;
            aimPoint = { x: target.x + vx * flight, y: target.y + vy * flight };
        }
        this.lastTargetSample = {
            color: target.getColor(),
            x: target.x,
            y: target.y,
            t: now,
        };

        this.target = target;
        this.aimError = (this.random() * 2 - 1) * AI_CONFIG.aimErrorDeg;
        this.aimAngle = hullAngleTowards(self, aimPoint) + this.aimError;
        this.aimTolerance = toleranceFor(distance(self, aimPoint));
    }

    private incomingThreat(self: AiBody, grid: NavGrid): Threat | undefined {
        const horizon = AI_CONFIG.dodgeLookaheadMs / 1000;
        let best: { threat: Threat; t: number } | undefined;
        for (const threat of this.world.threatsTo(self)) {
            const speed2 = threat.vx * threat.vx + threat.vy * threat.vy;
            if (speed2 === 0) continue;
            const rx = self.x - threat.x;
            const ry = self.y - threat.y;
            const t = (rx * threat.vx + ry * threat.vy) / speed2;
            if (t <= 0 || t > horizon) continue;
            const miss = Math.hypot(rx - threat.vx * t, ry - threat.vy * t);
            if (miss > AI_CONFIG.dodgeRadiusPx) continue;
            if (!grid.hasLineOfSight(threat, self)) continue;
            if (!best || t < best.t) best = { threat, t };
        }
        return best?.threat;
    }

    /** Drive along the hull, away from the projectile's line of flight. */
    private dodgeIntent(
        self: AiBody,
        threat: Threat,
        grid: NavGrid,
    ): TankIntent {
        const speed = Math.hypot(threat.vx, threat.vy);
        const ux = threat.vx / speed;
        const uy = threat.vy / speed;
        // Perpendicular of the flight line, pointing at us.
        const rx = self.x - threat.x;
        const ry = self.y - threat.y;
        const along = rx * ux + ry * uy;
        let ax = rx - ux * along;
        let ay = ry - uy * along;
        const len = Math.hypot(ax, ay);
        if (len < 1) {
            // Dead centre: pick a side.
            ax = -uy;
            ay = ux;
        } else {
            ax /= len;
            ay /= len;
        }

        const fwd = forwardOf(self.angle);
        const dot = fwd.x * ax + fwd.y * ay;
        let drive: -1 | 1 = dot >= 0 ? 1 : -1;

        // Don't dodge into a wall.
        const probe = {
            x: self.x + fwd.x * drive * grid.tileSize * 0.75,
            y: self.y + fwd.y * drive * grid.tileSize * 0.75,
        };
        const probeTile = grid.toTile(probe);
        if (grid.isSolid(probeTile.col, probeTile.row))
            drive = -drive as -1 | 1;

        // Hull nearly parallel to the shot: moving along it barely helps,
        // so also turn to get sideways.
        const turn = Math.abs(dot) < 0.35 ? 1 : 0;
        return { turn, drive, fire: false };
    }

    // ---- per-frame steering --------------------------------------------

    private act(self: AiBody, now: number): TankIntent {
        if (now < this.unstuckUntil)
            return { turn: this.unstuckTurn, drive: -1, fire: false };

        const intent = this.intentFor(self, now);
        this.trackProgress(self, now, intent);
        if (intent.fire) this.lastFireAt = now;
        return intent;
    }

    private intentFor(self: AiBody, now: number): TankIntent {
        switch (this.state) {
            case 'dodge':
                return this.dodge;
            case 'attack':
                if (!this.target?.active) return IDLE;
                return this.faceAndShoot(
                    self,
                    this.aimAngle,
                    this.aimTolerance,
                    now,
                );
            case 'flee':
            case 'cover':
            case 'hunt':
                return this.followPath(self, now);
            default:
                return IDLE;
        }
    }

    private followPath(self: AiBody, now: number): TankIntent {
        const grid = this.grid;
        if (!grid) return IDLE;

        while (this.path.length > 0) {
            const c = grid.center(this.path[0]);
            if (distance(self, c) > AI_CONFIG.waypointReachPx) break;
            this.path.shift();
        }
        const next = this.path[0];
        if (!next) return IDLE;

        const centre = grid.center(next);
        if (grid.isShootable(next.col, next.row)) {
            // Shoot the block open before driving through it.
            return this.faceAndShoot(
                self,
                hullAngleTowards(self, centre),
                toleranceFor(distance(self, centre)),
                now,
            );
        }
        return this.steerTo(self, centre);
    }

    private faceAndShoot(
        self: AiBody,
        desired: number,
        tolerance: number,
        now: number,
    ): TankIntent {
        const diff = wrapDeg(desired - self.angle);
        const aligned = Math.abs(diff) <= tolerance;
        // Stop turning only once aligned, or a narrow tolerance (far target)
        // could leave the bot stuck between the deadband and the tolerance.
        const deadband = Math.min(AI_CONFIG.turnDeadbandDeg, tolerance);
        const turn = Math.abs(diff) <= deadband ? 0 : diff > 0 ? 1 : -1;
        const fire =
            aligned &&
            self.getCanFire() &&
            now - this.lastFireAt >= AI_CONFIG.fireCooldownMs;
        return { turn, drive: 0, fire };
    }

    private steerTo(self: AiBody, point: Point): TankIntent {
        const forwardDiff = wrapDeg(hullAngleTowards(self, point) - self.angle);
        // Waypoint behind us: back up instead of turning around.
        const reverse = Math.abs(forwardDiff) > 135;
        const diff = reverse ? wrapDeg(forwardDiff + 180) : forwardDiff;
        const turn =
            Math.abs(diff) <= AI_CONFIG.turnDeadbandDeg ? 0 : diff > 0 ? 1 : -1;
        const drive =
            Math.abs(diff) <= AI_CONFIG.driveToleranceDeg
                ? reverse
                    ? -1
                    : 1
                : 0;
        return { turn, drive, fire: false };
    }

    /** Detects a bot pushing against something and backs it out. */
    private trackProgress(self: AiBody, now: number, intent: TankIntent) {
        const moved = Math.hypot(
            self.x - this.progress.x,
            self.y - this.progress.y,
        );
        if (intent.drive === 0 || moved > 4) {
            this.progress = { x: self.x, y: self.y, t: now };
            return;
        }
        if (now - this.progress.t < AI_CONFIG.stuckMs) return;

        this.unstuckUntil = now + AI_CONFIG.unstuckMs;
        this.unstuckTurn = this.random() < 0.5 ? -1 : 1;
        this.nextThinkAt = this.unstuckUntil;
        this.progress = { x: self.x, y: self.y, t: this.unstuckUntil };
    }
}

const PROJECTILE_SPEED = GAME_CONFIG.projectile.speed;

/** Unit vector of the gun direction (see Tank.getProjectileOrigin). */
export function forwardOf(angle: number): Point {
    const rad = ((angle + 90) * Math.PI) / 180;
    return { x: Math.cos(rad), y: Math.sin(rad) };
}

/** Tank angle at which the gun points from `from` at `to`. */
export function hullAngleTowards(from: Point, to: Point): number {
    return (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI - 90;
}

export function wrapDeg(a: number): number {
    return ((((a + 180) % 360) + 360) % 360) - 180;
}

function toleranceFor(dist: number): number {
    if (dist <= 0) return 45;
    return Math.max(
        1.5,
        (Math.atan(AI_CONFIG.aimSlackPx / dist) * 180) / Math.PI,
    );
}

function distance(a: Point, b: Point): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
}

function nearest(self: AiBody, others: AiBody[]): AiBody {
    return others.reduce((best, o) =>
        distance(self, o) < distance(self, best) ? o : best,
    );
}
