/**
 * hrKioskStore.test.ts — unit tests for the kiosk time-clock store surface
 * (src/data/hrStore.ts, Worker 3), reconciled with Worker 1's
 * 20260916140000_hr_kiosk_timeclock migration + hr.ts kiosk types, and with
 * T262's derived credential (employee number + SSN last 4, migration
 * 20261213200000_kiosk_derived_credential).
 *
 * Local impl only (Supabase calls are thin mappers over the RPCs; the data
 * layer is covered by supabase/tests/kiosk_derived_credential.sql). No real
 * PII anywhere — the last 4, token, employee number and names are obviously
 * fictional fixtures.
 */
import { describe, test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import {
  buildSubmitKioskPunchParams,
  createHrStore,
  guardKioskPunchState,
  kioskStateFromPunches,
  NO_BREAK_PUNCH_MESSAGE,
  normalizeSsnLast4,
  type HrStore,
  type KioskPunchInput,
} from "./hrStore";
import { DEFAULT_PUNCH_RULES } from "./hr";
import { installSharedHrBucket } from "../testSupport/sharedHrBucket";
import { todayIso } from "./chart";
import { zonedWallTimeMs } from "./dueItems";

const AGENCY = "agency-kiosk-test";
const MANAGER = "mgr-kiosk-test";
const SEED = {
  rawToken: "seed-token-abc-123",
  siteId: "site-kiosk-1",
  siteName: "Kiosk Test Site",
  staffId: "staff-kiosk-1",
  displayName: "Test Staffer",
  employeeNumber: 1001,
  ssnLast4: "2468",
};
const NUMBER = String(SEED.employeeNumber);

function makeStore(roleKey = "hr"): HrStore {
  return createHrStore({ agencyId: AGENCY, userId: MANAGER, kioskTestSeed: SEED, roleKey });
}

/** Today at a given hour, as ISO — keeps day-range queries on the same day. */
// The store keeps the agency (Central) day, so the fixtures must too:
// the runner's own zone (UTC on CI) is a day ahead every evening.
function todayAt(hour: number, minute = 0): string {
  return new Date(zonedWallTimeMs(todayIso(), hour * 60 + minute, "America/Chicago")).toISOString();
}
function todayStamp(): string {
  return todayIso();
}

type PunchFields = Omit<KioskPunchInput, "pass">;

function basePunchInput(over: Partial<PunchFields> = {}): PunchFields {
  return {
    staffId: SEED.staffId,
    kind: "in",
    punchedAt: todayAt(8),
    offline: false,
    ...over,
  };
}

/** Sign in at the kiosk at a given instant (the clock is mocked to it). */
async function signInAt(store: HrStore, iso: string): Promise<string> {
  mock.timers.enable({ apis: ["Date"], now: Date.parse(iso) });
  try {
    const r = await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    assert.equal(r.ok, true, `sign-in should work: ${JSON.stringify(r)}`);
    return r.pass as string;
  } finally {
    mock.timers.reset();
  }
}

/**
 * A kiosk punch the way the kiosk makes one: sign in (employee number +
 * last 4), then submit with that sign-in's clock pass — both at the punch's
 * own time, so the pass window covers it.
 */
async function kioskPunch(store: HrStore, input: PunchFields) {
  const pass = await signInAt(store, input.punchedAt);
  mock.timers.enable({ apis: ["Date"], now: Date.parse(input.punchedAt) });
  try {
    return await store.submitKioskPunch(SEED.rawToken, { ...input, pass });
  } finally {
    mock.timers.reset();
  }
}

describe("verifyKioskCredential (T262: employee number + SSN last 4)", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("the right pair returns the flat RPC shape: person, photo slot, clock pass — no site fields, no digits", async () => {
    const r = await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    assert.equal(r.ok, true);
    assert.equal(r.staffId, SEED.staffId);
    assert.equal(r.displayName, SEED.displayName);
    assert.ok("photoUrl" in r, "the photo slot comes back for the kiosk to show");
    assert.match(String(r.pass), /^[0-9a-f]{64}$/, "a 32-byte clock pass");
    assert.ok(r.passExpiresAt);
    assert.ok(!("siteId" in r), "RPC shape carries no site fields");
    const { pass: _pass, ...rest } = r;
    assert.ok(!JSON.stringify(rest).includes(SEED.ssnLast4), "the answer never echoes the last 4");
  });

  test("a leading zero on the employee number is ignored", async () => {
    const r = await store.verifyKioskCredential(SEED.rawToken, `0${NUMBER}`, SEED.ssnLast4);
    assert.equal(r.ok, true);
  });

  test("unknown token -> bad_token", async () => {
    const r = await store.verifyKioskCredential("nope", NUMBER, SEED.ssnLast4);
    assert.deepEqual(r, { ok: false, reason: "bad_token" });
  });

  test("a wrong last 4 and an unknown number get the identical refusal", async () => {
    const wrong = await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
    const unknown = await store.verifyKioskCredential(SEED.rawToken, "9999", "1111");
    assert.deepEqual(wrong, { ok: false, reason: "bad_credential", attemptsLeft: 4 });
    assert.deepEqual(unknown, wrong, "no hint which half failed");
  });

  test("lockout: 5 in a row lock the number for 15 minutes, even the right pair is refused, success afterwards clears", async () => {
    for (let i = 1; i <= 4; i++) {
      const r = await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
      assert.equal(r.reason, "bad_credential");
      assert.equal(r.attemptsLeft, 5 - i);
    }
    const locked = await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
    assert.equal(locked.reason, "locked");
    const minutes = (Date.parse(String(locked.lockedUntil)) - Date.now()) / 60_000;
    assert.ok(minutes > 14 && minutes <= 15, `locked for 15 minutes (got ${minutes})`);
    const stillLocked = await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    assert.equal(stillLocked.reason, "locked");

    // After the window: the count starts over and the right pair works.
    mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
    try {
      const fresh = await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
      assert.equal(fresh.attemptsLeft, 4, "the count restarts after the window");
      const ok = await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
      assert.equal(ok.ok, true);
    } finally {
      mock.timers.reset();
    }
  });

  test("HR can clear a lockout early", async () => {
    for (let i = 0; i < 5; i++) await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
    const status = (await store.listClockSignIn()).find((s) => s.staffId === SEED.staffId);
    assert.ok(status?.lockedUntil, "HR sees the lock");
    const cleared = await store.unlockClockSignIn(SEED.staffId);
    assert.equal(cleared.lockedUntil, null);
    assert.equal((await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4)).ok, true);
  });

  test("success clears prior failures", async () => {
    await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
    await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    const r = await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
    assert.equal(r.attemptsLeft, 4);
  });

  test("a staff record with no last 4: the plain HR answer, no fallback, no lockout count", async () => {
    const missing = createHrStore({
      agencyId: "agency-kiosk-missing",
      userId: MANAGER,
      roleKey: "hr",
      kioskTestSeed: { ...SEED, ssnLast4: undefined },
    });
    const r = await missing.verifyKioskCredential(SEED.rawToken, NUMBER, "1234");
    assert.deepEqual(r, { ok: false, reason: "credential_missing" });
    const status = (await missing.listClockSignIn()).find((s) => s.staffId === SEED.staffId);
    assert.equal(status?.last4Source, null, "HR sees the record is missing its last 4");
    await missing.setClockSsnLast4(SEED.staffId, "1234");
    assert.equal((await missing.verifyKioskCredential(SEED.rawToken, NUMBER, "1234")).ok, true,
      "once HR adds it, the pair works");
  });

  test("every failed attempt is logged with the number and kiosk, never the last 4", async () => {
    await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1111");
    await store.verifyKioskCredential(SEED.rawToken, "9999", "7777");
    await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    const audit = (store as unknown as { listKioskAuditLocal(): Array<Record<string, unknown>> }).listKioskAuditLocal();
    const failed = audit.filter((a) => a.event === "credential_failed");
    assert.equal(failed.length, 2);
    assert.deepEqual(failed.map((a) => a.employeeNumber), [NUMBER, "9999"]);
    assert.ok(failed.every((a) => a.tokenId && a.siteId === SEED.siteId && a.attemptedAt));
    const text = JSON.stringify(audit);
    for (const digits of ["1111", "7777", SEED.ssnLast4]) {
      assert.ok(!text.includes(digits), `audit never holds ${digits}`);
    }
  });
});

describe("derived means derived: live values retire the old pair", () => {
  test("an employee-number edit retires the old number at once", async () => {
    const store = makeStore();
    assert.equal((await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4)).ok, true);
    await store.setEmployeeNumber(SEED.staffId, 2002);
    const old = await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    assert.equal(old.reason, "bad_credential");
    assert.equal((await store.verifyKioskCredential(SEED.rawToken, "2002", SEED.ssnLast4)).ok, true);
  });

  test("a last-4 correction retires the old last 4 at once", async () => {
    const store = makeStore();
    await store.setClockSsnLast4(SEED.staffId, "1357");
    assert.equal((await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4)).reason, "bad_credential");
    assert.equal((await store.verifyKioskCredential(SEED.rawToken, NUMBER, "1357")).ok, true);
  });
});

describe("clock sign-in admin (HR seat only, digits never returned)", () => {
  test("HR sees status and adds / corrects / removes; no answer carries the digits", async () => {
    const store = makeStore("hr");
    const listed = await store.listClockSignIn();
    const mine = listed.find((s) => s.staffId === SEED.staffId);
    assert.equal(mine?.employeeNumber, SEED.employeeNumber);
    assert.equal(mine?.last4Source, "hr");
    const added = await store.setClockSsnLast4("staff-2", "1357");
    assert.equal(added.last4Source, "hr");
    const removed = await store.clearClockSsnLast4("staff-2");
    assert.equal(removed.last4Source, null);
    assert.ok(!JSON.stringify([listed, added, removed]).includes("1357"));
    assert.ok(!JSON.stringify(listed).includes(SEED.ssnLast4));
  });

  test("a seat without the HR role cannot read or set a last 4", async () => {
    for (const role of ["program_manager", "house_manager", "dsp", "auditor"]) {
      const store = makeStore(role);
      await assert.rejects(() => store.listClockSignIn(), /Only HR/);
      await assert.rejects(() => store.setClockSsnLast4(SEED.staffId, "1357"), /Only HR/);
      await assert.rejects(() => store.clearClockSsnLast4(SEED.staffId), /Only HR/);
    }
  });

  test("only 4 real digits are accepted", () => {
    assert.equal(normalizeSsnLast4(" 12-34 "), "1234");
    assert.throws(() => normalizeSsnLast4("123"), /last 4 digits/);
    assert.throws(() => normalizeSsnLast4("12a4"), /last 4 digits/);
    assert.throws(() => normalizeSsnLast4("0000"), /last 4 digits/);
  });
});

describe("resolveKioskToken", () => {
  test("resolves site info; throws on bad token", async () => {
    const store = makeStore();
    const site = await store.resolveKioskToken(SEED.rawToken);
    assert.equal(site.siteId, SEED.siteId);
    assert.equal(site.siteName, SEED.siteName);
    assert.equal(site.agencyId, AGENCY);
    await assert.rejects(
      () => store.resolveKioskToken("bogus"),
      /Invalid kiosk token/,
    );
  });
});

describe("kiosk token admin", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("generate -> resolve -> revoke; hashes never exposed", async () => {
    const { token, rawToken } = await store.generateKioskToken(SEED.siteId, "Front desk");
    assert.equal(rawToken.length, 64, "32 random bytes as hex");
    assert.ok(!("tokenHash" in token), "sha256 digest never exposed");
    assert.equal(token.siteId, SEED.siteId);
    assert.equal(token.label, "Front desk");
    assert.equal(token.active, true);
    assert.equal(token.revokedAt, null);

    const site = await store.resolveKioskToken(rawToken);
    assert.equal(site.siteId, SEED.siteId);

    const listed = await store.listKioskTokens();
    assert.ok(listed.some((t) => t.id === token.id));

    await store.revokeKioskToken(token.id);
    await assert.rejects(() => store.resolveKioskToken(rawToken), /Invalid kiosk token/);
    const listedAfter = await store.listKioskTokens();
    assert.ok(!listedAfter.some((t) => t.id === token.id));
  });

  test("rotate revokes the old token and issues a new raw token", async () => {
    const { token, rawToken } = await store.generateKioskToken(SEED.siteId, "Lobby");
    const rotated = await store.rotateKioskToken(token.id);
    assert.notEqual(rotated.rawToken, rawToken);
    await assert.rejects(() => store.resolveKioskToken(rawToken), /Invalid kiosk token/);
    const site = await store.resolveKioskToken(rotated.rawToken);
    assert.equal(site.siteId, SEED.siteId);
    await assert.rejects(() => store.rotateKioskToken(token.id), /already revoked/);
  });
});

describe("submitKioskPunch", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("RPC call shape is pinned by buildSubmitKioskPunchParams", () => {
    const params = buildSubmitKioskPunchParams("raw-token", {
      staffId: "staff-1",
      pass: "pass-1",
      kind: "in",
      punchedAt: "2026-09-16T08:00:00.000Z",
      serviceType: "  Community Networking  ",
      individualId: "ind-1",
      attestation: { meal_break_taken: true },
      note: "  hello  ",
      shiftId: "shift-1",
      offline: true,
    });
    assert.deepEqual(params, {
      p_token: "raw-token",
      p_pass: "pass-1",
      p_kind: "in",
      p_punched_at: "2026-09-16T08:00:00.000Z",
      p_service_type: "Community Networking",
      p_individual_id: "ind-1",
      p_attestation: { meal_break_taken: true },
      p_note: "hello",
      p_shift_id: "shift-1",
      p_offline: true,
    });
    // No method travels: verification_method is stamped 'kiosk_pin'
    // server-side; no staff id travels either (the pass names the person).
    assert.ok(!("p_verification_method" in params));
    assert.ok(!("p_staff_id" in params));
    assert.ok(!("p_photo_data_url" in params));
  });

  test("invalid token throws (the RPC raises on a bad token)", async () => {
    const pass = await signInAt(store, new Date().toISOString());
    await assert.rejects(
      () => store.submitKioskPunch("bogus-token", { ...basePunchInput({ punchedAt: new Date().toISOString() }), pass }),
      /Invalid kiosk token/,
    );
  });

  test("a kiosk token alone cannot punch anyone: no pass, or a made-up one, is refused", async () => {
    await assert.rejects(
      () => store.submitKioskPunch(SEED.rawToken, { ...basePunchInput({ punchedAt: new Date().toISOString() }), pass: "" }),
      /not valid. Sign in again/,
    );
    await assert.rejects(
      () => store.submitKioskPunch(SEED.rawToken, { ...basePunchInput({ punchedAt: new Date().toISOString() }), pass: "f".repeat(64) }),
      /not valid. Sign in again/,
    );
  });

  test("the pass names the person: a different staffId in the input is ignored", async () => {
    const at = new Date().toISOString();
    const pass = await signInAt(store, at);
    const punch = await store.submitKioskPunch(SEED.rawToken, { ...basePunchInput({ punchedAt: at, staffId: "someone-else" }), pass });
    assert.equal(punch.staffId, SEED.staffId);
  });

  test("offline: a queued punch keeps its original time and syncs inside its sign-in window", async () => {
    const capturedAt = todayAt(8);
    const pass = await signInAt(store, capturedAt);
    // The connection comes back 40 minutes later; the punch time stays.
    mock.timers.enable({ apis: ["Date"], now: Date.parse(capturedAt) + 40 * 60_000 });
    try {
      const synced = await store.submitKioskPunch(SEED.rawToken, {
        ...basePunchInput({ punchedAt: capturedAt, offline: true }),
        pass,
      });
      assert.equal(synced.punchedAt, capturedAt, "the original timestamp is preserved");
      assert.equal(synced.offline, true);
      // A time outside the sign-in window is refused, even with the pass.
      await assert.rejects(
        () => store.submitKioskPunch(SEED.rawToken, {
          ...basePunchInput({ kind: "out", punchedAt: new Date(Date.parse(capturedAt) + 39 * 60_000).toISOString(), offline: true }),
          pass,
        }),
        /outside its kiosk sign-in/,
      );
    } finally {
      mock.timers.reset();
    }
    // More than 7 days later the queued punch is no longer accepted.
    mock.timers.enable({ apis: ["Date"], now: Date.parse(capturedAt) + 8 * 86_400_000 });
    try {
      await assert.rejects(
        () => store.submitKioskPunch(SEED.rawToken, {
          ...basePunchInput({ kind: "out", punchedAt: new Date(Date.parse(capturedAt) + 5 * 60_000).toISOString(), offline: true }),
          pass,
        }),
        /not valid. Sign in again/,
      );
    } finally {
      mock.timers.reset();
    }
  });

  test("provenance is stamped: kiosk_pin, remote=false, source=kiosk, token site", async () => {
    const punch = await kioskPunch(store, basePunchInput());
    assert.equal(punch.kind, "in");
    assert.equal(punch.verificationMethod, "kiosk_pin");
    assert.equal(punch.remote, false);
    assert.equal(punch.offline, false);
    assert.equal(punch.source, "kiosk");
    assert.equal(punch.siteId, SEED.siteId);
    assert.ok(
      !Object.keys(punch).some((k) => k.toLowerCase().includes("photo")),
      "no photo field on the punch",
    );
  });

  test("a correct pair clocks in and out, with double-clock-in and stray-clock-out guards", async () => {
    const punch = await kioskPunch(store, basePunchInput());
    assert.equal(punch.kind, "in");

    await assert.rejects(
      () => kioskPunch(store, { ...basePunchInput(), punchedAt: todayAt(9) }),
      /already clocked in/i,
    );
    const out = await kioskPunch(store, {
      ...basePunchInput(),
      kind: "out",
      punchedAt: todayAt(12),
    });
    assert.equal(out.kind, "out");
    await assert.rejects(
      () =>
        kioskPunch(store, {
          ...basePunchInput(),
          kind: "out",
          punchedAt: todayAt(13),
        }),
      /No open clock-in to close./,
    );
  });

  test("clock-out with nothing open is rejected", async () => {
    await assert.rejects(
      () =>
        kioskPunch(store, {
          ...basePunchInput(),
          kind: "out",
          punchedAt: todayAt(12),
        }),
      /No open clock-in to close./,
    );
  });

  test("D59: break punches are refused; a transfer still carries EVV fields, never a photo", async () => {
    await kioskPunch(store, {
      ...basePunchInput(),
      punchedAt: todayAt(8),
    });
    // There are no breaks (D59): the store refuses both break kinds in the
    // database's words, even while clocked in.
    for (const kind of ["break_in", "break_out"] as const) {
      await assert.rejects(
        () => kioskPunch(store, { ...basePunchInput(), kind, punchedAt: todayAt(10) }),
        (err: Error) => err.message === NO_BREAK_PUNCH_MESSAGE,
        `${kind} is refused`,
      );
    }
    const transfer = await kioskPunch(store, {
      ...basePunchInput(),
      kind: "transfer",
      punchedAt: todayAt(12),
      offline: true,
      serviceType: "Community Networking",
      note: "Service/individual transfer at kiosk",
    });
    assert.equal(transfer.verificationMethod, "kiosk_pin");
    assert.equal(transfer.remote, false);
    assert.equal(transfer.offline, true);
    assert.equal(transfer.serviceType, "Community Networking");
    assert.ok(
      !Object.keys(transfer).some((k) => k.toLowerCase().includes("photo")),
      "no photo field on the punch",
    );
    const out = await kioskPunch(store, { ...basePunchInput(), kind: "out", punchedAt: todayAt(13) });
    assert.equal(out.kind, "out");
    const pass = await signInAt(store, new Date().toISOString());
    const state = await store.kioskPunchState(SEED.rawToken, pass);
    assert.deepEqual(state.punches.map((p) => p.kind), ["in", "transfer", "out"], "no break punch was written");
  });

  test("D59: a historical open break still closes on clock-out", () => {
    const history = [
      { kind: "in" as const, punchedAt: "2026-12-10T14:00:00.000Z" },
      { kind: "break_in" as const, punchedAt: "2026-12-10T18:00:00.000Z" },
    ];
    const open = kioskStateFromPunches("s1", history);
    assert.equal(open.clockedIn, true);
    assert.equal(open.onBreak, true, "the historical break still reads as open");
    // The kiosk guard lets the clock-out through over the open break...
    assert.doesNotThrow(() => guardKioskPunchState(open, "out"));
    // ...but never a break end, and never a new break.
    assert.throws(() => guardKioskPunchState(open, "break_out"), { message: NO_BREAK_PUNCH_MESSAGE });
    assert.throws(() => guardKioskPunchState(open, "break_in"), { message: NO_BREAK_PUNCH_MESSAGE });
    const closed = kioskStateFromPunches("s1", [
      ...history,
      { kind: "out" as const, punchedAt: "2026-12-10T22:00:00.000Z" },
    ]);
    assert.equal(closed.clockedIn, false);
    assert.equal(closed.onBreak, false, "the clock-out closed the historical break");
    assert.equal(closed.breakSinceIso, null);
  });

  test("listOpenPunches surfaces the open session", async () => {
    await kioskPunch(store, basePunchInput());
    const open = await store.listOpenPunches(SEED.siteId);
    assert.equal(open.length, 1);
    assert.equal(open[0].staffId, SEED.staffId);
    assert.equal(open[0].kind, "in");
    await kioskPunch(store, {
      ...basePunchInput(),
      kind: "out",
      punchedAt: todayAt(17),
    });
    assert.equal((await store.listOpenPunches(SEED.siteId)).length, 0);
  });
});

describe("kiosk punch state (A2: server-confirmed state wins)", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("kioskPunchState returns the signed-in person's open clock-in from the store record", async () => {
    await kioskPunch(store, basePunchInput({ punchedAt: todayAt(8) }));
    const pass = await signInAt(store, new Date().toISOString());
    const state = await store.kioskPunchState(SEED.rawToken, pass);
    assert.equal(state.staffId, SEED.staffId, "the person comes from the pass");
    assert.equal(state.clockedIn, true);
    assert.equal(state.sinceIso, todayAt(8));
    assert.deepEqual(state.punches.map((p) => p.kind), ["in"]);
  });

  test("kioskPunchState needs the kiosk token and a pass issued on it", async () => {
    await assert.rejects(() => store.kioskPunchState(SEED.rawToken, "not-a-pass"), /not valid. Sign in again/);
    const pass = await signInAt(store, new Date().toISOString());
    await assert.rejects(() => store.kioskPunchState("wrong-token", pass), /Invalid kiosk token/);
  });

  test("a second clock-in on top of an open one is refused in plain words naming its start", async () => {
    await kioskPunch(store, basePunchInput({ punchedAt: todayAt(8) }));
    await assert.rejects(
      () => kioskPunch(store, basePunchInput({ punchedAt: todayAt(9) })),
      /^Error: Already clocked in since 8:00\u202fAM — clock out first\.$|^Error: Already clocked in since 8:00 AM — clock out first\.$/,
    );
  });

  test("an overnight shift: the clock-out after midnight closes the evening clock-in", async () => {
    const out = todayAt(6);
    const inAt = new Date(Date.parse(out) - 8 * 3_600_000).toISOString();
    await kioskPunch(store, basePunchInput({ punchedAt: inAt }));
    const closed = await kioskPunch(store, basePunchInput({ kind: "out", punchedAt: out }));
    assert.equal(closed.kind, "out");
  });

  test("kioskStateFromPunches compares instants, not text, and keeps the first in of an open run", () => {
    const state = kioskStateFromPunches("s1", [
      { kind: "in", punchedAt: "2026-12-13T13:00:00.000Z" },
      // The server's spelling of a LATER instant sorts before "...Z" as text.
      { kind: "out", punchedAt: "2026-12-13T14:00:00+00:00" },
      { kind: "in", punchedAt: "2026-12-13T15:00:00.000Z" },
      { kind: "in", punchedAt: "2026-12-13T15:30:00.000Z" },
    ]);
    assert.equal(state.clockedIn, true);
    assert.equal(state.sinceIso, "2026-12-13T15:00:00.000Z");
    const earlier = kioskStateFromPunches("s1", state.punches, "2026-12-13T14:30:00.000Z");
    assert.equal(earlier.clockedIn, false, "as of a backdated time, the later punches don't count");
  });
});

describe("hub.remote_punch grants", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("grant -> has -> list -> revoke -> has (revocation is a soft delete)", async () => {
    // Materialize the kiosk seed (sign-in writes it).
    const signedIn = await store.verifyKioskCredential(SEED.rawToken, NUMBER, SEED.ssnLast4);
    assert.equal(signedIn.ok, true);

    assert.equal(await store.hasRemotePunch(SEED.staffId), false);

    const grant = await store.grantRemotePunch(SEED.staffId, MANAGER);
    assert.equal(grant.staffId, SEED.staffId);
    assert.equal(grant.grantedBy, MANAGER);
    assert.ok(grant.grantedAt);
    // The ID number on this list still comes from the legacy PIN store
    // (hr_clock_credentials, untouched by T262 — named in the PR inventory);
    // the derived credential writes nothing there, so there is none here.
    assert.equal(grant.employeeIdNumber, null);

    assert.equal(await store.hasRemotePunch(SEED.staffId), true);

    const listed = await store.listRemotePunchGrants();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].staffId, SEED.staffId);
    assert.equal(listed[0].grantedBy, MANAGER);

    // Idempotent re-grant: no duplicate row.
    await store.grantRemotePunch(SEED.staffId, MANAGER);
    assert.equal((await store.listRemotePunchGrants()).length, 1);

    await store.revokeRemotePunch(SEED.staffId);
    assert.equal(await store.hasRemotePunch(SEED.staffId), false);
    assert.equal((await store.listRemotePunchGrants()).length, 0);

    // Revoke is a soft delete, not a row delete: a later grant works again.
    await store.grantRemotePunch(SEED.staffId, MANAGER);
    assert.equal(await store.hasRemotePunch(SEED.staffId), true);
  });

  test("grantedBy defaults to the current user", async () => {
    const grant = await store.grantRemotePunch("staff-9");
    assert.equal(grant.grantedBy, MANAGER);
    // No clock credential for this staffer: no ID number to show.
    assert.equal(grant.employeeIdNumber, null);
  });

  test("revoking a staffer with no grant is a no-op", async () => {
    await store.revokeRemotePunch("nobody");
    assert.equal(await store.hasRemotePunch("nobody"), false);
  });
});

describe("hub clockIn/clockOut require the remote-punch grant (local)", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("denied without the grant, allowed with it, denied again after revoke", async () => {
    await assert.rejects(() => store.clockIn(), /house kiosk laptop/);
    await assert.rejects(() => store.clockOut(), /house kiosk laptop/);

    await store.grantRemotePunch(MANAGER, MANAGER);
    const punch = await store.clockIn("from home");
    assert.equal(punch.kind, "in");
    assert.equal(punch.staffId, MANAGER);
    // Hub punches are remote punches (mirrors the server trigger).
    assert.equal(punch.remote, true);
    assert.equal(punch.verificationMethod, "web");
    const out = await store.clockOut();
    assert.equal(out.kind, "out");
    assert.equal(out.remote, true);

    await store.revokeRemotePunch(MANAGER);
    await assert.rejects(() => store.clockIn(), /house kiosk laptop/);
    await assert.rejects(() => store.clockOut(), /house kiosk laptop/);
  });
});

describe("missed-punch reports", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  const reportInput = () => ({
    staffId: SEED.staffId,
    siteId: SEED.siteId,
    workDate: todayStamp(),
    claimedInAt: todayAt(8),
    claimedOutAt: todayAt(16, 30),
    reason: "Kiosk was unplugged during the morning shift.",
  });

  test("report validation: workDate format + at least one claimed time", async () => {
    await assert.rejects(
      () => store.reportMissedPunch({ ...reportInput(), workDate: "tomorrow" }),
      /YYYY-MM-DD/,
    );
    await assert.rejects(
      () =>
        store.reportMissedPunch({
          ...reportInput(),
          claimedInAt: null,
          claimedOutAt: null,
        }),
      /At least one/,
    );
    await assert.rejects(
      () => store.reportMissedPunch({ ...reportInput(), reason: "  " }),
      /reason is required/i,
    );
  });

  test("approve inserts correction punches + correction-ledger entries", async () => {
    const report = await store.reportMissedPunch(reportInput());
    assert.equal(report.status, "pending");
    assert.equal(report.workDate, todayStamp());
    assert.equal(report.reviewedBy, null);

    const decided = await store.decideMissedPunchReport(report.id, true, "Verified");
    assert.equal(decided.status, "approved");
    assert.equal(decided.reviewedBy, MANAGER);
    assert.equal(decided.reviewNote, "Verified");
    assert.ok(decided.reviewedAt);

    const punches = await store.listPunches(
      SEED.staffId,
      `${todayStamp()}T00:00:00`,
      `${todayStamp()}T23:59:59.999`,
    );
    const corrections = punches.filter((p) => p.source === "correction");
    assert.equal(corrections.length, 2);
    assert.deepEqual(
      corrections.map((p) => p.kind).sort(),
      ["in", "out"],
    );

    // Double decision rejected.
    await assert.rejects(
      () => store.decideMissedPunchReport(report.id, true),
      /already been decided/,
    );
  });

  test("deny writes no punches", async () => {
    const report = await store.reportMissedPunch(reportInput());
    const decided = await store.decideMissedPunchReport(report.id, false, "No evidence");
    assert.equal(decided.status, "denied");
    const punches = await store.listPunches(
      SEED.staffId,
      `${todayStamp()}T00:00:00`,
      `${todayStamp()}T23:59:59.999`,
    );
    assert.equal(punches.filter((p) => p.source === "correction").length, 0);
  });

  test("listMissedPunchReports scope filters", async () => {
    await store.reportMissedPunch(reportInput());
    assert.equal((await store.listMissedPunchReports({ status: "pending" })).length, 1);
    assert.equal(
      (await store.listMissedPunchReports({ status: "approved" })).length,
      0,
    );
    assert.equal(
      (await store.listMissedPunchReports({ staffId: "nobody" })).length,
      0,
    );
  });
});

describe("punch rules", () => {
  let store: HrStore;
  beforeEach(() => {
    store = makeStore();
  });

  test("defaults come from DEFAULT_PUNCH_RULES; round trip works", async () => {
    const defaults = await store.getPunchRules();
    assert.equal(defaults.roundingMinutes, DEFAULT_PUNCH_RULES.roundingMinutes);
    assert.equal(defaults.roundingApplies, DEFAULT_PUNCH_RULES.roundingApplies);
    assert.equal(defaults.graceMinutes, DEFAULT_PUNCH_RULES.graceMinutes);
    assert.equal(
      defaults.autoClockoutBufferMinutes,
      DEFAULT_PUNCH_RULES.autoClockoutBufferMinutes,
    );
    assert.equal(
      defaults.autoApprovalScoreThreshold,
      DEFAULT_PUNCH_RULES.autoApprovalScoreThreshold,
    );

    const saved = await store.savePunchRules({
      roundingMinutes: 15,
      graceMinutes: 10,
      autoApprovalScoreThreshold: 80,
    });
    assert.equal(saved.roundingMinutes, 15);
    assert.equal(saved.graceMinutes, 10);
    assert.equal(saved.autoApprovalScoreThreshold, 80);
    assert.equal(saved.updatedBy, MANAGER);
    assert.equal((await store.getPunchRules()).roundingMinutes, 15);
  });

  test("invalid values rejected", async () => {
    await assert.rejects(
      () => store.savePunchRules({ roundingMinutes: 7 }),
      /one of 0, 5, 10, 15/,
    );
    await assert.rejects(
      () => store.savePunchRules({ autoApprovalScoreThreshold: 101 }),
      /between 0 and 100/,
    );
    await assert.rejects(
      () => store.savePunchRules({ graceMinutes: -1 }),
      /non-negative/,
    );
  });
});

describe("suggestKioskShift", () => {
  // The shift below is today's 08:00 to 16:00. Once it has ended it can only
  // be written as a correction, so the clock stays inside it at any run time.
  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: Date.parse(todayAt(9)) });
  });
  afterEach(() => {
    mock.timers.reset();
  });

  test("returns null when nothing is scheduled", async () => {
    const store = makeStore();
    const suggestion = await store.suggestKioskShift(SEED.staffId, SEED.siteId);
    assert.equal(suggestion, null);
  });

  test("keeps the published shift start so a late clock-in can cost a point", async () => {
    const store = makeStore();
    const startsAt = todayAt(8);
    await store.createShift({
      siteId: SEED.siteId,
      staffId: SEED.staffId,
      title: "Day",
      startsAt,
      endsAt: todayAt(16),
      status: "published",
      notes: null,
    });
    const suggestion = await store.suggestKioskShift(SEED.staffId, SEED.siteId);
    assert.equal(suggestion?.shiftLabel, "Day");
    assert.equal(suggestion?.startsAt, startsAt);
  });
});

describe("settled time stays settled, and nobody decides their own", () => {
  // The fixtures below punch at 07:00–12:00 agency time on "today". Against
  // the real clock those punches are still in the future every morning, so a
  // manager punch is refused ("A punch cannot be in the future.") and the
  // suite failed on any tree before noon Central. Pin the clock to a fixed
  // instant late in the agency day — 17:00 CST on 2026-01-14 (23:00Z, the
  // same calendar day in UTC and Central, no DST) — so every fixture is
  // settled past time, whatever hour the suite runs. The product's
  // future-punch rule is unchanged and still applies against this clock.
  const PINNED_NOW = Date.parse("2026-01-14T23:00:00Z");
  let store: HrStore;
  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: PINNED_NOW });
    store = makeStore();
  });
  afterEach(() => {
    mock.timers.reset();
  });

  const period = () => store.createPayPeriod(todayStamp(), todayStamp());
  const staffPunch = async () => {
    const report = await store.reportMissedPunch({
      staffId: SEED.staffId, siteId: SEED.siteId, workDate: todayStamp(),
      claimedInAt: todayAt(8), claimedOutAt: null, reason: "Forgot",
    });
    await store.decideMissedPunchReport(report.id, true);
    const [punch] = await store.listPunches(
      SEED.staffId, `${todayStamp()}T00:00:00`, `${todayStamp()}T23:59:59.999`);
    return punch!;
  };
  const readPunch = async () =>
    (await store.listPunches(SEED.staffId, `${todayStamp()}T00:00:00`, `${todayStamp()}T23:59:59.999`))[0]!;

  test("a listed set of pay periods does not grow when another is created", async () => {
    await period();
    const listed = await store.listPayPeriods();
    const before = listed.length;
    // T457: the next period starts after this one — periods never overlap.
    const tomorrow = new Date(`${todayStamp()}T12:00:00Z`);
    tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const next = tomorrow.toISOString().slice(0, 10);
    await store.createPayPeriod(next, next);
    assert.equal(listed.length, before);
  });

  test("T457: an overlapping pay period is refused, naming the period it overlaps", async () => {
    await period();
    await assert.rejects(() => period(), /These dates overlap the pay period .*\(open\)\. Pay periods can't overlap/);
    assert.equal((await store.listPayPeriods()).length, 1);
  });

  test("an approved correction changes the punch", async () => {
    const punch = await staffPunch();
    const c = await store.requestPunchCorrection(punch.id, {
      requestedKind: "in", requestedAt: todayAt(7, 45), reason: "Kiosk was busy" });
    assert.equal(c.staffId, SEED.staffId);
    await store.decidePunchCorrection(c.id, true);
    assert.equal((await readPunch()).punchedAt, todayAt(7, 45));
    await assert.rejects(() => store.decidePunchCorrection(c.id, false), /already decided/);
  });

  test("approving as-is records the review and leaves the punch", async () => {
    const punch = await staffPunch();
    const c = await store.approvePunchAsIs(punch.id, "Looked right");
    assert.equal(c.status, "approved");
    assert.equal((await readPunch()).punchedAt, todayAt(8));
  });

  test("a locked period refuses corrections, missed punches and submissions until reopened", async () => {
    const punch = await staffPunch();
    const p = await period();
    const c = await store.requestPunchCorrection(punch.id, {
      requestedKind: "in", requestedAt: todayAt(7), reason: "Earlier" });
    // T638: today's period hasn't ended, so locking it needs a stated reason.
    await store.lockPayPeriod(p.id, { overrideReason: "Locking a running period for this test" });
    await assert.rejects(() => store.decidePunchCorrection(c.id, true), /locked/);
    await assert.rejects(() => store.submitTimecard(p.id), /locked/);
    // D64 / T443: a reopen needs a reason.
    await assert.rejects(() => store.reopenPayPeriod(p.id, "  "), /Say why/);
    const reopened = await store.reopenPayPeriod(p.id, "Late correction");
    assert.equal(reopened.status, "open");
    assert.equal(reopened.lockedAt, null);
    assert.equal(reopened.reopenReason, "Late correction");
    await store.decidePunchCorrection(c.id, true);
    assert.equal((await readPunch()).punchedAt, todayAt(7));
  });

  test("an approved timecard is settled (T111), and an exported one is final", async () => {
    // The owner and the reviewer share one bucket: T459, the owner works and
    // submits before anyone decides.
    const shared = installSharedHrBucket(AGENCY, [MANAGER, SEED.staffId]);
    try {
      const reviewer = () => shared.as(MANAGER);
      const p = await reviewer().createPayPeriod(todayStamp(), todayStamp());
      await reviewer().addPunchForStaff({ staffId: SEED.staffId, kind: "in", punchedAt: todayAt(8), reason: "Shift" });
      await reviewer().addPunchForStaff({ staffId: SEED.staffId, kind: "out", punchedAt: todayAt(12), reason: "Shift" });
      // The pinned clock does not switch the future-punch rule off.
      await assert.rejects(
        () => reviewer().addPunchForStaff({ staffId: SEED.staffId, kind: "in", punchedAt: todayAt(18), reason: "Shift" }),
        /A punch cannot be in the future/,
      );
      await assert.rejects(() => reviewer().decideTimecard(p.id, SEED.staffId, "approved"), /hasn't been submitted yet/);
      await shared.as(SEED.staffId).submitTimecard(p.id);
      await reviewer().decideTimecard(p.id, SEED.staffId, "approved");
      await assert.rejects(
        () => reviewer().decideTimecard(p.id, SEED.staffId, "changes_requested", "With a reason"),
        /already approved/,
      );
      // D64: a period is locked before it is exported (the database refuses open → exported).
      await assert.rejects(() => reviewer().markPayPeriodExported(p.id), /Lock the pay period/);
      // T638: today's period hasn't ended, so locking it needs a stated reason.
      await reviewer().lockPayPeriod(p.id, { overrideReason: "Locking a running period for this test" });
      // T638: the manual punches carry no house, so the export names a blank pay rate first.
      await assert.rejects(() => reviewer().markPayPeriodExported(p.id), /blank pay rate/);
      await reviewer().markPayPeriodExported(p.id, { overrideReason: "No rate needed for this test" });
      await assert.rejects(
        () => reviewer().decideTimecard(p.id, SEED.staffId, "changes_requested", "x"),
        /sent to payroll/,
      );
    } finally {
      shared.uninstall();
    }
  });

  test("a reviewer cannot decide their own timecard or missed punch", async () => {
    const p = await period();
    await assert.rejects(() => store.decideTimecard(p.id, MANAGER, "approved"), /your own timecard/);
    const r = await store.reportMissedPunch({
      staffId: MANAGER, siteId: null, workDate: todayStamp(),
      claimedInAt: todayAt(8), claimedOutAt: null, reason: "Mine" });
    await assert.rejects(() => store.decideMissedPunchReport(r.id, true), /your own missed punch/);
  });
});
