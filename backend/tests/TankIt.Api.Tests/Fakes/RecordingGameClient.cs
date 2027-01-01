using System.Collections.Concurrent;
using TankIt.Api.Hubs;
using TankIt.Api.Hubs.Dtos;

namespace TankIt.Api.Tests.Fakes;

internal sealed class RecordingGameClient : IGameClient
{
    public List<TankMoveRequest> TankMoves { get; } = [];
    public List<PlayerJoinedDto> PlayerJoins { get; } = [];
    public List<PlayerLeftDto> PlayerLeaves { get; } = [];
    public List<PlayerDisconnectedDto> PlayerDisconnects { get; } = [];
    public List<PlayerDisconnectedDto> PlayerReconnects { get; } = [];
    public List<LobbyDto> LobbyUpdates { get; } = [];
    public List<BotRosterDto> BotRosters { get; } = [];

    public Task BotRosterChanged(BotRosterDto payload)
    {
        BotRosters.Add(payload);
        return Task.CompletedTask;
    }
    public List<MatchStartedDto> MatchStarts { get; } = [];
    public List<ChampionshipMatchInfoDto> MatchEnds { get; } = [];
    public List<ChampionshipFinishDto> ChampionshipFinishes { get; } = [];
    public List<MatchEndRequest> RequestedMatchEnds { get; } = [];
    public List<DeathWallStepDto> DeathWallSteps { get; } = [];
    public List<BlockDestroyRequest> BlockDestroys { get; } = [];
    public List<BarrelDestroyRequest> BarrelDestroys { get; } = [];
    public List<TankDestroyRequest> TankDestroys { get; } = [];
    public List<ProjectileFireRequest> ProjectileFires { get; } = [];
    public List<ProjectileFireRequest> ProjectileDestroys { get; } = [];
    public List<ProjectilesCollideRequest> ProjectileCollisions { get; } = [];
    public List<ProjectileFireFailRequest> ProjectileFireFails { get; } = [];
    public ConcurrentQueue<MatchSnapshotDto> Snapshots { get; } = [];

    public Task MatchSnapshot(MatchSnapshotDto payload)
    {
        Snapshots.Enqueue(payload);
        return Task.CompletedTask;
    }

    public Task TankMoved(TankMoveRequest payload)
    {
        TankMoves.Add(payload);
        return Task.CompletedTask;
    }

    public Task PlayerJoined(PlayerJoinedDto payload)
    {
        PlayerJoins.Add(payload);
        return Task.CompletedTask;
    }

    public Task PlayerLeft(PlayerLeftDto payload)
    {
        PlayerLeaves.Add(payload);
        return Task.CompletedTask;
    }

    public Task PlayerDisconnected(PlayerDisconnectedDto payload)
    {
        PlayerDisconnects.Add(payload);
        return Task.CompletedTask;
    }

    public Task PlayerReconnected(PlayerDisconnectedDto payload)
    {
        PlayerReconnects.Add(payload);
        return Task.CompletedTask;
    }

    public Task LobbyUpdated(LobbyDto payload)
    {
        LobbyUpdates.Add(payload);
        return Task.CompletedTask;
    }

    public Task MatchStarted(MatchStartedDto payload)
    {
        MatchStarts.Add(payload);
        return Task.CompletedTask;
    }

    public Task MatchEnded(ChampionshipMatchInfoDto payload)
    {
        MatchEnds.Add(payload);
        return Task.CompletedTask;
    }

    public Task ChampionshipFinished(ChampionshipFinishDto payload)
    {
        ChampionshipFinishes.Add(payload);
        return Task.CompletedTask;
    }

    public Task MatchEnded(MatchEndRequest payload)
    {
        RequestedMatchEnds.Add(payload);
        return Task.CompletedTask;
    }

    public Task DeathWallStep(DeathWallStepDto payload)
    {
        DeathWallSteps.Add(payload);
        return Task.CompletedTask;
    }

    public Task BlockDestroyed(BlockDestroyRequest destroy)
    {
        BlockDestroys.Add(destroy);
        return Task.CompletedTask;
    }

    public Task BarrelDestroyed(BarrelDestroyRequest payload)
    {
        BarrelDestroys.Add(payload);
        return Task.CompletedTask;
    }

    public Task TankDestroyed(TankDestroyRequest payload)
    {
        TankDestroys.Add(payload);
        return Task.CompletedTask;
    }

    public Task ProjectileFired(ProjectileFireRequest payload)
    {
        ProjectileFires.Add(payload);
        return Task.CompletedTask;
    }

    public Task ProjectileDestroyed(ProjectileFireRequest payload)
    {
        ProjectileDestroys.Add(payload);
        return Task.CompletedTask;
    }

    public Task ProjectilesCollided(ProjectilesCollideRequest payload)
    {
        ProjectileCollisions.Add(payload);
        return Task.CompletedTask;
    }

    public Task ProjectileFireFailed(ProjectileFireFailRequest payload)
    {
        ProjectileFireFails.Add(payload);
        return Task.CompletedTask;
    }
}
