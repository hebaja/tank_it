# Tank It! — Game Core

The Phaser game engine: tank movement/aiming, projectiles, destructible terrain,
ammo, the shrinking map, SignalR synchronization and CPU-controlled opponents.
Built with Vite + TypeScript.

This package mounts into `#game-container`. The React lobby in `frontend/app/`
opens the standalone game with a one-use authentication ticket.

## Requirements

[Node.js](https://nodejs.org) and [`yarn`](https://classic.yarnpkg.com/).

## Commands

| Command                               | Description                                                        |
| ------------------------------------- | ------------------------------------------------------------------ |
| `yarn install`                        | Install dependencies                                               |
| `yarn dev`                            | Launch a dev server at `http://localhost:8080`                     |
| `yarn build`                          | Production build into `dist/`                                      |
| `yarn typecheck`                      | Check TypeScript without emitting files                            |
| `yarn dev-nolog` / `yarn build-nolog` | Same as above without Phaser's anonymous usage ping (see `log.js`) |

Shared quality commands run from the repository root: `yarn lint:game` checks this package,
and `yarn format:check` verifies formatting across both frontends. `yarn format` applies it.

## Structure

| Path                | Description                                         |
| ------------------- | --------------------------------------------------- |
| `index.html`        | Standalone dev harness for the game canvas.         |
| `public/assets`     | Sprites, tilemaps, fonts.                           |
| `src/main.ts`       | Bootstraps the game into `#game-container`.         |
| `src/game/main.ts`  | Phaser game config + entry point.                   |
| `src/game/scenes`   | Phaser scenes (`Game.ts` is the match scene).       |
| `src/game/objects`  | `Tank`, `Projectile`, `Barrel`, `Oil`, `AmmoGauge`. |
| `src/game/managers` | `ExplosionManager` and other cross-cutting systems. |
| `src/game/config`   | Static config: colors, layout constants.            |

## Docker (with hot reload)

The game can be run through Docker Compose with automatic hot reload. From the repo root:

```bash
docker compose --profile dev up
```

This starts the database, backend, and the Vite dev server. The source code is mounted as a
volume, so changes to `src/` are detected instantly and trigger a hot reload in the browser.

The dev server is accessible at `http://localhost:5173`.

## Status

Online matches support 2–4 participants, destructible terrain, oil and the shrinking
arena. In a lobby, use **Add Red/Green/Dark AI** (any free color), then Start Game.
The human keeps WASD/arrows + Space. Bot participants occupy real match seats.

CPU tanks follow the same hand-written rules in Local Play and in online rooms:
`src/game/ai/AiController.ts` decides (flee, dodge, cover, attack, hunt), `NavGrid.ts`
finds paths, and `src/game/config/ai.ts` holds the difficulty settings.

## Simulating a slow connection

On the dev server, add `?netDelay=150` to the lobby URL
(`http://localhost:3000/lobby?netDelay=150`) or to the game URL to add 150 ms of ping
to that browser's match connection: half on what it sends, half on what it receives.
Two browsers that both use it see each other's actions 150 ms late. Use two windows
that are both visible, because browsers slow down timers in hidden tabs. Production
builds ignore the parameter.

## Neural practice mode and training

Matches no longer use the neural bots; only the practice and training pages do.
The full-game model is `combat-v2`: 36 sensors → 64 → 64 → 6 action values.
Inference runs in the browser using `public/models/combat-v2.json`; practice
does not require a Python server. A route planner supplies a navigation sensor;
the neural network selects actions. There is no hidden scripted fallback.
If model loading/parity verification fails, bots stop and an English error is shown.

For an offline arena, open `?practice=1&players=4` on the game URL (`players=2`
and `players=3` also work). One color is human-controlled and the others use the
model. Press R for a fresh round. This mode does not use the backend or a login.

Training is separate: Python/PyTorch controls `FullArenaScene`, measures rewards,
updates a replay buffer and exports trusted checkpoints. The original six-input
stationary-target experiment remains available via `?training=1`; its checkpoints
are not compatible with full combat. Detailed commands, results, limitations and
the per-file/function study guide are in
[`AI_TRAINING_IMPLEMENTATION.md`](../../docs/AI_TRAINING_IMPLEMENTATION.md).

## Multiplayer integration notes (for whoever picks this up)

The match scene (`Game.ts`) simulates locally and relays movement/combat events
through `GameHub`. Bot execution is assigned to exactly one registered game
connection per room; the server rejects bot movement/shots from non-owners and
transfers the lease on disconnect. This is not server-authoritative physics or
a complete anticheat system. See `backend/README.md` for the hub contract.
