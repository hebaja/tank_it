using TankIt.Api.Models;
using TankIt.Api.Services;

namespace TankIt.Api.Tests.Services;

public sealed class MatchTankStateServiceTests
{
    private const string RoomId = "room-1";

    [Fact]
    public void Snapshot_ContainsLatestPositionAmmoAndLifeState()
    {
        var service = new MatchTankStateService();
        var match = NewMatch("blue");
        service.StartMatch(RoomId, match);

        Assert.True(service.TryUpdatePosition(RoomId, match.Id, "blue", 120, 240, 90));
        Assert.True(service.TryConsumeAmmo(RoomId, match.Id, "blue"));
        var participant = Assert.Single(match.Participants);
        participant.IsDone = true;

        var tank = Assert.Single(service.GetSnapshot(RoomId, match).Tanks);
        Assert.Equal("blue", tank.Color);
        Assert.False(tank.IsAlive);
        Assert.Equal(120, tank.Position!.X);
        Assert.Equal(240, tank.Position.Y);
        Assert.Equal(90, tank.Rotation);
        Assert.Equal(4, tank.AmmoCount);
        Assert.Equal(72, tank.AmmoGaugeWidth);
        Assert.True(tank.CanFire);
    }

    [Fact]
    public void Ammo_EntersRechargeAfterGaugeIsDepleted()
    {
        var service = new MatchTankStateService();
        var match = NewMatch("blue");
        service.StartMatch(RoomId, match);

        for (var shot = 0; shot < 5; shot++)
            Assert.True(service.TryConsumeAmmo(RoomId, match.Id, "blue"));

        Assert.False(service.TryConsumeAmmo(RoomId, match.Id, "blue"));
        var tank = Assert.Single(service.GetSnapshot(RoomId, match).Tanks);
        Assert.False(tank.CanFire);
        Assert.Equal(0, tank.AmmoCount);
        Assert.Equal(0, tank.AmmoGaugeWidth);
        Assert.InRange(tank.RechargeRemainingMs, 0, 5000);
    }

    [Fact]
    public void StartingANewMatchClearsThePreviousTankSnapshot()
    {
        var service = new MatchTankStateService();
        var firstMatch = NewMatch("blue");
        service.StartMatch(RoomId, firstMatch);
        Assert.True(service.TryUpdatePosition(RoomId, firstMatch.Id, "blue", 120, 240, 90));

        var nextMatch = NewMatch("blue");
        service.StartMatch(RoomId, nextMatch);

        var tank = Assert.Single(service.GetSnapshot(RoomId, nextMatch).Tanks);
        Assert.Null(tank.Position);
        Assert.Equal(5, tank.AmmoCount);
        Assert.Equal(90, tank.AmmoGaugeWidth);
        Assert.True(tank.CanFire);
    }

    private static Match NewMatch(string color)
        => new()
        {
            Id = Guid.NewGuid(),
            Participants =
            [
                new MatchParticipant
                {
                    Id = Guid.NewGuid(),
                    TankColor = color,
                    IsDone = false
                }
            ]
        };
}
