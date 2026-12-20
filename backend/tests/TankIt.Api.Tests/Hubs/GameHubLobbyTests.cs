using Microsoft.AspNetCore.SignalR;
using TankIt.Api.Hubs;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Services;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

/// <summary>Capacity, ready-up and host start rules on GameHub.</summary>
public sealed class GameHubLobbyTests
{
    private const string RoomId = HubFixture.DefaultRoomId;

    [Fact]
    public async Task JoinRoom_ReturnsTheLobbyAndBroadcastsIt()
    {
        var fixture = new HubFixture();

        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        Assert.NotNull(joined.Lobby);
        var host = TestHubCallerContext.UserIdFor(HubFixture.DefaultConnectionId);
        Assert.Equal(host, joined.Lobby!.HostUserId);
        var update = Assert.Single(fixture.Captured.LobbyUpdates);
        Assert.Equal("blue", Assert.Single(update.Players).Color);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_WhenFull_FailsWithAReadableMessage()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.CreateHub("connection-b").JoinRoom(RoomId, "green", "single");
        await fixture.CreateHub("connection-c").JoinRoom(RoomId, "red", "single");
        await fixture.CreateHub("connection-d").JoinRoom(RoomId, "dark", "single");

        var error = await Assert.ThrowsAsync<HubException>(
            () => fixture.CreateHub("connection-e").JoinRoom(RoomId, "blue", "single"));

        Assert.Equal(LobbyError.RoomFull.ToMessage(), error.Message);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_WithAnotherPlayersColor_Fails()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        var error = await Assert.ThrowsAsync<HubException>(
            () => fixture.CreateHub("connection-b").JoinRoom(RoomId, "blue", "single"));

        Assert.Equal(LobbyError.ColorTaken.ToMessage(), error.Message);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_AfterStart_AdmitsOnlyParticipants()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var guest = fixture.CreateHub("connection-b");
        await guest.JoinRoom(RoomId, "green", "single");
        await fixture.StartFromLobbyAsync(joined.ChampionshipId!.Value.ToString(), guest);

        var error = await Assert.ThrowsAsync<HubException>(
            () => fixture.CreateHub("connection-c").JoinRoom(RoomId, "red", "single"));
        Assert.Equal(LobbyError.AlreadyStarted.ToMessage(), error.Message);

        // The guest's game connection takes over after the redirect.
        var seatTransferToken = await guest.PrepareSeatTransfer(RoomId);
        var guestGame = fixture.CreateHub(
            "connection-b-game", TestHubCallerContext.UserIdFor("connection-b"));
        var rejoined = await guestGame.TransferSeat(
            RoomId,
            "green",
            "single",
            seatTransferToken);
        Assert.True(rejoined.Lobby!.Started);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_AfterStart_LetsADisconnectedSeatOwnerRejoin()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var guest = fixture.CreateHub("connection-b");
        await guest.JoinRoom(RoomId, "green", "single");
        await fixture.StartFromLobbyAsync(joined.ChampionshipId!.Value.ToString(), guest);
        var guestUserId = TestHubCallerContext.UserIdFor("connection-b");

        // A page reload drops the connection; the new one has no seat transfer token.
        await guest.OnDisconnectedAsync(null);

        var wrongColor = await Assert.ThrowsAsync<HubException>(
            () => fixture.CreateHub("connection-b-reload", guestUserId)
                .JoinRoom(RoomId, "red", "single"));
        Assert.Equal(LobbyError.AlreadyStarted.ToMessage(), wrongColor.Message);

        var rejoined = await fixture.CreateHub("connection-b-reload", guestUserId)
            .JoinRoom(RoomId, "green", "single");

        Assert.True(rejoined.Lobby!.Started);
        Assert.Equal(joined.ChampionshipId, rejoined.ChampionshipId);
        Assert.Equal("green", Assert.Single(fixture.Captured.PlayerReconnects).Color);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task SetReady_BroadcastsTheNewLobby()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        await fixture.Hub.SetReady(RoomId, true);

        Assert.True(Assert.Single(fixture.Captured.LobbyUpdates[^1].Players).Ready);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task SetReady_OutsideTheRoom_Fails()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        await Assert.ThrowsAsync<HubException>(
            () => fixture.CreateHub("connection-b").SetReady(RoomId, true));
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_FromLobby_EnforcesHostPlayersAndReady()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");
        var championshipId = joined.ChampionshipId!.Value.ToString();
        await fixture.Hub.SetReady(RoomId, true);

        await AssertStartFails(fixture.Hub, LobbyError.NotEnoughPlayers);

        var guest = fixture.CreateHub("connection-b");
        await guest.JoinRoom(RoomId, "green", "championship");
        await AssertStartFails(guest, LobbyError.NotHost);
        await AssertStartFails(fixture.Hub, LobbyError.NotAllReady);
        Assert.Empty(fixture.Captured.MatchStarts);

        await guest.SetReady(RoomId, true);
        await fixture.Hub.StartMatch(RoomId, championshipId);

        Assert.Single(fixture.Captured.MatchStarts);
        fixture.DeathWall.Stop(RoomId);

        async Task AssertStartFails(GameHub hub, LobbyError expected)
        {
            var error = await Assert.ThrowsAsync<HubException>(
                () => hub.StartMatch(RoomId, championshipId));
            Assert.Equal(expected.ToMessage(), error.Message);
        }
    }

    [Fact]
    public async Task StartMatch_AfterTheFirstMatch_SkipsTheLobbyRules()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");
        var guest = fixture.CreateHub("connection-b");
        await guest.JoinRoom(RoomId, "green", "championship");
        var championshipId = joined.ChampionshipId!.Value.ToString();
        await fixture.StartFromLobbyAsync(championshipId, guest);

        // The game asks for the next match; ready flags were cleared and the
        // guest is not the host, but neither applies past the lobby.
        await fixture.Hub.TankDestroy(new TankDestroyRequest { RoomId = RoomId, Color = "blue" });
        await guest.StartMatch(RoomId, championshipId);

        Assert.Equal(2, fixture.Captured.MatchStarts.Count);
        var championship = await fixture.Championships.GetAsync(joined.ChampionshipId!.Value);
        Assert.Equal(ChampionshipStatus.InProgress, championship!.Status);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_InARestCreatedRoom_UsesItsMode()
    {
        var fixture = new HubFixture();
        var host = TestHubCallerContext.UserIdFor(HubFixture.DefaultConnectionId);
        var room = fixture.Rooms.CreateRoom(GameMode.Championship, host, "host");
        fixture.SetupRoom(room.RoomId);

        var joined = await fixture.Hub.JoinRoom(room.RoomId, "blue", "single");

        Assert.Equal("championship", joined.Mode);
        Assert.Equal(host, joined.Lobby!.HostUserId);
        fixture.DeathWall.Stop(room.RoomId);
    }
}
