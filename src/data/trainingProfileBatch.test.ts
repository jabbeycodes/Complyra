/**
 * Supabase egress: a list of staff is read as a list, not one person at a time.
 *
 * The real HostedApi and Supabase client run here; only the network is a
 * stand-in. It answers like PostgREST: filters, order, the 1,000-row limit
 * with its Content-Range total, and the inner join used for sign-offs.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/trainingProfileBatch.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { DEFAULT_BINDER_TEMPLATE, deriveBinder } from "./newHireBinder";
import { assembleReadinessEvidence, readinessSharedReads, type ReadinessStore } from "./staffReadiness";
import type { SessionUser, StaffTrainingProfile } from "./types";

type Row = Record<string, unknown>;
const AGENCY = "0a7c2b1e-1111-4222-8333-444455556666";
const id = (kind: number, n: number) => `${String(kind).padStart(8, "0")}-0000-4000-8000-${String(n).padStart(12, "0")}`;
const staffId = (n: number) => id(1, n);

function backend(
  tables: Record<string, Row[]>,
  refuse: (table: string, params: URLSearchParams) => boolean = () => false,
) {
  const sent: { table: string; search: string; rows: number }[] = [];
  const passes = (row: Row, column: string, rule: string) => {
    const value = String(row[column]);
    if (rule.startsWith("eq.")) return value === rule.slice(3);
    if (rule.startsWith("in.(")) return rule.slice(4, -1).split(",").includes(value);
    throw new Error(`no rule for ${column}=${rule}`);
  };
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.ok(url.search.length < 6000, "the address fits");
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    const headers = new Headers(init?.headers);
    const params = url.searchParams;
    if (refuse(table, params)) {
      sent.push({ table, search: url.search, rows: 0 });
      return new Response(JSON.stringify({ message: "canceling statement due to statement timeout" }), { status: 500 });
    }
    const select = params.get("select") ?? "*";
    let rows = (tables[table] ?? []).filter((row) =>
      [...params].every(([column, rule]) => {
        if (column === "select" || column === "order" || column === "limit") return true;
        const joined = /^training_requirements\.(\w+)$/.exec(column);
        if (!joined) return passes(row, column, rule);
        assert.match(select, /training_requirements!inner\(\)/);
        const line = tables.training_requirements.find((candidate) => candidate.id === row.requirement_id);
        return Boolean(line && passes(line, joined[1], rule));
      }));
    const [by] = params.get("order")?.split(".") ?? [];
    if (by) rows = [...rows].sort((a, b) => String(a[by]).localeCompare(String(b[by])));
    const total = rows.length;
    rows = rows.slice(0, 1000);
    const columns = select.split(",").map((part) => part.trim()).filter((part) => !part.includes("!inner"));
    if (!columns.includes("*")) rows = rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])));
    sent.push({ table, search: url.search, rows: rows.length });
    const one = headers.get("accept")?.includes("pgrst.object");
    const counted = headers.get("prefer")?.includes("count=exact");
    return new Response(JSON.stringify(one ? (rows[0] ?? null) : rows), {
      status: counted && rows.length < total ? 206 : 200,
      headers: {
        "content-type": "application/json",
        "content-range": `${rows.length ? `0-${rows.length - 1}` : "*"}/${counted ? total : "*"}`,
      },
    });
  };
  const client = createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const api = new HostedApi(client);
  (api as any).getSession = async () => session();
  return { api, sent, to: (table: string) => sent.filter((request) => request.table === table) };
}

function session(permissions: Record<string, boolean> = { "hr.view_staff": true }, roleKey = "administrator"): SessionUser {
  return {
    userId: staffId(0), email: "person@example.invalid", username: "person", fullName: "Signed-in person", jobTitle: roleKey,
    role: roleKey, roleKey, agencyId: AGENCY, agencyName: "Agency", agencyCode: "AG", siteId: null,
    mustChangePassword: false, expiresOn: null, platformAdmin: false, agencyStatus: "active", permissions,
  } as unknown as SessionUser;
}

/** People in every state: cleared, part way, chart checklist only, nothing, no name. */
function agency(people: number, linesEach = 12): Record<string, Row[]> {
  const t: Record<string, Row[]> = {
    memberships: [], profiles: [], sites: [], individuals: [], training_requirements: [], training_signoffs: [],
    training_checklists: [], training_countersignatures: [], training_sessions: [], training_sheet_returns: [],
    training_sheet_records: [], training_hours_waivers: [], training_course_completions: [],
  };
  for (let h = 0; h < 3; h += 1) {
    t.sites.push({ id: id(2, h), agency_id: AGENCY, name: `Home ${h}` });
    t.individuals.push({ id: id(3, h), agency_id: AGENCY, site_id: id(2, h), full_name: `Individual ${h}` });
  }
  for (let n = 0; n < people; n += 1) {
    const user = { agency_id: AGENCY, user_id: staffId(n) };
    const site_id = id(2, n % 3);
    t.memberships.push({ ...user, site_id, expires_on: null });
    if (n % 7 !== 6) t.profiles.push({ id: staffId(n), full_name: `Staff ${n}` });
    if (n % 4 === 3) continue;
    for (let i = 0; i < linesEach; i += 1) {
      const line = id(4, n * 1000 + i);
      const signed = n % 4 === 0 || i % 2 === 0;
      t.training_requirements.push({
        ...user, id: line, topic_id: "chk-1-04", individual_id: i % 5 === 4 ? id(3, n % 3) : null, site_id, source: "checklist",
        status: signed ? "complete" : "pending", due_on: i === 1 ? "2026-01-01" : "2030-01-01", title_snapshot: `Line ${i}`,
        created_at: `2026-12-01T12:00:00.${String(i).padStart(6, "0")}+00:00`,
      });
      if (signed) t.training_signoffs.push({
        id: id(5, n * 1000 + i), agency_id: AGENCY, requirement_id: line, initials: "AB", signed_on: "2026-12-02", na: i === 2,
        na_reason: i === 2 ? "Not at this home" : null, trainer_name: "Trainer", hours_total: 1, hours_with_hm: 0.5, next_due_on: null,
      });
    }
    if (n % 4 !== 1) t.training_countersignatures.push({
      ...user, id: id(6, n), site_id, staff_signed_at: "2026-12-03T00:00:00Z", staff_signature_name: `Staff ${n}`,
      hm_signed_at: n % 4 === 0 ? "2026-12-04T00:00:00Z" : null, hm_signature_name: null,
    });
    t.training_sessions.push({ ...user, id: id(7, n), site_id: id(2, (n + 1) % 3), session_date: "2026-12-05", hours: 2, hours_with_hm: 1 });
    if (n % 5 === 0) {
      t.training_sheet_returns.push({ ...user, id: id(8, n), site_id, reason: "Please fix", returned_at: "2026-12-06T00:00:00Z" });
      t.training_hours_waivers.push({ ...user, id: id(9, n), site_id, reason: "Experience", created_at: "2026-12-06T00:00:00Z" });
      t.training_course_completions.push({ ...user, id: id(10, n), course_id: id(11, 1), hours: 3, completed_on: "2026-12-07" });
      t.training_sheet_records.push({
        ...user, id: id(12, n), site_id, version: 1, snapshot: { n }, content_hash: "h", approved_by: staffId(0), approved_at: "2026-12-08T00:00:00Z",
      });
    }
  }
  for (let n = 0; n < people; n += 2) t.training_checklists.push({
    id: id(13, n), agency_id: AGENCY, staff_user_id: staffId(n), staff_name: `Staff ${n}`, individual_id: id(3, (n + 1) % 3),
    items: [{ id: "a", title: "Chart item", initialedAt: null }],
  });
  return t;
}

const people = (n: number) => Array.from({ length: n }, (_, i) => staffId(i));
async function oneAtATime(tables: Record<string, Row[]>, ids: string[]) {
  const { api } = backend(tables);
  const out: StaffTrainingProfile[] = [];
  for (const userId of ids) out.push(await api.getStaffTrainingProfile(userId));
  return out;
}

test("seventeen people's profiles are read as a group and come out the same", async (t) => {
  const tables = agency(17);
  const { api, sent } = backend(tables);
  const together = await Promise.all(people(17).map((userId) => api.getStaffTrainingProfile(userId)));
  t.diagnostic(`${sent.length} requests`);
  assert.deepEqual(together, await oneAtATime(tables, people(17)));
  assert.ok(together.some((profile) => profile.clearedForInRatio) && together.some((profile) => !profile.clearedForInRatio));
  // Sign-offs go five people at a time; every other table is read once.
  const tablesRead = sent.map((request) => request.table).filter((table) => table !== "training_signoffs");
  assert.equal(tablesRead.length, new Set(tablesRead).size, "no other table is read twice");
  assert.ok(sent.length <= 14, `${sent.length} requests`);
});

test("the clearance list is read as a group", async () => {
  const { api, sent } = backend(agency(17));
  const rows = await api.listStaffNeedingClearance();
  assert.equal(rows.length, 17);
  // Homes are read once for the list's labels and once for the profiles.
  assert.ok(sent.length <= 16, `${sent.length} requests`);
});

test("the Binder Board derives the same binders from a group read", async () => {
  const tables = agency(17);
  const binder = { id: "b", agencyId: AGENCY, staffId: "s", sections: DEFAULT_BINDER_TEMPLATE.sections } as any;
  const store = {
    listReadinessRequirements: async () => [], listBinderDocuments: async () => [], getEmergencyContact: async () => null,
    listDocuments: async () => [], listDocumentAcks: async () => [],
    getComplianceEvidence: async () => ({ certs: [], trainings: [], delegations: [], docAcks: [] }),
  } as unknown as ReadinessStore;
  const derive = async (api: HostedApi, userId: string) =>
    deriveBinder(binder, (await assembleReadinessEvidence(
      store, { getStaffTrainingProfile: (who) => api.getStaffTrainingProfile(who) }, userId, "dsp", readinessSharedReads(store), { binder },
    )).binderEvidence, "2027-01-02");
  const { api, to } = backend(tables);
  const board = await Promise.all(people(17).map((userId) => derive(api, userId)));
  const alone = [];
  for (const userId of people(17)) alone.push(await derive(backend(tables).api, userId));
  assert.deepEqual(board, alone);
  assert.equal(to("training_requirements").length, 1);
});

test("a group too big for one reply loses no lines", async () => {
  const tables = agency(40, 77);
  assert.ok(tables.training_requirements.length > 2000 && tables.training_signoffs.length > 1000);
  const { api, to } = backend(tables);
  const together = await Promise.all(people(40).map((userId) => api.getStaffTrainingProfile(userId)));
  assert.deepEqual(together, await oneAtATime(tables, people(40)));
  assert.ok(to("training_requirements").length < 40);
});

/** One person's own reads never list three people or three homes here. */
const forGroup = (params: URLSearchParams) =>
  ["id", "user_id", "training_requirements.user_id"].some((column) => (params.get(column) ?? "").split(",").length > 2);

test("when a group read is refused, each person is read alone", async () => {
  for (const table of ["training_requirements", "training_signoffs", "training_countersignatures", "sites", "profiles"]) {
    const tables = agency(9);
    const { api } = backend(tables, (name, params) => name === table && forGroup(params));
    const together = await Promise.all(people(9).map((userId) => api.getStaffTrainingProfile(userId)));
    assert.deepEqual(together, await oneAtATime(tables, people(9)), table);
  }
});
test("one person's refused read does not fail the others", async () => {
  const bad = staffId(4);
  const { api } = backend(agency(9), (table, params) => table === "training_requirements" && (params.get("user_id") ?? "").includes(bad));
  const settled = await Promise.allSettled(people(9).map((userId) => api.getStaffTrainingProfile(userId)));
  assert.deepEqual(settled.map((result) => result.status === "rejected"), people(9).map((userId) => userId === bad));
});

test("someone who may not read a colleague's training is still refused, and still reads their own", async () => {
  const { api, sent } = backend(agency(5));
  (api as any).getSession = async () => session({}, "dsp");
  const settled = await Promise.allSettled(people(5).map((userId) => api.getStaffTrainingProfile(userId)));
  assert.deepEqual(settled.map((result) => result.status), ["fulfilled", "rejected", "rejected", "rejected", "rejected"]);
  assert.ok(sent.every((request) => !request.search.includes(staffId(1))), "no colleague is asked for");
});

test("a profile asked for after a save shows the save", async () => {
  const tables = agency(6);
  const { api } = backend(tables);
  const ask = () => Promise.all(people(6).map((userId) => api.getStaffTrainingProfile(userId)));
  const before = await ask();
  tables.training_signoffs.push({ ...tables.training_signoffs[0], id: id(5, 999999), requirement_id: before[1].requirements[1].id });
  const after = await ask();
  assert.equal(after[1].counts.complete, before[1].counts.complete + 1);
});
