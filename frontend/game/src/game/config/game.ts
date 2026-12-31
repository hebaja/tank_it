/**
 * Rules of the match in the browser. The server has its own copy for online
 * play in `backend/src/TankIt.Api/Simulation/MatchRules.cs`: change both.
 */
export const GAME_CONFIG = {
    depth: {
        background: 0,
        blocks: 10,
        dangerLayer: 20,
        projectile: 5,
        tank: 30,
        spark: 31,
        explosion: 100,
    },

    tank: {
        speed: 150,
        speedSlow: 50,
        turnSpeed: 2,
        turnSpeedSlow: 1,
    },

    projectile: {
        speed: 400,
    },

    barrel: {
        count: 10,
    },

    deathWall: {
        firstStepMs: 25_000,
        stepIntervalMs: 10_000,
        /** Rings that explode; must match DeathWallTimer on the backend. */
        lastStep: 6,
    },

    timing: {
        /** Wait after the second-to-last death before the match is over. */
        settlementGrace: 1500,
        oilSpawnDelay: 400,
        sparkLifetime: 100,
        matchEndOverlayDelay: 1000,
    },

    music: {
        volume: 0.3,
    },

    sfx: {
        volume: 0.4,
    },
};
