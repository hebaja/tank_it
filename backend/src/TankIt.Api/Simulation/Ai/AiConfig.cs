namespace TankIt.Api.Simulation.Ai;

/// <summary>
/// Tuning of the CPU tanks in online matches. Local Play has its own copy in
/// <c>frontend/game/src/game/config/ai.ts</c>, which explains each value:
/// change both together.
/// </summary>
public static class AiConfig
{
    public const double ThinkIntervalMs = 180;
    public const double FireCooldownMs = 450;
    public const double AimErrorDeg = 4;
    public const double AimSlackPx = 14;
    public const double MaxShootRangePx = 700;
    public const double TurnDeadbandDeg = 3;
    public const double DriveToleranceDeg = 30;
    public const double WaypointReachPx = 10;
    public const double DodgeLookaheadMs = 700;
    public const double DodgeRadiusPx = 34;
    public const double BlockCost = 6;
    public const double OilCost = 4;
    public const double NearWallCost = 8;
    public const double StuckMs = 700;
    public const double UnstuckMs = 450;
    public const double CoverSearchTiles = 8;
}
