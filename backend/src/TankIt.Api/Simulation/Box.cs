namespace TankIt.Api.Simulation;

/// <summary>Collision box, given by its center. It never rotates.</summary>
public readonly record struct Box(double X, double Y, double Width, double Height)
{
    /// <summary>Boxes that only touch do not overlap, even after rounding.</summary>
    public const double Tolerance = 1e-6;

    public double Left => X - Width / 2;
    public double Right => X + Width / 2;
    public double Top => Y - Height / 2;
    public double Bottom => Y + Height / 2;

    public bool Overlaps(Box other) =>
        Right - other.Left > Tolerance
        && other.Right - Left > Tolerance
        && Bottom - other.Top > Tolerance
        && other.Bottom - Top > Tolerance;
}
