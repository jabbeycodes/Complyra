/**
 * individualDischarge.ts — T456: discharge / archive an Individual, and
 * re-admit them.
 *
 * The shared rules for the "Discharge" and "Re-admit" flows, used by the
 * local store, the hosted API wrappers and the dialogs. The database is the
 * enforcement of record (public.preview_individual_discharge /
 * discharge_individual / preview_individual_readmission / readmit_individual,
 * 20261219230000); everything here mirrors it.
 *
 * Therap parity (D66): a discharge ends the agency's link to the person,
 * takes them off the active lists, stops new daily records, and KEEPS their
 * record; a later admission re-uses the same record. We match the behaviour,
 * not Therap's forms. D68: no discharge date or effective date — a discharge
 * is on the moment it is saved.
 */

import { siteIndividualCap } from "./siteCapacity";
import type { TransferSiteOption } from "./individualTransfer";

export const DISCHARGE_NOTE_MIN = 5;
export const DISCHARGE_NOTE_MAX = 1000;

export const DISCHARGE_REASONS = [
  { key: "moved_to_another_provider", label: "Moved to another provider" },
  { key: "moved_home_or_family", label: "Moved home or in with family" },
  { key: "needs_more_care", label: "Needs more care than we provide (hospital, nursing home)" },
  { key: "chose_to_leave", label: "Chose to leave services" },
  { key: "funding_ended", label: "Funding or eligibility ended" },
  { key: "passed_away", label: "Passed away" },
  { key: "other", label: "Other reason" },
] as const;

export type DischargeReasonKey = (typeof DISCHARGE_REASONS)[number]["key"];

export function dischargeReasonLabel(key: string): string | null {
  return DISCHARGE_REASONS.find((reason) => reason.key === key)?.label ?? null;
}

export type IndividualStatus = "active" | "discharged";

/** A record with no status (older rows, the demo seed) is active. */
export function isDischarged(person: { status?: string | null } | null | undefined): boolean {
  return person?.status === "discharged";
}

/** Whitespace collapsed and trimmed, as the database stores it. */
export function cleanDischargeNote(note: string): string {
  return note.replace(/\s+/g, " ").trim();
}

/** The plain refusal for a discharge reason + note, or null when fine. */
export function dischargeReasonProblem(reasonKey: string, note: string): string | null {
  if (!dischargeReasonLabel(reasonKey)) return "Choose why this person is leaving.";
  const clean = cleanDischargeNote(note);
  if (reasonKey === "other" && clean.length < DISCHARGE_NOTE_MIN) {
    return `Say why this person is leaving (at least ${DISCHARGE_NOTE_MIN} characters).`;
  }
  if (clean.length > DISCHARGE_NOTE_MAX) return `Keep the note under ${DISCHARGE_NOTE_MAX} characters.`;
  return null;
}

/** The plain refusal for a re-admission note, or null when fine. */
export function readmitNoteProblem(note: string): string | null {
  const clean = cleanDischargeNote(note);
  if (clean.length < DISCHARGE_NOTE_MIN) {
    return `Say why this person is coming back (at least ${DISCHARGE_NOTE_MIN} characters).`;
  }
  if (clean.length > DISCHARGE_NOTE_MAX) return `Keep the note under ${DISCHARGE_NOTE_MAX} characters.`;
  return null;
}

export const DISCHARGED_READ_ONLY_MESSAGE = "This person has been discharged. Their chart is read-only.";

export interface DischargeOpenItem {
  kind: "event_report" | "requirement" | "personal_funds";
  label: string;
  status: string;
}

export interface DischargePreview {
  individualId: string;
  siteId: string;
  siteName: string;
  /** Active people at the house now (this person included) and its cap. */
  sitePeople: number;
  siteCap: number;
  closes: {
    medications: number;
    personAssignments: number;
    delegations: number;
  };
  kept: {
    documents: number;
    notes: number;
  };
  openItems: DischargeOpenItem[];
}

export interface DischargeInput {
  individualId: string;
  reasonKey: string;
  note: string;
}

export interface DischargeResult {
  dischargeId: string;
  individualId: string;
  siteId: string;
  siteName: string;
  reasonKey: string;
  reason: string;
  note: string;
  closed: {
    personAssignments: number;
    delegations: number;
    medications: number;
  };
}

export interface ReadmitPreview {
  individualId: string;
  lastSiteId: string;
  lastSiteName: string;
  sites: TransferSiteOption[];
}

export interface ReadmitInput {
  individualId: string;
  siteId: string;
  note: string;
}

export interface ReadmitResult {
  dischargeId: string;
  individualId: string;
  siteId: string;
  siteName: string;
  note: string;
}

/** One history line on the archived chart. */
export interface DischargeHistoryRow {
  id: string;
  kind: "discharged" | "readmitted";
  reasonLabel: string;
  note: string;
  siteName: string;
  actedByName: string;
  createdAt: string;
}

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** The "what closes" lines on the confirm step. */
export function dischargeClosesLines(preview: DischargePreview): string[] {
  const after = Math.max(preview.sitePeople - 1, 0);
  const lines = [
    `Their place at ${preview.siteName || "the house"} frees up (${after} of ${preview.siteCap} places taken after this).`,
    preview.closes.medications > 0
      ? `The MAR stops: ${plural(preview.closes.medications, "medicine", "medicines")} will no longer be given or recorded here.`
      : "The MAR stops. No medicines are on it.",
    "Shift notes, event reports and other daily records stop for this person.",
    "Staff at the house will no longer see this person.",
  ];
  if (preview.closes.personAssignments > 0) {
    lines.push(
      `${plural(preview.closes.personAssignments, "staff assignment", "staff assignments")} to this person will be turned off.`,
    );
  }
  if (preview.closes.delegations > 0) {
    lines.push(`${plural(preview.closes.delegations, "nurse delegation", "nurse delegations")} will end.`);
  }
  return lines;
}

/** The "what is kept" lines on the confirm step. */
export function dischargeKeptLines(preview: DischargePreview): string[] {
  return [
    "The whole chart is kept for audit. Nothing is deleted.",
    `${plural(preview.kept.documents, "document", "documents")} and ${plural(preview.kept.notes, "shift note", "shift notes")} stay readable, read-only.`,
    "Administrators, program managers and auditors can still open the chart.",
  ];
}

/** Build a house option for re-admission (local mirror of the RPC). */
export function readmitSiteOption(input: {
  id: string;
  name: string;
  people: number;
  staff: number;
  agencyCode: string;
}): TransferSiteOption {
  const cap = siteIndividualCap(input.agencyCode);
  return { id: input.id, name: input.name, people: input.people, cap, full: input.people >= cap, staff: input.staff };
}

/** People who hold a seat: everyone not discharged. */
export function activeIndividuals<T extends { status?: string | null }>(people: readonly T[]): T[] {
  return people.filter((person) => !isDischarged(person));
}

/**
 * T533: notices about a discharged person stop counting. At discharge the
 * person's UNREAD notices (badge counts, bell worklists) are retired; read
 * notices stay as history. Event-report notices are exempt: a report about
 * something that happened before the discharge must still be reviewed and
 * closed (T456).
 *
 * A notice is "about" the person when its entity is the person (or a
 * `person:…` key such as a missing-consent gap), any row tied to the person
 * (a consent, packet, medicine, order, renewal, care plan, …), or it links
 * into the person's chart. Mirrors private.retire_discharged_person_notices
 * (20261220090000); a pgTAP file pins the hosted half.
 */
export const DISCHARGE_NOTICE_EXEMPT_ENTITY_TYPES: readonly string[] = ["ger_report", "incident"];

export function isNoticeAboutDischargedPerson(
  row: { type: string; entityType?: string | null; entityId?: string | null; deepLink?: string | null },
  personId: string,
  relatedEntityIds: ReadonlySet<string>,
): boolean {
  if (row.type.startsWith("ger.")) return false;
  if (row.entityType && DISCHARGE_NOTICE_EXEMPT_ENTITY_TYPES.includes(row.entityType)) return false;
  const entityId = row.entityId ?? "";
  if (entityId && (entityId === personId || entityId.startsWith(`${personId}:`) || relatedEntityIds.has(entityId))) {
    return true;
  }
  return Boolean(row.deepLink && row.deepLink.includes(`/plans/${personId}`));
}

/**
 * Ids of every local row tied to one person (any collection whose rows carry
 * `individualId`): the local mirror of the catalog scan the hosted retire
 * function does over tables with an individual_id column.
 */
export function rowIdsForPerson(db: object, personId: string): Set<string> {
  const ids = new Set<string>();
  for (const value of Object.values(db)) {
    if (!Array.isArray(value)) continue;
    for (const row of value as unknown[]) {
      if (row && typeof row === "object") {
        const record = row as { id?: unknown; individualId?: unknown };
        if (record.individualId === personId && typeof record.id === "string") ids.add(record.id);
      }
    }
  }
  return ids;
}
