using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using TankIt.Api.Hubs.Dtos;
using TankIt.Api.Models;
using TankIt.Api.Services;

namespace TankIt.Api.Controllers;

public sealed record CreateRoomRequest(string? Mode);

/// <summary>
/// Room browsing and creation. Joining, leaving, ready-up and the match start
/// run on GameHub, where the room's SignalR group lives.
/// </summary>
[ApiController]
[Authorize]
[Route("api/rooms")]
public class RoomsController(RoomService rooms) : ControllerBase
{
    // GET /api/rooms -> rooms with a free seat whose match has not started.
    [HttpGet]
    public ActionResult<RoomSummaryDto[]> List() => rooms.ListJoinableRooms();

    // POST /api/rooms { mode } -> a new room hosted by the caller, who then
    // joins it through GameHub.JoinRoom with the returned roomId.
    [HttpPost]
    public ActionResult<RoomSummaryDto> Create(CreateRoomRequest request)
    {
        if (!Guid.TryParse(User.FindFirstValue(ClaimTypes.NameIdentifier), out var userId))
            return Unauthorized();

        GameMode mode;
        try
        {
            mode = GameModeExtensions.FromWireValue(request.Mode);
        }
        catch (ArgumentException)
        {
            return BadRequest(new { error = $"Unknown game mode '{request.Mode}'." });
        }

        var username = User.FindFirstValue(JwtRegisteredClaimNames.UniqueName)
            ?? User.FindFirstValue(ClaimTypes.Name)
            ?? "player";

        var room = rooms.CreateRoom(mode, userId, username);
        return StatusCode(StatusCodes.Status201Created, room);
    }
}
