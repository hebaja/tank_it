namespace TankIt.Api.Services;

/// <summary>Runs cancellable grace-period callbacks for disconnected room seats.</summary>
public sealed class ReconnectGraceService(
    TimeProvider timeProvider,
    ILogger<ReconnectGraceService> logger)
{
    public static readonly TimeSpan GracePeriod = TimeSpan.FromSeconds(20);
    private readonly object _gate = new();
    private readonly Dictionary<(string RoomId, Guid UserId), CancellationTokenSource> _timers = [];

    public void Schedule(string roomId, Guid userId, Func<Task> onExpired)
    {
        CancellationTokenSource timer;
        var key = (roomId, userId);
        lock (_gate)
        {
            if (_timers.Remove(key, out var existing))
            {
                existing.Cancel();
                existing.Dispose();
            }
            timer = new CancellationTokenSource();
            _timers[key] = timer;
        }
        _ = ExpireAsync(key, timer, onExpired);
    }

    public bool Cancel(string roomId, Guid userId)
    {
        CancellationTokenSource? timer;
        lock (_gate)
        {
            if (!_timers.Remove((roomId, userId), out timer)) return false;
        }
        timer.Cancel();
        timer.Dispose();
        return true;
    }

    private async Task ExpireAsync(
        (string RoomId, Guid UserId) key,
        CancellationTokenSource timer,
        Func<Task> onExpired)
    {
        try
        {
            await Task.Delay(GracePeriod, timeProvider, timer.Token);
            lock (_gate)
            {
                if (!_timers.TryGetValue(key, out var current) || !ReferenceEquals(current, timer))
                    return;
                _timers.Remove(key);
            }
            await onExpired();
        }
        catch (OperationCanceledException) { }
        catch (Exception exception)
        {
            logger.LogError(exception,
                "Failed to expire disconnected player {UserId} in room {RoomId}",
                key.UserId, key.RoomId);
        }
        finally
        {
            timer.Dispose();
        }
    }
}
