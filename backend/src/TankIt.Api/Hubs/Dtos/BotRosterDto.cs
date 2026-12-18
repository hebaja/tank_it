namespace TankIt.Api.Hubs.Dtos;

public sealed class BotRosterDto
{
    public string RoomId { get; init; } = "";
    public PlayerInfo[] Players { get; init; } = [];
}
