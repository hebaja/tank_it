namespace TankIt.Api.Hubs.Dtos;

public sealed class RoomAvailabilityDto
{
    public string RoomId { get; init; } = "";
    public bool IsStarted { get; init; }
    public bool IsFull { get; init; }
    public string[] AvailableColors { get; init; } = [];
}
