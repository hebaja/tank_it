namespace TankIt.Api.Simulation.Ai;

public enum TileKind
{
    Empty,
    /// <summary>Destructible block: blocks movement and shots until shot open.</summary>
    Soft,
    /// <summary>Indestructible block.</summary>
    Hard,
    /// <summary>Like a soft block, but leaves oil when shot.</summary>
    Barrel,
    /// <summary>Exploded death wall tile.</summary>
    Wall,
}

public readonly record struct TileCoord(int Col, int Row);

public readonly record struct Point(double X, double Y)
{
    public double DistanceTo(Point other) => Length(X - other.X, Y - other.Y);

    public static double Length(double x, double y) => Math.Sqrt(x * x + y * y);
}

/// <summary>
/// The arena as a tile grid, used by bots to find paths and check lines of
/// sight. Copy of <c>frontend/game/src/game/ai/NavGrid.ts</c>.
/// </summary>
public sealed class NavGrid
{
    private static readonly (int Col, int Row)[] Neighbours = [(1, 0), (-1, 0), (0, 1), (0, -1)];

    private readonly int _cols;
    private readonly int _rows;
    private readonly int _wallStep;
    private readonly int _lastWarnedRing;
    private readonly TileKind[] _kinds;
    private readonly bool[] _oil;

    /// <param name="cols">Width in tiles.</param>
    /// <param name="rows">Height in tiles.</param>
    /// <param name="tileSize">Side of a tile in pixels.</param>
    /// <param name="wallStep">
    /// Current death wall step, -1 before the first. Rings below it are walls and
    /// ring <paramref name="wallStep"/> is about to explode.
    /// </param>
    /// <param name="lastWarnedRing">Last ring the death wall warns about before its final step.</param>
    public NavGrid(int cols, int rows, int tileSize, int wallStep = -1, int lastWarnedRing = int.MaxValue)
    {
        _cols = cols;
        _rows = rows;
        TileSize = tileSize;
        _wallStep = wallStep;
        _lastWarnedRing = lastWarnedRing;
        _kinds = new TileKind[cols * rows];
        _oil = new bool[cols * rows];

        for (var row = 0; row < rows; row++)
            for (var col = 0; col < cols; col++)
                if (Ring(col, row) < wallStep)
                    _kinds[row * cols + col] = TileKind.Wall;
    }

    public int TileSize { get; }

    public TileKind Kind(int col, int row) => InBounds(col, row) ? _kinds[row * _cols + col] : TileKind.Hard;

    public void SetKind(int col, int row, TileKind kind)
    {
        // The death wall wins over anything that was there before.
        if (InBounds(col, row) && Kind(col, row) != TileKind.Wall)
            _kinds[row * _cols + col] = kind;
    }

    public void SetOil(int col, int row)
    {
        if (InBounds(col, row))
            _oil[row * _cols + col] = true;
    }

    /// <summary>True when the death wall will explode this tile at its next step.</summary>
    public bool IsDoomed(int col, int row) =>
        _wallStep >= 0 && _wallStep <= _lastWarnedRing && Ring(col, row) <= _wallStep;

    /// <summary>Blocks tanks and bullets.</summary>
    public bool IsSolid(int col, int row) => Kind(col, row) != TileKind.Empty;

    /// <summary>Can be opened by shooting it.</summary>
    public bool IsShootable(int col, int row) => Kind(col, row) is TileKind.Soft or TileKind.Barrel;

    public TileCoord ToTile(Point point) =>
        new((int)Math.Floor(point.X / TileSize), (int)Math.Floor(point.Y / TileSize));

    public Point Center(TileCoord tile) => new((tile.Col + 0.5) * TileSize, (tile.Row + 0.5) * TileSize);

    /// <summary>
    /// Cost of entering a tile, or infinity when impassable. Soft blocks and
    /// barrels are passable at a cost: the bot shoots them open on the way.
    /// Doomed tiles are impassable unless <paramref name="allowDoomed"/> (used to
    /// escape them).
    /// </summary>
    public double Cost(int col, int row, bool allowDoomed = false)
    {
        var kind = Kind(col, row);
        if (kind is TileKind.Hard or TileKind.Wall || (IsDoomed(col, row) && !allowDoomed))
            return double.PositiveInfinity;

        var cost = 1.0;
        if (kind is TileKind.Soft or TileKind.Barrel)
            cost += AiConfig.BlockCost;
        if (_oil[row * _cols + col])
            cost += AiConfig.OilCost;
        if (_wallStep >= 0 && Ring(col, row) == _wallStep + 1)
            cost += AiConfig.NearWallCost;
        return cost;
    }

    /// <summary>
    /// Cheapest path without diagonals. Leaves out the start tile. Empty when
    /// unreachable or already there.
    /// </summary>
    public TileCoord[] FindPath(TileCoord from, TileCoord to) =>
        FindNearest(from, (col, row) => col == to.Col && row == to.Row) ?? [];

    /// <summary>
    /// Cheapest path to the nearest tile (by path cost) satisfying
    /// <paramref name="goal"/>, within <paramref name="maxCost"/>. Null when none
    /// is found; empty when the start tile itself satisfies it.
    /// <paramref name="allowDoomed"/> lets the path cross tiles the death wall is
    /// about to explode, to escape them.
    /// </summary>
    public TileCoord[]? FindNearest(
        TileCoord from,
        Func<int, int, bool> goal,
        double maxCost = double.PositiveInfinity,
        bool allowDoomed = false)
    {
        if (!InBounds(from.Col, from.Row))
            return null;
        if (goal(from.Col, from.Row))
            return [];

        // Dijkstra without a queue: the grid is tiny.
        var count = _cols * _rows;
        var distance = new double[count];
        Array.Fill(distance, double.PositiveInfinity);
        var previous = new int[count];
        Array.Fill(previous, -1);
        var done = new bool[count];
        var start = from.Row * _cols + from.Col;
        distance[start] = 0;

        while (true)
        {
            var current = -1;
            for (var i = 0; i < count; i++)
                if (!done[i]
                    && !double.IsPositiveInfinity(distance[i])
                    && (current < 0 || distance[i] < distance[current]))
                    current = i;
            if (current < 0 || distance[current] > maxCost)
                return null;

            var (row, col) = Math.DivRem(current, _cols);
            if (current != start && goal(col, row))
                return Unwind(previous, current);
            done[current] = true;

            foreach (var (colStep, rowStep) in Neighbours)
            {
                var (nextCol, nextRow) = (col + colStep, row + rowStep);
                if (!InBounds(nextCol, nextRow))
                    continue;
                var next = nextRow * _cols + nextCol;
                if (done[next])
                    continue;
                var total = distance[current] + Cost(nextCol, nextRow, allowDoomed);
                if (total < distance[next])
                {
                    distance[next] = total;
                    previous[next] = current;
                }
            }
        }
    }

    /// <summary>True when a bullet flying between the points would not hit a solid tile.</summary>
    public bool HasLineOfSight(Point from, Point to) => FirstBlocker(from, to) is null;

    /// <summary>
    /// First solid tile between the points, or null. Looks every few pixels,
    /// which is plenty for 64 px tiles.
    /// </summary>
    public TileCoord? FirstBlocker(Point from, Point to)
    {
        var (dx, dy) = (to.X - from.X, to.Y - from.Y);
        var steps = Math.Max(1, (int)Math.Ceiling(Point.Length(dx, dy) / 6));
        for (var i = 1; i < steps; i++)
        {
            var tile = ToTile(new Point(from.X + dx * i / steps, from.Y + dy * i / steps));
            if (IsSolid(tile.Col, tile.Row))
                return tile;
        }
        return null;
    }

    private bool InBounds(int col, int row) => col >= 0 && row >= 0 && col < _cols && row < _rows;

    /// <summary>Distance of a tile from the arena edge: 0 is the outermost ring.</summary>
    private int Ring(int col, int row) => Math.Min(Math.Min(col, row), Math.Min(_cols - 1 - col, _rows - 1 - row));

    private TileCoord[] Unwind(int[] previous, int end)
    {
        var path = new List<TileCoord>();
        for (var i = end; previous[i] != -1; i = previous[i])
            path.Add(new TileCoord(i % _cols, i / _cols));
        path.Reverse();
        return [.. path];
    }
}
