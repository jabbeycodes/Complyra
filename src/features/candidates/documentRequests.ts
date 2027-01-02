/**
 * T569 / T598: document request links, as HR sees them.
 *
 * A document request is a private follow-up link on a submitted
 * application (candidate_intake_manage 'request_documents'). Its token is
 * stored only as a hash, so a link that was not copied when it was issued
 * can never be shown again: "Send a new link" (resend_request) issues a
 * fresh token on the same request and the old one stops working.
 *
 * Pure helpers: the HR panel and the New Hire Binder read the same rows
 * through these, so both always say the same thing about a request.
 */
import { fieldLabel } from "./intake";

/** The fields of a candidate_intake_manage 'list' row a request needs. */
export interface DocumentRequestRow {
  id: string;
  follow_up: boolean;
  expires_at: string;
  submitted_at: string | null;
  revoked_at: string | null;
  opened_at?: string | null;
  candidate_name?: string | null;
  /** The application the request belongs to (null on rows from before T569). */
  application_id?: string | null;
  /** What the request asks for: field key → "required" | "optional". */
  request_fields?: Record<string, string> | null;
  /** When the current link was issued (created, or sent again). */
  issued_at?: string | null;
}

export type DocumentRequestState = "waiting" | "opened" | "received" | "expired" | "revoked";

export const documentRequestStateLabels: Record<DocumentRequestState, string> = {
  waiting: "Sent, not opened yet",
  opened: "Opened, not sent back yet",
  received: "Documents received",
  expired: "Request link expired",
  revoked: "Request link revoked",
};

/** Where a request stands. Received wins: an answered link is finished. */
export function documentRequestState(row: DocumentRequestRow, now = Date.now()): DocumentRequestState {
  if (row.submitted_at) return "received";
  if (row.revoked_at) return "revoked";
  if (Date.parse(row.expires_at) <= now) return "expired";
  return row.opened_at ? "opened" : "waiting";
}

/** A request that is still waiting on the person (its link can be revoked). */
export function documentRequestLive(state: DocumentRequestState): boolean {
  return state === "waiting" || state === "opened";
}

/** Any unanswered request can be sent again (a fresh token on the same request). */
export function documentRequestResendable(state: DocumentRequestState): boolean {
  return state !== "received";
}

/** Plain names of what a request asks for, required first, in a stable order. */
export function requestedDocumentNames(fields: Record<string, string> | null | undefined): string[] {
  if (!fields) return [];
  return Object.entries(fields)
    .filter(([, mode]) => mode === "required" || mode === "optional")
    .sort(([keyA, modeA], [keyB, modeB]) =>
      modeA === modeB ? keyA.localeCompare(keyB) : modeA === "required" ? -1 : 1)
    .map(([key, mode]) => `${requestLabel(key)}${mode === "optional" ? " (optional)" : ""}`);
}

/** Short labels for the request list (the form labels carry extra guidance). */
function requestLabel(key: string): string {
  if (key === "drivers_license") return "Driver’s license";
  if (key === "i9_documents") return "Form I-9 documents";
  return fieldLabel(key);
}

/** The requests that belong to one application, newest first. */
export function requestsForApplication<T extends DocumentRequestRow>(rows: readonly T[], applicationId: string): T[] {
  return rows
    .filter((row) => row.follow_up && row.application_id === applicationId)
    .sort((a, b) => (b.issued_at ?? "").localeCompare(a.issued_at ?? ""));
}

/** The newest request on an application that asks for this field key, if any. */
export function latestRequestFor<T extends DocumentRequestRow>(
  rows: readonly T[], applicationId: string, key: string,
): T | null {
  return requestsForApplication(rows, applicationId).find((row) => row.request_fields?.[key]) ?? null;
}

/** "Dec 6, 2026, 2:05 PM" — a date and a minute, never seconds. */
export function requestTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleString("en-US", {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
  });
}

/** The one line under a request: when it went out and until when it works. */
export function requestTimeline(row: DocumentRequestRow, now = Date.now()): string {
  const state = documentRequestState(row, now);
  const sent = requestTime(row.issued_at);
  const parts: string[] = [];
  if (sent) parts.push(`Sent ${sent}`);
  if (state === "received") parts.push(`Received ${requestTime(row.submitted_at)}`);
  else if (state === "revoked") parts.push(`Revoked ${requestTime(row.revoked_at)}`);
  else if (state === "expired") parts.push(`Expired ${requestTime(row.expires_at)}`);
  else parts.push(`Works until ${requestTime(row.expires_at)}`);
  return parts.join(" · ");
}

/** The public address of a request (or application) link for a token. */
export function candidateLinkUrl(origin: string, pathname: string, token: string): string {
  return `${origin}${pathname}#/candidate-intake/${token}`;
}
