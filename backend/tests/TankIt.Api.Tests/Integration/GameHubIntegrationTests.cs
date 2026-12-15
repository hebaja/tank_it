using System.Text;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.TestHost;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using TankIt.Api.Data;
using TankIt.Api.Hubs;
using TankIt.Api.Hubs.Dtos;
using Microsoft.IdentityModel.Tokens;
using TankIt.Api.Services;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Integration;

public sealed class GameHubIntegrationTests
{
    [Fact]
    public async Task JoinStartAndLeave_ExchangeEventsAcrossRealSignalRConnections()
    {
        await using var host = await TestHubHost.StartAsync();
        await using var blue = host.CreateConnection();
        await using var red = host.CreateConnection();
        var roomId = Guid.NewGuid().ToString("N");
        var playerJoined = NewSignal<PlayerJoinedDto>(blue, "PlayerJoined");
        var blueMatchStarted = NewSignal<MatchStartedDto>(blue, "MatchStarted");
        var redMatchStarted = NewSignal<MatchStartedDto>(red, "MatchStarted");
        var playerLeft = NewSignal<PlayerLeftDto>(blue, "PlayerLeft");

        await blue.StartAsync();
        var blueRoom = await blue.InvokeAsync<RoomJoinedDto>(
            "JoinRoom",
            roomId,
            "blue",
            "single");
        await red.StartAsync();
        var redRoom = await red.InvokeAsync<RoomJoinedDto>(
            "JoinRoom",
            roomId,
            "red",
            "single");

        Assert.Equal(roomId, blueRoom.RoomId);
        Assert.Equal(10, blueRoom.RandomBarrelPositions.Length);
        Assert.Contains(redRoom.Players, player => player.Color == "blue");
        Assert.Contains(redRoom.Players, player => player.Color == "red");
        Assert.Equal("red", (await playerJoined.Task.WaitAsync(TimeSpan.FromSeconds(5))).Color);

        // Blue joined first, so blue hosts and starts once both are ready.
        await blue.InvokeAsync("SetReady", roomId, true);
        await red.InvokeAsync("SetReady", roomId, true);
        await blue.InvokeAsync("StartMatch", roomId, blueRoom.ChampionshipId!.Value.ToString());
        Assert.Equal(roomId, (await blueMatchStarted.Task.WaitAsync(TimeSpan.FromSeconds(5))).RoomId);
        Assert.Equal(roomId, (await redMatchStarted.Task.WaitAsync(TimeSpan.FromSeconds(5))).RoomId);

        await red.InvokeAsync("LeaveRoom", roomId, "");
        Assert.Equal(
            redRoom.ConnectionId,
            (await playerLeft.Task.WaitAsync(TimeSpan.FromSeconds(5))).ConnectionId);
    }

    [Fact]
    public async Task Disconnect_NotifiesRemainingRoomMembers()
    {
        await using var host = await TestHubHost.StartAsync();
        await using var departing = host.CreateConnection();
        await using var remaining = host.CreateConnection();
        var roomId = Guid.NewGuid().ToString("N");
        var playerDisconnected = NewSignal<PlayerDisconnectedDto>(remaining, "PlayerDisconnected");

        await departing.StartAsync();
        var departedRoom = await departing.InvokeAsync<RoomJoinedDto>(
            "JoinRoom",
            roomId,
            "blue",
            "single");
        await remaining.StartAsync();
        await remaining.InvokeAsync<RoomJoinedDto>("JoinRoom", roomId, "red", "single");

        await departing.StopAsync();

        var disconnected = await playerDisconnected.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal("blue", disconnected.Color);
        Assert.Equal((int)ReconnectGraceService.GracePeriod.TotalSeconds, disconnected.GracePeriodSeconds);
    }

    private static TaskCompletionSource<T> NewSignal<T>(HubConnection connection, string name)
    {
        var signal = new TaskCompletionSource<T>(TaskCreationOptions.RunContinuationsAsynchronously);
        connection.On<T>(name, value => signal.TrySetResult(value));
        return signal;
    }

    private sealed class TestHubHost : IAsyncDisposable
    {
        private readonly WebApplication _application;
        private readonly TokenService _tokens = TestTokens.CreateService();

        private TestHubHost(WebApplication application) => _application = application;

        public static async Task<TestHubHost> StartAsync()
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.UseTestServer();
            builder.Services.AddSignalR();
            builder.Services
                .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
                .AddJwtBearer(o => o.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = new SymmetricSecurityKey(
                        Encoding.UTF8.GetBytes(TestTokens.SigningKey)),
                    ValidateIssuer = false,
                    ValidateAudience = false,
                });
            builder.Services.AddAuthorization();
            builder.Services.AddDbContext<AppDbContext>(options =>
                options.UseInMemoryDatabase($"gamehub-{Guid.NewGuid()}"));
            builder.Services.AddScoped<ChampionshipRepository>();
            builder.Services.AddSingleton<MapService>();
            builder.Services.AddSingleton<DeathWallService>();
            builder.Services.AddSingleton<ChampionshipService>();
            builder.Services.AddSingleton<SeatTransferService>();
            builder.Services.AddSingleton<MatchTankStateService>();
            builder.Services.AddSingleton<RoomService>();
            builder.Services.AddSingleton(TimeProvider.System);
            builder.Services.AddSingleton(new MatchSettlementOptions());
            builder.Services.AddSingleton<MatchSettlementService>();
            builder.Services.AddSingleton<RoomGameStateService>();
            builder.Services.AddSingleton<ReconnectGraceService>();

            var application = builder.Build();
            application.UseAuthentication();
            application.UseAuthorization();
            application.MapHub<GameHub>("/hubs/game").RequireAuthorization();
            await application.StartAsync();
            return new TestHubHost(application);
        }

        public HubConnection CreateConnection() => new HubConnectionBuilder()
            .WithUrl("http://localhost/hubs/game", options =>
            {
                options.HttpMessageHandlerFactory = _ =>
                    _application.GetTestServer().CreateHandler();
                options.Transports = HttpTransportType.LongPolling;
                var token = TestTokens.CreateAccessToken(_tokens);
                options.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();

        public async ValueTask DisposeAsync()
        {
            await _application.StopAsync();
            await _application.DisposeAsync();
        }
    }
}
