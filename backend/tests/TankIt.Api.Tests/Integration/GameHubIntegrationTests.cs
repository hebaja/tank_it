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
using TankIt.Api.Simulation;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Integration;

public sealed class GameHubIntegrationTests
{
    [Fact]
    public async Task Bots_UseRealSignalRLease_MovementAndOwnershipTransfer()
    {
        await using var host = await TestHubHost.StartAsync();
        await using var first = host.CreateConnection();
        await using var second = host.CreateConnection();
        var room = Guid.NewGuid().ToString("N");
        await first.StartAsync();
        var joined = await first.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "blue", "single");
        await first.InvokeAsync<BotRosterDto>("AddBot", room, "red");
        await second.StartAsync();
        var peer = await second.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "green", "single");
        var firstLease = await first.InvokeAsync<BotRosterDto>("ClaimBotControl", room);
        var secondLease = await second.InvokeAsync<BotRosterDto>("ClaimBotControl", room);
        Assert.Equal(joined.ConnectionId, Assert.Single(firstLease.Players, p => p.IsAi).ControllerConnectionId);
        Assert.Equal(joined.ConnectionId, Assert.Single(secondLease.Players, p => p.IsAi).ControllerConnectionId);
        var request = new TankMoveRequest { RoomId = room, PlayerId = "red", Position = new PositionDto { X = 200, Y = 300 } };
        await Assert.ThrowsAsync<Microsoft.AspNetCore.SignalR.HubException>(() => second.InvokeAsync("TankMove", request));
        var moved = NewSignal<TankMoveRequest>(second, "TankMoved");
        await first.InvokeAsync("TankMove", request);
        Assert.Equal(200, (await moved.Task.WaitAsync(TimeSpan.FromSeconds(5))).Position.X);
        var transferred = new TaskCompletionSource<BotRosterDto>(TaskCreationOptions.RunContinuationsAsynchronously);
        second.On<BotRosterDto>("BotRosterChanged", roster =>
        {
            if (roster.Players.Any(p => p.IsAi && p.ControllerConnectionId == peer.ConnectionId)) transferred.TrySetResult(roster);
        });
        await first.StopAsync();
        await transferred.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await second.InvokeAsync("TankMove", request);
    }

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

    [Fact]
    public async Task ServerMatch_PlaysTheInputsAndSendsSnapshots()
    {
        await using var host = await TestHubHost.StartAsync(serverMatches: true);
        await using var blue = host.CreateConnection();
        await using var red = host.CreateConnection();
        var room = Guid.NewGuid().ToString("N");
        var started = NewSignal<MatchStartedDto>(blue, "MatchStarted");
        var firstSnapshot = NewSignal<MatchSnapshotDto>(red, "MatchSnapshot");
        var shot = new TaskCompletionSource<MatchSnapshotDto>(TaskCreationOptions.RunContinuationsAsynchronously);
        red.On<MatchSnapshotDto>("MatchSnapshot", snapshot =>
        {
            if (snapshot.Events.Any(e => e is BulletFired))
                shot.TrySetResult(snapshot);
        });
        await blue.StartAsync();
        await red.StartAsync();
        var joined = await blue.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "blue", "single");
        Assert.Null(joined.OnlineMatch);
        await red.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "red", "single");
        await blue.InvokeAsync("SetReady", room, true);
        await red.InvokeAsync("SetReady", room, true);
        await blue.InvokeAsync("StartMatch", room, joined.ChampionshipId!.Value.ToString());
        var matchId = (await started.Task.WaitAsync(TimeSpan.FromSeconds(5))).MatchId;

        await blue.InvokeAsync("PlayerLoaded", room, matchId);
        Assert.False(firstSnapshot.Task.IsCompleted);
        await red.InvokeAsync("PlayerLoaded", room, matchId);
        var first = await firstSnapshot.Task.WaitAsync(TimeSpan.FromSeconds(5));
        await blue.InvokeAsync("SendInputs", room, new[]
        {
            new TankInputDto { Seq = 1, Drive = 1 },
            new TankInputDto { Seq = 2, Drive = 1, Fire = true },
        });

        var snapshot = await shot.Task.WaitAsync(TimeSpan.FromSeconds(5));
        Assert.Equal(matchId, snapshot.MatchId);
        Assert.Equal("blue", Assert.Single(snapshot.Bullets).Color);
        var (before, after) = (
            first.Tanks.Single(t => t.Color == "blue"),
            snapshot.Tanks.Single(t => t.Color == "blue"));
        Assert.Equal((2, 4), (after.LastInput, after.Ammo));
        Assert.NotEqual((before.X, before.Y), (after.X, after.Y));

        // A page that comes back gets the match as it is now.
        var rejoined = await blue.InvokeAsync<RoomJoinedDto>("JoinRoom", room, "blue", "single");
        Assert.True(rejoined.OnlineMatch!.Snapshot.Tick >= snapshot.Tick);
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

        public static async Task<TestHubHost> StartAsync(bool serverMatches = false)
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
            builder.Services.AddSingleton<ReconnectGraceService>();
            builder.Services.AddSingleton(new MatchLoopOptions { Enabled = serverMatches });
            builder.Services.AddSingleton<MatchLoopService>();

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
