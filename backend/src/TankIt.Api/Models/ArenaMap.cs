namespace TankIt.Api.Models;

/// <summary>Start position in pixels and angle in degrees, as Phaser reads them.</summary>
public sealed record TankSpawn(double X, double Y, int Angle);

/// <summary>
/// The arena as the match starts: walls by tile and spawn points by tank color.
/// </summary>
public sealed class ArenaMap(
    int width,
    int height,
    int tileSize,
    bool[,] blocks,
    bool[,] hardBlocks,
    IReadOnlyDictionary<string, TankSpawn> spawns)
{
    /// <summary>Size in tiles.</summary>
    public int Width { get; } = width;
    public int Height { get; } = height;

    /// <summary>Side of a tile in pixels.</summary>
    public int TileSize { get; } = tileSize;

    public IReadOnlyDictionary<string, TankSpawn> Spawns { get; } = spawns;

    /// <summary>A block that a bullet destroys.</summary>
    public bool IsBlock(int x, int y) => blocks[x, y];

    /// <summary>A wall that stays for the whole match.</summary>
    public bool IsHardBlock(int x, int y) => hardBlocks[x, y];
}
