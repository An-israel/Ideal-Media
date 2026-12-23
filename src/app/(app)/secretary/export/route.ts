import { NextResponse } from "next/server";
import { getSessionRoles } from "@/lib/auth";
import { todayISO } from "@/lib/dates";
import { buildTeamWorkbook, teamWorkbookBytes } from "@/lib/team-export";
import { getTeamExportData } from "@/lib/team-export-queries";

// Always read fresh: this is a snapshot of the team at the moment of the click.
export const dynamic = "force-dynamic";
// A large team with years of attendance can take a few seconds to read.
export const maxDuration = 60;

/**
 * GET /secretary/export — the whole media team as one Excel file.
 *
 * The proxy already limits /secretary to the secretary and super admin. The
 * route checks again itself because it reads with the service role: a route
 * handler must never rely on the proxy alone to decide who sees every
 * member's phone number.
 */
export async function GET() {
  const session = await getSessionRoles();
  if (!session) {
    return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  }
  const isAdmin = session.roles.includes("super_admin");
  if (session.accessRevoked || !(isAdmin || session.roles.includes("secretary"))) {
    return NextResponse.json({ error: "Only the secretary or an admin can download the team list." }, { status: 403 });
  }

  // Welfare follow-ups go in only for people who can already see them in the
  // app (welfare team and super admin), matching the table's own policy.
  const includeWelfare = isAdmin || session.roles.includes("welfare");

  try {
    const data = await getTeamExportData({ includeWelfare });
    const bytes = teamWorkbookBytes(buildTeamWorkbook(data));
    const filename = `ideal-media-team-${todayISO()}.xlsx`;
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${filename}"`,
        // Every member's contact details: never cached by a browser or a CDN.
        "Cache-Control": "private, no-store, max-age=0",
      },
    });
  } catch (e) {
    console.error("[secretary/export] failed:", e);
    return NextResponse.json(
      { error: "The download could not be prepared. Please try again." },
      { status: 500 }
    );
  }
}
