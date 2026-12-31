namespace TankIt.Api.Services;

using System.Reflection;
using DotTiled;
using DotTiled.Serialization;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;

/// <summary>
/// Loads the arena from the same Tiled map the game draws, which is embedded in
/// this assembly. Walls are the tiles of the "blocks" and "blocks_hard" layers.
/// </summary>
public class MapService
{
    private const string MapResource = "TankIt.Api.Data.Map.tanks_map.json";
    private const int BarrelCount = 10;

    private readonly (int X, int Y)[] _freeTiles;

    public ArenaMap Arena { get; }

    public MapService()
    {
        Arena = ReadArena(ReadMap());
        _freeTiles = [.. FreeTiles(Arena)];
    }

    /// <summary>Picks the tiles where the barrels of a match appear.</summary>
    public BarrelPositionsDto[] GetRandomPositions() =>
        [.. _freeTiles
            .OrderBy(_ => Random.Shared.Next())
            .Take(BarrelCount)
            .Select(tile => new BarrelPositionsDto(tile.X, tile.Y))];

    private static Map ReadMap()
    {
        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(MapResource)
            ?? throw new FileNotFoundException($"Embedded resource {MapResource} was not found");
        using var text = new StreamReader(stream);

        // The map is a single file: its tileset is embedded and it uses no templates.
        using var reader = new MapReader(
            text.ReadToEnd(),
            source => throw new NotSupportedException($"External tileset '{source}' in {MapResource}"),
            source => throw new NotSupportedException($"Object template '{source}' in {MapResource}"),
            _ => Optional.Empty);
        return reader.ReadMap();
    }

    private static ArenaMap ReadArena(Map map) => new(
        map.Width,
        map.Height,
        map.TileWidth,
        ReadWalls(map, "blocks"),
        ReadWalls(map, "blocks_hard"),
        ReadSpawns(map));

    private static bool[,] ReadWalls(Map map, string layerName)
    {
        var layer = Layer<TileLayer>(map, layerName);
        var walls = new bool[map.Width, map.Height];

        for (var y = 0; y < map.Height; y++)
            for (var x = 0; x < map.Width; x++)
                walls[x, y] = layer.GetGlobalTileIDAtCoord(x, y) != 0;

        return walls;
    }

    private static Dictionary<string, TankSpawn> ReadSpawns(Map map) =>
        Layer<ObjectLayer>(map, "tanks_spawn").Objects.ToDictionary(
            spawn => spawn.GetProperty<StringProperty>("type_color").Value,
            spawn => new TankSpawn(spawn.X, spawn.Y, spawn.GetProperty<IntProperty>("angle").Value));

    private static T Layer<T>(Map map, string name) where T : BaseLayer =>
        map.Layers.OfType<T>().FirstOrDefault(layer => layer.Name == name)
            ?? throw new InvalidOperationException(
                $"Layer '{name}' not found. Available: {string.Join(", ", map.Layers.Select(l => l.Name))}");

    private static IEnumerable<(int X, int Y)> FreeTiles(ArenaMap arena)
    {
        var spawnTiles = arena.Spawns.Values
            .Select(spawn => ((int)spawn.X / arena.TileSize, (int)spawn.Y / arena.TileSize))
            .ToHashSet();

        for (var y = 0; y < arena.Height; y++)
            for (var x = 0; x < arena.Width; x++)
                if (!arena.IsBlock(x, y) && !arena.IsHardBlock(x, y) && !spawnTiles.Contains((x, y)))
                    yield return (x, y);
    }
}
