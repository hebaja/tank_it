namespace TankIt.Api.Services;

public enum AddParticipantResult
{
    Added,
    AlreadySeated,
    Transferred,
    InvalidColor,
    MatchStarted,
    RoomFull,
    ColorTaken,
    InvalidTransfer,
    CpuRoom,
}
