/**
 * T261 (Joshua, 2026-12-13): the payroll export's employee_id column carries
 * each person's EMPLOYEE NUMBER (100+, unique within the agency), never the
 * internal UUID. Covers the CSV, export-time assignment (persisted and used),
 * and the edit path's refusals: a seat without hub.manage_pay_settings, and a
 * duplicate number, both with plain messages and never backend text.
 *
 * Database-side rules (uniqueness, backfill order, never-reused, the RPC
 * permission checks, Activity) are proven in
 * supabase/tests/staff_employee_numbers.sql.
 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  EMPLOYEE_NUMBER_RANGE_MESSAGE,
  buildPayrollCsvExport,
  employeeNumberTakenMessage,
  normalizeEmployeeNumber,
  resolvePayrollEmployeeNumbers,
  type PayrollRow,
} from "./hr";
import { SupabaseHrStore, createHrStore } from "./hrStore";
import { payrollRowsForStaff } from "./payrollSites";

const AGENCY = "agency-t261";
const DANA = "5b0c8f3e-2a51-4d7e-9c11-0d6a1f4e7b21";
const ELI = "8e7d6c5b-4a39-4281-9706-f5e4d3c2b1a0";
const PERIOD = { startsOn: "2026-11-29", endsOn: "2026-12-12" };

function row(overrides: Partial<PayrollRow> = {}): PayrollRow {
  return {
    employeeId: DANA,
    employeeNumber: 104,
    employeeEmail: "dana@example.com",
    employeeName: "Dana First",
    periodStart: PERIOD.startsOn,
    periodEnd: PERIOD.endsOn,
    regularHours: 40,
    overtimeHours: 0,
    ptoHours: 0,
    sickHours: 0,
    vacationHours: 0,
    bereavementHours: 0,
    totalHours: 40,
    ...overrides,
  };
}

function rowsFor(staffId: string, employeeNumber: number, name: string): PayrollRow[] {
  return payrollRowsForStaff({
    employeeId: staffId,
    employeeNumber,
    employeeEmail: `${name.toLowerCase()}@example.com`,
    employeeName: name,
    period: PERIOD,
    summary: { regularMinutes: 600, overtimeMinutes: 0, totalMinutes: 600 },
    siteHours: null,
    leave: { pto: 0, sick: 0, vacation: 0, bereavement: 0 },
    rates: [],
    siteName: () => "",
  });
}

describe("T261: the payroll CSV writes the employee number", () => {
  test("employee_id is the employee number, never the UUID", () => {
    const csv = buildPayrollCsvExport([row()]);
    const [header, line] = csv.split("\n");
    assert.ok(header.startsWith("employee_id,"), header);
    assert.equal(line.split(",")[0], "104");
    assert.ok(!csv.includes(DANA), "the internal UUID never reaches the file");
  });

  test("the D53 columns and the rest of the row are unchanged", () => {
    const csv = buildPayrollCsvExport([
      row({ siteId: "site-maple", siteName: "Maple House", payRate: "17.5" }),
    ]);
    assert.equal(
      csv.split("\n")[1],
      "104,dana@example.com,Dana First,2026-11-29,2026-12-12,40,0,0,0,0,0,40,site-maple,Maple House,17.50",
    );
  });

  test("a row without a valid employee number stops the export (no blank, no UUID)", () => {
    for (const bad of [undefined, null, 0, 99, 104.5, Number.NaN]) {
      assert.throws(
        () => buildPayrollCsvExport([row({ employeeNumber: bad as unknown as number })]),
        /has no employee number, so the payroll file was not created/,
        String(bad),
      );
    }
  });

  test("every per-site row of one person carries that person's number", () => {
    const rows = payrollRowsForStaff({
      employeeId: DANA,
      employeeNumber: 117,
      employeeEmail: "dana@example.com",
      employeeName: "Dana First",
      period: PERIOD,
      summary: { regularMinutes: 2700, overtimeMinutes: 300, totalMinutes: 3000 },
      siteHours: [
        { siteId: "maple", regularMinutes: 1800, overtimeMinutes: 0, totalMinutes: 1800 },
        { siteId: "oak", regularMinutes: 900, overtimeMinutes: 300, totalMinutes: 1200 },
      ],
      leave: { pto: 0, sick: 0, vacation: 0, bereavement: 0 },
      rates: [{ staffId: DANA, siteId: "maple", hourlyRate: "17.50" }],
      siteName: (id) => id,
    });
    const lines = buildPayrollCsvExport(rows).split("\n").slice(1);
    assert.equal(lines.length, 2);
    for (const l of lines) assert.equal(l.split(",")[0], "117");
    // The rate is still looked up by the internal id (D53 unchanged).
    assert.ok(lines[0].endsWith(",maple,maple,17.50"), lines[0]);
  });
});

describe("T261: employee number validation", () => {
  test("accepts a whole number from 100 up", () => {
    assert.equal(normalizeEmployeeNumber(" 104 "), 104);
    assert.equal(normalizeEmployeeNumber(100), 100);
  });

  test("refuses anything else with a plain message", () => {
    for (const bad of ["99", "0", "", "abc", "100.5", "-100", "1e3", "1234567890"]) {
      assert.throws(() => normalizeEmployeeNumber(bad), { message: EMPLOYEE_NUMBER_RANGE_MESSAGE }, bad);
    }
  });
});

describe("T261: export-time assignment (local store)", () => {
  test("a person with no number is given the next one, it is persisted, and the export uses it", async () => {
    const store = createHrStore({ agencyId: `${AGENCY}-local-1`, userId: "user-hr" });
    await store.setEmployeeNumber(DANA, 100);
    assert.deepEqual(
      (await store.listEmployeeNumbers()).map((n) => [n.staffId, n.employeeNumber]),
      [[DANA, 100]],
    );

    const numbers = await resolvePayrollEmployeeNumbers(store, [DANA, ELI]);
    assert.equal(numbers.get(DANA), 100);
    assert.equal(numbers.get(ELI), 101, "Eli had none: the next number is assigned");

    // Persisted: a later read (and a later export) sees the same number.
    const stored = await store.listEmployeeNumbers();
    assert.deepEqual(
      stored.map((n) => [n.staffId, n.employeeNumber]),
      [[DANA, 100], [ELI, 101]],
    );
    const again = await resolvePayrollEmployeeNumbers(store, [ELI]);
    assert.equal(again.get(ELI), 101, "re-exporting never renumbers");

    const csv = buildPayrollCsvExport(rowsFor(ELI, numbers.get(ELI) as number, "Eli"));
    assert.equal(csv.split("\n")[1].split(",")[0], "101");
  });

  test("a duplicate edit is refused with the friendly message, and numbers are never reused", async () => {
    const store = createHrStore({ agencyId: `${AGENCY}-local-2`, userId: "user-hr" });
    await store.setEmployeeNumber(DANA, 100);
    await store.setEmployeeNumber(ELI, 101);
    await assert.rejects(store.setEmployeeNumber(ELI, "100"), {
      message: employeeNumberTakenMessage(100),
    });
    // Dana moves to 200; her old 100 still cannot go to Eli.
    await store.setEmployeeNumber(DANA, 200);
    await assert.rejects(store.setEmployeeNumber(ELI, 100), { message: employeeNumberTakenMessage(100) });
    // The next automatic number is past the highest ever issued.
    const next = await store.ensureEmployeeNumbers(["new-person"]);
    assert.deepEqual(next, [{ staffId: "new-person", employeeNumber: 201 }]);
  });

  test("a bad value is refused before anything is written", async () => {
    const store = createHrStore({ agencyId: `${AGENCY}-local-3`, userId: "user-hr" });
    await assert.rejects(store.setEmployeeNumber(DANA, "42"), { message: EMPLOYEE_NUMBER_RANGE_MESSAGE });
    assert.deepEqual(await store.listEmployeeNumbers(), []);
  });

  test("the export stops when a number cannot be assigned", async () => {
    await assert.rejects(
      resolvePayrollEmployeeNumbers(
        { listEmployeeNumbers: async () => [], ensureEmployeeNumbers: async () => [] },
        [DANA],
      ),
      /Nothing was exported/,
    );
  });
});

/* ------------------------------------------------------------------------ */
/* Hosted store against a fake Supabase client                               */
/* ------------------------------------------------------------------------ */

type Row = Record<string, unknown>;
type RpcResult = { data: unknown; error: { message: string; code?: string } | null };

function fakeClient(opts: {
  rows: Row[];
  rpc: (name: string, args: Row) => RpcResult;
}) {
  const calls: { name: string; args: Row }[] = [];
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = [];
    const chain: Record<string, unknown> = {};
    const result = () =>
      table === "hr_staff_employee_numbers" ? opts.rows.filter((r) => filters.every((f) => f(r))) : [];
    chain.select = () => chain;
    chain.order = () => chain;
    chain.eq = (col: string, val: unknown) => {
      filters.push((r) => r[col] === val);
      return chain;
    };
    chain.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: result(), error: null }).then(ok);
    return chain;
  };
  const client = {
    from,
    rpc: async (name: string, args: Row) => {
      calls.push({ name, args });
      return opts.rpc(name, args);
    },
  };
  return { client: client as unknown as SupabaseClient, calls };
}

describe("T261: hosted store", () => {
  test("export-time assignment asks the server only for the missing person, and uses the persisted number", async () => {
    const rows: Row[] = [
      { agency_id: AGENCY, staff_id: DANA, employee_number: 100, updated_by: null, updated_at: "2026-12-13T00:00:00Z" },
    ];
    const { client, calls } = fakeClient({
      rows,
      rpc: (name, args) => {
        assert.equal(name, "ensure_staff_employee_numbers");
        // The server persists the new number, then answers with it.
        rows.push({ agency_id: AGENCY, staff_id: ELI, employee_number: 105, updated_by: "user-hr", updated_at: "x" });
        const ids = args.p_staff_ids as string[];
        return {
          data: rows.filter((r) => ids.includes(String(r.staff_id))).map((r) => ({
            staff_id: r.staff_id,
            employee_number: r.employee_number,
          })),
          error: null,
        };
      },
    });
    const store = new SupabaseHrStore(client, AGENCY, "user-hr");
    const numbers = await resolvePayrollEmployeeNumbers(store, [DANA, ELI]);
    assert.deepEqual(calls, [
      { name: "ensure_staff_employee_numbers", args: { p_agency_id: AGENCY, p_staff_ids: [ELI] } },
    ]);
    assert.equal(numbers.get(ELI), 105);
    assert.ok((await store.listEmployeeNumbers()).some((n) => n.staffId === ELI && n.employeeNumber === 105));
    const csv = buildPayrollCsvExport([...rowsFor(DANA, numbers.get(DANA) as number, "Dana"), ...rowsFor(ELI, numbers.get(ELI) as number, "Eli")]);
    assert.deepEqual(csv.split("\n").slice(1).map((l) => l.split(",")[0]), ["100", "105"]);
    assert.ok(!csv.includes(ELI) && !csv.includes(DANA));
  });

  test("when everyone already has a number, the export makes no write", async () => {
    const { client, calls } = fakeClient({
      rows: [{ agency_id: AGENCY, staff_id: DANA, employee_number: 100, updated_by: null, updated_at: "x" }],
      rpc: () => ({ data: null, error: { message: "should not be called" } }),
    });
    const numbers = await resolvePayrollEmployeeNumbers(new SupabaseHrStore(client, AGENCY, "user-hr"), [DANA]);
    assert.equal(numbers.get(DANA), 100);
    assert.equal(calls.length, 0);
  });

  test("an edit by a seat without hub.manage_pay_settings is refused in plain words", async () => {
    const backend = "permission denied: You don't have permission to change employee numbers. (P0001 42501 detail)";
    const { client } = fakeClient({
      rows: [],
      rpc: () => ({ data: null, error: { code: "42501", message: backend } }),
    });
    const store = new SupabaseHrStore(client, AGENCY, "user-dsp");
    await assert.rejects(store.setEmployeeNumber(DANA, "150"), (err: Error) => {
      assert.equal(err.message, "You don't have permission to change employee numbers.");
      return true;
    });
  });

  test("a duplicate-number edit is rejected with the friendly message, never backend text", async () => {
    const backend =
      'duplicate key value violates unique constraint "hr_staff_employee_numbers_unique_number"';
    const { client } = fakeClient({
      rows: [],
      rpc: () => ({ data: null, error: { code: "23505", message: backend } }),
    });
    const store = new SupabaseHrStore(client, AGENCY, "user-hr");
    await assert.rejects(store.setEmployeeNumber(ELI, 100), (err: Error) => {
      assert.equal(err.message, employeeNumberTakenMessage(100));
      assert.ok(!err.message.includes("constraint"));
      return true;
    });
  });

  test("an out-of-range value never reaches the server", async () => {
    const { client, calls } = fakeClient({ rows: [], rpc: () => ({ data: null, error: null }) });
    const store = new SupabaseHrStore(client, AGENCY, "user-hr");
    await assert.rejects(store.setEmployeeNumber(ELI, "99"), { message: EMPLOYEE_NUMBER_RANGE_MESSAGE });
    assert.equal(calls.length, 0);
  });

  test("a successful edit returns the stored row", async () => {
    const { client, calls } = fakeClient({
      rows: [],
      rpc: () => ({
        data: { agency_id: AGENCY, staff_id: ELI, employee_number: 250, updated_by: "user-hr", updated_at: "x" },
        error: null,
      }),
    });
    const saved = await new SupabaseHrStore(client, AGENCY, "user-hr").setEmployeeNumber(ELI, " 250 ");
    assert.equal(saved.employeeNumber, 250);
    assert.deepEqual(calls[0], {
      name: "set_staff_employee_number",
      args: { p_agency_id: AGENCY, p_staff_id: ELI, p_employee_number: 250 },
    });
  });

  test("an export by a seat without payroll access is refused in plain words", async () => {
    const { client } = fakeClient({
      rows: [],
      rpc: () => ({ data: null, error: { code: "42501", message: "raw backend" } }),
    });
    await assert.rejects(
      resolvePayrollEmployeeNumbers(new SupabaseHrStore(client, AGENCY, "user-dsp"), [DANA]),
      { message: "You don't have permission to export payroll." },
    );
  });
});
