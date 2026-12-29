/**
 * X7 (d) regression: scheduling saves never reached the Activity log.
 * Shifts live in the HR store, which writes no audit rows, so the
 * scheduling surfaces now record each change through
 * api.recordScheduleActivity — the local store's audit log and the hosted
 * audit_events insert, the same row every other module writes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import {
  canRecordScheduleActivity,
  scheduleActivityTargetId,
} from "./scheduleActivity";
import * as appTypes from "./types";
import type { SessionUser } from "./types";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

/** Signs in the seed's first member holding `roleKey` (no names in tests). */
async function signedInAs(roleKey: string) {
  const seed = createEvergreenSeed();
  const api = new LocalApi(new MemoryStore(seed));
  const membership = seed.memberships.find((row) => row.roleKey === roleKey);
  assert.ok(membership, `the seed has a ${roleKey}`);
  const profile = seed.profiles.find((row) => row.id === membership!.userId)!;
  const session = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: profile.username,
    password: PASSWORD,
  });
  return { api, seed, session };
}

test("local: a house manager's shift save appears in the Activity log", async () => {
  const { api, session } = await signedInAs("house_manager");
  await api.recordScheduleActivity({
    action: "shift.created",
    detail: "A DSP · Test house · Mon, Dec 7, 6:00 AM to 2:00 PM",
    shiftId: "shift-1",
  });
  const view = await api.loadWorkspace(session);
  const entry = view.activity.find((row) => row.text === "shift created");
  assert.ok(entry, "the entry is in the workspace activity");
  assert.equal(entry!.detail, "A DSP · Test house · Mon, Dec 7, 6:00 AM to 2:00 PM");
});

test("local: publishing a week is logged too", async () => {
  const { api, session } = await signedInAs("house_manager");
  await api.recordScheduleActivity({
    action: "schedule.published",
    detail: "2 shifts published at Test house for the week of Sun, Dec 6",
  });
  const view = await api.loadWorkspace(session);
  assert.ok(view.activity.some((row) => row.text === "schedule published"));
});

test("local: a DSP and an auditor cannot write scheduling entries", async () => {
  for (const roleKey of ["dsp", "auditor"]) {
    const { api, seed } = await signedInAs(roleKey);
    const before = seed.audit.length;
    await assert.rejects(
      () => api.recordScheduleActivity({ action: "shift.created", detail: "x" }),
      /cannot change the schedule/,
    );
    assert.equal(seed.audit.length, before);
  }
});

test("local: an unknown action or an empty detail is refused", async () => {
  const { api } = await signedInAs("house_manager");
  await assert.rejects(
    () => api.recordScheduleActivity({ action: "shift.whatever" as never, detail: "x" }),
    /Unknown scheduling activity/,
  );
  await assert.rejects(
    () => api.recordScheduleActivity({ action: "shift.created", detail: "  " }),
    /Describe the scheduling change/,
  );
});

function hostedSession(roleKey: string): SessionUser {
  return {
    userId: "00000000-0000-4000-8000-000000000001",
    email: "manager@example.invalid",
    username: "house.manager",
    fullName: "House manager",
    jobTitle: "House manager",
    role: roleKey === "dsp" ? "dsp" : "manager",
    roleKey,
    agencyId: "00000000-0000-4000-8000-0000000000aa",
    agencyName: "Test agency",
    agencyCode: "TEST-MO",
    siteId: null,
    mustChangePassword: false,
    expiresOn: null,
    permissions: {},
    platformAdmin: false,
    agencyStatus: "active",
  } as SessionUser;
}

function recordingHosted(session: SessionUser) {
  const inserts: Array<{ table: string; row: Record<string, unknown> }> = [];
  const client = {
    from: (table: string) => ({
      insert: async (row: Record<string, unknown>) => {
        inserts.push({ table, row });
        return { error: null };
      },
    }),
  } as unknown as SupabaseClient;
  const api = new HostedApi(client);
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () => session;
  return { api, inserts };
}

test("hosted: a scheduling change inserts the same audit_events row other modules write", async () => {
  const session = hostedSession("house_manager");
  const { api, inserts } = recordingHosted(session);
  const shiftId = "11111111-2222-4333-8444-555555555555";
  await api.recordScheduleActivity({ action: "shift.updated", detail: " A DSP · Test house ", shiftId });
  assert.equal(inserts.length, 1);
  assert.equal(inserts[0].table, "audit_events");
  assert.deepEqual(inserts[0].row, {
    agency_id: session.agencyId,
    actor_id: session.userId,
    action: "shift.updated",
    target_type: "hr_shift",
    target_id: shiftId,
    detail: "A DSP · Test house",
  });
});

test("hosted: cancel, delete and correct are left to the hr_shifts_audit trigger (never logged twice)", async () => {
  const { api, inserts } = recordingHosted(hostedSession("house_manager"));
  for (const action of ["shift.cancelled", "shift.deleted", "shift.corrected"] as const) {
    await api.recordScheduleActivity({ action, detail: "A DSP · Test house" });
  }
  assert.equal(inserts.length, 0);
});

test("local: a cancelled or corrected shift is logged (no trigger in the local store)", async () => {
  const { api, session } = await signedInAs("house_manager");
  await api.recordScheduleActivity({ action: "shift.cancelled", detail: "Open shift · Test house" });
  await api.recordScheduleActivity({ action: "shift.corrected", detail: "A DSP · Test house" });
  const view = await api.loadWorkspace(session);
  assert.ok(view.activity.some((row) => row.text === "shift cancelled"));
  assert.ok(view.activity.some((row) => row.text === "shift corrected"));
});

test("hosted: a DSP's call writes nothing", async () => {
  const { api, inserts } = recordingHosted(hostedSession("dsp"));
  await assert.rejects(
    () => api.recordScheduleActivity({ action: "shift.created", detail: "x" }),
    /cannot change the schedule/,
  );
  assert.equal(inserts.length, 0);
});

test("who may write, and the uuid-only target id", () => {
  assert.equal(canRecordScheduleActivity({ roleKey: "house_manager", role: "manager", permissions: {} }), true);
  assert.equal(canRecordScheduleActivity({ roleKey: "auditor", role: "auditor", permissions: {} }), false);
  assert.equal(scheduleActivityTargetId("local-id"), null);
  assert.equal(
    scheduleActivityTargetId("11111111-2222-4333-8444-555555555555"),
    "11111111-2222-4333-8444-555555555555",
  );
});
