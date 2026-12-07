namespace TankIt.Api.Models;

/// <summary>Tank colors, one per spawn corner of the map.</summary>
public static class TankColors
{
    public static readonly IReadOnlyList<string> All = ["blue", "green", "red", "dark"];

    public static bool IsValid(string color) => All.Contains(color, StringComparer.Ordinal);
}
