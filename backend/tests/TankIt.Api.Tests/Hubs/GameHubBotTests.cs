using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

public sealed class GameHubBotTests
{
    private const string Room = HubFixture.DefaultRoomId;

    [Fact]
    public async Task HumanControllerPresence_DistinguishesTheLobbyFromTheGameAndClearsAfterDisconnect()
    {
        var f = new HubFixture();
        await f.Hub.JoinRoom(Room, "blue", "single");
        await f.Hub.AddBot(Room, "red");
        // Lobby -> game handoff: the same user on a second connection replaces the lobby seat.
        var game = f.CreateHub("blue-game", TestHubCallerContext.UserIdFor(HubFixture.DefaultConnectionId));
        await game.JoinRoom(Room, "blue", "single");
        await game.ClaimBotControl(Room);
        Assert.All(f.Rooms.GetRoomPlayers(Room).Where(p => p.Color == "blue"), p => Assert.Equal("blue-game", p.ControllerConnectionId));
        await game.OnDisconnectedAsync(null);
        // The seat stays for the reconnect grace period, but a dropped game client no longer controls.
        var seat = Assert.Single(f.Rooms.GetRoomPlayers(Room), p => p.Color == "blue");
        Assert.Equal("blue-game", seat.ConnectionId);
        Assert.False(seat.IsConnected);
        Assert.Null(seat.ControllerConnectionId);
        f.DeathWall.Stop(Room);
    }

    [Fact]
    public async Task BotParticipant_IsPersistedWithoutHumanIdentity_AndIncludedInMatch()
    {
        var f = new HubFixture();
        var joined = await f.Hub.JoinRoom(Room, "blue", "single");
        var roster = await f.Hub.AddBot(Room, "red");
        var bot = Assert.Single(roster.Players, p => p.IsAi);
        Assert.Null(bot.ControllerConnectionId); // Lobby does not own bots.
        using (var db = f.NewDbContext())
        {
            var participant = await db.ChampionshipParticipants.SingleAsync(p => p.IsAi);
            Assert.Null(participant.UserId);
            Assert.Equal("red", participant.TankColor);
        }
        await f.Hub.ClaimBotControl(Room);
        await f.Hub.SetReady(Room, true); // Start requires every human ready.
        await f.Hub.StartMatch(Room, joined.ChampionshipId!.Value.ToString());
        Assert.Contains(Assert.Single(f.Captured.MatchStarts).Players, p => p.IsAi && p.Color == "red");
        using (var db = f.NewDbContext())
        {
            var participant = await db.MatchParticipants.SingleAsync(p => p.IsAi);
            Assert.Null(participant.UserId);
        }
        await Assert.ThrowsAsync<HubException>(() => f.Hub.RemoveBot(Room, "red"));
        f.DeathWall.Stop(Room);
    }

    [Fact]
    public async Task Lease_IsConnectionSpecific_TransfersOnlyToRegisteredGameClient()
    {
        var f = new HubFixture();
        await f.Hub.JoinRoom(Room, "blue", "single");
        await f.Hub.AddBot(Room, "red");
        // Two other humans: one claims the lease, one never does. (Same user on a
        // second connection is a reconnect in the room, which evicts the old seat.)
        var secondTab = f.CreateHub("connection-b", Guid.NewGuid());
        var lobby = f.CreateHub("connection-c", Guid.NewGuid());
        await secondTab.JoinRoom(Room, "green", "single");
        await lobby.JoinRoom(Room, "dark", "single");
        await f.Hub.ClaimBotControl(Room);
        var duplicate = await secondTab.ClaimBotControl(Room);
        Assert.All(duplicate.Players.Where(p => p.IsAi), p => Assert.Equal(HubFixture.DefaultConnectionId, p.ControllerConnectionId));
        var request = new TankMoveRequest { RoomId = Room, PlayerId = "red" };
        await Assert.ThrowsAsync<HubException>(() => secondTab.TankMove(request));
        await Assert.ThrowsAsync<HubException>(() => lobby.TankMove(request));
        await f.Hub.TankMove(request);
        await f.Hub.OnDisconnectedAsync(null);
        Assert.True(f.Rooms.ControlsBots(Room, "connection-b"));
        Assert.False(f.Rooms.ControlsBots(Room, "connection-c"));
        await secondTab.TankMove(request);
        Assert.Equal(2, f.Captured.TankMoves.Count);
        await secondTab.OnDisconnectedAsync(null);
        Assert.False(f.Rooms.ControlsBots(Room, "connection-c"));
        Assert.Null(f.Rooms.GetRoomPlayers(Room).Single(p => p.IsAi).ControllerConnectionId);
        f.DeathWall.Stop(Room);
    }

    [Fact]
    public async Task BotManagement_RejectsNonMembersOccupiedColorsAndHumanTakeover()
    {
        var f = new HubFixture();
        await Assert.ThrowsAsync<HubException>(() => f.Hub.AddBot(Room, "red"));
        await f.Hub.JoinRoom(Room, "blue", "single");
        await Assert.ThrowsAsync<HubException>(() => f.Hub.AddBot(Room, "blue"));
        await Assert.ThrowsAsync<HubException>(() => f.Hub.AddBot(Room, "purple"));
        await f.Hub.AddBot(Room, "red");
        var outsider = f.CreateHub("outsider", Guid.NewGuid());
        await Assert.ThrowsAsync<HubException>(() => outsider.ClaimBotControl(Room));
        await Assert.ThrowsAsync<HubException>(() => outsider.JoinRoom(Room, "red", "single"));
        Assert.DoesNotContain(f.Rooms.GetRoomPlayers(Room), p => p.ConnectionId == "outsider");
        await f.Hub.RemoveBot(Room, "red");
        Assert.DoesNotContain(f.Rooms.GetRoomPlayers(Room), p => p.IsAi);
        await outsider.JoinRoom(Room, "red", "single");
        f.DeathWall.Stop(Room);
    }

    [Fact]
    public async Task BotShots_AreAcceptedOnlyFromTheLeaseHolder()
    {
        var f = new HubFixture();
        await f.Hub.JoinRoom(Room, "blue", "single");
        await f.Hub.AddBot(Room, "red");
        var other = f.CreateHub("connection-b", Guid.NewGuid());
        await other.JoinRoom(Room, "green", "single");
        var shot = new ProjectileFireRequest { RoomId = Room, OwnerId = "red", Color = "red", ProjectileId = "ai-shot" };
        await Assert.ThrowsAsync<HubException>(() => other.ProjectileFire(shot));
        await Assert.ThrowsAsync<HubException>(() => other.ProjectileDestroy(shot));
        await f.Hub.ClaimBotControl(Room);
        await f.Hub.ProjectileFire(shot);
        await f.Hub.ProjectileDestroy(shot);
        Assert.Single(f.Captured.ProjectileFires);
        Assert.Single(f.Captured.ProjectileDestroys);
        f.DeathWall.Stop(Room);
    }
}
