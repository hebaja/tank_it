using System.Collections.Concurrent;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;

namespace TankIt.Api.Services;

/// <summary>
/// Live tank positions and ammo state for the current match. Life state stays
/// on the match participants so it is persisted with the match; live state is
/// retained in memory between SignalR connections.
/// </summary>
public sealed class MatchTankStateService
{
    private const int InitialAmmo = 5;
    private const double InitialGaugeWidth = 90;
    private const double GaugeDrainPerShot = 18;
    private static readonly TimeSpan RechargeDuration = TimeSpan.FromMilliseconds(5000);

    private sealed class TankPosition
    {
        public double? X { get; set; }
        public double? Y { get; set; }
        public double? Rotation { get; set; }
        public int AmmoCount { get; set; } = InitialAmmo;
        public double AmmoGaugeWidth { get; set; } = InitialGaugeWidth;
        public DateTimeOffset? RechargeUntil { get; set; }
    }

    private sealed class RoomMatchState(Guid matchId, IEnumerable<MatchParticipant> participants)
    {
        public Guid MatchId { get; } = matchId;
        public Dictionary<string, TankPosition> Tanks { get; } = participants
            .ToDictionary(p => p.TankColor, _ => new TankPosition(), StringComparer.OrdinalIgnoreCase);
        public object Gate { get; } = new();
    }

    private readonly ConcurrentDictionary<string, RoomMatchState> _rooms = new(StringComparer.Ordinal);

    public void StartMatch(string roomId, Match match)
    {
        _rooms[roomId] = new RoomMatchState(match.Id, match.Participants);
    }

    public void RemoveRoom(string roomId) => _rooms.TryRemove(roomId, out _);

    public void EnsureMatch(string roomId, Match match)
    {
        _rooms.AddOrUpdate(
            roomId,
            _ => new RoomMatchState(match.Id, match.Participants),
            (_, existing) => existing.MatchId == match.Id
                ? existing
                : new RoomMatchState(match.Id, match.Participants));
    }

    public bool TryUpdatePosition(
        string roomId,
        Guid matchId,
        string color,
        double x,
        double y,
        double rotation)
    {
        if (!_rooms.TryGetValue(roomId, out var state) || state.MatchId != matchId)
            return false;

        lock (state.Gate)
        {
            if (!state.Tanks.TryGetValue(color, out var position))
                return false;

            position.X = x;
            position.Y = y;
            position.Rotation = rotation;
            return true;
        }
    }

    public bool TryConsumeAmmo(string roomId, Guid matchId, string color)
    {
        if (!_rooms.TryGetValue(roomId, out var state) || state.MatchId != matchId)
            return false;

        lock (state.Gate)
        {
            if (!state.Tanks.TryGetValue(color, out var tank))
                return false;

            RefreshAmmo(tank);
            if (tank.RechargeUntil is not null)
                return false;

            tank.AmmoGaugeWidth -= GaugeDrainPerShot;
            if (tank.AmmoCount > 0)
                tank.AmmoCount--;
            if (tank.AmmoGaugeWidth <= 0)
                tank.RechargeUntil = DateTimeOffset.UtcNow + RechargeDuration;

            return true;
        }
    }

    public MatchStateDto GetSnapshot(string roomId, Match match)
    {
        EnsureMatch(roomId, match);
        var state = _rooms[roomId];

        lock (state.Gate)
        {
            return new MatchStateDto
            {
                MatchId = match.Id,
                Tanks = [.. match.Participants.Select(participant =>
                {
                    state.Tanks.TryGetValue(participant.TankColor, out var position);
                    if (position is not null)
                        RefreshAmmo(position);
                    return new MatchTankStateDto
                    {
                        Color = participant.TankColor,
                        IsAlive = !participant.IsDone,
                        Position = position?.X is double x && position.Y is double y
                            ? new PositionDto { X = x, Y = y }
                            : null,
                        Rotation = position?.Rotation,
                        AmmoCount = position?.AmmoCount ?? InitialAmmo,
                        AmmoGaugeWidth = position?.AmmoGaugeWidth ?? InitialGaugeWidth,
                        CanFire = position?.RechargeUntil is null,
                        RechargeRemainingMs = position?.RechargeUntil is DateTimeOffset until
                            ? (int)Math.Clamp((until - DateTimeOffset.UtcNow).TotalMilliseconds, 0, int.MaxValue)
                            : 0
                    };
                })]
            };
        }
    }

    private static void RefreshAmmo(TankPosition tank)
    {
        if (tank.RechargeUntil is not DateTimeOffset until || until > DateTimeOffset.UtcNow)
            return;

        tank.AmmoCount = InitialAmmo;
        tank.AmmoGaugeWidth = InitialGaugeWidth;
        tank.RechargeUntil = null;
    }
}
