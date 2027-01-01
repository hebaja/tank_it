namespace TankIt.Api.Hubs.Dtos;

public sealed record BarrelPositionsDto(int X, int Y);

public sealed class RoomJoinedDto
{
    public string ConnectionId { get; init; } = "";
    public string RoomId { get; init; } = "";
    public Guid? ChampionshipId { get; init; } = new Guid();
    public string Mode { get; init; } = "single";
    public BarrelPositionsDto[] RandomBarrelPositions { get; init; } = [];
    public long RoomCreatedAt { get; init; } = 0;
    public PlayerInfo[] Players { get; init; } = [];
    public int DeathWallStep { get; init; } = -1;
    public LobbyDto? Lobby { get; init; }
    public MatchStateDto? MatchState { get; init; }
    /// <summary>The running match, when the server plays it (see MatchLoopService).</summary>
    public OnlineMatchDto? OnlineMatch { get; init; }
    public ChampionshipMatchInfoDto? MatchEnded { get; init; }
    public DestroyedTileDto[] DestroyedBlockTiles { get; init; } = [];
    public int[] DestroyedBarrelIndices { get; init; } = [];
    public TankScoreInfo[] TankScore { get; init; } = [];
    /// <summary>Colors of CPU-controlled seats, simulated by the human player's client.</summary>
    public string[] AiColors { get; init; } = [];
}
