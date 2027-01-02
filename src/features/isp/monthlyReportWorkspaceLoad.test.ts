/**
 * The monthly summary (#96) together with the smaller workspace load: setup
 * writes only what is missing (#722), and the role list goes only to people who
 * can open Roles & access (#724), which a program manager cannot.
 *
 * The real HostedApi and Supabase client run; the server is a stand-in that
 * keeps rows. The database's own stamps are in shift_note_monthly_reports.sql.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "../../data/hostedApi";
import type { SessionUser } from "../../data/types";

type Row = Record<string, unknown>;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [AGENCY, MANAGER, SITE, PERSON, PROGRAM] = [1, 10, 20, 30, 40].map(uuid);
const SUMMARIES = "shift_note_monthly_reports";

function server() {
  let clock = 0;
  const stamp = () => `2026-12-20T15:04:${String(++clock).padStart(2, "0")}.000000+00:00`;
  const at = stamp();
  const tables: Record<string, Row[]> = {
    sites: [{ id: SITE, agency_id: AGENCY, program_id: uuid(21), name: "House One", address: "1 Sample Street" }],
    individuals: [{ id: PERSON, agency_id: AGENCY, site_id: SITE, full_name: "Person One", date_of_birth: "1990-04-05", status: "active" }],
    profiles: [{ id: MANAGER, full_name: "Manager One", email: "m@example.invalid", job_title: "", username: "m", active: true, deactivated_at: null }],
    memberships: [{ user_id: MANAGER, agency_id: AGENCY, role: "manager", role_key: "program_manager", site_id: null, expires_on: null }],
    adaptive_equipment: [{ id: uuid(70), agency_id: AGENCY, individual_id: PERSON, name: "Walker", source: "plan", active: true }],
    agency_roles: [{ agency_id: AGENCY, template_key: "program_manager", name: "Program Manager", permissions: {} }],
  };
  const requests: { method: string; table: string }[] = [];
  let nextId = 1000;
  const serve = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const table = url.pathname.replace("/rest/v1/", "");
    requests.push({ method, table });
    const headers = new Headers(init?.headers);
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (table === "rpc/agency_scorecard") return json({ score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 });
    if (table.startsWith("rpc/")) return json([]);
    const rows = (tables[table] ??= []);
    let hit = rows;
    if (method === "POST") {
      const key = url.searchParams.get("on_conflict")?.split(",");
      hit = [JSON.parse(String(init?.body))].flat().filter((row: Row) =>
        !key || !rows.some((kept) => key.every((column) => kept[column] === row[column])));
      hit = hit.map((row) => ({ id: uuid(nextId++), created_at: at, updated_at: stamp(), ...row }));
      rows.push(...hit);
    } else {
      for (const [column, rule] of url.searchParams) {
        if (rule.startsWith("eq.")) hit = hit.filter((row) => !(column in row) || String(row[column]) === rule.slice(3));
      }
      if (method === "PATCH") for (const row of hit) Object.assign(row, JSON.parse(String(init?.body)), { updated_at: stamp() });
    }
    return json(headers.get("accept")?.includes("pgrst.object") ? (hit[0] ?? null) : hit);
  };
  const api = new HostedApi(createClient("http://backend.test", "anon", {
    global: { fetch: serve as typeof fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  }));
  return { api, tables, requests };
}

const manager = {
  userId: MANAGER, email: "m@example.invalid", username: "m", fullName: "Manager One", jobTitle: "",
  role: "manager", roleKey: "program_manager", agencyId: AGENCY, agencyName: "Agency", agencyCode: "AG", siteId: null,
  mustChangePassword: false, expiresOn: null, platformAdmin: false, agencyStatus: "active",
  permissions: { "individuals.view": true },
} as unknown as SessionUser;

test("a program manager signs a summary without the role list, and the next load leaves it alone", async () => {
  const { api, tables, requests } = server();
  Object.assign(api, { requireSession: async () => manager });

  const first = await api.loadWorkspace(manager);
  assert.equal(first.individuals.length, 1);
  assert.deepEqual(first.roles, []);
  assert.ok(tables.emergency_drills.length && tables.equipment_month_logs.length, "the first load filled the month");

  const draft = await api.saveShiftNoteMonthlyReport({
    individualId: PERSON, programId: PROGRAM, monthKey: "2026-12", narrative: "A calm month.", basedOn: null,
  });
  const signed = await api.signShiftNoteMonthlyReport(draft.id, draft.updatedAt);
  assert.equal(signed.signedByTitle, "Program Manager", "the title does not come from the role list");
  const kept = structuredClone(tables[SUMMARIES]);

  requests.length = 0;
  await api.loadWorkspace(manager);
  const writes = requests.filter(({ method, table }) => method !== "GET" && !table.startsWith("rpc/"));
  assert.deepEqual(writes, [], "nothing was missing, so nothing is sent");
  const reads = requests.map(({ table }) => table);
  assert.ok(!reads.includes("agency_roles"));
  assert.ok(!reads.includes(SUMMARIES), "a summary is read when its report is opened");

  assert.deepEqual(tables[SUMMARIES], kept);
  assert.deepEqual(await api.getShiftNoteMonthlyReport(PERSON, "2026-12"), signed);
});
