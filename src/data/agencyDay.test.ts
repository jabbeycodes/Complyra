import { test } from "node:test";
import assert from "node:assert/strict";
import { agencyDay } from "./agencyDay";
import { formatDate, formatDateLong } from "../components";
import { shiftsForTimeOffRequest, timeOffShiftWindow } from "./timeOffCoverage";
import { scheduledVsActual } from "../features/employeeHub/punchInsights";
import type { HrPunch, HrShift } from "./hr";

test("an evening instant belongs to the agency's day, not the UTC day", () => {
  assert.equal(agencyDay("2027-01-01T01:15:00.000Z"), "2026-12-31"); // 7:15 PM CST
  assert.equal(agencyDay("2026-07-02T00:30:00+00:00"), "2026-07-01"); // 7:30 PM CDT
  assert.equal(agencyDay("2026-12-31 23:59:00+00"), "2026-12-31");
  assert.equal(agencyDay("2026-12-31T18:00:00.000Z"), "2026-12-31");
});

test("dates and zone-less wall times are already the agency's day", () => {
  assert.equal(agencyDay("2026-12-31"), "2026-12-31");
  assert.equal(agencyDay("2026-12-31T22:00:00"), "2026-12-31");
  assert.equal(agencyDay("2026-12-31T23:59:59.999"), "2026-12-31");
  assert.equal(agencyDay("not a date"), "not a date");
});

test("a record signed at 7:15 PM on New Year's Eve is not dated January 1", () => {
  assert.equal(formatDateLong("2027-01-01T01:15:00.000Z"), "Dec 31, 2026");
  assert.equal(formatDate("2027-01-01T01:15:00.000Z"), "Dec 31");
  assert.equal(formatDateLong("2026-12-31"), "Dec 31, 2026");
});

const shift = (id: string, startsAt: string, endsAt: string) =>
  ({ id, staffId: "dsp", status: "published", startsAt, endsAt, title: id, siteId: "home" }) as unknown as HrShift;
// Central: Thu Dec 3 10 PM to Fri 6 AM, Fri 10 PM to Sat 6 AM, Sat 10 PM to Sun 6 AM.
const nights = [
  shift("thu", "2026-12-04T04:00:00.000Z", "2026-12-04T12:00:00.000Z"),
  shift("fri", "2026-12-05T04:00:00.000Z", "2026-12-05T12:00:00.000Z"),
  shift("sat", "2026-12-06T04:00:00.000Z", "2026-12-06T12:00:00.000Z"),
];

test("Friday off releases Friday's overnight, not Thursday's", () => {
  const request = { staffId: "dsp", startsOn: "2026-12-04", endsOn: "2026-12-04", days: [{ date: "2026-12-04", hours: 8 }] };
  assert.deepEqual(shiftsForTimeOffRequest(nights, request).map((s) => s.id), ["fri"]);
  // The window handed to listShifts (starts >= from, ends <= to) must hold it.
  const { from, to } = timeOffShiftWindow(request);
  const loaded = nights.filter((s) => s.startsAt >= from && s.endsAt <= to).map((s) => s.id);
  assert.ok(loaded.includes("fri"), `window ${from} to ${to} loses the overnight`);
});

test("an evening shift and its punches share one row on the day they started", () => {
  const punch = (id: string, kind: "in" | "out", at: string) =>
    ({ id, staffId: "dsp", siteId: "home", kind, punchedAt: at, at, source: "web" }) as unknown as HrPunch;
  const rows = scheduledVsActual({
    staffId: "dsp",
    shifts: [nights[1]],
    punches: [punch("a", "in", "2026-12-05T04:00:00.000Z"), punch("b", "out", "2026-12-05T12:00:00.000Z")],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].date, "2026-12-04");
  assert.deepEqual(rows[0].shiftLabels, ["fri"]);
});

test("no code cuts the date out of a timestamp field", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const root = new URL("../", import.meta.url);
  const offenders = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|seed|demo|testSupport/i.test(file))
    .filter((file) => /(?:\w*At|\w+_at)!?\.slice\(0, ?10\)/.test(readFileSync(new URL(file, root), "utf8")));
  assert.deepEqual(offenders, [], "use agencyDay(): the first ten characters are the UTC date");
});
