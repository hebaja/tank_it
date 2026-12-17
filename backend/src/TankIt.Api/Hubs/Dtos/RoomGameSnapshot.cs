namespace TankIt.Api.Hubs.Dtos;

public sealed class RoomGameSnapshot
{
    public Guid? MatchId { get; init; }
    public TankMoveRequest[] TankPositions { get; init; } = [];
    public BlockDestroyRequest[] DestroyedBlocks { get; init; } = [];
    public int[] DestroyedBarrels { get; init; } = [];
    public TankDestroyRequest[] DestroyedTanks { get; init; } = [];
    public TankScoreInfo[] TankScore { get; init; } = [];
    public string[] ActiveColors { get; init; } = [];
}
