using TankIt.Api.Simulation;

namespace TankIt.Api.Hubs.Dtos;

/// <summary>Keys held during one tick of the player's own screen.</summary>
public readonly record struct TankInputDto
{
    /// <summary>
    /// Number chosen by the player's page. Snapshots send the last one played
    /// back, so the page knows which inputs the server has not seen yet.
    /// </summary>
    public int Seq { get; init; }

    /// <summary>-1 is counter-clockwise, 1 is clockwise.</summary>
    public int Turn { get; init; }

    /// <summary>1 is forward, -1 is backward.</summary>
    public int Drive { get; init; }

    /// <summary>True only on the tick the key was pressed.</summary>
    public bool Fire { get; init; }
}

/// <summary>What a page needs to draw a match that is already running.</summary>
public sealed class OnlineMatchDto
{
    public DestroyedTileDto[] DestroyedBlocks { get; init; } = [];
    public int[] DestroyedBarrels { get; init; } = [];
    public MatchSnapshotDto Snapshot { get; init; } = new();
}

/// <summary>Everything that moves, sent 30 times per second.</summary>
public sealed class MatchSnapshotDto
{
    public Guid MatchId { get; init; }

    /// <summary>Ticks played, at 60 per second. 0 while the players' pages load.</summary>
    public int Tick { get; init; }

    /// <summary>-1 until the death wall gives its first warning.</summary>
    public int WallStep { get; init; } = -1;
    public SnapshotTankDto[] Tanks { get; init; } = [];
    public SnapshotBulletDto[] Bullets { get; init; } = [];

    /// <summary>What happened since the previous snapshot, in order.</summary>
    public MatchEvent[] Events { get; init; } = [];
}

public sealed class SnapshotTankDto
{
    public string Color { get; init; } = "";
    public double X { get; init; }
    public double Y { get; init; }
    public double Angle { get; init; }
    public bool IsAlive { get; init; }
    public int Ammo { get; init; }

    /// <summary>Above zero while the tank cannot fire.</summary>
    public int ReloadTicksLeft { get; init; }

    /// <summary><see cref="TankInputDto.Seq"/> of the last input played.</summary>
    public int LastInput { get; init; }
}

public sealed class SnapshotBulletDto
{
    public int Id { get; init; }
    public string Color { get; init; } = "";
    public double X { get; init; }
    public double Y { get; init; }
    public double Angle { get; init; }
}
