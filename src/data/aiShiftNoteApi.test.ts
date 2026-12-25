/**
 * AI Phase 2 slice 1 — the drafting API, local demo and hosted.
 * The note is still saved and signed through saveShiftNote; the draft only
 * links to it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi, aiDraftColumnMissing } from "./hostedApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_NURSE_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import { waiverServiceNames } from "./shiftNotes";
import { ESIGN_CONSENT_VERSION } from "../features/signatures/signatureUtils";
import { mapOperatorAiSetup, capCentsFromDollars } from "./operatorAi";
import { mergeDraftIntoSummary } from "./aiShiftNote";

const PNG_1X1 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

async function dspWithChart() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await api.loadWorkspace(admin);
  const person = workspace.individuals.find((i) => i.name === "Ellis Hart")!;
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  await api.adoptSignature({
    signatureDataUrl: PNG_1X1,
    initialsDataUrl: PNG_1X1,
    consentTextVersion: ESIGN_CONSENT_VERSION,
    consentGiven: true,
  });
  const chart = await api.getIspData(person.id);
  const program = chart.programs.find((row) => row.status === "approved")!;
  // The existing progress-note rule needs the PCSP goal on the plan.
  const stored = store.db.ispPrograms.find((row) => row.id === program.id)!;
  stored.goalService = "Increase independence in daily living skills.";
  if (program.requiresAcknowledgement) await api.acknowledgeIspProgram(program.id);
  return { api, person, program, dsp };
}

const yesterday = () => addDaysIso(centralTodayIso(), -1);

test("local demo: a draft from the DSP's words names nobody and links to the signed note", async () => {
  const { api, person, program, dsp } = await dspWithChart();
  assert.deepEqual(await api.getNoteDraftingStatus(), { enabled: true, capReached: false });
  const firstName = person.name.split(" ")[0];
  const draft = await api.draftShiftNote({
    individualId: person.id,
    programId: program.id,
    inputMode: "typed",
    inputText: `${firstName} folded towels with ${dsp.fullName}\n${firstName} watched a movie after`,
  });
  assert.ok(draft.draftId);
  assert.equal(draft.model, "local-demo");
  assert.ok(draft.summary.length > 0);
  for (const part of [...person.name.split(" "), ...dsp.fullName.split(" ")]) {
    assert.ok(!draft.summary.includes(part), `draft names ${part}`);
  }
  assert.ok(draft.namesReplacedInInput >= 3);

  const noteId = await api.saveShiftNote({
    individualId: person.id,
    programId: program.id,
    noteDate: yesterday(),
    shift: "3p–11p",
    beginTime: "15:00",
    endTime: "23:00",
    waiverService: waiverServiceNames()[0],
    summary: draft.summary,
    timeSpentMinutes: 480,
    scores: [],
    aiDraftId: draft.draftId,
  });
  const chart = await api.getIspData(person.id);
  assert.equal(chart.notes.find((n) => n.id === noteId)?.aiDraftId, draft.draftId);

  // One draft, one note.
  await assert.rejects(
    () =>
      api.saveShiftNote({
        individualId: person.id,
        programId: program.id,
        noteDate: yesterday(),
        shift: "7a–3p",
        beginTime: "07:00",
        endTime: "15:00",
        waiverService: waiverServiceNames()[0],
        summary: "Another note.",
        timeSpentMinutes: 480,
        scores: [],
        aiDraftId: draft.draftId,
      }),
    /not yours/,
  );
});

test("local demo: too few words, and another person's draft, are refused", async () => {
  const { api, person, program } = await dspWithChart();
  await assert.rejects(
    () => api.draftShiftNote({ individualId: person.id, programId: program.id, inputMode: "typed", inputText: "good shift" }),
    /few details/,
  );
  const draft = await api.draftShiftNote({
    individualId: person.id,
    programId: program.id,
    inputMode: "voice",
    inputText: "she set the table and helped with dishes",
  });
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await api.adoptSignature({
    signatureDataUrl: PNG_1X1,
    initialsDataUrl: PNG_1X1,
    consentTextVersion: ESIGN_CONSENT_VERSION,
    consentGiven: true,
  });
  if (program.requiresAcknowledgement) await api.acknowledgeIspProgram(program.id);
  await assert.rejects(
    () =>
      api.saveShiftNote({
        individualId: person.id,
        programId: program.id,
        noteDate: yesterday(),
        shift: "3p–11p",
        beginTime: "15:00",
        endTime: "23:00",
        waiverService: waiverServiceNames()[0],
        summary: draft.summary,
        timeSpentMinutes: 480,
        scores: [],
        aiDraftId: draft.draftId,
      }),
    /not yours/,
  );
});

test("operator: drafting needs the agency AI switch; turning it off hides drafting from DSPs", async () => {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const agencyId = admin.agencyId;
  // Act as the platform operator.
  const profile = store.db.profiles.find((p) => p.id === admin.userId)!;
  (profile as { platformAdmin?: boolean }).platformAdmin = true;
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await assert.rejects(
    () => api.operatorSetAgencyNoteDrafting({ agencyId, enabled: true, monthlyCapCents: 2500 }),
    /Turn AI on/,
  );
  await api.operatorSetAgencyNoteDrafting({ agencyId, enabled: false, monthlyCapCents: 1000 });
  const setup = await api.operatorAiSetup();
  const row = setup.agencies.find((a) => a.agencyId === agencyId)!;
  assert.equal(row.noteDraftingEnabled, false);
  assert.equal(row.monthlyAiCapCents, 1000);
  assert.equal(setup.platform.draftingModel, "gemini-3.5-flash-lite");
  await api.operatorSetDraftingModel("gemini-2.5-flash-lite");
  assert.equal((await api.operatorAiSetup()).platform.draftingModel, "gemini-2.5-flash-lite");
  await api.signIn(login(DEMO_DSP_USERNAME));
  assert.deepEqual(await api.getNoteDraftingStatus(), { enabled: false, capReached: false });
});

test("operator view maps drafting fields; cap input is whole dollars", () => {
  const setup = mapOperatorAiSetup({
    platform: { default_model: "gemini-2.5-flash", drafting_model: "gemini-3.5-flash-lite" },
    agencies: [
      {
        agency_id: "a",
        name: "A",
        agency_code: "A",
        enabled: true,
        note_drafting_enabled: true,
        monthly_ai_cap_cents: 2500,
        month_spend_microusd: 123456,
        month_drafts: 7,
        month_drafts_signed: 5,
      },
    ],
  });
  assert.equal(setup.platform.draftingModel, "gemini-3.5-flash-lite");
  assert.deepEqual(
    [setup.agencies[0].noteDraftingEnabled, setup.agencies[0].monthlyAiCapCents, setup.agencies[0].monthSpendMicroUsd, setup.agencies[0].monthDrafts, setup.agencies[0].monthDraftsSigned],
    [true, 2500, 123456, 7, 5],
  );
  assert.equal(capCentsFromDollars("25"), 2500);
  assert.equal(capCentsFromDollars("$12.50"), 1250);
  assert.throws(() => capCentsFromDollars("-1"), /between/);
  assert.equal(mergeDraftIntoSummary("Typed.", "Drafted.", "append"), "Typed. Drafted.");
  assert.equal(mergeDraftIntoSummary("Typed.", "Drafted.", "replace"), "Drafted.");
});

// ---------------------------------------------------------------------------
// Hosted
// ---------------------------------------------------------------------------

function hostedStub(opts: { roleKey?: string; status?: unknown; statusError?: unknown; insertFailsWithColumn?: boolean; invoke?: unknown }) {
  const inserts: Record<string, unknown>[] = [];
  const rpcs: { name: string; args: unknown }[] = [];
  const invokes: { name: string; body: unknown }[] = [];
  const programRow = {
    id: "prog-1", agency_id: "agency-1", individual_id: "ind-1", plan_year: "2026", name: "ISP",
    effective_on: "2026-01-01", expires_on: "2026-12-31", scoring_method_id: "m1", status: "approved", goal_service: "Goal",
  };
  const query = (table: string) => {
    let payload: Record<string, unknown> | null = null;
    const q = {
      select: () => q, eq: () => q, is: () => q, in: () => q, lt: () => q, gt: () => q, order: () => q, limit: () => q, delete: () => q,
      insert: (p: Record<string, unknown>) => {
        payload = p;
        if (table === "shift_notes") inserts.push(p);
        return q;
      },
      update: () => q,
      single: async () => {
        if (table === "shift_notes" && payload) {
          if (opts.insertFailsWithColumn && "ai_draft_id" in payload) {
            return { data: null, error: { code: "PGRST204", message: "Could not find the 'ai_draft_id' column of 'shift_notes' in the schema cache" } };
          }
          return { data: { id: "note-new" }, error: null };
        }
        return table === "isp_programs" ? { data: programRow, error: null } : { data: null, error: null };
      },
      maybeSingle: async () => (table === "isp_scoring_methods" ? { data: { levels: [] }, error: null } : { data: null, error: null }),
      then: (resolve: (v: unknown) => void) => resolve({ data: table === "isp_scoring_methods" ? [{ id: "m1", levels: [] }] : [], error: null }),
    };
    return q;
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "user-1", email: "dsp@example.invalid" } } }) },
    rpc: async (name: string, args: unknown) => {
      rpcs.push({ name, args });
      if (name === "login_context") {
        return {
          data: {
            profile: { id: "user-1", full_name: "Dee DSP", email: "dsp@example.invalid", job_title: "DSP", username: "d", must_change_password: false, platform_admin: false },
            membership: { agency_id: "agency-1", role: opts.roleKey ?? "dsp", role_key: opts.roleKey ?? "dsp", site_id: "site-1", expires_on: null },
            agency: { id: "agency-1", name: "Agency", agency_code: "AG-MO", status: "active" },
          },
          error: null,
        };
      }
      if (name === "ai_note_drafting_status") return { data: opts.status ?? null, error: opts.statusError ?? null };
      return { data: null, error: null };
    },
    from: (table: string) => query(table),
    functions: {
      invoke: async (name: string, { body }: { body: unknown }) => {
        invokes.push({ name, body });
        return { data: opts.invoke ?? null, error: null };
      },
    },
    storage: { from: () => ({ download: async () => ({ data: null, error: { message: "none" } }) }) },
  };
  return { api: new HostedApi(client as unknown as SupabaseClient), inserts, rpcs, invokes };
}

test("hosted: drafting status reads the agency RPC; a database without the migration means off", async () => {
  const on = hostedStub({ status: { enabled: true, cap_reached: false } });
  assert.deepEqual(await on.api.getNoteDraftingStatus(), { enabled: true, capReached: false });
  assert.deepEqual(on.rpcs.find((r) => r.name === "ai_note_drafting_status")?.args, { p_agency_id: "agency-1" });
  const missing = hostedStub({ statusError: { code: "PGRST202", message: "function not found" } });
  assert.deepEqual(await missing.api.getNoteDraftingStatus(), { enabled: false, capReached: false });
});

test("hosted: the switch, the cap and the role each read as themselves; a failed read is never reported as off", async () => {
  const off = hostedStub({ status: { enabled: false, cap_reached: false } });
  assert.deepEqual(await off.api.getNoteDraftingStatus(), { enabled: false, capReached: false });
  const cap = hostedStub({ status: { enabled: true, cap_reached: true } });
  assert.deepEqual(await cap.api.getNoteDraftingStatus(), { enabled: true, capReached: true });
  for (const roleKey of ["administrator", "program_manager", "house_manager", "nurse", "dsp"]) {
    const able = hostedStub({ status: { enabled: true, cap_reached: false }, roleKey });
    assert.deepEqual(await able.api.getNoteDraftingStatus(), { enabled: true, capReached: false }, roleKey);
  }
  const reader = hostedStub({ status: { enabled: true, cap_reached: false }, roleKey: "auditor" });
  assert.deepEqual(await reader.api.getNoteDraftingStatus(), { enabled: false, capReached: false, reason: "role" });
  assert.ok(!reader.rpcs.some((r) => r.name === "ai_note_drafting_status"));
  const down = hostedStub({ statusError: { code: "57014", message: "canceling statement due to statement timeout" } });
  await assert.rejects(() => down.api.getNoteDraftingStatus());
  await assert.rejects(() => hostedStub({}).api.getNoteDraftingStatus(), /AI drafting/, "an empty answer is not an answer");
});

test("hosted: drafting goes through the draft-shift-note edge function with the DSP's words only", async () => {
  const draft = { summary: "She set the table.", draftId: "d-1", model: "gemini-3.5-flash-lite" };
  const stub = hostedStub({ invoke: { ok: true, draft } });
  const out = await stub.api.draftShiftNote({ individualId: "ind-1", programId: "prog-1", inputText: "she set the table", inputMode: "voice" });
  assert.equal(out.draftId, "d-1");
  assert.equal(stub.invokes[0].name, "draft-shift-note");
  // Form times are not sent: they are not the DSP's words and could not be verified.
  assert.deepEqual(Object.keys(stub.invokes[0].body as object).sort(), ["individual_id", "input_mode", "input_text", "program_id"]);
  const refused = hostedStub({ invoke: { code: "cap", error: "Your agency reached this month's AI drafting limit." } });
  await assert.rejects(
    () => refused.api.draftShiftNote({ individualId: "ind-1", programId: "prog-1", inputText: "she set the table", inputMode: "typed" }),
    /drafting limit/,
  );
});

test("hosted: the name check goes to the edge function and returns role words only", async () => {
  const stub = hostedStub({ invoke: { ok: true, roles: ["peer"] } });
  assert.deepEqual(await stub.api.checkNoteNames({ individualId: "ind-1", programId: "prog-1", text: "She and Fargo went out." }), ["peer"]);
  assert.equal(stub.invokes[0].name, "draft-shift-note");
  assert.equal((stub.invokes[0].body as { action: string }).action, "name_check");
});

test("local demo: the name check covers every other individual of the agency, and a discharged chart cannot be drafted", async () => {
  const { api, person, program } = await dspWithChart();
  const store = (api as unknown as { store: MemoryStore }).store;
  const other = store.db.individuals.find((row) => row.id !== person.id && row.agencyId === store.db.individuals.find((p) => p.id === person.id)!.agencyId)!;
  const roles = await api.checkNoteNames({ individualId: person.id, programId: program.id, text: `She played cards with ${other.fullName}.` });
  assert.ok(roles.some((r) => r === "roommate" || r === "peer"), `another individual's name is found: ${roles.join(",")}`);
  const row = store.db.individuals.find((p) => p.id === person.id)! as { status?: string };
  row.status = "discharged";
  await assert.rejects(
    () => api.draftShiftNote({ individualId: person.id, programId: program.id, inputMode: "typed", inputText: "she set the table and helped with dishes" }),
    // The demo hides a discharged person from DSPs outright; either way nothing is drafted.
    /discharged|not found/,
  );
});

test("hosted: the pre-migration column error is recognised precisely", () => {
  assert.equal(aiDraftColumnMissing({ code: "PGRST204", message: "Could not find the 'ai_draft_id' column" }), true);
  assert.equal(aiDraftColumnMissing({ code: "42703", message: 'column "ai_draft_id" does not exist' }), true);
  assert.equal(aiDraftColumnMissing({ code: "PGRST204", message: "Could not find the 'summary' column" }), false);
  assert.equal(aiDraftColumnMissing({ code: "42501", message: "This AI draft is not yours for this note." }), false);
  assert.equal(aiDraftColumnMissing(null), false);
});

test("hosted: a note with a draft saves the link; before the migration it still saves without it", async () => {
  const input = {
    individualId: "ind-1",
    programId: "prog-1",
    noteDate: addDaysIso(centralTodayIso(), -1),
    shift: "Day",
    beginTime: "07:00",
    endTime: "15:00",
    waiverService: waiverServiceNames()[0],
    staffTitle: "DSP",
    signatureDataUrl: PNG_1X1,
    summary: "She set the table.",
    timeSpentMinutes: null,
    scores: [],
    aiDraftId: "draft-1",
  };
  const linked = hostedStub({});
  assert.equal(await linked.api.saveShiftNote(input), "note-new");
  assert.equal(linked.inserts[0].ai_draft_id, "draft-1");
  const old = hostedStub({ insertFailsWithColumn: true });
  assert.equal(await old.api.saveShiftNote(input), "note-new");
  assert.equal(old.inserts.length, 2);
  assert.ok(!("ai_draft_id" in old.inserts[1]));
});
