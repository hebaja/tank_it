using System.Collections.Concurrent;
using TankIt.Api.Hubs.Dtos;

namespace TankIt.Api.Services;

/// <summary>Latest room state needed to bring a returning game client up to date.</summary>
public sealed class RoomGameStateService
{
    private sealed class State
    {
        public readonly object Gate = new();
        public readonly Dictionary<string, TankMoveRequest> Tanks = new(StringComparer.OrdinalIgnoreCase);
        public readonly Dictionary<(int X, int Y), BlockDestroyRequest> Blocks = [];
        public readonly HashSet<int> Barrels = [];
        public readonly Dictionary<string, TankDestroyRequest> DestroyedTanks = new(StringComparer.OrdinalIgnoreCase);
        public TankScoreInfo[] Score = [];
        public string[] ActiveColors = [];
        public Guid? MatchId;
    }

    private readonly ConcurrentDictionary<string, State> _rooms = new(StringComparer.Ordinal);

    public void StartMatch(string roomId, Guid matchId, TankScoreInfo[] score, string[] activeColors)
    {
        var state = _rooms.GetOrAdd(roomId, _ => new State());
        lock (state.Gate)
        {
            state.MatchId = matchId;
            state.Tanks.Clear();
            state.Blocks.Clear();
            state.Barrels.Clear();
            state.DestroyedTanks.Clear();
            state.Score = [.. score];
            state.ActiveColors = [.. activeColors];
        }
    }

    public void TankMoved(TankMoveRequest request)
    {
        var state = _rooms.GetOrAdd(request.RoomId, _ => new State());
        lock (state.Gate) state.Tanks[request.PlayerId] = request;
    }

    public void BlockDestroyed(BlockDestroyRequest request)
    {
        var state = _rooms.GetOrAdd(request.RoomId, _ => new State());
        lock (state.Gate) state.Blocks[(request.TileX, request.TileY)] = request;
    }

    public void BarrelDestroyed(BarrelDestroyRequest request)
    {
        var state = _rooms.GetOrAdd(request.RoomId, _ => new State());
        lock (state.Gate) state.Barrels.Add(request.Index);
    }

    public void TankDestroyed(TankDestroyRequest request)
    {
        var state = _rooms.GetOrAdd(request.RoomId, _ => new State());
        lock (state.Gate)
        {
            state.DestroyedTanks[request.Color] = request;
            state.Tanks.Remove(request.Color);
        }
    }

    public RoomGameSnapshot GetSnapshot(string roomId)
    {
        if (!_rooms.TryGetValue(roomId, out var state)) return new RoomGameSnapshot();
        lock (state.Gate)
            return new RoomGameSnapshot
            {
                MatchId = state.MatchId,
                TankPositions = [.. state.Tanks.Values],
                DestroyedBlocks = [.. state.Blocks.Values],
                DestroyedBarrels = [.. state.Barrels],
                DestroyedTanks = [.. state.DestroyedTanks.Values],
                TankScore = [.. state.Score],
                ActiveColors = [.. state.ActiveColors],
            };
    }
}
