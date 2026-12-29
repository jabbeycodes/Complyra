/**
 * The hosted half of payroll close and leave carryover: what the app really
 * sends, and what it does with a refusal. The rules live in the database and
 * are tested there (t638_payroll_close_check.sql, leave_carryover_run.sql);
 * the screens are tested on the demo store. This covers the join between them.
 * The real supabase-js client runs; only the network is replaced.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { SupabaseHrStore } from "./hrStore";

type Sent = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown> };

function hosted(answer: { status?: number; body: unknown }) {
  const sent: Sent[] = [];
  const client = createClient("https://example.invalid", "anon", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        sent.push({
          method: init?.method ?? "GET",
          path: url.pathname.replace("/rest/v1/", ""),
          query: url.searchParams,
          body: init?.body ? JSON.parse(String(init.body)) : {},
        });
        return new Response(JSON.stringify(answer.body), {
          status: answer.status ?? 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  });
  return { sent, store: new SupabaseHrStore(client, "agency-h", "hr-h") };
}

const migration = (name: string) => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const CLOSE_SQL = migration("20261222010000_t638_t639_payroll_close_check.sql");
const CARRY_SQL = migration("20261224140000_leave_carryover_run.sql");

/** Argument names a database function declares; PostgREST matches a call on exactly these. */
function sqlArgs(sql: string, fn: string): string[] {
  const args = sql.match(new RegExp(`create or replace function public\\.${fn}\\(([^)]*)\\)`))?.[1];
  assert.ok(args, `${fn} is in the migration`);
  return args.split(",").map((a) => a.trim().split(/\s+/)[0]).sort();
}

const PERIOD = { id: "p1", agency_id: "agency-h", starts_on: "2026-12-10", ends_on: "2026-12-23", status: "locked" };
const refusal = (message: string) => ({ status: 400, body: { code: "P0001", message, details: null, hint: null } });

describe("hosted payroll close", () => {
  test("the check asks for the period and step, and reads each item", async () => {
    const { sent, store } = hosted({
      body: [{ code: "submitted_not_approved", staff_id: "s1", message: "Staff One: submitted, not approved." }],
    });
    assert.deepEqual(await store.checkPayPeriodClose("p1", "lock"), [
      { code: "submitted_not_approved", staffId: "s1", message: "Staff One: submitted, not approved." },
    ]);
    assert.equal(sent[0].path, "rpc/pay_period_close_check");
    assert.deepEqual(sent[0].body, { p_period_id: "p1", p_stage: "lock" });
    assert.deepEqual(Object.keys(sent[0].body).sort(), sqlArgs(CLOSE_SQL, "pay_period_close_check"));
  });

  test("lock and export send the reason and the exact list that was reviewed, for this agency's period only", async () => {
    for (const [step, status] of [["lockPayPeriod", "locked"], ["markPayPeriodExported", "exported"]] as const) {
      const { sent, store } = hosted({ body: { ...PERIOD, status } });
      const saved = await store[step]("p1", { overrideReason: "  Payroll is due today.  ", reviewedBlockers: ["one", "two"] });
      assert.equal(saved.status, status);
      assert.equal(sent.length, 1);
      assert.equal(sent[0].method, "PATCH");
      assert.equal(sent[0].path, "hr_pay_periods");
      assert.equal(sent[0].query.get("id"), "eq.p1");
      assert.equal(sent[0].query.get("agency_id"), "eq.agency-h");
      assert.deepEqual(sent[0].body, {
        status,
        close_override_note: "Payroll is due today.",
        close_reviewed_blockers: ["one", "two"],
      });
      for (const column of ["close_override_note", "close_reviewed_blockers"]) {
        assert.match(CLOSE_SQL, new RegExp(`add column if not exists ${column}\\b`));
      }
    }
  });

  test("a lock with nothing typed sends no reason, and the database's refusal reaches the person", async () => {
    const why = "This pay period isn't ready to lock. Say why you are going ahead anyway, or fix these first: Staff One: submitted, not approved.";
    assert.ok(CLOSE_SQL.includes("'% Say why you are going ahead anyway, or fix these first: %'"));
    assert.ok(CLOSE_SQL.includes("'This pay period isn''t ready to lock.'"));
    const { sent, store } = hosted(refusal(why));
    await assert.rejects(store.lockPayPeriod("p1", { overrideReason: "   ", reviewedBlockers: ["one"] }), (e: Error) => e.message.includes(why));
    assert.ok(!("close_override_note" in sent[0].body));
  });
});

describe("hosted leave carryover", () => {
  const LINE = {
    staffId: "s1", staffName: "Staff One", leaveType: "pto", startsOn: "2027-01-01",
    balance: 60, carried: 40, forfeited: 20, balanceAfter: 40,
  };

  test("HR's run sends back the fingerprint of the list they were shown", async () => {
    const preview = { basis: "calendar_year", year: 2027, run: null, canRun: true, fingerprint: "f-1", lines: [LINE] };
    const list = hosted({ body: preview });
    const shown = await list.store.previewLeaveCarryover("calendar_year", 2027);
    assert.deepEqual(shown, preview);
    assert.equal(list.sent[0].path, "rpc/preview_leave_carryover");
    assert.deepEqual(list.sent[0].body, { p_agency_id: "agency-h", p_basis: "calendar_year", p_year: 2027 });
    assert.deepEqual(Object.keys(list.sent[0].body).sort(), sqlArgs(CARRY_SQL, "preview_leave_carryover"));

    const run = hosted({ body: { people: 1, carriedHours: 40, forfeitedHours: 20, ranAt: "2027-01-02T15:00:00Z", ranBy: "HR One" } });
    assert.equal((await run.store.runLeaveCarryover("calendar_year", 2027, shown.fingerprint)).forfeitedHours, 20);
    assert.equal(run.sent[0].path, "rpc/run_leave_carryover");
    assert.deepEqual(run.sent[0].body, { p_agency_id: "agency-h", p_basis: "calendar_year", p_year: 2027, p_fingerprint: "f-1" });
    assert.deepEqual(Object.keys(run.sent[0].body).sort(), sqlArgs(CARRY_SQL, "run_leave_carryover"));
  });

  test("the database answers with the names the card reads", () => {
    const answer = CARRY_SQL.slice(CARRY_SQL.indexOf("function public.preview_leave_carryover("), CARRY_SQL.indexOf("function public.run_leave_carryover("));
    for (const key of [...Object.keys(LINE), "basis", "year", "run", "canRun", "fingerprint", "lines"]) {
      assert.ok(answer.includes(`'${key}',`), key);
    }
  });

  test("a second run, or a list that has changed, is refused in the database's words", async () => {
    for (const why of [
      "The 2027 carryover has already been run. It can only be run once.",
      "Leave balances changed since you opened this list. Check the new list, then try again.",
    ]) {
      assert.ok(CARRY_SQL.includes(why.replace("2027", "%")), "the migration's own sentence");
      await assert.rejects(hosted(refusal(why)).store.runLeaveCarryover("calendar_year", 2027, "old"), (e: Error) => e.message.includes(why));
    }
  });
});
