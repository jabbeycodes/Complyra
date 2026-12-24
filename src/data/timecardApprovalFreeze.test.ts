/**
 * T136 (partner retest): punches recorded AFTER a timecard was approved were
 * silently absorbed into the approved timecard — its total rose, the
 * approval still named the original approver and time, and nothing was
 * re-submitted, re-approved or logged.
 *
 * An approval now freezes what it covers (punch ids + snapshot + hours); a
 * later punch opens an amendment that counts only after re-submission and
 * re-approval, each step on the timecard's history.
 *
 * The owner and the reviewer act through their own local stores over ONE
 * shared bucket (a test localStorage that serves the same records to every
 * signed-in user, as the database does). The hosted half is pinned against
 * the migration text below and exercised for real by
 * supabase/tests/timecard_approval_freeze.sql.
 */
import { after, before, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHrStore, type HrStore } from "./hrStore";
import {
  TIMECARD_CHANGED_SINCE_APPROVAL,
  TIMECARD_CHANGED_WHILE_REVIEWING,
  TIMECARD_RETURN_NEEDS_REASON,
  timecardDecisionActions,
  timecardState,
  type HrPayPeriod,
} from "./hr";
import { payPeriodPunchWindow, summarizePayPeriod } from "./payPeriod";
import {
  approvedTimecardSummary,
  changesSinceApproval,
  timecardReview,
  timecardReviewPunches,
} from "./timecardApproval";
import { todayIso } from "./chart";

const AGENCY = "agency-t136";
const REVIEWER = "user-t136-reviewer";
const OWNER = "user-t136-owner";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261209150000_timecard_approval_freeze.sql", import.meta.url),
  "utf8",
);

/** One shared bucket for every user of the agency — the "database". */
class SharedBucketStorage {
  private shared: string | null = null;
  constructor(private readonly users: string[]) {}
  getItem(): string | null {
    if (!this.shared) return null;
    const bucket = JSON.parse(this.shared);
    return JSON.stringify({ [AGENCY]: Object.fromEntries(this.users.map((u) => [u, bucket])) });
  }
  setItem(_key: string, raw: string) {
    const root = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    for (const bucket of Object.values(root[AGENCY] ?? {})) {
      const json = JSON.stringify(bucket);
      if (json !== this.shared) {
        this.shared = json;
        return;
      }
    }
  }
  removeItem() {
    this.shared = null;
  }
  clear() {
    this.shared = null;
  }
}

const as = (userId: string): HrStore => createHrStore({ agencyId: AGENCY, userId });
/**
 * The clock is pinned to a fixed mid-day Central instant for this file.
 * The fixtures stamp punches minutesAgo(n) into a "today" pay period; on
 * the real clock, just after Central midnight those punches landed on the
 * previous Central day — outside the period — and the suite read
 * "0.00h approved" every night ~00:00–01:30 CST. Pinned at 12:00 Central,
 * every punch (and the owner's own clock-in) is in-period on any host
 * clock. Same pattern as medActivationNextDose.api.test.ts.
 */
const PINNED_NOW = new Date("2026-12-04T18:00:00.000Z"); // 12:00 Central
const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();

/** What the reviewer's Timecards tab sends when they approve. */
async function reviewOf(store: HrStore, period: HrPayPeriod, staffId: string) {
  const window = payPeriodPunchWindow(period);
  const punches = await store.listPunches(staffId, window.from, window.to);
  return {
    review: timecardReview(timecardReviewPunches(punches, period), summarizePayPeriod(punches, period)),
    live: summarizePayPeriod(punches, period),
    punches,
  };
}

describe("T136 — an approval covers exactly the hours that were reviewed", () => {
  let storage: SharedBucketStorage;
  before(() => {
    storage = new SharedBucketStorage([REVIEWER, OWNER]);
    Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
    mock.timers.enable({ apis: ["Date"], now: PINNED_NOW });
  });
  after(() => {
    mock.timers.reset();
    delete (globalThis as Record<string, unknown>).localStorage;
  });

  test("a punch after approval does not change the approved total; the amendment flow runs end to end", async () => {
    storage.clear();
    const today = todayIso();
    const period = await as(REVIEWER).createPayPeriod(today, today);
    await as(REVIEWER).grantRemotePunch(OWNER);
    // 3 minutes worked, submitted by the owner.
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "in", punchedAt: minutesAgo(40), reason: "Kiosk down" });
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "out", punchedAt: minutesAgo(37), reason: "Kiosk down" });
    await as(OWNER).submitTimecard(period.id);

    // The reviewer approves exactly what they saw.
    const seen = await reviewOf(as(REVIEWER), period, OWNER);
    assert.equal(seen.review.minutes, 3);
    const approved = await as(REVIEWER).decideTimecard(period.id, OWNER, "approved", "Hours match", seen.review);
    assert.equal(approved.approvedMinutes, 3);
    assert.deepEqual(approved.approvedPunchIds, seen.review.punchIds);
    assert.equal(approved.approvedPunches?.length, 2);

    // T136: the owner clocks in on the hub after approval, and a reviewer
    // records another 3-minute shift in the same period.
    await as(OWNER).clockIn();
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "in", punchedAt: minutesAgo(30), reason: "Late entry" });
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "out", punchedAt: minutesAgo(27), reason: "Late entry" });

    const card = (await as(REVIEWER).getTimecardApproval(period.id, OWNER))!;
    const now = await reviewOf(as(REVIEWER), period, OWNER);
    assert.equal(now.live.totalMinutes, 6, "the punches themselves were recorded");
    assert.equal(approvedTimecardSummary(card, period)?.totalMinutes, 3, "the approved total did not move");
    assert.equal(card.status, "approved");
    assert.equal(card.decidedBy, REVIEWER);
    assert.equal(card.decidedAt, approved.decidedAt, "the approval time is the original one");
    assert.equal(card.note, "Hours match");
    assert.deepEqual(card.approvedPunchIds, approved.approvedPunchIds, "the covered punch set is unchanged");
    assert.equal(timecardState(card), "changed", "the card shows it changed since approval");
    assert.equal(changesSinceApproval(card, now.punches).added.length, 3);
    const amended = (await as(OWNER).listTimecardEvents(period.id, OWNER)).filter((e) => e.event === "amended");
    assert.equal(amended.length, 3, "every change is on the timecard's history");
    assert.match(amended[0].detail ?? "", /^Changed since approval: a clock-in at .* was recorded\.$/);
    assert.equal(amended[0].actorId, OWNER, "attributed to whoever made the change");

    // Not approvable until re-submitted.
    assert.deepEqual(timecardDecisionActions(card), { canApprove: false, canRequestChanges: false });
    await assert.rejects(
      () => as(REVIEWER).decideTimecard(period.id, OWNER, "approved", "again", now.review),
      new RegExp(TIMECARD_CHANGED_SINCE_APPROVAL),
    );

    // Owner re-submits; the reviewer returns it without a reason (refused),
    // then with one; the owner re-submits again.
    const resubmitted = await as(OWNER).submitTimecard(period.id);
    assert.equal(timecardState(resubmitted), "resubmitted");
    assert.equal(resubmitted.approvedMinutes, 3, "re-submitting does not approve anything");
    await assert.rejects(
      () => as(REVIEWER).decideTimecard(period.id, OWNER, "changes_requested", "  "),
      new RegExp(TIMECARD_RETURN_NEEDS_REASON),
    );
    const returned = await as(REVIEWER).decideTimecard(period.id, OWNER, "changes_requested", "Close the open clock-in");
    assert.equal(timecardState(returned), "changed");
    assert.equal(returned.amendmentNote, "Close the open clock-in");
    assert.equal(returned.approvedMinutes, 3, "returning keeps the approved hours");
    await as(OWNER).submitTimecard(period.id);

    // A stale review (the original punch set) is refused; a fresh one
    // re-approves the changed hours as a new attributed approval.
    await assert.rejects(
      () => as(REVIEWER).decideTimecard(period.id, OWNER, "approved", "x", seen.review),
      new RegExp(TIMECARD_CHANGED_WHILE_REVIEWING),
    );
    const fresh = await reviewOf(as(REVIEWER), period, OWNER);
    const reapproved = await as(REVIEWER).decideTimecard(period.id, OWNER, "approved", "With the late entry", fresh.review);
    assert.equal(reapproved.approvedMinutes, 6);
    assert.equal(reapproved.approvedPunchIds?.length, 5);
    assert.equal(reapproved.amendmentStatus, null);
    assert.equal(reapproved.note, "With the late entry");
    assert.equal(timecardState(reapproved), "approved");

    const steps = (await as(OWNER).listTimecardEvents(period.id, OWNER)).map((e) => e.event);
    assert.deepEqual(steps, [
      "submitted",
      "approved",
      "amended",
      "amended",
      "amended",
      "resubmitted",
      "amendment_returned",
      "resubmitted",
      "reapproved",
    ]);
    const history = await as(OWNER).listTimecardEvents(period.id, OWNER);
    assert.equal(history.find((e) => e.event === "approved")?.minutes, 3);
    assert.equal(history.find((e) => e.event === "reapproved")?.minutes, 6);
    assert.equal(history.find((e) => e.event === "amendment_returned")?.note, "Close the open clock-in");
  });

  test("a manager's edit of a covered punch is diverted: the snapshot keeps the reviewed time", async () => {
    storage.clear();
    const today = todayIso();
    const period = await as(REVIEWER).createPayPeriod(today, today);
    const punch = await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "in", punchedAt: minutesAgo(50), reason: "Entry" });
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "out", punchedAt: minutesAgo(45), reason: "Entry" });
    await as(OWNER).submitTimecard(period.id); // T459: decided only once submitted
    const seen = await reviewOf(as(REVIEWER), period, OWNER);
    await as(REVIEWER).decideTimecard(period.id, OWNER, "approved", undefined, seen.review);

    await as(REVIEWER).editPunch(punch.id, { kind: "in", punchedAt: minutesAgo(55), reason: "Arrived earlier" });

    const card = (await as(REVIEWER).getTimecardApproval(period.id, OWNER))!;
    assert.equal(approvedTimecardSummary(card, period)?.totalMinutes, 5);
    assert.equal(card.approvedPunches?.find((p) => p.id === punch.id)?.punchedAt, punch.punchedAt);
    assert.equal(timecardState(card), "changed");
    const now = await reviewOf(as(REVIEWER), period, OWNER);
    const diff = changesSinceApproval(card, now.punches);
    assert.equal(diff.changed.length, 1);
    assert.equal(diff.changed[0].before.punchedAt, punch.punchedAt);
  });

  test("an approval made from a stale review is refused", async () => {
    storage.clear();
    const today = todayIso();
    const period = await as(REVIEWER).createPayPeriod(today, today);
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "in", punchedAt: minutesAgo(20), reason: "Entry" });
    await as(OWNER).submitTimecard(period.id); // T459: decided only once submitted
    const seen = await reviewOf(as(REVIEWER), period, OWNER);
    // A punch lands between loading the card and pressing Approve.
    await as(REVIEWER).addPunchForStaff({ staffId: OWNER, kind: "out", punchedAt: minutesAgo(10), reason: "Entry" });
    await assert.rejects(
      () => as(REVIEWER).decideTimecard(period.id, OWNER, "approved", undefined, seen.review),
      new RegExp(TIMECARD_CHANGED_WHILE_REVIEWING),
    );
    assert.equal(timecardState(await as(REVIEWER).getTimecardApproval(period.id, OWNER)), "submitted");
  });
});

describe("T136 — the database freezes approvals and diverts later punches (migration contract)", () => {
  test("approval records the reviewed punch set, verified against the period, and the hours", () => {
    assert.match(migration, /add column if not exists approved_punch_ids uuid\[\]/);
    assert.match(migration, /add column if not exists approved_minutes integer/);
    assert.match(migration, /create or replace function private\.freeze_timecard_approval\(/);
    assert.match(migration, /This timecard changed while you were reviewing it/);
    assert.match(migration, /if new\.status = 'approved' then\s+new := private\.freeze_timecard_approval\(new, true\);/);
  });

  test("the punch lock no longer refuses (or absorbs) approved time: a trigger opens an amendment", () => {
    // punch_lock_reason keeps only locked/exported periods.
    const lock = migration.slice(migration.indexOf("create or replace function private.punch_lock_reason("));
    assert.doesNotMatch(lock.slice(0, lock.indexOf("$$;")), /hr_timecard_approvals/);
    assert.match(migration, /create trigger hr_punches_timecard_amendment\s+after insert or update or delete on public\.hr_punches/);
    assert.match(migration, /'timecard\.amended'/);
  });

  test("an approved record changes only through re-submission and re-approval", () => {
    assert.match(migration, /It must be re-submitted before it can be approved again/);
    assert.match(migration, /Only the person whose timecard it is can re-submit it/);
    assert.match(migration, /create policy hr_timecard_approvals_resubmit on public\.hr_timecard_approvals/);
    for (const step of ["resubmitted", "reapproved", "amendment_returned"]) {
      assert.match(migration, new RegExp(`v_event := '${step}'`));
    }
  });

  test("existing approvals are backfilled once, with provenance", () => {
    assert.match(migration, /found when approvals began freezing their hours/);
    assert.match(migration, /'backfilled', true,\s+'source', 'hr_timecard_approvals'/);
    assert.match(migration, /not exists \(\s+select 1 from public\.audit_events x\s+where x\.target_id = a\.id and x\.action in \('timecard\.approved', 'timecard\.reapproved'\)/);
  });
});
