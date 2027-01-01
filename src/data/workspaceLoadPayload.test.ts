/**
 * Supabase egress, follow-on to item 3: what one workspace load downloads.
 *
 * The real HostedApi and the real Supabase client run here; only the network
 * is a stand-in. It answers like PostgREST (chosen columns, filters) and
 * counts the bytes it sends. Every row carries the full column set of its
 * hosted table on Jan 1, 2027, so a column the app needs but no longer asks
 * for shows up as a changed screen, and one it does not need as waste.
 * Rows that checklist setup adds are kept, under the hosted unique keys.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/workspaceLoadPayload.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { monthKeyFrom } from "./monthlyChecks";
import { centralTodayIso } from "./menuRecords";
import type { SessionUser } from "./types";

type Row = Record<string, unknown>;
interface Sent { table: string; url: URL; rows: Row[]; bytes: number }

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const AGENCY = uuid(1);
const ADMIN = uuid(10);
const [HOUSE_MANAGER, DSP, LEFT, NOT_STARTED] = [11, 12, 13, 14].map(uuid);
const SITE = uuid(20);
const PROGRAM = uuid(21);
const [PERSON, OTHER_PERSON, DISCHARGED] = [30, 31, 32].map(uuid);
const PLAN = uuid(40);
const VERSION = uuid(41);
const PACKET = uuid(42);
const [PROTOCOL, DELEGATION] = [50, 51].map(uuid);
const RENEWAL = uuid(60);
const EQUIPMENT = uuid(70);
const AT = "2026-12-20T15:04:05.123456+00:00";
const MONTH = monthKeyFrom(centralTodayIso());
/** The columns no screen reads, on every table that has them. */
const stamps = { created_at: AT, updated_at: AT };
const MARK = `data:image/png;base64,${"iVBORw0KGgo".repeat(20)}`;

function hostedTables(): Record<string, Row[]> {
  const person = (id: string, name: string, status: string): Row => ({
    id, agency_id: AGENCY, site_id: SITE, full_name: name, date_of_birth: "1990-04-05", status, ...stamps,
    intake_draft_id: uuid(900), intake_draft_updated_at: AT, duplicate_confirmed_reason: "Different birth date",
    duplicate_confirmed_at: AT, duplicate_confirmed_by: ADMIN, admission_dmh_id: "DMH-100",
  });
  const profile = (id: string, name: string, extra: Row = {}): Row => ({
    id, full_name: name, email: `${id.slice(-2)}@example.invalid`, job_title: "Direct support", username: `user${id.slice(-2)}`,
    hired_on: "2025-02-03", supervisor_id: HOUSE_MANAGER, active: true, deactivated_at: null, ...stamps,
    home_agency_id: AGENCY, must_change_password: false, employment_type: "full_time", platform_admin: false, deleted_at: null, ...extra,
  });
  const member = (n: number, user: string, role: string, roleKey: string, site: string | null): Row => ({
    id: uuid(n), agency_id: AGENCY, user_id: user, role, role_key: roleKey, site_id: site, expires_on: "2099-01-31", created_at: AT,
  });
  const obligation = (id: string, kind: string, title: string, form: Row | null): Row => ({
    id, agency_id: AGENCY, individual_id: PERSON, kind, mode: "required", title, detail: `How to follow ${title}`,
    source_page: 4, document_version_id: VERSION, enabled: true, frequency: "Every shift", shift_periods: ["day", "night"],
    expires_on: "2027-06-30", created_from: "extraction", inventory_state: "present", proposed: false,
    delegating_rn_user_id: ADMIN, rn_signed_at: AT, rn_signature_name: "Nurse", rn_signature_mark: "N",
    discontinued_at: null, discontinue_file_id: null, discontinue_title: null, delegation_form: form, ...stamps,
  });
  return {
    sites: [{
      id: SITE, agency_id: AGENCY, program_id: PROGRAM, name: "House One", address: "1 Sample Street", phone_clock_enabled: false, ...stamps,
      geofence_radius_m: 150, gps_required: true, pin_set_by: ADMIN, pin_set_at: AT, pin_source: "geocode", longitude: -90.1, latitude: 38.6,
    }],
    programs: [{ id: PROGRAM, agency_id: AGENCY, name: "Residential", ...stamps }],
    individuals: [person(PERSON, "Person One", "active"), person(OTHER_PERSON, "Person Two", "active"), person(DISCHARGED, "Person Three", "discharged")],
    profiles: [
      profile(ADMIN, "Admin Person", { job_title: "Administrator", supervisor_id: null }), profile(HOUSE_MANAGER, "House Lead"), profile(DSP, "Support Worker"),
      profile(LEFT, "Former Worker", { deactivated_at: AT, active: false }), profile(NOT_STARTED, "New Worker", { active: false }),
    ],
    memberships: [
      member(80, ADMIN, "administrator", "administrator", null), member(81, HOUSE_MANAGER, "manager", "house_manager", SITE),
      member(82, DSP, "dsp", "dsp", SITE), member(83, LEFT, "dsp", "dsp", SITE), member(84, NOT_STARTED, "dsp", "nurse", SITE),
    ],
    staff_assignments: [
      { id: uuid(90), agency_id: AGENCY, user_id: ADMIN, site_id: SITE, individual_id: null, starts_on: "2026-01-01", ends_on: "2099-01-01", created_at: AT },
      { id: uuid(91), agency_id: AGENCY, user_id: ADMIN, site_id: SITE, individual_id: PERSON, starts_on: "2026-01-01", ends_on: null, created_at: AT },
      { id: uuid(92), agency_id: AGENCY, user_id: DSP, site_id: SITE, individual_id: null, starts_on: "2026-01-01", ends_on: "2026-02-01", created_at: AT },
    ],
    documents: [{ id: PLAN, agency_id: AGENCY, individual_id: PERSON, title: "Support plan", kind: "pcsp", ...stamps }],
    document_versions: [{
      id: VERSION, agency_id: AGENCY, document_id: PLAN, version_label: "v2", status: "active", storage_path: "plans/2.pdf", content_hash: "abc",
      page_count: 9, effective_on: "2026-06-01", expires_on: "2027-05-31", created_by: ADMIN, created_at: AT,
    }],
    requirement_definitions: [{
      id: uuid(95), agency_id: AGENCY, document_version_id: VERSION, individual_id: PERSON, site_id: SITE, title: "Monthly review", category: "Health",
      owner_user_id: HOUSE_MANAGER, due_on: "2027-03-01", frequency: "Monthly", source_page: 3, status: "due_soon", evidence_note: "Note", completed_at: null, ...stamps,
    }],
    acknowledgment_packets: [{
      id: PACKET, agency_id: AGENCY, individual_id: PERSON, document_version_id: VERSION, what_acknowledging: "The plan",
      starts_on: "2026-06-01", ends_on: null, status: "open", created_at: AT,
    }],
    acknowledgment_rows: [{
      id: uuid(96), agency_id: AGENCY, packet_id: PACKET, user_id: DSP, staff_name: "Support Worker", added_manually: true, add_reason: "Covering",
      opened_at: AT, signed_at: AT, signature_name: "Support Worker", signature_mark: MARK, created_at: AT,
    }],
    individual_profiles: [PERSON, OTHER_PERSON, DISCHARGED].map((id, i) => ({
      id: uuid(100 + i), agency_id: AGENCY, individual_id: id, ...stamps,
      profile: { legalName: `Legal ${i}`, goesBy: `Nick ${i}`, diagnosis: "On file", enrolledOn: "2026-01-01", allergies: ["Peanuts"] },
    })),
    obligations: [
      obligation(PROTOCOL, "protocol", "Seizure protocol", null),
      obligation(DELEGATION, "pcsp", "Support plan", {
        purpose: "Give insulin", procedures: "Step by step. ".repeat(40),
        roster: [{ printName: "Support Worker", staffUserId: DSP, staffSignature: MARK, signedAt: AT }],
      }),
    ],
    obligation_signatures: [ADMIN, DSP].map((user, i) => ({
      id: uuid(110 + i), agency_id: AGENCY, obligation_id: PROTOCOL, user_id: user, staff_name: `Signer ${i}`,
      opened_at: AT, signed_at: i ? null : AT, signature_name: `Signer ${i}`, signature_mark: "S", created_at: AT,
    })),
    clinical_renewals: [{
      id: RENEWAL, agency_id: AGENCY, individual_id: PERSON, kind: "annual_physical", title: "Annual physical", interval_months: 24,
      last_uploaded_on: "2026-03-01", next_due_on: "2028-03-01", last_document_title: "Physical 2026", last_evidence_kind: "document", file_id: uuid(61), ...stamps,
    }],
    chart_files: [{
      id: uuid(61), agency_id: AGENCY, individual_id: PERSON, kind: "renewal", name: "physical.pdf", mime: "application/pdf",
      storage_path: "chart/physical.pdf", renewal_id: RENEWAL, evidence_kind: "document", title: "Physical 2026", created_at: AT,
    }],
    medications: [{
      id: uuid(62), agency_id: AGENCY, individual_id: PERSON, name: "Sample med", strength: "5 mg", kind: "prn", controlled: true, controlled_since: AT,
      pills_per_day: 2, remaining_pills: 31, last_delivery_on: "2026-12-01", last_countdown_on: "2026-12-30", count_unknown_at: AT, count_unknown_by: ADMIN,
      count_unknown_reason: "Spilled", source_order_id: uuid(63), prescription_file_id: uuid(64), route: "oral", directions: "With food", ...stamps,
    }],
    training_checklists: [ADMIN, DSP].map((user, i) => ({
      id: uuid(120 + i), agency_id: AGENCY, individual_id: PERSON, staff_user_id: user, staff_name: `Trainee ${i}`, document_version_id: VERSION,
      items: [{ id: PROTOCOL, title: "Seizure protocol", initialedAt: AT }], staff_signed_at: AT, staff_signature_name: `Trainee ${i}`, staff_signature_mark: MARK,
      hm_signed_at: AT, hm_signature_name: "House Lead", hm_signature_mark: MARK, ...stamps,
    })),
    agency_monthly_due: [{ agency_id: AGENCY, equipment_day: 5, drill_day: 10, safety_day: 15 }],
    adaptive_equipment: [{ id: EQUIPMENT, agency_id: AGENCY, individual_id: PERSON, name: "Walker", source: "plan", active: true, ...stamps }],
    equipment_month_logs: [{
      id: uuid(71), agency_id: AGENCY, equipment_id: EQUIPMENT, month_key: MONTH, checked_on: "2026-12-31", initials: "HL",
      checked_by_user_id: HOUSE_MANAGER, comments: "Good", ...stamps,
    }],
    emergency_drills: [{
      id: uuid(72), agency_id: AGENCY, site_id: SITE, month_key: MONTH, drill_type: "tornado", date: "2026-12-31", time: "10:15", evac_time: "2:10",
      leader_name: "House Lead", participants: "Everyone", awake_or_sleep: "awake", ...stamps,
    }],
    home_safety_reports: [{
      id: uuid(73), agency_id: AGENCY, site_id: SITE, month_key: MONTH, ...stamps,
      lines: [{ key: "smoke", dateChecked: "2026-12-31", location: "Hall", temp: "70", extra: "ok", checkedBy: "House Lead", signature: "HL" }],
    }],
    site_facts: [{ agency_id: AGENCY, site_id: SITE, facts: { phone: "555-0100", wellWater: true }, updated_at: AT }],
    site_reviews: [],
    agency_branding: [],
    agency_roles: [],
    appointments: [],
    packet_submissions: [],
    audit_events: [],
    individual_photos: [],
  };
}

/** The tables checklist setup can add to, with the key each keeps unique. */
const SETUP_TABLES: Record<string, string[]> = {
  clinical_renewals: ["individual_id", "kind"],
  training_checklists: ["individual_id", "staff_user_id"],
  equipment_month_logs: ["equipment_id", "month_key"],
  emergency_drills: ["site_id", "month_key", "drill_type"],
  home_safety_reports: ["site_id", "month_key"],
  site_reviews: ["site_id"],
};

/** A sign-in saved in the browser, which lets reference data be kept between loads. */
const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const EXPIRES = Math.floor(Date.now() / 1000) + 24 * 3600;
const USER = { id: ADMIN, email: "10@example.invalid", aud: "authenticated" };
const SAVED_SIGN_IN = JSON.stringify({
  access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: ADMIN, exp: EXPIRES })}.c2ln`,
  refresh_token: "refresh", token_type: "bearer", expires_in: 24 * 3600, expires_at: EXPIRES, user: USER,
});
// The sign-in client opens one and never closes it, which would keep this process running.
Object.defineProperty(globalThis, "BroadcastChannel", { value: undefined, configurable: true, writable: true });

/** `everyColumn` answers as if each request had asked for `*`. */
let tabs = 0;
function backend({ everyColumn = false, signedIn = false, tables = hostedTables() } = {}) {
  const sent: Sent[] = [];
  let nextId = 1000;
  /** An added row has every column of its table, like the rows already there. */
  const add = (table: string, added: Row[]) => {
    const rows = (tables[table] ??= []);
    const empty = Object.fromEntries(Object.keys(hostedTables()[table]?.[0] ?? {}).map((column) => [column, null]));
    for (const row of added) {
      if (rows.some((kept) => SETUP_TABLES[table].every((column) => kept[column] === row[column]))) continue;
      rows.push({ ...empty, ...stamps, ...row, id: uuid(nextId++) });
    }
  };
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url.pathname === "/auth/v1/user") return json(USER);
    if (table === "rpc/login_context") return json({
      profile: { id: ADMIN, full_name: "Admin Person", email: USER.email, must_change_password: false },
      membership: { agency_id: AGENCY, role: "administrator", role_key: "administrator", site_id: null, expires_on: null },
      agency: { id: AGENCY, name: "Agency", status: "active" },
    });
    if (table === "rpc/agency_scorecard") return json({ score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 });
    if (table === "rpc/medication_mar_status") return json([]);
    if (init?.method === "POST" && table in SETUP_TABLES) add(table, JSON.parse(String(init.body)) as Row[]);
    if ((init?.method ?? "GET") !== "GET") return json(null);
    const headers = new Headers(init?.headers);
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
    const select = url.searchParams.get("select") ?? "*";
    if (!everyColumn && select !== "*") {
      rows = rows.map((row) => Object.fromEntries(select.split(",").map((column) => {
        assert.ok(column in row, `${table} has no column ${column}`);
        return [column, row[column]];
      })));
    }
    sent.push({ table, url, rows, bytes: JSON.stringify(rows).length });
    return json(headers.get("accept")?.includes("pgrst.object") ? (rows[0] ?? null) : rows);
  };
  const api = new HostedApi(createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: {
      autoRefreshToken: false, persistSession: signedIn, detectSessionInUrl: false, storageKey: `sb-load-${++tabs}`,
      storage: { getItem: () => (signedIn ? SAVED_SIGN_IN : null), setItem: () => {}, removeItem: () => {} },
    },
  }));
  /** What opening the app does before it loads the workspace. */
  const open = async () => {
    assert.equal((await api.getSession())?.userId, ADMIN);
    return api.loadWorkspace(session);
  };
  return { api, open, sent, tables };
}

const session = {
  userId: ADMIN, email: "10@example.invalid", username: "user10", fullName: "Admin Person", jobTitle: "Administrator",
  role: "administrator", roleKey: "administrator", agencyId: AGENCY, agencyName: "Agency", agencyCode: "AG", siteId: null,
  mustChangePassword: false, expiresOn: null, platformAdmin: false, agencyStatus: "active",
  permissions: { "audit.read": true, "individuals.view": true, "individuals.discharge": true, "hr.view_staff": true },
} as unknown as SessionUser;

/** Columns the workspace never reads, by table. */
const UNREAD: Record<string, string[]> = {
  sites: ["created_at", "updated_at", "geofence_radius_m", "gps_required", "pin_set_by", "pin_set_at", "pin_source", "longitude", "latitude"],
  individuals: ["created_at", "updated_at", "intake_draft_id", "intake_draft_updated_at", "duplicate_confirmed_reason",
    "duplicate_confirmed_at", "duplicate_confirmed_by", "admission_dmh_id"],
  profiles: ["created_at", "updated_at", "home_agency_id", "must_change_password", "employment_type", "platform_admin", "deleted_at"],
  memberships: ["id", "agency_id", "created_at"],
  staff_assignments: ["id", "agency_id", "created_at"],
  documents: ["created_at", "updated_at"],
  acknowledgment_rows: ["created_at"],
  individual_profiles: ["id", "agency_id", "created_at", "updated_at"],
  obligations: ["created_at", "updated_at"],
  obligation_signatures: ["created_at"],
  clinical_renewals: ["created_at", "updated_at"],
  medications: ["created_at", "updated_at"],
  training_checklists: ["created_at", "updated_at", "staff_signature_mark", "hm_signature_mark"],
  equipment_month_logs: ["agency_id", "created_at", "updated_at"],
  emergency_drills: ["created_at", "updated_at"],
  home_safety_reports: ["created_at", "updated_at"],
  site_facts: ["agency_id", "updated_at"],
};

for (const [table, unread] of Object.entries(UNREAD)) {
  test(`a workspace load leaves the unread ${table} columns behind`, async () => {
    const { api, sent } = backend();
    await api.loadWorkspace(session);
    const requests = sent.filter((request) => request.table === table);
    assert.ok(requests.some((request) => request.rows.length), `${table} was read`);
    assert.deepEqual(unread.filter((column) => requests.some((request) => request.rows.some((row) => column in row))), []);
  });
}

test("setting up a person's checklists does not download their plan items' forms and signatures", async () => {
  const { api, sent } = backend();
  await api.loadWorkspace(session);
  const perPerson = sent.filter((request) => request.table === "obligations" && request.url.searchParams.has("individual_id"));
  assert.ok(perPerson.some((request) => request.rows.length), "the plan items were read for a person");
  for (const request of perPerson) for (const row of request.rows) {
    assert.deepEqual(Object.keys(row).sort(), ["enabled", "id", "kind", "mode", "title"]);
  }
});

test("the workspace is the same as when every column is downloaded", async (t) => {
  const trimmed = backend();
  const full = backend({ everyColumn: true });
  const workspace = await trimmed.api.loadWorkspace(session);
  assert.deepEqual(workspace, await full.api.loadWorkspace(session));
  // The comparison has something to compare.
  assert.deepEqual(workspace.individuals.map((person) => person.name), ["Person One", "Person Two"]);
  assert.deepEqual(workspace.dischargedIndividuals?.map((person) => person.name), ["Person Three"]);
  assert.deepEqual(workspace.deactivatedStaff?.map((person) => person.name), ["Former Worker"]);
  assert.equal(workspace.packets[0].rows.length, 1);
  assert.equal(workspace.planStacks[0].required.length, 2);
  assert.equal(workspace.planStacks[0].medications.length, 1);
  // The two already there, and one for each other member, which setup adds.
  assert.equal(workspace.planStacks[0].staffTraining.length, 5);
  const bytes = (sent: Sent[]) => sent.reduce((sum, request) => sum + request.bytes, 0);
  t.diagnostic(`one load: ${bytes(full.sent)} bytes with every column, ${bytes(trimmed.sent)} as requested`);
});

// Together with kept reference data (#716), the Activity columns (#717) and the
// skipped second read (#719), which all change the same load.

const REFERENCE_TABLES = ["programs", "requirement_definitions", "agency_roles", "agency_monthly_due", "agency_branding"];
/** The signed-in person's own permissions (one role, by template_key) are always read, never kept. */
const asked = (sent: Sent[], tables: string[]) => tables.filter((table) =>
  sent.some((request) => request.table === table && !request.url.searchParams.has("template_key")));
const agencyReads = (sent: Sent[]) => Object.fromEntries(Object.keys(SETUP_TABLES).map((table) => [table,
  sent.filter((request) => request.table === table && request.url.searchParams.has("agency_id")).length]));
const readsOfEach = (count: number) => Object.fromEntries(Object.keys(SETUP_TABLES).map((table) => [table, count]));
/** Every unread column a load downloaded, as "table.column". */
const waste = (sent: Sent[]) => Object.entries(UNREAD).flatMap(([table, unread]) => unread.filter((column) =>
  sent.some((request) => request.table === table && request.rows.some((row) => column in row))).map((column) => `${table}.${column}`));

test("a repeat load keeps reference data, reads setup tables once, and downloads only used columns", async (t) => {
  const { open, sent, tables } = backend({ signedIn: true });
  const first = await open();
  assert.deepEqual(asked(sent, REFERENCE_TABLES), REFERENCE_TABLES, "the first load asks for reference data");
  const firstLoad = sent.splice(0);
  const again = await open();

  assert.deepEqual(asked(sent, REFERENCE_TABLES), []);
  assert.deepEqual(agencyReads(sent), readsOfEach(1));
  assert.deepEqual(waste(sent), []);
  assert.deepEqual(asked(sent, Object.keys(UNREAD)), Object.keys(UNREAD), "records are still read every time");
  const activity = sent.filter((request) => request.table === "audit_events");
  assert.ok(activity.length && activity.every((request) => !(request.url.searchParams.get("select") ?? "*").includes("*")));

  assert.deepEqual(again, first);
  const everything = backend({ everyColumn: true, tables });
  assert.deepEqual(again, await everything.api.loadWorkspace(session));
  assert.equal(again.monthlyDue.drillDay, 10);
  assert.equal(again.requirements.length, 1);
  const size = (requests: Sent[]) => `${requests.length} reads, ${requests.reduce((sum, request) => sum + request.bytes, 0)} bytes`;
  t.diagnostic(`first load ${size(firstLoad)}; repeat load ${size(sent)}; same load, every column, nothing kept ${size(everything.sent)}`);
});

for (const table of Object.keys(SETUP_TABLES)) {
  test(`when setup adds a ${table} row, the second read is trimmed too and reference data stays kept`, async () => {
    const { open, sent, tables } = backend({ signedIn: true });
    await open();
    tables[table].pop();
    sent.length = 0;
    const workspace = await open();
    assert.deepEqual(agencyReads(sent), readsOfEach(2));
    assert.deepEqual(waste(sent), []);
    assert.deepEqual(asked(sent, REFERENCE_TABLES), []);
    assert.deepEqual(workspace, await backend({ everyColumn: true, tables }).api.loadWorkspace(session));
  });
}

test("a record someone else changed shows on a repeat load that keeps reference data", async () => {
  const { open, sent, tables } = backend({ signedIn: true });
  await open();
  sent.length = 0;
  tables.individuals[0].full_name = "Person Renamed";
  tables.medications[0].remaining_pills = 12;
  const workspace = await open();
  assert.deepEqual(asked(sent, REFERENCE_TABLES), []);
  assert.equal(workspace.individuals[0].name, "Person Renamed");
  assert.equal(workspace.planStacks[0].medications[0].remainingPills, 12);
});

for (const [what, change] of [
  ["moves house", { site_id: uuid(22) }],
  ["is discharged", { status: "discharged" }],
] as [string, Row][]) {
  test(`when a person ${what}, the trimmed load still notices and asks for requirements again`, async () => {
    const { open, sent, tables } = backend({ signedIn: true });
    await open();
    sent.length = 0;
    Object.assign(tables.individuals[0], change);
    await open();
    assert.deepEqual(asked(sent, REFERENCE_TABLES), ["requirement_definitions"]);
    assert.deepEqual(waste(sent), []);
  });
}
