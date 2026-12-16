using System.Security.Cryptography;

namespace TankIt.Api.Services;

public sealed class SeatTransferService
{
    private sealed record Entry(
        string RoomId,
        Guid ChampionshipId,
        Guid UserId,
        string Color,
        string SourceConnectionId,
        DateTimeOffset ExpiresAt);

    private static readonly TimeSpan TokenLifetime = TimeSpan.FromMinutes(2);
    private readonly object _gate = new();
    private readonly Dictionary<string, Entry> _entries = new(StringComparer.Ordinal);

    public string Issue(
        string roomId,
        Guid championshipId,
        Guid userId,
        string color,
        string sourceConnectionId)
    {
        var token = Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
        var expiresAt = DateTimeOffset.UtcNow.Add(TokenLifetime);

        lock (_gate)
        {
            foreach (var expired in _entries
                         .Where(pair => pair.Value.ExpiresAt <= DateTimeOffset.UtcNow)
                         .Select(pair => pair.Key)
                         .ToArray())
            {
                _entries.Remove(expired);
            }

            _entries[token] = new Entry(
                roomId,
                championshipId,
                userId,
                color,
                sourceConnectionId,
                expiresAt);
        }

        return token;
    }

    public bool TryConsume(
        string token,
        string roomId,
        Guid championshipId,
        Guid userId,
        string color,
        out string sourceConnectionId)
    {
        sourceConnectionId = string.Empty;

        if (string.IsNullOrWhiteSpace(token))
            return false;

        lock (_gate)
        {
            if (!_entries.TryGetValue(token, out var entry))
                return false;

            if (entry.ExpiresAt <= DateTimeOffset.UtcNow)
            {
                _entries.Remove(token);
                return false;
            }

            if (!string.Equals(entry.RoomId, roomId, StringComparison.Ordinal)
                || entry.ChampionshipId != championshipId
                || entry.UserId != userId
                || !string.Equals(entry.Color, color, StringComparison.Ordinal))
            {
                return false;
            }

            _entries.Remove(token);
            sourceConnectionId = entry.SourceConnectionId;
            return true;
        }
    }
}
