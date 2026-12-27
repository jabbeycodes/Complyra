/**
 * individualTransfer.ts — T455: move an Individual to another house.
 *
 * The shared rules for the "Move to another house" flow, used by the local
 * store, the hosted API wrappers and the dialog. The database is the
 * enforcement of record (public.preview_individual_transfer /
 * public.transfer_individual, 20261219200000); everything here mirrors it.
 *
 * Therap parity (D66): a house is a Program on a Site; staff reach a person
 * through that house's caseload; a move re-enrols the person in the new
 * house, so the caseload follows and the old house is no longer linked. The
 * person's records stay the person's. We match the behaviour, not Therap's
 * forms. D68: no start, end or effective dates anywhere — a move is on the
 * moment it is saved. D55 / D65: training hours and consent gaps never block
 * a move.
 */

import { siteIndividualCap } from "./siteCapacity";

export const TRANSFER_REASON_MIN = 5;
export const TRANSFER_REASON_MAX = 500;

/** One house the person could move to (counts only; never names). */
export interface TransferSiteOption {
  id: string;
  name: string;
  /** People who live there now. */
  people: number;
  cap: number;
  full: boolean;
  /** Staff who work there (home house or a house-level assignment). */
  staff: number;
}

export interface TransferPreview {
  individualId: string;
  fromSiteId: string;
  fromSiteName: string;
  sites: TransferSiteOption[];
  /** What goes with the person (counts). */
  moves: {
    medications: number;
    consents: number;
    documents: number;
    lifeEvents: number;
    openItems: number;
  };
  /** What stays where it is (counts). */
  stays: {
    personAssignments: number;
    delegations: number;
  };
}

export interface TransferResult {
  transferId: string;
  individualId: string;
  fromSiteId: string;
  fromSiteName: string;
  toSiteId: string;
  toSiteName: string;
  reason: string;
  moved: {
    requirements: number;
    documentUploads: number;
    lifeEvents: number;
    ispPrograms: number;
  };
}

export interface TransferInput {
  individualId: string;
  toSiteId: string;
  reason: string;
}

/** Whitespace collapsed and trimmed, as the database stores it. */
export function cleanTransferReason(reason: string): string {
  return reason.replace(/\s+/g, " ").trim();
}

/** The plain refusal for a reason, or null when it is fine. */
export function transferReasonProblem(reason: string): string | null {
  const clean = cleanTransferReason(reason);
  if (clean.length < TRANSFER_REASON_MIN) {
    return `Say why this person is moving (at least ${TRANSFER_REASON_MIN} characters).`;
  }
  if (clean.length > TRANSFER_REASON_MAX) {
    return `Keep the reason under ${TRANSFER_REASON_MAX} characters.`;
  }
  return null;
}

/** The plain refusal when a house is full (same words as the database). */
export function houseFullMessage(siteName: string, people: number, cap: number): string {
  return `${siteName} is full. ${people} of ${cap} places are taken. Choose another house.`;
}

/** "2 of 3 places taken" — the line under each house. */
export function housePlacesLabel(site: Pick<TransferSiteOption, "people" | "cap">): string {
  return `${site.people} of ${site.cap} places taken`;
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** The lines the confirm step shows: what goes with the person. */
export function transferMovesLines(preview: TransferPreview): string[] {
  const { moves } = preview;
  return [
    "Chart and profile",
    plural(moves.medications, "medicine on the MAR", "medicines on the MAR"),
    plural(moves.consents, "consent", "consents"),
    plural(moves.documents, "document", "documents"),
    plural(moves.lifeEvents, "life event", "life events"),
    plural(moves.openItems, "open item", "open items"),
  ];
}

/** The lines the confirm step shows: who sees the person after the move. */
export function transferAccessLines(preview: TransferPreview, to: TransferSiteOption): string[] {
  const lines = [
    `Staff at ${to.name} will see this person right away (${plural(to.staff, "staff member", "staff members")}).`,
    `Staff at ${preview.fromSiteName || "the old house"} will no longer see this person.`,
  ];
  if (preview.stays.personAssignments > 0) {
    lines.push(
      `${plural(preview.stays.personAssignments, "staff member is", "staff members are")} assigned to this person directly and will keep that assignment.`,
    );
  }
  if (preview.stays.delegations > 0) {
    lines.push(
      `${plural(preview.stays.delegations, "nurse delegation stays", "nurse delegations stay")} with the staff at ${preview.fromSiteName || "the old house"}. The nurse sets up delegations for staff at ${to.name}.`,
    );
  }
  return lines;
}

/** The houses in the order the picker lists them: open houses first, then full ones. */
export function orderedTransferSites(sites: readonly TransferSiteOption[]): TransferSiteOption[] {
  return [...sites].sort(
    (a, b) => Number(a.full) - Number(b.full) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
}

/** Build a house option from local records (local store mirror of the RPC). */
export function transferSiteOption(input: {
  id: string;
  name: string;
  people: number;
  staff: number;
  agencyCode: string;
}): TransferSiteOption {
  const cap = siteIndividualCap(input.agencyCode);
  return { id: input.id, name: input.name, people: input.people, cap, full: input.people >= cap, staff: input.staff };
}

/* ------------------------------------------------------------------ */
/* Readiness: staff who work at the person's CURRENT house             */
/* ------------------------------------------------------------------ */

export interface HouseStaffMembership {
  userId: string;
  siteId: string | null;
  expiresOn?: string | null;
}

export interface HouseStaffAssignment {
  userId: string;
  siteId: string | null;
  individualId: string | null;
  startsOn: string;
  endsOn: string | null;
}

/**
 * T455: the staff who work with this person at the house they live in NOW —
 * membership home at the house, a house-level assignment to it, or a
 * person-level assignment to them (D68). The readiness item "Staff assigned
 * with a training sheet" counts only these, so after a move it recomputes
 * for the new house: the old house's training sheets stay on the chart as
 * history but no longer count. An assignment counts from its first day to its
 * last, the rule private.plan_confirming_staff() applies on hosted.
 */
export function currentHouseStaffIds(
  person: { id: string; siteId: string | null | undefined },
  memberships: readonly HouseStaffMembership[],
  assignments: readonly HouseStaffAssignment[],
  today: string,
): string[] {
  const ids = new Set<string>();
  const active = new Set<string>();
  for (const m of memberships) {
    if (m.expiresOn && m.expiresOn.slice(0, 10) < today) continue;
    active.add(m.userId);
    if (person.siteId && m.siteId === person.siteId) ids.add(m.userId);
  }
  for (const a of assignments) {
    if (!active.has(a.userId)) continue;
    if (a.startsOn.slice(0, 10) > today || (a.endsOn && a.endsOn.slice(0, 10) < today)) continue;
    if (a.individualId === person.id) ids.add(a.userId);
    else if (!a.individualId && person.siteId && a.siteId === person.siteId) ids.add(a.userId);
  }
  return [...ids].sort();
}

/** The houses a person is assigned to today through a house-level assignment. */
export function assignedHouseIds(
  assignments: readonly HouseStaffAssignment[],
  userId: string,
  today: string,
): string[] {
  return [...new Set(assignments.flatMap((a) =>
    a.userId === userId && !a.individualId && a.siteId &&
      a.startsOn.slice(0, 10) <= today && (!a.endsOn || a.endsOn.slice(0, 10) >= today)
      ? [a.siteId]
      : [],
  ))];
}

/**
 * T773: who works at each house now, by the same rule. A house's own page
 * counted home houses only, so a person assigned there from another house was
 * on the chart's staff list and missing from the house's count.
 */
export function houseStaffIdsBySite(
  siteIds: readonly string[],
  memberships: readonly HouseStaffMembership[],
  assignments: readonly HouseStaffAssignment[],
  today: string,
): Record<string, string[]> {
  const houseLevel = assignments.filter((row) => !row.individualId);
  return Object.fromEntries(
    siteIds.map((siteId) => [siteId, currentHouseStaffIds({ id: "", siteId }, memberships, houseLevel, today)]),
  );
}

/** The staff rows for one house; home houses only when the list is not in hand. */
export function staffAtHouse<T extends { id: string; siteId?: string | null }>(
  staff: readonly T[],
  siteId: string,
  houseStaffIds: Readonly<Record<string, readonly string[]>> | undefined,
): T[] {
  const ids = houseStaffIds?.[siteId];
  if (!ids) return staff.filter((row) => row.siteId === siteId);
  const here = new Set(ids);
  return staff.filter((row) => here.has(row.id));
}

/**
 * The training rows readiness counts: only staff in `houseStaffIds` when the
 * list is known; every row when it is not (legacy callers).
 */
export function trainingAtCurrentHouse<T extends { checklist: { staffUserId: string } }>(
  rows: readonly T[],
  houseStaffIds: readonly string[] | undefined,
): T[] {
  if (!houseStaffIds) return [...rows];
  const ids = new Set(houseStaffIds);
  return rows.filter((row) => ids.has(row.checklist.staffUserId));
}
