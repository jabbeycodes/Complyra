/**
 * Extraction failure classification for extract-pcsp.
 *
 * PURE module (no jsr:, no Deno globals) so vitest can import it.
 *
 * Why this exists: before this module, every failed model call ended in the
 * same fallback item — "The AI extractor could not parse this document" —
 * and the real cause (token mint rejected, 403, 404 model-not-found at the
 * location, schema mismatch…) was computed and then thrown away. Nothing
 * was logged, stored or returned, so a failure could not be diagnosed from
 * the record. Now the error CLASS, HTTP status and Google's canonical
 * reason code travel into the queue record, the function log and the
 * response.
 *
 * PHI discipline: a failure carries only the class, an HTTP status, a
 * sanitized machine reason code (e.g. NOT_FOUND, invalid_grant), the model
 * id and the location. Never document text, never a response body, never
 * credential material.
 */

import { VertexAuthError, VertexGenerateError } from "./vertex.ts";

export type ExtractionErrorClass =
  /** The service-account key could not mint a token, or Vertex returned 401. */
  | "credential"
  /** 403: the service account / project may not call this model (IAM, API not enabled, org policy). */
  | "permission"
  /** 404: the model is not served at this location (retired, wrong id, or wrong endpoint). */
  | "model"
  /** The endpoint could not be reached (DNS, TLS, network, timeout). */
  | "endpoint"
  /** 400: Vertex rejected the request shape (payload, schema, location value). */
  | "request"
  /** 429: quota or rate limit. */
  | "quota"
  /** 5xx from Vertex. */
  | "upstream"
  /** 200 but no text candidate (e.g. blocked, or output cut off). */
  | "empty"
  /** 200 with text that is not JSON, or JSON that does not match the schema. */
  | "parse";

export interface ExtractionFailure {
  error_class: ExtractionErrorClass;
  /** HTTP status from Vertex or the token endpoint; null when none (network/parse). */
  http_status: number | null;
  /** Sanitized machine code: Google status, OAuth error, finishReason, or a local tag. */
  reason: string | null;
}

/** Classes worth a second attempt; the rest fail the same way every time. */
const RETRYABLE: ReadonlySet<ExtractionErrorClass> = new Set([
  "endpoint",
  "quota",
  "upstream",
  "empty",
  "parse",
]);

export function isRetryable(failure: ExtractionFailure): boolean {
  return RETRYABLE.has(failure.error_class);
}

/** Class for a non-OK generateContent HTTP status. */
export function classifyHttpStatus(status: number): ExtractionErrorClass {
  if (status === 401) return "credential";
  if (status === 403) return "permission";
  if (status === 404) return "model";
  if (status === 429) return "quota";
  if (status >= 500) return "upstream";
  return "request";
}

function reasonOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  return /^[A-Za-z][A-Za-z_]{1,63}$/.test(v) ? v : null;
}

export function failureFromHttp(status: number, reason?: string): ExtractionFailure {
  return { error_class: classifyHttpStatus(status), http_status: status, reason: reasonOrNull(reason) };
}

/** Class for an exception thrown by the Vertex transport. */
export function failureFromException(e: unknown): ExtractionFailure {
  if (e instanceof VertexAuthError) {
    return {
      error_class: "credential",
      http_status: typeof e.status === "number" ? e.status : null,
      reason: reasonOrNull(e.reason) ?? "token_mint_failed",
    };
  }
  if (e instanceof VertexGenerateError) {
    return { error_class: "endpoint", http_status: null, reason: "network_error" };
  }
  return { error_class: "endpoint", http_status: null, reason: "request_threw" };
}

export function failureEmpty(finishReason?: unknown): ExtractionFailure {
  return { error_class: "empty", http_status: 200, reason: reasonOrNull(finishReason) ?? "no_content" };
}

export function failureParse(reason: "invalid_json" | "schema_mismatch"): ExtractionFailure {
  return { error_class: "parse", http_status: 200, reason };
}

const CLASS_SENTENCE: Record<ExtractionErrorClass, string> = {
  credential:
    "the AI service rejected the platform's Google Cloud credentials, so the document was never read",
  permission:
    "the AI service refused access for the platform's Google Cloud project, so the document was never read",
  model:
    "the configured AI model was not found at its Google Cloud location (it may be retired there), so the document was never read",
  endpoint: "the AI service could not be reached, so the document was never read",
  request: "the AI service rejected the extraction request, so the document was never read",
  quota: "the AI service was over its usage limit, so the document was never read",
  upstream: "the AI service had an internal error, so the document was never read",
  empty: "the AI service returned no extraction for this document",
  parse: "the AI extractor could not parse the AI service's answer for this document",
};

/** Short code shown in the record, e.g. "model · HTTP 404 NOT_FOUND". */
export function failureCode(f: ExtractionFailure): string {
  const parts: string[] = [f.error_class];
  if (f.http_status !== null) parts.push(`HTTP ${f.http_status}${f.reason ? ` ${f.reason}` : ""}`);
  else if (f.reason) parts.push(f.reason);
  return parts.join(" · ");
}

/**
 * The reviewer-facing description on the "Manual review required" item.
 * Names what actually went wrong (class + status) — never document content.
 */
export function failureDescription(f: ExtractionFailure, model: string, location: string): string {
  const sentence = CLASS_SENTENCE[f.error_class];
  return (
    `AI extraction failed: ${sentence}. ` +
    `A reviewer must read the document and enter the trackable items by hand. ` +
    `Error: ${failureCode(f)} (model ${model} at ${location}).`
  );
}

/** One structured, content-free log line for the function logs. */
export function failureLogLine(args: {
  uploadId: string;
  model: string;
  location: string;
  attempt: number;
  failure: ExtractionFailure;
}): string {
  return JSON.stringify({
    event: "extract_pcsp_model_failure",
    upload_id: args.uploadId,
    model: args.model,
    location: args.location,
    attempt: args.attempt,
    error_class: args.failure.error_class,
    http_status: args.failure.http_status,
    reason: args.failure.reason,
  });
}
