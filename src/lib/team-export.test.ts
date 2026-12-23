import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  buildTeamWorkbook,
  dayHeading,
  excelDate,
  sheetName,
  teamWorkbookBytes,
  type ExportProfile,
  type TeamExportData,
} from "./team-export";

function person(id: string, name: string, extra: Partial<ExportProfile> = {}): ExportProfile {
  return {
    id,
    full_name: name,
    email: `${id}@example.com`,
    phone: "08031234567",
    whatsapp_number: null,
    location: null,
    member_status: "active",
    coc_completed: true,
    claimed: true,
    birth_month: null,
    birth_day: null,
    created_at: "2026-01-05T10:00:00Z",
    access_revoked_at: null,
    access_revoked_reason: null,
    ...extra,
  };
}

const data: TeamExportData = {
  profiles: [
    person("u1", "Bola Ade", { birth_month: 3, birth_day: 14 }),
    person("u2", "Ada Obi", { email: "x@no-email.ideal-media.app", claimed: false }),
    person("u3", "Chidi Eze", { access_revoked_at: "2026-10-01T00:00:00Z", access_revoked_reason: "Left the church" }),
    person("u4", "Dayo Musa", { phone: null }),
  ],
  subunits: [
    { id: "s1", name: "Photography", category: "primary" },
    { id: "s2", name: "Graphic Design", category: "secondary" },
  ],
  memberships: [
    { user_id: "u1", subunit_id: "s1", membership_type: "primary", role_in_subunit: "leader" },
    { user_id: "u1", subunit_id: "s2", membership_type: "secondary", role_in_subunit: "member" },
    { user_id: "u2", subunit_id: "s1", membership_type: "primary", role_in_subunit: "member" },
  ],
  roles: [
    { user_id: "u1", role: "member" },
    { user_id: "u1", role: "subunit_leader" },
    { user_id: "u2", role: "member" },
  ],
  activities: [
    { id: "a1", name: "Sunday Service", is_attendance_signal: true },
    { id: "a2", name: "Set Up", is_attendance_signal: false },
  ],
  attendance: [
    { user_id: "u1", activity_id: "a1", service_date: "2026-11-15", status: "present", absence_reason: null, absence_note: null, source: "leader_submission" },
    { user_id: "u1", activity_id: "a1", service_date: "2026-11-22", status: "absent", absence_reason: "illness", absence_note: "Malaria", source: "absentee_paste" },
    { user_id: "u2", activity_id: "a1", service_date: "2026-11-22", status: "present", absence_reason: null, absence_note: null, source: "manual" },
    // Not an attendance signal: shown in the log but not in the totals.
    { user_id: "u2", activity_id: "a2", service_date: "2026-11-21", status: "absent", absence_reason: null, absence_note: null, source: "manual" },
  ],
  welfare: [
    { user_id: "u1", reason: "missed_service", level: 1, status: "pending", assigned_to: "u2", last_contact_at: null, notes: "Call on Monday", created_at: "2026-11-23T08:00:00Z" },
  ],
};

/** Round-trips through real .xlsx bytes, the way a person opening the file sees it. */
function open(d: TeamExportData) {
  const wb = XLSX.read(teamWorkbookBytes(buildTeamWorkbook(d, new Date("2026-12-01T09:30:00Z"))), { type: "array" });
  const rows = (name: string) =>
    XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], { defval: "", raw: false });
  return { wb, rows };
}

describe("buildTeamWorkbook", () => {
  it("has a sheet for each part of the team, in order", () => {
    const { wb } = open(data);
    expect(wb.SheetNames).toEqual(["Summary", "Members", "Subunits", "Sunday Service", "Set Up", "Attendance log", "Welfare"]);
  });

  it("lists every person once, archived ones included and marked", () => {
    const members = open(data).rows("Members");
    expect(members.map((m) => m.Name)).toEqual(["Ada Obi", "Bola Ade", "Chidi Eze", "Dayo Musa"]);
    const chidi = members.find((m) => m.Name === "Chidi Eze")!;
    expect(chidi.Access).toBe("Archived — Left the church");
    expect(members.find((m) => m.Name === "Dayo Musa")!["Primary subunit"]).toBe("No subunit yet");
  });

  it("keeps phone numbers as text so the leading 0 survives", () => {
    const { wb } = open(data);
    const ws = wb.Sheets["Members"];
    const header = XLSX.utils.sheet_to_json<string[]>(ws, { header: 1 })[0];
    const col = header.indexOf("Phone");
    const cell = ws[XLSX.utils.encode_cell({ r: 1, c: col })];
    expect(cell.t).toBe("s");
    expect(cell.v).toBe("08031234567");
  });

  it("fills subunits, roles, birthday and hides placeholder emails", () => {
    const members = open(data).rows("Members");
    const bola = members.find((m) => m.Name === "Bola Ade")!;
    expect(bola["Primary subunit"]).toBe("Photography");
    expect(bola["Other subunits"]).toBe("Graphic Design");
    expect(bola.Leads).toBe("Photography");
    expect(bola.Roles).toBe("Subunit leader");
    expect(bola.Birthday).toBe("14 Mar");
    const ada = members.find((m) => m.Name === "Ada Obi")!;
    expect(ada.Email).toBe("");
    expect(ada["Account claimed"]).toBe("No");
  });

  it("counts attendance on signal activities only", () => {
    const members = open(data).rows("Members");
    const bola = members.find((m) => m.Name === "Bola Ade")!;
    expect(bola["Services attended"]).toBe("1");
    expect(bola["Services missed"]).toBe("1");
    expect(bola["Attendance rate"]).toBe("50%");
    expect(bola["Last present"]).toBe("15 Nov 2026");
    const ada = members.find((m) => m.Name === "Ada Obi")!;
    expect(ada["Services missed"]).toBe("0"); // the Set Up absence does not count
  });

  it("lays each activity out as a register, one column per service", () => {
    const grid = open(data).rows("Sunday Service");
    const bola = grid.find((r) => r.Name === "Bola Ade")!;
    expect(bola["Sun 15 Nov 2026"]).toBe("P");
    expect(bola["Sun 22 Nov 2026"]).toBe("A");
    expect(bola.Present).toBe("1");
    // Active with no record still gets a row; archived with no record does not.
    expect(grid.some((r) => r.Name === "Dayo Musa")).toBe(true);
    expect(grid.some((r) => r.Name === "Chidi Eze")).toBe(false);
  });

  it("logs every record with readable labels, newest first", () => {
    const log = open(data).rows("Attendance log");
    expect(log).toHaveLength(4);
    expect(log[0]).toMatchObject({
      Date: "22 Nov 2026",
      Member: "Ada Obi",
      Status: "Present",
      "Recorded from": "Entered by hand",
    });
    const absent = log.find((r) => r.Member === "Bola Ade" && r.Status === "Absent")!;
    expect(absent["Absence reason"]).toBe("Illness");
    expect(absent.Note).toBe("Malaria");
  });

  it("includes welfare only when it was read, i.e. the downloader may see it", () => {
    const withWelfare = open(data);
    expect(withWelfare.rows("Welfare")[0]).toMatchObject({
      Member: "Bola Ade",
      Reason: "Missed service",
      "Assigned to": "Ada Obi",
      Notes: "Call on Monday",
    });
    const without = open({ ...data, welfare: null });
    expect(without.wb.SheetNames).not.toContain("Welfare");
  });

  it("summarises the roll without counting archived people", () => {
    const summary = XLSX.utils.sheet_to_json<unknown[]>(open(data).wb.Sheets["Summary"], { header: 1 });
    const value = (label: string) => summary.find((r) => r[0] === label)?.[1];
    expect(value("Members on the roll")).toBe(3);
    expect(value("Archived (access removed)")).toBe(1);
    expect(value("No subunit yet")).toBe(1);
    const photo = summary.find((r) => r[0] === "Photography")!;
    expect(photo.slice(1)).toEqual([2, 0, "Bola Ade"]);
  });

  it("returns real bytes: a Uint8Array that starts like a zip, as .xlsx files do", () => {
    const bytes = teamWorkbookBytes(buildTeamWorkbook(data));
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect([bytes[0], bytes[1]]).toEqual([0x50, 0x4b]); // "PK"
    expect(Buffer.from(bytes).length).toBe(bytes.length);
  });

  it("still produces a valid file for an empty team", () => {
    const { wb } = open({ profiles: [], subunits: [], memberships: [], roles: [], activities: [], attendance: [], welfare: null });
    expect(wb.SheetNames).toEqual(["Summary", "Members", "Subunits", "Attendance log"]);
  });
});

describe("helpers", () => {
  it("writes days as Excel day numbers, with no timezone drift", () => {
    expect(excelDate("2026-11-22")).toMatchObject({ t: "n", v: 46348 });
    expect(excelDate("2026-11-22T23:59:00Z")).toMatchObject({ v: 46348 });
    expect(excelDate(null)).toBeNull();
    expect(excelDate("not a date")).toBeNull();
  });

  it("names grid columns by weekday", () => {
    expect(dayHeading("2026-11-22")).toBe("Sun 22 Nov 2026");
    expect(dayHeading("2026-11-25")).toBe("Wed 25 Nov 2026");
  });

  it("makes sheet names Excel accepts, and unique", () => {
    const taken = new Set<string>();
    expect(sheetName("Prayer: Night/Vigil [Monthly]", taken)).toBe("Prayer Night Vigil Monthly");
    expect(sheetName("A very long activity name that goes past the limit", taken)).toHaveLength(31);
    expect(sheetName("Members", taken)).toBe("Members");
    expect(sheetName("members", taken)).toBe("members (2)");
  });
});
