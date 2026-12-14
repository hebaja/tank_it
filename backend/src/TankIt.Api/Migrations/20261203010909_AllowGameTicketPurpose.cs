using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TankIt.Api.Migrations
{
    /// <inheritdoc />
    public partial class AllowGameTicketPurpose : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "oauth_login_tickets_purpose_check",
                table: "oauth_login_tickets");

            migrationBuilder.AddCheckConstraint(
                name: "oauth_login_tickets_purpose_check",
                table: "oauth_login_tickets",
                sql: "purpose IN ('login', 'link', 'game')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE FROM oauth_login_tickets WHERE purpose = 'game';");

            migrationBuilder.DropCheckConstraint(
                name: "oauth_login_tickets_purpose_check",
                table: "oauth_login_tickets");

            migrationBuilder.AddCheckConstraint(
                name: "oauth_login_tickets_purpose_check",
                table: "oauth_login_tickets",
                sql: "purpose IN ('login', 'link')");
        }
    }
}
