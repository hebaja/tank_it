import { AI_CONFIG } from '../config/ai';

export enum TileKind {
    Empty = 0,
    /** Destructible block: blocks movement and shots until shot open. */
    Soft = 1,
    /** Indestructible block. */
    Hard = 2,
    /** Barrel: like a soft block, but leaves oil when shot. */
    Barrel = 3,
    /** Exploded death wall tile. */
    Wall = 4,
}

export interface TileCoord {
    col: number;
    row: number;
}

export interface Point {
    x: number;
    y: number;
}

/**
 * Snapshot of the arena as a tile grid, used by bots for path finding and
 * line-of-sight checks. Pure data: built from the scene by the caller.
 */
export class NavGrid {
    readonly cols: number;
    readonly rows: number;
    readonly tileSize: number;
    private readonly kinds: TileKind[];
    private readonly oil: boolean[];
    /**
     * Current death wall step. Rings below it are walls, ring `step` is about
     * to explode. -1 before the first step.
     */
    readonly wallStep: number;
    /** Last ring the death wall warns about before its final step. */
    private readonly lastWarnedRing: number;

    constructor(
        cols: number,
        rows: number,
        tileSize: number,
        wallStep = -1,
        lastWarnedRing = Number.POSITIVE_INFINITY,
    ) {
        this.cols = cols;
        this.rows = rows;
        this.tileSize = tileSize;
        this.wallStep = wallStep;
        this.lastWarnedRing = lastWarnedRing;
        this.kinds = new Array(cols * rows).fill(TileKind.Empty);
        this.oil = new Array(cols * rows).fill(false);

        for (let row = 0; row < rows; row++)
            for (let col = 0; col < cols; col++)
                if (this.ring(col, row) < wallStep)
                    this.kinds[row * cols + col] = TileKind.Wall;
    }

    inBounds(col: number, row: number): boolean {
        return col >= 0 && row >= 0 && col < this.cols && row < this.rows;
    }

    kind(col: number, row: number): TileKind {
        if (!this.inBounds(col, row)) return TileKind.Hard;
        return this.kinds[row * this.cols + col];
    }

    setKind(col: number, row: number, kind: TileKind) {
        if (!this.inBounds(col, row)) return;
        // The death wall wins over anything that was there before.
        if (this.kinds[row * this.cols + col] === TileKind.Wall) return;
        this.kinds[row * this.cols + col] = kind;
    }

    setOil(col: number, row: number) {
        if (this.inBounds(col, row)) this.oil[row * this.cols + col] = true;
    }

    /** Distance of a tile from the arena edge: 0 = outermost ring. */
    ring(col: number, row: number): number {
        return Math.min(col, row, this.cols - 1 - col, this.rows - 1 - row);
    }

    /** True when the death wall will explode this tile at its next step. */
    isDoomed(col: number, row: number): boolean {
        if (this.wallStep < 0 || this.wallStep > this.lastWarnedRing)
            return false;
        return this.ring(col, row) <= this.wallStep;
    }

    /** Blocks tanks and projectiles. */
    isSolid(col: number, row: number): boolean {
        return this.kind(col, row) !== TileKind.Empty;
    }

    /** Can be opened by shooting it. */
    isShootable(col: number, row: number): boolean {
        const k = this.kind(col, row);
        return k === TileKind.Soft || k === TileKind.Barrel;
    }

    toTile(p: Point): TileCoord {
        return {
            col: Math.floor(p.x / this.tileSize),
            row: Math.floor(p.y / this.tileSize),
        };
    }

    center(t: TileCoord): Point {
        return {
            x: (t.col + 0.5) * this.tileSize,
            y: (t.row + 0.5) * this.tileSize,
        };
    }

    /**
     * Cost of entering a tile, or Infinity when impassable. Soft blocks and
     * barrels are passable at a cost: the bot shoots them open on the way.
     * Doomed tiles are impassable unless `allowDoomed` (used to escape them).
     */
    cost(col: number, row: number, allowDoomed = false): number {
        const k = this.kind(col, row);
        if (k === TileKind.Hard || k === TileKind.Wall) return Infinity;
        if (this.isDoomed(col, row) && !allowDoomed) return Infinity;

        let c = 1;
        if (k === TileKind.Soft || k === TileKind.Barrel)
            c += AI_CONFIG.blockCost;
        if (this.oil[row * this.cols + col]) c += AI_CONFIG.oilCost;
        if (this.wallStep >= 0 && this.ring(col, row) === this.wallStep + 1)
            c += AI_CONFIG.nearWallCost;
        return c;
    }

    /**
     * Cheapest 4-neighbour path from `from` to `to` (Dijkstra; the grid is
     * tiny). Excludes the start tile. Returns [] when unreachable or already
     * there.
     */
    findPath(from: TileCoord, to: TileCoord): TileCoord[] {
        const result = this.search(
            from,
            (c, r) => c === to.col && r === to.row,
            Infinity,
        );
        return result ?? [];
    }

    /**
     * Cheapest path to the nearest tile (by path cost) satisfying `goal`,
     * within `maxCost`. Returns null when none is found; [] when the start
     * tile itself satisfies it. `allowDoomed` lets the path cross tiles the
     * death wall is about to explode, to escape them.
     */
    findNearest(
        from: TileCoord,
        goal: (col: number, row: number) => boolean,
        maxCost = Infinity,
        allowDoomed = false,
    ): TileCoord[] | null {
        return this.search(from, goal, maxCost, allowDoomed);
    }

    private search(
        from: TileCoord,
        goal: (col: number, row: number) => boolean,
        maxCost: number,
        allowDoomed = false,
    ): TileCoord[] | null {
        if (!this.inBounds(from.col, from.row)) return null;
        if (goal(from.col, from.row)) return [];

        const n = this.cols * this.rows;
        const dist = new Array<number>(n).fill(Infinity);
        const prev = new Array<number>(n).fill(-1);
        const done = new Array<boolean>(n).fill(false);
        const start = from.row * this.cols + from.col;
        dist[start] = 0;

        for (;;) {
            let u = -1;
            for (let i = 0; i < n; i++)
                if (
                    !done[i] &&
                    dist[i] < Infinity &&
                    (u < 0 || dist[i] < dist[u])
                )
                    u = i;
            if (u < 0 || dist[u] > maxCost) return null;

            const col = u % this.cols;
            const row = Math.floor(u / this.cols);
            if (u !== start && goal(col, row)) return this.unwind(prev, u);
            done[u] = true;

            for (const [dc, dr] of NEIGHBOURS) {
                const nc = col + dc;
                const nr = row + dr;
                if (!this.inBounds(nc, nr)) continue;
                const v = nr * this.cols + nc;
                if (done[v]) continue;
                const alt = dist[u] + this.cost(nc, nr, allowDoomed);
                if (alt < dist[v]) {
                    dist[v] = alt;
                    prev[v] = u;
                }
            }
        }
    }

    private unwind(prev: number[], end: number): TileCoord[] {
        const path: TileCoord[] = [];
        for (let i = end; prev[i] !== -1; i = prev[i])
            path.push({ col: i % this.cols, row: Math.floor(i / this.cols) });
        return path.reverse();
    }

    /**
     * True when a projectile flying from `a` to `b` would not hit a solid
     * tile. Samples the segment every few pixels, which is plenty for 64 px
     * tiles.
     */
    hasLineOfSight(a: Point, b: Point): boolean {
        return this.firstBlocker(a, b) === null;
    }

    /** First solid tile on the segment from `a` to `b`, or null. */
    firstBlocker(a: Point, b: Point): TileCoord | null {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy);
        const steps = Math.max(1, Math.ceil(len / 6));
        for (let i = 1; i < steps; i++) {
            const t = this.toTile({
                x: a.x + (dx * i) / steps,
                y: a.y + (dy * i) / steps,
            });
            if (this.isSolid(t.col, t.row)) return t;
        }
        return null;
    }
}

const NEIGHBOURS: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
];
