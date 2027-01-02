/**
 * PAYROLL-INTEGRITY (T110): the approving role can read the Activity log —
 * the workforce slice — through a capability (activity.read) that the data
 * layer enforces and an administrator can grant to one person.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  WORKFORCE_AUDIT_PREFIXES,
  activityLogScope,
  filterActivityRows,
  isPersonGrantableKey,
  isWorkforceAuditAction,
} from "./activityAccess";
import { ROLE_TEMPLATE_BY_KEY, defaultPermissions } from "./permissions";
import { pageVisible } from "./status";
import type { SessionUser } from "./types";

const migration = readFileSync(
  new URL("../../supabase/migrations/20261208190000_payroll_approval_integrity.sql", import.meta.url),
  "utf8",
);
const seed = readFileSync(
  new URL("../../supabase/migrations/20261208190100_activity_read_permission_seed.sql", import.meta.url),
  "utf8",
);

function session(roleKey: string, overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    userId: `user-${roleKey}`,
    email: `${roleKey}@example.invalid`,
    username: roleKey,
    fullName: "Test person",
    jobTitle: "",
    role: roleKey,
    roleKey,
    agencyId: "agency-1",
    agencyName: "Test Agency",
    agencyCode: "TEST01",
    siteId: null,
    mustChangePassword: false,
    expiresOn: null,
    permissions: defaultPermissions(roleKey),
    platformAdmin: false,
    agencyStatus: "active",
    ...overrides,
  } as SessionUser;
}

const ROWS = [
  { id: "1", action: "timecard.approved", actorId: "someone" },
  { id: "2", action: "timeclock.clock_in", actorId: "someone" },
  { id: "3", action: "payroll.period_status", actorId: "someone" },
  { id: "4", action: "individual.photo_added", actorId: "someone" },
  { id: "5", action: "documents.review", actorId: "user-hr" },
  { id: "6", action: "member.password_reset", actorId: "someone" },
];

test("HR holds activity.read by default and gets the Activity log entry point", () => {
  assert.equal(ROLE_TEMPLATE_BY_KEY.hr.permissions["activity.read"], true);
  assert.equal(ROLE_TEMPLATE_BY_KEY.hr.permissions["audit.read"], false, "no care-record audit access");
  assert.equal(pageVisible(session("hr"), "Activity log"), true);
});

test("without the capability, HR gets no Activity log", () => {
  const withoutGrant = session("hr", {
    permissions: { ...defaultPermissions("hr"), "activity.read": false },
  });
  assert.equal(pageVisible(withoutGrant, "Activity log"), false);
  assert.equal(activityLogScope(withoutGrant, false), "own");
});

test("a DSP never gets the Activity log, even holding the capability", () => {
  const dsp = session("dsp", { permissions: { ...defaultPermissions("dsp"), "activity.read": true } });
  assert.equal(pageVisible(dsp, "Activity log"), false);
});

test("D50: the HR role reads the full feed — the same rows an administrator reads", () => {
  const scope = activityLogScope(session("hr"), false);
  assert.equal(scope, "full");
  assert.deepEqual(
    filterActivityRows(ROWS, scope, "user-hr").map((r) => r.id),
    filterActivityRows(ROWS, activityLogScope(session("administrator"), true), "user-administrator").map((r) => r.id),
  );
});

test("D50 is HR-only: a non-HR person granted activity.read still receives only workforce events", () => {
  const grantee = session("house_manager", {
    permissions: { ...defaultPermissions("house_manager"), "activity.read": true },
  });
  const scope = activityLogScope(grantee, false);
  assert.equal(scope, "workforce");
  assert.deepEqual(filterActivityRows(ROWS, scope, grantee.userId).map((r) => r.id), ["1", "2", "3"]);
});

test("full readers keep the whole log; everyone else keeps only their own entries", () => {
  assert.equal(activityLogScope(session("administrator"), true), "full");
  assert.equal(filterActivityRows(ROWS, "full", "x").length, ROWS.length);
  assert.deepEqual(filterActivityRows(ROWS, "own", "user-hr").map((r) => r.id), ["5"]);
});

test("activity.read is grantable per person; the session carries only grant-backed keys", () => {
  assert.equal(isPersonGrantableKey("activity.read"), true);
  assert.equal(isPersonGrantableKey("audit.read"), false);
  assert.equal(isPersonGrantableKey("hub.remote_punch"), false);
});

test("the client's workforce prefixes match the database function exactly", () => {
  const fn = migration.match(
    /create or replace function private\.is_workforce_audit_action[\s\S]*?array\[([^\]]+)\]/,
  );
  assert.ok(fn, "is_workforce_audit_action present");
  const sqlPrefixes = fn[1].split(",").map((s) => s.trim().replace(/'/g, ""));
  assert.deepEqual(sqlPrefixes, [...WORKFORCE_AUDIT_PREFIXES]);
  assert.equal(isWorkforceAuditAction("timecard.changes_requested"), true);
  assert.equal(isWorkforceAuditAction("timecards.something"), false, "whole-segment match only");
});

test("data layer: the read policy, the per-person grant and the admin-only grant writes", () => {
  assert.match(migration, /create policy audit_select_workforce on public\.audit_events\s+for select to authenticated/);
  assert.match(migration, /private\.has_permission\(p_agency_id, 'activity\.read'\)/);
  assert.match(migration, /private\.has_staff_permission\(p_agency_id, auth\.uid\(\), 'activity\.read'\)/);
  for (const op of ["insert", "update", "delete"]) {
    assert.match(
      migration,
      new RegExp(`create policy activity_read_grants_admin_${op} on public\\.hr_staff_permission_grants as restrictive`),
      `restrictive ${op} guard`,
    );
  }
  // HR's stored role copies inherit the new key from the seed refresh.
  assert.match(seed, /\('hr', '\{[^']*"activity\.read":true/);
  assert.match(seed, /\('dsp', '\{[^']*"activity\.read":false/);
});
