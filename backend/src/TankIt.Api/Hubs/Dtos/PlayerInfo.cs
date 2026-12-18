namespace TankIt.Api.Hubs.Dtos;

public sealed class PlayerInfo
{
    public string ConnectionId { get; init; } = "";
    public string Color { get; init; } = "";
    public Guid UserId { get; init; }
    public string Username { get; init; } = "";
    public bool IsConnected { get; set; } = true;
    public bool IsAi { get; init; }
    public string? ControllerConnectionId { get; init; }
}
