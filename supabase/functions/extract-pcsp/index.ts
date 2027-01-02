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
  MAX_DOC_CHARS,
  parseDocumentPages,
  type DocumentParts,
} from "./pages.ts";
import {
  extractionPrompt,
  looksValidExtraction,
  responseSchemaFor,
  toTrackableItems,
} from "./extraction.ts";
import { DEMO_READ_ONLY_MESSAGE, demoWritesLocked } from "../_shared/demo-lock.ts";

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

// MAX_DOC_CHARS (pages.ts): characters of text sent to the model. The
// response schema, prompt and item mapping live in extraction.ts (pure, so
// they are unit-tested).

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
  if (await demoWritesLocked(caller)) return json({ error: DEMO_READ_ONLY_MESSAGE, code: "demo_read_only" }, 403);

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
  const schema = responseSchemaFor(docType);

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
