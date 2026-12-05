using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using TankIt.Api.Models;
using TankIt.Api.Services;

namespace TankIt.Api.Tests.Fakes;

/// <summary>Mints JWTs for hub tests without touching the database.</summary>
internal static class TestTokens
{
    public const string SigningKey = "test-signing-key-for-hub-tests-only-0123456789";

    public static TokenService CreateService(string signingKey = SigningKey)
        => new(
            new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?>
                {
                    ["JWT_SIGNING_KEY"] = signingKey,
                })
                .Build(),
            Options.Create(new JwtOptions()));

    public static string CreateAccessToken(
        TokenService tokens, Guid? userId = null, string? username = null, bool isGuest = true)
    {
        var id = userId ?? Guid.NewGuid();
        var name = username ?? $"player_{id.ToString("N")[..8]}";
        return tokens.CreateAccessToken(new User
        {
            Id = id,
            Username = name,
            DisplayName = name,
            IsGuest = isGuest,
        }).AccessToken;
    }
}
