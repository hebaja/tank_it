using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

public sealed class GameHubAiTests
{
    // Local Play rooms carry the cpu- prefix; CPU-only rules key off it.
    private const string RoomId = "cpu-test";
    private const string OtherConnectionId = "connection-b";

    private static HubFixture NewFixture()
    {
        var fixture = new HubFixture();
        fixture.SetupRoom(RoomId);
        return fixture;
    }

    [Fact]
    public async Task AddAiOpponents_FillsEveryFreeColorWithCpuSeats()
    {
        var fixture = NewFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        var aiColors = await fixture.Hub.AddAiOpponents(RoomId);

        Assert.Equal(["green", "red", "dark"], aiColors);

        await using var db = fixture.NewDbContext();
        var seats = await db.ChampionshipParticipants
            .Where(p => p.ChampionshipId == joined.ChampionshipId)
            .ToListAsync();
        Assert.Equal(4, seats.Count);
        Assert.All(
            seats.Where(s => s.TankColor != "blue"),
            s => Assert.True(s.IsAi && s.UserId is null));

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task AddAiOpponents_IsIdempotent()
    {
        var fixture = NewFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        await fixture.Hub.AddAiOpponents(RoomId);
        var again = await fixture.Hub.AddAiOpponents(RoomId);

        Assert.Equal(3, again.Length);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task AddAiOpponents_RejectedWhenAnotherHumanIsSeated()
    {
        var fixture = NewFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.CreateHub(OtherConnectionId).JoinRoom(RoomId, "green", "single");

        await Assert.ThrowsAsync<HubException>(() => fixture.Hub.AddAiOpponents(RoomId));

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_OtherPlayerRejectedFromCpuRoom()
    {
        var fixture = NewFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.Hub.AddAiOpponents(RoomId);

        await Assert.ThrowsAsync<HubException>(
            () => fixture.CreateHub(OtherConnectionId).JoinRoom(RoomId, "green", "single"));

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task JoinRoom_OwnerRejoin_ReturnsAiColors()
    {
        var fixture = NewFixture();
        await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.Hub.AddAiOpponents(RoomId);

        // Same user (default caller) joining again, as after the lobby -> game redirect.
        var rejoined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        Assert.Equal(["green", "red", "dark"], rejoined.AiColors);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_BroadcastsAiColors()
    {
        var fixture = NewFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.Hub.AddAiOpponents(RoomId);

        await fixture.Hub.StartMatch(RoomId, joined.ChampionshipId!.Value.ToString());

        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Equal(["blue", "green", "red", "dark"], started.ActiveColors);
        Assert.Equal(["green", "red", "dark"], started.AiColors);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task TankDestroy_CpuDeathsAreScored()
    {
        var fixture = NewFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");
        await fixture.Hub.AddAiOpponents(RoomId);
        var championshipId = joined.ChampionshipId!.Value.ToString();
        await fixture.Hub.StartMatch(RoomId, championshipId);

        foreach (var color in new[] { "green", "red", "dark" })
            await fixture.Hub.TankDestroy(new TankDestroyRequest
            {
                RoomId = RoomId,
                ChampionshipId = championshipId,
                Color = color,
            });

        var ended = Assert.Single(fixture.Captured.MatchEnds);
        Assert.Equal(4, ended.TanksScore.Length);
        var winner = ended.TanksScore.OrderByDescending(s => s.Score).First();
        Assert.Equal("blue", winner.Color);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task Championship_WithCpuOpponents_TargetsTenAndScoresCpuWinner()
    {
        var fixture = NewFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", "championship");
        await fixture.Hub.AddAiOpponents(RoomId);
        var championshipId = joined.ChampionshipId!.Value.ToString();
        await fixture.Hub.StartMatch(RoomId, championshipId);

        // The player dies first, then two bots: green wins the match.
        foreach (var color in new[] { "blue", "red", "dark" })
            await fixture.Hub.TankDestroy(new TankDestroyRequest
            {
                RoomId = RoomId,
                ChampionshipId = championshipId,
                Color = color,
            });

        var championship = await fixture.Championships.GetAsync(joined.ChampionshipId!.Value);
        Assert.NotNull(championship);
        Assert.Equal(10, championship!.TargetScore);

        var ended = Assert.Single(fixture.Captured.MatchEnds);
        Assert.True(ended.IsChampionship);
        var winner = ended.TanksScore.OrderByDescending(s => s.Score).First();
        Assert.Equal("green", winner.Color);
        Assert.Null(ended.ChampionshipWinnerId);

        // Next championship match starts with the bots again.
        await fixture.Hub.StartMatch(RoomId, championshipId);
        Assert.Equal(["green", "red", "dark"], fixture.Captured.MatchStarts[^1].AiColors);

        fixture.DeathWall.Stop(RoomId);
    }
}
