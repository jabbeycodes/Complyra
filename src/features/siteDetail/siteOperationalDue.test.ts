import assert from "node:assert/strict";
import { test } from "node:test";
import { blankSafetyLines } from "../../data/monthlyChecks";
import { siteOperationalDue } from "./siteOperationalDue";

const input: Parameters<typeof siteOperationalDue>[0] = {
  siteId: "home",
  today: "2026-12-04",
  now: new Date("2026-12-04T18:00:00Z"),
  monthly: {
    equipment: [],
    equipmentLogs: [],
    drills: [],
    safetyReports: [
      { id: "safety", agencyId: "agency", siteId: "home", monthKey: "2026-12", lines: blankSafetyLines() },
      { id: "other-safety", agencyId: "agency", siteId: "other", monthKey: "2026-12", lines: blankSafetyLines() },
    ],
  },
  deadlines: { equipmentDay: 5, drillDay: 7, safetyDay: 3 },
  checklists: [
    { id: "late", siteId: "home", weekOf: "2026-11-29", dueAt: "2026-11-30T22:00:00Z", status: "open" },
    { id: "submitted", siteId: "home", weekOf: "2026-11-29", status: "submitted" },
  ],
  audits: [
    { id: "review", siteId: "home", year: 2026, quarter: 4, status: "in_progress" },
    { id: "previous-review", siteId: "home", year: 2026, quarter: 3, status: "finalized" },
  ],
  showSafety: true,
  showDrills: true,
};

test("site overview includes operational work with deadlines and routes", () => {
  const rows = siteOperationalDue(input);
  assert.deepEqual(rows.map(({ id, overdue, tab }) => ({ id, overdue, tab })), [
    { id: "late", overdue: true, tab: "checklists" },
    { id: "safety", overdue: true, tab: "checklists" },
    { id: "drills:2026-12", overdue: false, tab: "checklists" },
    { id: "review", overdue: false, tab: "audits" },
  ]);
  assert.match(rows[2].detail, /remaining/);
  assert.match(rows[3].detail, /In progress/);
});
