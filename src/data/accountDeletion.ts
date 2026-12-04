/**
 * In-app account deletion (App Store Guideline 5.1.1(v)).
 *
 * A signed-in person can ask, from Settings → Your account, for their
 * Complyrer account to be deleted. Complyrer serves a regulated industry, so
 * the request is finished by the Complyrer operator rather than instantly:
 * the operator removes the login and personal profile, and keeps the records
 * the agency must retain by law (signed acknowledgments, MAR entries, audit
 * history), which then show the person's name only as it was signed.
 *
 * Apple allows this extra step for highly regulated industries as long as the
 * person can start deletion inside the app. We commit to finishing within
 * 30 days.
 */

export type AccountDeletionStatus = "pending" | "completed";

export interface AccountDeletionRequest {
  id: string;
  userId: string;
  agencyId: string | null;
  fullName: string;
  email: string;
  agencyName: string;
  reason: string;
  status: AccountDeletionStatus;
  requestedAt: string;
  completedAt: string | null;
}

/** How long the operator has to finish a request. */
export const ACCOUNT_DELETION_DAYS = 30;

/** Longest reason we keep; anything past this is trimmed. */
export const ACCOUNT_DELETION_REASON_MAX = 500;

export function cleanDeletionReason(reason: string | undefined) {
  return (reason ?? "").trim().slice(0, ACCOUNT_DELETION_REASON_MAX);
}

/** The date by which a request must be finished, as an ISO date (YYYY-MM-DD). */
export function deletionDueDate(requestedAt: string) {
  const due = new Date(requestedAt);
  due.setUTCDate(due.getUTCDate() + ACCOUNT_DELETION_DAYS);
  return due.toISOString().slice(0, 10);
}

/** Whole days left before the due date; negative once it is overdue. */
export function deletionDaysLeft(requestedAt: string, now = new Date()) {
  const due = Date.parse(`${deletionDueDate(requestedAt)}T00:00:00Z`);
  const today = Date.parse(`${now.toISOString().slice(0, 10)}T00:00:00Z`);
  return Math.round((due - today) / 86_400_000);
}

/** Readable date for a request, e.g. "Jan 3, 2027". */
export function formatDeletionDate(isoDate: string) {
  return new Date(`${isoDate.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** Pending requests first, oldest (most urgent) first; then completed, newest first. */
export function sortDeletionRequests(requests: AccountDeletionRequest[]) {
  return [...requests].sort((a, b) => {
    if (a.status !== b.status) return a.status === "pending" ? -1 : 1;
    return a.status === "pending"
      ? a.requestedAt.localeCompare(b.requestedAt)
      : (b.completedAt ?? "").localeCompare(a.completedAt ?? "");
  });
}
