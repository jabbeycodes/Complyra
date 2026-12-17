/**
 * T454 — staff assignment management (the additive "Extra houses and people"
 * list on the staff record).
 *
 * Pins:
 *   1. A newly ADDED assignment grants access through the EXISTING access
 *      functions (src/data/access.ts — the TS mirrors of private.can_read_site
 *      / private.dsp_works_at_site), with no access-rule change.
 *   2. An END-DATED assignment stops granting new-work eligibility under the
 *      existing rules (dspRecipientCoversIndividual, staffActiveAtSite,
 *      assignmentCoversSite, nurse / house-manager caseload) while the DSP
 *      read rule that deliberately ignores endsOn keeps working as before.
 *   3. Adding never touches the membership home or other rows; ending never
 *      deletes; every add / end is Activity-logged with identifiers and dates.
 *   4. The capability is a permission (members.manage_assignments): the
 *      administrator default, a per-person grant opens it, a revoke closes
 *      it — never a hard role check.
 *   5. The hosted half calls the RPCs (the data-layer enforcement in
 *      20261217100000_staff_assignment_management.sql), and the migration
 *      carries the checks, the log writes and the no-delete guards.
 *
 * Run: node --import tsx --test src/data/staffAssignments.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi, mapStaffAssignmentView } from "./hostedApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import type { SessionUser } from "./types";
import {
  assignmentCoversSite,
  canReadIndividual,
  dspRecipientCoversIndividual,
  staffActiveAtSite,
} from "./access";
import { centralTodayIso } from "./menuRecords";
import {
  PERMISSION_KEYS,
  ROLE_TEMPLATES,
  canManageStaffAssignments,
  defaultPermissions,
} from "./permissions";
import { PERMISSION_GROUPS } from "../features/roles/permissionGroups";
import {
  PCSP_PIPELINE_KEYS,
  PIPELINE_GRANTABLE_KEYS,
  STAFF_ASSIGNMENT_GRANT_KEYS,
  grantOverlay,
} from "./ispConfiguration";
import {
  STAFF_ASSIGNMENT_ACTIONS,
  checkAddStaffAssignment,
  checkEndStaffAssignment,
  shiftDate,
  staffAssignmentPlace,
  staffAssignmentStatus,
} from "./staffAssignments";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const KEY = "members.manage_assignments" as const;

const migration = readFileSync(
  new URL("../../supabase/migrations/20261217100000_staff_assignment_management.sql", import.meta.url), "utf8");
const seed = readFileSync(
  new URL("../../supabase/migrations/20261217100100_staff_assignment_permission_seed.sql", import.meta.url), "utf8");

/** A fresh demo store; returns helpers to sign in as a role or a person. */
function world() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const cedar = s.db.sites.find((x) => x.name === "Cedar House")!;
  const willow = s.db.sites.find((x) => x.name === "Willow House")!;
  const willowPerson = s.db.individuals.find((p) => p.siteId === willow.id)!;
  // A test DSP whose home is Cedar House and who has no Willow rows.
  const dsp = s.db.memberships.find(
    (m) => m.roleKey === "dsp" && m.siteId === cedar.id &&
      !s.db.assignments.some((a) => a.userId === m.userId && a.siteId === willow.id),
  )!;
  const nurse = s.db.memberships.find((m) => m.roleKey === "nurse" && m.siteId === cedar.id)!;
  async function as(userId: string) {
    const username = s.db.profiles.find((p) => p.id === userId)!.username;
    await api.signOut();
    await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
    return (await api.getSession())!;
  }
  async function asRole(roleKey: string) {
    const row = s.db.memberships.find((m) => m.agencyId === cedar.agencyId && m.roleKey === roleKey)!;
    return as(row.userId);
  }
  /** The staffer's session shape as the access functions read it. */
  function member(userId: string): SessionUser {
    const m = s.db.memberships.find((row) => row.userId === userId)!;
    return {
      userId, agencyId: m.agencyId, siteId: m.siteId, roleKey: m.roleKey, role: m.role,
      permissions: defaultPermissions(m.roleKey),
    } as unknown as SessionUser;
  }
  return { s, api, cedar, willow, willowPerson, dsp, nurse, as, asRole, member };
}

describe("T454: the capability is a grantable permission", () => {
  it("is a named permission in the People and access group, held by the administrator template only", () => {
    assert.ok(PERMISSION_KEYS.includes(KEY));
    assert.ok(PERMISSION_GROUPS.find((g) => g.title === "People and access")!.keys.includes(KEY));
    assert.deepEqual(ROLE_TEMPLATES.filter((t) => t.permissions[KEY]).map((t) => t.key), ["administrator"]);
  });

  it("is grantable to and revocable from any one person through the logged grant path", () => {
    assert.ok((PIPELINE_GRANTABLE_KEYS as readonly string[]).includes(KEY));
    assert.deepEqual([...STAFF_ASSIGNMENT_GRANT_KEYS], [KEY]);
    assert.ok(!(PCSP_PIPELINE_KEYS as readonly string[]).includes(KEY), "its own Manage access section");
    const grant = { id: "g", agencyId: "a", staffId: "hm", permissionKey: KEY, grantedBy: "admin", grantedAt: "2026-12-16T00:00:00Z", revokedAt: null, revokedBy: null };
    assert.deepEqual(grantOverlay([grant], "a", "hm"), { [KEY]: true });
    assert.deepEqual(grantOverlay([{ ...grant, revokedAt: "2026-12-16T01:00:00Z" }], "a", "hm"), {});
  });

  it("reads from the session permissions, never the role name", () => {
    assert.equal(canManageStaffAssignments({ role: "administrator", permissions: defaultPermissions("administrator") }), true);
    assert.equal(canManageStaffAssignments({ role: "administrator", permissions: { ...defaultPermissions("administrator"), [KEY]: false } }), false,
      "an agency that switched it off for administrators is obeyed");
    assert.equal(canManageStaffAssignments({ role: "house_manager", permissions: { ...defaultPermissions("house_manager"), [KEY]: true } }), true,
      "a granted house manager holds it");
  });

  it("seeds through the generated permission seed refresh (administrator true, everyone else false)", () => {
    assert.match(seed, new RegExp(`\\('administrator', [^\\n]*"${KEY.replace(".", "\\.")}":true`));
    for (const role of ["house_manager", "program_manager", "dsp", "nurse", "hr", "auditor"]) {
      assert.match(seed, new RegExp(`\\('${role}', [^\\n]*"${KEY.replace(".", "\\.")}":false`));
    }
  });
});

describe("T454: adding an assignment (local API, mirrors add_staff_assignment)", () => {
  it("a new house assignment grants access through the existing access functions", async () => {
    const w = world();
    await w.asRole("administrator");
    const who = w.member(w.dsp.userId);
    const today = centralTodayIso();
    // Before: the Cedar-home DSP does not reach the Willow person.
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), false);
    assert.equal(dspRecipientCoversIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), false);
    assert.equal(staffActiveAtSite(who, w.willow.id, w.s.db.assignments, w.s.db.individuals, today), false);

    const homeBefore = structuredClone(w.s.db.memberships.find((m) => m.userId === w.dsp.userId));
    const rowsBefore = structuredClone(w.s.db.assignments);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });

    assert.equal(row.kind, "house");
    assert.equal(row.siteId, w.willow.id);
    assert.equal(row.siteName, "Willow House");
    assert.equal(row.startsOn, today, "start date defaults to today");
    assert.equal(row.endsOn, null, "open-ended");
    // Additive: the membership home and every existing row are untouched.
    assert.deepEqual(w.s.db.memberships.find((m) => m.userId === w.dsp.userId), homeBefore);
    assert.deepEqual(w.s.db.assignments.slice(0, rowsBefore.length), rowsBefore);
    assert.equal(w.s.db.assignments.length, rowsBefore.length + 1);

    // After: the same existing functions now grant the union.
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), true);
    assert.equal(dspRecipientCoversIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), true);
    assert.equal(staffActiveAtSite(who, w.willow.id, w.s.db.assignments, w.s.db.individuals, today), true);
    // …and the home house still counts.
    assert.equal(staffActiveAtSite(who, w.cedar.id, w.s.db.assignments, w.s.db.individuals, today), true);

  });

  it("lists the staffer's assignments with house and person rows, start and end dates", async () => {
    const w = world();
    await w.asRole("administrator");
    await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    const list = await w.api.listStaffAssignments(w.dsp.userId);
    assert.ok(list.length >= 2, "existing person rows plus the new house row");
    assert.ok(list.some((r) => r.kind === "house" && r.siteId === w.willow.id && r.endsOn === null));
    assert.ok(list.some((r) => r.kind === "person" && r.individualId !== null && r.individualName),
      "person-level rows carry the person (the administrator may read them)");
    assert.ok(list.every((r) => r.userId === w.dsp.userId));
  });

  it("a person-level assignment names the person and their house, and grants that person", async () => {
    const w = world();
    await w.asRole("administrator");
    const row = await w.api.addStaffAssignment({ userId: w.nurse.userId, individualId: w.willowPerson.id });
    assert.equal(row.kind, "person");
    assert.equal(row.individualId, w.willowPerson.id);
    assert.equal(row.siteId, w.willow.id);
    assert.ok(row.individualName);
    assert.match(staffAssignmentPlace(row), /\(at Willow House\)$/);
    const who = w.member(w.nurse.userId);
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals), true,
      "the nurse caseload branch reads the new row");
  });

  it("refuses bad requests the way the RPC does", async () => {
    const w = world();
    await w.asRole("administrator");
    const today = centralTodayIso();
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId }), /one house or one person/);
    await assert.rejects(
      w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id, individualId: w.willowPerson.id }),
      /one house or one person/);
    await assert.rejects(
      w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id, startsOn: shiftDate(today, 1) }),
      /cannot be in the future/);
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.cedar.id }),
      /already their home house/, "the home house is set under Role and home");
    await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id, startsOn: shiftDate(today, -3) });
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id }),
      /already have a current assignment to this house/);
    await assert.rejects(w.api.addStaffAssignment({ userId: "not-a-member", siteId: w.willow.id }),
      /Staff member not found/);
  });

  it("writes an Activity log entry: actor, staffer, what changed, when — identifiers and dates only", async () => {
    const w = world();
    const admin = await w.asRole("administrator");
    const row = await w.api.addStaffAssignment({ userId: w.nurse.userId, individualId: w.willowPerson.id });
    const entry = w.s.db.audit.find((e) => e.action === "staff_assignment.added")!;
    assert.ok(entry);
    assert.equal(entry.actorId, admin.userId);
    assert.equal(entry.targetType, "profile");
    assert.equal(entry.targetId, w.nurse.userId);
    assert.ok(entry.createdAt);
    const personName = w.s.db.individuals.find((p) => p.id === w.willowPerson.id)!.fullName;
    assert.ok(!entry.detail.includes(personName), "the Individual's name is never logged");
    assert.deepEqual(entry.metadata, {
      assignment_id: row.id, user_id: w.nurse.userId, kind: "person", site_id: w.willow.id,
      individual_id: w.willowPerson.id, starts_on: row.startsOn, ends_on: null,
    });
  });
});

describe("T454: ending an assignment (local API, mirrors end_staff_assignment)", () => {
  it("end-dating stops new-work eligibility under the existing rules, keeps the row, and logs", async () => {
    const w = world();
    await w.asRole("administrator");
    const today = centralTodayIso();
    const yesterday = shiftDate(today, -1);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id, startsOn: shiftDate(today, -10) });
    const nurseRow = await w.api.addStaffAssignment({ userId: w.nurse.userId, siteId: w.willow.id, startsOn: shiftDate(today, -10) });
    const count = w.s.db.assignments.length;

    const ended = await w.api.endStaffAssignment(row.id, yesterday);
    await w.api.endStaffAssignment(nurseRow.id, yesterday);
    assert.equal(ended.endsOn, yesterday);
    assert.equal(staffAssignmentStatus(ended, today), "ended");
    assert.equal(w.s.db.assignments.length, count, "never deleted");
    assert.equal(w.s.db.assignments.find((a) => a.id === row.id)!.endsOn, yesterday);

    const dsp = w.member(w.dsp.userId);
    const nurse = w.member(w.nurse.userId);
    assert.equal(dspRecipientCoversIndividual(dsp, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), false,
      "no new delegation to the ended house");
    assert.equal(staffActiveAtSite(dsp, w.willow.id, w.s.db.assignments, w.s.db.individuals, today), false,
      "no new corrective-action work there");
    assert.equal(assignmentCoversSite(dsp, w.willow.id, w.s.db.assignments, w.s.db.individuals, today), false);
    assert.equal(canReadIndividual(nurse, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), false,
      "the nurse caseload ends with the assignment");
    // Existing rule, unchanged: DSP read access ignores endsOn so they can
    // still correct their own notes.
    assert.equal(canReadIndividual(dsp, w.willowPerson, w.s.db.assignments, w.s.db.individuals, today), true);

    const entry = w.s.db.audit.find((e) => e.action === "staff_assignment.ended" && e.targetId === w.dsp.userId)!;
    assert.ok(entry);
    assert.match(entry.detail, new RegExp(`last day ${yesterday}`));
    assert.equal((entry.metadata as Record<string, unknown>).ends_on, yesterday);
  });

  it("the last day defaults to today (still current through today) and can be pushed out", async () => {
    const w = world();
    await w.asRole("administrator");
    const today = centralTodayIso();
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    const ended = await w.api.endStaffAssignment(row.id);
    assert.equal(ended.endsOn, today);
    assert.equal(staffAssignmentStatus(ended, today), "current", "kept through the end of today");
    const later = await w.api.endStaffAssignment(row.id, shiftDate(today, 14));
    assert.equal(later.endsOn, shiftDate(today, 14));
  });

  it("refuses an end before yesterday, before the start, or on an already-ended row", async () => {
    const w = world();
    await w.asRole("administrator");
    const today = centralTodayIso();
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id, startsOn: shiftDate(today, -30) });
    await assert.rejects(w.api.endStaffAssignment(row.id, shiftDate(today, -2)), /earlier than yesterday/);
    await w.api.endStaffAssignment(row.id, shiftDate(today, -1));
    await assert.rejects(w.api.endStaffAssignment(row.id, today), /already ended/);
    await assert.rejects(w.api.endStaffAssignment("missing"), /Assignment not found/);
    assert.equal(checkEndStaffAssignment({ startsOn: today, endsOn: null }, shiftDate(today, -1), today), shiftDate(today, -1),
      "started today, stopped right away: never active");
    assert.throws(() => checkEndStaffAssignment({ startsOn: shiftDate(today, 5), endsOn: null }, today, today), /before the start date/);
  });
});

describe("T454: who may manage — a permission, not a role", () => {
  it("staff without the permission are refused (DSP, house manager, program manager, HR)", async () => {
    const w = world();
    for (const role of ["dsp", "house_manager", "program_manager", "hr"]) {
      await w.asRole(role);
      await assert.rejects(w.api.listStaffAssignments(w.dsp.userId), /permission to manage assignments/, role);
      await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id }), /permission to manage assignments/, role);
    }
  });

  it("a per-person grant opens it for a house manager; a revoke closes it again", async () => {
    const w = world();
    const hm = w.s.db.memberships.find((m) => m.roleKey === "house_manager")!;
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(hm.userId, KEY, true);
    assert.ok(w.s.db.audit.some((e) => e.action === "access.permission_granted" && e.targetId === hm.userId));

    await w.as(hm.userId);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    assert.equal(row.siteId, w.willow.id);

    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(hm.userId, KEY, false);
    await w.as(hm.userId);
    await assert.rejects(w.api.endStaffAssignment(row.id), /permission to manage assignments/);
  });
});

describe("T454: shared rules", () => {
  it("status, start-date and place helpers", () => {
    const today = "2026-12-16";
    assert.equal(staffAssignmentStatus({ startsOn: "2026-12-01", endsOn: null }, today), "current");
    assert.equal(staffAssignmentStatus({ startsOn: "2026-12-01", endsOn: today }, today), "current");
    assert.equal(staffAssignmentStatus({ startsOn: "2026-12-01", endsOn: "2026-12-15" }, today), "ended");
    assert.equal(staffAssignmentStatus({ startsOn: "2026-12-20", endsOn: null }, today), "upcoming");
    assert.equal(staffAssignmentStatus({ startsOn: today, endsOn: "2026-12-15" }, today), "ended");
    assert.equal(checkAddStaffAssignment({ userId: "u", siteId: "s" }, today), today);
    assert.equal(checkAddStaffAssignment({ userId: "u", siteId: "s", startsOn: "2026-11-02" }, today), "2026-11-02");
    assert.throws(() => checkAddStaffAssignment({ userId: "u", siteId: "s", startsOn: "2026-02-30" }, today), /valid start date/);
    assert.equal(shiftDate("2026-03-01", -1), "2026-02-28");
    assert.equal(staffAssignmentPlace({ kind: "house", siteName: "Willow House", individualName: null }), "Willow House");
    assert.equal(staffAssignmentPlace({ kind: "person", siteName: "Willow House", individualName: null }), "One person at Willow House");
    assert.deepEqual([...STAFF_ASSIGNMENT_ACTIONS], ["staff_assignment.added", "staff_assignment.ended"]);
  });
});

describe("T454: hosted half — the RPCs are the write path", () => {
  const SESSION = {
    userId: "admin-1", agencyId: "agency-1", roleKey: "administrator", role: "administrator",
    siteId: null, permissions: { [KEY]: true },
  } as unknown as SessionUser;

  function hosted(session: SessionUser, reply: Record<string, unknown> | Record<string, unknown>[]) {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const client = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        return { data: reply, error: null };
      },
      from: () => {
        throw new Error("no direct table access expected");
      },
    } as unknown as SupabaseClient;
    const api = new HostedApi(client);
    (api as unknown as { getSession: () => Promise<SessionUser> }).getSession = async () => session;
    return { api, calls };
  }

  const ROW = {
    id: "asg-1", agency_id: "agency-1", user_id: "dsp-1", kind: "house", site_id: "site-2",
    site_name: "Willow House", individual_id: null, individual_name: null,
    starts_on: "2026-12-16", ends_on: null, created_at: "2026-12-16T15:00:00Z",
  };

  it("add / end / list call their RPCs with the documented parameters", async () => {
    const add = hosted(SESSION, ROW);
    const row = await add.api.addStaffAssignment({ userId: "dsp-1", siteId: "site-2" });
    assert.deepEqual(add.calls, [{ fn: "add_staff_assignment",
      args: { p_user_id: "dsp-1", p_site_id: "site-2", p_individual_id: null, p_starts_on: null } }]);
    assert.equal(row.siteName, "Willow House");

    const end = hosted(SESSION, { ...ROW, ends_on: "2026-12-16" });
    const ended = await end.api.endStaffAssignment("asg-1");
    assert.deepEqual(end.calls, [{ fn: "end_staff_assignment", args: { p_assignment_id: "asg-1", p_ends_on: null } }]);
    assert.equal(ended.endsOn, "2026-12-16");

    const list = hosted(SESSION, [ROW]);
    assert.equal((await list.api.listStaffAssignments("dsp-1")).length, 1);
    assert.deepEqual(list.calls, [{ fn: "list_staff_assignments", args: { p_user_id: "dsp-1" } }]);
  });

  it("without the permission nothing is sent", async () => {
    const { api, calls } = hosted({ ...SESSION, roleKey: "dsp", role: "dsp", permissions: defaultPermissions("dsp") } as unknown as SessionUser, ROW);
    await assert.rejects(api.addStaffAssignment({ userId: "dsp-1", siteId: "site-2" }), /permission/);
    await assert.rejects(api.endStaffAssignment("asg-1"), /permission/);
    assert.equal(calls.length, 0);
  });

  it("maps person rows (a hidden name stays hidden)", () => {
    const view = mapStaffAssignmentView({ ...ROW, kind: "person", individual_id: "ind-1", individual_name: null });
    assert.equal(view.kind, "person");
    assert.equal(view.individualName, null);
    assert.equal(staffAssignmentPlace(view), "One person at Willow House");
  });
});

describe("T454: the migration is the enforcement of record", () => {
  const body = (fn: string) => {
    const start = migration.indexOf(`create or replace function public.${fn}(`);
    assert.ok(start >= 0, `${fn} defined`);
    return migration.slice(start, migration.indexOf("$$;", migration.indexOf("as $$", start)));
  };

  it("every RPC checks the capability before it reads or writes", () => {
    for (const fn of ["list_staff_assignments", "add_staff_assignment", "end_staff_assignment"]) {
      assert.match(body(fn), /private\.can_manage_staff_assignments\(/, fn);
      assert.match(migration, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated`));
      assert.match(migration, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`));
    }
    assert.match(migration, /has_permission\(p_agency_id, 'members\.manage_assignments'\)/);
    assert.match(migration, /g\.permission_key = 'members\.manage_assignments'/, "per-person grants count");
  });

  it("add and end write the Activity log; nothing deletes; adding never touches memberships", () => {
    assert.match(body("add_staff_assignment"), /insert into public\.audit_events[\s\S]*'staff_assignment\.added'/);
    assert.match(body("end_staff_assignment"), /insert into public\.audit_events[\s\S]*'staff_assignment\.ended'/);
    assert.doesNotMatch(migration, /delete from public\.staff_assignments/i);
    assert.doesNotMatch(body("add_staff_assignment"), /update public\.memberships|update public\.staff_assignments/i);
    assert.doesNotMatch(body("add_staff_assignment") + body("end_staff_assignment"), /v_individual\.full_name|i\.full_name/,
      "an Individual's name never reaches the log");
  });

  it("clients cannot update or delete assignment rows directly", () => {
    assert.match(migration, /create policy staff_assignments_no_client_update on public\.staff_assignments\s+as restrictive for update to authenticated\s+using \(false\)/);
    assert.match(migration, /create policy staff_assignments_no_client_delete on public\.staff_assignments\s+as restrictive for delete to authenticated\s+using \(false\)/);
  });

  it("the per-person grant path carries the key, and private.has_permission is untouched", () => {
    assert.match(body("set_pipeline_permission_grant"), /'members\.manage_assignments'\]\)/);
    assert.match(body("list_pipeline_permission_grants"), /'members\.manage_assignments'\]\)/);
    assert.doesNotMatch(migration, /create or replace function private\.has_permission/);
    assert.doesNotMatch(migration, /create or replace function private\.(can_read_site|dsp_works_at_site|can_read_individual)\b/,
      "no access rule changes");
  });
});
