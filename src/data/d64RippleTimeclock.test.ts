import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROLE_TEMPLATE_BY_KEY, PERMISSION_LABELS, hasPermission } from "./permissions";
import {
  PIPELINE_GRANTABLE_KEYS,
  PIPELINE_GRANT_LABELS,
  TIMECLOCK_GRANT_KEYS,
  grantOverlay,
} from "./ispConfiguration";
import { canChangeHousePhoneClock, seesHousePhoneClock } from "./housePhoneClock";
import { PERMISSION_GROUPS } from "../features/roles/permissionGroups";
import { settingsSections } from "../features/settings/settingsSections";
import type { SessionUser } from "./types";

/**
 * D64 ripple (2026-12-18): the kiosk pairing credentials and each home's
 * phone clock-in (remote punch) switch join D64's grantable family — HR +
 * administrator by default, grantable per person, enforced at the data layer
 * (supabase/tests/d64_ripple_timeclock.sql pins the database half).
 */
const KEYS = ["timeclock.manage_kiosk_credentials", "timeclock.manage_remote_punch"] as const;

test("D64 ripple: the Program Manager default holds neither; timecard approval stays", () => {
  const pm = ROLE_TEMPLATE_BY_KEY.program_manager.permissions;
  for (const key of KEYS) assert.equal(pm[key], false, `${key} is not a PM default`);
  assert.equal(pm["hub.review_timecards"], true, "timecard approval stays");
});

test("D64 ripple: HR and the administrator hold both by default; no other role does", () => {
  for (const key of KEYS) {
    assert.equal(ROLE_TEMPLATE_BY_KEY.hr.permissions[key], true, `HR holds ${key}`);
    assert.equal(ROLE_TEMPLATE_BY_KEY.administrator.permissions[key], true, `administrator holds ${key}`);
    for (const role of ["house_manager", "program_manager", "dsp", "nurse", "auditor"] as const) {
      assert.equal(ROLE_TEMPLATE_BY_KEY[role].permissions[key], false, `${role} does not hold ${key}`);
    }
  }
});

test("D64 ripple: both are grantable per person, labelled, in Manage access and in Roles & access", () => {
  assert.deepEqual([...TIMECLOCK_GRANT_KEYS], [...KEYS]);
  const timeGroup = PERMISSION_GROUPS.find((g) => g.title === "Schedule, time and pay")!;
  for (const key of KEYS) {
    assert.ok((PIPELINE_GRANTABLE_KEYS as readonly string[]).includes(key), `${key} is grantable`);
    assert.ok(PIPELINE_GRANT_LABELS[key].title, `${key} has a grant label`);
    assert.ok(PERMISSION_LABELS[key], `${key} has a permission label`);
    assert.ok(timeGroup.keys.includes(key), `${key} is in the Roles & access time group`);
  }
});

test("D64 ripple: a per-person grant opens exactly the granted control; a revoked one does not", () => {
  const overlay = grantOverlay(
    [
      {
        id: "g1", agencyId: "agency-1", staffId: "pm-1", permissionKey: "timeclock.manage_remote_punch",
        grantedBy: "admin-1", grantedAt: "2026-12-18T10:00:00Z", revokedAt: null, revokedBy: null,
      },
      {
        id: "g2", agencyId: "agency-1", staffId: "pm-1", permissionKey: "timeclock.manage_kiosk_credentials",
        grantedBy: "admin-1", grantedAt: "2026-12-18T10:00:00Z",
        revokedAt: "2026-12-18T11:00:00Z", revokedBy: "admin-1",
      },
    ],
    "agency-1",
    "pm-1",
  );
  const pm = {
    role: "manager",
    roleKey: "program_manager",
    permissions: { ...ROLE_TEMPLATE_BY_KEY.program_manager.permissions },
  };
  const granted = { ...pm, permissions: { ...pm.permissions, ...overlay } };
  assert.equal(canChangeHousePhoneClock(pm), false, "an ungranted PM cannot flip the switch");
  assert.equal(seesHousePhoneClock(pm), false, "and is not offered it");
  assert.equal(canChangeHousePhoneClock(granted), true, "the granted control opens");
  assert.equal(hasPermission(granted, "timeclock.manage_kiosk_credentials"), false, "a revoked grant does not");
});

test("D64 ripple: Settings → Homes reaches the switch holders, and only offers the switch to them", () => {
  const base = { userId: "u", agencyId: "a", fullName: "Test", siteId: null } as unknown as SessionUser;
  const hr = { ...base, role: "hr", roleKey: "hr", permissions: { ...ROLE_TEMPLATE_BY_KEY.hr.permissions } } as SessionUser;
  const pm = {
    ...base, role: "manager", roleKey: "program_manager",
    permissions: { ...ROLE_TEMPLATE_BY_KEY.program_manager.permissions },
  } as SessionUser;
  assert.ok(settingsSections(hr).some((s) => s.id === "homes"), "HR reaches Settings → Homes for the switch");
  assert.equal(seesHousePhoneClock(hr), true);
  assert.ok(settingsSections(pm).some((s) => s.id === "homes"), "the PM still reaches Homes (shift times)");
  assert.equal(seesHousePhoneClock(pm), false, "but is not offered the switch");
});

test("D64 ripple: the migration wires both keys through every database path", () => {
  const sql = readFileSync(
    join(process.cwd(), "supabase", "migrations", "20261218020000_d64_ripple_timeclock_permissions.sql"),
    "utf8",
  );
  for (const key of KEYS) {
    // has_permission's grant union, the label, set_pipeline_permission_grant,
    // list, and the three restrictive backstop policies.
    assert.ok((sql.match(new RegExp(`'${key.replace(".", "\\.")}'`, "g")) ?? []).length >= 7, `${key} is wired through the migration`);
  }
  assert.match(sql, /drop policy if exists hr_kiosk_tokens_write/, "the hub.manage_schedule kiosk write policy is dropped");
  assert.match(sql, /create trigger hr_kiosk_tokens_guard before insert or update on public\.hr_kiosk_tokens/);
  assert.match(sql, /create trigger hr_kiosk_tokens_audit after insert or update of revoked_at, active on public\.hr_kiosk_tokens/);
  assert.match(sql, /create or replace function public\.list_site_phone_clock/);
  assert.match(sql, /create trigger sites_guard_phone_clock before insert or update of phone_clock_enabled on public\.sites/);
  assert.doesNotMatch(
    sql.slice(sql.indexOf("create or replace function public.set_site_phone_clock")),
    /role_key_in/,
    "set_site_phone_clock is no longer role-locked",
  );
  const seed = readFileSync(
    join(process.cwd(), "supabase", "migrations", "20261218020100_d64_ripple_timeclock_permission_seed.sql"),
    "utf8",
  );
  for (const key of KEYS) assert.ok(seed.includes(`"${key}":`), `${key} is in the seed refresh`);
});
