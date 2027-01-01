using TankIt.Api.Simulation.Ai;

namespace TankIt.Api.Tests.Simulation.Ai;

/// <summary>Same tests as <c>NavGrid.test.ts</c>.</summary>
public sealed class NavGridTests
{
    [Fact]
    public void FindPath_IsStraightOnAnEmptyGrid()
    {
        var grid = new NavGrid(5, 5, 64);

        Assert.Equal([new(1, 0), new(2, 0), new(3, 0)], grid.FindPath(new(0, 0), new(3, 0)));
    }

    [Fact]
    public void FindPath_GoesAroundHardBlocks()
    {
        var grid = new NavGrid(3, 3, 64);
        grid.SetKind(1, 0, TileKind.Hard);
        grid.SetKind(1, 1, TileKind.Hard);

        var path = grid.FindPath(new(0, 0), new(2, 0));

        Assert.Contains(new TileCoord(1, 2), path);
        Assert.Equal(new TileCoord(2, 0), path[^1]);
    }

    [Fact]
    public void FindPath_GoesThroughASoftBlockWhenTheDetourIsLong()
    {
        var grid = new NavGrid(15, 15, 64);
        for (var row = 0; row < 14; row++)
            grid.SetKind(7, row, TileKind.Hard);
        grid.SetKind(7, 0, TileKind.Soft);

        Assert.Equal([new(7, 0), new(8, 0)], grid.FindPath(new(6, 0), new(8, 0)));
    }

    [Fact]
    public void FindPath_IsEmptyWhenTheTargetIsWalledOff()
    {
        var grid = new NavGrid(3, 3, 64);
        for (var row = 0; row < 3; row++)
            grid.SetKind(1, row, TileKind.Hard);

        Assert.Empty(grid.FindPath(new(0, 0), new(2, 0)));
    }

    [Fact]
    public void WallStep_TurnsRingsBelowItIntoWallAndDoomsItsOwn()
    {
        var grid = new NavGrid(15, 15, 64, wallStep: 2, lastWarnedRing: 5);

        Assert.Equal(TileKind.Wall, grid.Kind(0, 7));
        Assert.Equal(TileKind.Wall, grid.Kind(1, 7));
        Assert.True(grid.IsDoomed(2, 7));
        Assert.False(grid.IsDoomed(3, 7));
        Assert.Equal(double.PositiveInfinity, grid.Cost(2, 7));
        Assert.True(grid.Cost(2, 7, allowDoomed: true) < double.PositiveInfinity);
    }

    [Fact]
    public void WallStep_DoomsNothingAfterTheFinalStep() =>
        Assert.False(new NavGrid(15, 15, 64, wallStep: 6, lastWarnedRing: 5).IsDoomed(6, 7));

    [Fact]
    public void FindNearest_EscapesADoomedRingTowardsTheCenter()
    {
        var grid = new NavGrid(15, 15, 64, wallStep: 1, lastWarnedRing: 5);

        var path = grid.FindNearest(
            new(1, 7),
            (col, row) => !grid.IsDoomed(col, row) && grid.Kind(col, row) == TileKind.Empty,
            allowDoomed: true);

        Assert.NotNull(path);
        Assert.Equal([new(2, 7)], path);
    }

    [Fact]
    public void LineOfSight_EndsAtSolidTiles()
    {
        var grid = new NavGrid(5, 5, 64);
        grid.SetKind(2, 0, TileKind.Soft);

        Assert.False(grid.HasLineOfSight(new(32, 32), new(288, 32)));
        Assert.Equal(new TileCoord(2, 0), grid.FirstBlocker(new(32, 32), new(288, 32)));
        Assert.True(grid.HasLineOfSight(new(32, 96), new(288, 96)));
    }
}
