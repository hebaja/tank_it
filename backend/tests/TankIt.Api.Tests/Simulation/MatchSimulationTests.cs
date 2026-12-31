using TankIt.Api.Models;
using TankIt.Api.Services;
using TankIt.Api.Simulation;

namespace TankIt.Api.Tests.Simulation;

public sealed class MatchSimulationTests
{
    private const int Tile = 64;
    private const int Second = MatchRules.TicksPerSecond;

    // Tank angles: the gun points at Angle + 90, so 0 aims down the screen.
    private const int Down = 0;
    private const int Left = 90;
    private const int Up = 180;
    private const int Right = -90;

    private static readonly TankInput Forward = new(0, 1, false);
    private static readonly TankInput Shoot = new(0, 0, true);

    [Theory]
    [InlineData(1, 150)]
    [InlineData(-1, -150)]
    public void Tank_Drives150PixelsPerSecondAlongItsGun(int drive, double distance)
    {
        var sim = Match(Open, [], ("blue", 7, 7, Right));
        var start = Tank(sim, "blue").X;

        Run(sim, Second, ("blue", new TankInput(0, drive, false)));

        Assert.Equal(start + distance, Tank(sim, "blue").X, 6);
        Assert.Equal(TileCenter(7), Tank(sim, "blue").Y, 6);
    }

    [Theory]
    [InlineData(0, 60)]
    [InlineData(1, 90)]
    public void Tank_TurnsFasterWhileDriving(int drive, double degrees)
    {
        var sim = Match(Open, [], ("blue", 7, 7, Down));

        Run(sim, Second / 2, ("blue", new TankInput(1, drive, false)));

        Assert.Equal(degrees, Tank(sim, "blue").Angle, 6);
    }

    [Fact]
    public void Tank_AngleStaysBetweenMinus180And180()
    {
        var sim = Match(Open, [], ("blue", 7, 7, Up));
        Assert.Equal(-180, Tank(sim, "blue").Angle);

        Run(sim, 1, ("blue", new TankInput(-1, 0, false)));

        Assert.Equal(178, Tank(sim, "blue").Angle);
    }

    [Theory]
    [InlineData('b')]
    [InlineData('H')]
    public void Tank_StopsAtABlock(char block)
    {
        var sim = Match(OpenWith((9, 7, block)), [], ("blue", 7, 7, Right));

        Run(sim, 2 * Second, ("blue", Forward));

        Assert.Equal(9 * Tile, Tank(sim, "blue").Box.Right, 6);
    }

    [Fact]
    public void Tank_SlidesAlongAWall()
    {
        var sim = Match(OpenWith((8, 6, 'H'), (8, 7, 'H'), (8, 8, 'H')), [], ("blue", 7, 7, -45));

        Run(sim, Second / 2, ("blue", Forward));

        var tank = Tank(sim, "blue");
        Assert.Equal(8 * Tile, tank.Box.Right, 6);
        Assert.Equal(TileCenter(7) + 75 * Math.Sqrt(0.5), tank.Y, 6);
    }

    [Fact]
    public void Tank_StopsAtTheArenaEdge()
    {
        var sim = Match(Open, [], ("blue", 1, 1, Up));

        Run(sim, 2 * Second, ("blue", Forward));

        Assert.Equal(0, Tank(sim, "blue").Box.Top, 6);
    }

    [Fact]
    public void Tank_StopsAtABarrel()
    {
        var sim = Match(Open, [(9, 7)], ("blue", 7, 7, Right));

        Run(sim, 2 * Second, ("blue", Forward));

        Assert.Equal(sim.Barrels[0].Box.Left, Tank(sim, "blue").Box.Right, 6);
    }

    [Fact]
    public void Tank_StopsAtAnotherTankWithoutPushingIt()
    {
        var sim = Match(Open, [], ("blue", 7, 7, Right), ("red", 7, 9, Up));

        Run(sim, 2 * Second, ("red", Forward));

        Assert.Equal(TileCenter(7), Tank(sim, "blue").Y);
        Assert.Equal(Tank(sim, "blue").Box.Bottom, Tank(sim, "red").Box.Top, 6);
    }

    [Fact]
    public void Bullet_LeavesTheGunAt400PixelsPerSecond()
    {
        var sim = Match(Open, [], ("blue", 3, 7, Right));
        var tank = Tank(sim, "blue");

        var events = Run(sim, 1, ("blue", Shoot));

        var bullet = Assert.Single(sim.Bullets);
        Assert.Equal([new BulletFired(bullet.Id, "blue")], events);
        Assert.Equal(tank.X + 20 + 400.0 / 60, bullet.X, 6);

        Run(sim, Second / 2);
        Assert.Equal(tank.X + 20 + 400.0 / 60 + 200, bullet.X, 6);
        Assert.Equal(tank.Y, bullet.Y, 6);
    }

    [Fact]
    public void Bullet_DestroysOneBlock()
    {
        var sim = Match(OpenWith((9, 7, 'b'), (10, 7, 'b')), [], ("blue", 7, 7, Right));

        var events = Run(sim, Second, ("blue", Shoot));

        Assert.False(sim.HasBlock(9, 7));
        Assert.True(sim.HasBlock(10, 7));
        Assert.Contains(new BlockDestroyed(9, 7), events);
        Assert.Equal(BulletHit.Block, Assert.Single(events.OfType<BulletRemoved>()).Hit);
        Assert.Empty(sim.Bullets);
    }

    [Fact]
    public void Bullet_DestroysABlockNextToTheGun()
    {
        var sim = Match(OpenWith((8, 7, 'b')), [], ("blue", 7, 7, Right));
        Run(sim, Second, ("blue", Forward));

        var events = Run(sim, 1, ("blue", Shoot));

        Assert.Contains(new BlockDestroyed(8, 7), events);
    }

    [Theory]
    [InlineData(9, BulletHit.HardBlock)]
    [InlineData(99, BulletHit.ArenaEdge)]
    public void Bullet_StopsAtAHardBlockOrTheArenaEdge(int hardBlockX, BulletHit expected)
    {
        var rows = hardBlockX < 15 ? OpenWith((hardBlockX, 7, 'H')) : Open;
        var sim = Match(rows, [], ("blue", 7, 7, Right));

        var events = Run(sim, 2 * Second, ("blue", Shoot));

        Assert.Equal(expected, Assert.Single(events.OfType<BulletRemoved>()).Hit);
        Assert.Empty(sim.Bullets);
        Assert.DoesNotContain(events, e => e is BlockDestroyed);
    }

    [Fact]
    public void Bullet_KillsAnotherTankButNotItsOwn()
    {
        var sim = Match(Open, [], ("blue", 5, 7, Right), ("red", 9, 7, Up));

        var events = Run(sim, Second, ("blue", Shoot));

        Assert.True(Tank(sim, "blue").IsAlive);
        Assert.False(Tank(sim, "red").IsAlive);
        Assert.Contains(new TankDestroyed("red", null), events);
        Assert.Equal(BulletHit.Tank, Assert.Single(events.OfType<BulletRemoved>()).Hit);
    }

    [Fact]
    public void Tanks_CanKillEachOther()
    {
        // Slightly turned, so the bullets pass each other.
        var sim = Match(Open, [], ("blue", 5, 7, Right + 6), ("red", 9, 7, Left + 6));

        var events = Run(sim, Second, ("blue", Shoot), ("red", Shoot));

        Assert.Equal(["blue", "red"], events.OfType<TankDestroyed>().Select(e => e.Color).Order());
    }

    [Fact]
    public void DeadTank_IgnoresInputAndDoesNotBlock()
    {
        var sim = Match(Open, [], ("blue", 5, 7, Right), ("red", 7, 7, Up));
        Run(sim, Second, ("blue", Shoot));
        var (x, y) = (Tank(sim, "red").X, Tank(sim, "red").Y);

        var events = Run(sim, 2 * Second, ("blue", Forward), ("red", new TankInput(1, 1, true)));

        Assert.Equal((x, y), (Tank(sim, "red").X, Tank(sim, "red").Y));
        Assert.Empty(events);
        Assert.True(Tank(sim, "blue").X > x);
    }

    [Fact]
    public void Bullets_OfDifferentTanksDestroyEachOther()
    {
        var sim = Match(Open, [], ("blue", 4, 7, Right), ("red", 10, 7, Left));

        var events = Run(sim, Second, ("blue", Shoot), ("red", Shoot));

        Assert.Equal(
            [BulletHit.Bullet, BulletHit.Bullet],
            events.OfType<BulletRemoved>().Select(e => e.Hit));
        Assert.All(sim.Tanks, tank => Assert.True(tank.IsAlive));
    }

    [Fact]
    public void Bullets_OfOneTankFlyTogether()
    {
        var sim = Match(Open, [], ("blue", 4, 7, Down));

        Run(sim, 1, ("blue", Shoot));
        Run(sim, 1, ("blue", Shoot));
        Run(sim, 5);

        Assert.Equal(2, sim.Bullets.Count);
    }

    [Fact]
    public void Tank_ReloadsFiveSecondsAfterItsFifthShot()
    {
        var sim = Match(Open, [], ("blue", 7, 7, Right));
        for (var shot = 0; shot < 5; shot++)
        {
            Assert.Equal(5 - shot, Tank(sim, "blue").Ammo);
            Assert.IsType<BulletFired>(Assert.Single(Run(sim, 1, ("blue", Shoot))));
        }
        Assert.Equal(0, Tank(sim, "blue").Ammo);

        Assert.Contains(new FireFailed("blue"), Run(sim, 1, ("blue", Shoot)));
        Run(sim, 5 * Second - 2);
        Assert.Equal(1, Tank(sim, "blue").ReloadTicksLeft);

        Assert.IsType<BulletFired>(Assert.Single(Run(sim, 1, ("blue", Shoot))));
        Assert.Equal(4, Tank(sim, "blue").Ammo);
    }

    [Fact]
    public void Barrel_LeavesOilThatSlowsTanks()
    {
        var sim = Match(Open, [(8, 7)], ("blue", 6, 7, Right), ("red", 8, 5, Down));

        var events = Run(sim, Second, ("blue", Shoot));

        Assert.Contains(new BarrelDestroyed(0), events);
        var barrel = sim.Barrels[0];
        Assert.False(barrel.HasOil(barrel.DestroyedAt!.Value + 23));
        Assert.True(barrel.HasOil(barrel.DestroyedAt!.Value + 24));

        var red = Tank(sim, "red");
        while (!red.Box.Overlaps(barrel.OilBox))
            Run(sim, 1, ("red", Forward));
        var (y, angle) = (red.Y, red.Angle);
        Run(sim, 6, ("red", Forward));
        Assert.Equal(y + 5, red.Y, 6);
        Run(sim, 6, ("red", new TankInput(1, 0, false)));
        Assert.Equal(angle + 6, red.Angle, 6);
    }

    [Fact]
    public void DeathWall_WarnsFirstAndThenTakesOneRingPerStep()
    {
        var sim = Match(Open, [], ("blue", 7, 7, Down));

        Assert.Empty(Run(sim, 25 * Second - 1));
        Assert.Equal(-1, sim.WallStep);
        Assert.Equal([new WallAdvanced(0)], Run(sim, 1));
        Assert.False(sim.HasDeathWall(0, 0));

        for (var step = 1; step <= 6; step++)
        {
            Assert.Empty(Run(sim, 10 * Second - 1));
            Assert.Equal([new WallAdvanced(step)], Run(sim, 1));
            Assert.True(sim.HasDeathWall(step - 1, 7));
            Assert.False(sim.HasDeathWall(step, 7));
        }

        Assert.Empty(Run(sim, 60 * Second));
        Assert.True(Tank(sim, "blue").IsAlive);
    }

    [Fact]
    public void DeathWall_KillsTanksThatTouchTheRing()
    {
        // Red sits on tile 1 and pokes into the outer ring; green stays clear of it.
        var sim = Match(Open, [], ("blue", 0, 0, Down), ("red", 7, 1, Up), ("green", 9, 1, Down));
        Run(sim, 10, ("red", Forward));

        var events = Run(sim, 35 * Second);

        Assert.Equal(
            [new TankDestroyed("blue", 0), new TankDestroyed("red", 0)],
            events.OfType<TankDestroyed>());
        Assert.True(Tank(sim, "green").IsAlive);
    }

    [Fact]
    public void DeathWall_StopsTanksAndBullets()
    {
        var sim = Match(OpenWith((0, 7, 'b')), [], ("blue", 2, 7, Left));
        Run(sim, 35 * Second);

        var events = Run(sim, Second, ("blue", Shoot));
        Assert.Equal(BulletHit.DeathWall, Assert.Single(events.OfType<BulletRemoved>()).Hit);
        Assert.False(sim.HasBlock(0, 7));

        Run(sim, 2 * Second, ("blue", Forward));
        Assert.Equal(Tile, Tank(sim, "blue").Box.Left, 6);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(3)]
    [InlineData(4)]
    public void RealArena_NeverPutsATankInsideSomethingSolid(int seed)
    {
        var random = new Random(seed);
        var map = new MapService();
        var sim = new MatchSimulation(
            map.Arena,
            TankColors.All,
            map.GetRandomPositions().Select(tile => (tile.X, tile.Y)));
        var inputs = TankColors.All.ToDictionary(color => color, _ => default(TankInput));

        while (sim.WallStep < MatchRules.WallLastStep)
        {
            foreach (var color in TankColors.All)
                inputs[color] = random.Next(20) == 0
                    ? new TankInput(random.Next(-1, 2), random.Next(-1, 2), random.Next(8) == 0)
                    : inputs[color] with { Fire = false };
            sim.Step(inputs);

            var alive = sim.Tanks.Where(tank => tank.IsAlive).ToArray();
            foreach (var tank in alive)
            {
                Assert.InRange(tank.Box.Left, -1e-6, 960);
                Assert.InRange(tank.Box.Right, 0, 960 + 1e-6);
                Assert.InRange(tank.Box.Top, -1e-6, 960);
                Assert.InRange(tank.Box.Bottom, 0, 960 + 1e-6);
                Assert.DoesNotContain(alive, other => other != tank && other.Box.Overlaps(tank.Box));
                Assert.DoesNotContain(sim.Barrels, b => b.DestroyedAt is null && b.Box.Overlaps(tank.Box));
                for (var y = 0; y < map.Arena.Height; y++)
                    for (var x = 0; x < map.Arena.Width; x++)
                        if (sim.HasBlock(x, y) || map.Arena.IsHardBlock(x, y) || sim.HasDeathWall(x, y))
                            Assert.False(new Box(TileCenter(x), TileCenter(y), Tile, Tile).Overlaps(tank.Box));
            }
        }
    }

    // ---- helpers ---------------------------------------------------------

    private static readonly string[] Open = [.. Enumerable.Repeat(new string('.', 15), 15)];

    /// <summary>An empty arena with blocks: 'b' can be destroyed, 'H' cannot.</summary>
    private static string[] OpenWith(params (int X, int Y, char Kind)[] blocks)
    {
        var rows = Open.Select(row => row.ToCharArray()).ToArray();
        foreach (var (x, y, kind) in blocks)
            rows[y][x] = kind;
        return [.. rows.Select(row => new string(row))];
    }

    private static MatchSimulation Match(
        string[] rows,
        (int X, int Y)[] barrels,
        params (string Color, int X, int Y, int Angle)[] tanks)
    {
        var (blocks, hardBlocks) = (new bool[15, 15], new bool[15, 15]);
        for (var y = 0; y < 15; y++)
            for (var x = 0; x < 15; x++)
            {
                blocks[x, y] = rows[y][x] == 'b';
                hardBlocks[x, y] = rows[y][x] == 'H';
            }
        var spawns = tanks.ToDictionary(
            tank => tank.Color,
            tank => new TankSpawn(TileCenter(tank.X), TileCenter(tank.Y), tank.Angle));

        return new MatchSimulation(
            new ArenaMap(15, 15, Tile, blocks, hardBlocks, spawns),
            tanks.Select(tank => tank.Color),
            barrels);
    }

    /// <summary>Holds the keys for some ticks; the fire key is pressed only on the first.</summary>
    private static List<MatchEvent> Run(
        MatchSimulation sim,
        int ticks,
        params (string Color, TankInput Input)[] inputs)
    {
        var held = inputs.ToDictionary(i => i.Color, i => i.Input);
        var events = new List<MatchEvent>();
        for (var tick = 0; tick < ticks; tick++)
        {
            events.AddRange(sim.Step(held));
            foreach (var color in held.Keys)
                held[color] = held[color] with { Fire = false };
        }
        return events;
    }

    private static SimTank Tank(MatchSimulation sim, string color) =>
        sim.Tanks.Single(tank => tank.Color == color);

    private static double TileCenter(int tile) => (tile + 0.5) * Tile;
}
