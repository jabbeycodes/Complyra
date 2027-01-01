/**
 * D62 (founder ruling 2026-12-17, closes T17) — Intake drafts.
 *
 * Incomplete intake is an in-progress work-queue state, never a live record.
 * A draft lives in its own store (local: db.intakeDrafts; hosted:
 * public.intake_drafts, reachable only through the save / list / discard
 * RPCs), so no roster, count, score or obligation ever sees it. Only a
 * completed activation creates the live Individual — the existing create
 * path, carrying the draft's id (hosted: individuals.intake_draft_id + the
 * activation trigger in 20261218180000_d62_intake_drafts.sql).
 *
 * This module holds the shape and the pure rules both API halves share.
 */
import {
  ADMISSION_DETAIL_KEYS,
  admissionEssentialsMissing,
  cleanPersonName,
  emptyAdmissionDetails,
  normalizeAdmissionDetails,
  mapDuplicateMatch,
  type AdmissionDetails,
  type DuplicateMatch,
} from "./admission";

/** The identity fields of an intake (D62). */
export interface IntakeIdentityFields {
  fullName: string;
  goesBy: string;
  dateOfBirth: string;
  dmhId: string;
  siteId: string;
  enrolledOn: string;
}

/**
 * The intake form fields a draft may hold (all optional while a draft):
 * identity (D62) plus the admission details (admission upgrade).
 */
export interface IntakeDraftFields extends IntakeIdentityFields, AdmissionDetails {}

export const INTAKE_IDENTITY_FIELD_KEYS = [
  "fullName",
  "goesBy",
  "dateOfBirth",
  "dmhId",
  "siteId",
  "enrolledOn",
] as const satisfies readonly (keyof IntakeIdentityFields)[];

export const INTAKE_DRAFT_FIELD_KEYS = [
  ...INTAKE_IDENTITY_FIELD_KEYS,
  ...ADMISSION_DETAIL_KEYS,
] as const satisfies readonly (keyof IntakeDraftFields)[];

/** Mirrors private.intake_draft_fields(): the longest value an identity field may hold. */
export const INTAKE_DRAFT_FIELD_MAX = 200;

export interface IntakeDraft {
  id: string;
  agencyId: string;
  siteId: string | null;
  siteName: string;
  fields: IntakeDraftFields;
  startedBy: string | null;
  startedByName: string;
  startedAt: string;
  updatedBy: string | null;
  updatedByName: string;
  updatedAt: string;
  /**
   * T522: the draft was saved as a confirmed different person from a
   * possible duplicate. Kept only while the name, date of birth and DMH ID
   * are unchanged; null otherwise.
   */
  duplicateConfirmation: IntakeDraftDuplicateConfirmation | null;
  /**
   * T565: live Individuals and other open drafts that may be this same
   * person (list_intake_drafts, 20261221120000). Missing before that
   * migration is applied.
   */
  possibleDuplicates?: DuplicateMatch[];
}

/** T522: who confirmed a draft is a different person, when and why. */
export interface IntakeDraftDuplicateConfirmation {
  reason: string;
  confirmedByName: string;
  confirmedAt: string;
}

/** Local store row (the hosted table's columns). */
export interface LocalIntakeDraftRow {
  id: string;
  agencyId: string;
  siteId: string | null;
  fields: IntakeDraftFields;
  status: "draft" | "activated";
  startedBy: string;
  startedAt: string;
  updatedBy: string;
  updatedAt: string;
  activatedIndividualId: string | null;
  activatedBy: string | null;
  activatedAt: string | null;
  /** T522: the draft's duplicate confirmation (see save_intake_draft). */
  duplicateConfirmedReason?: string | null;
  duplicateConfirmedBy?: string | null;
  duplicateConfirmedAt?: string | null;
  duplicateConfirmedKey?: string | null;
}

/** Activity log actions (audit_events.action), one per draft step. */
export const INTAKE_DRAFT_ACTIONS = [
  "intake_draft.created",
  "intake_draft.updated",
  "intake_draft.discarded",
  "intake_draft.activated",
] as const;

export function emptyIntakeDraftFields(): IntakeDraftFields {
  return {
    fullName: "",
    goesBy: "",
    dateOfBirth: "",
    dmhId: "",
    siteId: "",
    enrolledOn: "",
    ...emptyAdmissionDetails(),
  };
}

/** Trim every known field and drop anything else (mirrors private.intake_draft_fields). */
export function normalizeIntakeDraftFields(input: Partial<Record<string, unknown>>): IntakeDraftFields {
  const out = emptyIntakeDraftFields();
  for (const key of INTAKE_IDENTITY_FIELD_KEYS) {
    const raw = input[key];
    const value = typeof raw === "string" ? raw.trim() : "";
    if (value.length > INTAKE_DRAFT_FIELD_MAX) {
      throw new Error("Intake draft details are too long.");
    }
    out[key] = value;
  }
  // T523: names keep plain spaces (mirrors save_intake_draft).
  out.fullName = cleanPersonName(out.fullName);
  out.goesBy = cleanPersonName(out.goesBy);
  return { ...out, ...normalizeAdmissionDetails(input) };
}

/** The admission details part of a draft's fields. */
export function admissionDetailsOf(fields: IntakeDraftFields): AdmissionDetails {
  return Object.fromEntries(ADMISSION_DETAIL_KEYS.map((key) => [key, fields[key] ?? ""])) as unknown as AdmissionDetails;
}

export function intakeDraftHasContent(fields: IntakeDraftFields): boolean {
  return INTAKE_DRAFT_FIELD_KEYS.some((key) => fields[key] !== "");
}

/** Same entries, as saving would keep them (outer spaces do not count). */
export function sameIntakeDraftFields(a: IntakeDraftFields, b: IntakeDraftFields): boolean {
  return INTAKE_DRAFT_FIELD_KEYS.every((key) => (a[key] ?? "").trim() === (b[key] ?? "").trim());
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Partial is fine; wrong is not. Returns the refusal message the save RPC
 * gives, or null when the draft may be saved. `today` is the Central date.
 */
export function intakeDraftSaveProblem(fields: IntakeDraftFields, today: string): string | null {
  if (!intakeDraftHasContent(fields)) return "Enter at least one detail before saving a draft.";
  for (const key of ["dateOfBirth", "enrolledOn"] as const) {
    if (fields[key] && !isCalendarDate(fields[key])) {
      return "Enter a valid date, or leave it blank for now.";
    }
  }
  if (fields.dateOfBirth && fields.dateOfBirth > today) return "Date of birth cannot be in the future.";
  return null;
}

/**
 * What a draft still needs before it can be activated (plain labels, in form
 * order). Empty means the form is complete enough to activate: the identity
 * three plus the admission essentials (sex, a reachable guardian or
 * emergency contact).
 */
export function intakeDraftMissing(fields: IntakeDraftFields): string[] {
  const missing: string[] = [];
  if (!fields.fullName.trim()) missing.push("legal name");
  if (!fields.dateOfBirth) missing.push("date of birth");
  if (!fields.siteId) missing.push("program site");
  missing.push(...admissionEssentialsMissing(admissionDetailsOf({ ...emptyIntakeDraftFields(), ...fields })));
  return missing;
}

/** How a draft is named in the list (never invents a name). */
export function intakeDraftTitle(draft: Pick<IntakeDraft, "fields">): string {
  return draft.fields.fullName || draft.fields.goesBy || "Unnamed intake";
}

/** Map one row of list_intake_drafts() / save_intake_draft() (hosted JSON). */
export function mapIntakeDraft(row: Record<string, unknown>): IntakeDraft {
  const fields = normalizeIntakeDraftFields((row.fields as Record<string, unknown>) ?? {});
  return {
    id: String(row.id),
    agencyId: String(row.agency_id ?? ""),
    siteId: row.site_id ? String(row.site_id) : null,
    siteName: String(row.site_name ?? ""),
    fields,
    startedBy: row.started_by ? String(row.started_by) : null,
    startedByName: String(row.started_by_name ?? ""),
    startedAt: String(row.started_at ?? ""),
    updatedBy: row.updated_by ? String(row.updated_by) : null,
    updatedByName: String(row.updated_by_name ?? ""),
    updatedAt: String(row.updated_at ?? ""),
    duplicateConfirmation: mapDuplicateConfirmation(row.duplicate_confirmation),
    possibleDuplicates: Array.isArray(row.possible_duplicates)
      ? (row.possible_duplicates as Record<string, unknown>[]).map(mapDuplicateMatch)
      : [],
  };
}

/**
 * T565: what the Intake drafts list says about a draft's possible
 * duplicates. "on_roster" = the person may already be admitted (a leftover
 * draft); "other_draft" = another open draft names the same person;
 * "confirmed" = someone already recorded that this is a different person
 * (the confirmation is kept only while the identity is unchanged).
 */
export type IntakeDraftDuplicateState =
  | { state: "none" }
  | { state: "confirmed"; confirmation: IntakeDraftDuplicateConfirmation }
  | { state: "on_roster"; matches: DuplicateMatch[] }
  | { state: "other_draft"; matches: DuplicateMatch[] };

export function intakeDraftDuplicateState(
  draft: Pick<IntakeDraft, "possibleDuplicates" | "duplicateConfirmation">,
): IntakeDraftDuplicateState {
  const matches = draft.possibleDuplicates ?? [];
  if (matches.length === 0) return { state: "none" };
  if (draft.duplicateConfirmation) return { state: "confirmed", confirmation: draft.duplicateConfirmation };
  const live = matches.filter((match) => match.kind === "individual");
  if (live.length > 0) return { state: "on_roster", matches: live };
  return { state: "other_draft", matches };
}

function mapDuplicateConfirmation(value: unknown): IntakeDraftDuplicateConfirmation | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const reason = String(row.reason ?? "").trim();
  if (!reason) return null;
  return {
    reason,
    confirmedByName: String(row.confirmed_by_name ?? ""),
    confirmedAt: String(row.confirmed_at ?? ""),
  };
}
