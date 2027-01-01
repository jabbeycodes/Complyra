import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROLE_TEMPLATE_BY_KEY, PERMISSION_LABELS, hasPermission } from "./permissions";
import { PAYROLL_GRANT_KEYS, PIPELINE_GRANTABLE_KEYS, PIPELINE_GRANT_LABELS, grantOverlay } from "./ispConfiguration";

/**
 * D64 (founder ruling 2026-12-17; closes T428, folds in T443): supervisors
 * own time, HR / payroll admins own money and the payroll cycle. The Program
 * Manager keeps timecard approval; the five payroll powers are HR +
 * administrator by default and grantable per person. The database half is
 * pinned in supabase/tests/d64_payroll_powers.sql.
 */
const POWERS = [
  "payroll.create_period",
  "payroll.lock_period",
  "payroll.reopen_period",
  "payroll.export",
  "hub.manage_pay_settings",
] as const;

test("D64: the Program Manager default keeps timecard approval and loses the payroll powers", () => {
  const pm = ROLE_TEMPLATE_BY_KEY.program_manager.permissions;
  assert.equal(pm["hub.review_timecards"], true, "timecard approval stays");
  assert.equal(pm["hub.approve_payroll"], true, "the Payroll tab view stays");
  for (const key of POWERS) assert.equal(pm[key], false, `${key} is not a PM default`);
});

test("D64: HR and the administrator hold all five by default; no other role does", () => {
  for (const key of POWERS) {
    assert.equal(ROLE_TEMPLATE_BY_KEY.hr.permissions[key], true, `HR holds ${key}`);
    assert.equal(ROLE_TEMPLATE_BY_KEY.administrator.permissions[key], true, `administrator holds ${key}`);
    for (const role of ["house_manager", "program_manager", "dsp", "nurse", "auditor"] as const) {
      assert.equal(ROLE_TEMPLATE_BY_KEY[role].permissions[key], false, `${role} does not hold ${key}`);
    }
  }
});

test("D64: every power is grantable per person, labelled, and in the Manage access Payroll section", () => {
  assert.deepEqual([...PAYROLL_GRANT_KEYS], [...POWERS]);
  for (const key of POWERS) {
    assert.ok((PIPELINE_GRANTABLE_KEYS as readonly string[]).includes(key), `${key} is grantable`);
    assert.ok(PIPELINE_GRANT_LABELS[key].title, `${key} has a grant label`);
    assert.ok(PERMISSION_LABELS[key], `${key} has a permission label`);
  }
  assert.match(PERMISSION_LABELS["payroll.reopen_period"], /reason/i, "the reopen label says a reason is required");
});

test("D64: a per-person grant opens exactly the granted power for a PM", () => {
  const overlay = grantOverlay(
    [
      {
        id: "g1", agencyId: "agency-1", staffId: "pm-1", permissionKey: "payroll.lock_period",
        grantedBy: "admin-1", grantedAt: "2026-12-17T10:00:00Z", revokedAt: null, revokedBy: null,
      },
      {
        id: "g2", agencyId: "agency-1", staffId: "pm-1", permissionKey: "payroll.export",
        grantedBy: "admin-1", grantedAt: "2026-12-17T10:00:00Z",
        revokedAt: "2026-12-17T11:00:00Z", revokedBy: "admin-1",
      },
    ],
    "agency-1",
    "pm-1",
  );
  const session = {
    role: "manager",
    roleKey: "program_manager",
    permissions: { ...ROLE_TEMPLATE_BY_KEY.program_manager.permissions, ...overlay },
  };
  assert.equal(hasPermission(session, "payroll.lock_period"), true, "the granted power opens");
  assert.equal(hasPermission(session, "payroll.export"), false, "a revoked grant does not");
  assert.equal(hasPermission(session, "payroll.reopen_period"), false, "an ungranted power stays closed");
});

test("D64: the database grant list, has_permission union and the client list agree", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "20261217140000_d64_payroll_powers.sql"),
    "utf8",
  );
  for (const key of POWERS) {
    // has_permission's grant union + set_pipeline_permission_grant + list + the restrictive policies.
    assert.ok((sql.match(new RegExp(`'${key.replace(".", "\\.")}'`, "g")) ?? []).length >= 7, `${key} is wired through the migration`);
  }
  assert.match(sql, /drop policy if exists hr_pay_periods_write/, "the hub.approve_payroll write policy is dropped");
  assert.match(sql, /where template_key = 'program_manager'/, "existing agencies' PM copies are switched off");
});
