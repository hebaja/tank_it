using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http.Features;
using Microsoft.AspNetCore.SignalR;

namespace TankIt.Api.Tests.Fakes;

/// <summary>
/// Every hub caller is authenticated in production. By default each connection
/// gets its own stable user (derived from the connection id); pass
/// <paramref name="userId"/> to model several connections of one player.
/// </summary>
internal sealed class TestHubCallerContext(string connectionId, Guid? userId = null) : HubCallerContext
{
    public Guid UserId { get; } = userId ?? UserIdFor(connectionId);

    public string Username => $"user_{connectionId}";

    public override string ConnectionId { get; } = connectionId;
    public override string? UserIdentifier => UserId.ToString();
    public override ClaimsPrincipal? User => new(new ClaimsIdentity(
    [
        new Claim(ClaimTypes.NameIdentifier, UserId.ToString()),
        new Claim(ClaimTypes.Name, Username),
    ], "Test"));

    public static Guid UserIdFor(string connectionId)
        => new(MD5.HashData(Encoding.UTF8.GetBytes(connectionId)));

    public override IDictionary<object, object?> Items { get; } = new Dictionary<object, object?>();
    public override IFeatureCollection Features { get; } = new FeatureCollection();
    public override CancellationToken ConnectionAborted => CancellationToken.None;

    public override void Abort() { }
}
