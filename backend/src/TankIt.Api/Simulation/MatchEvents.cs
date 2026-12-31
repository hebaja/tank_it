namespace TankIt.Api.Simulation;

/// <summary>
/// Something that happened during a tick and that positions alone do not tell,
/// such as an explosion to draw or a death to score.
/// </summary>
public abstract record MatchEvent;

public sealed record BulletFired(int BulletId, string Color) : MatchEvent;

/// <summary>The player pressed fire while the tank was reloading.</summary>
public sealed record FireFailed(string Color) : MatchEvent;

public sealed record BulletRemoved(int BulletId, BulletHit Hit, double X, double Y) : MatchEvent;

public sealed record BlockDestroyed(int TileX, int TileY) : MatchEvent;

public sealed record BarrelDestroyed(int Index) : MatchEvent;

/// <param name="Color">The tank that died.</param>
/// <param name="WallRing">Ring of the death wall that killed it, or null for a bullet.</param>
public sealed record TankDestroyed(string Color, int? WallRing) : MatchEvent;

public sealed record WallAdvanced(int Step) : MatchEvent;

public enum BulletHit
{
    ArenaEdge,
    Block,
    HardBlock,
    DeathWall,
    Barrel,
    Tank,
    Bullet,
}
