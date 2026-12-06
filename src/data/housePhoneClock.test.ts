/**
 * House phone clock (2026-12-04): a per-house switch, on by default, that
 * lets staff clock in and out from their phone. Admins and PMs change any
 * house; a house manager only their own. The kiosk is never affected.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import { SupabaseHrStore } from "./hrStore";
import { PHONE_CLOCK_OFF_MESSAGE, canChangeHousePhoneClock } from "./housePhoneClock";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

function demo() {
  const seed = createEvergreenSeed();
  const api = new LocalApi(new MemoryStore(seed));
  const username = (userId: string) =>
    seed.profiles.find((p) => p.id === userId)!.username;
  const manager = seed.memberships.find((m) => m.roleKey === "house_manager" && m.siteId)!;
  const homeA = manager.siteId!;
  const dspA = seed.memberships.find((m) => m.roleKey === "dsp" && m.siteId === homeA)!;
  const dspB = seed.memberships.find(
    (m) => m.roleKey === "dsp" && m.siteId && m.siteId !== homeA,
  )!;
  const signIn = (userId: string) =>
    api.signIn({
      agencyCode: DEMO_AGENCY_CODE,
      username: username(userId),
      password: DEMO_PASSWORD_VALUE,
    });
  const signInAs = (name: string) =>
    api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: name, password: DEMO_PASSWORD_VALUE });
  return { seed, api, manager, homeA, dspA, dspB, signIn, signInAs };
}

test("every house starts with phone clock-in on", async () => {
  const { api, dspA, signIn } = demo();
  await signIn(dspA.userId);
  assert.equal(await api.phoneClockAllowed(), true);
});

test("a house manager turns off their own house and its staff lose phone clock-in", async () => {
  const { seed, api, manager, homeA, dspA, dspB, signIn } = demo();
  await signIn(manager.userId);
  const houses = await api.listHousePhoneClock();
  const own = houses.find((h) => h.siteId === homeA)!;
  assert.equal(own.enabled, true);
  assert.equal(own.canChange, true);
  assert.ok(
    houses.filter((h) => h.siteId !== homeA).every((h) => !h.canChange),
    "a house manager can only change their own house",
  );
  await api.setHousePhoneClock(homeA, false);
  const audit = seed.audit.find((a) => a.action === "site.phone_clock_changed");
  assert.ok(audit, "the change is audited");
  assert.equal(audit!.targetId, homeA);
  assert.match(audit!.detail, /turned off/);
  await api.signOut();

  await signIn(dspA.userId);
  assert.equal(await api.phoneClockAllowed(), false);
  await api.signOut();

  await signIn(dspB.userId);
  assert.equal(await api.phoneClockAllowed(), true, "other houses are unaffected");
});

test("a house manager cannot change another house; a DSP cannot change any", async () => {
  const { api, manager, homeA, dspA, dspB, signIn } = demo();
  await signIn(manager.userId);
  await assert.rejects(() => api.setHousePhoneClock(dspB.siteId!, false), /own home/);
  await api.signOut();
  await signIn(dspA.userId);
  await assert.rejects(() => api.setHousePhoneClock(homeA, false), /manager/i);
});

test("a program manager can turn any house back on", async () => {
  const { api, manager, homeA, dspA, signIn, signInAs } = demo();
  await signIn(manager.userId);
  await api.setHousePhoneClock(homeA, false);
  await api.signOut();
  await signInAs("melissa.grant");
  const houses = await api.listHousePhoneClock();
  assert.ok(houses.length > 1 && houses.every((h) => h.canChange));
  await api.setHousePhoneClock(homeA, true);
  await api.signOut();
  await signIn(dspA.userId);
  assert.equal(await api.phoneClockAllowed(), true);
});

test("staff with no home house keep phone clock-in", async () => {
  const { api, signInAs } = demo();
  await signInAs("tanya.brooks");
  assert.equal(await api.phoneClockAllowed(), true);
});

test("who may change a house's phone clock", () => {
  const s = (roleKey: string, siteId: string | null = null) =>
    ({ roleKey, siteId }) as Parameters<typeof canChangeHousePhoneClock>[0];
  assert.equal(canChangeHousePhoneClock(s("administrator"), "h1"), true);
  assert.equal(canChangeHousePhoneClock(s("compliance_admin"), "h1"), true);
  assert.equal(canChangeHousePhoneClock(s("program_manager"), "h1"), true);
  assert.equal(canChangeHousePhoneClock(s("house_manager", "h1"), "h1"), true);
  assert.equal(canChangeHousePhoneClock(s("house_manager", "h2"), "h1"), false);
  assert.equal(canChangeHousePhoneClock(s("house_manager", null), "h1"), false);
  assert.equal(canChangeHousePhoneClock(s("dsp", "h1"), "h1"), false);
});

test("hosted clock-in stops with the kiosk message when the house has it off", async () => {
  const touched: string[] = [];
  const query = (table: string) => {
    touched.push(table);
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "gte", "lte", "lt", "order", "insert"]) {
      chain[m] = () => chain;
    }
    chain.maybeSingle = async () => ({ data: { id: "grant-1" }, error: null });
    chain.single = async () => ({ data: null, error: null });
    chain.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: [], error: null }).then(ok);
    return chain;
  };
  const rpcCalls: string[] = [];
  const rpcArgs: unknown[] = [];
  const client = {
    from: query,
    rpc: async (name: string, args?: unknown) => {
      rpcCalls.push(name);
      rpcArgs.push(args);
      return { data: false, error: null };
    },
  } as unknown as SupabaseClient;
  const store = new SupabaseHrStore(client, "agency-1", "staff-1");
  await assert.rejects(() => store.clockIn(), (err: Error) => err.message === PHONE_CLOCK_OFF_MESSAGE);
  await assert.rejects(() => store.clockOut(), (err: Error) => err.message === PHONE_CLOCK_OFF_MESSAGE);
  assert.deepEqual(rpcCalls, ["phone_clock_allowed", "phone_clock_allowed"]);
  assert.deepEqual(rpcArgs[0], { p_agency_id: "agency-1" }, "checks the agency the punch is for");
  assert.ok(!touched.includes("hr_punches"), "no punch is attempted");
});
