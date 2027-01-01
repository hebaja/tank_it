namespace TankIt.Api.Simulation.Ai;

/// <summary>Shows a match to its bots.</summary>
public sealed class SimulationAiWorld(MatchSimulation simulation) : IAiWorld
{
    private const double BulletSpeed = MatchRules.BulletSpeed * MatchRules.TicksPerSecond;

    public double Now => simulation.Tick * 1000.0 / MatchRules.TicksPerSecond;

    public NavGrid Grid()
    {
        var arena = simulation.Arena;
        var grid = new NavGrid(
            arena.Width,
            arena.Height,
            arena.TileSize,
            simulation.WallStep,
            MatchRules.WallLastStep - 1);

        for (var y = 0; y < arena.Height; y++)
            for (var x = 0; x < arena.Width; x++)
                if (arena.IsHardBlock(x, y))
                    grid.SetKind(x, y, TileKind.Hard);
                else if (simulation.HasBlock(x, y))
                    grid.SetKind(x, y, TileKind.Soft);

        foreach (var barrel in simulation.Barrels)
        {
            var tile = grid.ToTile(new Point(barrel.X, barrel.Y));
            if (barrel.DestroyedAt is null)
                grid.SetKind(tile.Col, tile.Row, TileKind.Barrel);
            else if (barrel.HasOil(simulation.Tick))
                grid.SetOil(tile.Col, tile.Row);
        }

        return grid;
    }

    public IEnumerable<IAiBody> EnemiesOf(IAiBody self) =>
        simulation.Tanks.Where(tank => tank.IsAlive && tank.Color != self.Color);

    public IEnumerable<Threat> ThreatsTo(IAiBody self) =>
        from bullet in simulation.Bullets
        where bullet.Color != self.Color
        let forward = AiController.ForwardOf(bullet.Angle)
        select new Threat(bullet.X, bullet.Y, forward.X * BulletSpeed, forward.Y * BulletSpeed);
}
