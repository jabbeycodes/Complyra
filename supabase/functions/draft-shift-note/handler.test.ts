/**
 * draft-shift-note handler. Stubbed clients and a stubbed Vertex call only:
 * no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDraftShiftNote, profileNames, type GenerateResult } from "./handler.ts";

const IND = "11111111-1111-4111-8111-111111111111";
const PROG = "22222222-2222-4222-8222-222222222222";
const AG = "33333333-3333-4333-8333-333333333333";

type Rows = Record<string, unknown[]>;

/** A tiny PostgREST-shaped stub: filters are recorded, rows come from `tables`. */
function client(tables: Rows, log: { table: string; op: string; row?: unknown }[], who: string) {
  return {
    auth: { getUser: async () => ({ data: { user: who === "caller" ? { id: "user-1" } : null }, error: null }) },
    rpc: async (name: string) => {
      log.push({ table: `rpc:${name}`, op: who });
      return { data: tables[`rpc:${name}`]?.[0] ?? 0, error: null };
    },
    from(table: string) {
      const rows = tables[table] ?? [];
      let inserted: unknown = null;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        insert: (row: unknown) => {
          inserted = row;
          log.push({ table, op: `insert:${who}`, row });
          return q;
        },
        maybeSingle: async () => {
          log.push({ table, op: `read:${who}` });
          return { data: rows[0] ?? null, error: null };
        },
        single: async () => ({ data: inserted ? { id: `draft-${log.length}` } : rows[0] ?? null, error: null }),
        then: (resolve: (v: unknown) => void) => {
          log.push({ table, op: `read:${who}` });
          resolve({ data: rows, error: null });
        },
      };
      return q;
    },
  };
}

const callerTables: Rows = {
  individuals: [{ id: IND, agency_id: AG, site_id: "site-1", full_name: "Indy Sample" }],
  isp_programs: [{ id: PROG, agency_id: AG, individual_id: IND, status: "approved", goal_service: "Indy will brush", scoring_method_id: "m1" }],
  isp_program_tasks: [{ id: "task-1", title: "Brushes teeth", instructions: "", measure_target: "", scoring_method_id: null, sort_order: 1 }],
  isp_scoring_methods: [{ id: "m1", levels: [{ id: "lv-yes", caption: "Yes" }, { id: "lv-no", caption: "No" }, { id: "lv-ref", caption: "Refused" }] }],
};

function adminTables(over: Partial<Rows> = {}): Rows {
  return {
    memberships: [{ role_key: "dsp", role: "dsp", profiles: { full_name: "Dee Staffer" } }],
    agency_ai_settings: [{ ai_processing_enabled: true, note_drafting_enabled: true, monthly_ai_cap_cents: 2500 }],
    "rpc:ai_agency_month_spend": [1000],
    individual_profiles: [{ profile: { goesBy: "Indy", sex: "F", guardians: [{ name: "Dana Guardian" }] } }],
    individuals: [{ id: IND, full_name: "Indy Sample" }, { id: "other", full_name: "Rome Mate" }],
    platform_ai_settings: [{ drafting_model: "gemini-3.5-flash-lite" }],
    ai_note_drafts: [],
    ...over,
  } as Rows;
}

const GOOD_ANSWER = {
  candidates: [
    {
      content: {
        parts: [
          {
            text: JSON.stringify({
              sentences: [{ text: "She brushed her teeth.", sources: ["S1"], confidence: "high" }],
              task_suggestions: [{ task: "T1", level: "L1", comment: "she brushed her teeth", sources: ["S1"], confidence: "high" }],
              not_mentioned: [],
              follow_ups: [],
            }),
          },
        ],
      },
      finishReason: "STOP",
    },
  ],
  usageMetadata: { promptTokenCount: 700, candidatesTokenCount: 200 },
};

function run(opts: { admin?: Partial<Rows>; generate?: (body: Record<string, unknown>) => GenerateResult | Promise<GenerateResult>; body?: Record<string, unknown> } = {}) {
  const log: { table: string; op: string; row?: unknown }[] = [];
  const bodies: Record<string, unknown>[] = [];
  const req = new Request("https://x/functions/v1/draft-shift-note", {
    method: "POST",
    headers: { Authorization: "Bearer jwt", "Content-Type": "application/json" },
    body: JSON.stringify({
      individual_id: IND,
      program_id: PROG,
      input_mode: "voice",
      input_text: "Indy brushed her teeth before bed with Rome Mate and Dee Staffer and Dana Guardian",
      note_date: "2026-12-20",
      begin_time: "14:00",
      end_time: "22:00",
      ...opts.body,
    }),
  });
  const env: Record<string, string> = { SUPABASE_URL: "https://x", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" };
  return {
    log,
    bodies,
    response: handleDraftShiftNote(req, {
      env: (k) => env[k],
      createClient: (_u, key) => client(key === "service" ? adminTables(opts.admin) : callerTables, log, key === "service" ? "admin" : "caller"),
      generate: async (_model, body) => {
        bodies.push(body);
        return opts.generate ? opts.generate(body) : { ok: true, json: GOOD_ANSWER, location: "us" };
      },
    }),
  };
}

test("drafts, checks, audits — and the model never sees a name", async () => {
  const { response, log, bodies } = run();
  const res = await response;
  assert.equal(res.status, 200);
  const out = (await res.json()) as { draft: { summary: string; draftId: string; taskSuggestions: Array<{ status: string; levelId: string }> } };
  assert.equal(out.draft.summary, "She brushed her teeth.");
  assert.ok(out.draft.draftId);
  assert.deepEqual(out.draft.taskSuggestions.map((s) => [s.status, s.levelId]), [["accepted", "lv-yes"]]);
  const sent = JSON.stringify(bodies[0]);
  for (const word of ["Indy", "Sample", "Rome", "Dee", "Staffer", "Dana", "Guardian"]) assert.ok(!sent.includes(word), `model saw ${word}`);
  assert.match(sent, /PRONOUN: she\/her/);
  const auditRow = log.find((l) => l.op === "insert:admin")!.row as Record<string, unknown>;
  assert.equal(auditRow.status, "drafted");
  assert.equal(auditRow.staff_user_id, "user-1");
  assert.ok(Number(auditRow.cost_microusd) > 0);
  assert.equal(auditRow.names_replaced, 4);
  assert.ok(!JSON.stringify(auditRow.prompt).includes("Indy"), "the stored prompt holds no names");
  // Chart reads run as the caller (RLS), never as the service role.
  for (const table of ["isp_programs", "isp_program_tasks", "isp_scoring_methods"]) {
    assert.ok(log.some((l) => l.table === table && l.op === "read:caller"), `${table} read as caller`);
    assert.ok(!log.some((l) => l.table === table && l.op === "read:admin"), `${table} not read as service`);
  }
});

test("AI off: refused with a plain message, and the refusal is logged", async () => {
  const { response, log, bodies } = run({ admin: { agency_ai_settings: [{ ai_processing_enabled: true, note_drafting_enabled: false, monthly_ai_cap_cents: 2500 }] } });
  const res = await response;
  assert.equal(res.status, 403);
  assert.equal(((await res.json()) as { code: string }).code, "ai_off");
  assert.equal(bodies.length, 0, "no model call");
  assert.equal((log.find((l) => l.op === "insert:admin")!.row as { status: string }).status, "refused_off");
});

test("cap reached: hard stop before any model call", async () => {
  const { response, bodies, log } = run({ admin: { "rpc:ai_agency_month_spend": [25_000_000] } });
  const res = await response;
  assert.equal(res.status, 429);
  assert.equal(((await res.json()) as { code: string }).code, "cap");
  assert.equal(bodies.length, 0);
  assert.equal((log.find((l) => l.op === "insert:admin")!.row as { status: string }).status, "refused_cap");
});

test("a role that cannot enter notes is refused", async () => {
  const { response, bodies } = run({ admin: { memberships: [{ role_key: "auditor", role: "auditor" }] } });
  assert.equal((await response).status, 403);
  assert.equal(bodies.length, 0);
});

test("too little to draft from is refused before anything else", async () => {
  const { response, bodies } = run({ body: { input_text: "good shift" } });
  const res = await response;
  assert.equal(res.status, 400);
  assert.equal(((await res.json()) as { code: string }).code, "too_short");
  assert.equal(bodies.length, 0);
});

test("a malformed answer is retried once, then fails plainly and is logged", async () => {
  const { response, bodies, log } = run({
    generate: () => ({ ok: true, json: { candidates: [{ content: { parts: [{ text: "not json" }] } }] }, location: "us" }),
  });
  const res = await response;
  assert.equal(res.status, 502);
  assert.equal(((await res.json()) as { code: string }).code, "failed");
  assert.equal(bodies.length, 2);
  const row = log.find((l) => l.op === "insert:admin")!.row as { status: string; raw_output: string };
  assert.equal(row.status, "failed");
  assert.equal(row.raw_output, "not json");
});

test("a 429 from Vertex is retried; a 403 is not", async () => {
  let calls = 0;
  const retried = run({ generate: () => (++calls === 1 ? { ok: false, status: 429, location: "us" } : { ok: true, json: GOOD_ANSWER, location: "us" }) });
  assert.equal((await retried.response).status, 200);
  assert.equal(retried.bodies.length, 2);
  const denied = run({ generate: () => ({ ok: false, status: 403, reason: "PERMISSION_DENIED", location: "us" }) });
  assert.equal((await denied.response).status, 502);
  assert.equal(denied.bodies.length, 1);
});

test("cover-page names are collected by role", () => {
  assert.deepEqual(
    profileNames({ goesBy: "Indy", guardians: [{ name: "Dana G" }], serviceCoordinator: "Cory C", providerContacts: [{ name: "Doc D" }] }),
    [
      { name: "Indy", role: "individual" },
      { name: "Dana G", role: "family" },
      { name: "Cory C", role: "contact" },
      { name: "Doc D", role: "contact" },
    ],
  );
  assert.deepEqual(profileNames(null), []);
});
