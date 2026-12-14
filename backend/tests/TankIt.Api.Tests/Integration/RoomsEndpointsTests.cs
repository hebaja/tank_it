using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.SignalR.Client;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.DependencyInjection;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Services;
using TankIt.Api.Tests.Fakes;
using Xunit;

namespace TankIt.Api.Tests.Integration;

/// <summary>
/// GET/POST /api/rooms, and the hand-off from a REST-created room to the hub.
/// The factory's RoomService is shared by every test here, so assertions look
/// for their own rooms instead of counting.
/// </summary>
public class RoomsEndpointsTests(AuthApiFactory factory) : IClassFixture<AuthApiFactory>
{
    private readonly TokenService _tokens = TestTokens.CreateService(AuthApiFactory.SigningKey);

    private HttpClient ClientFor(string accessToken)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", accessToken);
        return client;
    }

    private async Task<RoomSummaryDto> CreateRoomAsync(HttpClient client, string mode)
    {
        var response = await client.PostAsJsonAsync("/api/rooms", new { mode });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var room = await response.Content.ReadFromJsonAsync<RoomSummaryDto>();
        Assert.NotNull(room);
        return room;
    }

    [Fact]
    public async Task Rooms_RequireAuthentication()
    {
        var anonymous = factory.CreateClient();

        Assert.Equal(HttpStatusCode.Unauthorized, (await anonymous.GetAsync("/api/rooms")).StatusCode);
        Assert.Equal(
            HttpStatusCode.Unauthorized,
            (await anonymous.PostAsJsonAsync("/api/rooms", new { mode = "single" })).StatusCode);
    }

    [Fact]
    public async Task Create_ReturnsACodeHostedByTheCaller()
    {
        var token = TestTokens.CreateAccessToken(_tokens, username: "room_host");

        var room = await CreateRoomAsync(ClientFor(token), "championship");

        Assert.Matches("^[A-Z2-9]{6}$", room.RoomId);
        Assert.Equal("championship", room.Mode);
        Assert.Equal("room_host", room.HostUsername);
        Assert.Equal(0, room.PlayerCount);
        Assert.Equal(RoomService.MaxPlayers, room.MaxPlayers);
    }

    [Fact]
    public async Task Create_WithAnUnknownMode_IsABadRequest()
    {
        var client = ClientFor(TestTokens.CreateAccessToken(_tokens));

        var response = await client.PostAsJsonAsync("/api/rooms", new { mode = "battle" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task List_ShowsARoomOnceItsHostJoinsOverTheHub()
    {
        var token = TestTokens.CreateAccessToken(_tokens);
        var client = ClientFor(token);
        var room = await CreateRoomAsync(client, "single");

        var before = await client.GetFromJsonAsync<RoomSummaryDto[]>("/api/rooms");
        Assert.DoesNotContain(before!, r => r.RoomId == room.RoomId);

        var server = (TestServer)factory.Services.GetRequiredService<IServer>();
        await using var hub = new HubConnectionBuilder()
            .WithUrl("http://localhost/hubs/game", options =>
            {
                options.HttpMessageHandlerFactory = _ => server.CreateHandler();
                options.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
        await hub.StartAsync();
        var joined = await hub.InvokeAsync<RoomJoinedDto>("JoinRoom", room.RoomId, "red", "championship");
        Assert.Equal("single", joined.Mode);

        var after = await client.GetFromJsonAsync<RoomSummaryDto[]>("/api/rooms");
        var listed = Assert.Single(after!, r => r.RoomId == room.RoomId);
        Assert.Equal(1, listed.PlayerCount);
        Assert.Equal(["red"], listed.TakenColors);
    }
}
