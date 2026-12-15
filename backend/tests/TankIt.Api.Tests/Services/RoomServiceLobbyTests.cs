using Microsoft.AspNetCore.SignalR;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Time.Testing;
using Moq;
using TankIt.Api.Hubs;
using TankIt.Api.Models;
using TankIt.Api.Services;

namespace TankIt.Api.Tests.Services;

/// <summary>
/// Seats, host, ready flags and REST-created rooms in RoomService: the rules
/// GameHub enforces before a room's first match.
/// </summary>
public class RoomServiceLobbyTests
{
    private const string RoomId = "room-1";

    private readonly FakeTimeProvider _time = new();
    private readonly RoomService _rooms;

    private readonly Guid _alice = Guid.NewGuid();
    private readonly Guid _bob = Guid.NewGuid();
    private readonly Guid _carol = Guid.NewGuid();
    private readonly Guid _dave = Guid.NewGuid();
    private readonly Guid _erin = Guid.NewGuid();

    public RoomServiceLobbyTests()
    {
        var deathWall = new DeathWallService(
            Mock.Of<IHubContext<GameHub, IGameClient>>(),
            NullLogger<DeathWallService>.Instance);
        var championships = new ChampionshipService(
            NullLogger<ChampionshipService>.Instance,
            Mock.Of<IServiceScopeFactory>());
        var matchTankState = new MatchTankStateService();
        _rooms = new RoomService(
            new MapService(), deathWall, championships, matchTankState,
            NullLogger<RoomService>.Instance, _time);
    }

    private LobbyError? Join(Guid userId, string color, string? connectionId = null)
        => _rooms.TryJoin(
            RoomId, connectionId ?? $"conn-{userId}", color, userId, $"user-{color}", GameMode.SingleMatch);

    [Fact]
    public void TryJoin_FirstPlayerHostsTheRoom()
    {
        Assert.Null(Join(_alice, "blue"));
        Assert.Null(Join(_bob, "green"));

        var lobby = _rooms.GetLobby(RoomId)!;
        Assert.Equal(_alice, lobby.HostUserId);
        Assert.Equal([_alice, _bob], lobby.Players.Select(p => p.UserId));
        Assert.Equal(RoomService.MinPlayersToStart, lobby.MinPlayers);
        Assert.Equal(RoomService.MaxPlayers, lobby.MaxPlayers);
    }

    [Fact]
    public void TryJoin_RejectsAFifthPlayer()
    {
        Join(_alice, "blue");
        Join(_bob, "green");
        Join(_carol, "red");
        Join(_dave, "dark");

        Assert.Equal(LobbyError.RoomFull, Join(_erin, "blue"));
        Assert.Equal(4, _rooms.GetLobby(RoomId)!.Players.Length);
    }

    [Fact]
    public void TryJoin_RejectsAColorAnotherPlayerHolds()
    {
        Join(_alice, "blue");

        Assert.Equal(LobbyError.ColorTaken, Join(_bob, "blue"));
    }

    [Fact]
    public void TryJoin_SecondConnectionOfTheSamePlayer_SharesTheSeat()
    {
        Join(_alice, "blue", "lobby-conn");
        Join(_bob, "green");
        Join(_carol, "red");
        Join(_dave, "dark");

        // A full room still lets a seated player bring their game connection.
        Assert.Null(Join(_alice, "blue", "game-conn"));
        Assert.Equal(4, _rooms.GetLobby(RoomId)!.Players.Length);
    }

    [Fact]
    public async Task TrackLeave_PassesHostToTheNextPlayer()
    {
        Join(_alice, "blue");
        Join(_bob, "green");
        Join(_carol, "red");

        await _rooms.TrackLeave(RoomId, $"conn-{_alice}");

        var lobby = _rooms.GetLobby(RoomId)!;
        Assert.Equal(_bob, lobby.HostUserId);
        Assert.Equal([_bob, _carol], lobby.Players.Select(p => p.UserId));
    }

    [Fact]
    public async Task TrackLeave_KeepsTheSeatWhileAnotherConnectionStays()
    {
        Join(_alice, "blue", "lobby-conn");
        Join(_alice, "blue", "game-conn");
        Join(_bob, "green");
        _rooms.SetReady(RoomId, _alice, true);

        await _rooms.TrackLeave(RoomId, "lobby-conn");

        var lobby = _rooms.GetLobby(RoomId)!;
        Assert.Equal(_alice, lobby.HostUserId);
        Assert.True(lobby.Players.Single(p => p.UserId == _alice).Ready);
    }

    [Fact]
    public void SetReady_TogglesOnlyForSeatedPlayers()
    {
        Join(_alice, "blue");

        Assert.Null(_rooms.SetReady(RoomId, _alice, true));
        Assert.True(_rooms.GetLobby(RoomId)!.Players.Single().Ready);

        Assert.Null(_rooms.SetReady(RoomId, _alice, false));
        Assert.False(_rooms.GetLobby(RoomId)!.Players.Single().Ready);

        Assert.Equal(LobbyError.NotInRoom, _rooms.SetReady(RoomId, _bob, true));
        Assert.Equal(LobbyError.NotInRoom, _rooms.SetReady("unknown", _alice, true));
    }

    [Fact]
    public void TryBeginStart_NeedsTheHostEnoughPlayersAndEveryoneReady()
    {
        Join(_alice, "blue");
        _rooms.SetReady(RoomId, _alice, true);
        Assert.Equal(LobbyError.NotEnoughPlayers, _rooms.TryBeginStart(RoomId, _alice));

        Join(_bob, "green");
        Assert.Equal(LobbyError.NotHost, _rooms.TryBeginStart(RoomId, _bob));
        Assert.Equal(LobbyError.NotAllReady, _rooms.TryBeginStart(RoomId, _alice));

        _rooms.SetReady(RoomId, _bob, true);
        Assert.Null(_rooms.TryBeginStart(RoomId, _alice));
        Assert.Equal(LobbyError.StartInProgress, _rooms.TryBeginStart(RoomId, _alice));
    }

    [Fact]
    public void EndStart_ClearsReadyFlagsOnlyWhenTheMatchStarted()
    {
        Join(_alice, "blue");
        Join(_bob, "green");
        _rooms.SetReady(RoomId, _alice, true);
        _rooms.SetReady(RoomId, _bob, true);

        _rooms.TryBeginStart(RoomId, _alice);
        _rooms.EndStart(RoomId, started: false);
        Assert.All(_rooms.GetLobby(RoomId)!.Players, p => Assert.True(p.Ready));

        Assert.Null(_rooms.TryBeginStart(RoomId, _alice));
        _rooms.EndStart(RoomId, started: true);
        Assert.All(_rooms.GetLobby(RoomId)!.Players, p => Assert.False(p.Ready));
    }

    [Fact]
    public void CreateRoom_ReturnsACodeHostedByTheCreator()
    {
        var room = _rooms.CreateRoom(GameMode.Championship, _alice, "alice");

        Assert.Matches("^[A-HJ-NP-Z2-9]{6}$", room.RoomId);
        Assert.Equal("championship", room.Mode);
        Assert.Equal("alice", room.HostUsername);
        Assert.Equal(0, room.PlayerCount);

        // Whoever joins first, the creator keeps the host seat.
        _rooms.TryJoin(room.RoomId, "conn-bob", "green", _bob, "bob", GameMode.SingleMatch);
        _rooms.TryJoin(room.RoomId, "conn-alice", "blue", _alice, "alice", GameMode.SingleMatch);
        var lobby = _rooms.GetLobby(room.RoomId)!;
        Assert.Equal(_alice, lobby.HostUserId);
        Assert.Equal("championship", lobby.Mode);
        Assert.Equal(GameMode.Championship, _rooms.GetMode(room.RoomId));
    }

    [Fact]
    public void ListJoinableRooms_ShowsRoomsWithAFreeSeat()
    {
        var waiting = _rooms.CreateRoom(GameMode.SingleMatch, _alice, "alice");
        var unclaimed = _rooms.CreateRoom(GameMode.SingleMatch, _bob, "bob");
        _rooms.TryJoin(waiting.RoomId, "conn-alice", "blue", _alice, "alice", GameMode.SingleMatch);

        Join(_alice, "blue");
        Join(_bob, "green");
        Join(_carol, "red");
        Join(_dave, "dark");

        var listed = Assert.Single(_rooms.ListJoinableRooms());
        Assert.Equal(waiting.RoomId, listed.RoomId);
        Assert.Equal(1, listed.PlayerCount);
        Assert.Equal(["blue"], listed.TakenColors);
        Assert.NotEqual(unclaimed.RoomId, listed.RoomId);
    }

    [Fact]
    public void CreateRoom_DropsUnclaimedRoomsAfterTheirTtl()
    {
        var stale = _rooms.CreateRoom(GameMode.SingleMatch, _alice, "alice");

        _time.Advance(RoomService.UnclaimedRoomTtl + TimeSpan.FromSeconds(1));
        _rooms.CreateRoom(GameMode.SingleMatch, _bob, "bob");

        Assert.Null(_rooms.GetLobby(stale.RoomId));
    }

    [Fact]
    public void CreateRoom_ReplacesTheCreatorsOwnUnclaimedRoom()
    {
        var first = _rooms.CreateRoom(GameMode.SingleMatch, _alice, "alice");
        var other = _rooms.CreateRoom(GameMode.SingleMatch, _bob, "bob");

        _rooms.CreateRoom(GameMode.SingleMatch, _alice, "alice");

        Assert.Null(_rooms.GetLobby(first.RoomId));
        Assert.NotNull(_rooms.GetLobby(other.RoomId));
    }

    [Fact]
    public async Task EvictedRoom_DropsItsLobby()
    {
        Join(_alice, "blue");

        await _rooms.TrackLeave(RoomId, $"conn-{_alice}");

        Assert.Null(_rooms.GetLobby(RoomId));
        Assert.Empty(_rooms.ListJoinableRooms());
    }
}
