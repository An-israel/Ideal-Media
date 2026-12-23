import * as XLSX from "xlsx";
import { reasonLabel } from "@/lib/absence-reasons";
import type {
  AbsenceReason,
  AttendanceSource,
  AttendanceStatus,
  MemberStatus,
  WelfareReason,
  WelfareStatus,
} from "@/lib/database.types";

/**
 * The whole media team as one Excel workbook, for the "Download everything"
 * button.
 *
 * Pure: it is handed rows that were already read and returns the workbook, so
 * what ends up in the file can be tested without a database. The reads live in
 * team-export-queries.ts.
 *
 * Course-only learners are deliberately absent. They are not part of the
 * department, and keeping them out of its records is the point of 0020.
 */

export interface ExportProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  whatsapp_number: string | null;
  location: string | null;
  member_status: MemberStatus;
  coc_completed: boolean;
  claimed: boolean;
  birth_month: number | null;
  birth_day: number | null;
  created_at: string;
  access_revoked_at: string | null;
  access_revoked_reason: string | null;
}

export interface ExportSubunit {
  id: string;
  name: string;
  category: "primary" | "secondary";
}

export interface ExportMembership {
  user_id: string;
  subunit_id: string;
  membership_type: "primary" | "secondary";
  role_in_subunit: "member" | "leader" | null;
}

export interface ExportRole {
  user_id: string;
  role: string;
}

export interface ExportActivity {
  id: string;
  name: string;
  is_attendance_signal: boolean;
}

export interface ExportAttendance {
  user_id: string;
  activity_id: string;
  service_date: string;
  status: AttendanceStatus;
  absence_reason: AbsenceReason | null;
  absence_note: string | null;
  source: AttendanceSource | null;
}

export interface ExportWelfare {
  user_id: string;
  reason: WelfareReason;
  level: number | null;
  status: WelfareStatus | null;
  assigned_to: string | null;
  last_contact_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface TeamExportData {
  profiles: ExportProfile[];
  subunits: ExportSubunit[];
  memberships: ExportMembership[];
  roles: ExportRole[];
  activities: ExportActivity[];
  attendance: ExportAttendance[];
  /** Null when the person downloading may not see welfare follow-ups. */
  welfare: ExportWelfare[] | null;
}

/** Placeholder address given to members added from a list before they claim. */
const PLACEHOLDER_EMAIL = "@no-email.ideal-media.app";
const DATE_FORMAT = "d mmm yyyy";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const STATUS_LABEL: Record<MemberStatus, string> = {
  active: "Active",
  inactive: "Inactive",
  traveled: "Travelled",
  graduated: "Graduated",
  left: "Left",
};
const ROLE_LABEL: Record<string, string> = {
  super_admin: "Super admin",
  secretary: "Secretary",
  welfare: "Welfare",
  subunit_leader: "Subunit leader",
  member: "Member",
};
const ATTENDANCE_LABEL: Record<AttendanceStatus, string> = {
  present: "Present",
  absent: "Absent",
  traveled: "Travelled",
  excused: "Excused",
};
/** One letter per status, so the grid reads like the hand-kept register. */
const ATTENDANCE_MARK: Record<AttendanceStatus, string> = {
  present: "P",
  absent: "A",
  traveled: "T",
  excused: "E",
};
const SOURCE_LABEL: Record<AttendanceSource, string> = {
  sheet_upload: "Sheet upload",
  manual: "Entered by hand",
  leader_submission: "Leader's report",
  absentee_paste: "Absentee list",
};
const WELFARE_REASON_LABEL: Record<WelfareReason, string> = {
  new_member: "New member",
  missed_service: "Missed service",
  traveled: "Travelled",
  inactive: "Inactive",
};
const WELFARE_STATUS_LABEL: Record<WelfareStatus, string> = {
  pending: "Pending",
  in_progress: "In progress",
  contacted: "Contacted",
  resolved: "Resolved",
};

type Cell = string | number | boolean | null | XLSX.CellObject;

/**
 * A calendar day as an Excel date cell.
 *
 * Written as Excel's own day number rather than a JS Date: SheetJS converts a
 * Date through the server's local timezone, which can move a service onto the
 * day before. A day number has no timezone to get wrong, and the cell still
 * sorts and filters as a date in Excel.
 */
export function excelDate(isoDay: string | null | undefined): XLSX.CellObject | null {
  if (!isoDay) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay);
  if (!m) return null;
  const serial = (Date.UTC(+m[1], +m[2] - 1, +m[3]) - Date.UTC(1899, 11, 30)) / 86_400_000;
  return { t: "n", v: serial, z: DATE_FORMAT };
}

/** "Sun 22 Nov 2026", for grid column headings. */
export function dayHeading(isoDay: string): string {
  const [y, mo, d] = isoDay.split("-").map(Number);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(Date.UTC(y, mo - 1, d)).getUTCDay()];
  return `${weekday} ${d} ${MONTHS[mo - 1]} ${y}`;
}

function birthday(p: ExportProfile): string {
  if (!p.birth_month || !p.birth_day || p.birth_month < 1 || p.birth_month > 12) return "";
  return `${p.birth_day} ${MONTHS[p.birth_month - 1]}`;
}

function text(s: string | null | undefined): XLSX.CellObject | string {
  // Phone numbers stay text: as numbers Excel drops the leading 0 and shows
  // long ones as 8.03E+09.
  return s ? { t: "s", v: s } : "";
}

function sheet(header: string[], rows: Cell[][], widths: number[]): XLSX.WorkSheet {
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  ws["!cols"] = widths.map((wch) => ({ wch }));
  if (rows.length > 0) {
    ws["!autofilter"] = {
      ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: header.length - 1 } }),
    };
  }
  return ws;
}

/** Excel refuses sheet names over 31 characters or containing : \ / ? * [ ]. */
export function sheetName(raw: string, taken: Set<string>): string {
  const base = raw.replace(/[:\\/?*[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, 31) || "Sheet";
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i++) {
    const suffix = ` (${i})`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  taken.add(name.toLowerCase());
  return name;
}

export function buildTeamWorkbook(data: TeamExportData, generatedAt: Date = new Date()): XLSX.WorkBook {
  const subunitById = new Map(data.subunits.map((s) => [s.id, s]));
  const profileById = new Map(data.profiles.map((p) => [p.id, p]));
  const people = [...data.profiles].sort((a, b) => a.full_name.localeCompare(b.full_name));

  const primaryOf = new Map<string, string>();
  const othersOf = new Map<string, string[]>();
  const leadsOf = new Map<string, string[]>();
  for (const m of data.memberships) {
    const unit = subunitById.get(m.subunit_id);
    if (!unit) continue;
    if (m.membership_type === "primary") primaryOf.set(m.user_id, unit.name);
    else othersOf.set(m.user_id, [...(othersOf.get(m.user_id) ?? []), unit.name]);
    if (m.role_in_subunit === "leader") leadsOf.set(m.user_id, [...(leadsOf.get(m.user_id) ?? []), unit.name]);
  }
  const rolesOf = new Map<string, string[]>();
  for (const r of data.roles) {
    if (r.role === "member") continue; // everyone is a member; listing it is noise
    rolesOf.set(r.user_id, [...(rolesOf.get(r.user_id) ?? []), ROLE_LABEL[r.role] ?? r.role]);
  }

  // Attendance totals, counted on the activities that measure attendance
  // (Sunday Service, Bible Study) — the same ones welfare follow-ups watch.
  const signalIds = new Set(data.activities.filter((a) => a.is_attendance_signal).map((a) => a.id));
  const totals = new Map<string, { present: number; missed: number; lastPresent: string | null }>();
  for (const r of data.attendance) {
    if (!signalIds.has(r.activity_id)) continue;
    const t = totals.get(r.user_id) ?? { present: 0, missed: 0, lastPresent: null };
    if (r.status === "present") {
      t.present++;
      if (!t.lastPresent || r.service_date > t.lastPresent) t.lastPresent = r.service_date;
    } else if (r.status === "absent") {
      t.missed++;
    }
    totals.set(r.user_id, t);
  }

  const wb = XLSX.utils.book_new();
  const taken = new Set<string>();
  const add = (ws: XLSX.WorkSheet, name: string) => XLSX.utils.book_append_sheet(wb, ws, sheetName(name, taken));

  // ---- Summary --------------------------------------------------------------
  const onRoll = people.filter((p) => !p.access_revoked_at);
  const countBy = (pred: (p: ExportProfile) => boolean) => onRoll.filter(pred).length;
  const summary: Cell[][] = [
    ["Media department — full team export"],
    ["Downloaded", `${generatedAt.toISOString().slice(0, 16).replace("T", " ")} UTC`],
    [],
    ["Members on the roll", onRoll.length],
    ...(["active", "inactive", "traveled", "graduated", "left"] as MemberStatus[]).map(
      (s): Cell[] => [`   ${STATUS_LABEL[s]}`, countBy((p) => p.member_status === s)]
    ),
    ["Archived (access removed)", people.length - onRoll.length],
    ["No subunit yet", countBy((p) => !primaryOf.has(p.id))],
    ["Code of Conduct not done", countBy((p) => !p.coc_completed)],
    [],
    ["Subunit", "Primary members", "Other members", "Leader(s)"],
    ...[...data.subunits]
      .sort((a, b) => (a.category === b.category ? a.name.localeCompare(b.name) : a.category === "primary" ? -1 : 1))
      .map((s): Cell[] => {
        const inUnit = data.memberships.filter(
          (m) => m.subunit_id === s.id && !profileById.get(m.user_id)?.access_revoked_at && profileById.has(m.user_id)
        );
        return [
          s.name,
          inUnit.filter((m) => m.membership_type === "primary").length,
          inUnit.filter((m) => m.membership_type === "secondary").length,
          inUnit
            .filter((m) => m.role_in_subunit === "leader")
            .map((m) => profileById.get(m.user_id)!.full_name)
            .join(", "),
        ];
      }),
    [],
    ["Sheets in this file"],
    ["Members", "Everyone, one row each, with contacts, subunits, roles and attendance totals"],
    ["Subunits", "Who is in each subunit, primary and secondary"],
    ...data.activities
      .filter((a) => data.attendance.some((r) => r.activity_id === a.id))
      .map((a): Cell[] => [a.name, "Attendance register: P present, A absent, T travelled, E excused"]),
    ["Attendance log", "Every attendance record, one row each, with absence reasons"],
    ...(data.welfare ? [["Welfare", "Every welfare follow-up"] as Cell[]] : []),
  ];
  const summaryWs = XLSX.utils.aoa_to_sheet(summary);
  summaryWs["!cols"] = [{ wch: 30 }, { wch: 22 }, { wch: 16 }, { wch: 40 }];
  add(summaryWs, "Summary");

  // ---- Members ----------------------------------------------------------------
  add(
    sheet(
      [
        "Name", "Phone", "WhatsApp", "Email", "Location", "Status", "Access",
        "Primary subunit", "Other subunits", "Leads", "Roles", "Birthday",
        "Code of Conduct", "Account claimed", "Joined",
        "Services attended", "Services missed", "Attendance rate", "Last present",
      ],
      people.map((p) => {
        const t = totals.get(p.id);
        const marked = t ? t.present + t.missed : 0;
        return [
          p.full_name,
          text(p.phone),
          text(p.whatsapp_number),
          p.email.endsWith(PLACEHOLDER_EMAIL) ? "" : p.email,
          p.location ?? "",
          STATUS_LABEL[p.member_status] ?? p.member_status,
          p.access_revoked_at
            ? `Archived${p.access_revoked_reason ? ` — ${p.access_revoked_reason}` : ""}`
            : "Active",
          primaryOf.get(p.id) ?? "No subunit yet",
          (othersOf.get(p.id) ?? []).sort().join(", "),
          (leadsOf.get(p.id) ?? []).sort().join(", "),
          (rolesOf.get(p.id) ?? []).join(", "),
          birthday(p),
          p.coc_completed ? "Done" : "Not yet",
          p.claimed ? "Yes" : "No",
          excelDate(p.created_at),
          t?.present ?? 0,
          t?.missed ?? 0,
          marked ? { t: "n", v: t!.present / marked, z: "0%" } : "",
          excelDate(t?.lastPresent),
        ];
      }),
      [26, 14, 14, 30, 14, 11, 12, 16, 26, 16, 22, 10, 15, 15, 12, 10, 10, 10, 12]
    ),
    "Members"
  );

  // ---- Subunits -------------------------------------------------------------
  const unitRows = data.memberships
    .filter((m) => subunitById.has(m.subunit_id) && profileById.has(m.user_id))
    .map((m) => ({ m, unit: subunitById.get(m.subunit_id)!, p: profileById.get(m.user_id)! }))
    .sort(
      (a, b) =>
        a.unit.name.localeCompare(b.unit.name) ||
        (a.m.role_in_subunit === "leader" ? 0 : 1) - (b.m.role_in_subunit === "leader" ? 0 : 1) ||
        a.p.full_name.localeCompare(b.p.full_name)
    );
  add(
    sheet(
      ["Subunit", "Kind", "Member", "Membership", "Role", "Phone", "Status", "Access"],
      unitRows.map(({ m, unit, p }) => [
        unit.name,
        unit.category === "primary" ? "Primary unit" : "Secondary unit",
        p.full_name,
        m.membership_type === "primary" ? "Primary" : "Secondary",
        m.role_in_subunit === "leader" ? "Leader" : "Member",
        text(p.phone),
        STATUS_LABEL[p.member_status] ?? p.member_status,
        p.access_revoked_at ? "Archived" : "Active",
      ]),
      [18, 15, 26, 12, 9, 14, 11, 10]
    ),
    "Subunits"
  );

  // ---- One register per activity ------------------------------------------------
  // Laid out like the sheets the department kept by hand: a row per member, a
  // column per service, newest service on the right.
  const activities = [...data.activities].sort(
    (a, b) => Number(b.is_attendance_signal) - Number(a.is_attendance_signal) || a.name.localeCompare(b.name)
  );
  for (const activity of activities) {
    const records = data.attendance.filter((r) => r.activity_id === activity.id);
    if (records.length === 0) continue;
    const dates = [...new Set(records.map((r) => r.service_date))].sort();
    const marks = new Map<string, Map<string, string>>();
    for (const r of records) {
      const row = marks.get(r.user_id) ?? new Map<string, string>();
      row.set(r.service_date, ATTENDANCE_MARK[r.status] ?? r.status);
      marks.set(r.user_id, row);
    }
    // Everyone with a record, plus everyone still active, so a member who has
    // never been marked shows up as a blank row rather than not at all.
    const rowsFor = people.filter((p) => marks.has(p.id) || (!p.access_revoked_at && p.member_status === "active"));
    add(
      sheet(
        ["Name", "Primary subunit", ...dates.map(dayHeading), "Present", "Absent"],
        rowsFor.map((p) => {
          const row = marks.get(p.id) ?? new Map<string, string>();
          const cells = dates.map((d) => row.get(d) ?? "");
          return [
            p.full_name,
            primaryOf.get(p.id) ?? "No subunit yet",
            ...cells,
            cells.filter((c) => c === "P").length,
            cells.filter((c) => c === "A").length,
          ];
        }),
        [26, 16, ...dates.map(() => 15), 8, 8]
      ),
      activity.name
    );
  }

  // ---- Attendance log -------------------------------------------------------------
  const activityName = new Map(data.activities.map((a) => [a.id, a.name]));
  const log = [...data.attendance]
    .filter((r) => profileById.has(r.user_id))
    .sort(
      (a, b) =>
        b.service_date.localeCompare(a.service_date) ||
        (activityName.get(a.activity_id) ?? "").localeCompare(activityName.get(b.activity_id) ?? "") ||
        profileById.get(a.user_id)!.full_name.localeCompare(profileById.get(b.user_id)!.full_name)
    );
  add(
    sheet(
      ["Date", "Activity", "Member", "Primary subunit", "Status", "Absence reason", "Note", "Recorded from"],
      log.map((r) => [
        excelDate(r.service_date),
        activityName.get(r.activity_id) ?? "",
        profileById.get(r.user_id)!.full_name,
        primaryOf.get(r.user_id) ?? "No subunit yet",
        ATTENDANCE_LABEL[r.status] ?? r.status,
        r.absence_reason ? reasonLabel(r.absence_reason) : "",
        r.absence_note ?? "",
        r.source ? SOURCE_LABEL[r.source] ?? r.source : "",
      ]),
      [12, 16, 26, 16, 10, 20, 30, 16]
    ),
    "Attendance log"
  );

  // ---- Welfare ----------------------------------------------------------------------
  if (data.welfare) {
    const welfare = [...data.welfare]
      .filter((w) => profileById.has(w.user_id))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    add(
      sheet(
        ["Member", "Phone", "Reason", "Level", "Status", "Assigned to", "Last contact", "Opened", "Notes"],
        welfare.map((w) => {
          const p = profileById.get(w.user_id)!;
          return [
            p.full_name,
            text(p.phone),
            WELFARE_REASON_LABEL[w.reason] ?? w.reason,
            w.level ?? "",
            w.status ? WELFARE_STATUS_LABEL[w.status] ?? w.status : "",
            w.assigned_to ? profileById.get(w.assigned_to)?.full_name ?? "" : "",
            excelDate(w.last_contact_at),
            excelDate(w.created_at),
            w.notes ?? "",
          ];
        }),
        [26, 14, 15, 7, 12, 22, 12, 12, 40]
      ),
      "Welfare"
    );
  }

  return wb;
}

/** The workbook as .xlsx bytes. */
export function teamWorkbookBytes(wb: XLSX.WorkBook): Uint8Array {
  // type "array" gives an ArrayBuffer, whatever the typings suggest.
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx", compression: true }) as ArrayBuffer);
}
