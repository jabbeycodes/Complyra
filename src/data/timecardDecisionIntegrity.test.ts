/**
 * PAYROLL-INTEGRITY (partner findings T108 / T109 / T111): timecard
 * decisions are per-timecard, attributed records; an approval leaves a trace
 * on the record, in the timecard's history and (hosted) in the Activity log;
 * an approved timecard is settled.
 *
 * Store tests run the real local store (no Supabase env in unit tests), the
 * owner and the reviewer over one shared bucket. T459: every decided timecard
 * is first worked and submitted by its owner. The
 * hosted half is pinned against the migration text here and exercised for
 * real by supabase/tests/payroll_approval_integrity.sql.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { installSharedHrBucket, workedAndSubmitted } from "../testSupport/sharedHrBucket";
import { TIMECARD_ALREADY_APPROVED, timecardDecisionActions } from "./hr";

const AGENCY = "agency-t108";
const REVIEWER = "user-reviewer";
const PERSON_A = "user-person-a";
const PERSON_B = "user-person-b";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261208190000_payroll_approval_integrity.sql", import.meta.url),
  "utf8",
);

let shared: ReturnType<typeof installSharedHrBucket>;
before(() => {
  shared = installSharedHrBucket(AGENCY, [REVIEWER, PERSON_A, PERSON_B]);
});
after(() => shared.uninstall());
beforeEach(() => shared.storage.clear());

const reviewer = () => shared.as(REVIEWER);
/** The owner works a shift on `day` and submits (T459). */
const submitted = (periodId: string, staffId: string, day = "2026-12-08") =>
  workedAndSubmitted(shared.as, { reviewerId: REVIEWER, staffId, periodId, day });

describe("T108 — a decision note belongs to one timecard", () => {
  test("two people's timecards in the same period hold independent notes", async () => {
    const period = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(period.id, PERSON_A);
    await submitted(period.id, PERSON_B);
    await reviewer().decideTimecard(period.id, PERSON_A, "approved", "Hours match the schedule");
    await reviewer().decideTimecard(period.id, PERSON_B, "changes_requested", "Missing Tuesday clock-out");

    const a = await reviewer().getTimecardApproval(period.id, PERSON_A);
    const b = await reviewer().getTimecardApproval(period.id, PERSON_B);
    assert.equal(a?.note, "Hours match the schedule");
    assert.equal(b?.note, "Missing Tuesday clock-out");

    // Each card's history carries only its own decision.
    const aEvents = await reviewer().listTimecardEvents(period.id, PERSON_A);
    const bEvents = await reviewer().listTimecardEvents(period.id, PERSON_B);
    assert.deepEqual(aEvents.map((e) => [e.event, e.note]), [["submitted", null], ["approved", "Hours match the schedule"]]);
    assert.deepEqual(bEvents.map((e) => [e.event, e.note]), [["submitted", null], ["changes_requested", "Missing Tuesday clock-out"]]);
  });

  test("a timecard nobody decided carries no note at all — nothing is pre-filled", async () => {
    const period = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(period.id, PERSON_A);
    await reviewer().decideTimecard(period.id, PERSON_A, "approved", "Thanks — approved");
    assert.equal(await reviewer().getTimecardApproval(period.id, PERSON_B), null);
    assert.deepEqual(await reviewer().listTimecardEvents(period.id, PERSON_B), []);
  });

  test("the same person's timecards in different periods do not share a note", async () => {
    const first = await reviewer().createPayPeriod("2026-11-20", "2026-12-03");
    const second = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(first.id, PERSON_A, "2026-11-24");
    await submitted(second.id, PERSON_A, "2026-12-08");
    await reviewer().decideTimecard(first.id, PERSON_A, "approved", "First period note");
    await reviewer().decideTimecard(second.id, PERSON_A, "approved");
    assert.equal((await reviewer().getTimecardApproval(first.id, PERSON_A))?.note, "First period note");
    assert.equal((await reviewer().getTimecardApproval(second.id, PERSON_A))?.note, null);
    const secondEvents = await reviewer().listTimecardEvents(second.id, PERSON_A);
    assert.equal(secondEvents.find((e) => e.event === "approved")?.note, null);
  });

  test("a returned row is a copy: a later decision never rewrites what a caller holds", async () => {
    const period = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(period.id, PERSON_A);
    const first = await reviewer().decideTimecard(period.id, PERSON_A, "changes_requested", "Fix Monday");
    await shared.as(PERSON_A).submitTimecard(period.id);
    await reviewer().decideTimecard(period.id, PERSON_A, "approved", "Fixed, approved");
    assert.equal(first.status, "changes_requested");
    assert.equal(first.note, "Fix Monday");
  });
});

describe("T109 — approving a timecard leaves a trace", () => {
  test("the record carries approver, time and note, and the history records the decision", async () => {
    const period = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(period.id, PERSON_A);
    const before = Date.now();
    const approved = await reviewer().decideTimecard(period.id, PERSON_A, "approved", "  Looks right  ");
    assert.equal(approved.status, "approved");
    assert.equal(approved.decidedBy, REVIEWER);
    assert.ok(approved.decidedAt && Date.parse(approved.decidedAt) >= before - 1000, "decision time stamped");
    assert.equal(approved.note, "Looks right", "the note is stored trimmed, on this timecard");

    const events = await reviewer().listTimecardEvents(period.id, PERSON_A);
    assert.deepEqual(events.map((e) => e.event), ["submitted", "approved"]);
    const decision = events[1];
    assert.equal(decision.actorId, REVIEWER);
    assert.equal(decision.note, "Looks right");
    assert.equal(decision.approvalId, approved.id);
    assert.equal(decision.createdAt, approved.decidedAt);
  });

  test("the Payroll list returns each timecard's own approver and time", async () => {
    const period = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(period.id, PERSON_A);
    await submitted(period.id, PERSON_B);
    await reviewer().decideTimecard(period.id, PERSON_A, "approved", "A ok");
    await reviewer().decideTimecard(period.id, PERSON_B, "changes_requested", "B fix");
    const rows = await reviewer().listTimecardApprovals(period.id);
    const byStaff = Object.fromEntries(rows.map((r) => [r.staffId, r]));
    assert.equal(byStaff[PERSON_A].decidedBy, REVIEWER);
    assert.equal(byStaff[PERSON_A].note, "A ok");
    assert.equal(byStaff[PERSON_B].note, "B fix");
  });
  test("hosted: a server trigger writes the history row and an attributed Activity-log event", () => {
    assert.match(migration, /create table if not exists public\.hr_timecard_events/);
    assert.match(migration, /create or replace function private\.record_hr_timecard_event\(\)/);
    assert.match(migration, /after insert or update on public\.hr_timecard_approvals/);
    assert.match(migration, /insert into public\.audit_events \(agency_id, actor_id, action, target_type, target_id, detail, metadata\)/);
    assert.ok(migration.includes("'timecard.' || new.status"), "action is timecard.<status>");
    assert.ok(migration.includes("'hr_timecard_approval'"), "event targets the timecard row");
    // The browser cannot write (or forge) a timecard event.
    assert.match(migration, /create policy timecard_audit_server_only on public\.audit_events as restrictive\s+for insert/);
    assert.ok(!/grant (insert|update|delete)[^;]*hr_timecard_events/.test(migration), "no write grant on the history");
    // Family-viewer accounts never read the history (every RLS table carries
    // the restrictive viewer guard; pgTAP family_viewer_access test 67).
    assert.ok(
      migration.includes("select private.apply_viewer_guard('public.hr_timecard_events');"),
      "the history table carries the viewer guard",
    );
  });
});

describe("T111 — an approved timecard is settled", () => {
  test("the decision helper offers nothing once approved, and nothing before submission (T459)", () => {
    assert.deepEqual(timecardDecisionActions({ status: "approved" }), {
      canApprove: false,
      canRequestChanges: false,
    });
    assert.deepEqual(timecardDecisionActions({ status: "submitted" }), { canApprove: true, canRequestChanges: true });
    for (const status of ["pending", "changes_requested"] as const) {
      assert.deepEqual(timecardDecisionActions({ status }), { canApprove: false, canRequestChanges: false }, status);
    }
    assert.deepEqual(timecardDecisionActions(null), { canApprove: false, canRequestChanges: false });
  });

  test("the store refuses Request changes and a second approval on an approved timecard", async () => {
    const period = await reviewer().createPayPeriod("2026-12-04", "2026-12-17");
    await submitted(period.id, PERSON_A);
    await reviewer().decideTimecard(period.id, PERSON_A, "approved", "Approved once");
    await assert.rejects(
      () => reviewer().decideTimecard(period.id, PERSON_A, "changes_requested", "With a reason"),
      (err: Error) => err.message === TIMECARD_ALREADY_APPROVED,
    );
    await assert.rejects(
      () => reviewer().decideTimecard(period.id, PERSON_A, "approved", "Overwrite"),
      (err: Error) => err.message === TIMECARD_ALREADY_APPROVED,
    );
    const kept = await reviewer().getTimecardApproval(period.id, PERSON_A);
    assert.equal(kept?.note, "Approved once", "the original approval is untouched");
    assert.deepEqual((await reviewer().listTimecardEvents(period.id, PERSON_A)).map((e) => e.event), ["submitted", "approved"]);
  });

  test("hosted: the database guard refuses any change to an approved timecard", () => {
    assert.match(
      migration,
      /if tg_op = 'UPDATE' and old\.status = 'approved' then\s+raise exception 'This timecard is already approved/,
    );
    assert.ok(!migration.includes("Say why this approved timecard is being returned"), "the return path is gone");
  });
});
