using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.Time.Testing;
using TankIt.Api.Hubs;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Services;
using TankIt.Api.Simulation;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Services;

/// <summary>Matches played by the server, started and followed through the hub.</summary>
public sealed class MatchLoopServiceTests : IDisposable
{
    private const string Room = HubFixture.DefaultRoomId;

    private readonly FakeTimeProvider _clock = new();
    private readonly HubFixture _fixture;
    private GameHub _red = null!;
    private RoomJoinedDto _joined = null!;

    public MatchLoopServiceTests() => _fixture = new HubFixture(
        settlementOptions: new MatchSettlementOptions(),
        time: _clock,
        serverMatches: true);

    public void Dispose() => _fixture.MatchLoops.Dispose();

    [Fact]
    public async Task Match_StartsWhenEveryPageHasLoaded()
    {
        var match = await StartMatchAsync();
        _fixture.Hub.PlayerLoaded(Room, match.MatchId);
        _red.PlayerLoaded(Room, Guid.NewGuid());
        await AdvanceAsync(TimeSpan.FromSeconds(1));
        Assert.Empty(_fixture.Captured.Snapshots);

        _red.PlayerLoaded(Room, match.MatchId);

        await PlayUntilAsync(() => !_fixture.Captured.Snapshots.IsEmpty);
    }

    [Fact]
    public async Task Match_StartsAfterTenSecondsWithoutTheSlowPages()
    {
        await StartMatchAsync();

        await AdvanceAsync(MatchLoopService.LoadTimeout - TimeSpan.FromMilliseconds(1));
        Assert.Empty(_fixture.Captured.Snapshots);

        await PlayUntilAsync(() => !_fixture.Captured.Snapshots.IsEmpty);
    }

    [Fact]
    public async Task Match_Plays60TicksAndSends30SnapshotsPerSecond()
    {
        await StartLoadedMatchAsync();
        await PlayUntilAsync(() => LastTick() >= 10);
        var (tick, snapshots, start) = (LastTick(), _fixture.Captured.Snapshots.Count, _clock.GetUtcNow());

        await PlayUntilAsync(() => LastTick() >= tick + 120);

        Assert.InRange((_clock.GetUtcNow() - start).TotalSeconds, 1.9, 2.1);
        Assert.Equal((LastTick() - tick) / 2, _fixture.Captured.Snapshots.Count - snapshots);
    }

    [Fact]
    public async Task Match_DoesNotRushAfterAStallOfTheServer()
    {
        await StartLoadedMatchAsync();
        await PlayUntilAsync(() => LastTick() >= 10);
        var tick = LastTick();

        _clock.Advance(TimeSpan.FromSeconds(20));
        await WaitAsync(() => LastTick() > tick);
        await Task.Delay(50);

        Assert.InRange(LastTick() - tick, 1, 16);
    }

    [Fact]
    public async Task DeathWall_KillsIdleTanksTogetherAndTheMatchIsATie()
    {
        await StartLoadedMatchAsync();

        await PlayUntilAsync(() => _fixture.Captured.MatchEnds.Count > 0);

        var end = Assert.Single(_fixture.Captured.MatchEnds);
        Assert.Null(end.MatchWinnerId);
        Assert.All(end.TanksScore, score => Assert.Equal(((short?)1, (short?)0), (score.Score, score.Placement)));
        var last = _fixture.Captured.Snapshots.Last();
        Assert.Equal(1, last.WallStep);
        Assert.Equal(2, last.Events.OfType<TankDestroyed>().Count());
        // Only the snapshots tell what happens: the old messages stay silent.
        Assert.Empty(_fixture.Captured.DeathWallSteps);
        Assert.Empty(_fixture.Captured.TankDestroys);
        await PlayUntilAsync(() => !_fixture.MatchLoops.IsRunning(Room));
    }

    [Fact]
    public async Task LeavingPlayer_LosesAndTheOtherWinsAfterTheTieWindow()
    {
        await StartLoadedMatchAsync();
        await PlayUntilAsync(() => LastTick() >= 10);

        await _red.LeaveRoom(Room, null);
        await PlayUntilAsync(() => _fixture.Captured.Snapshots.Last().Tanks.Any(tank => !tank.IsAlive));
        var tick = LastTick();
        Assert.Empty(_fixture.Captured.MatchEnds);
        await PlayUntilAsync(() => _fixture.Captured.MatchEnds.Count > 0);

        // The match goes on until the result: a bullet in the air may still hit.
        Assert.InRange(LastTick() - tick, 80, 100);
        var end = _fixture.Captured.MatchEnds.Single();
        Assert.Equal("blue", end.TanksScore.Single(score => score.IsMatchWinner).Color);
        await PlayUntilAsync(() => !_fixture.MatchLoops.IsRunning(Room));
    }

    [Fact]
    public async Task NextMatch_StartsOnlyAfterTheRunningOneEnds()
    {
        await StartLoadedMatchAsync();
        var championshipId = _joined.ChampionshipId!.Value.ToString();
        await Assert.ThrowsAsync<HubException>(() => _fixture.Hub.StartMatch(Room, championshipId));

        await PlayUntilAsync(() => !_fixture.MatchLoops.IsRunning(Room));
        await _fixture.Hub.StartMatch(Room, championshipId);

        Assert.True(_fixture.MatchLoops.IsRunning(Room));
        Assert.Equal(2, _fixture.Captured.MatchStarts.Count);
    }

    [Fact]
    public async Task ClosedRoom_StopsItsMatch()
    {
        await StartLoadedMatchAsync();
        await PlayUntilAsync(() => LastTick() >= 10);

        await _fixture.Hub.FinishChampionship(Room);

        await PlayUntilAsync(() => !_fixture.MatchLoops.IsRunning(Room));
        Assert.Empty(_fixture.Captured.MatchEnds);
    }

    [Fact]
    public async Task Inputs_MoveOnlyTheTankOfTheCaller()
    {
        await StartLoadedMatchAsync();
        await PlayUntilAsync(() => LastTick() >= 10);
        var stranger = _fixture.CreateHub("stranger");
        TankInputDto[] inputs = [new() { Seq = 3, Turn = 1 }];

        stranger.SendInputs(Room, inputs);
        _red.SendInputs(Room, inputs);
        var tick = LastTick();
        await PlayUntilAsync(() => LastTick() > tick + 4);

        Assert.Equal(
            [("blue", 0), ("red", 3)],
            _fixture.Captured.Snapshots.Last().Tanks.Select(tank => (tank.Color, tank.LastInput)).Order());
    }

    // ---- helpers ---------------------------------------------------------

    private async Task<MatchStartedDto> StartMatchAsync()
    {
        _joined = await _fixture.Hub.JoinRoom(Room, "blue", "single");
        _red = _fixture.CreateHub("connection-b");
        await _red.JoinRoom(Room, "red", "single");
        await _fixture.StartFromLobbyAsync(_joined.ChampionshipId!.Value.ToString(), _red);
        return _fixture.Captured.MatchStarts.Single();
    }

    private async Task StartLoadedMatchAsync()
    {
        var match = await StartMatchAsync();
        _fixture.Hub.PlayerLoaded(Room, match.MatchId);
        _red.PlayerLoaded(Room, match.MatchId);
    }

    private int LastTick() => _fixture.Captured.Snapshots.LastOrDefault()?.Tick ?? 0;

    /// <summary>Lets the match play in steps of 100 ms until something happens.</summary>
    private async Task PlayUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 1000 && !condition(); i++)
        {
            var tick = LastTick();
            _clock.Advance(TimeSpan.FromMilliseconds(100));
            await WaitAsync(() => LastTick() >= tick + 5 || condition(), TimeSpan.FromMilliseconds(20));
        }
        Assert.True(condition());
    }

    private async Task AdvanceAsync(TimeSpan time)
    {
        _clock.Advance(time);
        await Task.Delay(30);
    }

    private static async Task WaitAsync(Func<bool> condition, TimeSpan? limit = null)
    {
        var clock = System.Diagnostics.Stopwatch.StartNew();
        while (!condition() && clock.Elapsed < (limit ?? TimeSpan.FromSeconds(5)))
            await Task.Delay(1);
        if (limit is null)
            Assert.True(condition());
    }
}
