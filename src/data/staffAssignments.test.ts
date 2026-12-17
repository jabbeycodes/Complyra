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
import { HostedApi, mapStaffAssignmentOptions, mapStaffAssignmentView } from "./hostedApi";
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
const t478 = readFileSync(
  new URL("../../supabase/migrations/20261217130000_staff_assignment_options_and_actor.sql", import.meta.url), "utf8");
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

describe("T478: a GRANTED house manager can assign beyond their own house", () => {
  /** The seed's one house manager (home: Willow) and a Willow-home DSP. */
  function granted() {
    const w = world();
    const hm = w.s.db.memberships.find((m) => m.roleKey === "house_manager")!;
    assert.equal(hm.siteId, w.willow.id, "fixture: the house manager's own house is Willow");
    const willowDsp = w.s.db.memberships.find((m) => m.roleKey === "dsp" && m.siteId === w.willow.id)!;
    const cedarPerson = w.s.db.individuals.find((p) => p.siteId === w.cedar.id)!;
    return { ...w, hm, willowDsp, cedarPerson };
  }

  it("the picker options are the agency's houses and people, not the holder's own scope", async () => {
    const w = granted();
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(w.hm.userId, KEY, true);
    await w.as(w.hm.userId);
    const options = await w.api.listStaffAssignmentOptions(w.willowDsp.userId);
    // The live failure: home house dropped from the viewer's single house left
    // nothing. The options now come from the agency.
    assert.deepEqual(options.houses.map((h) => h.name), ["Cedar House"],
      "Cedar (outside the house manager's scope) is offered; the staffer's home (Willow) is not");
    assert.ok(options.people.some((p) => p.id === w.cedarPerson.id && p.siteName === "Cedar House"),
      "people at other houses are offered, with their house");
    // Exactly the agency's people minus those with a current person assignment.
    const today = centralTodayIso();
    const held = new Set(w.s.db.assignments
      .filter((a) => a.userId === w.willowDsp.userId && a.individualId && (!a.endsOn || a.endsOn >= today))
      .map((a) => a.individualId));
    assert.deepEqual(
      options.people.map((p) => p.id).sort(),
      w.s.db.individuals.filter((p) => p.agencyId === w.cedar.agencyId && !held.has(p.id)).map((p) => p.id).sort(),
    );
    assert.ok(options.people.every((p) => w.s.db.individuals.find((i) => i.id === p.id)!.agencyId === w.cedar.agencyId),
      "never another agency's people");
  });

  it("a granted house manager adds a house outside their own scope, and it persists", async () => {
    const w = granted();
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(w.hm.userId, KEY, true);
    await w.as(w.hm.userId);
    const row = await w.api.addStaffAssignment({ userId: w.willowDsp.userId, siteId: w.cedar.id });
    assert.equal(row.siteName, "Cedar House");
    // Persists: the list (a fresh read) carries it, and the picker no longer offers it.
    await w.as(w.hm.userId);
    const list = await w.api.listStaffAssignments(w.willowDsp.userId);
    assert.ok(list.some((r) => r.id === row.id && r.siteId === w.cedar.id && r.endsOn === null));
    const after = await w.api.listStaffAssignmentOptions(w.willowDsp.userId);
    assert.deepEqual(after.houses, [], "a house with a current assignment is not offered again");
    // …and a person at a house outside their scope.
    const person = await w.api.addStaffAssignment({ userId: w.willowDsp.userId, individualId: w.cedarPerson.id });
    assert.equal(person.siteId, w.cedar.id);
    assert.ok(!(await w.api.listStaffAssignmentOptions(w.willowDsp.userId)).people.some((p) => p.id === w.cedarPerson.id));
  });

  it("an ungranted seat still cannot open the options or write", async () => {
    const w = granted();
    for (const role of ["house_manager", "dsp", "program_manager", "hr"]) {
      await w.asRole(role);
      await assert.rejects(w.api.listStaffAssignmentOptions(w.willowDsp.userId), /permission to manage assignments/, role);
      await assert.rejects(w.api.addStaffAssignment({ userId: w.willowDsp.userId, siteId: w.cedar.id }),
        /permission to manage assignments/, role);
    }
    // A revoke closes the options again.
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(w.hm.userId, KEY, true);
    await w.api.setPipelinePermissionGrant(w.hm.userId, KEY, false);
    await w.as(w.hm.userId);
    await assert.rejects(w.api.listStaffAssignmentOptions(w.willowDsp.userId), /permission to manage assignments/);
  });

  it("cross-agency assignment is refused: another agency's house, person or staffer", async () => {
    const w = granted();
    const other = w.s.db.memberships.find((m) => m.agencyId !== w.cedar.agencyId)!;
    w.s.db.sites.push({ ...structuredClone(w.cedar), id: "other-agency-site", agencyId: other.agencyId, name: "Other agency house" });
    w.s.db.individuals.push({ ...structuredClone(w.cedarPerson), id: "other-agency-person", agencyId: other.agencyId, siteId: "other-agency-site" });
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(w.hm.userId, KEY, true);
    await w.as(w.hm.userId);
    const options = await w.api.listStaffAssignmentOptions(w.willowDsp.userId);
    assert.ok(!options.houses.some((h) => h.id === "other-agency-site"), "not offered");
    assert.ok(!options.people.some((p) => p.id === "other-agency-person"), "not offered");
    await assert.rejects(w.api.addStaffAssignment({ userId: w.willowDsp.userId, siteId: "other-agency-site" }), /House not found/);
    await assert.rejects(w.api.addStaffAssignment({ userId: w.willowDsp.userId, individualId: "other-agency-person" }), /Person not found/);
    await assert.rejects(w.api.listStaffAssignmentOptions(other.userId), /Staff member not found/);
    await assert.rejects(w.api.addStaffAssignment({ userId: other.userId, siteId: w.cedar.id }), /Staff member not found/);
  });
});

describe("T477: the add / end Activity entries name the actor", () => {
  it("the detail names who added and who ended, like the permission-change entries", async () => {
    const w = world();
    const hm = w.s.db.memberships.find((m) => m.roleKey === "house_manager")!;
    const admin = await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(hm.userId, KEY, true);
    const grant = w.s.db.audit.find((e) => e.action === "access.permission_granted")!;
    assert.ok(grant.detail.startsWith(`${admin.fullName} granted`), "the reference: permission entries lead with the actor");

    const hmSession = await w.as(hm.userId);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    const added = w.s.db.audit.find((e) => e.action === "staff_assignment.added")!;
    assert.equal(added.actorId, hmSession.userId);
    assert.ok(added.detail.startsWith(`${hmSession.fullName} added an assignment for `), added.detail);

    await w.asRole("administrator");
    await w.api.endStaffAssignment(row.id);
    const ended = w.s.db.audit.find((e) => e.action === "staff_assignment.ended")!;
    assert.ok(ended.detail.startsWith(`${admin.fullName} ended an assignment for `), ended.detail);
  });
});

describe("T478: hosted half — the options RPC", () => {
  const SESSION = {
    userId: "hm-1", agencyId: "agency-1", roleKey: "house_manager", role: "house_manager",
    siteId: "site-1", permissions: { ...defaultPermissions("house_manager"), [KEY]: true },
  } as unknown as SessionUser;

  function hosted(session: SessionUser, reply: unknown) {
    const calls: { fn: string; args: Record<string, unknown> }[] = [];
    const client = {
      rpc: async (fn: string, args: Record<string, unknown>) => {
        calls.push({ fn, args });
        return { data: reply, error: null };
      },
      from: () => {
        throw new Error("no direct table access expected — the options come from the RPC, not scoped tables");
      },
    } as unknown as SupabaseClient;
    const api = new HostedApi(client);
    (api as unknown as { getSession: () => Promise<SessionUser> }).getSession = async () => session;
    return { api, calls };
  }

  const REPLY = {
    houses: [{ id: "site-2", name: "Willow House" }],
    people: [{ id: "ind-9", name: "A person", site_id: "site-2", site_name: "Willow House" }],
  };

  it("a granted seat calls list_staff_assignment_options and maps the reply", async () => {
    const { api, calls } = hosted(SESSION, REPLY);
    const options = await api.listStaffAssignmentOptions("dsp-1");
    assert.deepEqual(calls, [{ fn: "list_staff_assignment_options", args: { p_user_id: "dsp-1" } }]);
    assert.deepEqual(options, {
      houses: [{ id: "site-2", name: "Willow House" }],
      people: [{ id: "ind-9", name: "A person", siteId: "site-2", siteName: "Willow House" }],
    });
  });

  it("an ungranted seat sends nothing", async () => {
    const { api, calls } = hosted({ ...SESSION, permissions: defaultPermissions("house_manager") } as unknown as SessionUser, REPLY);
    await assert.rejects(api.listStaffAssignmentOptions("dsp-1"), /permission/);
    assert.equal(calls.length, 0);
  });

  it("an empty or partial reply maps to empty lists", () => {
    assert.deepEqual(mapStaffAssignmentOptions({}), { houses: [], people: [] });
  });
});

describe("T478 / T477: the migration is the enforcement of record", () => {
  const body = (fn: string) => {
    const start = t478.indexOf(`create or replace function public.${fn}(`);
    assert.ok(start >= 0, `${fn} defined`);
    return t478.slice(start, t478.indexOf("$$;", t478.indexOf("as $$", start)));
  };

  it("the options RPC uses the same agency + permission gate as the writes, and only reads", () => {
    const options = body("list_staff_assignment_options");
    assert.match(options, /private\.staff_assignment_agency\(p_user_id\)/);
    assert.match(options, /private\.can_manage_staff_assignments\(v_agency_id\)/);
    assert.match(options, /s\.agency_id = v_agency_id/, "houses: this agency only");
    assert.match(options, /i\.agency_id = v_agency_id/, "people: this agency only");
    assert.match(options, /s\.id is distinct from v_home/, "never the staffer's home house");
    assert.doesNotMatch(options, /\b(insert|update|delete)\b/i, "read-only");
    assert.match(options, /\bstable\b/);
    assert.match(t478, /revoke all on function public\.list_staff_assignment_options\(uuid\) from public, anon/);
    assert.match(t478, /grant execute on function public\.list_staff_assignment_options\(uuid\) to authenticated/);
  });

  it("the writes keep every check — write authority is not widened", () => {
    for (const fn of ["add_staff_assignment", "end_staff_assignment"]) {
      assert.match(body(fn), /private\.can_manage_staff_assignments\(/, fn);
      assert.match(t478, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`));
    }
    const add = body("add_staff_assignment");
    assert.match(add, /private\.staff_assignment_agency\(p_user_id\)/);
    assert.match(add, /from public\.sites where id = p_site_id and agency_id = v_agency_id/, "house must be in the agency");
    assert.match(add, /where id = p_individual_id and agency_id = v_agency_id/, "person must be in the agency");
    assert.doesNotMatch(add, /update public\.memberships|update public\.staff_assignments/i);
    assert.doesNotMatch(t478, /delete from public\.staff_assignments/i);
    assert.doesNotMatch(t478, /create or replace function private\.(has_permission|can_read_site|dsp_works_at_site|can_read_individual|can_manage_staff_assignments)\b/,
      "no access rule or gate changes");
  });

  it("add / end details lead with the actor's name, and never an Individual's name", () => {
    const add = body("add_staff_assignment");
    const end = body("end_staff_assignment");
    for (const b of [add, end]) {
      assert.match(b, /select nullif\(btrim\(full_name\), ''\) into v_actor from public\.profiles where id = auth\.uid\(\)/);
      assert.doesNotMatch(b, /v_individual\.full_name|i\.full_name/);
    }
    assert.match(add, /format\('%s added an assignment for %s: house/);
    assert.match(add, /format\('%s added an assignment for %s: one person at house/);
    assert.match(end, /format\('%s ended an assignment for %s:/);
  });
});
