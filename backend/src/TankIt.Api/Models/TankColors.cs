namespace TankIt.Api.Models;

public static class TankColors
{
    public static readonly IReadOnlyList<string> All = ["blue", "green", "red", "dark"];

    public static bool IsValid(string color) => All.Contains(color, StringComparer.Ordinal);
}
