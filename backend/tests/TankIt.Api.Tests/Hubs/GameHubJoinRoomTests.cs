using Microsoft.AspNetCore.SignalR;
using Moq;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

public sealed class GameHubJoinRoomTests
{
    private const string RoomId = HubFixture.DefaultRoomId;
    private const string ConnectionId = HubFixture.DefaultConnectionId;

    [Fact]
    public async Task JoinRoom_ReturnsCallerConnectionId()
    {
        var fixture = new HubFixture();

        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");

        Assert.Equal(ConnectionId, joined.ConnectionId);
        Assert.Equal(RoomId, joined.RoomId);
        Assert.Equal(10, joined.RandomBarrelPositions.Length);
        Assert.Equal(-1, joined.DeathWallStep);
        Assert.Contains(joined.Players, p => p.ConnectionId == ConnectionId && p.Color == "blue");
        fixture.Groups.Verify(
            g => g.AddToGroupAsync(ConnectionId, RoomId, It.IsAny<CancellationToken>()),
            Times.Once
        );

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_ReturnsOneSeatPerColor_WhenConnectionsOverlap()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "championship");

        // Same player, second connection: the lobby -> game handoff.
        var returningHub = fixture.CreateHub(
            "connection-b", TestHubCallerContext.UserIdFor(ConnectionId));
        var joined = await returningHub.JoinRoom(RoomId, "blue", "championship");

        var player = Assert.Single(joined.Players);
        Assert.Equal("connection-b", player.ConnectionId);
        Assert.Equal("blue", player.Color);
        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_NotifiesOtherPlayersInRoom()
    {
        var fixture = new HubFixture();

        await fixture.Hub.JoinRoom(RoomId, "blue", "championship");

        var playerJoined = Assert.Single(fixture.Captured.PlayerJoins);
        Assert.Equal(ConnectionId, playerJoined.ConnectionId);
        Assert.Equal("blue", playerJoined.Color);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_RestoresAliveAndDeadTankStateWithoutDuplicatingSeat()
    {
        var fixture = new HubFixture();
        var hostJoin = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var red = fixture.CreateHub("connection-red");
        var green = fixture.CreateHub("connection-green");
        await red.JoinRoom(RoomId, "red", "single");
        await green.JoinRoom(RoomId, "green", "single");
        await fixture.StartFromLobbyAsync(hostJoin.ChampionshipId!.Value.ToString(), red, green);
        var match = (await fixture.Championships.GetLastMatchAsync(hostJoin.ChampionshipId.Value))!;

        Assert.True(fixture.MatchTankState.TryUpdatePosition(RoomId, match.Id, "blue", 120, 240, 90));
        Assert.True(fixture.MatchTankState.TryConsumeAmmo(RoomId, match.Id, "blue"));
        Assert.True(fixture.MatchTankState.TryUpdatePosition(RoomId, match.Id, "red", 300, 350, 180));
        await fixture.Hub.TankDestroy(new TankDestroyRequest { RoomId = RoomId, Color = "green" });

        var reconnectingHub = fixture.CreateHub(
            "connection-reload",
            TestHubCallerContext.UserIdFor(ConnectionId));
        var rejoined = await reconnectingHub.JoinRoom(RoomId, "blue", "single");

        Assert.Equal(3, rejoined.Players.Length);
        Assert.Equal("connection-reload", Assert.Single(rejoined.Players, p => p.Color == "blue").ConnectionId);
        var blueState = Assert.Single(rejoined.MatchState!.Tanks, t => t.Color == "blue");
        Assert.True(blueState.IsAlive);
        Assert.Equal(120, blueState.Position!.X);
        Assert.Equal(240, blueState.Position.Y);
        Assert.Equal(90, blueState.Rotation);
        Assert.Equal(4, blueState.AmmoCount);
        Assert.Equal(72, blueState.AmmoGaugeWidth);

        var greenState = Assert.Single(rejoined.MatchState.Tanks, t => t.Color == "green");
        Assert.False(greenState.IsAlive);
        var reconnectNotice = Assert.Single(fixture.Captured.PlayerJoins, p => p.ConnectionId == "connection-reload");
        Assert.True(reconnectNotice.IsAlive);
        Assert.Equal(120, reconnectNotice.Position!.X);

        var deadReconnect = fixture.CreateHub(
            "connection-green-reload",
            TestHubCallerContext.UserIdFor("connection-green"));
        var deadRejoined = await deadReconnect.JoinRoom(RoomId, "green", "single");
        Assert.Equal(3, deadRejoined.Players.Length);
        var deadNotice = Assert.Single(fixture.Captured.PlayerJoins, p => p.ConnectionId == "connection-green-reload");
        Assert.False(deadNotice.IsAlive);

        fixture.DeathWall.Stop(RoomId);
    }

    [Theory]
    [InlineData("", "blue")]
    [InlineData(" ", "blue")]
    [InlineData("room-1", "")]
    [InlineData("room-1", " ")]
    public async Task JoinRoom_RejectsMissingRoomOrColor(string roomId, string color)
    {
        var fixture = new HubFixture();

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.JoinRoom(roomId, color, "championship"));

        fixture.DeathWall.Stop(roomId);
    }
}
