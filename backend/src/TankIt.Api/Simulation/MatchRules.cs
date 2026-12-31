using TankIt.Api.Services;

namespace TankIt.Api.Simulation;

/// <summary>
/// Numbers of an online match, in pixels, degrees and ticks. Local Play has its
/// own copy in <c>frontend/game/src/game/config</c>: change both together.
/// </summary>
public static class MatchRules
{
    public const int TicksPerSecond = 60;

    /// <summary>Pixels per tick.</summary>
    public const double TankSpeed = 150.0 / TicksPerSecond;
    public const double TankSpeedOnOil = 50.0 / TicksPerSecond;
    public const double BulletSpeed = 400.0 / TicksPerSecond;

    /// <summary>Degrees per tick; a tank that drives turns one degree faster.</summary>
    public const double TurnSpeed = 2;
    public const double TurnSpeedOnOil = 1;
    public const double DrivingTurnBonus = 1;

    // Body sizes are those of the sprites. They do not rotate with the tank.
    public const double TankHeight = 46;
    public const double BulletWidth = 8;
    public const double BulletHeight = 14;
    public const double BarrelSize = 24;
    public const double OilSize = 25;

    /// <summary>Distance from the center of the tank to where its bullets appear.</summary>
    public const double MuzzleDistance = 20;

    public const int Ammo = 5;
    /// <summary>All bullets come back at once, this long after the last one was fired.</summary>
    public const int ReloadTicks = 5 * TicksPerSecond;

    /// <summary>Time from the explosion of a barrel to its oil spill.</summary>
    public const int OilDelayTicks = 24;

    /// <summary>Death wall step 0 only warns; step N makes ring N-1 deadly.</summary>
    public const int WallLastStep = DeathWallTimer.MaxStep;
    public static readonly int WallStartTicks = Ticks(DeathWallTimer.StartDelay);
    public static readonly int WallStepTicks = Ticks(DeathWallTimer.RingInterval);

    /// <summary>The red sprite is slightly narrower than the others.</summary>
    public static double TankWidth(string color) => color == "red" ? 38 : 42;

    private static int Ticks(TimeSpan time) => (int)(time.TotalSeconds * TicksPerSecond);
}
