namespace TankIt.Api.Hubs.Dtos;

public class MatchStartedDto
{
    public string RoomId { get; init; } = string.Empty;
    public Guid? ChampionshipId { get; init; } = new();
    public Guid MatchId { get; init; } = new();
    public string Mode { get; init; } = "single";
    public PlayerInfo[] Players { get; init; } = [];
    public string[] ActiveColors { get; init; } = [];
    /// <summary>Active colors controlled by the CPU, simulated by the human player's client.</summary>
    public string[] AiColors { get; init; } = [];
    public BarrelPositionsDto[] RandomBarrelPositions { get; set; } = [];
    public string[] Colors { get; set; } = [];
    public TankScoreInfo[] TankScore { get; init; } = [];
}
