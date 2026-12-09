using Microsoft.AspNetCore.SignalR;
using Moq;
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
