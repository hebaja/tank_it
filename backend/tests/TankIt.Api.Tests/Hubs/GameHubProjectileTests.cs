using Microsoft.AspNetCore.SignalR;
using Moq;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

public sealed class GameHubProjectileTests
{
    private const string RoomId = HubFixture.DefaultRoomId;
    private const string ConnectionId = HubFixture.DefaultConnectionId;

    [Fact]
    public async Task ProjectileFire_BroadcastsToOtherPlayersInRoom()
    {
        var fixture = new HubFixture();
        fixture.TrackPlayer(RoomId, ConnectionId, "blue");
        var payload = NewProjectile("blue", "projectile-1");

        await fixture.Hub.ProjectileFire(payload);

        Assert.Same(payload, Assert.Single(fixture.Captured.ProjectileFires));
        fixture.Clients.Verify(c => c.OthersInGroup(RoomId), Times.Once);
    }

    [Fact]
    public async Task ProjectileFire_DoesNotBroadcastToCaller()
    {
        var fixture = new HubFixture();
        fixture.TrackPlayer(RoomId, ConnectionId, "blue");
        var payload = NewProjectile("blue", "projectile-1");

        await fixture.Hub.ProjectileFire(payload);

        fixture.Clients.Verify(c => c.Group(It.IsAny<string>()), Times.Never);
        fixture.Clients.Verify(c => c.All, Times.Never);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public async Task ProjectileFire_RejectsMissingRoom(string roomId)
    {
        var fixture = new HubFixture();
        var payload = NewProjectile("blue", "projectile-1", roomId);

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.ProjectileFire(payload));
    }

    [Fact]
    public async Task ProjectileDestroy_BroadcastsToOtherPlayersInRoom()
    {
        var fixture = new HubFixture();
        var payload = NewProjectile("red", "projectile-2");

        await fixture.Hub.ProjectileDestroy(payload);

        Assert.Same(payload, Assert.Single(fixture.Captured.ProjectileDestroys));
        fixture.Clients.Verify(c => c.OthersInGroup(RoomId), Times.Once);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public async Task ProjectileDestroy_RejectsMissingRoom(string roomId)
    {
        var fixture = new HubFixture();
        var payload = NewProjectile("red", "projectile-2", roomId);

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.ProjectileDestroy(payload));
    }

    [Fact]
    public async Task ProjectilesCollide_BroadcastsToWholeRoomIncludingOwners()
    {
        var fixture = new HubFixture();
        fixture.Rooms.TrackJoin(RoomId, "connection-a", "blue");
        fixture.Rooms.TrackJoin(RoomId, "connection-b", "red");
        fixture.Rooms.TrackJoin(RoomId, "connection-c", "green");

        var payload = NewCollision(
            NewProjectile("blue", "projectile-a"),
            NewProjectile("red", "projectile-b")
        );

        await fixture.Hub.ProjectilesCollide(payload);

        Assert.Same(payload, Assert.Single(fixture.Captured.ProjectileCollisions));
        fixture.Clients.Verify(c => c.Group(RoomId), Times.Once);
        fixture.Clients.Verify(
            c => c.GroupExcept(It.IsAny<string>(), It.IsAny<IReadOnlyList<string>>()),
            Times.Never);
    }

    [Fact]
    public async Task ProjectilesCollide_DoesNotBroadcastToPlayersFromOtherRooms()
    {
        var fixture = new HubFixture();
        fixture.Rooms.TrackJoin(RoomId, "connection-a", "blue");
        fixture.Rooms.TrackJoin(RoomId, "connection-b", "red");
        fixture.Rooms.TrackJoin("room-2", "connection-other", "green");

        await fixture.Hub.ProjectilesCollide(
            NewCollision(
                NewProjectile("blue", "projectile-a"),
                NewProjectile("red", "projectile-b")
            )
        );

        fixture.Clients.Verify(c => c.Group(RoomId), Times.Once);
        fixture.Clients.Verify(c => c.Group("room-2"), Times.Never);
    }

    [Fact]
    public async Task ProjectilesCollide_BroadcastsOnceWithDuplicateColors()
    {
        var fixture = new HubFixture();
        fixture.Rooms.TrackJoin(RoomId, "connection-a", "blue");
        fixture.Rooms.TrackJoin(RoomId, "connection-b", "blue");

        var payload = NewCollision(
            NewProjectile("blue", "projectile-a"),
            NewProjectile("blue", "projectile-b")
        );

        await fixture.Hub.ProjectilesCollide(payload);

        Assert.Same(payload, Assert.Single(fixture.Captured.ProjectileCollisions));
        fixture.Clients.Verify(c => c.Group(RoomId), Times.Once);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public async Task ProjectilesCollide_RejectsMissingRoom(string roomId)
    {
        var fixture = new HubFixture();
        var payload = NewCollision(
            NewProjectile("blue", "projectile-a", roomId),
            NewProjectile("red", "projectile-b")
        );

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.ProjectilesCollide(payload));
    }

    [Fact]
    public async Task ProjectilesCollide_RejectsProjectilesFromDifferentRooms()
    {
        var fixture = new HubFixture();
        var payload = NewCollision(
            NewProjectile("blue", "projectile-a", RoomId),
            NewProjectile("red", "projectile-b", "room-2")
        );

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.ProjectilesCollide(payload));
    }

    [Fact]
    public async Task ProjectileFireFail_BroadcastsToOtherPlayersInRoom()
    {
        var fixture = new HubFixture();
        var payload = new ProjectileFireFailRequest { RoomId = RoomId, Color = "blue" };

        await fixture.Hub.ProjectileFireFail(payload);

        Assert.Same(payload, Assert.Single(fixture.Captured.ProjectileFireFails));
        fixture.Clients.Verify(c => c.OthersInGroup(RoomId), Times.Once);
    }

    [Fact]
    public async Task ProjectileFireFail_DoesNotBroadcastToCaller()
    {
        var fixture = new HubFixture();
        var payload = new ProjectileFireFailRequest { RoomId = RoomId, Color = "blue" };

        await fixture.Hub.ProjectileFireFail(payload);

        fixture.Clients.Verify(c => c.Group(It.IsAny<string>()), Times.Never);
        fixture.Clients.Verify(c => c.All, Times.Never);
    }

    [Theory]
    [InlineData("")]
    [InlineData(" ")]
    public async Task ProjectileFireFail_RejectsMissingRoom(string roomId)
    {
        var fixture = new HubFixture();
        var payload = new ProjectileFireFailRequest { RoomId = roomId, Color = "blue" };

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.ProjectileFireFail(payload));
        Assert.Empty(fixture.Captured.ProjectileFireFails);
    }

    private static ProjectileFireRequest NewProjectile(
        string color,
        string projectileId,
        string roomId = RoomId
    ) =>
        new()
        {
            RoomId = roomId,
            OwnerId = color,
            Color = color,
            ProjectileId = projectileId,
            Origin = new PositionDto { X = 100, Y = 200 },
            Angle = 45,
            Timestamp = 123456789,
            Sequence = 7,
        };

    private static ProjectilesCollideRequest NewCollision(
        ProjectileFireRequest projectileA,
        ProjectileFireRequest projectileB
    ) =>
        new()
        {
            ProjectileA = projectileA,
            ProjectileB = projectileB,
            Timestamp = 123456790,
        };
}
