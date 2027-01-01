using System.Collections.Concurrent;
using Microsoft.AspNetCore.SignalR;
using TankIt.Api.Hubs;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Simulation;

namespace TankIt.Api.Services;

public sealed class MatchLoopOptions
{
    /// <summary>
    /// Off until the game can play online matches this way: then the server moves
    /// the tanks and decides the hits, instead of the players' browsers.
    /// </summary>
    public bool Enabled { get; init; }
}

/// <summary>
/// Plays the online matches in real time, one loop per room: advances the
/// simulation, sends it to the players and reports the deaths for scoring.
/// </summary>
public sealed class MatchLoopService(
    MapService map,
    ChampionshipService championships,
    MatchSettlementService settlement,
    IHubContext<GameHub, IGameClient> hub,
    TimeProvider time,
    MatchLoopOptions options,
    ILogger<MatchLoopService> logger) : IDisposable
{
    /// <summary>The match starts without the players whose page takes longer to load.</summary>
    public static readonly TimeSpan LoadTimeout = TimeSpan.FromSeconds(10);

    /// <summary>Shorter than a tick (16.7 ms), so the loop never falls behind.</summary>
    private static readonly TimeSpan WakeUpInterval = TimeSpan.FromMilliseconds(16);

    /// <summary>
    /// After a stall of the server, play at most this many ticks at once (0.25 s)
    /// and let the rest of the time go, so tanks do not jump across the arena.
    /// </summary>
    private const int MaxTicksAtOnce = MatchRules.TicksPerSecond / 4;

    private readonly ConcurrentDictionary<string, LiveMatch> _matches = new();
    private readonly CancellationTokenSource _shutdown = new();

    public bool Enabled => options.Enabled;

    public bool IsRunning(string roomId) => _matches.ContainsKey(roomId);

    /// <param name="roomId">Room that plays the match.</param>
    /// <param name="championship">Series the match belongs to.</param>
    /// <param name="match">Match to play, just started.</param>
    /// <param name="barrels">Tiles where the barrels stand.</param>
    /// <param name="connectedColors">Tanks whose player is connected; the start waits for them.</param>
    public void Start(
        string roomId,
        Championship championship,
        Match match,
        IEnumerable<BarrelPositionsDto> barrels,
        IEnumerable<string> connectedColors)
    {
        var live = new LiveMatch(
            match.Id,
            new MatchSimulation(
                map.Arena,
                match.Participants.Select(p => p.TankColor),
                barrels.Select(tile => (tile.X, tile.Y))),
            match.Participants.Where(p => !p.IsAi).Select(p => p.TankColor),
            connectedColors);
        _matches[roomId] = live;
        _ = RunAsync(roomId, live, championship, match);
    }

    public void MarkLoaded(string roomId, Guid matchId, string color)
    {
        if (_matches.TryGetValue(roomId, out var live) && live.MatchId == matchId)
            live.MarkLoaded(color);
    }

    /// <returns>The match as it is now, or null when none is running.</returns>
    public OnlineMatchDto? Join(string roomId, string color) =>
        _matches.TryGetValue(roomId, out var live) ? live.Join(color) : null;

    public void Leave(string roomId, string color)
    {
        if (_matches.TryGetValue(roomId, out var live))
            live.Leave(color);
    }

    public void AddInputs(string roomId, string color, IEnumerable<TankInputDto> inputs)
    {
        if (_matches.TryGetValue(roomId, out var live))
            live.AddInputs(color, inputs);
    }

    public void Dispose()
    {
        _shutdown.Cancel();
        _shutdown.Dispose();
    }

    private async Task RunAsync(string roomId, LiveMatch live, Championship championship, Match match)
    {
        var stop = _shutdown.Token;
        try
        {
            await WaitForPlayersAsync(roomId, live, stop);

            var start = time.GetTimestamp();
            var played = 0L;
            using var timer = new PeriodicTimer(WakeUpInterval, time);
            while (await timer.WaitForNextTickAsync(stop))
            {
                var due = (long)(time.GetElapsedTime(start).TotalSeconds * MatchRules.TicksPerSecond);
                for (played = Math.Max(played, due - MaxTicksAtOnce); played < due; played++)
                {
                    // Bullets fly on after the last death, until the result is
                    // out: they can still turn a win into a tie.
                    if (match.Status == MatchStatus.Completed || !IsCurrent(roomId, live, championship))
                        return;

                    var (deaths, snapshot) = live.Advance();
                    // Not awaited: one slow connection must not hold the match back.
                    if (snapshot is not null)
                        _ = SendAsync(roomId, snapshot);
                    if (deaths.Length > 0)
                        _ = ReportDeathsAsync(championship, match, deaths);
                }
            }
        }
        catch (OperationCanceledException) when (stop.IsCancellationRequested) { }
        catch (Exception exception)
        {
            logger.LogError(exception, "Match loop failed in room {RoomId}", roomId);
        }
        finally
        {
            _matches.TryRemove(new KeyValuePair<string, LiveMatch>(roomId, live));
        }
    }

    private async Task WaitForPlayersAsync(string roomId, LiveMatch live, CancellationToken stop)
    {
        try
        {
            await live.Loaded.WaitAsync(LoadTimeout, time, stop);
        }
        catch (TimeoutException)
        {
            logger.LogInformation(
                "Match {MatchId} in room {RoomId} starts before every page has loaded",
                live.MatchId, roomId);
        }
    }

    // False once the room was closed, or plays another match.
    private bool IsCurrent(string roomId, LiveMatch live, Championship championship) =>
        _matches.TryGetValue(roomId, out var current) && current == live
        && championships.TryGet(championship.Id, out _);

    private async Task SendAsync(string roomId, MatchSnapshotDto snapshot)
    {
        try
        {
            await hub.Clients.Group(roomId).MatchSnapshot(snapshot);
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "Failed to send tick {Tick} to room {RoomId}", snapshot.Tick, roomId);
        }
    }

    private async Task ReportDeathsAsync(Championship championship, Match match, TankDestroyed[] deaths)
    {
        try
        {
            int alive;
            // Runs before the first await, so in the tick of the deaths: the tie
            // rule compares the times they are recorded.
            lock (championship)
            {
                if (match.Status == MatchStatus.Completed)
                    return;

                foreach (var death in deaths)
                {
                    var participant = match.Participants.First(p => p.TankColor == death.Color);
                    participant.IsDone = true;
                    settlement.RecordDeath(match.Id, participant.Id, death.WallRing);
                }
                alive = match.Participants.Count(p => !p.IsDone);
            }

            await championships.PersistAsync(championship);
            if (alive <= 1)
                await settlement.ScheduleAsync(championship.Id, match.Id, immediate: alive == 0);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Failed to score deaths of match {MatchId}", match.Id);
        }
    }
}
