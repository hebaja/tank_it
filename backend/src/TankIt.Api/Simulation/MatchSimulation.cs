using TankIt.Api.Models;

namespace TankIt.Api.Simulation;

/// <summary>
/// One match, advanced one tick at a time. It holds every rule of movement,
/// shooting and death, and knows nothing about time, players or the network:
/// the same inputs always give the same match.
/// </summary>
public sealed class MatchSimulation
{
    private readonly bool[,] _blocks;
    private readonly List<SimTank> _tanks;
    private readonly List<SimBarrel> _barrels;
    private readonly List<SimBullet> _bullets = [];
    private readonly List<MatchEvent> _events = [];
    private int _nextBulletId;

    /// <param name="arena">Map the match is played on.</param>
    /// <param name="colors">Tanks that play this match.</param>
    /// <param name="barrelTiles">Tiles where the barrels stand.</param>
    public MatchSimulation(
        ArenaMap arena,
        IEnumerable<string> colors,
        IEnumerable<(int X, int Y)> barrelTiles)
    {
        Arena = arena;
        _tanks = [.. colors.Select(color =>
        {
            var spawn = arena.Spawns[color];
            return new SimTank(color, spawn.X, spawn.Y, WrapDegrees(spawn.Angle));
        })];
        _barrels = [.. barrelTiles.Select((tile, index) =>
        {
            var box = TileBox(tile.X, tile.Y);
            return new SimBarrel(index, box.X, box.Y);
        })];

        _blocks = new bool[arena.Width, arena.Height];
        for (var y = 0; y < arena.Height; y++)
            for (var x = 0; x < arena.Width; x++)
                _blocks[x, y] = arena.IsBlock(x, y);
    }

    /// <summary>The map as the match started.</summary>
    public ArenaMap Arena { get; }

    public int Tick { get; private set; }

    /// <summary>-1 until the death wall gives its first warning.</summary>
    public int WallStep { get; private set; } = -1;

    public IReadOnlyList<SimTank> Tanks => _tanks;
    public IReadOnlyList<SimBullet> Bullets => _bullets;
    public IReadOnlyList<SimBarrel> Barrels => _barrels;

    /// <summary>True while a destructible block stands on the tile.</summary>
    public bool HasBlock(int x, int y) => _blocks[x, y];

    /// <summary>Tiles of the map whose block is gone.</summary>
    public IEnumerable<(int X, int Y)> DestroyedBlocks =>
        from x in Enumerable.Range(0, Arena.Width)
        from y in Enumerable.Range(0, Arena.Height)
        where Arena.IsBlock(x, y) && !_blocks[x, y]
        select (x, y);

    /// <summary>True when the death wall has taken the tile.</summary>
    public bool HasDeathWall(int x, int y) => Ring(x, y) < WallStep;

    /// <summary>Advances the match by one tick.</summary>
    /// <param name="inputs">Input per tank color; a missing tank stands still.</param>
    /// <returns>What happened, in order.</returns>
    public IReadOnlyList<MatchEvent> Step(IReadOnlyDictionary<string, TankInput> inputs)
    {
        Tick++;

        foreach (var tank in _tanks.Where(tank => tank.IsAlive))
            Control(tank, inputs.GetValueOrDefault(tank.Color));
        MoveBullets();
        AdvanceWall();

        MatchEvent[] events = [.. _events];
        _events.Clear();
        return events;
    }

    /// <summary>Takes a tank out of the match. The next step reports it as destroyed.</summary>
    public void RemoveTank(string color)
    {
        if (_tanks.Find(tank => tank.Color == color && tank.IsAlive) is SimTank tank)
            Kill(tank, null);
    }

    private void Control(SimTank tank, TankInput input)
    {
        if (tank.ReloadTicksLeft > 0 && --tank.ReloadTicksLeft == 0)
            tank.Ammo = MatchRules.Ammo;

        var onOil = _barrels.Any(barrel => barrel.HasOil(Tick) && tank.Box.Overlaps(barrel.OilBox));

        var turnSpeed = onOil ? MatchRules.TurnSpeedOnOil : MatchRules.TurnSpeed;
        if (input.Drive != 0)
            turnSpeed += MatchRules.DrivingTurnBonus;
        tank.Angle = WrapDegrees(tank.Angle + input.Turn * turnSpeed);

        // Before moving, so the bullet leaves from where the player saw the gun.
        if (input.Fire)
            Fire(tank);

        if (input.Drive != 0)
        {
            var distance = input.Drive * (onOil ? MatchRules.TankSpeedOnOil : MatchRules.TankSpeed);
            var (dx, dy) = GunDirection(tank.Angle);
            // One axis at a time, so a tank slides along the walls it hits.
            Move(tank, dx * distance, 0);
            Move(tank, 0, dy * distance);
        }
    }

    private void Fire(SimTank tank)
    {
        if (!tank.CanFire)
        {
            _events.Add(new FireFailed(tank.Color));
            return;
        }

        var (dx, dy) = GunDirection(tank.Angle);
        var bullet = new SimBullet(
            _nextBulletId++,
            tank.Color,
            tank.X + dx * MatchRules.MuzzleDistance,
            tank.Y + dy * MatchRules.MuzzleDistance,
            tank.Angle);
        _bullets.Add(bullet);
        _events.Add(new BulletFired(bullet.Id, bullet.Color));

        if (--tank.Ammo == 0)
            tank.ReloadTicksLeft = MatchRules.ReloadTicks;
    }

    /// <summary>Moves a tank along one axis, up to the first obstacle.</summary>
    private void Move(SimTank tank, double dx, double dy)
    {
        var size = tank.Box;
        var box = size with
        {
            X = Math.Clamp(tank.X + dx, size.Width / 2, ArenaWidth - size.Width / 2),
            Y = Math.Clamp(tank.Y + dy, size.Height / 2, ArenaHeight - size.Height / 2),
        };

        foreach (var obstacle in Obstacles(tank, box))
        {
            if (!box.Overlaps(obstacle))
                continue;

            box = (dx, dy) switch
            {
                ( > 0, _) => box with { X = obstacle.Left - box.Width / 2 },
                ( < 0, _) => box with { X = obstacle.Right + box.Width / 2 },
                (_, > 0) => box with { Y = obstacle.Top - box.Height / 2 },
                _ => box with { Y = obstacle.Bottom + box.Height / 2 },
            };
        }

        tank.X = box.X;
        tank.Y = box.Y;
    }

    private IEnumerable<Box> Obstacles(SimTank tank, Box box) =>
        TilesUnder(box).Where(tile => IsSolid(tile.X, tile.Y)).Select(tile => TileBox(tile.X, tile.Y))
            .Concat(_barrels.Where(barrel => barrel.DestroyedAt is null).Select(barrel => barrel.Box))
            .Concat(_tanks.Where(other => other.IsAlive && other != tank).Select(other => other.Box));

    private void MoveBullets()
    {
        foreach (var bullet in _bullets)
        {
            var (dx, dy) = GunDirection(bullet.Angle);
            bullet.X += dx * MatchRules.BulletSpeed;
            bullet.Y += dy * MatchRules.BulletSpeed;
        }

        // Bullets outlive the tank that fired them, so two tanks can kill each other.
        foreach (var bullet in _bullets.ToArray())
            if (Hit(bullet) is BulletHit hit)
                Remove(bullet, hit);

        foreach (var bullet in _bullets.ToArray())
        {
            if (!_bullets.Contains(bullet))
                continue; // Already hit by an earlier one.

            // Two quick shots of one tank overlap as they leave the gun: ignore them.
            if (_bullets.Find(b => b.Color != bullet.Color && b.Box.Overlaps(bullet.Box)) is SimBullet other)
            {
                Remove(bullet, BulletHit.Bullet);
                Remove(other, BulletHit.Bullet);
            }
        }
    }

    /// <summary>Applies the first thing a bullet runs into, if any.</summary>
    private BulletHit? Hit(SimBullet bullet)
    {
        var box = bullet.Box;
        if (box.Left < 0 || box.Top < 0 || box.Right > ArenaWidth || box.Bottom > ArenaHeight)
            return BulletHit.ArenaEdge;

        // Blocks come before walls: a bullet that touches both breaks the block.
        foreach (var (x, y) in TilesUnder(box))
        {
            if (!_blocks[x, y])
                continue;
            _blocks[x, y] = false;
            _events.Add(new BlockDestroyed(x, y));
            return BulletHit.Block;
        }

        foreach (var (x, y) in TilesUnder(box))
            if (IsSolid(x, y))
                return HasDeathWall(x, y) ? BulletHit.DeathWall : BulletHit.HardBlock;

        if (_barrels.Find(b => b.DestroyedAt is null && b.Box.Overlaps(box)) is SimBarrel barrel)
        {
            barrel.DestroyedAt = Tick;
            _events.Add(new BarrelDestroyed(barrel.Index));
            return BulletHit.Barrel;
        }

        if (_tanks.Find(t => t.IsAlive && t.Color != bullet.Color && t.Box.Overlaps(box)) is SimTank tank)
        {
            Kill(tank, wallRing: null);
            return BulletHit.Tank;
        }

        return null;
    }

    private void Remove(SimBullet bullet, BulletHit hit)
    {
        _bullets.Remove(bullet);
        _events.Add(new BulletRemoved(bullet.Id, hit, bullet.X, bullet.Y));
    }

    private void Kill(SimTank tank, int? wallRing)
    {
        tank.IsAlive = false;
        _events.Add(new TankDestroyed(tank.Color, wallRing));
    }

    /// <summary>
    /// Each step turns the ring warned by the previous one into wall. It kills
    /// the tanks that still touch the ring, so no tank is ever inside a wall.
    /// </summary>
    private void AdvanceWall()
    {
        var elapsed = Tick - MatchRules.WallStartTicks;
        if (elapsed < 0 || elapsed % MatchRules.WallStepTicks != 0 || WallStep == MatchRules.WallLastStep)
            return;

        WallStep++;
        _events.Add(new WallAdvanced(WallStep));

        for (var y = 0; y < Arena.Height; y++)
            for (var x = 0; x < Arena.Width; x++)
                if (HasDeathWall(x, y))
                    _blocks[x, y] = false;

        foreach (var tank in _tanks.Where(tank => tank.IsAlive))
            if (TilesUnder(tank.Box).Any(tile => HasDeathWall(tile.X, tile.Y)))
                Kill(tank, wallRing: WallStep - 1);
    }

    private double ArenaWidth => Arena.Width * Arena.TileSize;
    private double ArenaHeight => Arena.Height * Arena.TileSize;

    private bool IsSolid(int x, int y) => _blocks[x, y] || Arena.IsHardBlock(x, y) || HasDeathWall(x, y);

    /// <summary>Distance in tiles to the nearest edge of the arena.</summary>
    private int Ring(int x, int y) =>
        Math.Min(Math.Min(x, y), Math.Min(Arena.Width - 1 - x, Arena.Height - 1 - y));

    private Box TileBox(int x, int y) =>
        new((x + 0.5) * Arena.TileSize, (y + 0.5) * Arena.TileSize, Arena.TileSize, Arena.TileSize);

    /// <summary>Tiles a box inside the arena overlaps, row by row.</summary>
    private IEnumerable<(int X, int Y)> TilesUnder(Box box)
    {
        var (left, right) = TileRange(box.Left, box.Right);
        var (top, bottom) = TileRange(box.Top, box.Bottom);
        for (var y = top; y <= bottom; y++)
            for (var x = left; x <= right; x++)
                yield return (x, y);
    }

    private (int First, int Last) TileRange(double from, double to) => (
        (int)((from + Box.Tolerance) / Arena.TileSize),
        (int)((to - Box.Tolerance) / Arena.TileSize));

    private static (double X, double Y) GunDirection(double angle)
    {
        var radians = (angle + 90) * Math.PI / 180;
        return (Math.Cos(radians), Math.Sin(radians));
    }

    private static double WrapDegrees(double angle) => angle - 360 * Math.Floor((angle + 180) / 360);
}
