using TankIt.Api.Simulation.Ai;

namespace TankIt.Api.Tests.Simulation.Ai;

internal sealed class FakeTank(string color, double x, double y, double angle = 0) : IAiBody
{
    public string Color { get; } = color;
    public double X { get; set; } = x;
    public double Y { get; set; } = y;
    public double Angle { get; set; } = angle;
    public bool IsAlive { get; set; } = true;
    public bool CanFire { get; set; } = true;

    public Point Position => new(X, Y);
}

internal sealed class FakeAiWorld : IAiWorld
{
    public double Now { get; set; }
    public List<FakeTank> Tanks { get; } = [];
    public Threat[] Threats { get; set; } = [];
    public Func<NavGrid> MakeGrid { get; set; } = () => new NavGrid(15, 15, 64);

    public NavGrid Grid() => MakeGrid();
    public IEnumerable<IAiBody> EnemiesOf(IAiBody self) => Tanks.Where(tank => tank.Color != self.Color);
    public IEnumerable<Threat> ThreatsTo(IAiBody self) => Threats;
}
