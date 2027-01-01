using TankIt.Api.Simulation;
using TankIt.Api.Simulation.Ai;

namespace TankIt.Api.Tests.Simulation.Ai;

/// <summary>Same tests as <c>AiController.test.ts</c>.</summary>
public sealed class AiControllerTests
{
    private readonly FakeAiWorld _world = new();
    private readonly FakeTank _bot = new("green", Center(7), Center(7));
    private readonly AiController _ai;

    public AiControllerTests()
    {
        _world.Tanks.Add(_bot);
        // No aim error: 0.5 maps to 0.
        _ai = new AiController(_world, () => 0.5);
    }

    [Fact]
    public void Attack_FiresOnceAligned()
    {
        AimAt(Enemy(7, 2).Position);

        var input = _ai.Think(_bot);

        Assert.Equal(AiState.Attack, _ai.State);
        Assert.Equal(new TankInput(0, 0, Fire: true), input);
    }

    [Fact]
    public void Attack_TurnsBeforeFiring()
    {
        AimAt(Enemy(12, 7).Position);
        _bot.Angle = AiController.WrapDegrees(_bot.Angle - 40);

        var input = _ai.Think(_bot);

        Assert.Equal(AiState.Attack, _ai.State);
        Assert.Equal(new TankInput(1, 0, Fire: false), input);
    }

    [Fact]
    public void Attack_RespectsTheFireCooldown()
    {
        AimAt(Enemy(7, 2).Position);

        Assert.True(_ai.Think(_bot).Fire);
        _world.Now += 16;
        Assert.False(_ai.Think(_bot).Fire);
    }

    [Fact]
    public void Hunt_FollowsAPathWhenNoEnemyIsVisible()
    {
        _world.MakeGrid = GridWithAWall;
        Enemy(12, 7);

        _ai.Think(_bot);

        Assert.Equal(AiState.Hunt, _ai.State);
    }

    [Fact]
    public void Hunt_ShootsASoftBlockInThePath()
    {
        _world.MakeGrid = () =>
        {
            var grid = new NavGrid(15, 15, 64);
            for (var row = 0; row < 15; row++)
                grid.SetKind(8, row, TileKind.Hard);
            grid.SetKind(8, 7, TileKind.Soft);
            return grid;
        };
        Enemy(12, 7);
        AimAt(new Point(Center(8), Center(7)));

        var input = _ai.Think(_bot);

        Assert.Equal(AiState.Hunt, _ai.State);
        Assert.True(input.Fire);
        Assert.Equal(0, input.Drive);
    }

    [Fact]
    public void Flee_LeavesATileTheDeathWallIsAboutToExplode()
    {
        (_bot.X, _bot.Y) = (Center(1), Center(7));
        _world.MakeGrid = () => new NavGrid(15, 15, 64, wallStep: 1, lastWarnedRing: 5);
        Enemy(7, 7);
        AimAt(new Point(Center(2), Center(7)));

        var input = _ai.Think(_bot);

        Assert.Equal(AiState.Flee, _ai.State);
        Assert.Equal(1, input.Drive);
    }

    [Fact]
    public void Dodge_LeavesTheLineOfABullet()
    {
        Enemy(1, 1);
        // Coming from the left along the bot's row, while the gun points up.
        _world.Threats = [new Threat(Center(4), Center(7), 400, 0)];
        AimAt(new Point(Center(7), Center(6)));

        var input = _ai.Think(_bot);

        Assert.Equal(AiState.Dodge, _ai.State);
        Assert.NotEqual(0, input.Drive);
        Assert.False(input.Fire);
    }

    [Fact]
    public void Dodge_IgnoresBulletsFlyingAway()
    {
        Enemy(1, 1);
        _world.Threats = [new Threat(Center(4), Center(7), -400, 0)];

        _ai.Think(_bot);

        Assert.NotEqual(AiState.Dodge, _ai.State);
    }

    [Fact]
    public void Cover_HidesFromAnEnemyWhileReloading()
    {
        _world.MakeGrid = () =>
        {
            var grid = new NavGrid(15, 15, 64);
            grid.SetKind(8, 6, TileKind.Hard);
            return grid;
        };
        Enemy(12, 6);
        _bot.CanFire = false;

        _ai.Think(_bot);

        Assert.Equal(AiState.Cover, _ai.State);
    }

    [Fact]
    public void StuckBot_BacksOut()
    {
        _world.MakeGrid = GridWithAWall;
        Enemy(12, 7);
        // Face the first waypoint so the bot starts by driving forward.
        var first = GridWithAWall().FindPath(new(7, 7), new(12, 7))[0];
        AimAt(new Point(Center(first.Col), Center(first.Row)));

        Assert.Equal(1, _ai.Think(_bot).Drive);

        // The bot never actually moves.
        var drives = new List<int>();
        for (_world.Now = 16; _world.Now <= 800; _world.Now += 16)
            drives.Add(_ai.Think(_bot).Drive);

        Assert.All(drives.Take(40), drive => Assert.Equal(1, drive));
        Assert.Equal(-1, drives[^1]);
    }

    [Fact]
    public void Idle_WithoutEnemies()
    {
        Assert.Equal(default, _ai.Think(_bot));
        Assert.Equal(AiState.Idle, _ai.State);
    }

    // ---- helpers ---------------------------------------------------------

    private static double Center(int tile) => tile * 64 + 32;

    private FakeTank Enemy(int col, int row)
    {
        var enemy = new FakeTank("blue", Center(col), Center(row));
        _world.Tanks.Add(enemy);
        return enemy;
    }

    private void AimAt(Point point) => _bot.Angle = AiController.HullAngleTowards(_bot.Position, point);

    private static NavGrid GridWithAWall()
    {
        var grid = new NavGrid(15, 15, 64);
        for (var row = 3; row <= 11; row++)
            grid.SetKind(9, row, TileKind.Hard);
        return grid;
    }
}
