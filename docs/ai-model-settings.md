# AI model settings (PCSP extraction pipeline)

The PCSP document-extraction pipeline sends uploaded PCSPs / annual
physician orders to Gemini **through Vertex AI (Google Cloud)** — not the
Gemini Developer API. Vertex AI is the path a Google Cloud HIPAA BAA can
cover. Full operator steps: [docs/vertex-ai-setup.md](./vertex-ai-setup.md).

## Secrets the ship step must set

Set these as **Supabase function secrets** for the `extract-pcsp` function
(`supabase/functions/extract-pcsp/index.ts`). They are NOT database
columns and must never land in a migration, a `.env` file in the repo,
memory, or chat.

| Secret                        | Required | Default            | Notes                                                              |
| ----------------------------- | -------- | ------------------ | ------------------------------------------------------------------ |
| `VERTEX_SERVICE_ACCOUNT_JSON` | yes      | —                  | Service-account JSON key. Read from `Deno.env` only. Never logged, never returned, never stored. |
| `VERTEX_PROJECT_ID`           | yes      | —                  | GCP project id. Recorded on `agency_ai_settings.vertex_project_id` at verification (display only). |
| `VERTEX_LOCATION`             | no       | `us`               | Vertex AI location: `us` (US multi-region, recommended for PHI), a region such as `us-central1`, or `global`. The location actually called follows the model — see "Model locations" below. |
| `GEMINI_MODEL`                | no       | `gemini-2.5-flash` | Last fallback: the agency's model, then the operator's default model (`platform_ai_settings.default_model`), come first. |

The old `GEMINI_API_KEY` Developer-API secret is no longer read — delete
it at ship time (`supabase secrets unset GEMINI_API_KEY`).

## Model locations

Google serves each model at specific endpoints
([Specify an endpoint](https://docs.cloud.google.com/vertex-ai/generative-ai/docs/learn/locations)):
regional `https://{region}-aiplatform.googleapis.com`, multi-region
`https://aiplatform.us.rep.googleapis.com` (`us`) / `aiplatform.eu.rep.googleapis.com`
(`eu`), and global `https://aiplatform.googleapis.com` (`locations/global`).
`resolveModelLocation()` in `supabase/functions/extract-pcsp/vertex.ts` picks
the location per model:

| Model                                         | Served at                     | With `VERTEX_LOCATION=us` |
| --------------------------------------------- | ----------------------------- | ------------------------- |
| `gemini-2.5-*`                                | the configured location       | `us`                      |
| GA `gemini-3.x-flash` / `-pro` (e.g. `gemini-3.8-flash`) | `us` / `eu` multi-region (a `us-*` region lifts to `us`, `europe-*` to `eu`; never global) | `us` |
| Preview `gemini-3*-preview` (e.g. `gemini-3-flash-preview`, `gemini-3.1-pro-preview`) | `global` only (Google offers no regional endpoint; processing region is not controllable) | `global` |
| anything else                                 | the configured location       | `us`                      |

## Operator AI settings

The operator's **AI settings** screen (operator console) has four parts:

- **Connection:** provider, project, region and the last connection check.
  "Check connection" calls `extract-pcsp` with `{ action: "verify" }`
  (active operator with no required password change). The function mints an OAuth
  token from the service account and sends one minimal `generateContent` call
  ("Reply with the single word: ok") to the default model. It records the
  result, time, model, project and region in `platform_ai_settings` and
  returns `{ ok, project_id, location, model }`. Credential material is never
  returned or stored.
- **Default model:** `platform_ai_settings.default_model`, used by every
  agency without its own model (`operator_set_platform_ai`).
- **Agency AI extraction:** per agency, on/off and an optional model
  (`operator_set_agency_ai`). Each agency's operator Settings page links here
  with that agency chosen.
- **What the AI reads:** PCSP and annual physician order extraction, and the
  limits (15 MB files, PDF or Word, first 120,000 characters of text, up to
  40 scanned pages read as page images).

Every change is kept in `ai_settings_changes`, which only the operator can read.

## BAA requirement

`agency_ai_settings.ai_processing_enabled` defaults to **false**. The
`extract-pcsp` function refuses to call Vertex AI while it is false and
returns a `403` with `baa_required: true`.

Sending PHI to Google without a Business Associate Agreement would be a
HIPAA violation. Only the Complyrer operator turns AI on, and only after
confirming that the Google Cloud HIPAA BAA (Cloud Console → IAM & Admin →
HIPAA Business Associate Addendum) covers the project and that the agency has
authorized AI reading of its documents. `operator_set_agency_ai` refuses to
turn AI on without that confirmation and records who confirmed it and when
(`authorization_confirmed_by`, `authorization_confirmed_at`). The
confirmation is a record, not an agreement.

## PHI minimization

- The client uploads the PDF to the private `pcsp-documents` bucket. The
  edge function never receives the file: the browser reads it page by
  page and sends `document_pages` in order — a page with a text layer as
  its **text**, a page without one (a scan) as a bounded **page image**
  (JPEG, long edge 1536 px). Gemini reads the page images on Vertex AI
  under the Google Cloud BAA. Blank pages send nothing.
- Limits, enforced in the browser and again in `extract-pcsp`
  (`supabase/functions/extract-pcsp/pages.ts`): 40 scanned pages, 2 MB per
  page image, 12 MB of page images in total. Over a limit, nothing is sent
  and the document can be saved to the chart without AI processing.
- A document with neither text nor a readable page image stops in the
  browser ("No readable text found") with the same save-without-AI path.
- A scanned page the model cannot read never yields an empty success: it
  becomes a needs-human-check item in the review queue.
- `extract-pcsp` truncates text server-side to ~120k characters before
  the Vertex AI call — a full PCSP fits, but nothing extra is transmitted.
- The prompt instructs the model to return `null` for anything the
  document does not state (no hallucinated PHI).
- On a failed model call the function retries once when retrying can help
  (network, 429, 5xx, empty or malformed output; not 401/403/404/400), then
  records a deterministic fallback extraction whose every item carries
  `needs_human_check: true` — the pipeline never crashes.
- The fallback record names what failed (`supabase/functions/extract-pcsp/failure.ts`):
  the "Manual review required — extraction failed" item reads e.g.
  "Error: model · HTTP 404 NOT_FOUND (model gemini-2.5-flash at us)", and
  `document_extractions.extracted_data._failure` / `confidence.error_class`
  carry the same fields. Classes: `credential` (token mint rejected or 401),
  `permission` (403), `model` (404: model not served at that location),
  `endpoint` (unreachable), `request` (400), `quota` (429), `upstream` (5xx),
  `empty` (no answer; reason = finishReason), `parse` (not JSON / wrong shape).
  Each failed attempt also logs one `extract_pcsp_model_failure` JSON line.
- On Vertex AI errors the function keeps the HTTP status plus Google's
  canonical status code (e.g. `NOT_FOUND`) or the OAuth error code (e.g.
  `invalid_grant`) only — never messages or response bodies, which could
  carry PHI or credential hints.
- The agency_id-scoped RLS policies mean ordinary staff only ever see
  approved/activated items at their own sites; raw extraction JSON is
  reviewers-only.

## Rotation / revocation

To rotate: create a new JSON key on the same service account, re-run
`supabase secrets set VERTEX_SERVICE_ACCOUNT_JSON=...`, then delete the
old key in Cloud Console. No database row carries a credential, so there
is nothing to clean up in the DB. Deleting or disabling the key in IAM &
Admin revokes access immediately; the function fails closed with a 502.
