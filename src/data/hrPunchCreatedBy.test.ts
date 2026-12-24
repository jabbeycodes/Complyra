/**
 * H-C1 regression (2026-12-06): remote clock-in failed every time with
 *   null value in column "created_by" of relation "hr_punches" violates
 *   not-null constraint
 * because the hub/phone clock-in and clock-out inserts never sent created_by.
 *
 * Every assertion reads the stored row back. A write here can look like it
 * worked while the row did not change, so the write's own response is never
 * the evidence.
 */
import { describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  SupabaseHrStore,
  createHrStore,
  validateManagerPunch,
  NO_BREAK_PUNCH_MESSAGE,
  type HrStore,
} from "./hrStore";
import { rollPayPeriodsForward, PAY_PERIOD_ROLL_MAX_DAYS } from "./hr";
import { todayIso } from "./chart";
import { zonedWallTimeMs } from "./dueItems";

const AGENCY = "agency-hc1";
const STAFF = "staff-hc1";
const MANAGER = "manager-hc1";

type Row = Record<string, unknown>;

const NOT_NULL_CREATED_BY =
  'null value in column "created_by" of relation "hr_punches" violates not-null constraint';

/**
 * In-memory hr_punches that behaves like the real table on the points H-C1
 * is about: created_by is NOT NULL with no default, so an insert without it
 * fails with Postgres's own message. Other tables answer "granted".
 */
function fakeDb(opts: { rpc?: (name: string, args: Row, rows: Row[]) => { data: unknown; error: { message: string } | null } } = {}) {
  const rows: Row[] = [];
  let seq = 0;
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    let pending: Row | null = null;
    let insertError: { message: string } | null = null;
    const chain: Record<string, unknown> = {};
    const result = () => {
      if (table !== "hr_punches") return [{ id: "grant-1" }];
      return rows.filter((r) => filters.every((f) => f(r)));
    };
    chain.select = () => chain;
    chain.order = () => chain;
    chain.is = () => chain;
    chain.eq = (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return chain;
    };
    chain.gte = (col: string, val: string) => {
      filters.push((r) => String(r[col]) >= val);
      return chain;
    };
    chain.lte = (col: string, val: string) => {
      filters.push((r) => String(r[col]) <= val);
      return chain;
    };
    chain.insert = (values: Row) => {
      if (table === "hr_punches") {
        if (values.created_by == null) {
          insertError = { message: NOT_NULL_CREATED_BY };
        } else {
          pending = { ...values, id: `punch-${++seq}`, created_at: new Date().toISOString() };
          rows.push(pending);
        }
      }
      return chain;
    };
    chain.single = async () =>
      insertError ? { data: null, error: insertError } : { data: pending ?? result()[0] ?? null, error: null };
    chain.maybeSingle = async () => ({ data: result()[0] ?? null, error: null });
    chain.then = (ok: (v: unknown) => unknown) =>
      Promise.resolve({ data: result(), error: null }).then(ok);
    return chain;
  };
  const client = {
    from,
    rpc: async (name: string, args: Row) => {
      if (name === "phone_clock_allowed") return { data: true, error: null };
      if (opts.rpc) return opts.rpc(name, args, rows);
      return { data: null, error: { message: `unexpected rpc ${name}` } };
    },
  } as unknown as SupabaseClient;
  return { client, rows };
}

/**
 * A fixed, past Central work day for punch fixtures. It used to be "today",
 * and validateManagerPunch refuses a punch more than a minute in the future,
 * so "today at 07:00 Central" (13:00 UTC) failed every run before 13:00 UTC.
 * A fixed past day passes at any wall-clock time. Same day the hosted
 * fixtures above use.
 */
const FIXTURE_DAY = "2026-12-04";

/** Central wall time on FIXTURE_DAY, as an ISO instant. */
function fixtureAt(hour: number, minute = 0): string {
  return new Date(zonedWallTimeMs(FIXTURE_DAY, hour * 60 + minute, "America/Chicago")).toISOString();
}

describe("hosted clock in/out writes created_by (H-C1)", () => {
  test("the fake refuses a punch without created_by, with the field error verbatim", async () => {
    const { client } = fakeDb();
    const { error } = await (client.from("hr_punches").insert({ staff_id: STAFF }) as unknown as {
      single: () => Promise<{ error: { message: string } | null }>;
    }).single();
    assert.equal(error?.message, NOT_NULL_CREATED_BY);
  });

  test("clock in saves, and the stored row carries created_by = the person clocking in", async () => {
    const { client, rows } = fakeDb();
    const store = new SupabaseHrStore(client, AGENCY, STAFF);
    const punch = await store.clockIn();
    const stored = rows.find((r) => r.id === punch.id);
    assert.ok(stored, "the punch row exists");
    assert.equal(stored!.created_by, STAFF);
    assert.equal(stored!.staff_id, STAFF);
    assert.equal(stored!.kind, "in");
    // Read back through the store's own read path too.
    const readBack = await store.listPunches(STAFF, "0000", "9999");
    assert.equal(readBack.length, 1);
    assert.equal(readBack[0].createdBy, STAFF);
  });

  test("clock out saves, and the stored row carries created_by", async () => {
    const { client, rows } = fakeDb();
    const store = new SupabaseHrStore(client, AGENCY, STAFF);
    await store.clockIn();
    const out = await store.clockOut();
    const stored = rows.find((r) => r.id === out.id);
    assert.equal(stored?.kind, "out");
    assert.equal(stored?.created_by, STAFF);
    assert.ok(rows.every((r) => r.created_by === STAFF), "no punch row is missing created_by");
  });
});

describe("hosted manager add/edit punch reads the row back (H-C1)", () => {
  test("add: returns the stored row, not the function's reply", async () => {
    const { client, rows } = fakeDb({
      rpc: (name, args, table) => {
        assert.equal(name, "add_punch_for_staff");
        const row = {
          id: "punch-added",
          agency_id: AGENCY,
          staff_id: args.p_staff_id,
          kind: args.p_kind,
          punched_at: args.p_punched_at,
          source: "manager",
          created_by: MANAGER,
        };
        table.push(row);
        // A stale reply: the caller must not trust it.
        return { data: { id: "punch-added", created_by: null }, error: null };
      },
    });
    const store = new SupabaseHrStore(client, AGENCY, MANAGER);
    const punch = await store.addPunchForStaff({
      staffId: STAFF,
      kind: "in",
      punchedAt: "2026-12-04T14:00:00.000Z",
      reason: "Kiosk was down",
    });
    assert.equal(punch.createdBy, MANAGER);
    assert.equal(rows.find((r) => r.id === "punch-added")?.created_by, MANAGER);
  });

  test("edit: a reply of success with an unchanged row is reported as a failure", async () => {
    const { client, rows } = fakeDb({
      rpc: (_name, args) => ({ data: { id: args.p_punch_id }, error: null }),
    });
    rows.push({
      id: "punch-1",
      agency_id: AGENCY,
      staff_id: STAFF,
      kind: "in",
      punched_at: "2026-12-04T14:00:00.000Z",
      created_by: STAFF,
    });
    const store = new SupabaseHrStore(client, AGENCY, MANAGER);
    await assert.rejects(
      () =>
        store.editPunch("punch-1", {
          kind: "in",
          punchedAt: "2026-12-04T13:30:00.000Z",
          reason: "Arrived earlier",
        }),
      /did not change/,
    );
  });
});

describe("local store mirrors the database stamps (H-C1)", () => {
  async function staffStore(): Promise<HrStore> {
    const store = createHrStore({ agencyId: AGENCY, userId: STAFF });
    await store.grantRemotePunch(STAFF, MANAGER);
    return store;
  }

  test("clock in/out rows carry created_by on read-back", async () => {
    const store = await staffStore();
    await store.clockIn();
    await store.clockOut();
    const stored = await store.listPunches(STAFF, "0000", "9999");
    assert.equal(stored.length, 2);
    assert.ok(stored.every((p) => p.createdBy === STAFF));
  });

  test("a kiosk punch is created by the verified staff member, not the signed-in device user", async () => {
    const seed = {
      rawToken: "hc1-token",
      siteId: "site-hc1",
      siteName: "Test Home",
      staffId: STAFF,
      displayName: "Test Staffer",
      employeeNumber: 1001,
      ssnLast4: "1357",
    };
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER, kioskTestSeed: seed });
    // T262: sign in with employee number + last 4 at the punch time, then
    // punch with that sign-in's clock pass.
    mock.timers.enable({ apis: ["Date"], now: Date.parse(fixtureAt(8)) });
    let punch;
    try {
      const signedIn = await store.verifyKioskCredential(seed.rawToken, "1001", seed.ssnLast4);
      punch = await store.submitKioskPunch(seed.rawToken, {
        staffId: STAFF,
        pass: String(signedIn.pass),
        kind: "in",
        punchedAt: fixtureAt(8),
        offline: false,
      });
    } finally {
      mock.timers.reset();
    }
    const [stored] = (await store.listPunches(STAFF, "0000", "9999")).filter((p) => p.id === punch.id);
    assert.equal(stored.createdBy, STAFF);
  });

  test("a manager adds a punch: stored with created_by = manager and a correction-ledger entry", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER });
    const added = await store.addPunchForStaff({
      staffId: STAFF,
      kind: "out",
      punchedAt: fixtureAt(7),
      reason: "Forgot to clock out",
    });
    const [stored] = (await store.listPunches(STAFF, "0000", "9999")).filter((p) => p.id === added.id);
    assert.equal(stored.createdBy, MANAGER);
    assert.equal(stored.source, "manager");
    const ledger = await store.listPunchCorrections({ staffId: STAFF });
    assert.equal(ledger.length, 1);
    assert.equal(ledger[0].status, "approved");
    assert.equal(ledger[0].reviewedBy, MANAGER);
  });

  test("a manager edits a punch: edited_by/edited_at stamped, created_by unchanged", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER });
    const added = await store.addPunchForStaff({
      staffId: STAFF,
      kind: "in",
      punchedAt: fixtureAt(7),
      reason: "Kiosk was down",
    });
    await store.editPunch(added.id, { kind: "in", punchedAt: fixtureAt(6, 45), reason: "Shift log says 6:45" });
    const [stored] = (await store.listPunches(STAFF, "0000", "9999")).filter((p) => p.id === added.id);
    assert.equal(Date.parse(stored.punchedAt), Date.parse(fixtureAt(6, 45)));
    assert.equal(stored.editedBy, MANAGER);
    assert.ok(stored.editedAt);
    assert.equal(stored.createdBy, MANAGER);
  });

  test("D59: a manager cannot add a break or turn a punch into one", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER });
    await assert.rejects(
      () => store.addPunchForStaff({ staffId: STAFF, kind: "break_in", punchedAt: fixtureAt(9), reason: "Lunch" }),
      { message: NO_BREAK_PUNCH_MESSAGE },
    );
    const added = await store.addPunchForStaff({
      staffId: STAFF,
      kind: "in",
      punchedAt: fixtureAt(7),
      reason: "Kiosk was down",
    });
    await assert.rejects(
      () => store.editPunch(added.id, { kind: "break_out", punchedAt: fixtureAt(7), reason: "Make it a break" }),
      { message: NO_BREAK_PUNCH_MESSAGE },
    );
    const stored = await store.listPunches(STAFF, "0000", "9999");
    assert.deepEqual(stored.map((p) => p.kind), ["in"], "no break punch was written");
  });

  test("nobody adds or edits their own time", async () => {
    const store = createHrStore({ agencyId: AGENCY, userId: MANAGER });
    await assert.rejects(
      () => store.addPunchForStaff({ staffId: MANAGER, kind: "in", punchedAt: fixtureAt(7), reason: "x" }),
      /your own time/,
    );
  });

  test("an approved missed-punch report writes a punch created by the deciding manager", async () => {
    // Local buckets are per user, so file and decide in the manager's store
    // under the staffer's id (the hosted path is one shared table).
    const manager = createHrStore({ agencyId: AGENCY, userId: MANAGER });
    const report = await manager.reportMissedPunch({
      staffId: STAFF,
      workDate: FIXTURE_DAY,
      claimedInAt: fixtureAt(6),
      reason: "Kiosk was down",
    });
    await manager.decideMissedPunchReport(report.id, true);
    const stored = await manager.listPunches(STAFF, "0000", "9999");
    assert.equal(stored.length, 1);
    assert.equal(stored[0].createdBy, MANAGER);
  });

  test("a punch after the last pay period opens the next period, same length", async () => {
    const store = await staffStore();
    const today = todayIso();
    const day = (offset: number) => {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() + offset);
      return d.toISOString().slice(0, 10);
    };
    // The only period ended yesterday: today's punch has no card yet.
    await store.createPayPeriod(day(-14), day(-1));
    await store.clockIn();
    const periods = await store.listPayPeriods();
    assert.equal(periods.length, 2);
    const rolled = periods.find((p) => p.startsOn === today);
    assert.ok(rolled, "a period now starts today");
    assert.equal(rolled!.endsOn, day(13));
    assert.equal(rolled!.status, "open");
  });
});

describe("rollPayPeriodsForward (same rule as private.roll_hr_pay_period_forward)", () => {
  const biweekly = [{ startsOn: "2026-11-20", endsOn: "2026-12-03" }];

  test("the day after the last period opens one period of the same length", () => {
    assert.deepEqual(
      rollPayPeriodsForward(biweekly, "2026-12-04").map((p) => [p.startsOn, p.endsOn, p.status]),
      [["2026-12-04", "2026-12-17", "open"]],
    );
  });

  test("a later day opens every period up to it, back to back", () => {
    assert.deepEqual(
      rollPayPeriodsForward(biweekly, "2026-12-20").map((p) => [p.startsOn, p.endsOn]),
      [
        ["2026-12-04", "2026-12-17"],
        ["2026-12-18", "2026-12-31"],
      ],
    );
  });

  test("rolls from the latest period, whatever order they come in", () => {
    const periods = [
      { startsOn: "2026-12-01", endsOn: "2026-12-07" },
      { startsOn: "2026-11-24", endsOn: "2026-11-30" },
    ];
    assert.deepEqual(
      rollPayPeriodsForward(periods, "2026-12-08").map((p) => [p.startsOn, p.endsOn]),
      [["2026-12-08", "2026-12-14"]],
    );
  });

  test("nothing to do: no periods, a covered day, an earlier day, or a bad clock", () => {
    assert.deepEqual(rollPayPeriodsForward([], "2026-12-04"), []);
    assert.deepEqual(rollPayPeriodsForward(biweekly, "2026-12-03"), []);
    assert.deepEqual(rollPayPeriodsForward(biweekly, "2026-11-01"), []);
    const tooFar = new Date(Date.parse("2026-12-03T00:00:00Z") + (PAY_PERIOD_ROLL_MAX_DAYS + 1) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    assert.deepEqual(rollPayPeriodsForward(biweekly, tooFar), []);
    assert.deepEqual(rollPayPeriodsForward(biweekly, "not-a-date"), []);
  });
});

describe("validateManagerPunch", () => {
  test("needs a known kind, a real past time and a reason", () => {
    const ok = { kind: "in", punchedAt: "2026-12-04T14:00:00Z", reason: "Kiosk down" };
    assert.doesNotThrow(() => validateManagerPunch(ok));
    assert.throws(() => validateManagerPunch({ ...ok, kind: "transfer" }), /Pick clock in/);
    assert.throws(() => validateManagerPunch({ ...ok, punchedAt: "" }), /Pick the punch time/);
    assert.throws(
      () => validateManagerPunch({ ...ok, punchedAt: new Date(Date.now() + 3_600_000).toISOString() }),
      /future/,
    );
    assert.throws(() => validateManagerPunch({ ...ok, reason: "  " }), /Add a reason/);
  });

  test("D59: no new break punches; a historical break's time can be fixed with its kind unchanged", () => {
    const ok = { kind: "in", punchedAt: "2026-12-04T14:00:00Z", reason: "Kiosk down" };
    for (const kind of ["break_in", "break_out"]) {
      assert.throws(() => validateManagerPunch({ ...ok, kind }), { message: NO_BREAK_PUNCH_MESSAGE },
        `adding ${kind} is refused`);
      assert.throws(() => validateManagerPunch({ ...ok, kind }, "in"), { message: NO_BREAK_PUNCH_MESSAGE },
        `turning a clock-in into ${kind} is refused`);
      assert.doesNotThrow(() => validateManagerPunch({ ...ok, kind }, kind),
        `a historical ${kind} keeps its kind while its time is corrected`);
    }
    assert.throws(() => validateManagerPunch({ ...ok, kind: "break_out" }, "break_in"),
      { message: NO_BREAK_PUNCH_MESSAGE }, "a break start cannot become a break end");
    assert.doesNotThrow(() => validateManagerPunch({ ...ok, kind: "out" }, "break_in"),
      "a historical break may be corrected into a clock-out");
  });
});
