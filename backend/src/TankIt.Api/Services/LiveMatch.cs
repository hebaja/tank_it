using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Simulation;
using TankIt.Api.Simulation.Ai;

namespace TankIt.Api.Services;

/// <summary>
/// One running online match: the simulation, the inputs waiting to be played and
/// the players in the room. Hub calls and the match loop use it from different
/// threads, so every member takes the lock.
/// </summary>
public sealed class LiveMatch
{
    /// <summary>One snapshot every 2 ticks is 30 per second.</summary>
    public const int TicksPerSnapshot = 2;

    /// <summary>
    /// Inputs of one tank that may wait (100 ms). More than that arrive together
    /// after a network hiccup; playing them all would leave the tank late forever.
    /// </summary>
    public const int MaxWaitingInputs = 6;

    private readonly Lock _gate = new();
    private readonly MatchSimulation _simulation;
    private readonly Dictionary<string, InputQueue> _inputs;
    private readonly Dictionary<string, AiController> _bots;
    private readonly HashSet<string> _present;
    private readonly HashSet<string> _loading;
    private readonly TaskCompletionSource _loaded = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private readonly List<MatchEvent> _unsentEvents = [];

    /// <param name="matchId">Id of the match in the database.</param>
    /// <param name="simulation">The match, not started yet.</param>
    /// <param name="players">Colors of the tanks driven by people. Bots drive the others.</param>
    /// <param name="present">Those of them that are connected now.</param>
    public LiveMatch(
        Guid matchId,
        MatchSimulation simulation,
        IEnumerable<string> players,
        IEnumerable<string> present)
    {
        MatchId = matchId;
        _simulation = simulation;
        _inputs = players.ToDictionary(color => color, _ => new InputQueue());
        var world = new SimulationAiWorld(simulation);
        _bots = simulation.Tanks
            .Where(tank => !_inputs.ContainsKey(tank.Color))
            .ToDictionary(tank => tank.Color, _ => new AiController(world, Random.Shared.NextDouble));
        _present = [.. present.Where(_inputs.ContainsKey)];
        _loading = [.. _present];
        CheckLoaded();
    }

    public Guid MatchId { get; }

    /// <summary>Completes when nobody's page is still loading.</summary>
    public Task Loaded => _loaded.Task;

    public void MarkLoaded(string color)
    {
        lock (_gate)
        {
            _loading.Remove(color);
            CheckLoaded();
        }
    }

    /// <summary>A player's page connected, for the first time or again.</summary>
    public OnlineMatchDto Join(string color)
    {
        lock (_gate)
        {
            if (_inputs.ContainsKey(color))
            {
                _present.Add(color);
                // A reloaded page numbers its inputs from the start again.
                _inputs[color] = new InputQueue();
            }

            return new OnlineMatchDto
            {
                DestroyedBlocks = [.. _simulation.DestroyedBlocks
                    .Select(tile => new DestroyedTileDto { TileX = tile.X, TileY = tile.Y })],
                DestroyedBarrels = [.. _simulation.Barrels
                    .Where(barrel => barrel.DestroyedAt is not null)
                    .Select(barrel => barrel.Index)],
                Snapshot = Snapshot([]),
            };
        }
    }

    /// <summary>
    /// A player left for good, so the tank is destroyed. Once no player is left,
    /// so are the bots: nobody would see them finish the match.
    /// </summary>
    public void Leave(string color)
    {
        lock (_gate)
        {
            _present.Remove(color);
            _simulation.RemoveTank(color);
            if (_present.Count == 0)
                foreach (var tank in _simulation.Tanks)
                    _simulation.RemoveTank(tank.Color);

            _loading.Remove(color);
            CheckLoaded();
        }
    }

    public void AddInputs(string color, IEnumerable<TankInputDto> inputs)
    {
        lock (_gate)
        {
            // Before the first tick, others may still be loading.
            if (_simulation.Tick == 0 || !_inputs.TryGetValue(color, out var queue))
                return;

            foreach (var input in inputs)
                queue.Add(input);
        }
    }

    /// <summary>Plays one tick.</summary>
    /// <returns>Tanks destroyed in it, and the snapshot to send, if one is due.</returns>
    public (TankDestroyed[] Deaths, MatchSnapshotDto? Snapshot) Advance()
    {
        lock (_gate)
        {
            var inputs = _inputs.ToDictionary(tank => tank.Key, tank => tank.Value.Next());
            foreach (var tank in _simulation.Tanks.Where(tank => tank.IsAlive))
                if (_bots.TryGetValue(tank.Color, out var bot))
                    inputs[tank.Color] = bot.Think(tank);
            _unsentEvents.AddRange(_simulation.Step(inputs));

            // Never hold back a death: it may end the match, and players must
            // see it before the result.
            TankDestroyed[] deaths = [.. _unsentEvents.OfType<TankDestroyed>()];
            if (deaths.Length == 0 && _simulation.Tick % TicksPerSnapshot != 0)
                return ([], null);

            var snapshot = Snapshot([.. _unsentEvents]);
            _unsentEvents.Clear();
            return (deaths, snapshot);
        }
    }

    private void CheckLoaded()
    {
        if (_loading.Count == 0)
            _loaded.TrySetResult();
    }

    private MatchSnapshotDto Snapshot(MatchEvent[] events) => new()
    {
        MatchId = MatchId,
        Tick = _simulation.Tick,
        WallStep = _simulation.WallStep,
        Tanks = [.. _simulation.Tanks.Select(tank => new SnapshotTankDto
        {
            Color = tank.Color,
            X = Math.Round(tank.X, 2),
            Y = Math.Round(tank.Y, 2),
            Angle = tank.Angle,
            IsAlive = tank.IsAlive,
            Ammo = tank.Ammo,
            ReloadTicksLeft = tank.ReloadTicksLeft,
            LastInput = _inputs.TryGetValue(tank.Color, out var queue) ? queue.LastPlayed : 0,
        })],
        Bullets = [.. _simulation.Bullets.Select(bullet => new SnapshotBulletDto
        {
            Id = bullet.Id,
            Color = bullet.Color,
            X = Math.Round(bullet.X, 2),
            Y = Math.Round(bullet.Y, 2),
            Angle = bullet.Angle,
        })],
        Events = events,
    };

    /// <summary>
    /// Inputs of one tank, played one per tick. The tank stands still when none
    /// has arrived, instead of guessing: that way it always follows the exact
    /// path its player saw, only later.
    /// </summary>
    private sealed class InputQueue
    {
        private readonly Queue<TankInputDto> _waiting = [];
        private bool _skippedShot;
        private int _fewestWaiting = int.MaxValue;
        private int _ticksWatched;

        public int LastPlayed { get; private set; }

        public void Add(TankInputDto input)
        {
            _waiting.Enqueue(input);
            if (_waiting.Count > MaxWaitingInputs)
                Skip();
        }

        public TankInput Next()
        {
            if (!_waiting.TryDequeue(out var input))
                return default;

            var fire = input.Fire || _skippedShot;
            _skippedShot = false;
            LastPlayed = input.Seq;
            SkipOneIfAlwaysWaiting();
            // The page may send anything: a turn of 100 must not turn 100 times faster.
            return new TankInput(Math.Sign(input.Turn), Math.Sign(input.Drive), fire);
        }

        // Every hiccup of the network leaves one more input waiting. When the
        // queue was never empty for a whole second, that wait is only delay.
        private void SkipOneIfAlwaysWaiting()
        {
            _fewestWaiting = Math.Min(_fewestWaiting, _waiting.Count);
            if (++_ticksWatched < MatchRules.TicksPerSecond)
                return;

            if (_fewestWaiting > 0)
                Skip();
            _fewestWaiting = int.MaxValue;
            _ticksWatched = 0;
        }

        private void Skip() => _skippedShot |= _waiting.Dequeue().Fire;
    }
}
