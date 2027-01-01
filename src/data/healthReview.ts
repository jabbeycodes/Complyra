import { canCorrectHealthTrackEntry, healthEntryNeedsAlert, type HealthTrackEntry, type HealthTrackEntryHistory } from "./healthTrack";
import type { SessionUser } from "./types";

/**
 * PR #105: a health record that raises an alert waits until someone who
 * oversees care says what they did about it. The list itself is worked out by
 * health_entries_to_review in the database; this is the same rule for one
 * record already on screen, and for the demo.
 */

/** Records written before this are not asked for. Same day in the migration. */
export const HEALTH_REVIEW_FROM = "2027-01-01T00:00:00-06:00";

export interface HealthTrackReview {
  id: string;
  entryId: string;
  agencyId: string;
  individualId: string;
  /** What was done about the record. */
  note: string;
  reviewedByUserId: string | null;
  reviewedByName: string;
  reviewedAt: string;
}

/** Whoever may correct someone else's record may review one. */
export function canReviewHealthEntries(session: Pick<SessionUser, "roleKey" | "permissions"> | null): boolean {
  return session?.permissions["health.record"] === true && canCorrectHealthTrackEntry(session.roleKey);
}

export function validateHealthReviewNote(note: string): string | null {
  const clean = note.trim();
  if (!clean) return "Say what was done about this record.";
  return clean.length > 500 ? "Keep the note to 500 characters." : null;
}

type Wording = Pick<HealthTrackEntry, "kind" | "details" | "flaggedAbnormal">;

/**
 * "open" until a review is made after the newest wording that raised an alert
 * was written. Correcting a record to normal does not clear it.
 */
export function healthReviewState(
  entry: Wording & Pick<HealthTrackEntry, "createdAt" | "voidedAt">,
  versions: (Wording & Pick<HealthTrackEntryHistory, "replacedAt">)[],
  reviews: Pick<HealthTrackReview, "reviewedAt">[],
): "none" | "open" | "done" {
  if (entry.voidedAt) return "none";
  let writtenAt = Date.parse(entry.createdAt);
  let alertAt = -Infinity;
  for (const version of [...versions].sort((a, b) => Date.parse(a.replacedAt) - Date.parse(b.replacedAt))) {
    if (healthEntryNeedsAlert(version)) alertAt = writtenAt;
    writtenAt = Date.parse(version.replacedAt);
  }
  if (healthEntryNeedsAlert(entry)) alertAt = writtenAt;
  if (alertAt < Date.parse(HEALTH_REVIEW_FROM)) return "none";
  return reviews.some((review) => Date.parse(review.reviewedAt) >= alertAt) ? "done" : "open";
}

export function healthReviewFromRow(row: Record<string, unknown>): HealthTrackReview {
  return {
    id: String(row.id),
    entryId: String(row.entry_id),
    agencyId: String(row.agency_id),
    individualId: String(row.individual_id),
    note: String(row.note ?? ""),
    reviewedByUserId: (row.reviewed_by as string | null) ?? null,
    reviewedByName: String(row.reviewed_by_name || "Staff member"),
    reviewedAt: String(row.reviewed_at),
  };
}
