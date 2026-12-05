using System.IdentityModel.Tokens.Jwt;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TankIt.Api.Controllers;
using TankIt.Api.Data;
using TankIt.Api.Services;
using Xunit;

namespace TankIt.Api.Tests.Integration;

/// <summary>
/// POST /api/auth/guest and the lobby -> game ticket handoff
/// (POST /api/auth/game-ticket, POST /api/auth/game-ticket/exchange).
/// </summary>
public class GuestAuthEndpointsTests(AuthApiFactory factory)
    : IClassFixture<AuthApiFactory>
{
    private static async Task<AuthController.AuthResponse> ReadAuthAsync(HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<AuthController.AuthResponse>();
        Assert.NotNull(body);
        return body;
    }

    private async Task<AuthController.AuthResponse> CreateGuestAsync(string? username)
        => await ReadAuthAsync(await factory.CreateClient()
            .PostAsJsonAsync("/api/auth/guest", new { username }));

    [Fact]
    public async Task Guest_CreatesGuestUser_WithSanitizedName()
    {
        var suffix = Guid.NewGuid().ToString("N")[..6];
        var auth = await CreateGuestAsync($"Brave Red-Otter!! {suffix}");

        Assert.True(auth.IsGuest);
        Assert.Equal($"brave_red_otter_{suffix}", auth.Username);
        Assert.NotEmpty(auth.AccessToken);
        Assert.NotEmpty(auth.RefreshToken);

        var jwt = new JwtSecurityTokenHandler().ReadJwtToken(auth.AccessToken);
        Assert.Equal(auth.UserId.ToString(), jwt.Subject);
        Assert.Contains(jwt.Claims, c => c.Type == TokenService.GuestClaim && c.Value == "true");
        Assert.DoesNotContain(jwt.Claims, c => c.Type == JwtRegisteredClaimNames.Email);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var user = await db.Users.SingleAsync(u => u.Id == auth.UserId);
        Assert.True(user.IsGuest);
        Assert.Null(user.Email);
        Assert.Null(user.PasswordHash);
    }

    [Fact]
    public async Task Guest_WithTakenName_GetsUniqueSuffix()
    {
        var name = "lucky_cat_" + Guid.NewGuid().ToString("N")[..6];

        var first = await CreateGuestAsync(name);
        var second = await CreateGuestAsync(name);

        Assert.Equal(name, first.Username);
        Assert.NotEqual(first.Username, second.Username);
        Assert.StartsWith(name, second.Username);
        Assert.NotEqual(first.UserId, second.UserId);
    }

    [Fact]
    public async Task Guest_WithoutName_FallsBackToPlayer()
    {
        var auth = await CreateGuestAsync(null);

        Assert.StartsWith("player", auth.Username);
        Assert.True(auth.IsGuest);
    }

    [Fact]
    public async Task GameTicket_ExchangesOnceForTheSameUser()
    {
        var guest = await CreateGuestAsync("ticket_" + Guid.NewGuid().ToString("N")[..6]);
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization =
            new AuthenticationHeaderValue("Bearer", guest.AccessToken);

        var ticketResponse = await client.PostAsync("/api/auth/game-ticket", null);
        Assert.Equal(HttpStatusCode.OK, ticketResponse.StatusCode);
        var ticket = await ticketResponse.Content
            .ReadFromJsonAsync<AuthController.GameTicketResponse>();
        Assert.NotNull(ticket);

        var anonymous = factory.CreateClient();
        var exchanged = await ReadAuthAsync(await anonymous.PostAsJsonAsync(
            "/api/auth/game-ticket/exchange", new { code = ticket.Code }));
        Assert.Equal(guest.UserId, exchanged.UserId);
        Assert.Equal(guest.Username, exchanged.Username);

        var replay = await anonymous.PostAsJsonAsync(
            "/api/auth/game-ticket/exchange", new { code = ticket.Code });
        Assert.Equal(HttpStatusCode.Unauthorized, replay.StatusCode);
    }

    [Fact]
    public async Task GameTicket_RequiresAuthentication()
    {
        var response = await factory.CreateClient().PostAsync("/api/auth/game-ticket", null);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }
}
