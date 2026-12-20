namespace TankIt.Api.Hubs.Dtos;

public sealed class PlayerDisconnectedDto
{
    public Guid UserId { get; init; }
    public string Color { get; init; } = "";
    public int GracePeriodSeconds { get; init; }
}
