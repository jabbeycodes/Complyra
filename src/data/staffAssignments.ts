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
