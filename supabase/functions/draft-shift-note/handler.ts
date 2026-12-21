/**
 * draft-shift-note — AI Phase 2, slice 1.
 *
 * The DSP's words (an on-device transcript, or typed bullets — never audio)
 * come in; a checked shift-note draft goes back. Nothing is saved as a note
 * here: the DSP edits the draft in the existing form and signs it through
 * the existing save. Every request — drafted, refused or failed — is written
 * to ai_note_drafts (the audit log) before anything is returned; if the
 * audit row cannot be written, no draft is returned.
 *
 * Gates, in order:
 *  1. Signed in; the role can enter shift notes in this agency.
 *  2. The Individual and the approved ISP are readable BY THE CALLER (their
 *     own RLS-scoped client — never the service role for chart reads).
 *  3. The agency's AI switch (BAA) and note-drafting switch are both on.
 *  4. The month's metered spend is under the agency's cap (hard stop).
 *
 * Privacy: names (the Individual, roommates, staff, family, contacts) are
 * replaced with role words before the model sees anything, and the stored
 * prompt is the replaced one. The model runs on Vertex AI under the Google
 * Cloud BAA; no credential or response body is ever logged.
 *
 * Pure of Deno: the Vertex call and the Supabase clients are injected, so
 * handler.test.ts drives it with stubs.
 */
import {
  AI_DRAFT_MESSAGES,
  AI_DRAFT_PROMPT_VERSION,
  DEFAULT_DRAFTING_MODEL,
  MAX_DRAFT_INPUT_CHARS,
  MIN_DRAFT_INPUT_WORDS,
  buildDraftRequestBody,
  capReached,
  costMicroUsd,
  parseRawDraft,
  planDraft,
  pronounFromSexCode,
  responseText,
  usageFrom,
  verifyDraft,
  wordCount,
  type DraftContext,
  type DraftTask,
  type NameEntry,
  type TokenUsage,
  type VerifiedDraft,
} from "../../../src/data/aiShiftNoteDraft.ts";
import {
  failureEmpty,
  failureFromException,
  failureFromHttp,
  failureParse,
  isRetryable,
  type ExtractionFailure,
} from "../extract-pcsp/failure.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// deno-lint-ignore no-explicit-any
type Client = any;

export type GenerateResult =
  | { ok: true; json: unknown; location: string }
  | { ok: false; status: number; reason?: string; location: string };

export interface DraftDeps {
  env(key: string): string | undefined;
  createClient(url: string, key: string, options?: unknown): Client;
  /** One generateContent call on Vertex AI. Throws on transport/auth failure. */
  generate(model: string, body: Record<string, unknown>): Promise<GenerateResult>;
}

/** Roles that may enter shift notes (mirrors canEnterShiftNotes). */
export const NOTE_ROLES = ["administrator", "program_manager", "house_manager", "nurse", "dsp"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLOCK = /^\d{2}:\d{2}$/;

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Every name in an Individual's cover page that must never reach the model. */
export function profileNames(profile: unknown): NameEntry[] {
  const p = (profile && typeof profile === "object" ? profile : {}) as Row;
  const out: NameEntry[] = [];
  const goesBy = str(p.goesBy ?? p.goes_by);
  if (goesBy) out.push({ name: goesBy, role: "individual" });
  const legal = str(p.legalName ?? p.legal_name);
  if (legal) out.push({ name: legal, role: "individual" });
  for (const g of Array.isArray(p.guardians) ? p.guardians : []) {
    const name = str((g as Row)?.name);
    if (name) out.push({ name, role: "family" });
  }
  const coordinator = str(p.serviceCoordinator ?? p.service_coordinator);
  if (coordinator) out.push({ name: coordinator, role: "contact" });
  for (const c of Array.isArray(p.providerContacts ?? p.provider_contacts) ? ((p.providerContacts ?? p.provider_contacts) as unknown[]) : []) {
    const name = str((c as Row)?.name);
    if (name) out.push({ name, role: "contact" });
  }
  return out;
}

export interface ClientDraft extends VerifiedDraft {
  draftId: string;
  model: string;
}

export async function handleDraftShiftNote(req: Request, deps: DraftDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Missing authorization" }, 401);

  const url = deps.env("SUPABASE_URL");
  const anon = deps.env("SUPABASE_ANON_KEY");
  const service = deps.env("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) return json({ error: "Server is not configured" }, 500);
  const caller = deps.createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
  const admin = deps.createClient(url, service);

  const { data: userData, error: userError } = await caller.auth.getUser();
  const user = userData?.user;
  if (userError || !user) return json({ error: "Not signed in" }, 401);

  let body: Row;
  try {
    body = (await req.json()) as Row;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const individualId = str(body.individual_id);
  const programId = str(body.program_id);
  const inputMode = body.input_mode === "voice" ? "voice" : "typed";
  const inputText = str(body.input_text).slice(0, MAX_DRAFT_INPUT_CHARS);
  const beginTime = CLOCK.test(str(body.begin_time)) ? str(body.begin_time) : "";
  const endTime = CLOCK.test(str(body.end_time)) ? str(body.end_time) : "";
  const noteDate = /^\d{4}-\d{2}-\d{2}$/.test(str(body.note_date)) ? str(body.note_date) : "";
  if (!UUID.test(individualId) || !UUID.test(programId)) {
    return json({ error: "individual_id and program_id are required." }, 400);
  }
  if (wordCount(inputText) < MIN_DRAFT_INPUT_WORDS) {
    return json({ code: "too_short", error: AI_DRAFT_MESSAGES.tooShort }, 400);
  }

  // Chart reads run as the caller: their RLS decides what they can see.
  const { data: individual } = await caller
    .from("individuals")
    .select("id, agency_id, site_id, full_name")
    .eq("id", individualId)
    .maybeSingle();
  if (!individual) return json({ error: "Individual not found." }, 404);
  const agencyId = String((individual as Row).agency_id);

  const { data: membership } = await admin
    .from("memberships")
    .select("role_key, role")
    .eq("user_id", user.id)
    .eq("agency_id", agencyId)
    .maybeSingle();
  const roleKey = str((membership as Row | null)?.role_key) || str((membership as Row | null)?.role);
  if (!membership || !NOTE_ROLES.includes(roleKey)) {
    return json({ code: "not_allowed", error: AI_DRAFT_MESSAGES.notAllowed }, 403);
  }

  const { data: program } = await caller
    .from("isp_programs")
    .select("id, agency_id, individual_id, status, goal_service, scoring_method_id")
    .eq("id", programId)
    .eq("individual_id", individualId)
    .maybeSingle();
  if (!program || (program as Row).status !== "approved") {
    return json({ error: "Notes can only be drafted against an approved ISP program." }, 404);
  }

  async function audit(row: Row): Promise<string | null> {
    const { data, error } = await admin
      .from("ai_note_drafts")
      .insert({
        agency_id: agencyId,
        individual_id: individualId,
        program_id: programId,
        staff_user_id: user.id,
        input_mode: inputMode,
        prompt_version: AI_DRAFT_PROMPT_VERSION,
        ...row,
      })
      .select("id")
      .single();
    if (error || !data) {
      console.error(JSON.stringify({ event: "draft_shift_note_audit_failed", code: error?.code ?? null }));
      return null;
    }
    return String((data as Row).id);
  }

  // Switches and cap.
  const { data: settings } = await admin
    .from("agency_ai_settings")
    .select("ai_processing_enabled, note_drafting_enabled, monthly_ai_cap_cents")
    .eq("agency_id", agencyId)
    .maybeSingle();
  const s = (settings ?? {}) as Row;
  if (s.ai_processing_enabled !== true || s.note_drafting_enabled !== true) {
    await audit({ status: "refused_off" });
    return json({ code: "ai_off", error: AI_DRAFT_MESSAGES.off }, 403);
  }
  const capCents = typeof s.monthly_ai_cap_cents === "number" ? s.monthly_ai_cap_cents : 0;
  const { data: spentData, error: spentError } = await admin.rpc("ai_agency_month_spend", { p_agency_id: agencyId });
  const spent = Number(spentData ?? 0);
  if (spentError || !Number.isFinite(spent) || capReached(spent, capCents)) {
    // A spend we cannot read counts as the cap: never a surprise bill.
    await audit({ status: "refused_cap" });
    return json({ code: "cap", error: AI_DRAFT_MESSAGES.cap }, 429);
  }

  // The ISP tasks and their scales, read as the caller.
  const { data: taskRows } = await caller
    .from("isp_program_tasks")
    .select("id, title, instructions, measure_target, scoring_method_id, sort_order")
    .eq("program_id", programId)
    .order("sort_order", { ascending: true });
  const methodIds = [
    ...new Set([
      str((program as Row).scoring_method_id),
      ...((taskRows ?? []) as Row[]).map((t) => str(t.scoring_method_id)),
    ].filter(Boolean)),
  ];
  const { data: methodRows } = methodIds.length
    ? await caller.from("isp_scoring_methods").select("id, levels").in("id", methodIds)
    : { data: [] };
  const levelsByMethod = new Map<string, Array<{ id: string; caption: string }>>(
    ((methodRows ?? []) as Row[]).map((m) => [
      String(m.id),
      (Array.isArray(m.levels) ? (m.levels as Row[]) : []).map((l) => ({ id: String(l.id), caption: str(l.caption) })),
    ]),
  );
  const tasks: DraftTask[] = ((taskRows ?? []) as Row[]).slice(0, 60).map((t) => ({
    id: String(t.id),
    title: str(t.title),
    instructions: str(t.instructions),
    measureTarget: str(t.measure_target),
    levels: levelsByMethod.get(str(t.scoring_method_id) || str((program as Row).scoring_method_id)) ?? [],
  }));

  // Names that must never reach the model: this Individual, everyone at the
  // house, the agency's staff, and the cover page's family and contacts.
  const siteId = str((individual as Row).site_id);
  const [{ data: profileRow }, { data: housemates }, { data: staffRows }] = await Promise.all([
    admin.from("individual_profiles").select("profile").eq("individual_id", individualId).maybeSingle(),
    admin.from("individuals").select("id, full_name").eq("agency_id", agencyId).eq("site_id", siteId).limit(200),
    admin.from("memberships").select("profiles(full_name)").eq("agency_id", agencyId).limit(1000),
  ]);
  const profile = (profileRow as Row | null)?.profile;
  const names: NameEntry[] = [
    { name: str((individual as Row).full_name), role: "individual" },
    ...profileNames(profile),
    ...((housemates ?? []) as Row[])
      .filter((h) => String(h.id) !== individualId)
      .map((h) => ({ name: str(h.full_name), role: "roommate" as const })),
    ...((staffRows ?? []) as Row[]).map((m) => ({ name: str((m.profiles as Row | null)?.full_name), role: "staff" as const })),
  ].filter((n) => n.name);
  const sex = str((profile as Row | undefined)?.sex);

  const ctx: DraftContext = {
    inputMode,
    inputText,
    goal: str((program as Row).goal_service),
    tasks,
    pronoun: pronounFromSexCode(sex),
    shift: beginTime && endTime ? { date: noteDate, begin: beginTime, end: endTime } : undefined,
    names,
  };
  const plan = planDraft(ctx);

  const { data: platform } = await admin.from("platform_ai_settings").select("drafting_model").maybeSingle();
  const model = str((platform as Row | null)?.drafting_model) || deps.env("GEMINI_DRAFTING_MODEL") || DEFAULT_DRAFTING_MODEL;
  const requestBody = buildDraftRequestBody(plan, model);

  // One retry when retrying can help; then a plain failure (logged).
  let failure: ExtractionFailure | null = null;
  let rawText = "";
  let location = "";
  const usage: TokenUsage = { promptTokens: 0, cachedTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  let verified: VerifiedDraft | null = null;
  for (let attempt = 1; attempt <= 2 && !verified; attempt++) {
    let result: GenerateResult;
    try {
      result = await deps.generate(model, requestBody);
    } catch (e) {
      failure = failureFromException(e);
      if (!isRetryable(failure)) break;
      continue;
    }
    location = result.location;
    if (!result.ok) {
      failure = failureFromHttp(result.status, result.reason);
      if (!isRetryable(failure)) break;
      continue;
    }
    const u = usageFrom(result.json);
    usage.promptTokens += u.promptTokens;
    usage.cachedTokens += u.cachedTokens;
    usage.outputTokens += u.outputTokens;
    usage.thinkingTokens += u.thinkingTokens;
    const { text, finishReason } = responseText(result.json);
    rawText = text;
    if (!text) {
      failure = failureEmpty(finishReason);
      continue;
    }
    const raw = parseRawDraft(text);
    if (!raw) {
      failure = failureParse("invalid_json");
      continue;
    }
    verified = verifyDraft(raw, plan, ctx);
    failure = null;
  }
  const cost = costMicroUsd(model, usage);
  const promptAudit = {
    system_instruction: (requestBody.systemInstruction as { parts: Array<{ text: string }> }).parts[0].text,
    contents: requestBody.contents,
  };

  if (!verified) {
    await audit({
      status: "failed",
      model,
      location,
      prompt: promptAudit,
      raw_output: rawText || null,
      failure,
      names_replaced: plan.scrub.total,
      prompt_tokens: usage.promptTokens,
      cached_tokens: usage.cachedTokens,
      output_tokens: usage.outputTokens + usage.thinkingTokens,
      cost_microusd: cost,
    });
    console.error(JSON.stringify({ event: "draft_shift_note_failure", model, location, ...(failure ?? {}) }));
    return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed, failure }, 502);
  }

  const draftId = await audit({
    status: "drafted",
    model,
    location,
    prompt: promptAudit,
    raw_output: rawText,
    result: verified,
    confidence: verified.confidence.level,
    names_replaced: plan.scrub.total,
    prompt_tokens: usage.promptTokens,
    cached_tokens: usage.cachedTokens,
    output_tokens: usage.outputTokens + usage.thinkingTokens,
    cost_microusd: cost,
  });
  if (!draftId) {
    // No audit row, no draft.
    return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed }, 500);
  }
  const out: ClientDraft = { ...verified, draftId, model };
  return json({ ok: true, draft: out });
}
