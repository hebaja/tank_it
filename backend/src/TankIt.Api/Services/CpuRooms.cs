namespace TankIt.Api.Services;

/// <summary>
/// Solo rooms created by Local Play against CPU tanks. Their ids carry this prefix
/// (the client creates them). Lobby bot seats live in ordinary rooms and stay open to humans.
/// </summary>
public static class CpuRooms
{
    public const string Prefix = "cpu-";

    public static bool Is(string roomId) =>
        roomId.StartsWith(Prefix, StringComparison.Ordinal);
}
