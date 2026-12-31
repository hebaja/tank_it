using System.Diagnostics;
using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.IdentityModel.Tokens;
using TankIt.Api.Data;
using TankIt.Api.Hubs;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Services;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Integration;

public sealed class BrowserFactAttribute : FactAttribute
{
    public BrowserFactAttribute()
    {
        if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("TANKIT_BROWSER_GAME_URL")))
            Skip = "Set TANKIT_BROWSER_GAME_URL to run the local Chrome/full-game integration test";
    }
}

public sealed class BrowserBotMatchTests
{
    [BrowserFact]
    public async Task FullMatch_BotsHumanKeyboardOwnershipTransferAndSettlement()
    {
        var gameUrl = Environment.GetEnvironmentVariable("TANKIT_BROWSER_GAME_URL")!;
        var mode = Environment.GetEnvironmentVariable("TANKIT_BROWSER_MODE") == "championship" ? "championship" : "single";
        var builder = WebApplication.CreateBuilder();
        builder.WebHost.UseKestrel().UseUrls("http://127.0.0.1:0");
        builder.Services.AddSignalR();
        builder.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins(new Uri(gameUrl).GetLeftPart(UriPartial.Authority)).AllowAnyHeader().AllowAnyMethod().AllowCredentials()));
        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
        {
            o.TokenValidationParameters = new TokenValidationParameters
            {
                ValidateIssuerSigningKey = true,
                IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(TestTokens.SigningKey)),
                ValidateIssuer = false,
                ValidateAudience = false,
            };
            o.Events = new JwtBearerEvents
            {
                OnMessageReceived = context =>
                {
                    var token = context.Request.Query["access_token"];
                    if (!string.IsNullOrEmpty(token) && context.HttpContext.Request.Path.StartsWithSegments("/hubs")) context.Token = token;
                    return Task.CompletedTask;
                }
            };
        });
        builder.Services.AddAuthorization();
        var database = $"browser-bots-{Guid.NewGuid()}";
        builder.Services.AddDbContext<AppDbContext>(o => o.UseInMemoryDatabase(database));
        builder.Services.AddScoped<ChampionshipRepository>();
        builder.Services.AddSingleton<MapService>(); builder.Services.AddSingleton<DeathWallService>();
        builder.Services.AddSingleton<ChampionshipService>(); builder.Services.AddSingleton<RoomService>();
        builder.Services.AddSingleton(TimeProvider.System); builder.Services.AddSingleton(new MatchSettlementOptions());
        builder.Services.AddSingleton<MatchSettlementService>();
        builder.Services.AddSingleton<SeatTransferService>(); builder.Services.AddSingleton<MatchTankStateService>();
        builder.Services.AddSingleton<ReconnectGraceService>();
        await using var app = builder.Build();
        app.UseCors(); app.UseAuthentication(); app.UseAuthorization();
        app.MapHub<GameHub>("/hubs/game").RequireAuthorization();
        await app.StartAsync();
        var hubUrl = app.Urls.Single() + "/hubs/game";
        var tokens = TestTokens.CreateService();
        var blueToken = TestTokens.CreateAccessToken(tokens);
        var greenToken = TestTokens.CreateAccessToken(tokens);
        HubConnection Connection(string token) => new HubConnectionBuilder().WithUrl(hubUrl, o => o.AccessTokenProvider = () => Task.FromResult<string?>(token)).Build();
        await using var blue = Connection(blueToken);
        await using var green = Connection(greenToken);
        await blue.StartAsync(); await green.StartAsync();
        var room = $"browser-{Guid.NewGuid():N}";
        var joined = await blue.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "blue", mode);
        await green.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "green", mode);
        await blue.InvokeAsync<BotRosterDto>("AddBot", room, "red");
        await blue.InvokeAsync<BotRosterDto>("AddBot", room, "dark");
        var ended = new TaskCompletionSource<ChampionshipMatchInfoDto>(TaskCreationOptions.RunContinuationsAsynchronously);
        green.On<ChampionshipMatchInfoDto>("MatchEnded", p => ended.TrySetResult(p));
        await blue.InvokeAsync("SetReady", room, true); await green.InvokeAsync("SetReady", room, true);
        await blue.InvokeAsync("StartMatch", room, joined.ChampionshipId!.Value.ToString());
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "ai", "browser_match.mjs"))) root = root.Parent;
        Assert.NotNull(root);
        var start = new ProcessStartInfo("node", "ai/browser_match.mjs") { WorkingDirectory = root.FullName, RedirectStandardOutput = true, RedirectStandardError = true };
        start.Environment["TANKIT_BROWSER_GAME_URL"] = gameUrl;
        start.Environment["AI_TEST_MODE"] = mode;
        start.Environment["AI_TEST_HUB_URL"] = hubUrl; start.Environment["AI_TEST_ROOM"] = room;
        start.Environment["AI_TEST_CHAMP"] = joined.ChampionshipId.Value.ToString();
        start.Environment["AI_TEST_TOKEN_BLUE"] = blueToken; start.Environment["AI_TEST_TOKEN_GREEN"] = greenToken;
        using var process = Process.Start(start)!;
        var stdout = process.StandardOutput.ReadToEndAsync(); var stderr = process.StandardError.ReadToEndAsync();
        try { await process.WaitForExitAsync().WaitAsync(TimeSpan.FromSeconds(260)); }
        finally { if (!process.HasExited) process.Kill(entireProcessTree: true); }
        var serverMatch = await app.Services.GetRequiredService<ChampionshipService>().GetLastMatchAsync(joined.ChampionshipId.Value);
        var serverState = serverMatch is null ? "no match" : string.Join(", ", serverMatch.Participants.Select(p => $"{p.TankColor}:done={p.IsDone}"));
        Assert.True(process.ExitCode == 0, $"Browser check failed: {await stdout}\n{await stderr}\nServer participants: {serverState}");
        await ended.Task.WaitAsync(TimeSpan.FromSeconds(10));
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var matches = await db.Matches.Include(m => m.Participants).ToArrayAsync();
        Assert.Equal(mode == "championship" ? 2 : 1, matches.Length);
        foreach (var match in matches)
        {
            Assert.NotNull(match.EndedAt);
            Assert.Equal(2, match.Participants.Count(p => p.IsAi));
            Assert.All(match.Participants.Where(p => p.IsAi), p => Assert.Null(p.UserId));
        }
        await app.StopAsync();
    }
}
