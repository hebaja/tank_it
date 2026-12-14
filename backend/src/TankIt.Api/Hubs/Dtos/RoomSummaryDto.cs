namespace TankIt.Api.Hubs.Dtos;

/// <summary>A room as listed by GET /api/rooms.</summary>
public sealed class RoomSummaryDto
{
    public string RoomId { get; init; } = "";
    public string Mode { get; init; } = "single";
    public string HostUsername { get; init; } = "";
    public int PlayerCount { get; init; }
    public int MaxPlayers { get; init; }
    public string[] TakenColors { get; init; } = [];
    public long CreatedAt { get; init; }
}
