namespace TankIt.Api.Hubs.Dtos;

public sealed class PlayerJoinedDto
{
    public string ConnectionId { get; init; } = "";
    public string Color { get; init; } = "";
    public Guid UserId { get; init; }
    public string Username { get; init; } = "";
    public Guid? ChampionshipId { get; init; } = new Guid();
    public bool IsAlive { get; init; } = true;
    public PositionDto? Position { get; init; }
    public double? Rotation { get; init; }
    public int AmmoCount { get; init; } = 5;
    public double AmmoGaugeWidth { get; init; } = 90;
    public bool CanFire { get; init; } = true;
    public int RechargeRemainingMs { get; init; }
}
