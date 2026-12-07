import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  parseServiceAccount,
  callVertexGenerate,
  resolveModelLocation,
  type ServiceAccount,
} from "./vertex.ts";
import { checkResultRow, chooseModel } from "./aiSettings.ts";
import {
  failureDescription,
  failureEmpty,
  failureFromException,
  failureFromHttp,
  failureLogLine,
  failureParse,
  isRetryable,
  type ExtractionFailure,
} from "./failure.ts";
import {
  addAttentionItems,
  buildDocumentParts,
  IMAGE_PAGES_INSTRUCTION,
  MAX_DOC_CHARS,
  parseDocumentPages,
  type DocumentParts,
} from "./pages.ts";

/**
 * extract-pcsp — AI document-ingestion for PCSPs and annual physician
 * orders (Gemini via Vertex AI).
 *
 * The Vertex AI service-account JSON lives ONLY in the
 * VERTEX_SERVICE_ACCOUNT_JSON environment variable (set as a Supabase
 * function secret), alongside VERTEX_PROJECT_ID (required),
 * VERTEX_LOCATION (default `us`, the US multi-region), and GEMINI_MODEL
 * (model fallback). The location actually called follows the model
 * (resolveModelLocation in vertex.ts): e.g. a GA Gemini 3.x model is served
 * at the `us` multi-region, preview Gemini 3 models only at `global`.
 * Credential material is never logged, never returned, and never stored
 * in the database — agency_ai_settings deliberately carries only the
 * verification timestamp and project id, never credentials.
 *
 * Vertex AI (Google Cloud) is the BAA-coverable path: the agency accepts
 * Google's HIPAA Business Associate Addendum in Cloud Console before AI
 * processing is enabled for real PHI. The old Gemini Developer API key
 * path is removed.
 *
 * Input: `document_pages` — the document page by page, in order. A page with
 * a text layer arrives as its text (extracted in the browser); a scanned
 * page arrives as a bounded JPEG page image, read by Gemini under the
 * Google Cloud BAA. Older clients send only `document_text` (still
 * accepted). Page/size limits live in pages.ts.
 *
 * PHI minimization: text is truncated server-side to ~120k characters
 * before it ever reaches the model, and only pages without a text layer
 * are sent as images.
 *
 * Auth: the JWT caller's membership must hold `documents.review` in the
 * upload's agency, and the agency's ai_processing_enabled flag must be
 * true (BAA gate — see docs/ai-model-settings.md). mark_extraction_complete
 * is service-role-only; callers can never write extraction rows directly.
 */
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, "Content-Type": "application/json" },
  });
}

// MAX_DOC_CHARS (pages.ts): characters of text sent to the model. ~120k
// chars ≈ 30k tokens: small enough to avoid shipping an entire plan to a
// third party when the caller passes more, large enough for a full PCSP.

// Pages the model reports it could not read (scanned page images only).
const UNREADABLE_PAGES_SCHEMA = {
  type: "array",
  items: { type: "integer" },
  nullable: true,
};

// ---------------------------------------------------------------------------
// PCSP JSON schema (v1) — every field nullable; per-field `confidence` 0..1
// where the model can provide it. Sent to Vertex AI as responseSchema and
// re-checked below after generation.
// ---------------------------------------------------------------------------
const PCSP_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    individual: {
      type: "object",
      properties: {
        full_name: { type: "string", nullable: true },
        date_of_birth: { type: "string", nullable: true },
        medicaid_id: { type: "string", nullable: true },
        confidence: { type: "number", nullable: true },
      },
    },
    plan: {
      type: "object",
      properties: {
        effective_date: { type: "string", nullable: true },
        expiry_date: { type: "string", nullable: true },
        annual_review_due_date: { type: "string", nullable: true },
        confidence: { type: "number", nullable: true },
      },
    },
    outcomes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string", nullable: true },
          description: { type: "string", nullable: true },
          support_strategies: {
            type: "array",
            items: { type: "string" },
            nullable: true,
          },
          tracking_frequency: { type: "string", nullable: true },
          measurement: { type: "string", nullable: true },
          confidence: { type: "number", nullable: true },
        },
      },
      nullable: true,
    },
    protocols_referenced: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", nullable: true },
          category: { type: "string", nullable: true },
          confidence: { type: "number", nullable: true },
        },
      },
      nullable: true,
    },
    dietary: {
      type: "object",
      properties: {
        description: { type: "string", nullable: true },
        confidence: { type: "number", nullable: true },
      },
      nullable: true,
    },
    behavioral_supports: {
      type: "object",
      properties: {
        description: { type: "string", nullable: true },
        confidence: { type: "number", nullable: true },
      },
      nullable: true,
    },
    staff_training_requirements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          topic: { type: "string", nullable: true },
          due_date: { type: "string", nullable: true },
          confidence: { type: "number", nullable: true },
        },
      },
      nullable: true,
    },
    physician_orders: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: { type: "string", nullable: true },
          category: {
            type: "string",
            nullable: true,
            format: "enum",
            enum: ["supply", "equipment", "diet", "clinical", "other"],
          },
          quantity: { type: "string", nullable: true },
          frequency: { type: "string", nullable: true },
          date: { type: "string", nullable: true },
          confidence: { type: "number", nullable: true },
        },
      },
      nullable: true,
    },
    signatures: {
      type: "array",
      items: {
        type: "object",
        properties: {
          role: { type: "string", nullable: true },
          name: { type: "string", nullable: true },
          signed: { type: "boolean", nullable: true },
          date: { type: "string", nullable: true },
        },
      },
      nullable: true,
    },
    unreadable_pages: UNREADABLE_PAGES_SCHEMA,
  },
};

const APO_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    individual: {
      type: "object",
      properties: {
        full_name: { type: "string", nullable: true },
        date_of_birth: { type: "string", nullable: true },
        medicaid_id: { type: "string", nullable: true },
        confidence: { type: "number", nullable: true },
      },
      nullable: true,
    },
    order_date: { type: "string", nullable: true },
    expiry_date: { type: "string", nullable: true },
    orders: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: { type: "string", nullable: true },
          category: {
            type: "string",
            nullable: true,
            format: "enum",
            enum: ["supply", "equipment", "diet", "clinical", "other"],
          },
          quantity: { type: "string", nullable: true },
          frequency: { type: "string", nullable: true },
          confidence: { type: "number", nullable: true },
        },
      },
      nullable: true,
    },
    physician: {
      type: "object",
      properties: {
        name: { type: "string", nullable: true },
        signature_present: { type: "boolean", nullable: true },
        confidence: { type: "number", nullable: true },
      },
      nullable: true,
    },
    unreadable_pages: UNREADABLE_PAGES_SCHEMA,
  },
};

function extractionPrompt(documentType: string, hasImagePages: boolean): string {
  const base = baseExtractionPrompt(documentType);
  return hasImagePages ? `${base} ${IMAGE_PAGES_INSTRUCTION}` : base;
}

function baseExtractionPrompt(documentType: string): string {
  if (documentType === "annual_physician_order") {
    return [
      "You are a document extraction assistant for a disability-services compliance platform.",
      "Extract the annual physician order details from the document below.",
      "List every ordered item separately (supplies, durable equipment, diet or",
      "texture orders, clinical orders). Set category to supply, equipment, diet,",
      "clinical or other.",
      "Return ONLY the JSON matching the response schema. Every field is nullable:",
      "use null when the document does not state it. Include per-field confidence",
      "scores between 0 and 1 where you can estimate them. Do not invent values.",
      "Never include any text outside the JSON object.",
    ].join(" ");
  }
  return [
    "You are a document extraction assistant for a disability-services compliance platform.",
    "Extract the Person-Centered Support Plan (PCSP) details from the document below.",
    "For each outcome, give how often staff must track or document it",
    "(tracking_frequency, e.g. 'each shift', 'daily', 'weekly') and how progress",
    "is measured (measurement), when the plan states them. List physician-ordered",
    "supplies, equipment, diet textures and clinical orders as physician_orders,",
    "each with a category of supply, equipment, diet, clinical or other.",
    "Return ONLY the JSON matching the response schema. Every field is nullable:",
    "use null when the document does not state it. Include per-field confidence",
    "scores between 0 and 1 where you can estimate them. Do not invent values.",
    "Never include any text outside the JSON object.",
  ].join(" ");
}

function looksValidExtraction(documentType: string, data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  if (documentType === "annual_physician_order") {
    return (
      "orders" in d &&
      (Array.isArray(d.orders) || d.orders === null || d.orders === undefined)
    );
  }
  return (
    ("outcomes" in d || "signatures" in d || "individual" in d) &&
    (Array.isArray(d.outcomes) || d.outcomes === null || d.outcomes === undefined)
  );
}

/**
 * Deterministic fallback when the model call fails or returns malformed
 * output (after a retry where retrying can help): record an extraction
 * whose every item needs a human check, so the pipeline never crashes and a
 * reviewer still gets a usable draft. The record names WHAT failed (error
 * class + HTTP status + reason code — see failure.ts), never document
 * content, so the next failure is diagnosable from the record itself.
 */
function fallbackExtraction(
  documentType: string,
  failure: ExtractionFailure,
  model: string,
  location: string,
): { extracted_data: unknown; confidence: unknown; items: unknown[] } {
  return {
    extracted_data: {
      _unparsed: true,
      document_type: documentType,
      _failure: { ...failure, model, location },
    },
    confidence: { overall: 0 },
    items: [
      {
        item_type: "other",
        title: "Manual review required — extraction failed",
        detail: {
          description: failureDescription(failure, model, location),
          error_class: failure.error_class,
          http_status: failure.http_status,
          reason: failure.reason,
        },
        due_date: null,
        confidence: 0,
        needs_human_check: true,
      },
    ],
  };
}

/** Diet/texture orders get their own item kind so activation can update
 * the profile diet field; everything else is a physician order line. */
function orderItemType(o: Record<string, unknown> | null | undefined): string {
  return String(o?.category ?? "").toLowerCase() === "diet" ? "diet_order" : "physician_order";
}

/**
 * Map the structured extraction onto the proposed trackable items the
 * reviewer sees: deadlines (annual review / plan expiry), staff training
 * requirements, protocols that need delegation, physician orders, and
 * missing signatures.
 */
function toTrackableItems(
  documentType: string,
  data: Record<string, unknown>,
): unknown[] {
  const items: unknown[] = [];
  const push = (
    item_type: string,
    title: string,
    detail: Record<string, unknown>,
    due_date: string | null,
    confidence: unknown,
  ) => {
    const conf =
      typeof confidence === "number" && confidence >= 0 && confidence <= 1
        ? confidence
        : null;
    items.push({
      item_type,
      title,
      detail,
      due_date,
      confidence: conf,
      needs_human_check: conf === null || conf < 0.6,
    });
  };

  if (documentType === "annual_physician_order") {
    const orders = data.orders as Array<Record<string, unknown>> | null;
    for (const o of orders ?? []) {
      if (!o?.description) continue;
      push(orderItemType(o), String(o.description).slice(0, 160), o, null, o.confidence);
    }
    const phys = data.physician as Record<string, unknown> | null;
    if (phys && phys.signature_present === false) {
      push(
        "missing_signature",
        `Missing physician signature${phys.name ? ` — ${phys.name}` : ""}`,
        { role: "physician", name: phys.name ?? null, signed: false },
        null,
        phys.confidence,
      );
    }
    if (data.expiry_date) {
      push(
        "deadline",
        "Annual physician order expiry",
        { description: "Physician order expires — schedule renewal." },
        String(data.expiry_date).slice(0, 10),
        null,
      );
    }
    return items;
  }

  // PCSP
  const plan = data.plan as Record<string, unknown> | null;
  if (plan?.annual_review_due_date) {
    push(
      "deadline",
      "PCSP annual review due",
      { description: "Annual review date stated in the PCSP." },
      String(plan.annual_review_due_date).slice(0, 10),
      plan.confidence,
    );
  }
  if (plan?.expiry_date) {
    push(
      "deadline",
      "PCSP plan expiry",
      { description: "Plan expiry date stated in the PCSP." },
      String(plan.expiry_date).slice(0, 10),
      plan.confidence,
    );
  }
  const training = data.staff_training_requirements as
    | Array<Record<string, unknown>>
    | null;
  for (const t of training ?? []) {
    if (!t?.topic) continue;
    push(
      "training_requirement",
      `Staff training: ${String(t.topic).slice(0, 120)}`,
      { topic: t.topic },
      t.due_date ? String(t.due_date).slice(0, 10) : null,
      t.confidence,
    );
  }
  const protocols = data.protocols_referenced as
    | Array<Record<string, unknown>>
    | null;
  for (const p of protocols ?? []) {
    if (!p?.name) continue;
    push(
      "protocol_needs_delegation",
      `Protocol needs delegation: ${String(p.name).slice(0, 120)}`,
      {
        protocol_name: p.name,
        category: p.category ?? null,
        description: `Protocol referenced in the PCSP: ${p.name}.`,
      },
      null,
      p.confidence,
    );
  }
  const orders = data.physician_orders as Array<Record<string, unknown>> | null;
  for (const o of orders ?? []) {
    if (!o?.description) continue;
    push(orderItemType(o), String(o.description).slice(0, 160), o, null, o.confidence);
  }
  // A diet stated in the plan (not as a physician order) is still a diet
  // order the reviewer confirms before it reaches the profile.
  const dietary = data.dietary as Record<string, unknown> | null;
  const hasDietOrder = (orders ?? []).some((o) => orderItemType(o) === "diet_order");
  if (dietary?.description && !hasDietOrder) {
    push(
      "diet_order",
      `Diet: ${String(dietary.description).slice(0, 150)}`,
      { description: dietary.description, category: "diet" },
      null,
      dietary.confidence,
    );
  }
  // Each outcome becomes a proposed ISP goal (a DRAFT program on activation).
  const outcomes = data.outcomes as Array<Record<string, unknown>> | null;
  for (const o of outcomes ?? []) {
    const title = String(o?.title ?? "").trim();
    if (!title) continue;
    push(
      "isp_goal",
      title.slice(0, 160),
      {
        description: o.description ?? null,
        support_strategies: o.support_strategies ?? null,
        tracking_frequency: o.tracking_frequency ?? null,
        measurement: o.measurement ?? null,
      },
      null,
      o.confidence,
    );
  }
  const sigs = data.signatures as Array<Record<string, unknown>> | null;
  for (const s of sigs ?? []) {
    if (s?.signed === false) {
      push(
        "missing_signature",
        `Missing signature — ${s.role ?? "unknown role"}`,
        { role: s.role ?? null, name: s.name ?? null, signed: false },
        null,
        null,
      );
    }
  }
  return items;
}

/**
 * Read the Vertex AI configuration from the function secrets. Missing
 * service-account JSON or project id is a server misconfiguration (500) —
 * never a user error. The JSON is parsed but never logged.
 */
function loadVertexConfig(): { sa: ServiceAccount; projectId: string; location: string } {
  const saJson = Deno.env.get("VERTEX_SERVICE_ACCOUNT_JSON");
  const projectId = Deno.env.get("VERTEX_PROJECT_ID");
  if (!saJson || !projectId) {
    throw json(
      { error: "Vertex AI service account is not configured." },
      500,
    );
  }
  let sa: ServiceAccount;
  try {
    sa = parseServiceAccount(saJson);
  } catch (e) {
    throw json(
      { error: "Vertex AI service account is not configured." },
      500,
    );
  }
  const location = Deno.env.get("VERTEX_LOCATION") || "us";
  return { sa, projectId, location };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return json({ error: "Missing authorization" }, 401);

  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !anon || !service) {
    return json({ error: "Server is not configured" }, 500);
  }

  const caller = createClient(url, anon, {
    global: { headers: { Authorization: authHeader } },
  });
  const admin = createClient(url, service);

  const {
    data: { user },
    error: userError,
  } = await caller.auth.getUser();
  if (userError || !user) return json({ error: "Not signed in" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid request body." }, 400);
  }

  // Verify action: minimal Vertex AI generateContent call to prove the
  // service account works. Platform-operator only — agency admins and
  // roles.manage must not reach this path. No credential material is returned.
  if (body.action === "verify") {
    const { data: profile } = await admin
      .from("profiles")
      .select("platform_admin, active, must_change_password")
      .eq("id", user.id)
      .maybeSingle();
    const operator = profile as
      | { platform_admin?: boolean; active?: boolean; must_change_password?: boolean }
      | null;
    if (!operator?.platform_admin || operator.active === false || operator.must_change_password) {
      return json(
        { error: "Only the Complyrer operator can check the AI connection." },
        403,
      );
    }
    let vertex: { sa: ServiceAccount; projectId: string; location: string };
    try {
      vertex = loadVertexConfig();
    } catch (resp) {
      return resp as Response;
    }
    const { data: platform } = await admin
      .from("platform_ai_settings")
      .select("default_model")
      .maybeSingle();
    const model = chooseModel(
      null,
      (platform as { default_model?: string } | null)?.default_model,
      Deno.env.get("GEMINI_MODEL"),
    );
    // The result (never a credential) is kept for the operator AI screen.
    async function record(ok: boolean, error?: string) {
      await admin
        .from("platform_ai_settings")
        .update(
          checkResultRow({
            ok,
            model,
            projectId: vertex.projectId,
            location: checkLocation,
            at: new Date(),
            error,
          }),
        )
        .eq("id", true);
    }
    // The location the model is actually served from (see vertex.ts).
    const checkLocation = resolveModelLocation(model, vertex.location);
    try {
      const result = await callVertexGenerate({
        sa: vertex.sa,
        projectId: vertex.projectId,
        location: checkLocation,
        model,
        body: {
          contents: [
            {
              role: "user",
              parts: [{ text: "Reply with the single word: ok" }],
            },
          ],
          generationConfig: { temperature: 0, maxOutputTokens: 8 },
        },
      });
      if (!result.ok) {
        const f = failureFromHttp(result.status, result.reason);
        const error = `Vertex AI returned HTTP ${result.status}${f.reason ? ` ${f.reason}` : ""} (${f.error_class}) for model ${model} at ${checkLocation}. Check the service account, project, region and model.`;
        console.error(JSON.stringify({ event: "extract_pcsp_check_failure", model, location: checkLocation, ...f }));
        await record(false, error);
        return json({ ok: false, error }, 502);
      }
      await record(true);
      return json({
        ok: true,
        project_id: vertex.projectId,
        location: checkLocation,
        model,
      });
    } catch (e) {
      // VertexAuthError / VertexGenerateError carry status-only messages.
      const f = failureFromException(e);
      const error = `Check failed (${f.error_class}): ${(e as Error).message}`;
      console.error(JSON.stringify({ event: "extract_pcsp_check_failure", model, location: checkLocation, ...f }));
      await record(false, error);
      return json({ ok: false, error }, 502);
    }
  }

  const uploadId = body.upload_id as string | undefined;
  const documentType = body.document_type as string | undefined;
  const documentText = body.document_text as string | undefined;
  const rawPages = body.document_pages;
  if (
    !uploadId ||
    !documentType ||
    (typeof documentText !== "string" && rawPages === undefined)
  ) {
    return json(
      { error: "upload_id, document_type, and document_pages (or document_text) are required." },
      400,
    );
  }
  if (documentType !== "pcsp" && documentType !== "annual_physician_order") {
    return json({ error: "Unknown document_type." }, 400);
  }
  // Narrowed copy for the closures below (TS drops the narrowing there).
  const docType: "pcsp" | "annual_physician_order" = documentType;
  // Page-by-page input (text pages + scanned page images), validated and
  // size-limited before anything else happens. Legacy text-only callers
  // become a single text page.
  let doc: DocumentParts;
  if (rawPages !== undefined) {
    const parsedPages = parseDocumentPages(rawPages);
    if (!parsedPages.ok) {
      return json({ error: parsedPages.error }, parsedPages.status);
    }
    doc = buildDocumentParts(parsedPages.pages, MAX_DOC_CHARS);
  } else {
    // PHI minimization: truncate server-side before the Vertex AI call.
    const truncatedText = (documentText ?? "").slice(0, MAX_DOC_CHARS);
    doc = {
      parts: [{ text: truncatedText }],
      imagePages: [],
      unreadablePages: [],
      allPages: [],
      textTruncated: truncatedText.length < (documentText ?? "").length,
    };
  }

  // The upload must exist; the caller must hold documents.review in the
  // upload's agency; and AI processing must be enabled for that agency
  // (BAA gate).
  const { data: upload, error: uploadError } = await admin
    .from("document_uploads")
    .select("id, agency_id, document_type, status")
    .eq("id", uploadId)
    .single();
  if (uploadError || !upload) {
    return json({ error: "Upload not found." }, 404);
  }
  const { data: membership } = await admin
    .from("memberships")
    .select("agency_id, role_key, role")
    .eq("user_id", user.id)
    .eq("agency_id", (upload as { agency_id: string }).agency_id)
    .maybeSingle();
  if (!membership) {
    return json({ error: "You are not a member of this agency." }, 403);
  }
  const { data: callerRole } = await admin
    .from("agency_roles")
    .select("permissions")
    .eq("agency_id", (membership as { agency_id: string }).agency_id)
    .eq(
      "template_key",
      (membership as { role_key?: string; role?: string }).role_key ??
        String((membership as { role?: string }).role),
    )
    .maybeSingle();
  if (
    (callerRole as { permissions?: Record<string, boolean> } | null)
      ?.permissions?.["documents.review"] !== true
  ) {
    return json(
      { error: "You do not have permission to review documents." },
      403,
    );
  }
  const { data: settings } = await admin
    .from("agency_ai_settings")
    .select("ai_processing_enabled, model")
    .eq("agency_id", (upload as { agency_id: string }).agency_id)
    .maybeSingle();
  if (
    !(settings as { ai_processing_enabled?: boolean } | null)?.ai_processing_enabled
  ) {
    return json(
      {
        error:
          "AI processing is not enabled for this agency. The Complyrer operator turns it on once the Google Cloud BAA and the agency's authorization are confirmed.",
        baa_required: true,
      },
      403,
    );
  }

  let vertex: { sa: ServiceAccount; projectId: string; location: string };
  try {
    vertex = loadVertexConfig();
  } catch (resp) {
    return resp as Response;
  }
  // The agency's model, else the operator's platform default, else
  // GEMINI_MODEL.
  const { data: platform } = await admin
    .from("platform_ai_settings")
    .select("default_model")
    .maybeSingle();
  const model = chooseModel(
    (settings as { model?: string | null } | null)?.model,
    (platform as { default_model?: string } | null)?.default_model,
    Deno.env.get("GEMINI_MODEL"),
  );

  // The location this model is served from (e.g. 3.x GA → `us`).
  const modelLocation = resolveModelLocation(model, vertex.location);
  const schema =
    documentType === "pcsp" ? PCSP_RESPONSE_SCHEMA : APO_RESPONSE_SCHEMA;

  async function callModel(): Promise<
    { ok: true; data: unknown } | { ok: false; failure: ExtractionFailure }
  > {
    let result: Awaited<ReturnType<typeof callVertexGenerate>>;
    try {
      result = await callVertexGenerate({
        sa: vertex.sa,
        projectId: vertex.projectId,
        location: modelLocation,
        model,
        body: {
          contents: [
            {
              role: "user",
              // Prompt, then the document's pages in order: text parts and
              // scanned page images interleaved exactly as in the file.
              parts: [
                { text: extractionPrompt(docType, doc.imagePages.length > 0) },
                ...doc.parts,
              ],
            },
          ],
          generationConfig: {
            responseMimeType: "application/json",
            responseSchema: schema,
            temperature: 0.1,
          },
        },
      });
    } catch (e) {
      // VertexAuthError → credential; VertexGenerateError → endpoint.
      return { ok: false, failure: failureFromException(e) };
    }
    if (!result.ok) {
      // HTTP status + Google's canonical status code only — never the
      // response body (could carry PHI or credential hints).
      return { ok: false, failure: failureFromHttp(result.status, result.reason) };
    }
    const payload = result.json as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string; thought?: boolean }> };
        finishReason?: string;
      }>;
    };
    const candidate = payload.candidates?.[0];
    // Thought-summary parts (if a model ever returns them) are not the answer.
    const text = candidate?.content?.parts
      ?.filter((p) => p.thought !== true)
      .map((p) => p.text ?? "")
      .join("");
    if (!text) return { ok: false, failure: failureEmpty(candidate?.finishReason) };
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, failure: failureParse("invalid_json") };
    }
    if (!looksValidExtraction(docType, data)) {
      return { ok: false, failure: failureParse("schema_mismatch") };
    }
    return { ok: true, data };
  }

  // Mark the upload as extracting before the call (best-effort; service
  // role bypasses RLS).
  await admin
    .from("document_uploads")
    .update({ status: "extracting" })
    .eq("id", uploadId);

  // One retry when retrying can help (network, 429, 5xx, empty/malformed
  // output), then the deterministic fallback so the pipeline never crashes —
  // every item gets needs_human_check and the record names the failure.
  let parsed: unknown = null;
  let failure: ExtractionFailure | null = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await callModel();
    if (r.ok) {
      parsed = r.data;
      failure = null;
      break;
    }
    failure = r.failure;
    console.error(
      failureLogLine({ uploadId, model, location: modelLocation, attempt, failure }),
    );
    if (!isRetryable(failure)) break;
  }
  const fallbackUsed = failure !== null;
  const fallback = failure
    ? fallbackExtraction(documentType, failure, model, modelLocation)
    : null;
  if (fallback) parsed = fallback.extracted_data;

  const data = (parsed ?? {}) as Record<string, unknown>;
  const mapped = fallback
    ? (fallback.items as unknown[])
    : toTrackableItems(documentType, data);
  // Scanned pages never produce an empty success: unreadable pages, or a
  // scan the model read nothing from, become needs-human-check items in
  // the review queue (nothing is filed).
  const attention = fallbackUsed
    ? { items: mapped, needsAttention: false, unreadablePages: doc.unreadablePages }
    : addAttentionItems({
      imagePages: doc.imagePages,
      unreadablePages: doc.unreadablePages,
      allPages: doc.allPages,
      modelUnreadable: data.unreadable_pages,
      items: mapped,
    });
  const items = attention.items;
  const confidence = failure
    ? { overall: 0, fallback: true, error_class: failure.error_class, http_status: failure.http_status }
    : attention.needsAttention
    ? { overall: 0, needs_attention: true, unreadable_pages: attention.unreadablePages }
    : { overall: 0.8 };

  const { data: rpcResult, error: rpcError } = await admin.rpc(
    "mark_extraction_complete",
    {
      p_upload_id: uploadId,
      p_extracted_data: data,
      p_confidence: confidence,
      p_model: model,
      p_items: items,
      p_schema_version: 1,
    },
  );
  if (rpcError) {
    // The extraction rows were not written — leave the audit trail in the
    // edge function response, not in the DB. Never leak credentials.
    return json(
      {
        error: "Extraction completed but could not be recorded.",
        detail: rpcError.message,
      },
      500,
    );
  }

  return json({
    ok: true,
    fallback_used: fallbackUsed,
    // Error class + status only (no content) so the client can say what failed.
    failure,
    needs_attention: attention.needsAttention,
    image_pages: doc.imagePages.length,
    extraction: rpcResult,
  });
});
