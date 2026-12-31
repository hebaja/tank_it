using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Tests.Fakes;

namespace TankIt.Api.Tests.Hubs;

public sealed class GameHubAiTests
{
    private const string RoomId = HubFixture.DefaultRoomId;

    /// <summary>One human (blue) in a room whose other seats are bots.</summary>
    private static async Task<(HubFixture Fixture, string ChampionshipId)> NewBotRoomAsync(string mode = "single")
    {
        var fixture = new HubFixture();
        var joined = await fixture.Hub.JoinRoom(RoomId, "blue", mode);
        foreach (var color in new[] { "green", "red", "dark" })
            await fixture.Hub.AddBot(RoomId, color);
        return (fixture, joined.ChampionshipId!.Value.ToString());
    }

    [Fact]
    public async Task JoinRoom_OwnerRejoin_ReturnsAiColors()
    {
        var (fixture, _) = await NewBotRoomAsync();

        // Same user (default caller) joining again, as after the lobby -> game redirect.
        var rejoined = await fixture.Hub.JoinRoom(RoomId, "blue", "single");

        Assert.Equal(["green", "red", "dark"], rejoined.AiColors);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task StartMatch_BroadcastsAiColors()
    {
        var (fixture, championshipId) = await NewBotRoomAsync();

        await fixture.StartFromLobbyAsync(championshipId);

        var started = Assert.Single(fixture.Captured.MatchStarts);
        Assert.Equal(["blue", "green", "red", "dark"], started.ActiveColors);
        Assert.Equal(["green", "red", "dark"], started.AiColors);

        fixture.DeathWall.Stop(RoomId);
    }

    [Fact]
    public async Task TankDestroy_CpuDeathsAreScored()
    {
        var (fixture, championshipId) = await NewBotRoomAsync();
        await fixture.StartFromLobbyAsync(championshipId);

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
        var (fixture, championshipId) = await NewBotRoomAsync("championship");
        await fixture.StartFromLobbyAsync(championshipId);

        // The player dies first, then two bots: green wins the match.
        foreach (var color in new[] { "blue", "red", "dark" })
            await fixture.Hub.TankDestroy(new TankDestroyRequest
            {
                RoomId = RoomId,
                ChampionshipId = championshipId,
                Color = color,
            });

        var championship = await fixture.Championships.GetAsync(Guid.Parse(championshipId));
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
