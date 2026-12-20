using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.SignalR;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Services;

namespace TankIt.Api.Hubs;

public class GameHub : Hub<IGameClient>
{
    private readonly ILogger<GameHub> _logger;
    private readonly RoomService _rooms;
    private readonly DeathWallService _deathWall;
    private readonly ChampionshipService _championships;
    private readonly SeatTransferService _seatTransfers;
    private readonly MatchSettlementService _settlement;
    private readonly ReconnectGraceService _reconnectGrace;
    private readonly IHubContext<GameHub, IGameClient> _hubContext;
    private readonly MatchTankStateService _matchTankState;

    public GameHub(
        ILogger<GameHub> logger,
        RoomService rooms,
        DeathWallService deathWall,
        ChampionshipService championships,
        SeatTransferService seatTransfers,
        MatchSettlementService settlement,
        ReconnectGraceService reconnectGrace,
        IHubContext<GameHub, IGameClient> hubContext,
        MatchTankStateService matchTankState)
        => (_logger, _rooms, _deathWall, _championships, _seatTransfers, _settlement, _reconnectGrace, _hubContext, _matchTankState) =
            (logger, rooms, deathWall, championships, seatTransfers, settlement, reconnectGrace, hubContext, matchTankState);

    public override async Task OnConnectedAsync()
    {
        _logger.LogInformation("Client connected: {ConnectionId}", Context.ConnectionId);
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        if (exception != null)
            _logger.LogWarning(exception, "Client disconnected with error: {ConnectionId}", Context.ConnectionId);
        else
            _logger.LogInformation("Client disconnected: {ConnectionId}", Context.ConnectionId);

        var roomIds = _rooms.GetRoomIdsForConnection(Context.ConnectionId);
        foreach (var roomId in roomIds)
        {
            var players = _rooms.GetRoomPlayers(roomId);
            var player = players.FirstOrDefault(p => p.ConnectionId == Context.ConnectionId);
            if (player is null)
                continue;

            // The lobby -> game handoff intentionally overlaps two connections
            // for one user. Losing the old connection must not mark the seat offline.
            if (players.Any(p => p.ConnectionId != Context.ConnectionId
                                 && p.UserId == player.UserId && p.IsConnected))
            {
                await _rooms.TrackLeave(roomId, Context.ConnectionId);
                continue;
            }

            // GetRoomPlayers returns copies; mark the stored seat itself.
            _rooms.MarkDisconnected(Context.ConnectionId);
            // A dropped controller must hand the bot lease over now, not after the grace period.
            _rooms.RefreshBotController(roomId);
            _reconnectGrace.Schedule(roomId, player.UserId, async () =>
            {
                await ExpireDisconnectedPlayerAsync(roomId, player);
            });
            await Clients.OthersInGroup(roomId).PlayerDisconnected(new PlayerDisconnectedDto
            {
                UserId = player.UserId,
                Color = player.Color,
                GracePeriodSeconds = (int)ReconnectGraceService.GracePeriod.TotalSeconds
            });
            await BroadcastLobbyAsync(roomId);
            await Clients.Group(roomId).BotRosterChanged(BotRoster(roomId));
        }

        await base.OnDisconnectedAsync(exception);
    }

    public Task<RoomJoinedDto> JoinRoom(string roomId, string color, string mode)
        => JoinRoomCore(roomId, color, mode, seatTransferToken: null);

    public Task<RoomJoinedDto> TransferSeat(
        string roomId,
        string color,
        string mode,
        string seatTransferToken)
    {
        if (string.IsNullOrWhiteSpace(seatTransferToken))
            throw new HubException("This seat transfer is invalid or expired.");

        return JoinRoomCore(roomId, color, mode, seatTransferToken);
    }

    public async Task<RoomAvailabilityDto> GetRoomAvailability(string roomId)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        return await _championships.GetRoomAvailabilityAsync(roomId);
    }

    public async Task<string> PrepareSeatTransfer(string roomId)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        var (userId, _) = CurrentUser();
        var player = _rooms.GetRoomPlayers(roomId)
            .FirstOrDefault(p => p.ConnectionId == Context.ConnectionId);
        if (player is null || player.UserId != userId)
            throw new HubException("This connection does not own a seat in this room.");

        var championship = await _championships.GetByRoomIdAsync(roomId)
            ?? throw new HubException("Championship for this room was not found.");
        if (!_championships.CanTransferParticipant(championship, userId, player.Color))
            throw new HubException("This seat cannot be transferred.");

        return _seatTransfers.Issue(
            roomId,
            championship.Id,
            userId,
            player.Color,
            Context.ConnectionId);
    }

    private async Task<RoomJoinedDto> JoinRoomCore(
        string roomId,
        string color,
        string mode,
        string? seatTransferToken)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");
        if (string.IsNullOrWhiteSpace(color))
            throw new HubException("color is required");
        if (!TankColors.IsValid(color))
            throw new HubException("Invalid tank color.");

        var gameMode = GameModeExtensions.FromWireValue(mode);
        var (userId, username) = CurrentUser();

        var championship = seatTransferToken is null
            ? (await _championships.GetOrCreateByRoomIdAsync(
                roomId,
                _rooms.GetMode(roomId) ?? gameMode)).Championship
            : await _championships.GetByRoomIdAsync(roomId)
                ?? throw new HubException("This seat transfer is invalid or expired.");

        string? sourceConnectionId = null;
        var validSeatTransfer = false;
        if (seatTransferToken is not null)
        {
            if (!_seatTransfers.TryConsume(
                    seatTransferToken,
                    roomId,
                    championship.Id,
                    userId,
                    color,
                    out var originalConnectionId))
            {
                throw new HubException("This seat transfer is invalid or expired.");
            }

            sourceConnectionId = originalConnectionId;
            validSeatTransfer = true;
        }

        var admissionResult = AddParticipantResult.InvalidTransfer;
        LobbyError? AdmitParticipant()
        {
            // A bot may own this color; TryJoin also checks seated AI players, this closes the race with AddBot.
            lock (championship)
            {
                if (championship.Participants.Any(p => p.IsAi
                    && string.Equals(p.TankColor, color, StringComparison.OrdinalIgnoreCase)))
                    return LobbyError.ColorTaken;
            }

            admissionResult = _championships.TryAddParticipant(
                championship,
                color,
                userId,
                username,
                validSeatTransfer);

            return admissionResult switch
            {
                AddParticipantResult.Added
                    or AddParticipantResult.AlreadySeated
                    or AddParticipantResult.Transferred => null,
                AddParticipantResult.InvalidColor => LobbyError.InvalidColor,
                AddParticipantResult.MatchStarted => LobbyError.AlreadyStarted,
                AddParticipantResult.RoomFull => LobbyError.RoomFull,
                AddParticipantResult.ColorTaken => LobbyError.ColorTaken,
                AddParticipantResult.InvalidTransfer => LobbyError.InvalidTransfer,
                AddParticipantResult.CpuRoom => LobbyError.CpuRoom,
                _ => LobbyError.InvalidTransfer,
            };
        }

        if (_rooms.TryJoin(
                roomId,
                Context.ConnectionId,
                color,
                userId,
                username,
                championship.Mode,
                AdmitParticipant) is LobbyError joinError)
            throw new HubException(joinError.ToMessage());

        var reconnected = _reconnectGrace.Cancel(roomId, userId);

        if (admissionResult == AddParticipantResult.Transferred)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, roomId);
            await Groups.RemoveFromGroupAsync(sourceConnectionId!, roomId);
            _rooms.TransferConnection(
                roomId,
                sourceConnectionId!,
                Context.ConnectionId,
                color,
                userId,
                username);

            await Clients.OthersInGroup(roomId).PlayerLeft(new PlayerLeftDto
            {
                ConnectionId = sourceConnectionId!
            });
        }
        else
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, roomId);
        }

        _rooms.TrackRoomCreation(roomId);
        _deathWall.EnsureStarted(roomId);

        await _championships.PersistAsync(championship);

        if (reconnected)
            await Clients.OthersInGroup(roomId).PlayerReconnected(new PlayerDisconnectedDto
            {
                UserId = userId,
                Color = color,
                GracePeriodSeconds = (int)ReconnectGraceService.GracePeriod.TotalSeconds
            });

        var barrels = _rooms.GetOrCreateBarrels(roomId);
        MatchStateDto? matchState = null;
        ChampionshipMatchInfoDto? matchEnded = null;
        var lastMatch = await _championships.GetLastMatchAsync(championship.Id);
        lock (championship)
        {
            if (lastMatch?.Status == MatchStatus.InProgress)
                matchState = _matchTankState.GetSnapshot(roomId, lastMatch);
            else if (lastMatch?.Status == MatchStatus.Completed)
            {
                matchEnded = BuildMatchEnded(championship, lastMatch);
                _deathWall.Stop(roomId);
            }
        }

        // The lobby -> game handoff briefly keeps two connections for the same
        // color. Expose one seat per color to clients, preferring the caller's
        // own connection so it gets the "(you)" marker in the lobby.
        var players = _rooms.GetRoomPlayers(roomId)
            .GroupBy(p => p.Color)
            .Select(g => g.FirstOrDefault(p => p.ConnectionId == Context.ConnectionId)
                ?? g.First())
            .ToArray();
        var joinedTankState = matchState?.Tanks.FirstOrDefault(
            tank => string.Equals(tank.Color, color, StringComparison.OrdinalIgnoreCase));

        await Clients.OthersInGroup(roomId).PlayerJoined(new PlayerJoinedDto
        {
            ConnectionId = Context.ConnectionId,
            Color = color,
            UserId = userId,
            Username = username,
            ChampionshipId = championship.Id,
            IsAlive = matchEnded is null && (joinedTankState?.IsAlive ?? true),
            Position = joinedTankState?.Position,
            Rotation = joinedTankState?.Rotation,
            AmmoCount = joinedTankState?.AmmoCount ?? 5,
            AmmoGaugeWidth = joinedTankState?.AmmoGaugeWidth ?? 90,
            CanFire = joinedTankState?.CanFire ?? true,
            RechargeRemainingMs = joinedTankState?.RechargeRemainingMs ?? 0
        });
        await BroadcastLobbyAsync(roomId);

        return new RoomJoinedDto
        {
            ConnectionId = Context.ConnectionId,
            RoomId = roomId,
            ChampionshipId = championship.Id,
            Mode = championship.Mode.ToWireValue(),
            RandomBarrelPositions = barrels,
            RoomCreatedAt = _rooms.GetRoomCreatedAt(roomId),
            Players = players,
            DeathWallStep = _deathWall.GetStep(roomId),
            Lobby = _rooms.GetLobby(roomId),
            MatchState = matchState,
            MatchEnded = matchEnded,
            DestroyedBlockTiles = _rooms.GetDestroyedBlockTiles(roomId),
            DestroyedBarrelIndices = _rooms.GetDestroyedBarrelIndices(roomId),
            TankScore = BuildTankScore(championship),
            AiColors = AiColorsOf(championship)
        };
    }

    private async Task ExpireDisconnectedPlayerAsync(string roomId, PlayerInfo player)
    {
        if (_rooms.GetRoomPlayers(roomId).Any(p => p.UserId == player.UserId && p.IsConnected))
            return;

        if (_championships.TryGetByRoomId(roomId, out var championship) && championship is not null)
        {
            if (championship.Status == ChampionshipStatus.Pending)
            {
                await _championships.TryRemoveParticipantAsync(championship.Id, player.Color);
            }
            else if (championship.Status == ChampionshipStatus.InProgress)
            {
                var match = await _championships.GetLastMatchAsync(championship.Id);
                if (match is not null)
                {
                    var schedule = false;
                    lock (championship)
                    {
                        var participant = match.Participants.FirstOrDefault(p => p.TankColor == player.Color);
                        if (participant is not null && !participant.IsDone && match.Status != MatchStatus.Completed)
                        {
                            participant.IsDone = true;
                            participant.IsMatchWinner = false;
                            participant.IsChampionshipWinner = false;
                            match.Deaths = (short)((match.Deaths ?? 0) + 1);
                            _settlement.RecordDeath(match.Id, participant.Id, null);
                            schedule = match.Participants.Count(p => !p.IsDone) <= 1;
                        }
                    }
                    await _championships.PersistAsync(championship);
                    if (schedule)
                        await _settlement.ScheduleAsync(championship.Id, match.Id, immediate: false);
                    await _hubContext.Clients.Group(roomId).TankDestroyed(new TankDestroyRequest
                    {
                        RoomId = roomId,
                        ChampionshipId = championship.Id.ToString(),
                        Color = player.Color
                    });
                }
            }
        }

        await _rooms.TrackLeave(roomId, player.ConnectionId);
        await _hubContext.Clients.Group(roomId).PlayerLeft(new PlayerLeftDto
        {
            ConnectionId = player.ConnectionId
        });
        if (_rooms.GetLobby(roomId) is { } lobby)
            await _hubContext.Clients.Group(roomId).LobbyUpdated(lobby);
    }

    public async Task SetReady(string roomId, bool ready)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        var (userId, _) = CurrentUser();
        if (_rooms.SetReady(roomId, userId, ready) is LobbyError error)
            throw new HubException(error.ToMessage());

        await BroadcastLobbyAsync(roomId);
    }

    private async Task BroadcastLobbyAsync(string roomId)
    {
        if (_rooms.GetLobby(roomId) is { } lobby)
            await Clients.Group(roomId).LobbyUpdated(lobby);
    }

    // The hub requires authorization, so every caller carries a JWT whose
    // subject is the user id (registered or guest).
    private (Guid UserId, string Username) CurrentUser()
    {
        if (!Guid.TryParse(Context.UserIdentifier, out var userId))
            throw new HubException("Authenticated user is required");

        var username = Context.User?.FindFirstValue(JwtRegisteredClaimNames.UniqueName)
            ?? Context.User?.FindFirstValue(ClaimTypes.Name)
            ?? "player";

        return (userId, username);
    }

    private async Task<Guid?> ResolveChampionshipIdAsync(string? champId, bool mustExist = false)
    {
        if (string.IsNullOrWhiteSpace(champId))
            return null;

        if (!Guid.TryParse(champId, out var id))
            throw new HubException("champId must be a valid GUID");

        if (mustExist && await _championships.GetAsync(id) is null)
            throw new HubException($"Championship {id} not found");

        return id;
    }

    public async Task LeaveRoom(string roomId, string? champId)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        _reconnectGrace.Cancel(roomId, CurrentUser().UserId);

        var color = _rooms.GetRoomPlayers(roomId)
            .FirstOrDefault(p => p.ConnectionId == Context.ConnectionId)?.Color;

        var championship = await ResolveChampionshipForLeaveAsync(roomId, champId);
        if (championship is not null
            && championship.Status != ChampionshipStatus.Completed
            && color is not null)
        {
            await _championships.TryRemoveParticipantAsync(championship.Id, color);
        }

        await Groups.RemoveFromGroupAsync(Context.ConnectionId, roomId);

        await _rooms.TrackLeave(roomId, Context.ConnectionId);
        await Clients.Group(roomId).BotRosterChanged(BotRoster(roomId));

        await Clients.OthersInGroup(roomId).PlayerLeft(new PlayerLeftDto
        {
            ConnectionId = Context.ConnectionId
        });
        await BroadcastLobbyAsync(roomId);
    }

    /// <summary>
    /// Fills every free color of the caller's room with a CPU seat so a single
    /// player can play against bots. The bots are simulated by the caller's
    /// client. Idempotent. Returns the CPU colors.
    /// </summary>
    public async Task<string[]> AddAiOpponents(string roomId)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        var (userId, _) = CurrentUser();
        var championship = await _championships.GetByRoomIdAsync(roomId)
            ?? throw new HubException($"Championship for Room {roomId} not found");

        lock (championship)
        {
            if (championship.Status != ChampionshipStatus.Pending)
                throw new HubException("CPU opponents can only be added before the first match");

            var humans = championship.Participants.Where(p => !p.IsAi).ToArray();
            if (humans.Length != 1 || humans[0].UserId != userId)
                throw new HubException("CPU opponents are only available when playing alone");

            foreach (var color in TankColors.All)
            {
                if (championship.Participants.Any(p => p.TankColor == color))
                    continue;

                championship.Participants.Add(new ChampionshipParticipant
                {
                    Id = Guid.NewGuid(),
                    ChampionshipId = championship.Id,
                    UserId = null,
                    Username = $"CPU {color}",
                    IsAi = true,
                    TankColor = color,
                });
            }
        }

        await _championships.PersistAsync(championship);

        var aiColors = AiColorsOf(championship);
        _logger.LogInformation(
            "AddAiOpponents | Room {RoomId} | Championship {ChampId} | ai={AiColors}",
            roomId, championship.Id, string.Join(",", aiColors));
        return aiColors;
    }

    private static string[] AiColorsOf(Championship championship)
    {
        lock (championship)
            return [.. championship.Participants.Where(p => p.IsAi).Select(p => p.TankColor)];
    }

    private async Task<Championship?> ResolveChampionshipForLeaveAsync(string roomId, string? champId)
    {
        // Prefer the explicit id, but fall back to the room mapping instead of throwing.
        if (!string.IsNullOrWhiteSpace(champId) && Guid.TryParse(champId, out var id))
            return await _championships.GetAsync(id);

        return await _championships.GetByRoomIdAsync(roomId);
    }

    public async Task TankMove(TankMoveRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");

        if (request.Position is null
            || !double.IsFinite(request.Position.X)
            || !double.IsFinite(request.Position.Y)
            || !double.IsFinite(request.Rotation))
            return;

        var color = ControlledColor(request.RoomId, request.PlayerId);
        if (color is null)
        {
            ValidateBotActor(request.RoomId, request.PlayerId);
            return;
        }

        if (_championships.TryGetByRoomId(request.RoomId, out var championship)
            && championship is not null)
        {
            lock (championship)
            {
                var match = championship.Matches
                    .OrderBy(m => m.SequenceNumber ?? 0)
                    .LastOrDefault();
                if (match is not null)
                {
                    if (match.Status != MatchStatus.InProgress)
                        return;

                    var participant = match.Participants.FirstOrDefault(
                        p => string.Equals(p.TankColor, color, StringComparison.OrdinalIgnoreCase));
                    if (participant is null || participant.IsDone)
                        return;

                    if (!_matchTankState.TryUpdatePosition(
                            request.RoomId,
                            match.Id,
                            color,
                            request.Position.X,
                            request.Position.Y,
                            request.Rotation))
                        return;
                }
            }
        }

        await Clients.OthersInGroup(request.RoomId).TankMoved(request);
    }

    private BotRosterDto BotRoster(string roomId)
        => new() { RoomId = roomId, Players = _rooms.GetRoomPlayers(roomId) };

    private void RequireRoomMember(string roomId)
    {
        if (!_rooms.GetRoomPlayers(roomId).Any(p => !p.IsAi && p.ConnectionId == Context.ConnectionId))
            throw new HubException("Only room members may manage AI participants");
    }

    public async Task<BotRosterDto> ClaimBotControl(string roomId)
    {
        RequireRoomMember(roomId);
        _rooms.RegisterGameClient(roomId, Context.ConnectionId);
        var roster = BotRoster(roomId);
        await Clients.Group(roomId).BotRosterChanged(roster);
        return roster;
    }

    public async Task<BotRosterDto> AddBot(string roomId, string color)
    {
        RequireRoomMember(roomId);
        if (color is not ("blue" or "red" or "green" or "dark"))
            throw new HubException("Invalid AI tank color");
        var championship = await _championships.GetByRoomIdAsync(roomId)
            ?? throw new HubException("Room championship was not found");
        lock (championship)
        {
            if (championship.Status != ChampionshipStatus.Pending)
                throw new HubException("AI participants can only change before the first match");
            if (championship.Participants.Any(p => p.TankColor == color)
                || _rooms.GetRoomPlayers(roomId).Any(p => p.Color == color))
                throw new HubException("Tank color is already occupied");
            if (championship.Participants.Count >= 4)
                throw new HubException("The room already has four participants");
            championship.Participants.Add(new ChampionshipParticipant
            {
                Id = Guid.NewGuid(),
                ChampionshipId = championship.Id,
                IsAi = true,
                TankColor = color,
                Username = "Tank AI",
            });
        }
        await _championships.PersistAsync(championship);
        await BroadcastLobbyAsync(roomId);
        var roster = BotRoster(roomId);
        await Clients.Group(roomId).BotRosterChanged(roster);
        return roster;
    }

    public async Task<BotRosterDto> RemoveBot(string roomId, string color)
    {
        RequireRoomMember(roomId);
        var championship = await _championships.GetByRoomIdAsync(roomId)
            ?? throw new HubException("Room championship was not found");
        lock (championship)
        {
            if (championship.Status != ChampionshipStatus.Pending)
                throw new HubException("AI participants can only change before the first match");
            var participant = championship.Participants.FirstOrDefault(p => p.IsAi && p.TankColor == color)
                ?? throw new HubException("AI participant was not found");
            championship.Participants.Remove(participant);
        }
        await _championships.PersistAsync(championship);
        await BroadcastLobbyAsync(roomId);
        var roster = BotRoster(roomId);
        await Clients.Group(roomId).BotRosterChanged(roster);
        return roster;
    }

    private void ValidateBotActor(string roomId, string color)
    {
        if (!_championships.TryGetByRoomId(roomId, out var championship) || championship is null) return;
        lock (championship)
            if (championship.Participants.Any(p => p.IsAi && p.TankColor == color)
                && !_rooms.ControlsBots(roomId, Context.ConnectionId))
                throw new HubException("This connection does not control the AI participant");
    }

    // TODO: Check removal of championshipId
    public async Task StartMatch(string roomId, string championshipId)
    {
        // PlayerInfo[] players;
        // Guid matchId;
        // BarrelPositionsDto[] barrels;

        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        /*
        var championship = await _championships.GetByRoomIdAsync(roomId)
            ?? throw new HubException($"Championship for Room {roomId} not found");
        {
            if (!_championships.TryStartNextMatch(championship.Id, out var match) || match is null)
                throw new HubException($"Could not start next match for championship {championship.Id}");

            await _championships.PersistAsync(championship);
            players = _rooms.GetRoomPlayers(roomId);
            matchId = match.Id;
        }
        */

        Championship? championship;

        if (Guid.TryParse(championshipId, out var id))
        {
            championship = await _championships.GetAsync(id);

            if (championship is not null
                && !string.Equals(championship.RoomId, roomId, StringComparison.Ordinal))
            {
                throw new HubException("Championship does not belong to this room");
            }
        }
        else
        {
            championship = await _championships.GetByRoomIdAsync(roomId);
        }

        if (championship is null)
            throw new HubException($"Championship for Room {roomId} not found");

        // The first start comes from the lobby: only the host, once everyone is
        // ready. Later starts (restart, next championship match) come from the game.
        var fromLobby = championship.Status == ChampionshipStatus.Pending;
        // Local Play's CPU room starts without the min-player or ready checks. Lobby bot
        // seats count toward the minimum and are ready, so the room still needs its humans ready.
        var hasCpuOpponents = CpuRooms.Is(roomId) && championship.Participants.Any(p => p.IsAi);
        if (fromLobby && _rooms.TryBeginStart(roomId, CurrentUser().UserId, hasCpuOpponents) is LobbyError startError)
            throw new HubException(startError.ToMessage());

        Match? match;
        var started = false;
        try
        {
            if (_settlement.HasPending(championship.Id))
                throw new HubException($"Match for championship {championship.Id} is still settling");

            if (!_championships.TryStartNextMatch(championship.Id, out match) || match is null)
                throw new HubException($"Could not start next match for championship {championship.Id}");

            await _championships.PersistAsync(championship);
            started = true;
        }
        finally
        {
            if (fromLobby)
                _rooms.EndStart(roomId, started);
        }

        var tankScore = BuildTankScore(championship);

        var barrels = _rooms.RefreshBarrels(roomId);
        var players = _rooms.GetRoomPlayers(roomId);

        _matchTankState.StartMatch(roomId, match);
        _rooms.ResetMatchWorldState(roomId);

        _deathWall.Restart(roomId);

        await Clients.Group(roomId).MatchStarted(new MatchStartedDto
        {
            RoomId = roomId,
            ChampionshipId = championship.Id,
            Mode = championship.Mode.ToWireValue(),
            MatchId = match.Id,
            Players = players,
            ActiveColors = [.. match.Participants.Select(p => p.TankColor)],
            AiColors = [.. match.Participants.Where(p => p.IsAi).Select(p => p.TankColor)],
            RandomBarrelPositions = barrels,
            TankScore = tankScore
        });
    }

    public async Task MatchEnd(MatchEndRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");

        Guid? championshipId = await ResolveChampionshipIdAsync(request.ChampionshipId, mustExist: true);
        if (championshipId is not Guid id)
        {
            _deathWall.Stop(request.RoomId);
            return;
        }

        var championship = await _championships.GetAsync(id)
            ?? throw new HubException($"No championship found for {id}");

        var match = await _championships.GetLastMatchAsync(id)
            ?? throw new HubException($"No match found for championship {id}");

        Guid? matchToSettle = null;
        var immediate = false;

        lock (championship)
        {
            if (match.Status == MatchStatus.Completed)
            {
                _logger.LogWarning(
                    "MatchEnd ignored: match {MatchId} in room {RoomId} is already completed",
                    match.Id, request.RoomId);
                return;
            }

            var alive = match.Participants.Count(p => !p.IsDone);
            if (alive > 1)
            {
                _logger.LogInformation(
                    "MatchEnd deferred: match {MatchId} in room {RoomId} still has {Alive} tanks alive server-side",
                    match.Id, request.RoomId, alive);
                return;
            }

            matchToSettle = match.Id;
            immediate = alive == 0;
        }

        if (matchToSettle is Guid matchId)
            await _settlement.ScheduleAsync(championship.Id, matchId, immediate);
    }

    public async Task BlockDestroy(BlockDestroyRequest request)
    {
        if (string.IsNullOrEmpty(request.RoomId))
            throw new HubException("roomId is required");
        if (!CanCurrentPlayerAct(request.RoomId))
            return;

        _rooms.RecordBlockDestroyed(request.RoomId, request.TileX, request.TileY);
        _logger.LogInformation("Block destroyed in {RoomId} at position {Position.X}:{Positions.Y}, tile {X}:{Y}",
            request.RoomId,
            request.Position.X,
            request.Position.Y,
            request.TileX,
            request.TileY);

        await Clients.OthersInGroup(request.RoomId).BlockDestroyed(request);
    }

    public async Task BarrelDestroy(BarrelDestroyRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");
        if (!CanCurrentPlayerAct(request.RoomId)
            || request.Index < 0
            || request.Index >= _rooms.GetOrCreateBarrels(request.RoomId).Length)
            return;

        _rooms.RecordBarrelDestroyed(request.RoomId, request.Index);

        await Clients.OthersInGroup(request.RoomId).BarrelDestroyed(request);
    }

    public async Task TankDestroy(TankDestroyRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");

        var championship = await _championships.GetByRoomIdAsync(request.RoomId)
            ?? throw new HubException($"Could not retrieve championship for Room {request.RoomId}");

        var match = await _championships.GetLastMatchAsync(championship.Id);

        if (match is null)
        {
            _logger.LogWarning("TankDestroy ignored: no match for room {RoomId}", request.RoomId);
            return;
        }

        var wallStep = ResolveWallStep(request);
        var reportingPlayer = _rooms.GetRoomPlayers(request.RoomId)
            .FirstOrDefault(p => p.ConnectionId == Context.ConnectionId);
        if (reportingPlayer is null)
            return;

        Guid? matchToSettle = null;
        var immediate = false;

        // TankDestroy calls from different connections run concurrently: serialize
        // death recording. Points are assigned later by MatchSettlementService so
        // deaths reported close together can share a score group.
        lock (championship)
        {
            if (match.Status == MatchStatus.Completed)
            {
                _logger.LogWarning(
                    "TankDestroy ignored: match {MatchId} in room {RoomId} is already completed",
                    match.Id, request.RoomId);
                return;
            }

            var participant = match.Participants.FirstOrDefault(p => p.TankColor == request.Color);
            if (participant is null)
            {
                _logger.LogWarning(
                    "TankDestroy ignored: no {Color} participant in match {MatchId} for room {RoomId}",
                    request.Color, match.Id, request.RoomId);
                return;
            }

            if (participant.IsDone)
            {
                _logger.LogWarning(
                    "TankDestroy ignored: {Color} already destroyed in match {MatchId} for room {RoomId}",
                    request.Color, match.Id, request.RoomId);
                return;
            }

            participant.IsDone = true;
            participant.IsMatchWinner = false;
            participant.IsChampionshipWinner = false;
            match.Deaths = (short)((match.Deaths ?? 0) + 1);

            _settlement.RecordDeath(match.Id, participant.Id, wallStep);

            var alive = match.Participants.Count(p => !p.IsDone);
            if (alive <= 1)
            {
                matchToSettle = match.Id;
                immediate = alive == 0;
            }

            _logger.LogInformation(
                "TankDestroy | Connection {ConnId} | Championship {ChampId} - Match {MatchId} - tank destroyed -> color={Color}, wallStep={WallStep}, alive={Alive}",
                Context.ConnectionId, championship.Id, match.Id, request.Color, wallStep, alive);
        }

        await _championships.PersistAsync(championship);
        await Clients.OthersInGroup(request.RoomId).TankDestroyed(request);

        if (matchToSettle is Guid matchId)
            await _settlement.ScheduleAsync(championship.Id, matchId, immediate);
    }

    private int? ResolveWallStep(TankDestroyRequest request)
    {
        if (request.WallStep is not int step)
            return null;
        if (step < 0 || step > DeathWallTimer.MaxStep)
            return null;

        var currentStep = _deathWall.GetStep(request.RoomId);
        if (currentStep < 0 || Math.Abs(step - currentStep) > 1)
            return null;

        return step;
    }

    private bool IsRoomPlayer(string roomId, string color)
        => _rooms.GetRoomPlayers(roomId).Any(p =>
            p.ConnectionId == Context.ConnectionId
            && string.Equals(p.Color, color, StringComparison.OrdinalIgnoreCase));

    private bool CanCurrentPlayerAct(string roomId)
    {
        var player = _rooms.GetRoomPlayers(roomId)
            .FirstOrDefault(p => p.ConnectionId == Context.ConnectionId);
        return player is not null && IsAliveRoomPlayer(roomId, player.Color);
    }

    private bool IsAliveRoomPlayer(string roomId, string color)
    {
        if (!IsRoomPlayer(roomId, color))
            return false;
        if (!_championships.TryGetByRoomId(roomId, out var championship) || championship is null)
            return true;

        lock (championship)
        {
            var match = championship.Matches
                .OrderBy(m => m.SequenceNumber ?? 0)
                .LastOrDefault();
            if (match is null)
                return true;
            if (match.Status != MatchStatus.InProgress)
                return false;

            var participant = match.Participants.FirstOrDefault(p =>
                string.Equals(p.TankColor, color, StringComparison.OrdinalIgnoreCase));
            return participant is { IsDone: false };
        }
    }

    private static ChampionshipMatchInfoDto BuildMatchEnded(Championship championship, Match match)
    {
        var isChampionship = championship.Mode == GameMode.Championship;
        return new ChampionshipMatchInfoDto
        {
            RoomId = championship.RoomId,
            Ft = isChampionship
                ? championship.Ft
                : (short)Math.Max(1, match.PlayerCount - 1),
            Mode = championship.Mode.ToWireValue(),
            ChampionshipId = championship.Id,
            MatchId = match.Id,
            ChampionshipStatus = championship.Status,
            MatchWinnerId = match.WinnerId,
            ChampionshipWinnerId = championship.WinnerId,
            TanksScore = [.. match.Participants.Select(p => new TankScoreInfo
            {
                Label = p.TankColor,
                User = p.IsAi ? "AI" : p.Username ?? p.User?.Username ?? "player",
                UserId = p.UserId,
                Color = p.TankColor,
                Score = isChampionship
                    ? championship.Participants.FirstOrDefault(cp => cp.TankColor == p.TankColor)?.Points
                    : p.Points,
                Placement = p.Placement,
                IsMatchWinner = p.IsMatchWinner,
                IsChampionshipWinner = isChampionship && championship.WinnerColor == p.TankColor
            })]
        };
    }

    private string? ControlledColor(string roomId, string color)
    {
        var player = _rooms.GetRoomPlayers(roomId)
            .FirstOrDefault(p => p.ConnectionId == Context.ConnectionId);
        if (player is not null && string.Equals(player.Color, color, StringComparison.OrdinalIgnoreCase))
            return player.Color;
        return ControlsAiColor(roomId, color) ? color : null;
    }

    private bool ControlsAiColor(string roomId, string color)
    {
        if (!_championships.TryGetByRoomId(roomId, out var championship) || championship is null)
            return false;
        lock (championship)
            return championship.Participants.Any(p => p.IsAi
                && string.Equals(p.TankColor, color, StringComparison.OrdinalIgnoreCase))
                && _rooms.ControlsBots(roomId, Context.ConnectionId);
    }

    private bool CanCurrentPlayerFire(string roomId, string color)
    {
        if (!IsRoomPlayer(roomId, color) && !ControlsAiColor(roomId, color))
            return false;
        if (!_championships.TryGetByRoomId(roomId, out var championship) || championship is null)
            return true;

        lock (championship)
        {
            var match = championship.Matches
                .OrderBy(m => m.SequenceNumber ?? 0)
                .LastOrDefault();
            if (match is null)
                return true;
            if (match.Status != MatchStatus.InProgress)
                return false;

            var participant = match.Participants.FirstOrDefault(p =>
                string.Equals(p.TankColor, color, StringComparison.OrdinalIgnoreCase));
            return participant is { IsDone: false }
                && _matchTankState.TryConsumeAmmo(roomId, match.Id, color);
        }
    }

    private static TankScoreInfo[] BuildTankScore(Championship championship)
    {
        lock (championship)
        {
            return championship.Mode == GameMode.Championship
                ? [.. championship.Participants.Select(p => new TankScoreInfo
                {
                    Label = p.TankColor,
                    User = p.IsAi ? "AI" : p.Username ?? "player",
                    UserId = p.UserId,
                    Color = p.TankColor,
                    Score = p.Points ?? 0,
                })]
                : [];
        }
    }

    public async Task ProjectileFire(ProjectileFireRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");

        ValidateBotActor(request.RoomId, request.OwnerId);
        ValidateBotActor(request.RoomId, request.Color);
        if (!CanCurrentPlayerFire(request.RoomId, request.Color))
            return;

        await Clients.OthersInGroup(request.RoomId).ProjectileFired(request);
    }

    public async Task ProjectileDestroy(ProjectileFireRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");

        ValidateBotActor(request.RoomId, request.OwnerId);
        ValidateBotActor(request.RoomId, request.Color);
        await Clients.OthersInGroup(request.RoomId).ProjectileDestroyed(request);
    }

    public async Task ProjectilesCollide(ProjectilesCollideRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.ProjectileA.RoomId))
            throw new HubException("roomId is required");
        if (!string.Equals(
                request.ProjectileA.RoomId,
                request.ProjectileB.RoomId,
                StringComparison.Ordinal))
            throw new HubException("projectiles must belong to the same room");

        // Send to the whole room, including both projectile owners. Owners can miss
        // the local collision due to simulation drift; the client handler is
        // idempotent, so duplicate deliveries are harmless.
        await Clients.Group(request.ProjectileA.RoomId).ProjectilesCollided(request);
    }

    public async Task FinishChampionship(string roomId)
    {
        if (string.IsNullOrWhiteSpace(roomId))
            throw new HubException("roomId is required");

        var championship = await _championships.GetByRoomIdAsync(roomId);
        if (championship is null)
            return;

        /*
        if (championship.Status != ChampionshipStatus.Completed || championship.WinnerId is null)
        {
            _logger.LogWarning("FinishChampionship ignored: champioship {ChampionshipId} in room {RoomId} is not complete",
                championship.Id, roomId);
            return;
        }
        */

        if (championship.Mode == GameMode.Championship
            && (championship.Status != ChampionshipStatus.Completed
                || championship.WinnerId is null))
        {
            _logger.LogWarning(
                "FinishChampionship ignored: championship {ChampionshipId} in room {RoomId} is not complete",
                championship.Id, roomId);
            return;
        }

        _settlement.Cancel(championship.Id);

        await _championships.CompleteAndEvictAsync(roomId);

        await Clients.Group(roomId).ChampionshipFinished(new ChampionshipFinishDto { RoomId = roomId });
    }

    public async Task ProjectileFireFail(ProjectileFireFailRequest request)
    {
        if (string.IsNullOrWhiteSpace(request.RoomId))
            throw new HubException("roomId is required");
        _logger.LogInformation("Projectile fire failed {Color}", request.Color);
        await Clients.OthersInGroup(request.RoomId).ProjectileFireFailed(request);
    }

    // TODO: FireProjectile(roomId, origin, angle) -> broadcast + server-side hit resolution.
    // TODO: OnDisconnectedAsync override -> mark player disconnected, start reconnection grace
}
