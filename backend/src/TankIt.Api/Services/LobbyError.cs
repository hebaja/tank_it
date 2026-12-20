namespace TankIt.Api.Services;

public enum LobbyError
{
    RoomFull,
    ColorTaken,
    AlreadyStarted,
    NotInRoom,
    NotHost,
    NotEnoughPlayers,
    NotAllReady,
    StartInProgress,
    InvalidColor,
    InvalidTransfer,
    CpuRoom,
}

public static class LobbyErrorExtensions
{
    // Sent to the client as the HubException message, so it reads as UI copy.
    public static string ToMessage(this LobbyError error) => error switch
    {
        LobbyError.RoomFull => "This room is already full.",
        LobbyError.ColorTaken => "That tank color is already taken in this room.",
        LobbyError.AlreadyStarted => "This match has already started and cannot be joined.",
        LobbyError.NotInRoom => "You are not in this room.",
        LobbyError.NotHost => "Only the room host can start the match.",
        LobbyError.NotEnoughPlayers => $"At least {RoomService.MinPlayersToStart} players are needed to start.",
        LobbyError.NotAllReady => "Every player must be ready before the match starts.",
        LobbyError.StartInProgress => "The match is already starting.",
        LobbyError.InvalidColor => "Invalid tank color.",
        LobbyError.InvalidTransfer => "This seat transfer is invalid or expired.",
        LobbyError.CpuRoom => "This room is a solo game against the CPU.",
        _ => throw new ArgumentOutOfRangeException(nameof(error)),
    };
}
