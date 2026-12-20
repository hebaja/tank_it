// v2 expresses navigation in the tank frame; v1 weights are not compatible.
export const COMBAT_SCHEMA = 'combat-v2';
export const COMBAT_FEATURES = [
    'headingSin',
    'headingCos',
    'enemyDx',
    'enemyDy',
    'enemyHeadingSin',
    'enemyHeadingCos',
    'enemyVx',
    'enemyVy',
    'aimSin',
    'aimCos',
    'canFire',
    'ammo',
    'slow',
    'enemyDistance',
    'routeSin',
    'routeCos',
    'lineOfSight',
    'front',
    'frontLeft',
    'frontRight',
    'left',
    'right',
    'rear',
    'bulletDx',
    'bulletDy',
    'bulletVx',
    'bulletVy',
    'oilDx',
    'oilDy',
    'safeDx',
    'safeDy',
    'unsafe',
    'frontDestructible',
    'barrelNearEnemy',
    'blocked',
    'firePhase',
] as const;

export interface Point {
    x: number;
    y: number;
}
export interface CombatTank extends Point {
    id: string;
    angle: number;
    vx: number;
    vy: number;
    canFire: boolean;
    ammo: number;
    slow: boolean;
    blocked: boolean;
}
export interface CombatBullet extends Point {
    ownerId: string;
    vx: number;
    vy: number;
}
export interface CombatWorld {
    width: number;
    height: number;
    tileSize: number;
    columns: number;
    rows: number;
    // 0=floor, 1=destructible block, 2=hard block, 3=lethal wall, 4=barrel.
    cells: number[];
    tanks: CombatTank[];
    bullets: CombatBullet[];
    oils: Point[];
    deathStep: number;
    time: number;
}
export type CombatAction = 0 | 1 | 2 | 3 | 4 | 5;
const clamp = (value: number) => Math.max(-1, Math.min(1, value));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Training-only schedule; zero keeps every episode at the configured timing. */
export function wallSchedule(
    episode: number,
    every: number,
    start: number,
    interval: number,
) {
    if (
        !Number.isInteger(episode) ||
        episode < 1 ||
        !Number.isInteger(every) ||
        every < 0 ||
        every > 100 ||
        !Number.isInteger(start) ||
        start < 1000 ||
        !Number.isInteger(interval) ||
        interval < 1000
    )
        throw new Error('Invalid wall curriculum');
    return every > 0 && episode % every !== 0
        ? { start: 25000, interval: 10000 }
        : { start, interval };
}

export function cellAt(world: CombatWorld, point: Point): number {
    const x = Math.floor(point.x / world.tileSize);
    const y = Math.floor(point.y / world.tileSize);
    return x < 0 || y < 0 || x >= world.columns || y >= world.rows
        ? 3
        : world.cells[y * world.columns + x];
}

export function raycast(
    world: CombatWorld,
    origin: Point,
    angle: number,
    limit = 256,
) {
    for (let length = 8; length <= limit; length += 8) {
        const kind = cellAt(world, {
            x: origin.x + Math.cos(angle) * length,
            y: origin.y + Math.sin(angle) * length,
        });
        if (kind !== 0) return { distance: length / limit, kind };
    }
    return { distance: 1, kind: 0 };
}

export function lineOfSight(
    world: CombatWorld,
    from: Point,
    to: Point,
): boolean {
    const length = distance(from, to);
    for (let d = 16; d < length - 20; d += 8) {
        const ratio = d / length;
        if (
            cellAt(world, {
                x: from.x + (to.x - from.x) * ratio,
                y: from.y + (to.y - from.y) * ratio,
            }) !== 0
        )
            return false;
    }
    return true;
}

// Weighted grid search supplies a route sensor, not the selected action.
// Soft blocks/barrels are traversable at higher cost because a tank can shoot them.
export function waypoint(world: CombatWorld, from: Point, goal: Point): Point {
    const index = (p: Point) =>
        Math.max(
            0,
            Math.min(world.rows - 1, Math.floor(p.y / world.tileSize)),
        ) *
            world.columns +
        Math.max(
            0,
            Math.min(world.columns - 1, Math.floor(p.x / world.tileSize)),
        );
    const start = index(from),
        end = index(goal);
    if (start === end) return goal;
    const cost = new Float64Array(world.cells.length).fill(Infinity);
    const previous = new Int32Array(world.cells.length).fill(-1);
    const open = new Set([start]);
    cost[start] = 0;
    while (open.size) {
        let current = -1,
            best = Infinity;
        for (const cell of open) {
            if (cost[cell] < best) {
                best = cost[cell];
                current = cell;
            }
        }
        if (current === end) break;
        open.delete(current);
        const x = current % world.columns,
            y = Math.floor(current / world.columns);
        for (const [nx, ny] of [
            [x - 1, y],
            [x + 1, y],
            [x, y - 1],
            [x, y + 1],
        ]) {
            if (nx < 0 || ny < 0 || nx >= world.columns || ny >= world.rows)
                continue;
            const next = ny * world.columns + nx,
                kind = world.cells[next];
            if (kind === 2 || kind === 3) continue;
            const oily = world.oils.some(
                (o) =>
                    distance(o, {
                        x: (nx + 0.5) * world.tileSize,
                        y: (ny + 0.5) * world.tileSize,
                    }) < 48,
            );
            const candidate =
                cost[current] + (kind === 0 ? 1 : 4) + (oily ? 2 : 0);
            if (candidate >= cost[next]) continue;
            cost[next] = candidate;
            previous[next] = current;
            open.add(next);
        }
    }
    if (previous[end] === -1) return goal;
    let next = end;
    while (previous[next] !== start) next = previous[next];
    return {
        x: ((next % world.columns) + 0.5) * world.tileSize,
        y: (Math.floor(next / world.columns) + 0.5) * world.tileSize,
    };
}

export function observeCombat(world: CombatWorld, id: string): number[] {
    const tank = world.tanks.find((t) => t.id === id);
    if (!tank) throw new Error('Combat observation requires an active tank');
    const others = world.tanks
        .filter((t) => t.id !== id)
        .sort((a, b) => distance(tank, a) - distance(tank, b));
    const enemy = others[0] ?? tank;
    const heading = ((tank.angle + 90) * Math.PI) / 180;
    const enemyHeading = ((enemy.angle + 90) * Math.PI) / 180;
    const aim = Math.atan2(enemy.y - tank.y, enemy.x - tank.x) - heading;
    const ring = Math.max(0, Math.min(6, world.deathStep + 1));
    const margin = ring * world.tileSize + 32;
    const unsafe =
        tank.x < margin ||
        tank.y < margin ||
        tank.x > world.width - margin ||
        tank.y > world.height - margin;
    const center = { x: world.width / 2, y: world.height / 2 };
    const route = waypoint(world, tank, unsafe ? center : enemy);
    const routeAngle = Math.atan2(route.y - tank.y, route.x - tank.x) - heading;
    const rays = [
        0,
        -Math.PI / 4,
        Math.PI / 4,
        -Math.PI / 2,
        Math.PI / 2,
        Math.PI,
    ].map((a) => raycast(world, tank, heading + a));
    const bullet = world.bullets
        .filter((b) => b.ownerId !== id)
        .sort((a, b) => distance(tank, a) - distance(tank, b))[0];
    const oil = [...world.oils].sort(
        (a, b) => distance(tank, a) - distance(tank, b),
    )[0];
    const nearBarrel = world.cells.some(
        (kind, i) =>
            kind === 4 &&
            distance(enemy, {
                x: ((i % world.columns) + 0.5) * world.tileSize,
                y: (Math.floor(i / world.columns) + 0.5) * world.tileSize,
            }) < 160,
    );
    const observation = [
        Math.sin(heading),
        Math.cos(heading),
        (enemy.x - tank.x) / world.width,
        (enemy.y - tank.y) / world.height,
        Math.sin(enemyHeading),
        Math.cos(enemyHeading),
        enemy.vx / 150,
        enemy.vy / 150,
        Math.sin(aim),
        Math.cos(aim),
        +tank.canFire,
        tank.ammo,
        +tank.slow,
        distance(tank, enemy) / Math.hypot(world.width, world.height),
        Math.sin(routeAngle),
        Math.cos(routeAngle),
        +lineOfSight(world, tank, enemy),
        ...rays.map((r) => r.distance),
        bullet ? (bullet.x - tank.x) / world.width : 0,
        bullet ? (bullet.y - tank.y) / world.height : 0,
        bullet ? bullet.vx / 400 : 0,
        bullet ? bullet.vy / 400 : 0,
        oil ? (oil.x - tank.x) / world.width : 0,
        oil ? (oil.y - tank.y) / world.height : 0,
        (center.x - tank.x) / world.width,
        (center.y - tank.y) / world.height,
        +unsafe,
        +(rays[0].kind === 1 || rays[0].kind === 4),
        +nearBarrel,
        +tank.blocked,
        ((Math.floor(world.time / 100) +
            ['blue', 'red', 'green', 'dark'].indexOf(id) * 2) %
            7) /
            6,
    ].map(clamp);
    if (
        observation.length !== COMBAT_FEATURES.length ||
        !observation.every(Number.isFinite)
    )
        throw new Error('Invalid combat observation');
    return observation;
}

// This demonstrator is used only to collect labels and as a benchmark opponent.
// Released neural controllers never call it as a fallback.
export function demonstrationAction(s: readonly number[]): CombatAction {
    const heading = Math.atan2(s[0], s[1]);
    const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    const route = Math.atan2(s[14], s[15]);
    const aim = Math.atan2(s[8], s[9]);
    const rx = s[23] * 960,
        ry = s[24] * 960,
        vx = s[25] * 400,
        vy = s[26] * 400;
    const speedSquared = vx * vx + vy * vy;
    const arrival = speedSquared ? -(rx * vx + ry * vy) / speedSquared : -1;
    if (
        arrival > 0 &&
        arrival < 0.6 &&
        Math.hypot(rx + vx * arrival, ry + vy * arrival) < 38
    ) {
        const bulletAim = wrap(Math.atan2(ry, rx) - heading);
        if (s[10] && Math.abs(bulletAim) < 0.08) return 5;
        const separation = (direction: number) =>
            Math.hypot(
                rx +
                    vx * arrival -
                    Math.cos(heading) * 150 * arrival * direction,
                ry +
                    vy * arrival -
                    Math.sin(heading) * 150 * arrival * direction,
            );
        if (s[22] > 0.15 && separation(-1) > separation(1)) return 2;
        if (s[17] > 0.15) return 1;
    }
    if (s[10] && s[32] && Math.abs(route) < 0.25) return 5;
    if (s[10] && s[16] && Math.abs(aim) < 0.055 && s[35] < 0.55 && !s[31])
        return 5;
    if (Math.abs(route) > 0.055) return route > 0 ? 4 : 3;
    if (s[34] && s[17] < 0.12 && !s[32])
        return s[22] > 0.2 ? 2 : s[18] > s[19] ? 3 : 4;
    return 1;
}
