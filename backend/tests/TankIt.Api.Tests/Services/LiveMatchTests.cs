using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Services;
using TankIt.Api.Simulation;

namespace TankIt.Api.Tests.Services;

public sealed class LiveMatchTests
{
    private static readonly TankInputDto Forward = new() { Drive = 1 };

    [Fact]
    public void Loaded_CompletesWithTheLastPage()
    {
        var live = Match(["blue", "red", "green"], present: ["blue", "red"]);

        live.MarkLoaded("blue");
        Assert.False(live.Loaded.IsCompleted);
        live.MarkLoaded("red");

        Assert.True(live.Loaded.IsCompleted);
    }

    [Fact]
    public void Loaded_DoesNotWaitForAPlayerWhoLeft()
    {
        var live = Match(["blue", "red"]);
        live.MarkLoaded("blue");

        live.Leave("red");

        Assert.True(live.Loaded.IsCompleted);
        Assert.Equal([new TankDestroyed("red", null)], live.Advance().Deaths);
    }

    [Fact]
    public void Inputs_ArePlayedOnePerTickAndTheTankWaitsWhenThereIsNone()
    {
        var live = Match(["blue", "red"]);
        var start = Advance(live);

        live.AddInputs("blue", [Forward with { Seq = 7 }, Forward with { Seq = 8 }]);

        Assert.Equal((7, 2.5), Moved(start, Advance(live)));
        Assert.Equal((8, 5), Moved(start, Advance(live)));
        Assert.Equal((8, 5), Moved(start, Advance(live)));
    }

    [Fact]
    public void Inputs_OlderThanTheLimitAreSkippedButNotTheirShot()
    {
        var live = Match(["blue", "red"]);
        var start = Advance(live);

        live.AddInputs("blue", Enumerable.Range(1, LiveMatch.MaxWaitingInputs + 4)
            .Select(seq => Forward with { Seq = seq, Fire = seq == 2 }));
        var next = Advance(live);

        Assert.Equal((5, 2.5), Moved(start, next));
        Assert.Equal("blue", Assert.Single(next.Bullets).Color);
        for (var i = 0; i < 20; i++)
            next = Advance(live);
        Assert.Equal((10, LiveMatch.MaxWaitingInputs * 2.5), Moved(start, next));
        Assert.Single(next.Bullets);
    }

    [Fact]
    public void Inputs_StopWaitingOnceTheNetworkIsSteadyAgain()
    {
        var live = Match(["blue", "red"]);
        Advance(live);
        // Three inputs arrive together, and then one per tick.
        live.AddInputs("blue", [new() { Seq = 1 }, new() { Seq = 2 }, new() { Seq = 3 }]);
        var delays = new List<int>();
        for (var seq = 4; seq < 4 + 5 * 60; seq++)
        {
            delays.Add(seq - 1 - Tank(Advance(live), "blue").LastInput);
            live.AddInputs("blue", [new() { Seq = seq }]);
        }

        Assert.Equal(2, delays[0]);
        Assert.Equal(0, delays[^1]);
    }

    [Fact]
    public void Inputs_CannotMakeATankFasterOrMoveAnother()
    {
        var live = Match(["blue"], bots: ["red"]);
        var start = Advance(live);

        live.AddInputs("blue", [new TankInputDto { Seq = 1, Drive = 100, Turn = -100 }]);
        live.AddInputs("red", [Forward with { Seq = 1 }]);
        var next = Advance(live);

        var (blue, red) = (Tank(next, "blue"), Tank(next, "red"));
        Assert.Equal(-3, blue.Angle - Tank(start, "blue").Angle);
        Assert.Equal(2.5, Math.Sqrt(Math.Pow(blue.X - 300, 2) + Math.Pow(blue.Y - 300, 2)), 1);
        Assert.Equal((Tank(start, "red").X, Tank(start, "red").Y, 0), (red.X, red.Y, red.LastInput));
    }

    [Fact]
    public void Inputs_SentBeforeTheMatchStartsAreIgnored()
    {
        var live = Match(["blue", "red"]);

        live.AddInputs("blue", [Forward with { Seq = 1 }]);

        Assert.Equal(0, Tank(Advance(live), "blue").LastInput);
    }

    [Fact]
    public void Snapshot_ComesEverySecondTickWithTheEventsOfBoth()
    {
        var live = Match(["blue", "red"]);
        Assert.Null(live.Advance().Snapshot);
        Assert.Equal(2, live.Advance().Snapshot!.Tick);

        live.AddInputs("blue", [new TankInputDto { Seq = 1, Fire = true }]);
        Assert.Null(live.Advance().Snapshot);
        var snapshot = live.Advance().Snapshot!;

        Assert.Equal([new BulletFired(0, "blue")], snapshot.Events);
        live.Advance();
        Assert.Empty(live.Advance().Snapshot!.Events);
    }

    [Fact]
    public void Snapshot_ComesAtOnceWhenATankDies()
    {
        var live = Match(["blue", "red", "green"]);
        live.Leave("red");

        var (deaths, snapshot) = live.Advance();

        Assert.Equal([new TankDestroyed("red", null)], deaths);
        Assert.Equal(1, snapshot!.Tick);
        Assert.False(Tank(snapshot, "red").IsAlive);
        Assert.Empty(live.Advance().Deaths);
    }

    [Fact]
    public void Join_ReturnsTheArenaAsItIsAndRestartsTheInputNumbers()
    {
        // Blue aims at the barrel, and the block is right behind it.
        var live = Match(["blue", "red"], barrels: [(4, 6)], blocks: [(4, 9)]);
        Assert.Empty(live.Join("blue").DestroyedBlocks);
        Advance(live);
        live.AddInputs("blue", [new TankInputDto { Seq = 50, Fire = true }]);
        for (var i = 0; i < 60; i++)
            Advance(live);
        Assert.Equal([0], live.Join("red").DestroyedBarrels);
        live.AddInputs("blue", [new TankInputDto { Seq = 51, Fire = true }]);
        for (var i = 0; i < 60; i++)
            Advance(live);

        var match = live.Join("blue");

        Assert.Equal([(4, 9)], match.DestroyedBlocks.Select(tile => (tile.TileX, tile.TileY)));
        Assert.Equal(0, Tank(match.Snapshot, "blue").LastInput);
        Assert.Equal(3, Tank(match.Snapshot, "blue").Ammo);
    }

    [Fact]
    public void Bot_DrivesAndShootsOnItsOwn()
    {
        // Red starts with its side to blue, who never moves.
        var live = Match(["blue"], bots: ["red"]);

        var ticks = 0;
        MatchSnapshotDto snapshot;
        do
            snapshot = Advance(live);
        while (Tank(snapshot, "blue").IsAlive && ++ticks < 30 * MatchRules.TicksPerSecond);

        Assert.False(Tank(snapshot, "blue").IsAlive);
        Assert.True(Tank(snapshot, "red").IsAlive);
    }

    [Fact]
    public void Leave_EndsTheMatchOfTheBotsWithTheLastPlayer()
    {
        var live = Match(["blue", "red"], bots: ["green"]);

        live.Leave("blue");
        Assert.Equal(["blue"], live.Advance().Deaths.Select(death => death.Color));
        live.Leave("red");

        Assert.Equal(["green", "red"], live.Advance().Deaths.Select(death => death.Color).Order());
    }

    // ---- helpers ---------------------------------------------------------

    /// <summary>Open arena; blue is at (300, 300), aims down and has room to drive.</summary>
    private static LiveMatch Match(
        string[] players,
        string[]? present = null,
        string[]? bots = null,
        (int X, int Y)[]? barrels = null,
        (int X, int Y)[]? blocks = null)
    {
        var blockTiles = new bool[15, 15];
        foreach (var (x, y) in blocks ?? [])
            blockTiles[x, y] = true;
        var arena = new ArenaMap(15, 15, 64, blockTiles, new bool[15, 15], new Dictionary<string, TankSpawn>
        {
            ["blue"] = new(300, 300, 0),
            ["red"] = new(800, 300, 0),
            ["green"] = new(800, 600, 0),
        });
        return new LiveMatch(
            Guid.NewGuid(),
            new MatchSimulation(arena, [.. players, .. bots ?? []], barrels ?? []),
            players,
            present ?? players);
    }

    /// <summary>Plays one tick and returns the state after it, snapshot due or not.</summary>
    private static MatchSnapshotDto Advance(LiveMatch live)
    {
        live.Advance();
        return live.Join("nobody").Snapshot;
    }

    private static SnapshotTankDto Tank(MatchSnapshotDto snapshot, string color) =>
        snapshot.Tanks.Single(tank => tank.Color == color);

    private static (int LastInput, double Distance) Moved(MatchSnapshotDto from, MatchSnapshotDto to) =>
        (Tank(to, "blue").LastInput, Tank(to, "blue").Y - Tank(from, "blue").Y);
}
