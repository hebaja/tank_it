using System.Text.Json;
using TankIt.Api.Models;
using TankIt.Api.Services;

namespace TankIt.Api.Tests.Services;

public sealed class MapServiceTests
{
    [Fact]
    public void GetRandomPositions_ReturnsTenUniqueUnblockedNonSpawnTiles()
    {
        var service = new MapService();
        var (blocks, blocksHard, spawnTiles) = ReadBlockedMapTiles();

        var positions = service.GetRandomPositions();

        Assert.Equal(10, positions.Length);
        Assert.Equal(10, positions.Select(position => (position.X, position.Y)).Distinct().Count());
        Assert.All(positions, position =>
        {
            Assert.InRange(position.X, 0, 14);
            Assert.InRange(position.Y, 0, 14);
            var index = position.Y * 15 + position.X;
            Assert.Equal(0, blocks[index]);
            Assert.Equal(0, blocksHard[index]);
            Assert.DoesNotContain((position.X, position.Y), spawnTiles);
        });
    }

    [Fact]
    public void Arena_HasTheWallsOfTheMapFile()
    {
        var arena = new MapService().Arena;
        var (blocks, blocksHard, _) = ReadBlockedMapTiles();

        Assert.Equal((15, 15, 64), (arena.Width, arena.Height, arena.TileSize));
        for (var y = 0; y < arena.Height; y++)
            for (var x = 0; x < arena.Width; x++)
            {
                var index = y * arena.Width + x;
                Assert.Equal(blocks[index] != 0, arena.IsBlock(x, y));
                Assert.Equal(blocksHard[index] != 0, arena.IsHardBlock(x, y));
            }
    }

    [Fact]
    public void Arena_HasOneSpawnPerTankColor()
    {
        var arena = new MapService().Arena;

        Assert.Equal(TankColors.All.Order(), arena.Spawns.Keys.Order());
        Assert.Equal(new TankSpawn(32, 32, 0), arena.Spawns["blue"]);
        Assert.Equal(new TankSpawn(928, 32, 0), arena.Spawns["dark"]);
        Assert.Equal(new TankSpawn(32, 928, 180), arena.Spawns["red"]);
        Assert.Equal(new TankSpawn(928, 928, 180), arena.Spawns["green"]);
    }

    private static (int[] Blocks, int[] BlocksHard, HashSet<(int X, int Y)> SpawnTiles)
        ReadBlockedMapTiles()
    {
        using var stream = typeof(MapService).Assembly.GetManifestResourceStream(
            "TankIt.Api.Data.Map.tanks_map.json");
        Assert.NotNull(stream);
        using var document = JsonDocument.Parse(stream);
        var layers = document.RootElement.GetProperty("layers").EnumerateArray()
            .ToDictionary(layer => layer.GetProperty("name").GetString()!);

        int[] TileData(string layerName) => layers[layerName].GetProperty("data")
            .EnumerateArray()
            .Select(tile => tile.GetInt32())
            .ToArray();

        var spawnTiles = layers["tanks_spawn"].GetProperty("objects")
            .EnumerateArray()
            .Select(obj => (
                X: obj.GetProperty("x").GetInt32() / 64,
                Y: obj.GetProperty("y").GetInt32() / 64))
            .ToHashSet();

        return (TileData("blocks"), TileData("blocks_hard"), spawnTiles);
    }
}
