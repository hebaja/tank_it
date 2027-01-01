# Tank It! — Backend

ASP.NET Core (C#) API + SignalR hub + EF Core / Postgres. Picked over Spring Boot and Rails
specifically for SignalR's built-in real-time groups, reconnection, and transport fallback —
see `docs/GDD.md` §4.3 for the full justification.

## Status

Buildable and runnable (.NET 10 SDK). First run from the repo root:

```bash
make up           # db boots empty, backend auto-applies EF Core migrations on boot
curl localhost:8080/health
```

Manual migration control (db container must be up):

```bash
cd backend
dotnet --version          # 10.x; global.json pins 10.0.111 with rollForward latestMajor
dotnet restore && dotnet build
cd .. && make db-migrate              # apply pending migrations
make db-migration-add name=AddFoo     # scaffold a new migration
dotnet run --project backend/src/TankIt.Api   # local run vs localhost Postgres
```

Migrations in `src/TankIt.Api/Migrations/` are the schema source of truth —
`db/init/schema.sql` is a frozen reference baseline (no longer mounted by
docker-compose). Keep `docs/database-schema.md` in sync with what the
migrations produce. The API also calls `Database.Migrate()` on boot, so fresh
`make up` deployments self-heal; `make db-migrate` remains for explicit runs.

`Program.cs` chains `.UseSnakeCaseNamingConvention()` (via the `EFCore.NamingConventions`
package) specifically so migrations emit `snake_case` columns/tables matching
`db/init/schema.sql`'s naming — without it, EF Core's default is PascalCase and the two would
silently diverge the moment migrations run against a schema.sql-bootstrapped database.

## Deployment

Production runs this same ASP.NET Core app in one container that also serves the landing and
game builds. Heroku uses the `container` stack, Heroku Postgres, and a single web dyno;
migrations run on boot via `Database.Migrate()`. See
[`docs/deployment-heroku.md`](../docs/deployment-heroku.md) for first-time setup, config vars,
redeploys, rollback, and troubleshooting.

## Structure

```
backend/
├── TankIt.sln
└── src/
    └── TankIt.Api/
        ├── Program.cs           entry point: DI, EF Core, SignalR, CORS, routes
        ├── appsettings*.json    config (connection string, frontend CORS origin)
        ├── Hubs/GameHub.cs      SignalR contract for lobby + in-match sync (stub)
        ├── Data/AppDbContext.cs EF Core DbContext, mirrors docs/database-schema.md
        ├── Models/              entity classes (User, Match, MatchParticipant,
        │                        Championship, ChampionshipParticipant, ...)
        ├── Services/MapService.cs  loads the arena (walls, spawn points) with DotTiled from
        │                        the game's own `tanks_map.json`, embedded at build time
        ├── Simulation/          the match rules for online play: movement, shots, oil and
        │                        death wall at 60 ticks per second, with no network code
        │                        (`Ai/` has the CPU tanks, a copy of the game's bot)
        ├── Services/MatchLoopService.cs  plays those matches in real time, one loop per
        │                        room (off by default, see "Matches played by the server")
        ├── Controllers/         REST endpoints (Auth, Health, Championship; more as
        │                        features land)
        └── Dockerfile
```

## Matches played by the server

Today the players' browsers move the tanks and report the hits. The replacement is ready on the
server but the game does not use it yet, so it is off by default. To turn it on, set
`ServerMatches:Enabled` (environment variable `ServerMatches__Enabled=true`). Online matches in the
current game do not work with it on.

1. `StartMatch` creates the match and waits for `PlayerLoaded(roomId, matchId)` from every connected
   player, for 10 seconds at most.
2. Each page calls `SendInputs(roomId, inputs)` with the keys held during each of its ticks (60 per
   second). The server plays one input per tick. A tank with no input waiting stands still. Bots
   are played by the server.
3. The server sends `MatchSnapshot` 30 times per second: tanks, bullets, death wall step, and the
   events since the previous one (shots, hits, broken blocks and barrels, deaths). Each tank carries
   the `seq` of its last input played.
4. A page that joins or reconnects gets the match as it is in `RoomJoinedDto.OnlineMatch`.
5. `MatchEnded` brings the result, with the same scoring and tie rules as before.

With 20 rooms of 4 players (80 WebSocket connections), the server used about 60 to 70% of one
desktop CPU core.

## Real-time contract (GameHub)

`/hubs/game` — one SignalR group per room (`JoinRoom`/`LeaveRoom` are stubbed). The
authoritative game state (tank positions, fire events, hit resolution) lives server-side once
online multiplayer is implemented; the Phaser client in `frontend/game/` becomes a renderer
that reconciles server state rather than owning simulation truth. See the TODOs in
`Hubs/GameHub.cs` for the methods still to add, and the "Multiplayer integration notes" section
of `frontend/game/README.md` for the client side of this contract.

## Auth

`Controllers/AuthController.cs` serves password auth (ASP.NET Identity password hashing + the
existing JWT/refresh-token flow) and remote OAuth (Google/GitHub/42) per the Remote Auth
buffer module.

- `GET /api/auth/{google|github|42}` starts a provider challenge. Google uses
  `AddGoogle`; GitHub and 42 use `AddOAuth`. Google/GitHub enable PKCE.
- The provider callback lands in a short-lived `External` cookie scheme, never in the app
  JWT. `GET /api/auth/external/complete` normalizes the identity, finds or creates the user,
  and redirects to the SPA with a 256-bit single-use code.
- `POST /api/auth/exchange` atomically consumes that code (SHA-256 hash stored in
  `oauth_login_tickets`) and returns the normal JWT pair.
- `POST /api/auth/link/{provider}` (authenticated) starts an explicit account-link flow.

Credentials live under `Authentication:{Google|GitHub|42}:{ClientId|ClientSecret}` (env vars
`Authentication__Google__ClientId`, etc.) and `Frontend:Url`. Without provider credentials
the API still starts and password auth keeps working; only that provider's start endpoint
returns 503. Register these callbacks with the providers (local Docker is HTTP):
`http://localhost:8080/signin-google`, `http://localhost:8080/signin-github`,
`http://localhost:8080/signin-42`. In production use the public HTTPS API origin.

## Championships

Stubbed in `Controllers/ChampionshipController.cs`: create/start a championship, run the next
match in the series, and compute standings (points/kills/matches-won) after each match to check
the FT-N win condition and, if needed, the tie-break cascade. The full rules — target score by
roster size, the generalized scoring formula, and why the tie-break order is kills → matches
won → head-to-head → sudden-death decider (not a naive "shared match points" comparison, which
is a no-op for a fixed-roster series) — are in `docs/GDD.md` §6 and `docs/database-schema.md`.

## Local Postgres without Docker

If you'd rather not run the full `docker-compose` stack while iterating on the API alone:

```bash
docker run --name tankit-db -e POSTGRES_USER=tankit -e POSTGRES_PASSWORD=tankit_dev \
  -e POSTGRES_DB=tankit -p 5432:5432 -d postgres:16
```

Matches the connection string already in `appsettings.Development.json`.
