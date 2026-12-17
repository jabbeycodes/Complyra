/**
 * T454 — staff assignment management (the additive "extra houses and people"
 * list on a staff record).
 *
 * A staff member's effective reach is their membership home house PLUS their
 * staff_assignments rows (house-level: site_id; person-level: individual_id).
 * Access resolution already reads both (src/data/access.ts, mirroring
 * private.can_read_site / private.dsp_works_at_site). This module holds the
 * rules for MANAGING the rows, shared by the local and hosted APIs and the
 * Manage access UI. The database (20261217100000_staff_assignment_management
 * .sql: add_staff_assignment / end_staff_assignment / list_staff_assignments)
 * is the enforcement of record; the local API mirrors it line for line.
 *
 *   - Adding never touches the membership home or any existing row.
 *   - Start date: the agency's today by default; may be backdated, never
 *     future-dated (DSP read scope ignores ends_on by design, so a future row
 *     "cancelled" by end-dating would still open read access on its start
 *     day — starting today or earlier keeps end-dating sound).
 *   - Removing is END-DATING (ends_on = the last day). Rows are never
 *     deleted. The last day defaults to today; yesterday ("stop right away")
 *     is the earliest choice, and never before the day before the start.
 */
import { assertCalendarDate } from "./access";

export type StaffAssignmentKind = "house" | "person";
export type StaffAssignmentStatus = "current" | "ended" | "upcoming";

/** One assignment row as the Manage access list reads it. */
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
  startsOn: string;
  endsOn: string | null;
  createdAt: string;
}

export interface AddStaffAssignmentInput {
  userId: string;
  /** Exactly one of siteId / individualId. */
  siteId?: string | null;
  individualId?: string | null;
  /** YYYY-MM-DD; defaults to the agency's today. */
  startsOn?: string | null;
}

/**
 * T478 — what the "Add a house or a person" pickers offer for one staffer:
 * the agency's houses and people the permission-holder may assign them TO
 * (list_staff_assignment_options), NOT the viewer's own scoped workspace.
 * Houses exclude the staffer's home house and houses with a current house
 * assignment; people exclude those with a current person assignment.
 */
export interface StaffAssignmentOptions {
  houses: { id: string; name: string }[];
  people: { id: string; name: string; siteId: string | null; siteName: string | null }[];
}

/** The Activity log actions an add / end writes (target: the staffer's profile). */
export const STAFF_ASSIGNMENT_ACTIONS = [
  "staff_assignment.added",
  "staff_assignment.ended",
] as const;

/** Shift a YYYY-MM-DD date by whole days (calendar arithmetic, UTC-safe). */
export function shiftDate(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Current = started and not past its last day; upcoming = starts later. */
export function staffAssignmentStatus(
  row: Pick<StaffAssignmentView, "startsOn" | "endsOn">,
  today: string,
): StaffAssignmentStatus {
  if (row.startsOn > today) return "upcoming";
  if (row.endsOn && row.endsOn < today) return "ended";
  // A row whose last day falls before its start never ran.
  if (row.endsOn && row.endsOn < row.startsOn) return "ended";
  return "current";
}

/** Can this row still be ended? Not once its last day has passed. */
export function canEndStaffAssignment(
  row: Pick<StaffAssignmentView, "endsOn">,
  today: string,
): boolean {
  return !row.endsOn || row.endsOn >= today;
}

/** Validate an add request's shape and start date; returns the start date. */
export function checkAddStaffAssignment(input: AddStaffAssignmentInput, today: string): string {
  const hasSite = Boolean(input.siteId);
  const hasPerson = Boolean(input.individualId);
  if (hasSite === hasPerson) throw new Error("Choose one house or one person.");
  const startsOn = input.startsOn || today;
  assertCalendarDate(startsOn, "Use a valid start date.");
  if (startsOn > today) throw new Error("The start date cannot be in the future.");
  return startsOn;
}

/** Validate an end request; returns the last day. */
export function checkEndStaffAssignment(
  row: Pick<StaffAssignmentView, "startsOn" | "endsOn">,
  endsOn: string | null | undefined,
  today: string,
): string {
  if (!canEndStaffAssignment(row, today)) throw new Error("This assignment has already ended.");
  const last = endsOn || today;
  assertCalendarDate(last, "Use a valid last day.");
  if (last < shiftDate(today, -1)) throw new Error("The last day cannot be earlier than yesterday.");
  if (last < shiftDate(row.startsOn, -1)) throw new Error("The last day cannot be before the start date.");
  return last;
}

/** The plain-words place an assignment names, for lists and messages. */
export function staffAssignmentPlace(row: Pick<StaffAssignmentView, "kind" | "siteName" | "individualName">): string {
  const house = row.siteName ?? "a house";
  if (row.kind === "house") return house;
  return row.individualName ? `${row.individualName} (at ${house})` : `One person at ${house}`;
}
