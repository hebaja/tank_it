using TankIt.Api.Simulation.Ai;

namespace TankIt.Api.Simulation;

/// <summary>What a tank does during one tick.</summary>
/// <param name="Turn">-1 is counter-clockwise, 1 is clockwise.</param>
/// <param name="Drive">1 is forward (where the gun points), -1 is backward.</param>
/// <param name="Fire">True only on the tick the player presses the key.</param>
public readonly record struct TankInput(int Turn, int Drive, bool Fire);

public sealed class SimTank(string color, double x, double y, double angle) : IAiBody
{
    public string Color { get; } = color;
    public double X { get; internal set; } = x;
    public double Y { get; internal set; } = y;

    /// <summary>Degrees in [-180, 180). The gun points at <c>Angle + 90</c>, as in Phaser.</summary>
    public double Angle { get; internal set; } = angle;
    public bool IsAlive { get; internal set; } = true;
    public int Ammo { get; internal set; } = MatchRules.Ammo;

    /// <summary>Above zero while the tank cannot fire.</summary>
    public int ReloadTicksLeft { get; internal set; }
    public bool CanFire => ReloadTicksLeft == 0;

    public Box Box => new(X, Y, MatchRules.TankWidth(Color), MatchRules.TankHeight);
}

public sealed class SimBullet(int id, string color, double x, double y, double angle)
{
    public int Id { get; } = id;

    /// <summary>Color of the tank that fired it.</summary>
    public string Color { get; } = color;
    public double X { get; internal set; } = x;
    public double Y { get; internal set; } = y;

    /// <summary>Angle of the tank when it fired.</summary>
    public double Angle { get; } = angle;

    public Box Box => new(X, Y, MatchRules.BulletWidth, MatchRules.BulletHeight);
}

public sealed class SimBarrel(int index, double x, double y)
{
    public int Index { get; } = index;
    public double X { get; } = x;
    public double Y { get; } = y;

    /// <summary>Tick when a bullet hit it, or null while it stands.</summary>
    public int? DestroyedAt { get; internal set; }

    public Box Box => new(X, Y, MatchRules.BarrelSize, MatchRules.BarrelSize);
    public Box OilBox => new(X, Y, MatchRules.OilSize, MatchRules.OilSize);

    public bool HasOil(int tick) => DestroyedAt + MatchRules.OilDelayTicks <= tick;
}
