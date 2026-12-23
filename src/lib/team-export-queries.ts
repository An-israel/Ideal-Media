import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchAllRows } from "@/lib/pagination";
import type {
  ExportActivity,
  ExportAttendance,
  ExportMembership,
  ExportProfile,
  ExportRole,
  ExportSubunit,
  ExportWelfare,
  TeamExportData,
} from "@/lib/team-export";

type Page<T> = PromiseLike<{ data: T[] | null; error: { message: string } | null }>;

/**
 * Reads everything the team export needs, every row of it.
 *
 * Uses the service role, so the caller must already have checked who is
 * asking (the export route does). Each table is paged past PostgREST's
 * 1000-row cap and ordered by a unique key, so pages never overlap or skip.
 *
 * `includeWelfare` is false for anyone who cannot open welfare follow-ups in
 * the app: the file must not show them more than the site would.
 */
export async function getTeamExportData({ includeWelfare }: { includeWelfare: boolean }): Promise<TeamExportData> {
  const admin = createAdminClient();
  // Attendance is the one table that grows every week; give it a far higher
  // ceiling than the default so a long history is never cut short.
  const big = { maxPages: 500 };

  const [profiles, subunits, memberships, roles, activities, attendance, welfare] = await Promise.all([
    fetchAllRows<ExportProfile>((from, to) =>
      admin
        .from("profiles")
        .select(
          "id, full_name, email, phone, whatsapp_number, location, member_status, coc_completed, claimed, birth_month, birth_day, created_at, access_revoked_at, access_revoked_reason"
        )
        .order("id")
        .range(from, to) as unknown as Page<ExportProfile>
    ),
    fetchAllRows<ExportSubunit>((from, to) =>
      admin.from("subunits").select("id, name, category").order("id").range(from, to) as unknown as Page<ExportSubunit>
    ),
    fetchAllRows<ExportMembership>((from, to) =>
      admin
        .from("subunit_members")
        .select("user_id, subunit_id, membership_type, role_in_subunit")
        .order("id")
        .range(from, to) as unknown as Page<ExportMembership>
    ),
    fetchAllRows<ExportRole>((from, to) =>
      admin.from("user_roles").select("user_id, role").order("id").range(from, to) as unknown as Page<ExportRole>
    ),
    fetchAllRows<ExportActivity>((from, to) =>
      admin
        .from("activities")
        .select("id, name, is_attendance_signal")
        .order("id")
        .range(from, to) as unknown as Page<ExportActivity>
    ),
    fetchAllRows<ExportAttendance>(
      (from, to) =>
        admin
          .from("attendance_records")
          .select("user_id, activity_id, service_date, status, absence_reason, absence_note, source")
          .order("id")
          .range(from, to) as unknown as Page<ExportAttendance>,
      big
    ),
    includeWelfare
      ? fetchAllRows<ExportWelfare>((from, to) =>
          admin
            .from("welfare_followups")
            .select("user_id, reason, level, status, assigned_to, last_contact_at, notes, created_at")
            .order("id")
            .range(from, to) as unknown as Page<ExportWelfare>
        )
      : Promise.resolve(null),
  ]);

  return { profiles, subunits, memberships, roles, activities, attendance, welfare };
}
