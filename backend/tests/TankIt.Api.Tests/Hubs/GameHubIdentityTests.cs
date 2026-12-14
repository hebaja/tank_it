using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Tests.Fakes;
using Xunit;

namespace TankIt.Api.Tests.Hubs;

/// <summary>
/// Players are identified by the authenticated user (JWT subject), not by
/// their tank color.
/// </summary>
public class GameHubIdentityTests
{
    private const string RoomId = HubFixture.DefaultRoomId;
    private const string OtherConnectionId = "connection-b";

    [Fact]
    public async Task JoinRoom_LinksTheParticipantToTheCaller()
    {
        var fixture = new HubFixture();
        var expectedUserId = TestHubCallerContext.UserIdFor(HubFixture.DefaultConnectionId);

        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        var championship = await fixture.Championships.GetAsync(joined.ChampionshipId!.Value);
        var participant = Assert.Single(championship!.Participants);
        Assert.Equal(expectedUserId, participant.UserId);
        Assert.Equal($"user_{HubFixture.DefaultConnectionId}", participant.Username);

        var player = Assert.Single(joined.Players);
        Assert.Equal(expectedUserId, player.UserId);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_SameUserOnTwoConnections_KeepsOneSeat()
    {
        var fixture = new HubFixture();
        var userId = TestHubCallerContext.UserIdFor(HubFixture.DefaultConnectionId);

        // Lobby connection, then the game connection after the redirect.
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.CreateHub("game-connection", userId).JoinRoom(RoomId, "blue", "single");

        var championship = await fixture.Championships.GetAsync(joined.ChampionshipId!.Value);
        var participant = Assert.Single(championship!.Participants);
        Assert.Equal(userId, participant.UserId);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task MatchEnded_ReportsUsernamesAndUserIds()
    {
        var fixture = new HubFixture();
        var blue = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var guest = fixture.CreateHub(OtherConnectionId);
        await guest.JoinRoom(RoomId, "green", "single");
        var championshipId = blue.ChampionshipId!.Value.ToString();

        await fixture.StartFromLobbyAsync(championshipId, guest);
        await fixture.Hub.TankDestroy(new TankDestroyRequest
        {
            RoomId = RoomId,
            ChampionshipId = championshipId,
            Color = "blue",
        });

        var ended = Assert.Single(fixture.Captured.MatchEnds);
        var blueScore = ended.TanksScore.Single(s => s.Color == "blue");
        var greenScore = ended.TanksScore.Single(s => s.Color == "green");

        Assert.Equal("blue", blueScore.Label);
        Assert.Equal($"user_{HubFixture.DefaultConnectionId}", blueScore.User);
        Assert.Equal(TestHubCallerContext.UserIdFor(HubFixture.DefaultConnectionId), blueScore.UserId);
        Assert.Equal($"user_{OtherConnectionId}", greenScore.User);
        Assert.True(greenScore.IsMatchWinner);

        fixture.DeathWall.Stop(RoomId);
    }
}
