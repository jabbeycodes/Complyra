/**
 * T454 / D68 — staff assignment management (the additive "extra houses and
 * people" list on a staff record).
 *
 * A staff member's effective reach is their membership home house PLUS their
 * staff_assignments rows (house-level: site_id; person-level: individual_id).
 * Access resolution already reads both (src/data/access.ts, mirroring
 * private.can_read_site / private.dsp_works_at_site). This module holds the
 * rules for MANAGING the rows, shared by the local and hosted APIs and the
 * Manage access UI. The database is the enforcement of record
 * (20261218140000_d68_assignment_on_off.sql: add_staff_assignment /
 * remove_staff_assignment / list_staff_assignments); the local API mirrors it.
 *
 * D68 (Josh, 2026-12-18): "I don't want start dates or last dates anywhere."
 * An assignment is ON or OFF:
 *   - Adding turns one house or one person on, now. No start date. It never
 *     touches the membership home or any other row.
 *   - Removing turns it off, now. The row leaves the current list (kept in
 *     assignment history), so it grants nothing from that moment — delegation
 *     eligibility and D67 house-group membership follow at once.
 *   - Who added / removed it, and when, is the Activity log
 *     (staff_assignment.added / staff_assignment.removed), naming the actor.
 */

export type StaffAssignmentKind = "house" | "person";

/** One current assignment as the Manage access list reads it. No dates. */
export interface StaffAssignmentView {
  id: string;
  agencyId: string;
  userId: string;
  kind: StaffAssignmentKind;
  /** The house: the row's own site, or the person's house for a person-level row. */
  siteId: string | null;
  siteName: string | null;
  individualId: string | null;
  /** Only when the viewer may read that person's record; otherwise null. */
  individualName: string | null;
  /** Ordering only (newest first); never shown as an assignment field. */
  createdAt: string;
}

export interface AddStaffAssignmentInput {
  userId: string;
  /** Exactly one of siteId / individualId. */
  siteId?: string | null;
  individualId?: string | null;
}

/**
 * T478 — what the "Add a house or a person" pickers offer for one staffer:
 * the agency's houses and people the permission-holder may assign them TO
 * (list_staff_assignment_options), NOT the viewer's own scoped workspace.
 * Houses exclude the staffer's home house and houses they already hold;
 * people exclude those they already hold.
 */
export interface StaffAssignmentOptions {
  houses: { id: string; name: string }[];
  people: { id: string; name: string; siteId: string | null; siteName: string | null }[];
}

/**
 * The Activity log actions the change history reads (target: the staffer's
 * profile). add / remove are written from D68 on; staff_assignment.ended is
 * kept so entries written before D68 still show.
 */
export const STAFF_ASSIGNMENT_ACTIONS = [
  "staff_assignment.added",
  "staff_assignment.removed",
  "staff_assignment.ended",
] as const;

/**
 * Date wording older (pre-D68) assignment entries carry — "starting
 * 2026-12-01", "no end date", "last day 2026-12-16". D68 has no dates
 * anywhere, so the change history never shows them. The stored Activity
 * row is untouched (actor, action and timestamp stay exactly as written);
 * only the words shown are cleaned.
 */
const ASSIGNMENT_DATE_WORDING: readonly RegExp[] = [
  /,?\s*\b(?:starting|starts(?: on)?|start(?:ing)? date|effective|from|last day|last date|ending|ends(?: on)?|end(?:ing)? date|until|through)\b:?\s*(?:on\s+)?\d{4}-\d{2}-\d{2}/gi,
  /,?\s*\bno (?:end|last|start) (?:date|day)\b/gi,
];

/**
 * D68 retest: how one staff_assignment.* Activity entry reads, wherever it is
 * shown (Manage access → Change history, the Activity log, the dashboard).
 *
 *  - No start / last-day wording, including on entries written before D68.
 *  - A person-level entry names the Individual — but only for a viewer who
 *    may read that Individual's record: `nameOf` answers from the viewer's
 *    own RLS-scoped individuals (hosted) or canReadIndividual (local) and
 *    returns null otherwise. The name is resolved when the entry is shown,
 *    never written into the audit text, so an Activity reader who cannot
 *    open that record (HR, a granted manager outside the house) still sees
 *    "one person at house …".
 *
 * Any other action passes through unchanged.
 */
export function staffAssignmentActivityDetail(
  action: string,
  detail: string,
  metadata: Record<string, unknown> | null | undefined,
  nameOf: (individualId: string) => string | null | undefined,
): string {
  if (!action.startsWith("staff_assignment.")) return detail;
  let text = detail;
  for (const pattern of ASSIGNMENT_DATE_WORDING) text = text.replace(pattern, "");
  const individualId = typeof metadata?.individual_id === "string" ? metadata.individual_id : null;
  const name = individualId ? nameOf(individualId)?.trim() : null;
  if (name) text = text.replace(/\bone person at house\b/i, `${name} at house`);
  return text.replace(/\s+([.,])/g, "$1").replace(/\s{2,}/g, " ").trim();
}

/** The Individual ids person-level assignment entries refer to (for name lookup). */
export function staffAssignmentActivityIndividualIds(
  rows: readonly { action?: unknown; metadata?: unknown }[],
): string[] {
  const ids = new Set<string>();
  for (const row of rows) {
    if (typeof row.action !== "string" || !row.action.startsWith("staff_assignment.")) continue;
    const meta = row.metadata as Record<string, unknown> | null | undefined;
    if (typeof meta?.individual_id === "string") ids.add(meta.individual_id);
  }
  return [...ids];
}

/** Validate an add request's shape: exactly one house or one person. */
export function checkAddStaffAssignment(input: AddStaffAssignmentInput): void {
  const hasSite = Boolean(input.siteId);
  const hasPerson = Boolean(input.individualId);
  if (hasSite === hasPerson) throw new Error("Choose one house or one person.");
}

/** The plain-words place an assignment names, for lists and messages. */
export function staffAssignmentPlace(row: Pick<StaffAssignmentView, "kind" | "siteName" | "individualName">): string {
  const house = row.siteName ?? "a house";
  if (row.kind === "house") return house;
  return row.individualName ? `${row.individualName} (at ${house})` : `One person at ${house}`;
}
