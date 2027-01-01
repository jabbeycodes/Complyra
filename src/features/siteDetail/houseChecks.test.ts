/** Issue #98 — what the house tiles say, and what stands behind each one. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { EmergencyDrill, MonthlyWorkspace } from "../../data/monthlyChecks";
import { SAFETY_LINE_DEFS } from "../../data/monthlyChecks";
import type { QaAuditItemState } from "../../data/qaAudit";
import type { SiteShiftNoteView } from "../../data/shiftNotes";
import type { ExpiringCertificate, MedInventoryView, MedSupplyStatus, SessionUser, StaffClearanceRow } from "../../data/types";
import { defaultPermissions } from "../../data/permissions";
import { houseChecks, NOTES_READ_LIMIT, visibleHouseChecks, type HouseCheckKind, type HouseReads } from "./houseChecks";

const people = [
  { id: "i1", name: "Same Name", dateOfBirth: "1990-05-05" },
  { id: "i2", name: "Same Name", dateOfBirth: "1971-02-03" },
];
function check(kind: HouseCheckKind, over: { today?: string; drills?: Partial<EmergencyDrill>[]; monthly?: Partial<MonthlyWorkspace>; reads?: HouseReads; individuals?: typeof people } = {}) {
  return houseChecks({
    kinds: [kind],
    siteId: "s1",
    today: over.today ?? "2026-09-10",
    monthly: {
      drills: (over.drills ?? []).map((row) => ({ siteId: "s1", monthKey: "2026-09", ...row })), safetyReports: [], ...over.monthly,
    } as unknown as MonthlyWorkspace,
    deadlines: { drillDay: 25, safetyDay: 25, equipmentDay: 25 },
    individuals: over.individuals ?? people,
    staff: [],
    reads: over.reads ?? {},
  })[0];
}
const done = { date: "2026-09-05", time: "10:00", leaderName: "Staff One", participants: "Everyone" };

test("drills: each kind due this month is named, and a started one is not counted as done", () => {
  const drills = check("drills", { drills: [{ drillType: "fire", ...done }, { drillType: "tornado", ...done, time: "" }, { drillType: "severe_weather", ...done, siteId: "other" }] });
  assert.equal(drills.value, "1 of 3");
  assert.equal(drills.status, "Due soon");
  assert.deepEqual(drills.rows.map((row) => row.status), ["Complete", "Due soon", "Due soon"]);
  assert.match(drills.rows[1].detail!, /not finished/);
  assert.equal(check("drills", { today: "2026-09-26" }).status, "Overdue");
});

test("a finished drill counts even when an unfinished one of the same kind is also there", () => {
  assert.match(check("drills", { drills: [{ drillType: "fire" }, { drillType: "fire", ...done }] }).value, /^1 of/);
});

test("safety: every line still to check is listed, started or not", () => {
  assert.equal(check("safety").value, "Not started");
  assert.equal(check("safety").rows.length, SAFETY_LINE_DEFS.length);
  const lines = [{ key: SAFETY_LINE_DEFS[0].key, dateChecked: "2026-09-02", checkedBy: "Staff One" }];
  const started = check("safety", { monthly: { safetyReports: [{ siteId: "s1", monthKey: "2026-09", lines }] as never } });
  assert.equal(started.value, `1 of ${SAFETY_LINE_DEFS.length}`);
  assert.equal(started.rows.length, SAFETY_LINE_DEFS.length - 1);
});

test("training: who is not cleared comes first, with the reason", () => {
  const row = (userId: string, cleared: boolean, overdueCount = 0) =>
    ({ userId, fullName: userId, clearedForInRatio: cleared, overdueCount, gateReasons: cleared ? [] : ["CPR missing"] }) as unknown as StaffClearanceRow;
  const training = check("training", { reads: { training: [row("a", true), row("b", false)] } });
  assert.equal(training.value, "1 of 2");
  assert.equal(training.status, "Needs attention");
  assert.deepEqual(training.rows.map((one) => one.title), ["b", "a"]);
  assert.match(training.rows[0].detail!, /CPR missing/);
  assert.equal(check("training", { reads: { training: [row("b", false, 2)] } }).status, "Overdue");
});

test("certificates: one that ends today has not expired", () => {
  const cert = (id: string, daysRemaining: number) => ({ id, userId: id, staffName: id, certName: "CPR", expiresOn: "2026-09-10", daysRemaining }) as ExpiringCertificate;
  assert.equal(check("certificates", { reads: { certificates: [cert("a", 0)] } }).status, "Due soon");
  const expired = check("certificates", { reads: { certificates: [cert("a", 0), cert("b", -1)] } });
  assert.equal(expired.status, "Overdue");
  assert.deepEqual(expired.rows.map((row) => row.id), ["b", "a"]);
});

test("supply: a medication that needs a count is not shown as stocked or as zero", () => {
  const med = { id: "m1", individualId: "i2", medicationName: "Medication", strength: "5 mg", status: "unknown", lastCountedOn: null, deliveries: [] } as unknown as MedInventoryView;
  const supply = check("supply", {
    reads: { supply: { totalMeds: 4, alerts: [], needsCount: [med], criticalCount: 0, outCount: 0, checkedOn: "2026-09-10" } as unknown as MedSupplyStatus },
  });
  assert.equal(supply.value, "1 to check");
  assert.equal(supply.status, "Needs attention");
  // Two people share this name: the row says which, and opens the right chart.
  assert.match(supply.rows[0].title, /^Same Name · born Feb 3, 1971 · Medication/);
  assert.equal(supply.rows[0].individualId, "i2");
});

const notes = (count: number, noteDate: string, individualId = "i1") =>
  Array.from({ length: count }, (_, index) => ({ id: `${noteDate}-${index}`, individualId, noteDate }) as unknown as SiteShiftNoteView);

test("supply: a known low count is not called unavailable", () => {
  const supply = check("supply", {
    reads: { supply: { siteId: "s1", siteName: "Home", totalMeds: 2, okCount: 1, lowCount: 1, alerts: [{ id: "m1", individualId: "i1", medicationName: "Medication", strength: "", status: "low", deliveries: [] }], needsCount: [], allClear: false, summary: "1 medication is low.", checkedOn: "2026-09-10", criticalCount: 0, outCount: 0 } as unknown as MedSupplyStatus },
  });
  assert.equal(supply.value, "1 to check");
  assert.match(supply.sub, /^Checked /);
});

test("supply: unavailable on-hand counts cannot look stocked", () => {
  const supply = check("supply", {
    reads: { supply: { siteId: "s1", siteName: "Home", totalMeds: 2, okCount: 0, lowCount: 0, alerts: [], needsCount: [], allClear: false, summary: "On-hand counts unavailable.", checkedOn: "2026-09-10", criticalCount: 0, outCount: 0 } as MedSupplyStatus },
  });
  assert.equal(supply.value, "Needs review");
  assert.equal(supply.status, "Needs attention");
  assert.match(supply.empty, /could not be verified/);
});

test("notes: a person with none this month is named, last month's do not count", () => {
  const check1 = check("notes", { reads: { notes: [...notes(2, "2026-09-09"), ...notes(1, "2026-08-31", "i2")] } });
  assert.equal(check1.value, "2");
  assert.equal(check1.sub, "1 Individual has none");
  assert.match(check1.rows[0].title, /1971/);
  assert.equal(check1.rows[0].detail, "No notes this month");
});

test("notes: when the read stops at its limit, no one is said to have none", () => {
  const cut = check("notes", { reads: { notes: notes(NOTES_READ_LIMIT, "2026-09-09") } });
  assert.equal(cut.value, "100 or more");
  assert.equal(cut.status, "Needs attention");
  assert.match(cut.sub, /not seen in the newest 100 notes/);
  assert.match(cut.rows[0].detail!, /newest 100/);
});

test("disputes name the finding and who raised it", () => {
  const item = { key: "k", itemId: "nope", individualName: "", disputeRaisedByName: "Staff One", disputeNote: "See photo" } as unknown as QaAuditItemState;
  const disputes = check("disputes", { reads: { disputes: [{ audit: "Q3 2026", item }] } });
  assert.equal(disputes.value, "1");
  assert.equal(disputes.rows[0].detail, "Q3 2026 · raised by Staff One · See photo");
});

test("loading and failed are never shown as zero or all clear", () => {
  for (const kind of ["training", "certificates", "supply", "notes", "disputes"] as const) {
    assert.equal(check(kind).status, "Loading");
    const failed = check(kind, { reads: { [kind]: "failed" } });
    assert.equal(failed.status, "Unavailable");
    assert.match(failed.empty, /could not be loaded/);
  }
});

test("staff see only the checks their pages already give them", () => {
  const session = (roleKey: string) =>
    ({ userId: "u", agencyId: "a", siteId: "s1", role: roleKey, roleKey, permissions: defaultPermissions(roleKey), platformAdmin: false }) as unknown as SessionUser;
  const dsp = visibleHouseChecks(session("dsp"));
  for (const kind of ["training", "certificates", "disputes", "safety"] as const) assert.ok(!dsp.includes(kind), kind);
  assert.ok(visibleHouseChecks(session("administrator")).includes("certificates"));
});
