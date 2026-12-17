namespace TankIt.Api.Hubs.Dtos;

public sealed class MatchTankStateDto
{
    public string Color { get; init; } = "";
    public bool IsAlive { get; init; }
    public PositionDto? Position { get; init; }
    public double? Rotation { get; init; }
    public int AmmoCount { get; init; } = 5;
    public double AmmoGaugeWidth { get; init; } = 90;
    public bool CanFire { get; init; } = true;
    public int RechargeRemainingMs { get; init; }
}

public sealed class MatchStateDto
{
    public Guid MatchId { get; init; }
    public MatchTankStateDto[] Tanks { get; init; } = [];
}
