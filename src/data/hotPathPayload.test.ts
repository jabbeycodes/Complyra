/**
 * Supabase egress, item 3: what the busiest reads download.
 *
 * The real HostedApi and the real Supabase client run here; only the network
 * is a stand-in. It answers like PostgREST (chosen columns, filters, order,
 * limit, Prefer) and counts the bytes it sends. Row shapes and sizes follow
 * the hosted tables on Jan 1, 2027.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/hotPathPayload.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import type { SessionUser } from "./types";

type Row = Record<string, unknown>;
interface Sent { table: string; method: string; url: URL; rows: Row[]; bytes: number }

const AGENCY = "0a7c2b1e-1111-4222-8333-444455556666";
const USER = "1b8d3c2f-1111-4222-8333-444455556666";
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** `a,b:c->d,e!left(f)` → its top-level parts. */
const columnsOf = (select: string) => select.split(/,(?![^(]*\))/);

function project(row: Row, select: string): Row {
  const out: Row = {};
  for (const part of columnsOf(select)) {
    if (part === "*") {
      for (const [key, value] of Object.entries(row)) if (key !== "notification_reads") out[key] = value;
      continue;
    }
    const embed = /^(\w+)!left\(\w+\)$/.exec(part);
    if (embed) { out[embed[1]] = row[embed[1]]; continue; }
    const [alias, path] = part.includes(":") ? part.split(":") : [part, part];
    const [column, key] = path.split("->");
    assert.ok(column in row, `the table has no column ${column}`);
    out[alias] = key ? ((row[column] as Row)?.[key] ?? null) : row[column];
  }
  return out;
}

function backend(tables: Record<string, Row[]>) {
  const sent: Sent[] = [];
  const fetchStub = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.replace(/^\/rest\/v1\//, "");
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    const params = url.searchParams;
    let rows: Row[];
    if (method === "POST" && !table.startsWith("rpc/")) {
      const body = JSON.parse(String(init?.body)) as Row | Row[];
      rows = (Array.isArray(body) ? body : [body]).map((row, i) => ({ id: uuid(9000 + i), created_at: "2027-01-01T12:00:00+00:00", ...row }));
      (tables[table] ??= []).push(...rows);
      if (!headers.get("prefer")?.includes("return=representation")) rows = [];
    } else {
      rows = (tables[table] ?? []).filter((row) => [...params].every(([column, rule]) => {
        if (!(column in row)) return true;
        const value = row[column];
        if (rule.startsWith("eq.")) return String(value) === rule.slice(3);
        if (rule === "is.null") return value === null;
        if (rule.startsWith("in.(")) return rule.slice(4, -1).split(",").includes(String(value));
        if (rule.startsWith("gte.")) return String(value) >= rule.slice(4);
        if (rule.startsWith("lte.")) return String(value) <= rule.slice(4);
        throw new Error(`no rule for ${column}=${rule}`);
      }));
      const order = params.get("order")?.split(",").map((part) => part.split(".")) ?? [];
      rows = [...rows].sort((a, b) => {
        for (const [column, direction] of order) {
          const compared = String(a[column]).localeCompare(String(b[column]));
          if (compared) return direction === "desc" ? -compared : compared;
        }
        return 0;
      });
      const offset = Number(params.get("offset") ?? 0);
      rows = rows.slice(offset, offset + Number(params.get("limit") ?? 1000));
    }
    rows = rows.map((row) => project(row, params.get("select") ?? "*"));
    const one = headers.get("accept")?.includes("pgrst.object");
    const body = JSON.stringify(one ? (rows[0] ?? null) : rows);
    sent.push({ table, method, url, rows, bytes: rows.length ? body.length : 0 });
    return new Response(body, { status: method === "POST" ? 201 : 200, headers: { "content-type": "application/json" } });
  };
  const client = createClient("http://backend.test", "anon", {
    global: { fetch: fetchStub as typeof fetch },
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
  const api = new HostedApi(client);
  return { api, sent, to: (table: string) => sent.filter((request) => request.table === table) };
}

function session(roleKey = "administrator"): SessionUser {
  return {
    userId: USER, email: "person@example.invalid", username: "person", fullName: "Signed-in person", jobTitle: roleKey,
    role: roleKey, roleKey, agencyId: AGENCY, agencyName: "Agency", agencyCode: "AG", siteId: null,
    mustChangePassword: false, expiresOn: null, platformAdmin: false, agencyStatus: "active",
    permissions: { "audit.read": true, "individuals.view": true, "hr.view_staff": true, "recognition.review_dsp": true },
  } as unknown as SessionUser;
}

const total = (requests: Sent[]) => requests.reduce((sum, request) => sum + request.bytes, 0);
const unused = (requests: Sent[], columns: string[]) =>
  columns.filter((column) => requests.some((request) => request.rows.some((row) => column in row)));

/** The busiest hosted seat: 308 visible notices, 280 of them unread. */
function notices(): Row[] {
  return Array.from({ length: 308 }, (_, i) => ({
    id: uuid(i), agency_id: AGENCY, user_id: i % 2 ? USER : null, role_key: i % 2 ? null : "administrator",
    type: "med.unrecorded", title: "Unmarked medication", body: "A dose at this home has no mark yet. ".repeat(3),
    deep_link: "/mar", entity_type: "site", entity_id: uuid(5000 + i),
    dedupe_key: `med.unrecorded:${uuid(5000 + i)}:2027-01-01:${USER}`.padEnd(95, "0"),
    // Microseconds, and pairs that share one instant — as a sweep writes them.
    created_at: new Date(Date.parse("2027-01-01T12:00:00Z") - Math.floor(i / 2) * 60_000).toISOString().replace("Z", "123+00:00"),
    // 20 read directly; 8 more read by this person through notification_reads.
    read_at: i % 15 === 1 && i < 300 ? "2027-01-01T13:00:00+00:00" : null,
    notification_reads: i % 38 === 0 && i < 300 ? [{ read_at: "2027-01-01T13:00:00+00:00" }] : [],
  }));
}

test("the bell downloads each notice once, without the columns it never reads", async (t) => {
  const rows = notices();
  const { api, to } = backend({ notifications: rows });
  (api as any).getSession = async () => session();
  const listed = await api.listNotifications({ sweep: false });

  // What the bell holds: the newest 100, and every unread notice however old.
  const readAt = (row: Row) => row.read_at ?? (row.notification_reads as Row[])[0]?.read_at ?? null;
  const newest = [...rows].sort((a, b) =>
    String(b.created_at).localeCompare(String(a.created_at)) || String(b.id).localeCompare(String(a.id)));
  const expected = newest.filter((row, i) => i < 100 || !readAt(row));
  assert.deepEqual(new Set(listed.map((row) => row.id)), new Set(expected.map((row) => row.id)));
  assert.equal(listed.length, expected.length);
  for (const row of listed) {
    const stored = rows.find((candidate) => candidate.id === row.id)!;
    assert.equal(row.read_at, readAt(stored));
    for (const column of ["user_id", "type", "title", "body", "deep_link", "entity_type", "entity_id", "created_at"] as const)
      assert.equal(row[column], stored[column], column);
  }

  const reads = to("notifications");
  t.diagnostic(`bell: ${total(reads)} bytes in ${reads.length} requests`);
  const ids = reads.flatMap((request) => request.rows.map((row) => row.id));
  const repeated = ids.length - new Set(ids).size;
  assert.ok(repeated <= 2, `${repeated} notices were downloaded twice`);
  assert.deepEqual(unused(reads, ["agency_id", "role_key", "dedupe_key"]), []);
});

test("the Activity list leaves each entry's stored before/after on the server", async (t) => {
  const permissions = Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`capability.number_${i}`, true]));
  const event = (i: number, action: string, detail: string, metadata: Row): Row => ({
    id: uuid(i), agency_id: AGENCY, actor_id: USER, action, target_type: "agency_role", target_id: uuid(i), detail, metadata,
    created_at: new Date(Date.parse("2027-01-01T12:00:00Z") - i * 60_000).toISOString(),
  });
  const { api, to } = backend({
    audit_events: [
      event(0, "staff_assignment.added", "Assigned to one person at house Maple", { kind: "person", individual_id: uuid(700), staff_id: USER }),
      event(1, "staff_assignment.added", "Assigned to house Maple", { kind: "house", individual_id: null }),
      ...Array.from({ length: 38 }, (_, i) =>
        event(i + 2, "role.updated", "Changed a role", { template_key: "dsp", before: permissions, after: permissions })),
    ],
    individuals: [{ id: uuid(700), full_name: "Test Person" }],
  });
  const activity = await api.listActivity(session());

  assert.equal(activity.length, 40);
  assert.equal(activity[0].detail, "Assigned to Test Person at house Maple");
  assert.equal(activity[1].detail, "Assigned to house Maple");
  assert.equal(activity[2].detail, "Changed a role");
  assert.equal(activity[2].time, new Date(Date.parse("2027-01-01T11:58:00Z")).toISOString());

  const reads = to("audit_events");
  t.diagnostic(`Activity: ${total(reads)} bytes`);
  assert.deepEqual(unused(reads, ["metadata", "agency_id", "actor_id", "target_type", "target_id"]), []);
});

test("a training profile downloads only the line columns it shows", async (t) => {
  const { api, to } = backend({
    profiles: [{ id: USER, full_name: "Signed-in person" }],
    training_requirements: Array.from({ length: 77 }, (_, i) => ({
      id: uuid(i), agency_id: AGENCY, user_id: USER, topic_id: "chk-1-04", individual_id: null, site_id: null,
      source: "checklist", plan_version_id: null, delegation_id: null, status: "pending", due_on: "2027-02-01",
      title_snapshot: `Line ${i} as it was assigned`, template_version: 3,
      created_at: new Date(Date.parse("2026-12-01T12:00:00Z") + (77 - i) * 1000).toISOString(),
    })),
  });
  (api as any).getSession = async () => session();
  const profile = await api.getStaffTrainingProfile(USER);

  // Oldest first, as the table was asked to sort them.
  assert.deepEqual(profile.requirements.map((line) => line.topicTitle),
    Array.from({ length: 77 }, (_, i) => `Line ${76 - i} as it was assigned`));
  assert.equal(profile.requirements[0].source, "checklist");
  assert.equal(profile.requirements[0].dueOn, "2027-02-01");
  assert.equal(profile.requirements[0].userId, USER);

  const reads = to("training_requirements");
  t.diagnostic(`training lines: ${total(reads)} bytes`);
  assert.deepEqual(unused(reads, ["agency_id", "plan_version_id", "delegation_id", "template_version", "created_at"]), []);
});

test("assigning someone to a person does not send their new checklist back", async (t) => {
  const { api, to } = backend({ training_requirements: [] });
  await (api as any).p2GenerateForNewAssignment(session(), uuid(1), { id: uuid(2), site_id: uuid(3), full_name: "Test Person" });
  const writes = to("training_requirements").filter((request) => request.method === "POST");
  const audit = JSON.stringify(to("audit_events").length);
  t.diagnostic(`new checklist: ${total(writes)} bytes back, ${audit} Activity entry`);
  assert.equal(writes.length, 2);
  assert.ok(writes.every((request) => request.rows.length > 0), "the count still comes from the rows the database saved");
  assert.ok(writes.every((request) => request.rows.every((row) => Object.keys(row).join() === "id")), "only the ids come back");
});

test("the monthly recognition cap reads this month's awards, not every award ever given", async (t) => {
  const now = new Date();
  const award = (i: number, created: Date): Row => ({
    id: uuid(i), agency_id: AGENCY, actor_id: USER, action: "recognition.award", target_type: "profile", target_id: uuid(1),
    detail: "points=10;recipient=x;reason=Kind work", metadata: {}, created_at: created.toISOString(),
  });
  const { api, to } = backend({
    audit_events: [award(0, now), ...Array.from({ length: 200 }, (_, i) => award(i + 1, new Date(now.getTime() - (62 + i) * 86_400_000)))],
  });
  (api as any).getSession = async () => session();
  (api as any).loadOperatingRules = async () => ({ recognitionMonthlyCap: 15 });
  await assert.rejects(
    api.awardRecognitionPoints({ recipientId: uuid(1), points: 10, reason: "Kind work" } as never),
    /You have 5 left/, "10 already given this month counts against a cap of 15");
  const reads = to("audit_events");
  t.diagnostic(`awards: ${total(reads)} bytes`);
  assert.deepEqual(reads.map((request) => [request.method, request.rows.length]), [["GET", 1]]);
});
