using Microsoft.EntityFrameworkCore;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

public sealed class GameHubModeTests
{
    private const string RoomId = HubFixture.DefaultRoomId;
    private const string OtherConnectionId = "connection-b";

    [Fact]
    public async Task JoinRoom_FirstPlayerSetsMode_LaterPlayersFollowRoomMode()
    {
        var fixture = new HubFixture();

        var first = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var second = await fixture
            .CreateHub(OtherConnectionId)
            .JoinRoom(RoomId, "green", "championship");

        Assert.Equal("single", first.Mode);
        Assert.Equal("single", second.Mode);

        await using var db = fixture.NewDbContext();
        var stored = await db.Championships
            .SingleAsync(c => c.Id == first.ChampionshipId);

        Assert.Equal(GameMode.SingleMatch, stored.Mode);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_BroadcastsSessionMode()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var guest = fixture.CreateHub(OtherConnectionId);
        await guest.JoinRoom(RoomId, "green", "single");

        await fixture.StartFromLobbyAsync(joined.ChampionshipId!.Value.ToString(), guest);

        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Equal("single", started.Mode);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task TankDestroy_SingleMatch_EndsWithoutChampionshipWinner()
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

        Assert.Equal("single", ended.Mode);
        Assert.False(ended.IsChampionship);
        Assert.Null(ended.ChampionshipWinnerId);
        Assert.All(
            ended.TanksScore,
            score => Assert.False(score.IsChampionshipWinner));
        Assert.Equal(
            (short?)1,
            ended.TanksScore.Single(s => s.Color == "green").Score);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task FinishChampionship_SingleMatch_EvictsSession()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        await fixture.Hub.FinishChampionship(RoomId);

        Assert.Single(fixture.Captured.ChampionshipFinishes);
        Assert.False(fixture.Championships.TryGetByRoomId(RoomId, out _));

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task FinishChampionship_ChampionshipWithoutWinner_DoesNotEvict()
    {
        var fixture = new HubFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "championship");

        await fixture.Hub.FinishChampionship(RoomId);

        Assert.Empty(fixture.Captured.ChampionshipFinishes);
        Assert.True(fixture.Championships.TryGetByRoomId(RoomId, out _));

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_ActiveColorsExcludesEliminatedPlayers()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");
        var guest = fixture.CreateHub(OtherConnectionId);
        await guest.JoinRoom(RoomId, "green", "championship");

        var championship = await fixture.Championships.GetAsync(joined.ChampionshipId!.Value);
        Assert.NotNull(championship);
        championship!.Participants.Single(p => p.TankColor == "green")
            .IsEliminatedFromChampionship = true;

        await fixture.StartFromLobbyAsync(joined.ChampionshipId!.Value.ToString(), guest);

        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Equal(["blue"], started.ActiveColors);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_Championship_BroadcastsAccumulatedScores()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");
        var guest = fixture.CreateHub(OtherConnectionId);
        await guest.JoinRoom(RoomId, "green", "championship");

        var championship = await fixture.Championships.GetAsync(joined.ChampionshipId!.Value);
        Assert.NotNull(championship);
        championship!.Participants.Single(p => p.TankColor == "blue").Points = 3;

        await fixture.StartFromLobbyAsync(joined.ChampionshipId!.Value.ToString(), guest);

        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Equal(2, started.TankScore.Length);
        Assert.Equal((short?)3, started.TankScore.Single(s => s.Color == "blue").Score);
        Assert.Equal((short?)0, started.TankScore.Single(s => s.Color == "green").Score);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_SingleMatch_BroadcastsNoScores()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        var guest = fixture.CreateHub(OtherConnectionId);
        await guest.JoinRoom(RoomId, "green", "single");

        await fixture.StartFromLobbyAsync(joined.ChampionshipId!.Value.ToString(), guest);

        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Empty(started.TankScore);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task TankDestroy_ChampionshipTieBreak_ReportsEliminatedPlayersScore()
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");
        var guest = fixture.CreateHub(OtherConnectionId);
        await guest.JoinRoom(RoomId, "green", "championship");
        var third = fixture.CreateHub("connection-c");
        await third.JoinRoom(RoomId, "red", "championship");

        var championshipId = joined.ChampionshipId!.Value;
        var championship = await fixture.Championships.GetAsync(championshipId);
        Assert.NotNull(championship);

        // Blue and green tied at FT (7 for three players); red is out of the tie-break.
        championship!.Participants.Single(p => p.TankColor == "blue").Points = 7;
        championship.Participants.Single(p => p.TankColor == "green").Points = 7;
        var red = championship.Participants.Single(p => p.TankColor == "red");
        red.Points = 4;
        red.IsEliminatedFromChampionship = true;

        await fixture.StartFromLobbyAsync(championshipId.ToString(), guest, third);
        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Equal(["blue", "green"], started.ActiveColors);

        await fixture.Hub.TankDestroy(new TankDestroyRequest
        {
            RoomId = RoomId,
            ChampionshipId = championshipId.ToString(),
            Color = "blue",
        });

        var ended = Assert.Single(fixture.Captured.MatchEnds);
        Assert.Equal(
            ["blue", "green", "red"],
            ended.TanksScore.Select(s => s.Color).ToArray());

        var redScore = ended.TanksScore.Single(s => s.Color == "red");
        Assert.Equal((short?)4, redScore.Score);
        Assert.Null(redScore.Placement);
        Assert.False(redScore.IsMatchWinner);
        Assert.False(redScore.IsChampionshipWinner);
        Assert.Equal("user_connection-c", redScore.User);

        var greenScore = ended.TanksScore.Single(s => s.Color == "green");
        Assert.True(greenScore.IsMatchWinner);
        Assert.True(greenScore.IsChampionshipWinner);
        Assert.Equal((short?)8, greenScore.Score);

        fixture.DeathWall.Stop(RoomId);
    }
}
