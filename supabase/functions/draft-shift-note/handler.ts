/**
 * draft-shift-note — AI Phase 2, slice 1.
 *
 * The DSP's words (an on-device transcript, or typed bullets — never audio)
 * come in; a word-checked shift-note draft goes back. Nothing is saved as a
 * note here: the DSP edits the draft in the existing form and signs it
 * through the existing save. Every drafting request — drafted, refused or
 * failed — is written to ai_note_drafts (the audit log) before anything is
 * returned; if the audit row cannot be written or settled, no draft is
 * returned.
 *
 * Gates, in order:
 *  1. Signed in; the role can enter shift notes in this agency.
 *  2. The Individual and the approved ISP are readable BY THE CALLER (their
 *     own RLS-scoped client — never the service role for chart reads), and
 *     the Individual is not discharged.
 *  3. Every name that must be replaced was read. A failed or truncated name
 *     read stops the request (fail closed): no model call without the full
 *     name list.
 *  4. ai_reserve_note_draft(): the agency's AI switch (BAA) and drafting
 *     switch are on, the person is not discharged, and the month's metered
 *     spend PLUS this request's worst-case cost (every attempt, the whole
 *     request body — schema and config included — at one token per two
 *     characters) fits under the cap — checked and reserved in one locked
 *     step, so concurrent requests see each other's reservations. The row is
 *     then settled with the metered cost. Any attempt we cannot meter from
 *     usage — an answer with no usage numbers, a transport failure, or an
 *     HTTP error (which may come after the model generated) — is metered at
 *     that attempt's worst case, never $0. The meter is an estimate that errs
 *     high; it can only fall short of the real bill if a call uses more
 *     tokens than the worst case assumes.
 *
 * Privacy: names (the Individual, every other individual of the agency,
 * staff, family, contacts, goes-by names) are replaced with role words in the
 * DSP's words AND in the plan text before the model sees anything; the stored
 * prompt is the replaced one. The model's raw answer is NOT stored (only its
 * SHA-256) and never logged; the stored result is the checked draft with
 * known names replaced. The model runs on Vertex AI under the Google Cloud
 * BAA; no credential is ever logged.
 *
 * `action: "name_check"` (no model, no spend) tells the note form whether
 * text the DSP is about to sign contains a name from the same full list —
 * role words only, never the names.
 *
 * Pure of Deno: the Vertex call and the Supabase clients are injected, so
 * handler.test.ts drives it with stubs.
 */
import {
  AI_DRAFT_MESSAGES,
  AI_DRAFT_PROMPT_VERSION,
  DEFAULT_DRAFTING_MODEL,
  MAX_DRAFT_ATTEMPTS,
  MAX_DRAFT_INPUT_CHARS,
  MIN_DRAFT_INPUT_WORDS,
  attemptReserveMicroUsd,
  buildDraftRequestBody,
  costMicroUsd,
  draftReserveMicroUsd,
  findNames,
  parseRawDraft,
  planDraft,
  pronounFromSexCode,
  requestChars,
  responseText,
  usageFrom,
  usageMissing,
  verifyDraft,
  wordCount,
  type DraftContext,
  type DraftTask,
  type NameEntry,
  type NameRole,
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
import { DEMO_READ_ONLY_MESSAGE, demoWritesLocked } from "../_shared/demo-lock.ts";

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

/** Rows per page when reading names; every page is read (no silent cap). */
export const NAME_PAGE = 500;
/** A sanity ceiling: an agency past this many name rows fails closed rather than drafting on a partial list. */
export const MAX_NAME_ROWS = 20_000;
const MAX_NAME_CHECK_CHARS = 8000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

/** Read every page of a query; null when any page errors or the ceiling is passed. */
async function readAll(page: (from: number, to: number) => Promise<{ data: unknown; error: unknown }>): Promise<Row[] | null> {
  const rows: Row[] = [];
  for (let from = 0; ; from += NAME_PAGE) {
    const { data, error } = await page(from, from + NAME_PAGE - 1);
    if (error || !Array.isArray(data)) return null;
    rows.push(...(data as Row[]));
    if (data.length < NAME_PAGE) return rows;
    if (rows.length >= MAX_NAME_ROWS) return null;
  }
}

/**
 * Every name the scrubber must know, read with the service role (the DSP's
 * own RLS view would miss people they cannot see but may still mention):
 * this Individual and their cover page (goes-by, guardians, contacts); every
 * other individual of the agency with their goes-by name — housemates at the
 * same site as "a roommate", everyone else as "a peer" (so an Individual with
 * no site still has their housemates' and peers' names removed); and every
 * staff member of the agency. Returns null — fail closed — when any read
 * errors.
 */
export async function collectNames(
  admin: Client,
  agencyId: string,
  individual: { id: string; siteId: string; fullName: string },
): Promise<NameEntry[] | null> {
  const [profileRes, people, profiles, staff] = await Promise.all([
    admin.from("individual_profiles").select("profile").eq("individual_id", individual.id).maybeSingle(),
    readAll((from, to) =>
      admin.from("individuals").select("id, full_name, site_id").eq("agency_id", agencyId).order("id", { ascending: true }).range(from, to),
    ),
    readAll((from, to) =>
      admin
        .from("individual_profiles")
        .select("individual_id, goes_by:profile->>goesBy, legal_name:profile->>legalName")
        .eq("agency_id", agencyId)
        .order("individual_id", { ascending: true })
        .range(from, to),
    ),
    readAll((from, to) =>
      admin.from("memberships").select("user_id, profiles(full_name)").eq("agency_id", agencyId).order("user_id", { ascending: true }).range(from, to),
    ),
  ]);
  if (profileRes?.error || !people || !profiles || !staff) return null;
  const profile = (profileRes?.data as Row | null)?.profile;
  const siteOf = new Map(people.map((p) => [String(p.id), str(p.site_id)]));
  const roleFor = (id: string): NameRole =>
    id === individual.id ? "individual" : individual.siteId && siteOf.get(id) === individual.siteId ? "roommate" : "peer";
  return [
    { name: individual.fullName, role: "individual" as const },
    ...profileNames(profile),
    ...people.map((p) => ({ name: str(p.full_name), role: roleFor(String(p.id)) })),
    ...profiles.flatMap((p) => [
      { name: str(p.goes_by), role: roleFor(String(p.individual_id)) },
      { name: str(p.legal_name), role: roleFor(String(p.individual_id)) },
    ]),
    ...staff.map((m) => ({ name: str((m.profiles as Row | null)?.full_name), role: "staff" as const })),
  ].filter((n) => n.name);
}

/** SHA-256 hex of the model's raw answer (the answer itself is never stored). */
async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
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
  if (await demoWritesLocked(caller)) return json({ code: "demo_read_only", error: DEMO_READ_ONLY_MESSAGE }, 403);

  let body: Row;
  try {
    body = (await req.json()) as Row;
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }
  const nameCheck = body.action === "name_check";
  const individualId = str(body.individual_id);
  const programId = str(body.program_id);
  const inputMode = body.input_mode === "voice" ? "voice" : "typed";
  const inputText = str(body.input_text).slice(0, MAX_DRAFT_INPUT_CHARS);
  if (!UUID.test(individualId) || !UUID.test(programId)) {
    return json({ error: "individual_id and program_id are required." }, 400);
  }
  if (!nameCheck && wordCount(inputText) < MIN_DRAFT_INPUT_WORDS) {
    return json({ code: "too_short", error: AI_DRAFT_MESSAGES.tooShort }, 400);
  }

  // Chart reads run as the caller: their RLS decides what they can see.
  const { data: individual } = await caller
    .from("individuals")
    .select("id, agency_id, site_id, full_name, status")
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

  const person = { id: individualId, siteId: str((individual as Row).site_id), fullName: str((individual as Row).full_name) };

  if (nameCheck) {
    const names = await collectNames(admin, agencyId, person);
    if (!names) return json({ code: "failed", error: "Names could not be checked right now." }, 503);
    const roles = findNames(str(body.text).slice(0, MAX_NAME_CHECK_CHARS), names);
    return json({ ok: true, roles });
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

  /** An audit row for a request that ends before any spend is reserved. */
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

  // A discharged person's chart is read-only: no model call. (The service-role
  // audit insert passes the discharge write guard, so the check is made here
  // and again inside ai_reserve_note_draft.)
  if ((individual as Row).status === "discharged") {
    await audit({ status: "refused_discharged" });
    return json({ code: "discharged", error: AI_DRAFT_MESSAGES.discharged }, 409);
  }

  // The ISP tasks and their scales, read as the caller.
  const { data: taskRows, error: taskError } = await caller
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
  const { data: methodRows, error: methodError } = methodIds.length
    ? await caller.from("isp_scoring_methods").select("id, levels").in("id", methodIds)
    : { data: [], error: null };
  if (taskError || methodError) {
    await audit({ status: "failed", failure: { kind: "plan_unavailable" } });
    return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed }, 503);
  }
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

  // Names that must never reach the model. Fail closed.
  const names = await collectNames(admin, agencyId, person);
  if (!names) {
    await audit({ status: "failed", failure: { kind: "names_unavailable" } });
    console.error(JSON.stringify({ event: "draft_shift_note_names_unavailable" }));
    return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed }, 503);
  }
  const { data: profileRow } = await admin.from("individual_profiles").select("profile").eq("individual_id", individualId).maybeSingle();
  const sex = str(((profileRow as Row | null)?.profile as Row | undefined)?.sex);

  const ctx: DraftContext = {
    inputMode,
    inputText,
    goal: str((program as Row).goal_service),
    tasks,
    pronoun: pronounFromSexCode(sex),
    names,
  };
  const plan = planDraft(ctx);

  const { data: platform } = await admin.from("platform_ai_settings").select("drafting_model").maybeSingle();
  const model = str((platform as Row | null)?.drafting_model) || deps.env("GEMINI_DRAFTING_MODEL") || DEFAULT_DRAFTING_MODEL;
  const requestBody = buildDraftRequestBody(plan, model);
  const chars = requestChars(requestBody);
  const perAttempt = attemptReserveMicroUsd(model, chars);

  // Switches, discharge and cap: checked and the worst case reserved in one locked step.
  const { data: reservation, error: reserveError } = await admin.rpc("ai_reserve_note_draft", {
    p_agency_id: agencyId,
    p_individual_id: individualId,
    p_program_id: programId,
    p_staff_user_id: user.id,
    p_input_mode: inputMode,
    p_prompt_version: AI_DRAFT_PROMPT_VERSION,
    p_model: model,
    p_reserve_microusd: draftReserveMicroUsd(model, chars),
  });
  const reserved = (reservation ?? {}) as { status?: string; id?: string };
  if (reserveError || !reserved.id || !reserved.status) {
    // Nothing reserved: no model call. A spend we cannot reserve counts as the cap — never a surprise bill.
    console.error(JSON.stringify({ event: "draft_shift_note_reserve_failed", code: reserveError?.code ?? null }));
    return json({ code: "cap", error: AI_DRAFT_MESSAGES.cap }, 429);
  }
  if (reserved.status === "refused_off") return json({ code: "ai_off", error: AI_DRAFT_MESSAGES.off }, 403);
  if (reserved.status === "refused_cap") return json({ code: "cap", error: AI_DRAFT_MESSAGES.cap }, 429);
  if (reserved.status === "refused_discharged") return json({ code: "discharged", error: AI_DRAFT_MESSAGES.discharged }, 409);
  if (reserved.status !== "pending") return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed }, 500);
  const draftId = reserved.id;

  // One retry when retrying can help; then a plain failure (logged).
  let failure: ExtractionFailure | null = null;
  let rawText = "";
  let location = "";
  const usage: TokenUsage = { promptTokens: 0, cachedTokens: 0, outputTokens: 0, thinkingTokens: 0 };
  let cost = 0;
  let verified: VerifiedDraft | null = null;
  for (let attempt = 1; attempt <= MAX_DRAFT_ATTEMPTS && !verified; attempt++) {
    let result: GenerateResult;
    try {
      result = await deps.generate(model, requestBody);
    } catch (e) {
      // The request may have reached the model before the transport failed: meter the worst case.
      cost += perAttempt;
      failure = failureFromException(e);
      if (!isRetryable(failure)) break;
      continue;
    }
    location = result.location;
    if (!result.ok) {
      // An HTTP error can come after the model generated (a 5xx mid-answer): it
      // is metered at the worst case like a transport failure, never $0.
      cost += perAttempt;
      failure = failureFromHttp(result.status, result.reason);
      if (!isRetryable(failure)) break;
      continue;
    }
    const u = usageFrom(result.json);
    usage.promptTokens += u.promptTokens;
    usage.cachedTokens += u.cachedTokens;
    usage.outputTokens += u.outputTokens;
    usage.thinkingTokens += u.thinkingTokens;
    // An answer with no usage numbers is metered at the worst case, never at $0.
    cost += usageMissing(u) ? perAttempt : costMicroUsd(model, u);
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
  const promptAudit = {
    system_instruction: (requestBody.systemInstruction as { parts: Array<{ text: string }> }).parts[0].text,
    contents: requestBody.contents,
  };

  // Settle the reservation: the metered cost replaces the worst case. If the
  // settle fails the row keeps the reserved cost (errs high) and no draft is returned.
  const { data: settled, error: settleError } = await admin
    .from("ai_note_drafts")
    .update({
      status: verified ? "drafted" : "failed",
      location,
      prompt: promptAudit,
      raw_output_sha256: rawText ? await sha256Hex(rawText) : null,
      result: verified,
      confidence: verified?.confidence.level ?? null,
      failure: verified ? null : failure,
      names_replaced: plan.scrub.total,
      prompt_tokens: usage.promptTokens,
      cached_tokens: usage.cachedTokens,
      output_tokens: usage.outputTokens + usage.thinkingTokens,
      cost_microusd: cost,
    })
    .eq("id", draftId)
    .eq("status", "pending")
    .select("id")
    .single();
  if (settleError || !settled) {
    console.error(JSON.stringify({ event: "draft_shift_note_settle_failed", code: settleError?.code ?? null }));
    return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed }, 500);
  }

  if (!verified) {
    console.error(JSON.stringify({ event: "draft_shift_note_failure", model, location, ...(failure ?? {}) }));
    return json({ code: "failed", error: AI_DRAFT_MESSAGES.failed, failure }, 502);
  }
  const out: ClientDraft = { ...verified, draftId, model };
  return json({ ok: true, draft: out });
}
