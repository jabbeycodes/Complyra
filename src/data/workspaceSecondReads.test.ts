/**
 * Supabase egress, follow-on to #718: checklist setup runs on every workspace
 * load, and six tables are read a second time in case it added rows.
 *
 * The real HostedApi and the real Supabase client run here; only the network
 * is a stand-in. It keeps rows the way the hosted tables do (unique keys,
 * "ignore duplicates" inserts) and records every request.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/workspaceSecondReads.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

type Row = Record<string, unknown>;

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AT = "2026-12-20T15:04:05+00:00";
const AGENCY = uuid(1);
const ADMIN = uuid(10);
const DSP = uuid(11);
const SITE = uuid(20);
const [PERSON, OTHER_PERSON] = [30, 31].map(uuid);

/** The tables setup can add to, with the key each keeps unique. */
const SETUP_TABLES: Record<string, string[]> = {
  clinical_renewals: ["individual_id", "kind"],
  training_checklists: ["individual_id", "staff_user_id"],
  equipment_month_logs: ["equipment_id", "month_key"],
  emergency_drills: ["site_id", "month_key", "drill_type"],
  home_safety_reports: ["site_id", "month_key"],
  site_reviews: ["site_id"],
};
const SETUP_NAMES = Object.keys(SETUP_TABLES);

function startingTables(): Record<string, Row[]> {
  const person = (id: string, name: string): Row =>
    ({ id, agency_id: AGENCY, site_id: SITE, full_name: name, date_of_birth: "1990-04-05", status: "active" });
  const profile = (id: string, name: string): Row =>
    ({ id, full_name: name, email: `${id.slice(-2)}@example.invalid`, job_title: "", username: id.slice(-2), active: true, deactivated_at: null });
  return {
    sites: [{ id: SITE, agency_id: AGENCY, program_id: uuid(21), name: "House One", address: "1 Sample Street" }],
    individuals: [person(PERSON, "Person One"), person(OTHER_PERSON, "Person Two")],
    profiles: [profile(ADMIN, "Admin Person"), profile(DSP, "Support Worker")],
    memberships: [
      { user_id: ADMIN, agency_id: AGENCY, role: "administrator", role_key: "administrator", site_id: null, expires_on: null },
      { user_id: DSP, agency_id: AGENCY, role: "dsp", role_key: "dsp", site_id: SITE, expires_on: null },
    ],
    obligations: [{
      id: uuid(50), agency_id: AGENCY, individual_id: PERSON, kind: "protocol", mode: "required", title: "Seizure protocol", detail: "", enabled: true,
    }],
    adaptive_equipment: [{ id: uuid(70), agency_id: AGENCY, individual_id: PERSON, name: "Walker", source: "plan", active: true }],
  };
}

interface Options {
  /** Runs once, after the first reads and just before setup's first write. */
  beforeSetup?: (tables: Record<string, Row[]>) => void;
  /** Refuse writes to this table, as row security does. */
  refuse?: string;
}

function backend(tables: Record<string, Row[]>, options: Options = {}) {
  const requests: { method: string; table: string; url: URL }[] = [];
  let nextId = 1000;
  let beforeSetup = options.beforeSetup;
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    const method = init?.method ?? "GET";
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    requests.push({ method, table, url });
    if (table === "rpc/agency_scorecard") return json({ score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 });
    if (table.startsWith("rpc/")) return json([]);
    if (method !== "GET") {
      assert.ok(table in SETUP_TABLES, `a load wrote to ${table}`);
      beforeSetup?.(tables);
      beforeSetup = undefined;
      if (options.refuse === table) return json({ code: "42501", message: "new row violates row-level security policy" }, 403);
      const key = SETUP_TABLES[table];
      const onConflict = url.searchParams.get("on_conflict");
      if (onConflict) assert.deepEqual(onConflict.split(","), key);
      const rows = (tables[table] ??= []);
      for (const row of JSON.parse(String(init?.body)) as Row[]) {
        if (rows.some((kept) => key.every((column) => kept[column] === row[column]))) continue;
        rows.push({ id: uuid(nextId++), created_at: AT, updated_at: AT, ...row });
      }
      return new Response(null, { status: 201 });
    }
    let rows = tables[table] ?? [];
    for (const [column, rule] of url.searchParams) {
      if (["select", "order", "limit", "offset", "or"].includes(column)) continue;
      rows = rows.filter((row) => {
        if (!(column in row)) return true;
        if (rule.startsWith("eq.")) return String(row[column]) === rule.slice(3);
        if (rule.startsWith("in.(")) return rule.slice(4, -1).replaceAll('"', "").split(",").includes(String(row[column]));
        if (rule === "is.null") return row[column] === null;
        throw new Error(`no rule for ${table}.${column}=${rule}`);
      });
    }
    const single = new Headers(init?.headers).get("accept")?.includes("pgrst.object");
    return json(single ? (rows[0] ?? null) : rows);
  };
  const api = new HostedApi(createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  }));
  /** How often each setup table was read for the whole agency. */
  const agencyReads = () => Object.fromEntries(SETUP_NAMES.map((table) => [table, requests.filter((request) =>
    request.table === table && request.method === "GET" && request.url.searchParams.has("agency_id")).length]));
  return { api, requests, agencyReads };
}

const sessionAs = (userId: string, roleKey: string, siteId: string | null) => ({
  userId, email: "user@example.invalid", username: "user", fullName: "Signed In", jobTitle: "",
  role: roleKey, roleKey, agencyId: AGENCY, agencyName: "Agency", agencyCode: "AG", siteId,
  mustChangePassword: false, expiresOn: null, platformAdmin: false, agencyStatus: "active",
  permissions: { "individuals.view": true },
}) as unknown as SessionUser;
const admin = sessionAs(ADMIN, "administrator", null);

const each = (count: number) => Object.fromEntries(SETUP_NAMES.map((table) => [table, count]));

/** An agency whose setup is already complete, as on nearly every load. */
async function settledTables() {
  const tables = startingTables();
  await backend(tables).api.loadWorkspace(admin);
  for (const table of SETUP_NAMES) assert.ok(tables[table]?.length, `setup filled ${table}`);
  return tables;
}

test("a load whose setup adds nothing reads each setup table once", async (t) => {
  const tables = startingTables();
  const first = backend(tables);
  await first.api.loadWorkspace(admin);
  const second = backend(tables);
  await second.api.loadWorkspace(admin);
  t.diagnostic(`requests: ${first.requests.length} when setup adds rows, ${second.requests.length} when it adds none`);
  assert.deepEqual(second.agencyReads(), each(1));
});

test("the workspace is the same with and without the second read", async () => {
  const tables = startingTables();
  const withSecondRead = await backend(tables).api.loadWorkspace(admin);
  assert.deepEqual(await backend(tables).api.loadWorkspace(admin), withSecondRead);
  // The comparison has something to compare.
  assert.ok(withSecondRead.planStacks[0].renewals.length);
  assert.equal(withSecondRead.planStacks[0].staffTraining.length, 1);
});

/** The tables a load sent setup writes to, in order. */
const writesOf = (requests: { method: string; table: string }[]) =>
  requests.filter(({ method, table }) => method !== "GET" && !table.startsWith("rpc/")).map(({ table }) => table);
const MONTHLY_TABLES = ["emergency_drills", "home_safety_reports", "equipment_month_logs"];

for (const roleKey of ["administrator", "program_manager", "house_manager", "nurse", "dsp"]) {
  test(`a ${roleKey}'s load sends no setup writes when every row is already there`, async (t) => {
    const tables = await settledTables();
    const stored = structuredClone(tables);
    const { api, requests } = backend(tables);
    await api.loadWorkspace(sessionAs(roleKey === "administrator" ? ADMIN : DSP, roleKey, SITE));
    t.diagnostic(`requests: ${requests.length}`);
    assert.deepEqual(writesOf(requests), []);
    assert.deepEqual(tables, stored);
  });
}

for (const table of [...MONTHLY_TABLES, "site_reviews"]) {
  test(`a missing ${table} row sends that one write and no other`, async () => {
    const tables = await settledTables();
    const count = tables[table].length;
    tables[table].pop();
    const { api, requests } = backend(tables);
    await api.loadWorkspace(admin);
    assert.deepEqual(writesOf(requests), [table]);
    assert.equal(tables[table].length, count);
  });
}

test("last month's rows do not stand in for this month's", async () => {
  const tables = await settledTables();
  const counts = MONTHLY_TABLES.map((table) => tables[table].length);
  for (const table of MONTHLY_TABLES) for (const row of tables[table]) row.month_key = "2026-01";
  const { api, requests } = backend(tables);
  await api.loadWorkspace(admin);
  assert.deepEqual(writesOf(requests), MONTHLY_TABLES);
  assert.deepEqual(MONTHLY_TABLES.map((table) => tables[table].filter((row) => row.month_key !== "2026-01").length), counts);
});

test("a house added since the last load gets its rows, and the next load is quiet", async () => {
  const tables = await settledTables();
  const newHouse = uuid(22);
  tables.sites.push({ ...tables.sites[0], id: newHouse, name: "House Two" });
  const { api, requests } = backend(tables);
  await api.loadWorkspace(admin);
  const houseTables = ["emergency_drills", "home_safety_reports", "site_reviews"];
  assert.deepEqual(writesOf(requests), houseTables);
  for (const table of houseTables) assert.ok(tables[table].some((row) => row.site_id === newHouse), table);
  const next = backend(tables);
  await next.api.loadWorkspace(admin);
  assert.deepEqual(writesOf(next.requests), []);
});

for (const table of SETUP_NAMES) {
  test(`when setup adds a missing ${table} row, all six tables are read again and it shows`, async () => {
    const tables = await settledTables();
    const before = await backend(tables).api.loadWorkspace(admin);
    const removed = tables[table].pop()!;
    const { api, agencyReads } = backend(tables);
    const workspace = await api.loadWorkspace(admin);
    assert.deepEqual(agencyReads(), each(2));
    const added = tables[table].at(-1)!;
    assert.deepEqual(SETUP_TABLES[table].map((key) => added[key]), SETUP_TABLES[table].map((key) => removed[key]));
    const sameId = (value: unknown) => JSON.parse(JSON.stringify(value).replaceAll(String(added.id), String(removed.id)));
    assert.deepEqual(sameId(workspace), sameId(before));
  });

  test(`one ${table} row another load adds first is still picked up`, async () => {
    const tables = await settledTables();
    const before = await backend(tables).api.loadWorkspace(admin);
    const late = tables[table].pop()!;
    // Setup finds the row already there and adds nothing, but the first read missed it.
    const { api, agencyReads } = backend(tables, { beforeSetup: (now) => now[table].push(late) });
    assert.deepEqual(await api.loadWorkspace(admin), before);
    assert.deepEqual(agencyReads(), each(2));
  });
}

test("a setup that is refused part-way reads again, and the workspace still loads", async () => {
  const tables = await settledTables();
  tables.home_safety_reports = [];
  const { api, agencyReads } = backend(tables, { refuse: "home_safety_reports" });
  assert.equal((await api.loadWorkspace(admin)).individuals.length, 2);
  assert.deepEqual(agencyReads(), each(2));
});

test("a support worker's load, which sets up only the monthly rows, reads each setup table once", async () => {
  const { api, agencyReads } = backend(await settledTables());
  await api.loadWorkspace(sessionAs(DSP, "dsp", SITE));
  assert.deepEqual(agencyReads(), each(1));
});
