import { test } from "node:test";
import assert from "node:assert/strict";
import { pageVisible } from "./status";
import {
  canViewStaffAsProgramManager,
  defaultPermissions,
  type PermissionMap,
} from "./permissions";
import type { SessionUser } from "./types";

function sessionFor(
  roleKey: string,
  permissions: PermissionMap = defaultPermissions(roleKey),
): SessionUser {
  return {
    userId: `u-${roleKey}`,
    email: `${roleKey}@example.invalid`,
    username: roleKey,
    fullName: roleKey,
    jobTitle: roleKey,
    role: roleKey as SessionUser["role"],
    roleKey,
    agencyId: "agency-1",
    agencyName: "Evergreen Care",
    agencyCode: "EVERGREEN-MO",
    siteId: null,
    mustChangePassword: false,
    expiresOn: null,
    permissions,
    platformAdmin: false,
    agencyStatus: "active",
  };
}

const PM_PERMISSIONS: PermissionMap = {
  ...defaultPermissions("program_manager"),
  "hub.view_team": true,
  "members.reset_password": false,
  "hr.view_staff": false,
  "members.invite": false,
  "members.assign_roles": false,
};

test("Staff page: program manager now reaches it; every other seeded role is unchanged", () => {
  const expected: Record<string, boolean> = {
    administrator: true, // hr.view_staff + members.* (pre-existing)
    house_manager: true, // hr.view_staff (pre-existing)
    hr: true, // hr.view_staff + members.invite (pre-existing)
    program_manager: true, // NEW — the wave 7U-2 path
    dsp: false, // unchanged
    nurse: false, // unchanged
  };
  for (const [roleKey, want] of Object.entries(expected)) {
    assert.equal(
      pageVisible(sessionFor(roleKey), "Staff"),
      want,
      `${roleKey} Staff visibility should be ${want}`,
    );
  }
});

test("Staff page: program manager reaches it without member administration permissions", () => {
  const pm = sessionFor("program_manager", { ...PM_PERMISSIONS });
  assert.equal(pageVisible(pm, "Staff"), true);
});

test("the PM path requires team-view access", () => {
  const teamOnly: PermissionMap = {
    ...PM_PERMISSIONS,
    "members.reset_password": false,
  };
  assert.equal(pageVisible(sessionFor("program_manager", teamOnly), "Staff"), true);
  const resetOnly: PermissionMap = {
    ...PM_PERMISSIONS,
    "hub.view_team": false,
    "members.reset_password": true,
  };
  assert.equal(pageVisible(sessionFor("program_manager", resetOnly), "Staff"), false);
});

test("a program manager holding neither hub.view_team nor members.reset_password still cannot see Staff", () => {
  const stripped: PermissionMap = {
    ...PM_PERMISSIONS,
    "hub.view_team": false,
    "members.reset_password": false,
  };
  const pm = sessionFor("program_manager", stripped);
  assert.equal(canViewStaffAsProgramManager(pm), false);
  assert.equal(pageVisible(pm, "Staff"), false);
});

test("the PM path requires the program_manager role — the same keys never widen another role", () => {
  // A nurse hypothetically granted both keys still gets nothing from this
  // predicate, and her Staff outcome is unchanged.
  const nursePerms: PermissionMap = {
    ...defaultPermissions("nurse"),
    "hub.view_team": true,
    "members.reset_password": true,
  };
  const nurse = sessionFor("nurse", nursePerms);
  assert.equal(canViewStaffAsProgramManager(nurse), false);
  assert.equal(pageVisible(nurse, "Staff"), false);
  // Nor does the predicate fire for the roles that already reach Staff by
  // their own keys, or for the auditor (whose read path is PR #239's).
  for (const roleKey of ["administrator", "house_manager", "hr", "dsp", "auditor"]) {
    assert.equal(
      canViewStaffAsProgramManager(sessionFor(roleKey)),
      false,
      `predicate must not fire for ${roleKey}`,
    );
  }
});

test("the PM template has no member administration keys", () => {
  const pm = sessionFor("program_manager");
  assert.equal(pm.permissions["members.invite"], false);
  assert.equal(pm.permissions["members.assign_roles"], false);
  assert.equal(pm.permissions["members.reset_password"], false);
});

test("Activity log visibility (the condition App uses to render the Overview activity controls): DSP is excluded; HR reads it through activity.read", () => {
  const expected: Record<string, boolean> = {
    administrator: true,
    house_manager: true,
    program_manager: true,
    dsp: false, // DSP-ASSIGNED-SCOPE (founder ruling, 2026-10-31; PR #218)
    nurse: true,
    // PAYROLL-INTEGRITY (T110): the approving role reads the workforce slice
    // of the log through activity.read (no audit.read / individuals.view).
    hr: true,
    auditor: true,
  };
  for (const [roleKey, want] of Object.entries(expected)) {
    assert.equal(
      pageVisible(sessionFor(roleKey), "Activity log"),
      want,
      `${roleKey} Activity log visibility should be ${want}`,
    );
  }
  // The capability, not the role name, opens it: HR without activity.read
  // is back to no entry point.
  assert.equal(
    pageVisible(sessionFor("hr", { ...defaultPermissions("hr"), "activity.read": false }), "Activity log"),
    false,
  );
});
