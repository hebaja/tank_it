/**
 * Tuning for CPU-controlled tanks. One difficulty level for now; a harder or
 * easier bot is a different set of these values.
 *
 * The server has its own copy of the bot for online matches, in
 * `backend/src/TankIt.Api/Simulation/Ai/`: change both (see `aiCases.test.ts`).
 */
export const AI_CONFIG = {
    /** How often a bot re-evaluates its situation (target, path, state). */
    thinkIntervalMs: 180,
    /** Minimum time between two shots of the same bot. */
    fireCooldownMs: 450,
    /** Random error added to the aim on every decision, in degrees (±). */
    aimErrorDeg: 4,
    /**
     * Largest sideways miss (px) at the target's distance that still counts
     * as "on target". Converted to an angle tolerance per shot.
     */
    aimSlackPx: 14,
    /** Never fire at targets further than this (px). */
    maxShootRangePx: 700,
    /** Angle (deg) below which the bot stops turning. */
    turnDeadbandDeg: 3,
    /** Drive only when the hull is within this angle (deg) of the waypoint. */
    driveToleranceDeg: 30,
    /** A waypoint counts as reached within this distance (px). */
    waypointReachPx: 10,
    /** Look this far ahead (ms) for incoming projectiles. */
    dodgeLookaheadMs: 700,
    /** An incoming projectile passing closer than this (px) is a threat. */
    dodgeRadiusPx: 34,
    /** Path cost of a tile that must be shot open (soft block or barrel). */
    blockCost: 6,
    /** Extra path cost of an oil tile. */
    oilCost: 4,
    /** Extra path cost of a tile next to the death wall's warned ring. */
    nearWallCost: 8,
    /** Barely moving this long while trying to drive means stuck. */
    stuckMs: 700,
    /** How long the unstuck manoeuvre (reverse + turn) lasts. */
    unstuckMs: 450,
    /** How far (in tiles of path) a reloading bot searches for cover. */
    coverSearchTiles: 8,
} as const;
