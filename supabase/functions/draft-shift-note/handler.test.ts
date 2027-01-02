/**
 * draft-shift-note handler. Stubbed clients and a stubbed Vertex call only:
 * no network, no database.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { handleDraftShiftNote, profileNames, NAME_PAGE, type GenerateResult } from "./handler.ts";
import { attemptReserveMicroUsd, costMicroUsd, requestChars } from "../../../src/data/aiShiftNoteDraft.ts";

const IND = "11111111-1111-4111-8111-111111111111";
const PROG = "22222222-2222-4222-8222-222222222222";
const AG = "33333333-3333-4333-8333-333333333333";

type Rows = Record<string, unknown[]>;
type LogEntry = { table: string; op: string; row?: unknown; args?: unknown };

/** A tiny PostgREST-shaped stub: rows come from `tables`, `range` pages them, writes are logged. */
function client(tables: Rows, log: LogEntry[], who: string, errors: Record<string, boolean> = {}) {
  return {
    auth: { getUser: async () => ({ data: { user: who === "caller" ? { id: "user-1" } : null }, error: null }) },
    rpc: async (name: string, args: unknown) => {
      log.push({ table: `rpc:${name}`, op: who, args });
      if (errors[`rpc:${name}`]) return { data: null, error: { code: "XX000" } };
      return { data: tables[`rpc:${name}`]?.[0] ?? null, error: null };
    },
    from(table: string) {
      const rows = tables[table] ?? [];
      let written: { op: string; row: unknown } | null = null;
      let slice: [number, number] | null = null;
      const fail = errors[table] ? { code: "XX000" } : null;
      const result = () => (slice ? rows.slice(slice[0], slice[1] + 1) : rows);
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        in: () => q,
        order: () => q,
        limit: () => q,
        range: (from: number, to: number) => {
          slice = [from, to];
          return q;
        },
        insert: (row: unknown) => {
          written = { op: "insert", row };
          log.push({ table, op: `insert:${who}`, row });
          return q;
        },
        update: (row: unknown) => {
          written = { op: "update", row };
          log.push({ table, op: `update:${who}`, row });
          return q;
        },
        maybeSingle: async () => {
          log.push({ table, op: `read:${who}` });
          return { data: fail ? null : rows[0] ?? null, error: fail };
        },
        single: async () => {
          if (written && errors[`${written.op}:${table}`]) return { data: null, error: { code: "XX000" } };
          return { data: written ? { id: `draft-${log.length}` } : rows[0] ?? null, error: null };
        },
        then: (resolve: (v: unknown) => void) => {
          log.push({ table, op: `read:${who}` });
          resolve(fail ? { data: null, error: fail } : { data: result(), error: null });
        },
      };
      return q;
    },
  };
}

const callerTables: Rows = {
  "rpc:demo_writes_locked": [false],
  individuals: [{ id: IND, agency_id: AG, site_id: "site-1", full_name: "Indy Sample", status: "active" }],
  isp_programs: [{ id: PROG, agency_id: AG, individual_id: IND, status: "approved", goal_service: "Indy will brush", scoring_method_id: "m1" }],
  isp_program_tasks: [
    { id: "task-1", title: "Brushes teeth", instructions: "", measure_target: "", scoring_method_id: null, sort_order: 1 },
    { id: "task-2", title: "Calls Dana Guardian", instructions: "Remind Indy on Sundays", measure_target: "", scoring_method_id: null, sort_order: 2 },
  ],
  isp_scoring_methods: [{ id: "m1", levels: [{ id: "lv-yes", caption: "Yes" }, { id: "lv-no", caption: "No" }, { id: "lv-ref", caption: "Refused" }] }],
};

function adminTables(over: Partial<Rows> = {}): Rows {
  return {
    memberships: [{ role_key: "dsp", role: "dsp", user_id: "user-1", profiles: { full_name: "Dee Staffer" } }],
    "rpc:ai_reserve_note_draft": [{ status: "pending", id: "draft-reserved" }],
    individual_profiles: [{ profile: { goesBy: "Indy", sex: "F", guardians: [{ name: "Dana Guardian" }] }, individual_id: "far", goes_by: "Fargo", legal_name: null }],
    individuals: [
      { id: IND, full_name: "Indy Sample", site_id: "site-1" },
      { id: "other", full_name: "Rome Mate", site_id: "site-1" },
      { id: "far", full_name: "Pella Peer", site_id: "site-9" },
    ],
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

function run(
  opts: {
    admin?: Partial<Rows>;
    caller?: Partial<Rows>;
    errors?: Record<string, boolean>;
    generate?: (body: Record<string, unknown>) => GenerateResult | Promise<GenerateResult>;
    body?: Record<string, unknown>;
  } = {},
) {
  const log: LogEntry[] = [];
  const bodies: Record<string, unknown>[] = [];
  const req = new Request("https://x/functions/v1/draft-shift-note", {
    method: "POST",
    headers: { Authorization: "Bearer jwt", "Content-Type": "application/json" },
    body: JSON.stringify({
      individual_id: IND,
      program_id: PROG,
      input_mode: "voice",
      // S1 is what the mocked answer renders exactly; S2 carries the other names the model must never see.
      input_text: "Indy brushed her teeth. Rome Mate and Dee Staffer and Dana Guardian and Pella and Fargo were home before bed",
      ...opts.body,
    }),
  });
  const env: Record<string, string> = { SUPABASE_URL: "https://x", SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service" };
  return {
    log,
    bodies,
    response: handleDraftShiftNote(req, {
      env: (k) => env[k],
      createClient: (_u, key) =>
        key === "service"
          ? client(adminTables(opts.admin), log, "admin", opts.errors)
          : client({ ...callerTables, ...opts.caller } as Rows, log, "caller"),
      generate: async (_model, body) => {
        bodies.push(body);
        return opts.generate ? opts.generate(body) : { ok: true, json: GOOD_ANSWER, location: "us" };
      },
    }),
  };
}

const settleRow = (log: LogEntry[]) => log.find((l) => l.table === "ai_note_drafts" && l.op === "update:admin")?.row as Record<string, unknown> | undefined;
const insertRow = (log: LogEntry[]) => log.find((l) => l.table === "ai_note_drafts" && l.op === "insert:admin")?.row as Record<string, unknown> | undefined;
const reserveCall = (log: LogEntry[]) => log.find((l) => l.table === "rpc:ai_reserve_note_draft");

test("the shared demo cannot spend on a draft or leave a row", async () => {
  const { response, log } = run({ caller: { "rpc:demo_writes_locked": [true] } });
  const answer = await response;
  assert.equal(answer.status, 403);
  assert.match((await answer.json()).error, /shared demo/);
  assert.equal(reserveCall(log), undefined);
  assert.deepEqual(log.filter((l) => /^(insert|update)/.test(l.op)), []);
});

test("drafts, reserves before the call, settles at the metered cost — and the model never sees a name", async () => {
  const { response, log, bodies } = run();
  const res = await response;
  assert.equal(res.status, 200);
  const out = (await res.json()) as { draft: { summary: string; draftId: string; taskSuggestions: Array<{ status: string; levelId: string }> } };
  assert.equal(out.draft.summary, "She brushed her teeth.");
  assert.equal(out.draft.draftId, "draft-reserved");
  assert.deepEqual(out.draft.taskSuggestions.map((s) => [s.status, s.levelId]), [["accepted", "lv-yes"]]);
  const sent = JSON.stringify(bodies[0]);
  for (const word of ["Indy", "Sample", "Rome", "Dee", "Staffer", "Dana", "Guardian", "Pella", "Fargo"]) assert.ok(!sent.includes(word), `model saw ${word}`);
  assert.match(sent, /PRONOUN: she\/her/);
  assert.match(sent, /a peer/, "an individual from another house is replaced as a peer");
  // Reservation first, with the worst case for this exact request.
  const reserve = reserveCall(log)!;
  const args = reserve.args as Record<string, unknown>;
  const chars = requestChars(bodies[0]);
  assert.equal(args.p_reserve_microusd, attemptReserveMicroUsd("gemini-3.5-flash-lite", chars) * 2);
  assert.ok(log.indexOf(reserve) < log.findIndex((l) => l.table === "ai_note_drafts" && l.op === "update:admin"));
  const row = settleRow(log)!;
  assert.equal(row.status, "drafted");
  assert.equal(row.cost_microusd, costMicroUsd("gemini-3.5-flash-lite", { promptTokens: 700, cachedTokens: 0, outputTokens: 200, thinkingTokens: 0 }));
  assert.ok(Number(row.names_replaced) > 0);
  assert.ok(!("raw_output" in row), "the raw model answer is never stored");
  assert.match(String(row.raw_output_sha256), /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(row.prompt).includes("Indy"), "the stored prompt holds no names");
  assert.equal(insertRow(log), undefined, "a drafted request is one reserved row, settled — no second insert");
  // Chart reads run as the caller (RLS), never as the service role.
  for (const table of ["isp_programs", "isp_program_tasks", "isp_scoring_methods"]) {
    assert.ok(log.some((l) => l.table === table && l.op === "read:caller"), `${table} read as caller`);
    assert.ok(!log.some((l) => l.table === table && l.op === "read:admin"), `${table} not read as service`);
  }
});

test("AI off: the reservation refuses (and logs) it; no model call", async () => {
  const { response, bodies } = run({ admin: { "rpc:ai_reserve_note_draft": [{ status: "refused_off", id: "r1" }] } });
  const res = await response;
  assert.equal(res.status, 403);
  assert.equal(((await res.json()) as { code: string }).code, "ai_off");
  assert.equal(bodies.length, 0, "no model call");
});

test("cap reached: hard stop before any model call", async () => {
  const { response, bodies, log } = run({ admin: { "rpc:ai_reserve_note_draft": [{ status: "refused_cap", id: "r1" }] } });
  const res = await response;
  assert.equal(res.status, 429);
  assert.equal(((await res.json()) as { code: string }).code, "cap");
  assert.equal(bodies.length, 0);
  assert.equal(settleRow(log), undefined);
});

test("a reservation that cannot be made counts as the cap: no model call", async () => {
  const { response, bodies } = run({ errors: { "rpc:ai_reserve_note_draft": true } });
  assert.equal((await response).status, 429);
  assert.equal(bodies.length, 0);
});

test("a discharged person: refused and logged before names, reservation or model", async () => {
  const { response, bodies, log } = run({ caller: { individuals: [{ ...callerTables.individuals[0] as object, status: "discharged" }] } });
  const res = await response;
  assert.equal(res.status, 409);
  assert.equal(((await res.json()) as { code: string }).code, "discharged");
  assert.equal(bodies.length, 0);
  assert.equal(reserveCall(log), undefined);
  assert.equal(insertRow(log)!.status, "refused_discharged");
});

test("names fail closed: any failed name read stops the request before the model", async () => {
  for (const table of ["individuals", "individual_profiles"]) {
    const { response, bodies, log } = run({ errors: { [table]: true } });
    const res = await response;
    assert.equal(res.status, 503, `${table}: ${res.status}`);
    assert.equal(bodies.length, 0, `${table}: no model call`);
    assert.equal(reserveCall(log), undefined, `${table}: nothing reserved`);
    assert.deepEqual(insertRow(log)!.failure, { kind: "names_unavailable" });
  }
});

test("names are read page by page — no silent cap", async () => {
  const many = Array.from({ length: NAME_PAGE + 3 }, (_, i) => ({ id: `p${i}`, full_name: i === NAME_PAGE + 2 ? "Zed Lastpage" : `Person${i} X`, site_id: "site-2" }));
  const { response, bodies } = run({ admin: { individuals: [{ id: IND, full_name: "Indy Sample", site_id: "site-1" }, ...many] }, body: { input_text: "she brushed her teeth with Zed after dinner" } });
  assert.equal((await response).status, 200);
  assert.ok(!JSON.stringify(bodies[0]).includes("Zed"), "a name on the second page is still replaced");
});

test("an individual with no site: other individuals' names are still replaced", async () => {
  const { response, bodies } = run({ caller: { individuals: [{ ...callerTables.individuals[0] as object, site_id: null }] } });
  assert.equal((await response).status, 200);
  const sent = JSON.stringify(bodies[0]);
  for (const word of ["Rome", "Pella", "Fargo"]) assert.ok(!sent.includes(word), `model saw ${word}`);
});

test("an answer with no usage numbers is metered at the worst case, never $0", async () => {
  const noUsage = { ...GOOD_ANSWER, usageMetadata: undefined };
  const { response, log, bodies } = run({ generate: () => ({ ok: true, json: noUsage, location: "us" }) });
  assert.equal((await response).status, 200);
  const chars = requestChars(bodies[0]);
  assert.equal(settleRow(log)!.cost_microusd, attemptReserveMicroUsd("gemini-3.5-flash-lite", chars));
});

test("a transport failure after sending is metered at the worst case", async () => {
  let calls = 0;
  const { response, log, bodies } = run({
    generate: () => {
      calls += 1;
      if (calls === 1) throw new TypeError("fetch failed");
      return { ok: true, json: GOOD_ANSWER, location: "us" };
    },
  });
  const res = await response;
  const worst = attemptReserveMicroUsd("gemini-3.5-flash-lite", requestChars(bodies[0]));
  const metered = costMicroUsd("gemini-3.5-flash-lite", { promptTokens: 700, cachedTokens: 0, outputTokens: 200, thinkingTokens: 0 });
  // Retried (200): worst case for the lost call + the metered answer. Not retried: the worst case alone.
  assert.equal(settleRow(log)!.cost_microusd, res.status === 200 ? worst + metered : worst);
});

test("an HTTP error attempt is metered at the worst case like a transport failure, never $0", async () => {
  let calls = 0;
  const retried = run({ generate: () => (++calls === 1 ? { ok: false, status: 503, location: "us" } : { ok: true, json: GOOD_ANSWER, location: "us" }) });
  assert.equal((await retried.response).status, 200);
  const worst = attemptReserveMicroUsd("gemini-3.5-flash-lite", requestChars(retried.bodies[0]));
  const metered = costMicroUsd("gemini-3.5-flash-lite", { promptTokens: 700, cachedTokens: 0, outputTokens: 200, thinkingTokens: 0 });
  assert.equal(settleRow(retried.log)!.cost_microusd, worst + metered, "5xx (worst case) + the metered answer");
  const denied = run({ generate: () => ({ ok: false, status: 403, reason: "PERMISSION_DENIED", location: "us" }) });
  assert.equal((await denied.response).status, 502);
  assert.equal(settleRow(denied.log)!.cost_microusd, worst, "a failed request with one HTTP error still meters that attempt");
  const both5xx = run({ generate: () => ({ ok: false, status: 500, location: "us" }) });
  assert.equal((await both5xx.response).status, 502);
  assert.equal(settleRow(both5xx.log)!.cost_microusd, worst * 2, "two failed attempts: the full reservation stays counted");
});

test("the settled audit row carries no known name anywhere — not in task titles, captions, sources or the prompt", async () => {
  const answer = {
    ...GOOD_ANSWER,
    candidates: [
      {
        content: {
          parts: [
            {
              text: JSON.stringify({
                sentences: [{ text: "She called a family member with a roommate.", sources: ["S1"], confidence: "high" }],
                task_suggestions: [
                  { task: "T2", level: "L1", comment: "", sources: ["S1"], confidence: "high" },
                  { task: "T1", level: "L1", comment: "", sources: ["S1"], confidence: "high" },
                ],
                not_mentioned: [],
                follow_ups: ["Did she call anyone else?"],
              }),
            },
          ],
        },
        finishReason: "STOP",
      },
    ],
  };
  const { response, log } = run({
    caller: { isp_scoring_methods: [{ id: "m1", levels: [{ id: "lv-yes", caption: "Yes with Dee Staffer" }, { id: "lv-no", caption: "No" }] }] },
    body: { input_text: "Indy called Dana Guardian with Rome Mate and Dee Staffer said Pella and Fargo were out" },
    generate: () => ({ ok: true, json: answer, location: "us" }),
  });
  const res = await response;
  assert.equal(res.status, 200);
  const returned = await res.text();
  const row = settleRow(log)!;
  const stored = JSON.stringify(row);
  for (const word of ["Indy", "Sample", "Rome", "Mate", "Dee", "Staffer", "Dana", "Guardian", "Pella", "Fargo"]) {
    assert.ok(!stored.includes(word), `settled row contains ${word}`);
    assert.ok(!returned.includes(word), `response contains ${word}`);
  }
  const result = row.result as { taskSuggestions: Array<{ taskId: string; taskTitle: string; levelCaption: string }> };
  const call = result.taskSuggestions.find((s) => s.taskId === "task-2")!;
  assert.equal(call.taskTitle, "Calls a family member");
  assert.equal(call.levelCaption, "Yes with staff");
});

test("if the settle cannot be written, no draft is returned (the reservation stays counted)", async () => {
  const { response, bodies } = run({ errors: { "update:ai_note_drafts": true } });
  const res = await response;
  assert.equal(res.status, 500);
  assert.equal(bodies.length, 1);
  assert.equal(((await res.json()) as { draft?: unknown }).draft, undefined);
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

test("a malformed answer is retried once, then fails plainly; only its hash is kept", async () => {
  const { response, bodies, log } = run({
    generate: () => ({ ok: true, json: { candidates: [{ content: { parts: [{ text: "not json" }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 2 } }, location: "us" }),
  });
  const res = await response;
  assert.equal(res.status, 502);
  assert.equal(((await res.json()) as { code: string }).code, "failed");
  assert.equal(bodies.length, 2);
  const row = settleRow(log)!;
  assert.equal(row.status, "failed");
  assert.ok(!JSON.stringify(row).includes("not json"));
  assert.match(String(row.raw_output_sha256), /^[0-9a-f]{64}$/);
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

test("name check: role words only, from the same full list — no model, no reservation", async () => {
  const { response, bodies, log } = run({ body: { action: "name_check", input_text: "", text: "She and Fargo went out. Staff helped." } });
  const res = await response;
  assert.equal(res.status, 200);
  assert.deepEqual(((await res.json()) as { roles: string[] }).roles, ["peer"]);
  assert.equal(bodies.length, 0);
  assert.equal(reserveCall(log), undefined);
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
