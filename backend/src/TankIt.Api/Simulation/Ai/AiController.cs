namespace TankIt.Api.Simulation.Ai;

/// <summary>What a bot needs to know about a tank (itself or an enemy).</summary>
public interface IAiBody
{
    string Color { get; }
    double X { get; }
    double Y { get; }
    double Angle { get; }
    bool IsAlive { get; }
    bool CanFire { get; }
}

/// <summary>A bullet that may hit the bot. Velocity in pixels per second.</summary>
public readonly record struct Threat(double X, double Y, double VelocityX, double VelocityY);

/// <summary>The bot's view of the match.</summary>
public interface IAiWorld
{
    /// <summary>Time of the match in milliseconds.</summary>
    double Now { get; }

    /// <summary>The arena as it is now.</summary>
    NavGrid Grid();

    /// <summary>Other tanks.</summary>
    IEnumerable<IAiBody> EnemiesOf(IAiBody self);

    /// <summary>Bullets in the air that <paramref name="self"/> did not fire.</summary>
    IEnumerable<Threat> ThreatsTo(IAiBody self);
}

public enum AiState
{
    Idle,
    Flee,
    Dodge,
    Attack,
    Cover,
    Hunt,
}

/// <summary>
/// Rule-based brain of a CPU tank. It looks at the situation every
/// <see cref="AiConfig.ThinkIntervalMs"/> (its reaction time) and steers every
/// tick in between.
/// <para>
/// Priorities, highest first: flee a ring the death wall explodes next, dodge a
/// bullet, take cover while reloading in sight of an enemy, attack an enemy in
/// sight, and hunt the nearest one, shooting the blocks in the way.
/// </para>
/// <para>
/// Copy of <c>frontend/game/src/game/ai/AiController.ts</c>, which drives the
/// bots of Local Play. <c>AiCasesTests</c> checks that both decide the same.
/// </para>
/// </summary>
public sealed class AiController(IAiWorld world, Func<double> random)
{
    private const double BulletSpeed = MatchRules.BulletSpeed * MatchRules.TicksPerSecond;
    private static readonly TankInput Idle = default;

    private NavGrid? _grid;
    private Queue<TileCoord> _path = [];
    private IAiBody? _target;
    private double _aimAngle;
    private double _aimTolerance;
    private TankInput _dodge;
    private double _nextThinkAt;
    private double _lastFireAt = double.NegativeInfinity;
    private (string Color, Point Position, double Time)? _lastTargetSample;
    private (Point Position, double Time) _progress;
    private double _unstuckUntil;
    private int _unstuckTurn = 1;

    public AiState State { get; private set; } = AiState.Idle;

    /// <summary>Keys the bot holds during this tick.</summary>
    public TankInput Think(IAiBody self)
    {
        var now = world.Now;
        if (now >= _nextThinkAt)
        {
            Decide(self, now);
            _nextThinkAt = now + AiConfig.ThinkIntervalMs;
        }
        return Act(self, now);
    }

    // ---- decisions -------------------------------------------------------

    private void Decide(IAiBody self, double now)
    {
        var grid = world.Grid();
        _grid = grid;
        var position = PositionOf(self);
        var here = grid.ToTile(position);
        IAiBody[] enemies = [.. world.EnemiesOf(self).Where(enemy => enemy.IsAlive)];

        if (grid.IsDoomed(here.Col, here.Row))
        {
            State = AiState.Flee;
            Follow(grid.FindNearest(
                here,
                (col, row) => grid.Kind(col, row) == TileKind.Empty && !grid.IsDoomed(col, row),
                allowDoomed: true));
            return;
        }

        if (IncomingThreat(self, grid) is Threat threat)
        {
            State = AiState.Dodge;
            _dodge = DodgeInput(self, threat, grid);
            return;
        }

        if (enemies.Length == 0)
        {
            State = AiState.Idle;
            Follow(null);
            return;
        }

        IAiBody[] visible = [.. enemies
            .Where(enemy => DistanceBetween(self, enemy) <= AiConfig.MaxShootRangePx
                && grid.HasLineOfSight(position, PositionOf(enemy)))
            .OrderBy(enemy => DistanceBetween(self, enemy))];

        if (!self.CanFire)
        {
            // When nobody sees the bot, it just waits for its ammo.
            State = visible.Length > 0 ? AiState.Cover : AiState.Idle;
            Follow(visible.Length == 0 ? null : grid.FindNearest(
                here,
                (col, row) => grid.Kind(col, row) == TileKind.Empty
                    && enemies.All(enemy => !grid.HasLineOfSight(
                        grid.Center(new TileCoord(col, row)),
                        PositionOf(enemy))),
                AiConfig.CoverSearchTiles));
            return;
        }

        if (visible.Length > 0)
        {
            State = AiState.Attack;
            Follow(null);
            AimAt(self, visible[0], now);
            return;
        }

        State = AiState.Hunt;
        _target = enemies.MinBy(enemy => DistanceBetween(self, enemy))!;
        Follow(grid.FindPath(here, grid.ToTile(PositionOf(_target))));
    }

    private void Follow(TileCoord[]? path) => _path = new Queue<TileCoord>(path ?? []);

    /// <summary>Aims at where the target will be when the bullet lands.</summary>
    private void AimAt(IAiBody self, IAiBody target, double now)
    {
        var aimPoint = PositionOf(target);
        if (_lastTargetSample is var (color, seenAt, time)
            && color == target.Color
            && now > time
            && now - time < 1000)
        {
            var elapsed = (now - time) / 1000;
            var velocityX = (target.X - seenAt.X) / elapsed;
            var velocityY = (target.Y - seenAt.Y) / elapsed;
            var flight = DistanceBetween(self, target) / BulletSpeed;
            aimPoint = new Point(target.X + velocityX * flight, target.Y + velocityY * flight);
        }
        _lastTargetSample = (target.Color, PositionOf(target), now);

        _target = target;
        var error = (random() * 2 - 1) * AiConfig.AimErrorDeg;
        _aimAngle = HullAngleTowards(PositionOf(self), aimPoint) + error;
        _aimTolerance = ToleranceFor(PositionOf(self).DistanceTo(aimPoint));
    }

    private Threat? IncomingThreat(IAiBody self, NavGrid grid)
    {
        const double horizon = AiConfig.DodgeLookaheadMs / 1000;
        (Threat Threat, double Time)? first = null;
        foreach (var threat in world.ThreatsTo(self))
        {
            var (velocityX, velocityY) = (threat.VelocityX, threat.VelocityY);
            var speedSquared = velocityX * velocityX + velocityY * velocityY;
            if (speedSquared == 0)
                continue;
            var (x, y) = (self.X - threat.X, self.Y - threat.Y);
            var time = (x * velocityX + y * velocityY) / speedSquared;
            if (time <= 0 || time > horizon)
                continue;
            if (Point.Length(x - velocityX * time, y - velocityY * time) > AiConfig.DodgeRadiusPx)
                continue;
            if (!grid.HasLineOfSight(new Point(threat.X, threat.Y), PositionOf(self)))
                continue;
            if (first is null || time < first.Value.Time)
                first = (threat, time);
        }
        return first?.Threat;
    }

    /// <summary>Drives along the hull, away from the bullet's line of flight.</summary>
    private static TankInput DodgeInput(IAiBody self, Threat threat, NavGrid grid)
    {
        var speed = Point.Length(threat.VelocityX, threat.VelocityY);
        var (flightX, flightY) = (threat.VelocityX / speed, threat.VelocityY / speed);
        // Perpendicular of the flight line, pointing at us.
        var (x, y) = (self.X - threat.X, self.Y - threat.Y);
        var along = x * flightX + y * flightY;
        var (awayX, awayY) = (x - flightX * along, y - flightY * along);
        var length = Point.Length(awayX, awayY);
        // Dead centre: pick a side.
        (awayX, awayY) = length < 1 ? (-flightY, flightX) : (awayX / length, awayY / length);

        var forward = ForwardOf(self.Angle);
        var dot = forward.X * awayX + forward.Y * awayY;
        var drive = dot >= 0 ? 1 : -1;

        // Don't dodge into a wall.
        var probe = grid.ToTile(new Point(
            self.X + forward.X * drive * grid.TileSize * 0.75,
            self.Y + forward.Y * drive * grid.TileSize * 0.75));
        if (grid.IsSolid(probe.Col, probe.Row))
            drive = -drive;

        // Hull nearly parallel to the shot: moving along it barely helps, so
        // also turn to get sideways.
        var turn = Math.Abs(dot) < 0.35 ? 1 : 0;
        return new TankInput(turn, drive, Fire: false);
    }

    // ---- steering, every tick --------------------------------------------

    private TankInput Act(IAiBody self, double now)
    {
        if (now < _unstuckUntil)
            return new TankInput(_unstuckTurn, Drive: -1, Fire: false);

        var input = State switch
        {
            AiState.Dodge => _dodge,
            AiState.Attack when _target is { IsAlive: true } =>
                FaceAndShoot(self, _aimAngle, _aimTolerance, now),
            AiState.Flee or AiState.Cover or AiState.Hunt => FollowPath(self, now),
            _ => Idle,
        };
        TrackProgress(self, now, input);
        if (input.Fire)
            _lastFireAt = now;
        return input;
    }

    private TankInput FollowPath(IAiBody self, double now)
    {
        if (_grid is not NavGrid grid)
            return Idle;

        var position = PositionOf(self);
        while (_path.TryPeek(out var reached)
            && position.DistanceTo(grid.Center(reached)) <= AiConfig.WaypointReachPx)
            _path.Dequeue();
        if (!_path.TryPeek(out var next))
            return Idle;

        var center = grid.Center(next);
        // Shoot a block open before driving through it.
        return grid.IsShootable(next.Col, next.Row)
            ? FaceAndShoot(
                self,
                HullAngleTowards(position, center),
                ToleranceFor(position.DistanceTo(center)),
                now)
            : SteerTo(self, center);
    }

    private TankInput FaceAndShoot(IAiBody self, double desired, double tolerance, double now)
    {
        var difference = WrapDegrees(desired - self.Angle);
        // Stop turning only once aligned, or a narrow tolerance (far target)
        // could leave the bot stuck between the deadband and the tolerance.
        var deadband = Math.Min(AiConfig.TurnDeadbandDeg, tolerance);
        var fire = Math.Abs(difference) <= tolerance
            && self.CanFire
            && now - _lastFireAt >= AiConfig.FireCooldownMs;
        return new TankInput(TurnFor(difference, deadband), Drive: 0, fire);
    }

    private static TankInput SteerTo(IAiBody self, Point point)
    {
        var difference = WrapDegrees(HullAngleTowards(PositionOf(self), point) - self.Angle);
        // Waypoint behind us: back up instead of turning around.
        var reverse = Math.Abs(difference) > 135;
        if (reverse)
            difference = WrapDegrees(difference + 180);
        var drive = Math.Abs(difference) > AiConfig.DriveToleranceDeg ? 0 : reverse ? -1 : 1;
        return new TankInput(TurnFor(difference, AiConfig.TurnDeadbandDeg), drive, Fire: false);
    }

    private static int TurnFor(double difference, double deadband) =>
        Math.Abs(difference) <= deadband ? 0 : Math.Sign(difference);

    /// <summary>Detects a bot pushing against something and backs it out.</summary>
    private void TrackProgress(IAiBody self, double now, TankInput input)
    {
        var position = PositionOf(self);
        if (input.Drive == 0 || position.DistanceTo(_progress.Position) > 4)
        {
            _progress = (position, now);
            return;
        }
        if (now - _progress.Time < AiConfig.StuckMs)
            return;

        _unstuckUntil = now + AiConfig.UnstuckMs;
        _unstuckTurn = random() < 0.5 ? -1 : 1;
        _nextThinkAt = _unstuckUntil;
        _progress = (position, _unstuckUntil);
    }

    // ---- geometry --------------------------------------------------------

    /// <summary>Direction of the gun.</summary>
    public static Point ForwardOf(double angle)
    {
        var radians = (angle + 90) * Math.PI / 180;
        return new Point(Math.Cos(radians), Math.Sin(radians));
    }

    /// <summary>Tank angle at which the gun points from one point at another.</summary>
    public static double HullAngleTowards(Point from, Point to) =>
        Math.Atan2(to.Y - from.Y, to.X - from.X) * 180 / Math.PI - 90;

    public static double WrapDegrees(double angle) => ((angle + 180) % 360 + 360) % 360 - 180;

    private static double ToleranceFor(double distance) => distance <= 0
        ? 45
        : Math.Max(1.5, Math.Atan(AiConfig.AimSlackPx / distance) * 180 / Math.PI);

    private static Point PositionOf(IAiBody body) => new(body.X, body.Y);

    private static double DistanceBetween(IAiBody a, IAiBody b) => PositionOf(a).DistanceTo(PositionOf(b));
}
