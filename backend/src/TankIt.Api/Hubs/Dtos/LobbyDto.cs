namespace TankIt.Api.Hubs.Dtos;

/// <summary>Pre-match room state, broadcast whole on every change.</summary>
public sealed class LobbyDto
{
    public string RoomId { get; init; } = "";
    public string Mode { get; init; } = "single";
    public Guid? HostUserId { get; init; }
    public int MinPlayers { get; init; }
    public int MaxPlayers { get; init; }
    public bool Started { get; init; }
    /// <summary>One entry per user, in join order.</summary>
    public LobbyPlayerDto[] Players { get; init; } = [];
}

public sealed class LobbyPlayerDto
{
    public Guid UserId { get; init; }
    public string Username { get; init; } = "";
    public string Color { get; init; } = "";
    public bool Ready { get; init; }
    public bool IsAi { get; init; }
}
