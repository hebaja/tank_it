using System.ComponentModel.DataAnnotations.Schema;

namespace TankIt.Api.Models;

public class MatchParticipant
{
    public Guid Id { get; set; }
    public Guid MatchId { get; set; }
    public Match? Match { get; set; }
    public Guid? UserId { get; set; }
    public User? User { get; set; }
    /// <summary>
    /// In-memory snapshot of the player's username, filled on join (from the
    /// JWT) or on load (from <see cref="User"/>). Not persisted.
    /// </summary>
    [NotMapped]
    public string? Username { get; set; }
    public bool IsAi { get; set; }
    public bool IsMatchWinner { get; set; }
    public bool IsDone { get; set; }
    public bool IsChampionshipWinner { get; set; }
    public required string TankColor { get; set; }
    public short? Placement { get; set; }
    public short? Points { get; set; }
    public int ShotsFired { get; set; }
    public int Hits { get; set; }
    public int Kills { get; set; }
    public int? SurvivedSeconds { get; set; }
    public int? EloDelta { get; set; }
}
