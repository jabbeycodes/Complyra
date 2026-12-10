/**
 * PAYROLL-INTEGRITY (partner findings T108 / T109 / T111): timecard
 * decisions are per-timecard, attributed records; an approval leaves a trace
 * on the record, in the timecard's history and (hosted) in the Activity log;
 * an approved timecard is settled.
 *
 * Store tests run the real local store (no Supabase env in unit tests). The
 * hosted half is pinned against the migration text here and exercised for
 * real by supabase/tests/payroll_approval_integrity.sql.
 */
import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHrStore, type HrStore } from "./hrStore";
import { TIMECARD_ALREADY_APPROVED, timecardDecisionActions } from "./hr";

const AGENCY = "agency-t108";
const REVIEWER = "user-reviewer";
const PERSON_A = "user-person-a";
const PERSON_B = "user-person-b";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261208190000_payroll_approval_integrity.sql", import.meta.url),
  "utf8",
);

describe("T108 — a decision note belongs to one timecard", () => {
  let store: HrStore;
  beforeEach(() => {
    store = createHrStore({ agencyId: AGENCY, userId: REVIEWER });
  });

  test("two people's timecards in the same period hold independent notes", async () => {
    const period = await store.createPayPeriod("2026-12-04", "2026-12-17");
    await store.decideTimecard(period.id, PERSON_A, "approved", "Hours match the schedule");
    await store.decideTimecard(period.id, PERSON_B, "changes_requested", "Missing Tuesday clock-out");

    const a = await store.getTimecardApproval(period.id, PERSON_A);
    const b = await store.getTimecardApproval(period.id, PERSON_B);
    assert.equal(a?.note, "Hours match the schedule");
    assert.equal(b?.note, "Missing Tuesday clock-out");

    // Each card's history carries only its own decision.
    const aEvents = await store.listTimecardEvents(period.id, PERSON_A);
    const bEvents = await store.listTimecardEvents(period.id, PERSON_B);
    assert.deepEqual(aEvents.map((e) => [e.event, e.note]), [["approved", "Hours match the schedule"]]);
    assert.deepEqual(bEvents.map((e) => [e.event, e.note]), [["changes_requested", "Missing Tuesday clock-out"]]);
  });

  test("a timecard nobody decided carries no note at all — nothing is pre-filled", async () => {
    const period = await store.createPayPeriod("2026-12-04", "2026-12-17");
    await store.decideTimecard(period.id, PERSON_A, "approved", "Thanks — approved");
    assert.equal(await store.getTimecardApproval(period.id, PERSON_B), null);
    assert.deepEqual(await store.listTimecardEvents(period.id, PERSON_B), []);
  });

  test("the same person's timecards in different periods do not share a note", async () => {
    const first = await store.createPayPeriod("2026-11-20", "2026-12-03");
    const second = await store.createPayPeriod("2026-12-04", "2026-12-17");
    await store.decideTimecard(first.id, PERSON_A, "approved", "First period note");
    await store.decideTimecard(second.id, PERSON_A, "approved");
    assert.equal((await store.getTimecardApproval(first.id, PERSON_A))?.note, "First period note");
    assert.equal((await store.getTimecardApproval(second.id, PERSON_A))?.note, null);
    assert.equal((await store.listTimecardEvents(second.id, PERSON_A))[0].note, null);
  });

  test("a returned row is a copy: a later decision never rewrites what a caller holds", async () => {
    const period = await store.createPayPeriod("2026-12-04", "2026-12-17");
    const first = await store.decideTimecard(period.id, PERSON_A, "changes_requested", "Fix Monday");
    await store.decideTimecard(period.id, PERSON_A, "approved", "Fixed, approved");
    assert.equal(first.status, "changes_requested");
    assert.equal(first.note, "Fix Monday");
  });
});

describe("T109 — approving a timecard leaves a trace", () => {
  test("the record carries approver, time and note, and the history records the decision", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: REVIEWER });
    const period = await store.createPayPeriod("2026-12-04", "2026-12-17");
    const before = Date.now();
    const approved = await store.decideTimecard(period.id, PERSON_A, "approved", "  Looks right  ");
    assert.equal(approved.status, "approved");
    assert.equal(approved.decidedBy, REVIEWER);
    assert.ok(approved.decidedAt && Date.parse(approved.decidedAt) >= before - 1000, "decision time stamped");
    assert.equal(approved.note, "Looks right", "the note is stored trimmed, on this timecard");

    const events = await store.listTimecardEvents(period.id, PERSON_A);
    assert.equal(events.length, 1);
    assert.equal(events[0].event, "approved");
    assert.equal(events[0].actorId, REVIEWER);
    assert.equal(events[0].note, "Looks right");
    assert.equal(events[0].approvalId, approved.id);
    assert.equal(events[0].createdAt, approved.decidedAt);
  });

  test("the Payroll list returns each timecard's own approver and time", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: REVIEWER });
    const period = await store.createPayPeriod("2026-12-04", "2026-12-17");
    await store.decideTimecard(period.id, PERSON_A, "approved", "A ok");
    await store.decideTimecard(period.id, PERSON_B, "changes_requested", "B fix");
    const rows = await store.listTimecardApprovals(period.id);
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
  test("the decision helper offers nothing once approved", () => {
    assert.deepEqual(timecardDecisionActions({ status: "approved" }), {
      canApprove: false,
      canRequestChanges: false,
    });
    for (const status of ["pending", "submitted", "changes_requested"] as const) {
      assert.deepEqual(timecardDecisionActions({ status }), { canApprove: true, canRequestChanges: true }, status);
    }
    assert.deepEqual(timecardDecisionActions(null), { canApprove: true, canRequestChanges: true });
  });

  test("the store refuses Request changes and a second approval on an approved timecard", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: REVIEWER });
    const period = await store.createPayPeriod("2026-12-04", "2026-12-17");
    await store.decideTimecard(period.id, PERSON_A, "approved", "Approved once");
    await assert.rejects(
      () => store.decideTimecard(period.id, PERSON_A, "changes_requested", "With a reason"),
      (err: Error) => err.message === TIMECARD_ALREADY_APPROVED,
    );
    await assert.rejects(
      () => store.decideTimecard(period.id, PERSON_A, "approved", "Overwrite"),
      (err: Error) => err.message === TIMECARD_ALREADY_APPROVED,
    );
    const kept = await store.getTimecardApproval(period.id, PERSON_A);
    assert.equal(kept?.note, "Approved once", "the original approval is untouched");
    assert.equal((await store.listTimecardEvents(period.id, PERSON_A)).length, 1);
  });

  test("hosted: the database guard refuses any change to an approved timecard", () => {
    assert.match(
      migration,
      /if tg_op = 'UPDATE' and old\.status = 'approved' then\s+raise exception 'This timecard is already approved/,
    );
    assert.ok(!migration.includes("Say why this approved timecard is being returned"), "the return path is gone");
  });
});
