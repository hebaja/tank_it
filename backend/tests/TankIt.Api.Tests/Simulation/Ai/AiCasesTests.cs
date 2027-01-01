using System.Text;
using System.Text.Json;
using TankIt.Api.Simulation.Ai;

namespace TankIt.Api.Tests.Simulation.Ai;

/// <summary>
/// Plays the scenarios of <c>ai-cases.json</c> and expects the settings and keys
/// of the TypeScript bot. <c>aiCases.test.ts</c>, next to that file,
/// writes it and explains its format.
/// </summary>
public sealed class AiCasesTests
{
    private const int Size = 15;
    private const int Tile = 64;
    private const int LastWarnedRing = 5;
    private const string Digits = "0123456789abcdefghijklmnopqrstuvwxyz";

    private sealed record AiCase(
        string[] Grid,
        int WallStep,
        double[] Bot,
        int[] Reload,
        double[][] Enemies,
        double[][] Bullets,
        double[] Random,
        string Keys);

    private sealed record AiCases(Dictionary<string, double> Config, AiCase[] Cases);

    private static readonly AiCases Shared = JsonSerializer.Deserialize<AiCases>(
        File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "ai-cases.json")),
        JsonSerializerOptions.Web)!;

    [Fact]
    public void Bot_HasTheSameSettingsAsTheTypeScriptOne() => Assert.Equal(
        Shared.Config,
        typeof(AiConfig).GetFields().ToDictionary(
            field => JsonNamingPolicy.CamelCase.ConvertName(field.Name),
            field => (double)field.GetRawConstantValue()!));

    [Fact]
    public void Bot_PressesTheSameKeysAsTheTypeScriptOne()
    {
        Assert.NotEmpty(Shared.Cases);
        Assert.All(Shared.Cases, data => Assert.Equal(data.Keys, Play(data)));
    }

    private static string Play(AiCase data)
    {
        var tiles = data.Grid.Select(row => row.ToCharArray()).ToArray();
        var world = new FakeAiWorld { MakeGrid = () => BuildGrid(tiles, data.WallStep) };
        var bot = new FakeTank("bot", data.Bot[0], data.Bot[1], data.Bot[2]);
        var enemies = data.Enemies.Select((_, index) => new FakeTank($"enemy{index}", 0, 0)).ToArray();
        world.Tanks.AddRange(enemies);
        var randoms = 0;
        var ai = new AiController(world, () => data.Random[randoms++ % data.Random.Length]);

        var keys = new StringBuilder();
        for (var tick = 0; tick < data.Keys.Length / 2; tick++)
        {
            double At(double start, double speed) => start + speed * tick / 60;
            world.Now = tick * 1000.0 / 60;
            world.Threats = [.. data.Bullets.Select(b => new Threat(At(b[0], b[2]), At(b[1], b[3]), b[2], b[3]))];
            bot.CanFire = tick < data.Reload[0] || tick >= data.Reload[1];
            foreach (var (enemy, start) in enemies.Zip(data.Enemies))
            {
                (enemy.X, enemy.Y) = (At(start[0], start[2]), At(start[1], start[3]));
                enemy.IsAlive = tick < start[4];
            }

            var (turn, drive, fire) = ai.Think(bot);
            keys.Append(char.ToLowerInvariant(ai.State.ToString()[0]))
                .Append(Digits[(turn + 1) * 6 + (drive + 1) * 2 + (fire ? 1 : 0)]);

            bot.Angle = AiController.WrapDegrees(bot.Angle + turn * (drive == 0 ? 2 : 3));
            var forward = AiController.ForwardOf(bot.Angle);
            Point Ahead(double distance) => new(bot.X + forward.X * distance, bot.Y + forward.Y * distance);
            var grid = BuildGrid(tiles, data.WallStep);
            if (fire
                && grid.FirstBlocker(bot.Position, Ahead(1000)) is TileCoord hit
                && grid.IsShootable(hit.Col, hit.Row))
                tiles[hit.Row][hit.Col] = '.';
            var next = Ahead(drive * 2.5);
            var tile = grid.ToTile(next);
            if (!grid.IsSolid(tile.Col, tile.Row))
                (bot.X, bot.Y) = (next.X, next.Y);
        }
        return keys.ToString();
    }

    private static NavGrid BuildGrid(char[][] tiles, int wallStep)
    {
        var grid = new NavGrid(Size, Size, Tile, wallStep, LastWarnedRing);
        for (var row = 0; row < Size; row++)
            for (var col = 0; col < Size; col++)
                switch (tiles[row][col])
                {
                    case 'o': grid.SetOil(col, row); break;
                    case 's': grid.SetKind(col, row, TileKind.Soft); break;
                    case 'h': grid.SetKind(col, row, TileKind.Hard); break;
                    case 'b': grid.SetKind(col, row, TileKind.Barrel); break;
                }
        return grid;
    }
}
