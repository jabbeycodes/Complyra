/**
 * Supabase egress: verdicts and the Binder Board read everyone's binder,
 * wallet documents and emergency contact together, not one person at a time.
 *
 * The real store and Supabase client run here; only the network is a
 * stand-in. It answers like PostgREST: filters, order, and a row limit that
 * cuts a reply short without an error.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/binderEvidenceReads.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { SupabaseHrStore } from "./hrStore";
import { DEFAULT_BINDER_TEMPLATE, deriveBinder } from "./newHireBinder";
import { assembleReadinessEvidence, loadStaffReadiness, readinessSharedReads } from "./staffReadiness";

type Row = Record<string, unknown>;
const AGENCY = "0a7c2b1e-1111-4222-8333-444455556666";
const id = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const staffId = (n: number) => id(1, n);
const CLOCK = { nowIso: "2026-12-10T18:00:00.000Z", today: "2026-12-10" };
const GROUPED = ["hr_binders", "hr_binder_documents", "hr_emergency_contacts"];

function backend(
  tables: Record<string, Row[]>,
  { limit = 1000, refuse = () => false }: { limit?: number; refuse?: (table: string, params: URLSearchParams) => boolean } = {},
) {
  const sent: { table: string; method: string; params: URLSearchParams }[] = [];
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.ok(url.search.length < 6000, "the address fits");
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    const method = init?.method ?? "GET";
    const params = url.searchParams;
    const headers = new Headers(init?.headers);
    sent.push({ table, method, params });
    const json = (body: unknown, status = 200, extra = {}) =>
      new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...extra } });
    if (refuse(table, params)) return json({ message: "canceling statement due to statement timeout" }, 500);
    if (table === "rpc/cover_sheet_for_staff") {
      const { p_staff } = JSON.parse(String(init?.body));
      return json(tables.sheets.find((row) => row.staff_id === p_staff)?.sheet ?? null);
    }
    if (method === "POST") {
      const row = { id: id(9, tables[table].length), created_at: "now", updated_at: "now", ...JSON.parse(String(init?.body)) };
      tables[table].push(row);
      return json(row, 201);
    }
    let rows = (tables[table] ?? []).filter((row) =>
      [...params].every(([column, rule]) => {
        if (["select", "order", "limit"].includes(column)) return true;
        const value = String(row[column]);
        if (rule.startsWith("eq.")) return value === rule.slice(3);
        if (rule.startsWith("in.(")) return rule.slice(4, -1).split(",").includes(value);
        throw new Error(`no rule for ${column}=${rule}`);
      }));
    const [by] = params.get("order")?.split(".") ?? [];
    if (by) rows = [...rows].sort((a, b) => String(a[by]).localeCompare(String(b[by])));
    const total = rows.length;
    rows = rows.slice(0, limit);
    if (headers.get("accept")?.includes("pgrst.object")) return json(rows[0] ?? null);
    const counted = headers.get("prefer")?.includes("count=exact");
    return json(rows, counted && rows.length < total ? 206 : 200, {
      "content-range": `${rows.length ? `0-${rows.length - 1}` : "*"}/${counted ? total : "*"}`,
    });
  };
  const client = createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const store = new SupabaseHrStore(client, AGENCY, staffId(0), "administrator");
  return { store, tables, sent, to: (table: string, method = "GET") => sent.filter((r) => r.table === table && r.method === method) };
}

const ITEMS = DEFAULT_BINDER_TEMPLATE.sections.flatMap((s) => s.items).filter((i) => i.kind === "document").map((i) => i.key);

/** People in every state: full binder, part way, returned files, nothing issued. */
function agency(people: number): Record<string, Row[]> {
  const t: Record<string, Row[]> = {
    hr_binders: [], hr_binder_documents: [], hr_emergency_contacts: [], sheets: [], hr_binder_templates: [],
    hr_readiness_requirements: ITEMS.slice(0, 2).map((key, n) => ({
      id: id(7, n), agency_id: AGENCY, key, label: `Requirement ${n}`, kind: "document", role_keys: [], applies_to_roles: [],
      due_every_days: null, active: true, created_at: "2026-01-01", updated_at: "2026-01-01",
    })),
  };
  for (let n = 0; n < people; n += 1) {
    const own = { agency_id: AGENCY, staff_id: staffId(n), created_at: "2026-11-01", updated_at: "2026-11-02" };
    if (n % 5 !== 4) t.hr_binders.push({ ...own, id: id(2, n), sections: DEFAULT_BINDER_TEMPLATE.sections });
    if (n % 2 === 0) t.hr_emergency_contacts.push({
      ...own, id: id(3, n), contact_name: `Contact ${n}`, relationship: "Friend", phone: "555-0100", alternate_phone: null, address: null, updated_by: staffId(n),
    });
    if (n % 3 === 0) t.sheets.push({ staff_id: staffId(n), sheet: { id: id(4, n), state: "complete", signedOn: "2026-11-01", completedAt: "2026-11-02", fcsrClockStartedOn: null } });
    if (n % 5 === 4) continue;
    ITEMS.slice(0, n % (ITEMS.length + 1)).forEach((item_key, i) => {
      const status = ["verified", "on_file", "returned"][(n + i) % 3];
      t.hr_binder_documents.push({
        ...own, id: id(5, n * 100 + i), binder_id: id(2, n), item_key, file_name: `${n}-${i}.pdf`, file_size: 10, mime_type: "application/pdf",
        storage_path: null, obtained_on: "2026-10-01", status, uploaded_by: staffId(n), uploaded_by_name: `Staff ${n}`,
        uploaded_at: `2026-11-01T00:00:${String(i).padStart(2, "0")}Z`, verified_by: status === "verified" ? staffId(0) : null,
        verified_by_name: null, verified_at: status === "verified" ? "2026-11-02" : null, return_note: status === "returned" ? "Blurry" : null,
      });
    });
  }
  return t;
}

const everyone = (count: number) => Array.from({ length: count }, (_, n) => staffId(n));

function verdicts(store: SupabaseHrStore, ids: string[]) {
  const shared = readinessSharedReads(store);
  return Promise.all(ids.map((userId) => loadStaffReadiness(store, null, { userId, roleKey: "dsp" }, shared, CLOCK)));
}

async function board(store: SupabaseHrStore, ids: string[]) {
  const shared = readinessSharedReads(store);
  return Promise.all(ids.map(async (userId) => {
    const binder = await store.getBinder(userId, "dsp");
    const { binderEvidence } = await assembleReadinessEvidence(store, null, userId, "dsp", shared, { binder });
    return deriveBinder(binder, binderEvidence, CLOCK.today);
  }));
}

async function oneAtATime<T>(ids: string[], read: (ids: string[]) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (const one of ids) out.push(...(await read([one])));
  return out;
}

test("verdicts for a list of staff read each binder table once", async () => {
  const { store, to } = backend(agency(17));
  await verdicts(store, everyone(17));
  assert.deepEqual(GROUPED.map((table) => to(table).length), [1, 1, 1]);
});

test("verdicts read together match verdicts read one person at a time", async () => {
  const together = await verdicts(backend(agency(17)).store, everyone(17));
  const apart = backend(agency(17)).store;
  assert.deepEqual(together, await oneAtATime(everyone(17), (ids) => verdicts(apart, ids)));
  assert.ok(new Set(together.map((v) => JSON.stringify(v).replaceAll(v.staffId, ""))).size > 5, "the fixtures differ");
});

test("the board reads each binder table once and opens only the missing binders", async () => {
  const { store, to } = backend(agency(17));
  const together = await board(store, everyone(17));
  assert.deepEqual(GROUPED.map((table) => to(table).length), [1, 1, 1]);
  assert.equal(to("hr_binders", "POST").length, 3);
  const apart = backend(agency(17)).store;
  assert.deepEqual(together, await oneAtATime(everyone(17), (ids) => board(apart, ids)));
});

test("one person alone is asked for by name, as before", async () => {
  const { store, to } = backend(agency(3));
  await verdicts(store, [staffId(1)]);
  for (const table of GROUPED) {
    assert.deepEqual(to(table).map((r) => r.params.get("staff_id")), [`eq.${staffId(1)}`]);
  }
});

test("a reply cut off at the row limit is never read as missing documents", async () => {
  const { store, tables } = backend(agency(17), { limit: 20 });
  assert.ok(tables.hr_binder_documents.length > 20);
  const lists = await Promise.all(everyone(17).map((person) => store.listBinderDocuments(person)));
  assert.deepEqual(
    lists.map((list) => list.map((d) => d.id)),
    everyone(17).map((person) => tables.hr_binder_documents.filter((d) => d.staff_id === person).map((d) => d.id)),
  );
});

test("when a group read is refused, each person's own read decides", async () => {
  const blocked = staffId(2);
  const { store } = backend(agency(6), {
    refuse: (table, params) =>
      GROUPED.includes(table) && (params.get("staff_id") ?? "").includes(blocked),
  });
  const results = await verdicts(store, everyone(6));
  const healthy = await verdicts(backend(agency(6)).store, everyone(6));
  results.forEach((verdict, n) => {
    if (n !== 2) assert.deepEqual(verdict, healthy[n]);
  });
  assert.notDeepEqual(results[2], healthy[2]);
  await assert.rejects(store.listBinderDocuments(blocked), /Could not load binder documents: canceling statement/);
});

test("nothing is kept: a saved change shows on the next read", async () => {
  const { store, tables } = backend(agency(6));
  const phones = async () => (await Promise.all([0, 2].map((n) => store.getEmergencyContact(staffId(n))))).map((c) => c?.phone);
  assert.deepEqual(await phones(), ["555-0100", "555-0100"]);
  tables.hr_emergency_contacts[1].phone = "555-0199";
  assert.deepEqual(await phones(), ["555-0100", "555-0199"]);
});

test("a large agency is read in groups whose address fits", async () => {
  const { store, to } = backend(agency(120));
  const contacts = await Promise.all(everyone(120).map((person) => store.getEmergencyContact(person)));
  assert.deepEqual(contacts.map((c) => c?.staffId ?? null), everyone(120).map((person, n) => (n % 2 ? null : person)));
  assert.equal(to("hr_emergency_contacts").length, 3);
});
