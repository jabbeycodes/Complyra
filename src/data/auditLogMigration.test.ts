import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// AUDIT-1: the completeness fixes live in one migration. These checks pin
// the write-layer contract — every event family writes an entry carrying a
// detail line — plus the Activity page no longer calling the log a local
// demonstration.
const migration = readFileSync(
  new URL(
    "../../supabase/migrations/20261206180000_audit_log_completeness.sql",
    import.meta.url,
  ),
  "utf8",
);
const app = readFileSync(new URL("../App.tsx", import.meta.url), "utf8");

test("self-recorded punches write clock events from a trigger", () => {
  assert.match(migration, /create or replace function private\.audit_hr_punch_clock\(\)/);
  assert.match(migration, /when \(new\.source in \('hub', 'kiosk'\)\)/);
  for (const action of [
    "timeclock.clock_in",
    "timeclock.clock_out",
    "timeclock.break_in",
    "timeclock.break_out",
  ]) {
    assert.ok(migration.includes(`'${action}'`), `missing ${action}`);
  }
});

test("the missed-punch lifecycle is audited", () => {
  assert.match(migration, /create or replace function private\.audit_missed_punch_reported\(\)/);
  assert.match(migration, /create or replace function private\.audit_missed_punch_decided\(\)/);
  assert.ok(migration.includes("'timeclock.missed_punch_reported'"));
  assert.ok(migration.includes("'timeclock.missed_punch_approved'"));
  assert.ok(migration.includes("'timeclock.missed_punch_denied'"));
});

test("password resets name the recipient", () => {
  assert.match(migration, /create or replace function private\.write_password_reset/);
  assert.match(migration, /requested a password reset for '/);
  assert.ok(migration.includes("'target_name', target_name"));
});

test("the previously detail-less writers now write a detail", () => {
  for (const fn of [
    "candidate_intake_manage",
    "candidate_intake_public",
    "sweep_candidate_intake",
    "employee_provision",
    "employee_activation_finish",
    "employee_activation_manage",
    "employee_onboarding",
    "employee_onboarding_assign",
    "sweep_employee_onboarding",
  ]) {
    assert.match(
      migration,
      new RegExp(`create or replace function (public|private)\\.${fn}\\(`),
      `missing replacement for ${fn}`,
    );
  }
  assert.ok(migration.includes("Application submitted by %s."));
  assert.ok(migration.includes("Onboarding status changed to %s for %s"));
  assert.ok(migration.includes("Unused intake link purged by the retention sweep."));
});

test("the Activity page no longer calls the log a local demonstration", () => {
  assert.ok(!app.includes("local demonstration timeline"));
  assert.ok(!app.includes("editable browser data"));
  assert.ok(app.includes("server"));
  assert.ok(app.includes("audit trail"));
});
