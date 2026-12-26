/**
 * T779: HR asks a staff member, in the app, for an identity document.
 *
 * One request is one person and one identity item. It stays open for 7 days,
 * HR can cancel it, and the upload closes it. It carries no token: the notice
 * opens the person's own binder behind their own sign-in. (The private link in
 * features/candidates/documentRequests.ts is the other route, for hires from
 * Candidate intake who may not have signed in yet.)
 *
 * The database enforces all of this (20261225140000); these are the same
 * rules for the screens and the demo store.
 */
export const BINDER_REQUEST_DAYS = 7;

/** The identity items a request may name, as they read in a sentence. */
export const BINDER_REQUEST_LABELS: Record<string, string> = {
  "drivers-license": "driver’s license",
  "i9-employment-eligibility": "Form I-9 documents",
};

export interface BinderRequest {
  id: string;
  agencyId: string;
  staffId: string;
  itemKey: string;
  requestedByName: string;
  requestedAt: string;
  expiresAt: string;
  cancelledAt: string | null;
  answeredAt: string | null;
}

export type BinderRequestState = "open" | "expired" | "cancelled" | "answered";

export function binderRequestState(request: BinderRequest, now = Date.now()): BinderRequestState {
  if (request.answeredAt) return "answered";
  if (request.cancelledAt) return "cancelled";
  // An unreadable date is never an open request.
  return Date.parse(request.expiresAt) > now ? "open" : "expired";
}

/**
 * The request to show for this item: the one not yet closed, else the newest.
 * An item has at most one unclosed request (hr_binder_requests_one_open), so
 * a cancelled one saved in the same instant can never hide it.
 */
export function latestBinderRequest(requests: readonly BinderRequest[], itemKey: string): BinderRequest | null {
  const closed = (request: BinderRequest) => Number(Boolean(request.cancelledAt || request.answeredAt));
  return requests
    .filter((request) => request.itemKey === itemKey)
    .sort((a, b) => closed(a) - closed(b) || b.requestedAt.localeCompare(a.requestedAt))[0] ?? null;
}

/** "Jan 1, 2027", on the agency's calendar. */
export function binderRequestDay(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? "" : at.toLocaleDateString("en-US", {
    timeZone: "America/Chicago", month: "short", day: "numeric", year: "numeric",
  });
}
