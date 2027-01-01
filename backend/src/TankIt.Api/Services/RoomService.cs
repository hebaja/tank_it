namespace TankIt.Api.Services;

using System.Collections.Concurrent;
using System.Security.Cryptography;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;

public sealed class RoomService(
    MapService map,
    DeathWallService deathWall,
    ChampionshipService championships,
    MatchTankStateService matchTankState,
    ILogger<RoomService> logger,
    TimeProvider? timeProvider = null)
{
    public const int MinPlayersToStart = 2;
    public const int MaxPlayers = 4;

    /// <summary>A room created over REST that nobody joins is dropped after this long.</summary>
    public static readonly TimeSpan UnclaimedRoomTtl = TimeSpan.FromMinutes(2);

    // No 0/O or 1/I, so a code survives being read out loud.
    private const string CodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private const int CodeLength = 6;

    private readonly MapService _map = map;
    private readonly ILogger<RoomService> _logger = logger;
    private readonly ConcurrentDictionary<string, BarrelPositionsDto[]> _barrelsByRoom = new();
    private readonly ConcurrentDictionary<string, HashSet<(int X, int Y)>> _destroyedBlocksByRoom = new();
    private readonly ConcurrentDictionary<string, HashSet<int>> _destroyedBarrelsByRoom = new();
    private readonly ConcurrentDictionary<string, HashSet<string>> _members = new();
    private readonly ConcurrentDictionary<string, long> _roomCreatedAt = new();
    private readonly ConcurrentDictionary<string, PlayerInfo> _players = new();
    private readonly ConcurrentDictionary<(string RoomId, string ConnectionId), byte> _gameClients = new();
    private readonly ConcurrentDictionary<string, string> _botControllers = new();
    private readonly DeathWallService _deathWall = deathWall;
    private readonly ChampionshipService _championships = championships;
    private readonly MatchTankStateService _matchTankState = matchTankState;
    private readonly TimeProvider _time = timeProvider ?? TimeProvider.System;
    private readonly ConcurrentDictionary<string, Lobby> _lobbies = new();

    /// <summary>
    /// Pre-match state of one room. Seats are users, not connections: the lobby
    /// and game connections of one player share a seat. Guarded by lock(lobby),
    /// always taken before the room's member set.
    /// </summary>
    private sealed class Lobby(string roomId, GameMode mode, long createdAt)
    {
        public string RoomId { get; } = roomId;
        public GameMode Mode { get; } = mode;
        public long CreatedAt { get; } = createdAt;
        public Guid? HostUserId { get; set; }
        public string HostUsername { get; set; } = "";
        public List<Guid> JoinOrder { get; } = [];
        public HashSet<Guid> Ready { get; } = [];
        public bool Starting { get; set; }
        public bool Closed { get; set; }
    }

    public BarrelPositionsDto[] GetOrCreateBarrels(string roomId)
    {
        return _barrelsByRoom.GetOrAdd(roomId, id =>
        {
            var barrels = _map.GetRandomPositions();
            return barrels;
        });
    }

    public bool TryRemoveBarrels(string roomId) => _barrelsByRoom.TryRemove(roomId, out _);

    public bool TryGetBarrels(string roomId, out BarrelPositionsDto[]? barrels)
        => _barrelsByRoom.TryGetValue(roomId, out barrels);

    public BarrelPositionsDto[] RefreshBarrels(string roomId)
    {
        var barrels = _map.GetRandomPositions();
        _barrelsByRoom[roomId] = barrels;
        return barrels;
    }

    public void ResetMatchWorldState(string roomId)
    {
        _destroyedBlocksByRoom[roomId] = [];
        _destroyedBarrelsByRoom[roomId] = [];
    }

    public void RecordBlockDestroyed(string roomId, int tileX, int tileY)
    {
        var destroyed = _destroyedBlocksByRoom.GetOrAdd(roomId, _ => []);
        lock (destroyed)
            destroyed.Add((tileX, tileY));
    }

    public void RecordBarrelDestroyed(string roomId, int index)
    {
        var destroyed = _destroyedBarrelsByRoom.GetOrAdd(roomId, _ => []);
        lock (destroyed)
            destroyed.Add(index);
    }

    public DestroyedTileDto[] GetDestroyedBlockTiles(string roomId)
    {
        if (!_destroyedBlocksByRoom.TryGetValue(roomId, out var destroyed))
            return [];
        lock (destroyed)
            return [.. destroyed.Select(tile => new DestroyedTileDto { TileX = tile.X, TileY = tile.Y })];
    }

    public int[] GetDestroyedBarrelIndices(string roomId)
    {
        if (!_destroyedBarrelsByRoom.TryGetValue(roomId, out var destroyed))
            return [];
        lock (destroyed)
            return [.. destroyed.Order()];
    }

    public void TrackJoin(string roomId, string connectionId, string color, Guid userId = default, string username = "")
    {
        _members.AddOrUpdate(roomId,
            _ => [connectionId],
            (_roomId, set) =>
            {
                lock (set)
                {
                    // A reconnect gets a new SignalR connection id. Replace the
                    // old connection entry for this identity before adding it.
                    if (userId != default)
                    {
                        foreach (var oldId in set.Where(id =>
                                     _players.TryGetValue(id, out var player)
                                     && player.UserId == userId
                                     && id != connectionId).ToArray())
                        {
                            set.Remove(oldId);
                            _players.TryRemove(oldId, out var _);
                        }
                    }
                    set.Add(connectionId);
                }
                return set;
            }
        );
        _players[connectionId] = new PlayerInfo
        {
            ConnectionId = connectionId,
            Color = color,
            UserId = userId,
            Username = username,
            IsConnected = true,
        };
    }

    public void TransferConnection(
        string roomId,
        string sourceConnectionId,
        string targetConnectionId,
        string color,
        Guid userId,
        string username)
    {
        var members = _members.GetOrAdd(roomId, _ => []);
        lock (members)
        {
            members.Remove(sourceConnectionId);
            members.Add(targetConnectionId);
            _players.TryRemove(sourceConnectionId, out _);
            _players[targetConnectionId] = new PlayerInfo
            {
                ConnectionId = targetConnectionId,
                Color = color,
                UserId = userId,
                Username = username,
                IsConnected = true,
            };
        }
    }

    public void MarkDisconnected(string connectionId)
    {
        if (_players.TryGetValue(connectionId, out var player))
            player.IsConnected = false;
    }

    public async Task EvictRoomAsync(string roomId, HashSet<string> connections)
    {
        _members.TryRemove(roomId, out _); // already empty, safe
        CloseLobby(roomId);
        _barrelsByRoom.TryRemove(roomId, out _);
        _destroyedBlocksByRoom.TryRemove(roomId, out _);
        _destroyedBarrelsByRoom.TryRemove(roomId, out _);
        _matchTankState.RemoveRoom(roomId);
        _roomCreatedAt.TryRemove(roomId, out _);
        _deathWall.Stop(roomId);

        foreach (var connId in connections)
        {
            _players.TryRemove(connId, out _);
            _gameClients.TryRemove((roomId, connId), out _);
        }
        _botControllers.TryRemove(roomId, out _);

        // Soft-delete the series: mark it completed in the DB, then drop the hot
        // in-memory state so a later join in this room starts a fresh one. A live
        // match must survive room churn (e.g. the lobby -> game handoff); only
        // evict/finish series that are not in progress.
        if (_championships.TryGetByRoomId(roomId, out var championship)
            && championship is { Status: not ChampionshipStatus.InProgress })
            await _championships.CompleteAndEvictAsync(roomId);

        _logger.LogInformation("Room {RoomId} evicted", roomId);
    }

    public async Task<bool> TryEvictRoomAsync(string roomId)
    {
        if (!_members.TryGetValue(roomId, out var set))
            return false;

        HashSet<string> connections;
        lock (set)
            connections = [.. set];

        await EvictRoomAsync(roomId, connections);
        return true;
    }

    public async Task TrackLeave(string roomId, string connectionId)
    {
        _gameClients.TryRemove((roomId, connectionId), out _);

        if (!_members.TryGetValue(roomId, out var set))
        {
            _players.TryRemove(connectionId, out _);
            return;
        }

        bool wasMember;
        bool empty;
        lock (set)
        {
            wasMember = set.Remove(connectionId);
            empty = set.Count == 0;
        }
        RefreshBotController(roomId);

        // TrackDisconnect walks every room; only the rooms this connection was
        // in may drop its player record.
        if (!wasMember)
            return;

        if (_players.TryRemove(connectionId, out var leaving))
            ReleaseSeatIfGone(roomId, leaving.UserId);

        if (!empty)
            return;

        // Keep the room (barrels, death wall, room timestamp) alive while a match
        // is running so the game connection can take over from the lobby one.
        if (_championships.TryGetByRoomId(roomId, out var championship)
            && championship is { Status: ChampionshipStatus.InProgress })
            return;

        await EvictRoomAsync(roomId, set);
    }

    public Task TrackDisconnect(string connectionId)
    {
        MarkDisconnected(connectionId);
        return Task.CompletedTask;
    }

    public long TrackRoomCreation(string roomId)
    {
        return _roomCreatedAt.GetOrAdd(roomId, _ => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
    }

    public long GetRoomCreatedAt(string roomId)
    {
        return _roomCreatedAt.TryGetValue(roomId, out long createdAt) ? createdAt : 0;
    }

    public PlayerInfo[] GetRoomPlayers(string roomId)
    {
        if (!_members.TryGetValue(roomId, out var connections))
            return [];

        var players = new List<PlayerInfo>();
        lock (connections)
        {
            foreach (var connId in connections)
            {
                if (_players.TryGetValue(connId, out var info))
                    players.Add(info);
            }
        }
        // A lobby connection is not a running tank simulation. Expose the
        // registered game owner per human color so peers can identify orphans.
        var humanControllers = players
            .Where(p => p.IsConnected && _gameClients.ContainsKey((roomId, p.ConnectionId)))
            .GroupBy(p => p.Color)
            .ToDictionary(g => g.Key, g => g.OrderBy(p => p.ConnectionId, StringComparer.Ordinal).First().ConnectionId);
        players = players.Select(p => new PlayerInfo
        {
            ConnectionId = p.ConnectionId,
            Color = p.Color,
            UserId = p.UserId,
            Username = p.Username,
            IsAi = p.IsAi,
            IsConnected = p.IsConnected,
            ControllerConnectionId = humanControllers.GetValueOrDefault(p.Color),
        }).ToList();
        if (_championships.TryGetByRoomId(roomId, out var championship) && championship is not null)
        {
            _botControllers.TryGetValue(roomId, out var controller);
            lock (championship)
            {
                players.AddRange(championship.Participants.Where(p => p.IsAi).Select(p => new PlayerInfo
                {
                    ConnectionId = $"ai:{p.TankColor}",
                    Color = p.TankColor,
                    Username = p.Username ?? "Tank AI",
                    IsAi = true,
                    ControllerConnectionId = controller,
                }));
            }
        }
        return [.. players];
    }

    /// <summary>Tank color of a connection, or null when it has no seat in the room.</summary>
    public string? GetSeatColor(string roomId, string connectionId)
    {
        if (!_members.TryGetValue(roomId, out var connections))
            return null;
        lock (connections)
            return connections.Contains(connectionId) && _players.TryGetValue(connectionId, out var player)
                ? player.Color
                : null;
    }

    public void RegisterGameClient(string roomId, string connectionId)
    {
        _gameClients[(roomId, connectionId)] = 0;
        RefreshBotController(roomId);
    }

    public bool ControlsBots(string roomId, string connectionId)
        => _botControllers.TryGetValue(roomId, out var controller) && controller == connectionId;

    /// <summary>Keeps the bot lease on a connected, registered game client when one exists.</summary>
    public void RefreshBotController(string roomId)
    {
        if (!_members.TryGetValue(roomId, out var connections))
        {
            _botControllers.TryRemove(roomId, out _);
            return;
        }
        lock (connections)
        {
            bool IsEligible(string connId) =>
                _gameClients.ContainsKey((roomId, connId))
                && _players.TryGetValue(connId, out var info)
                && info.IsConnected;

            if (_botControllers.TryGetValue(roomId, out var current)
                && connections.Contains(current) && IsEligible(current))
                return;
            var next = connections.Where(IsEligible)
                .OrderBy(c => c, StringComparer.Ordinal).FirstOrDefault();
            if (next is null) _botControllers.TryRemove(roomId, out _);
            else _botControllers[roomId] = next;
        }
    }

    public string[] GetRoomIdsForConnection(string connectionId)
    {
        var rooms = new List<string>();
        foreach (var kvp in _members)
        {
            if (kvp.Value.Contains(connectionId))
                rooms.Add(kvp.Key);
        }
        return [.. rooms];
    }
    /// <summary>
    /// Seats the caller in the room, creating the room on first join. A seat is
    /// refused when the room is full, the color belongs to another player, or
    /// the match started without this user.
    /// </summary>
    public LobbyError? TryJoin(
        string roomId,
        string connectionId,
        string color,
        Guid userId,
        string username,
        GameMode mode,
        Func<LobbyError?>? admitParticipant = null)
    {
        while (true)
        {
            var lobby = _lobbies.GetOrAdd(roomId, id => new Lobby(id, mode, Now()));
            lock (lobby)
            {
                // Evicted between GetOrAdd and the lock: retry on a fresh lobby.
                if (lobby.Closed)
                    continue;

                if (lobby.Starting)
                    return LobbyError.StartInProgress;

                var seated = GetRoomPlayers(roomId);
                if (!seated.Any(p => p.UserId == userId))
                {
                    if (TryGetStartedChampionship(roomId, out var championship)
                        && !IsParticipant(championship!, userId))
                        return LobbyError.AlreadyStarted;

                    // AI seats occupy room capacity too; they carry no user id.
                    var seatsTaken = seated.Where(p => !p.IsAi).Select(p => p.UserId).Distinct().Count()
                        + seated.Count(p => p.IsAi);
                    if (seatsTaken >= MaxPlayers)
                        return LobbyError.RoomFull;
                }

                if (seated.Any(p => p.UserId != userId && p.Color == color))
                    return LobbyError.ColorTaken;

                if (admitParticipant?.Invoke() is LobbyError admissionError)
                    return admissionError;

                TrackJoin(roomId, connectionId, color, userId, username);
                if (!lobby.JoinOrder.Contains(userId))
                    lobby.JoinOrder.Add(userId);
                if (lobby.HostUserId is null)
                {
                    lobby.HostUserId = userId;
                    lobby.HostUsername = username;
                }
                return null;
            }
        }
    }

    /// <summary>Creates an empty room with a server-generated code. The caller hosts it.</summary>
    public RoomSummaryDto CreateRoom(GameMode mode, Guid hostUserId, string hostUsername)
    {
        PruneUnclaimedRooms(hostUserId);

        while (true)
        {
            var lobby = new Lobby(NewRoomCode(), mode, Now())
            {
                HostUserId = hostUserId,
                HostUsername = hostUsername,
            };
            if (_lobbies.TryAdd(lobby.RoomId, lobby))
            {
                lock (lobby)
                    return Summarize(lobby);
            }
        }
    }

    /// <summary>Rooms someone is waiting in, with a free seat and no match started yet.</summary>
    public RoomSummaryDto[] ListJoinableRooms()
    {
        PruneUnclaimedRooms();

        var rooms = new List<RoomSummaryDto>();
        foreach (var lobby in _lobbies.Values)
        {
            if (TryGetStartedChampionship(lobby.RoomId, out _))
                continue;

            RoomSummaryDto summary;
            lock (lobby)
            {
                if (lobby.Closed)
                    continue;
                summary = Summarize(lobby);
            }

            if (summary.PlayerCount > 0 && summary.PlayerCount < MaxPlayers)
                rooms.Add(summary);
        }

        return [.. rooms.OrderByDescending(r => r.CreatedAt)];
    }

    public GameMode? GetMode(string roomId)
        => _lobbies.TryGetValue(roomId, out var lobby) ? lobby.Mode : null;

    public LobbyDto? GetLobby(string roomId)
    {
        if (!_lobbies.TryGetValue(roomId, out var lobby))
            return null;

        // The series, once it exists, owns the mode.
        _championships.TryGetByRoomId(roomId, out var championship);
        var started = championship is { Status: not ChampionshipStatus.Pending };
        var mode = championship?.Mode ?? lobby.Mode;

        lock (lobby)
        {
            if (lobby.Closed)
                return null;

            var seats = GetRoomPlayers(roomId);
            var players = lobby.JoinOrder
                .Select(userId => (UserId: userId, Seat: seats.FirstOrDefault(s => s.UserId == userId)))
                .Where(p => p.Seat is not null)
                .Select(p => new LobbyPlayerDto
                {
                    UserId = p.UserId,
                    Username = p.Seat!.Username,
                    Color = p.Seat.Color,
                    Ready = lobby.Ready.Contains(p.UserId),
                })
                .ToArray();

            var aiPlayers = seats
                .Where(s => s.IsAi)
                .Select(s => new LobbyPlayerDto
                {
                    UserId = Guid.Empty,
                    Username = s.Username,
                    Color = s.Color,
                    Ready = true,
                    IsAi = true,
                })
                .ToArray();

            return new LobbyDto
            {
                RoomId = roomId,
                Mode = mode.ToWireValue(),
                HostUserId = EffectiveHost(lobby),
                MinPlayers = MinPlayersToStart,
                MaxPlayers = MaxPlayers,
                Started = started,
                Players = [.. players, .. aiPlayers],
            };
        }
    }

    public LobbyError? SetReady(string roomId, Guid userId, bool ready)
    {
        if (!_lobbies.TryGetValue(roomId, out var lobby))
            return LobbyError.NotInRoom;

        lock (lobby)
        {
            if (lobby.Closed || !lobby.JoinOrder.Contains(userId))
                return LobbyError.NotInRoom;
            if (TryGetStartedChampionship(roomId, out _))
                return LobbyError.AlreadyStarted;

            if (ready)
                lobby.Ready.Add(userId);
            else
                lobby.Ready.Remove(userId);
            return null;
        }
    }

    /// <summary>
    /// Claims the first start of the room for its host once enough players are
    /// in and all of them are ready. Pair every success with <see cref="EndStart"/>.
    /// </summary>
    public LobbyError? TryBeginStart(string roomId, Guid userId)
    {
        if (!_lobbies.TryGetValue(roomId, out var lobby))
            return LobbyError.NotInRoom;

        lock (lobby)
        {
            if (lobby.Closed || !lobby.JoinOrder.Contains(userId))
                return LobbyError.NotInRoom;
            if (EffectiveHost(lobby) != userId)
                return LobbyError.NotHost;
            if (lobby.Starting)
                return LobbyError.StartInProgress;
            // AI seats count toward the minimum and are always ready.
            var aiSeats = GetRoomPlayers(roomId).Count(p => p.IsAi);
            if (lobby.JoinOrder.Count + aiSeats < MinPlayersToStart)
                return LobbyError.NotEnoughPlayers;
            if (!lobby.JoinOrder.All(lobby.Ready.Contains))
                return LobbyError.NotAllReady;

            lobby.Starting = true;
            return null;
        }
    }

    /// <summary>Releases the start claim. A started match clears every ready flag.</summary>
    public void EndStart(string roomId, bool started)
    {
        if (!_lobbies.TryGetValue(roomId, out var lobby))
            return;

        lock (lobby)
        {
            lobby.Starting = false;
            if (started)
                lobby.Ready.Clear();
        }
    }

    private void ReleaseSeatIfGone(string roomId, Guid userId)
    {
        if (!_lobbies.TryGetValue(roomId, out var lobby))
            return;

        lock (lobby)
        {
            // The same user may still sit here through another connection.
            if (GetRoomPlayers(roomId).Any(p => p.UserId == userId))
                return;

            lobby.JoinOrder.Remove(userId);
            lobby.Ready.Remove(userId);
            if (lobby.HostUserId == userId)
                lobby.HostUserId = lobby.JoinOrder.Count > 0 ? lobby.JoinOrder[0] : null;
        }
    }

    private void CloseLobby(string roomId)
    {
        if (!_lobbies.TryRemove(roomId, out var lobby))
            return;

        lock (lobby)
            lobby.Closed = true;
    }

    /// <summary>
    /// Drops rooms created over REST that nobody joined in time, plus any the
    /// given user created earlier and never joined.
    /// </summary>
    private void PruneUnclaimedRooms(Guid? creatorUserId = null)
    {
        var cutoff = Now() - (long)UnclaimedRoomTtl.TotalMilliseconds;
        foreach (var (roomId, lobby) in _lobbies)
        {
            lock (lobby)
            {
                if (lobby.JoinOrder.Count > 0 || _members.ContainsKey(roomId))
                    continue;
                if (lobby.CreatedAt > cutoff && lobby.HostUserId != creatorUserId)
                    continue;
                lobby.Closed = true;
            }
            _lobbies.TryRemove(new KeyValuePair<string, Lobby>(roomId, lobby));
        }
    }

    // The creator of a REST room holds it before joining; until then, and once
    // no host is left, the earliest player still seated leads.
    private static Guid? EffectiveHost(Lobby lobby)
    {
        if (lobby.HostUserId is Guid host && lobby.JoinOrder.Contains(host))
            return host;
        return lobby.JoinOrder.Count > 0 ? lobby.JoinOrder[0] : lobby.HostUserId;
    }

    private RoomSummaryDto Summarize(Lobby lobby)
    {
        var seats = GetRoomPlayers(lobby.RoomId);
        var host = EffectiveHost(lobby);
        var hostUsername = seats.FirstOrDefault(s => s.UserId == host)?.Username;

        return new RoomSummaryDto
        {
            RoomId = lobby.RoomId,
            Mode = lobby.Mode.ToWireValue(),
            HostUsername = hostUsername ?? lobby.HostUsername,
            PlayerCount = seats.Select(s => s.UserId).Distinct().Count(),
            MaxPlayers = MaxPlayers,
            TakenColors = [.. seats.Select(s => s.Color).Distinct()],
            CreatedAt = lobby.CreatedAt,
        };
    }

    private bool TryGetStartedChampionship(string roomId, out Championship? championship)
        => _championships.TryGetByRoomId(roomId, out championship)
            && championship is { Status: not ChampionshipStatus.Pending };

    private static bool IsParticipant(Championship championship, Guid userId)
    {
        lock (championship)
            return championship.Participants.Any(p => p.UserId == userId);
    }

    private static string NewRoomCode()
        => RandomNumberGenerator.GetString(CodeAlphabet, CodeLength);

    private long Now() => _time.GetUtcNow().ToUnixTimeMilliseconds();
}
