/**
 * T454 / D68 — staff assignment management (the additive "Extra houses and
 * people" list on the staff record), on/off.
 *
 * D68 (Josh, 2026-12-18): "I don't want start dates or last dates anywhere."
 *
 * Pins:
 *   1. Adding an extra house / person alongside the home house carries NO
 *      date anywhere (input, view, Activity metadata) and grants access
 *      through the EXISTING access functions (src/data/access.ts, the TS
 *      mirrors of private.can_read_site / private.dsp_works_at_site).
 *   2. Visibility both ways: the staffer reaches the house / person, and the
 *      house reaches the staffer (delegation eligibility, house group).
 *   3. Removing turns it off at once: prior visibility and group membership
 *      come back exactly; the row leaves the current list (kept in history).
 *   4. The capability is a permission (members.manage_assignments): the
 *      administrator default, a per-person grant opens it, a revoke closes it.
 *   5. Activity names the actor on add and remove.
 *   6. The hosted half calls the on/off RPCs, and the D68 migration moves
 *      ended rows out (they grant nothing), drops the dated signatures and
 *      keeps the gate.
 *
 * Run: node --import tsx --test src/data/staffAssignments.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore, normalizeLocalAssignments } from "./localApi";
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
  staffAssignmentActivityDetail,
  staffAssignmentActivityIndividualIds,
  staffAssignmentPlace,
} from "./staffAssignments";
import { sitesVisibleTo } from "./dashboard";
import { individualsInScope } from "./siteCapacity";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];
const KEY = "members.manage_assignments" as const;

const migration = readFileSync(
  new URL("../../supabase/migrations/20261217100000_staff_assignment_management.sql", import.meta.url), "utf8");
const d68 = readFileSync(
  new URL("../../supabase/migrations/20261218140000_d68_assignment_on_off.sql", import.meta.url), "utf8");
const seed = readFileSync(
  new URL("../../supabase/migrations/20261217100100_staff_assignment_permission_seed.sql", import.meta.url), "utf8");

/** Any key that names a date on an assignment surface. */
const DATE_KEY = /start|ends?_?on|ends?On|last_?day|lastDay/i;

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

describe("D68: adding an extra house or person — on, no dates anywhere", () => {
  it("adds a house alongside the home house; nothing about it carries a date", async () => {
    const w = world();
    await w.asRole("administrator");
    const homeBefore = structuredClone(w.s.db.memberships.find((m) => m.userId === w.dsp.userId));
    const rowsBefore = structuredClone(w.s.db.assignments);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });

    assert.equal(row.kind, "house");
    assert.equal(row.siteId, w.willow.id);
    assert.equal(row.siteName, "Willow House");
    assert.deepEqual(Object.keys(row).filter((k) => DATE_KEY.test(k)), [], "the view has no date fields");
    // Additive: the membership home and every existing row are untouched.
    assert.deepEqual(w.s.db.memberships.find((m) => m.userId === w.dsp.userId), homeBefore);
    assert.deepEqual(w.s.db.assignments.slice(0, rowsBefore.length), rowsBefore);
    assert.equal(w.s.db.assignments.length, rowsBefore.length + 1);

    const list = await w.api.listStaffAssignments(w.dsp.userId);
    assert.ok(list.some((r) => r.id === row.id && r.kind === "house"));
    for (const r of list) {
      assert.deepEqual(Object.keys(r).filter((k) => DATE_KEY.test(k)), [], "no listed row has a date field");
    }
    const entry = w.s.db.audit.find((e) => e.action === "staff_assignment.added")!;
    assert.deepEqual(Object.keys(entry.metadata as object).filter((k) => DATE_KEY.test(k)), [],
      "the Activity metadata carries no assignment dates");
    assert.doesNotMatch(entry.detail, /starting|end date|last day/i);
  });

  it("adds one person alongside the home house, naming the person and their house, with no dates", async () => {
    const w = world();
    await w.asRole("administrator");
    const row = await w.api.addStaffAssignment({ userId: w.nurse.userId, individualId: w.willowPerson.id });
    assert.equal(row.kind, "person");
    assert.equal(row.individualId, w.willowPerson.id);
    assert.equal(row.siteId, w.willow.id);
    assert.ok(row.individualName);
    assert.match(staffAssignmentPlace(row), /\(at Willow House\)$/);
    assert.deepEqual(Object.keys(row).filter((k) => DATE_KEY.test(k)), []);
    assert.equal(w.s.db.memberships.find((m) => m.userId === w.nurse.userId)!.siteId, w.cedar.id, "home untouched");
  });

  it("an add request has no date to send, and a date passed anyway is ignored", async () => {
    const w = world();
    await w.asRole("administrator");
    const sneaky = { userId: w.dsp.userId, siteId: w.willow.id, startsOn: "2099-01-01" } as unknown as Parameters<typeof w.api.addStaffAssignment>[0];
    const row = await w.api.addStaffAssignment(sneaky);
    const who = w.member(w.dsp.userId);
    assert.equal(staffActiveAtSite(who, w.willow.id, w.s.db.assignments, w.s.db.individuals), true,
      "on now — no future start");
    assert.equal(w.s.db.assignments.find((a) => a.id === row.id)!.endsOn, null);
  });

  it("refuses bad requests the way the RPC does", async () => {
    const w = world();
    await w.asRole("administrator");
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId }), /one house or one person/);
    await assert.rejects(
      w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id, individualId: w.willowPerson.id }),
      /one house or one person/);
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.cedar.id }),
      /already their home house/, "the home house is set under Role and home");
    await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id }),
      /already have this house/);
    await assert.rejects(w.api.addStaffAssignment({ userId: "not-a-member", siteId: w.willow.id }),
      /Staff member not found/);
  });
});

describe("D68: visibility both ways, and remove restores the prior state", () => {
  /** Everything the staffer reaches at Willow, and everything Willow reaches of them. */
  async function reach(w: ReturnType<typeof world>) {
    const who = w.member(w.dsp.userId);
    const a = w.s.db.assignments;
    const p = w.s.db.individuals;
    await w.api.listMessageThreads();
    const group = w.s.db.messageThreads!.find((t) => t.kind === "site_group" && t.siteId === w.willow.id)!;
    return {
      // staffer → house
      readsPerson: canReadIndividual(who, w.willowPerson, a, p),
      activeAtHouse: staffActiveAtSite(who, w.willow.id, a, p),
      coversHouse: assignmentCoversSite(who, w.willow.id, a, p),
      // house → staffer
      delegationEligible: dspRecipientCoversIndividual(who, w.willowPerson, a, p),
      inHouseGroup: w.s.db.messageParticipants!.some((row) => row.threadId === group.id && row.userId === w.dsp.userId),
      // home is never affected
      activeAtHome: staffActiveAtSite(who, w.cedar.id, a, p),
    };
  }

  it("a house assignment opens both directions; removing it restores exactly the prior reach and group membership", async () => {
    const w = world();
    await w.asRole("administrator");
    const before = await reach(w);
    assert.deepEqual(before, {
      readsPerson: false, activeAtHouse: false, coversHouse: false,
      delegationEligible: false, inHouseGroup: false, activeAtHome: true,
    }, "fixture: the Cedar-home DSP has nothing at Willow");

    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    assert.deepEqual(await reach(w), {
      readsPerson: true, activeAtHouse: true, coversHouse: true,
      delegationEligible: true, inHouseGroup: true, activeAtHome: true,
    }, "on: the DSP reaches Willow and Willow reaches the DSP (delegation, house group)");

    const countBefore = w.s.db.assignments.length;
    const removed = await w.api.removeStaffAssignment(row.id);
    assert.equal(removed.id, row.id);
    assert.deepEqual(await reach(w), before, "off: exactly the prior visibility and group membership");
    assert.equal(w.s.db.assignments.length, countBefore - 1, "the row leaves the current list");
    assert.ok(!(await w.api.listStaffAssignments(w.dsp.userId)).some((r) => r.id === row.id));
    assert.ok(w.s.db.staffAssignmentHistory!.some((h) => h.id === row.id && h.reason === "removed"),
      "kept in assignment history — nothing is lost");
    assert.ok((await w.api.listStaffAssignmentOptions(w.dsp.userId)).houses.some((h) => h.id === w.willow.id),
      "the house is offered again");
  });

  it("a person assignment opens that person to a nurse; removing it closes it again", async () => {
    const w = world();
    await w.asRole("administrator");
    const who = w.member(w.nurse.userId);
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals), false);
    const row = await w.api.addStaffAssignment({ userId: w.nurse.userId, individualId: w.willowPerson.id });
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals), true,
      "the nurse caseload branch reads the new row");
    await w.api.removeStaffAssignment(row.id);
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals), false,
      "removed: the caseload no longer reaches that person");
  });

  it("a removed DSP keeps nothing at the removed house (no former-staff read through an ended row)", async () => {
    const w = world();
    await w.asRole("administrator");
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    await w.api.removeStaffAssignment(row.id);
    const who = w.member(w.dsp.userId);
    assert.equal(canReadIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals), false);
    await assert.rejects(w.api.removeStaffAssignment(row.id), /Assignment not found/, "already off");
  });
});

describe("D68: Activity names the actor on add and remove", () => {
  it("the add and remove entries lead with the person who did it; never an Individual's name", async () => {
    const w = world();
    const hm = w.s.db.memberships.find((m) => m.roleKey === "house_manager")!;
    const admin = await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(hm.userId, KEY, true);

    const hmSession = await w.as(hm.userId);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    const added = w.s.db.audit.find((e) => e.action === "staff_assignment.added")!;
    assert.equal(added.actorId, hmSession.userId);
    assert.equal(added.targetType, "profile");
    assert.equal(added.targetId, w.dsp.userId);
    assert.ok(added.createdAt, "when: the Activity timestamp");
    assert.equal(added.detail, `${hmSession.fullName} added house "Willow House" to ${w.s.db.profiles.find((p) => p.id === w.dsp.userId)!.fullName}'s assignments.`);

    await w.asRole("administrator");
    await w.api.removeStaffAssignment(row.id);
    const removed = w.s.db.audit.find((e) => e.action === "staff_assignment.removed")!;
    assert.equal(removed.actorId, admin.userId);
    assert.ok(removed.detail.startsWith(`${admin.fullName} removed house "Willow House" from `), removed.detail);
    assert.ok(removed.createdAt);
    assert.deepEqual(removed.metadata, {
      assignment_id: row.id, user_id: w.dsp.userId, kind: "house", site_id: w.willow.id, individual_id: null,
    });

    const person = await w.api.addStaffAssignment({ userId: w.nurse.userId, individualId: w.willowPerson.id });
    await w.api.removeStaffAssignment(person.id);
    const personName = w.willowPerson.fullName;
    for (const e of w.s.db.audit.filter((x) => x.action.startsWith("staff_assignment."))) {
      assert.ok(!e.detail.includes(personName), "the Individual's name is never logged");
    }
  });
});

describe("D68: grant gating holds (a permission, not a role)", () => {
  it("staff without the permission are refused (DSP, house manager, program manager, HR)", async () => {
    const w = world();
    await w.asRole("administrator");
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    for (const role of ["dsp", "house_manager", "program_manager", "hr"]) {
      await w.asRole(role);
      await assert.rejects(w.api.listStaffAssignments(w.dsp.userId), /permission to manage assignments/, role);
      await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id }), /permission to manage assignments/, role);
      await assert.rejects(w.api.removeStaffAssignment(row.id), /permission to manage assignments/, role);
    }
    assert.ok(w.s.db.assignments.some((a) => a.id === row.id), "nothing was removed");
  });

  it("a per-person grant opens add and remove for a house manager; a revoke closes them again", async () => {
    const w = world();
    const hm = w.s.db.memberships.find((m) => m.roleKey === "house_manager")!;
    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(hm.userId, KEY, true);
    assert.ok(w.s.db.audit.some((e) => e.action === "access.permission_granted" && e.targetId === hm.userId));

    await w.as(hm.userId);
    const row = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    const second = await w.api.addStaffAssignment({ userId: w.dsp.userId, individualId: w.willowPerson.id });
    await w.api.removeStaffAssignment(second.id);

    await w.asRole("administrator");
    await w.api.setPipelinePermissionGrant(hm.userId, KEY, false);
    await w.as(hm.userId);
    await assert.rejects(w.api.removeStaffAssignment(row.id), /permission to manage assignments/);
    await assert.rejects(w.api.addStaffAssignment({ userId: w.dsp.userId, individualId: w.willowPerson.id }),
      /permission to manage assignments/);
  });
});

describe("D68: shared rules", () => {
  it("shape check, place, and the Activity actions the history reads", () => {
    assert.doesNotThrow(() => checkAddStaffAssignment({ userId: "u", siteId: "s" }));
    assert.doesNotThrow(() => checkAddStaffAssignment({ userId: "u", individualId: "p" }));
    assert.throws(() => checkAddStaffAssignment({ userId: "u" }), /one house or one person/);
    assert.throws(() => checkAddStaffAssignment({ userId: "u", siteId: "s", individualId: "p" }), /one house or one person/);
    assert.equal(staffAssignmentPlace({ kind: "house", siteName: "Willow House", individualName: null }), "Willow House");
    assert.equal(staffAssignmentPlace({ kind: "person", siteName: "Willow House", individualName: null }), "One person at Willow House");
    assert.deepEqual([...STAFF_ASSIGNMENT_ACTIONS],
      ["staff_assignment.added", "staff_assignment.removed", "staff_assignment.ended"],
      "add / remove from D68 on; pre-D68 'ended' entries still show");
  });
});

describe("D68: hosted half — the on/off RPCs are the write path", () => {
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
    created_at: "2026-12-18T15:00:00Z",
  };

  it("add / remove / list call their RPCs with no date parameters", async () => {
    const add = hosted(SESSION, ROW);
    const row = await add.api.addStaffAssignment({ userId: "dsp-1", siteId: "site-2" });
    assert.deepEqual(add.calls, [{ fn: "add_staff_assignment",
      args: { p_user_id: "dsp-1", p_site_id: "site-2", p_individual_id: null } }]);
    assert.equal(row.siteName, "Willow House");
    assert.deepEqual(Object.keys(row).filter((k) => DATE_KEY.test(k)), []);

    const remove = hosted(SESSION, ROW);
    const removed = await remove.api.removeStaffAssignment("asg-1");
    assert.deepEqual(remove.calls, [{ fn: "remove_staff_assignment", args: { p_assignment_id: "asg-1" } }]);
    assert.equal(removed.id, "asg-1");

    const list = hosted(SESSION, [ROW]);
    assert.equal((await list.api.listStaffAssignments("dsp-1")).length, 1);
    assert.deepEqual(list.calls, [{ fn: "list_staff_assignments", args: { p_user_id: "dsp-1" } }]);
  });

  it("without the permission nothing is sent", async () => {
    const { api, calls } = hosted({ ...SESSION, roleKey: "dsp", role: "dsp", permissions: defaultPermissions("dsp") } as unknown as SessionUser, ROW);
    await assert.rejects(api.addStaffAssignment({ userId: "dsp-1", siteId: "site-2" }), /permission/);
    await assert.rejects(api.removeStaffAssignment("asg-1"), /permission/);
    assert.equal(calls.length, 0);
  });

  it("maps person rows (a hidden name stays hidden); a stray date in a reply is not carried", () => {
    const view = mapStaffAssignmentView({ ...ROW, kind: "person", individual_id: "ind-1", individual_name: null,
      starts_on: "2026-12-01", ends_on: "2026-12-31" });
    assert.equal(view.kind, "person");
    assert.equal(view.individualName, null);
    assert.equal(staffAssignmentPlace(view), "One person at Willow House");
    assert.deepEqual(Object.keys(view).filter((k) => DATE_KEY.test(k)), []);
  });

  it("the Individual 'assign staff' insert sends no date and treats an existing assignment as done", async () => {
    const inserts: Record<string, unknown>[] = [];
    let duplicate = false;
    const chain = (table: string) => {
      const q: Record<string, unknown> = {};
      const self = () => q;
      Object.assign(q, {
        select: self, eq: self,
        single: async () => ({ data: { id: "ind-1", site_id: "site-2", full_name: "A person" }, error: null }),
        insert: async (row: Record<string, unknown>) => {
          inserts.push({ table, ...row });
          return { error: duplicate ? { code: "23505", message: "duplicate key" } : null };
        },
        then: (resolve: (v: unknown) => void) => resolve({ data: [], error: null }),
      });
      return q;
    };
    let p2Calls = 0;
    let auditCalls = 0;
    let rpcCalls = 0;
    const client = {
      from: chain,
      rpc: async () => {
        rpcCalls += 1;
        return { data: null, error: null };
      },
    } as unknown as SupabaseClient;
    const api = new HostedApi(client);
    const internals = api as unknown as Record<string, unknown>;
    internals.requirePrivileged = async () => SESSION;
    internals.profileName = async () => "A staff member";
    internals.p2GenerateForNewAssignment = async () => { p2Calls += 1; };
    internals.audit = async () => { auditCalls += 1; };
    await api.assignStaff("ind-1", "dsp-1");
    const row = inserts.find((r) => r.table === "staff_assignments")!;
    assert.deepEqual(Object.keys(row).filter((k) => DATE_KEY.test(k)), [], "no starts_on / ends_on sent");
    assert.equal(p2Calls, 1);
    assert.equal(auditCalls, 1);
    duplicate = true;
    await assert.doesNotReject(api.assignStaff("ind-1", "dsp-1"), "already assigned: a no-op, not an error");
    assert.equal(p2Calls, 1, "repeat assignStaff does not rerun P2 checklist generation");
    assert.equal(auditCalls, 1, "repeat assignStaff does not log another staff.assigned event");
    assert.equal(rpcCalls, 0, "repeat assignStaff does not sync packet rosters");
  });
});

describe("D68 local normalization and idempotent assignStaff", () => {
  it("normalizes legacy ended rows out of db.assignments so they do not reappear or block re-adding", async () => {
    const w = world();
    await w.asRole("administrator");
    w.s.db.assignments.push(
      {
        id: "legacy-ended-house",
        agencyId: w.willow.agencyId,
        userId: w.dsp.userId,
        individualId: null,
        siteId: w.willow.id,
        startsOn: "2025-01-01",
        endsOn: "2025-06-01",
      },
      {
        id: "legacy-ended-person",
        agencyId: w.willow.agencyId,
        userId: w.dsp.userId,
        individualId: w.willowPerson.id,
        siteId: w.willow.id,
        startsOn: "2025-01-01",
        endsOn: "2025-06-01",
      },
    );

    const list = await w.api.listStaffAssignments(w.dsp.userId);
    assert.ok(!list.some((r) => r.id === "legacy-ended-house" || r.id === "legacy-ended-person"));
    assert.ok(
      w.s.db.staffAssignmentHistory?.some((h) => h.id === "legacy-ended-house" && h.reason === "migrated_ended"),
    );
    assert.ok(
      w.s.db.staffAssignmentHistory?.some((h) => h.id === "legacy-ended-person" && h.reason === "migrated_ended"),
    );

    const options = await w.api.listStaffAssignmentOptions(w.dsp.userId);
    assert.ok(options.houses.some((h) => h.id === w.willow.id), "ended house can be added again");
    assert.ok(options.people.some((p) => p.id === w.willowPerson.id), "ended person can be added again");

    const addedHouse = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    assert.equal(addedHouse.siteId, w.willow.id);

    // Re-seed an ended person row directly and verify assignStaff turns it back on.
    w.s.db.assignments.push({
      id: "legacy-ended-person-2",
      agencyId: w.willow.agencyId,
      userId: w.dsp.userId,
      individualId: w.willowPerson.id,
      siteId: w.willow.id,
      startsOn: "2025-01-01",
      endsOn: "2025-06-01",
    });
    await w.api.assignStaff(w.willowPerson.id, w.dsp.userId);
    assert.ok(
      w.s.db.assignments.some(
        (a) => a.userId === w.dsp.userId && a.individualId === w.willowPerson.id && a.endsOn === null,
      ),
      "assignStaff turns a previously ended person assignment back on",
    );
  });

  it("normalizeLocalAssignments collapses duplicates and clears future dates", () => {
    const w = world();
    w.s.db.assignments.push(
      {
        id: "dup-1",
        agencyId: w.willow.agencyId,
        userId: w.dsp.userId,
        individualId: null,
        siteId: w.willow.id,
        startsOn: "2099-01-01",
        endsOn: "2099-06-01",
      },
      {
        id: "dup-2",
        agencyId: w.willow.agencyId,
        userId: w.dsp.userId,
        individualId: null,
        siteId: w.willow.id,
        startsOn: "2026-01-01",
        endsOn: null,
      },
    );
    assert.equal(normalizeLocalAssignments(w.s.db, "2026-12-18"), true);
    const kept = w.s.db.assignments.filter((a) => a.userId === w.dsp.userId && !a.individualId && a.siteId === w.willow.id);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].id, "dup-1");
    assert.equal(kept[0].startsOn, "2026-12-18");
    assert.equal(kept[0].endsOn, null);
    assert.ok(w.s.db.staffAssignmentHistory?.some((h) => h.id === "dup-2" && h.reason === "migrated_duplicate"));
    assert.equal(normalizeLocalAssignments(w.s.db, "2026-12-18"), false);
  });

  it("repeat local assignStaff is a no-op with no extra Activity log or checklist run", async () => {
    const w = world();
    await w.asRole("administrator");
    const auditsBefore = w.s.db.audit.filter((e) => e.action === "staff.assigned").length;
    await w.api.assignStaff(w.willowPerson.id, w.dsp.userId);
    const auditsAfterFirst = w.s.db.audit.filter((e) => e.action === "staff.assigned").length;
    assert.equal(auditsAfterFirst, auditsBefore + 1);

    let p2Runs = 0;
    const internals = w.api as unknown as Record<string, unknown>;
    const origP2 = internals.p2GenerateForNewAssignment as (...args: unknown[]) => Promise<void>;
    internals.p2GenerateForNewAssignment = async (...args: unknown[]) => {
      p2Runs += 1;
      return origP2.apply(w.api, args);
    };

    await w.api.assignStaff(w.willowPerson.id, w.dsp.userId);
    const auditsAfterRepeat = w.s.db.audit.filter((e) => e.action === "staff.assigned").length;
    assert.equal(auditsAfterRepeat, auditsAfterFirst, "repeat assignStaff writes no staff.assigned audit");
    assert.equal(p2Runs, 0, "repeat assignStaff does not rerun p2GenerateForNewAssignment");
  });
});

describe("D68: the migration is the enforcement of record", () => {
  const body = (fn: string) => {
    const start = d68.indexOf(`create or replace function ${fn}(`);
    assert.ok(start >= 0, `${fn} defined`);
    return d68.slice(start, d68.indexOf("$$;", d68.indexOf("as $$", start)));
  };

  it("ended rows move to history and leave staff_assignments, so they grant nothing", () => {
    assert.match(d68, /create table if not exists public\.staff_assignment_history/);
    assert.match(d68, /'migrated_ended', a\.starts_on, a\.ends_on\s+from public\.staff_assignments a\s+where a\.ends_on is not null\s+and a\.ends_on < \(now\(\) at time zone 'America\/Chicago'\)::date/,
      "ended rows are copied with their original dates");
    assert.match(d68, /delete from public\.staff_assignments a\s+where a\.ends_on is not null\s+and a\.ends_on < \(now\(\) at time zone 'America\/Chicago'\)::date;/,
      "…and removed from the current list");
    assert.match(d68, /update public\.staff_assignments\s+set ends_on = null\s+where ends_on is not null;/, "current rows keep running, no last day");
    assert.doesNotMatch(d68, /delete from public\.audit_events|update public\.audit_events/i, "Activity history is untouched");
  });

  it("history is not readable or writable by clients", () => {
    assert.match(d68, /alter table public\.staff_assignment_history enable row level security;/);
    assert.match(d68, /revoke all on public\.staff_assignment_history from public, anon, authenticated;/);
    assert.doesNotMatch(d68, /create policy [a-z_]+ on public\.staff_assignment_history/);
    assert.match(d68, /select private\.apply_viewer_guard\('public\.staff_assignment_history'\);/,
      "fail-closed viewer guard like every RLS table");
    const coverage = readFileSync(new URL("../../supabase/tests/scope_policy_coverage.sql", import.meta.url), "utf8");
    assert.match(coverage, /\('staff_assignment_history', 'D68: [^']+'\)/, "written scope exemption, with its reason");
  });

  it("the dated signatures are dropped; add and remove take no date", () => {
    assert.match(d68, /drop function if exists public\.add_staff_assignment\(uuid, uuid, uuid, date\);/);
    assert.match(d68, /drop function if exists public\.end_staff_assignment\(uuid, date\);/);
    const add = body("public.add_staff_assignment");
    assert.match(add, /p_user_id uuid,\s+p_site_id uuid default null,\s+p_individual_id uuid default null\s+\)/);
    assert.doesNotMatch(add, /p_starts_on|p_ends_on|starting|end date/);
    const remove = body("public.remove_staff_assignment");
    assert.match(remove, /\(p_assignment_id uuid\)/);
    assert.match(remove, /delete from public\.staff_assignments where id = v_row\.id/);
    assert.doesNotMatch(body("private.staff_assignment_json"), /starts_on|ends_on/, "the row JSON has no dates");
  });

  it("every RPC keeps the same permission gate; the gate and access rules are not redefined", () => {
    for (const fn of ["list_staff_assignments", "list_staff_assignment_options", "add_staff_assignment", "remove_staff_assignment"]) {
      assert.match(body(`public.${fn}`), /private\.can_manage_staff_assignments\(/, fn);
      assert.match(d68, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\) to authenticated`), fn);
      assert.match(d68, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\) from public, anon`), fn);
    }
    assert.doesNotMatch(d68,
      /create or replace function private\.(has_permission|can_manage_staff_assignments|can_read_site|dsp_works_at_site|can_read_individual|site_group_member|sync_site_group_member)\b/,
      "grant gating and access rules unchanged");
    assert.doesNotMatch(body("public.add_staff_assignment"), /update public\.memberships/i, "the home is never touched");
  });

  it("add and remove write the Activity log naming the actor, never an Individual's name", () => {
    const add = body("public.add_staff_assignment");
    const remove = body("public.remove_staff_assignment");
    for (const b of [add, remove]) {
      assert.match(b, /select nullif\(btrim\(full_name\), ''\) into v_actor from public\.profiles where id = auth\.uid\(\)/);
      assert.doesNotMatch(b, /v_individual\.full_name|i\.full_name/);
    }
    assert.match(add, /'staff_assignment\.added'/);
    assert.match(add, /format\('%s added house "%s" to %s''s assignments\.'/);
    assert.match(remove, /'staff_assignment\.removed'/);
    assert.match(remove, /format\('%s removed %s "%s" from %s''s assignments\.'/);
  });

  it("guards keep the table on/off; removal is archived; D67 sync still fires on delete", () => {
    assert.match(body("private.staff_assignment_on_off_guard"), /raise exception 'Assignments have no last day/);
    assert.match(d68, /create trigger staff_assignments_on_off_guard\s+before insert on public\.staff_assignments/);
    assert.match(d68, /create trigger staff_assignments_archive\s+after delete on public\.staff_assignments/);
    assert.match(d68, /create trigger staff_assignments_end_is_removal\s+after update of ends_on on public\.staff_assignments/);
    assert.match(d68, /create unique index if not exists staff_assignments_one_house_per_user/);
    assert.match(d68, /create unique index if not exists staff_assignments_one_person_per_user/);
    assert.doesNotMatch(d68, /drop trigger if exists staff_assignments_site_group_sync/, "the D67 sync trigger is left as is");
  });

  it("still in force from T454: the capability reads role + per-person grants; no direct client update/delete", () => {
    assert.match(migration, /has_permission\(p_agency_id, 'members\.manage_assignments'\)/);
    assert.match(migration, /g\.permission_key = 'members\.manage_assignments'/, "per-person grants count");
    assert.match(migration, /create policy staff_assignments_no_client_update on public\.staff_assignments\s+as restrictive for update to authenticated\s+using \(false\)/);
    assert.match(migration, /create policy staff_assignments_no_client_delete on public\.staff_assignments\s+as restrictive for delete to authenticated\s+using \(false\)/);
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
    // Exactly the agency's people minus those they already hold.
    const held = new Set(w.s.db.assignments
      .filter((a) => a.userId === w.willowDsp.userId && a.individualId)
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
    assert.ok(list.some((r) => r.id === row.id && r.siteId === w.cedar.id));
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

describe("D68 retest: a one-person assignment opens exactly that person", () => {
  it("person only: one Individual at that house, no house in the site list, labelled with the house; house row widens; removal clears", async () => {
    const w = world();
    const willowPeople = w.s.db.individuals.filter((p) => p.siteId === w.willow.id);
    assert.ok(willowPeople.length >= 2, "fixture: Willow has a housemate");
    const housemate = willowPeople.find((p) => p.id !== w.willowPerson.id)!;

    async function dspView() {
      const session = await w.as(w.dsp.userId);
      const ws = await w.api.loadWorkspace(session);
      const visible = sitesVisibleTo(session, ws.sites, ws.staff, ws.assignmentSiteIds);
      return {
        atWillow: ws.individuals.filter((p) => p.siteId === w.willow.id),
        siteList: visible.map((x) => x.id),
        workspaceSites: ws.sites.map((x) => x.id),
        // What the desktop People list shows (App.tsx → individualsInScope).
        listedAtWillow: individualsInScope(ws.individuals, visible, ws.assignedIndividualIds)
          .filter((p) => p.siteId === w.willow.id).map((p) => p.id),
        assigned: ws.assignedIndividualIds ?? [],
      };
    }

    await w.asRole("administrator");
    const person = await w.api.addStaffAssignment({ userId: w.dsp.userId, individualId: w.willowPerson.id });
    let v = await dspView();
    assert.deepEqual(v.atWillow.map((p) => p.id), [w.willowPerson.id], "exactly the assigned Individual");
    assert.equal(v.atWillow[0].site, "Willow House", "labelled with their house, not Unknown site");
    assert.ok(!v.siteList.includes(w.willow.id), "no Willow in the site filter");
    assert.ok(!v.workspaceSites.includes(w.willow.id), "no Willow workspace site");
    assert.ok(v.assigned.includes(w.willowPerson.id), "the workspace names the person-level Individual");
    assert.ok(!v.assigned.includes(housemate.id), "…and not the housemate");
    assert.deepEqual(v.listedAtWillow, [w.willowPerson.id],
      "the People list shows the assigned Individual even though their house is not visible");
    const who = w.member(w.dsp.userId);
    assert.equal(canReadIndividual(who, housemate, w.s.db.assignments, w.s.db.individuals), false, "housemate hidden");
    assert.equal(dspRecipientCoversIndividual(who, housemate, w.s.db.assignments, w.s.db.individuals), false,
      "no delegation eligibility for the housemate");
    assert.equal(dspRecipientCoversIndividual(who, w.willowPerson, w.s.db.assignments, w.s.db.individuals), true,
      "delegation eligibility for the assigned Individual");
    assert.equal(staffActiveAtSite(who, w.willow.id, w.s.db.assignments, w.s.db.individuals), false);
    await w.api.listMessageThreads();
    const group = w.s.db.messageThreads!.find((t) => t.kind === "site_group" && t.siteId === w.willow.id)!;
    assert.ok(!w.s.db.messageParticipants!.some((r) => r.threadId === group.id && r.userId === w.dsp.userId),
      "no Willow house group");

    // The retest sequence: house added, then removed, with the person kept.
    await w.asRole("administrator");
    const house = await w.api.addStaffAssignment({ userId: w.dsp.userId, siteId: w.willow.id });
    v = await dspView();
    assert.equal(v.atWillow.length, willowPeople.length, "house row: the whole house");
    assert.ok(v.siteList.includes(w.willow.id), "house row: Willow in the site filter");
    await w.asRole("administrator");
    await w.api.removeStaffAssignment(house.id);
    v = await dspView();
    assert.deepEqual(v.atWillow.map((p) => p.id), [w.willowPerson.id], "house removed, person kept: one Individual");
    assert.ok(!v.siteList.includes(w.willow.id), "…and no Willow in the site filter (after a full reload)");

    await w.asRole("administrator");
    await w.api.removeStaffAssignment(person.id);
    v = await dspView();
    assert.deepEqual(v.atWillow, [], "person removed: nobody at Willow");
    assert.deepEqual(v.listedAtWillow, [], "…and nobody listed");
    assert.ok(!v.assigned.includes(w.willowPerson.id));
  });
});

describe("D68 retest: Change history wording", () => {
  const none = () => null;

  it("drops every start / last-day phrase from older entries and keeps the actor", () => {
    const cases: [string, string, string][] = [
      ["staff_assignment.ended",
        'Dana Admin ended an assignment for Sam Staff: house "Willow House", last day 2026-12-16.',
        'Dana Admin ended an assignment for Sam Staff: house "Willow House".'],
      ["staff_assignment.added",
        'Dana Admin added an assignment for Sam Staff: one person at house "Willow House", starting 2026-12-01, no end date.',
        'Dana Admin added an assignment for Sam Staff: one person at house "Willow House".'],
      ["staff_assignment.added",
        'Assignment added for Sam Staff: house "Cedar House", starting 2026-11-01, no end date.',
        'Assignment added for Sam Staff: house "Cedar House".'],
      ["staff_assignment.ended",
        'Assignment ended for Sam Staff: one person at house "Cedar House", last day 2026-11-30.',
        'Assignment ended for Sam Staff: one person at house "Cedar House".'],
      ["staff_assignment.added",
        'Dana Admin added house "Willow House" to Sam Staff\'s assignments.',
        'Dana Admin added house "Willow House" to Sam Staff\'s assignments.'],
    ];
    for (const [action, detail, expected] of cases) {
      const shown = staffAssignmentActivityDetail(action, detail, null, none);
      assert.equal(shown, expected);
      assert.doesNotMatch(shown, /last day|starting|end date|\d{4}-\d{2}-\d{2}/i);
    }
  });

  it("names the Individual on a person entry only when the viewer may read them", () => {
    const detail = 'Dana Admin added one person at house "Willow House" to Sam Staff\'s assignments.';
    const meta = { kind: "person", individual_id: "ind-1" };
    assert.equal(
      staffAssignmentActivityDetail("staff_assignment.added", detail, meta, (id) => (id === "ind-1" ? "Test Person" : null)),
      'Dana Admin added Test Person at house "Willow House" to Sam Staff\'s assignments.');
    assert.equal(staffAssignmentActivityDetail("staff_assignment.added", detail, meta, none), detail,
      "a viewer who cannot read the Individual sees no name");
    assert.equal(staffAssignmentActivityDetail("member.invited", "starting 2026-12-01", null, none), "starting 2026-12-01",
      "other actions pass through untouched");
    assert.deepEqual(staffAssignmentActivityIndividualIds([
      { action: "staff_assignment.added", metadata: meta },
      { action: "staff_assignment.removed", metadata: { kind: "house", individual_id: null } },
      { action: "member.invited", metadata: { individual_id: "ind-9" } },
    ]), ["ind-1"]);
  });

  it("local API: the person add / remove entries name the Individual for an administrator; the stored detail does not", async () => {
    const w = world();
    const admin = await w.asRole("administrator");
    const row = await w.api.addStaffAssignment({ userId: w.nurse.userId, individualId: w.willowPerson.id });
    await w.api.removeStaffAssignment(row.id);
    const shown = await w.api.listActivity(admin, {
      actions: STAFF_ASSIGNMENT_ACTIONS, targetType: "profile", targetId: w.nurse.userId, limit: 20,
    });
    const name = w.willowPerson.fullName;
    assert.ok(shown.some((e) => e.detail.startsWith(`${admin.fullName} added ${name} at house "Willow House"`)),
      JSON.stringify(shown.map((e) => e.detail)));
    assert.ok(shown.some((e) => e.detail.startsWith(`${admin.fullName} removed ${name} at house "Willow House"`)),
      JSON.stringify(shown.map((e) => e.detail)));
    for (const e of w.s.db.audit.filter((x) => x.action.startsWith("staff_assignment."))) {
      assert.ok(!e.detail.includes(name), "the stored Activity text never carries the Individual's name");
    }
  });

  it("hosted API: names come from the caller's own RLS-scoped individuals read", async () => {
    const audit = [{
      id: "ev-1", agency_id: "agency-1", action: "staff_assignment.added", target_type: "profile", target_id: "u-1",
      actor_id: "admin-1", created_at: "2026-12-18T15:00:00Z",
      detail: 'Dana Admin added an assignment for Sam Staff: one person at house "Willow House", starting 2026-12-01, no end date.',
      // The list asks for metadata->individual_id only, not the whole metadata.
      individual_id: "ind-1",
    }];
    const individualsAsked: unknown[] = [];
    function builder(table: string) {
      const rows = table === "audit_events" ? audit : [{ id: "ind-1", full_name: "Test Person" }];
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "or", "order", "limit"]) chain[m] = () => chain;
      chain.in = (_col: string, ids: unknown) => {
        if (table === "individuals") individualsAsked.push(ids);
        return chain;
      };
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null });
      return chain;
    }
    const client = { from: builder } as unknown as SupabaseClient;
    const api = new HostedApi(client);
    const session = {
      userId: "admin-1", agencyId: "agency-1", roleKey: "administrator", role: "administrator",
      permissions: defaultPermissions("administrator"), platformAdmin: false,
    } as unknown as SessionUser;
    const shown = await api.listActivity(session, { actions: STAFF_ASSIGNMENT_ACTIONS, targetType: "profile", targetId: "u-1" });
    assert.deepEqual(individualsAsked, [["ind-1"]], "one RLS read for the referenced Individual");
    assert.equal(shown[0].detail,
      'Dana Admin added an assignment for Sam Staff: Test Person at house "Willow House".');
  });
});

describe("D68 retest: people views add person-level Individuals by id", () => {
  it("individualsInScope = placements at visible houses + assigned people, in list order", () => {
    const people = [
      { id: "a", siteId: "s1", site: "One" },
      { id: "b", siteId: "s2", site: "Two" },
      { id: "c", siteId: "s2", site: "Two" },
    ];
    const sites = [{ id: "s1", name: "One" }];
    assert.deepEqual(individualsInScope(people, sites).map((p) => p.id), ["a"]);
    assert.deepEqual(individualsInScope(people, sites, ["c"]).map((p) => p.id), ["a", "c"]);
    assert.deepEqual(individualsInScope(people, [], ["c"]).map((p) => p.id), ["c"]);
  });

  it("local requirement views carry their Individual id", async () => {
    const w = world();
    const admin = await w.asRole("administrator");
    const ws = await w.api.loadWorkspace(admin);
    const personal = ws.requirements.find((r) => r.person !== "Site-wide");
    if (personal) assert.ok(typeof personal.individualId === "string" && personal.individualId.length > 0);
  });
});
