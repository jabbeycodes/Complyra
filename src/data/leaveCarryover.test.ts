/**
 * Year-end leave carryover in the app: the same rules the database applies
 * (supabase/tests/leave_carryover_run.sql), in the demo store. Years are
 * relative to today so the file never goes stale.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { centralTodayIso } from "./menuRecords";
import { createHrStore } from "./hrStore";
import { installSharedHrBucket } from "../testSupport/sharedHrBucket";
import { leaveCarryoverLines, leaveCarryoverYear } from "./leaveCarryover";
import type { HrAccrualLedgerEntry, HrAccrualPolicy } from "./hr";

const YEAR = Number(centralTodayIso().slice(0, 4));
const HR = "carry-hr";
const STAFF = "carry-staff";

const policy = (over: Partial<HrAccrualPolicy> = {}) =>
  ({ leaveType: "pto", carryoverCapHours: 40, carryoverBasis: "calendar_year", effectiveFrom: "2025-01-01", effectiveTo: null, active: true, ...over }) as HrAccrualPolicy;
const entry = (periodStart: string, accrued: number, over: Partial<HrAccrualLedgerEntry> = {}) =>
  ({ id: `${periodStart}-${accrued}`, staffId: STAFF, leaveType: "pto", periodStart, accrued, used: 0, adjustment: 0, ...over }) as HrAccrualLedgerEntry;
const lines = (policies: HrAccrualPolicy[], ledger: HrAccrualLedgerEntry[], asOf = "2027-01-05", basis: "calendar_year" | "anniversary" = "calendar_year") =>
  leaveCarryoverLines({ policies, ledger, basis, asOf });

test("the cap carries, the rest is removed, and this year's hours stay", () => {
  const [line] = lines([policy()], [entry("2026-06-01", 100), entry("2027-01-02", 5)]);
  assert.deepEqual([line.balance, line.carried, line.forfeited, line.balanceAfter], [100, 40, 60, 45]);
  assert.equal(line.startsOn, "2027-01-01");
});

test("hours used past the cap before a late run show as a negative balance after", () => {
  const [line] = lines([policy()], [entry("2026-06-01", 100), entry("2027-02-01", 0, { used: 70 })], "2027-03-01");
  assert.equal(line.balanceAfter, -30);
});

test("nothing for a negative balance or a policy that began after the boundary", () => {
  assert.deepEqual(lines([policy()], [entry("2026-06-01", -8)]), []);
  assert.deepEqual(lines([policy({ effectiveFrom: "2027-01-02" })], [entry("2026-06-01", 100)]), []);
});

test("the policy in effect on the boundary governs, even if it has ended since", () => {
  const earned = [entry("2026-03-10", 100)];
  const late = (effectiveTo: string, over: Partial<HrAccrualPolicy> = {}, basis: "calendar_year" | "anniversary" = "calendar_year") =>
    lines([policy({ effectiveTo, carryoverBasis: basis, ...over })], earned, "2027-06-01", basis).map((l) => [l.startsOn, l.carried, l.forfeited]);
  assert.deepEqual(late("2027-01-15"), [["2027-01-01", 40, 60]]);
  assert.deepEqual(late("2027-01-01"), [["2027-01-01", 40, 60]], "January 1 was its last day");
  assert.deepEqual(late("2026-12-31"), [], "ended before January 1");
  assert.deepEqual(late("2027-01-15", { active: false }), [["2027-01-01", 40, 60]], "turned off by HR as well");
  assert.deepEqual(late("2027-03-10", {}, "anniversary"), [["2027-03-10", 40, 60]]);
  assert.deepEqual(late("2027-03-09", {}, "anniversary"), []);
});

test("a policy HR turned off: the balance carries under the last policy's cap", () => {
  const earned = [entry("2026-06-01", 100)];
  const off = (over: Partial<HrAccrualPolicy>) => policy({ active: false, ...over });
  const of = (...policies: HrAccrualPolicy[]) => lines(policies, earned).map((l) => [l.carried, l.forfeited, l.policyActive]);
  assert.deepEqual(of(off({})), [[40, 60, false]]);
  assert.deepEqual(lines([off({})], [entry("2026-06-01", 12)]).map((l) => [l.carried, l.forfeited]), [[12, 0]], "under the cap, all of it");
  const older = off({ carryoverCapHours: 10, effectiveFrom: "2024-01-01" });
  assert.deepEqual(of(older, off({})), [[40, 60, false]], "the later of two");
  assert.equal(lines([older, off({})], earned)[0].policyStartsOn, "2025-01-01", "and the line says which");
  assert.deepEqual(of(off({}), older), [[40, 60, false]], "in either order");
  const sameDay = (createdAt: string, carryoverCapHours: number) => off({ createdAt, carryoverCapHours });
  assert.deepEqual(of(sameDay("2026-02-01T00:00:00Z", 30), sameDay("2026-01-01T00:00:00Z", 20)), [[30, 70, false]], "same start: the one added last");
  assert.deepEqual(of(off({}), policy({ carryoverCapHours: 0, effectiveFrom: "2027-01-10" })), [[40, 60, false]], "replaced in January, before the run");
  assert.deepEqual(of(policy({ carryoverCapHours: 80 }), off({ effectiveFrom: "2026-12-01" })), [[80, 20, true]], "an active policy comes first");
  assert.deepEqual(of(older, off({ effectiveTo: "2026-12-31" })), [], "the last one ended before January 1, and an older one does not step in");
  assert.deepEqual(lines([off({ carryoverBasis: "anniversary" }), policy({ effectiveFrom: "2027-01-10" })], earned), [], "only on its own basis");
});

test("people whose access has ended are left out, on the day the list is read as of", () => {
  const ledger = [entry("2026-06-01", 100)];
  const kept = (expiresOn: string | null, asOf: string) =>
    leaveCarryoverLines({ policies: [policy()], ledger, basis: "calendar_year", asOf, staffAccess: [{ id: STAFF, expiresOn }] }).map((l) => l.staffId);
  assert.deepEqual(kept(null, "2027-01-05"), [STAFF]);
  assert.deepEqual(kept("2027-01-05", "2027-01-05"), [STAFF], "their last day still counts");
  assert.deepEqual(kept("2027-01-04", "2027-01-05"), []);
  assert.deepEqual(kept("2026-12-31", "2027-01-01"), [], "a look ahead leaves out someone leaving this year");
  assert.equal(leaveCarryoverLines({ policies: [policy()], ledger, basis: "calendar_year", asOf: "2027-01-05", staffAccess: [] }).length, 1,
    "someone the viewer's staff list does not cover is still listed");
});

test("an anniversary is due once it has passed, and once only", () => {
  const p = [policy({ carryoverBasis: "anniversary", carryoverCapHours: 20 })];
  const first = entry("2026-03-10", 60);
  assert.deepEqual(lines(p, [first], "2027-03-09", "anniversary"), []);
  assert.equal(lines(p, [first], "2027-03-10", "anniversary")[0].startsOn, "2027-03-10");
  const done = entry("2027-03-10", 0, { adjustment: -40, submissionKey: "carryover:x" });
  assert.deepEqual(lines(p, [first, done], "2027-04-01", "anniversary"), []);
  // An older entry moves the anniversary; the year is still done.
  assert.deepEqual(lines(p, [first, done, entry("2026-02-01", 30)], "2027-04-01", "anniversary"), []);
  assert.equal(lines([policy({ carryoverBasis: "anniversary", effectiveFrom: "2024-01-01" })], [entry("2024-02-29", 60)], "2025-06-01", "anniversary")[0].startsOn, "2025-02-28");
});

test("December looks ahead to next year; every other month shows this year", () => {
  assert.equal(leaveCarryoverYear("calendar_year", "2026-12-24"), 2027);
  assert.equal(leaveCarryoverYear("calendar_year", "2027-01-01"), 2027);
  assert.equal(leaveCarryoverYear("anniversary", "2026-12-24"), 2026);
});

let hub: ReturnType<typeof installSharedHrBucket>;
before(() => {
  hub = installSharedHrBucket("agency-carry", [HR, STAFF]);
});
after(() => hub.uninstall());

test("demo store: preview, one run, then refused", async () => {
  const hr = hub.as(HR);
  await hr.createAccrualPolicy({
    leaveType: "pto",
    tenureBands: [{ minYears: 0, maxYears: null, hoursPerPeriod: 4 }],
    carryoverCapHours: 40,
    carryoverBasis: "calendar_year",
    effectiveFrom: `${YEAR - 1}-01-01`,
    effectiveTo: null,
  });
  await hr.postLedgerEntry({ staffId: STAFF, leaveType: "pto", periodStart: `${YEAR - 1}-06-01`, accrued: 100 });

  const ahead = await hr.previewLeaveCarryover("calendar_year", YEAR + 1);
  assert.equal(ahead.canRun, false);
  await assert.rejects(() => hr.runLeaveCarryover("calendar_year", YEAR + 1, ahead.fingerprint), /from January 1/);

  const view = await hr.previewLeaveCarryover("calendar_year", YEAR);
  assert.equal(view.canRun, true);
  assert.deepEqual(view.lines.map((l) => [l.staffId, l.carried, l.forfeited]), [[STAFF, 40, 60]]);
  assert.equal((await hr.listLedgerEntries(STAFF)).length, 1, "looking posts nothing");

  await assert.rejects(() => hr.runLeaveCarryover("calendar_year", YEAR, "stale"), /changed since/);
  const run = await hr.runLeaveCarryover("calendar_year", YEAR, view.fingerprint);
  assert.deepEqual([run.people, run.carriedHours, run.forfeitedHours], [1, 40, 60]);
  assert.equal((await hr.listLedgerEntries(STAFF)).reduce((n, e) => n + e.accrued - e.used + e.adjustment, 0), 40);

  await assert.rejects(() => hr.runLeaveCarryover("calendar_year", YEAR, view.fingerprint), /already been run/);
  const after = await hr.previewLeaveCarryover("calendar_year", YEAR);
  assert.equal(after.canRun, false);
  assert.equal(after.run?.people, 1);
});

test("demo store: turning the policy off keeps the balance under its cap, and turning it back on does not take more", async () => {
  hub.storage.clear();
  const hr = hub.as(HR);
  const made = await hr.createAccrualPolicy({
    leaveType: "pto",
    tenureBands: [{ minYears: 0, maxYears: null, hoursPerPeriod: 4 }],
    carryoverCapHours: 40,
    carryoverBasis: "calendar_year",
    effectiveFrom: `${YEAR - 1}-01-01`,
    effectiveTo: null,
  });
  await hr.postLedgerEntry({ staffId: STAFF, leaveType: "pto", periodStart: `${YEAR - 1}-06-01`, accrued: 100 });
  await hr.setAccrualPolicyActive(made.id, false);
  const total = async () => (await hr.listLedgerEntries(STAFF)).reduce((n, e) => n + e.accrued - e.used + e.adjustment, 0);
  assert.equal(await total(), 100);
  const view = await hr.previewLeaveCarryover("calendar_year", YEAR);
  assert.deepEqual(view.lines.map((l) => [l.staffId, l.carried, l.forfeited]), [[STAFF, 40, 60]]);
  await hr.runLeaveCarryover("calendar_year", YEAR, view.fingerprint);
  await hr.setAccrualPolicyActive(made.id, true);
  await assert.rejects(() => hr.runLeaveCarryover("calendar_year", YEAR, view.fingerprint), /already been run/);
  assert.equal(await total(), 40);
});

test("demo store: someone whose access has ended is not listed and keeps their balance", async () => {
  hub.storage.clear();
  await hub.as(HR).createAccrualPolicy({
    leaveType: "pto",
    tenureBands: [{ minYears: 0, maxYears: null, hoursPerPeriod: 4 }],
    carryoverCapHours: 40,
    carryoverBasis: "calendar_year",
    effectiveFrom: `${YEAR - 1}-01-01`,
    effectiveTo: null,
  });
  for (const staffId of [HR, STAFF]) {
    await hub.as(HR).postLedgerEntry({ staffId, leaveType: "pto", periodStart: `${YEAR - 1}-06-01`, accrued: 100 });
  }
  const hr = createHrStore({
    agencyId: "agency-carry",
    userId: HR,
    staffAccess: [{ id: HR, expiresOn: null }, { id: STAFF, expiresOn: `${YEAR - 1}-12-20` }],
  });
  const view = await hr.previewLeaveCarryover("calendar_year", YEAR);
  assert.deepEqual(view.lines.map((l) => l.staffId), [HR]);
  assert.equal((await hr.runLeaveCarryover("calendar_year", YEAR, view.fingerprint)).people, 1);
  const total = async (staffId: string) => (await hr.listLedgerEntries(staffId)).reduce((n, e) => n + e.accrued - e.used + e.adjustment, 0);
  assert.deepEqual([await total(HR), await total(STAFF)], [40, 100]);
});
