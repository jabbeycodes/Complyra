import type { Appointment } from "./appointments";
import type { DelegationForm, IndividualRecord, SessionUser } from "./types";
import { centralTodayIso } from "./menuRecords";
import { normalizeReadinessExclusions, type ReadinessExclusion } from "./readinessExclusions";

export type ObligationKind =
  | "pcsp"
  | "protocol"
  | "delegation"
  | "shift_task"
  | "inventory";

export type ObligationMode = "required" | "checked";
export type InventoryState = "unchecked" | "present" | "missing" | "na";
export type ObligationOrigin = "extraction" | "manual";

export interface GuardianContact {
  name: string;
  relationship: string;
  phone: string;
  email: string;
  preferredContact: string;
  /** Issue #81: Overview contact form fields (Name → Role → Phone → Email → Address → Notes). */
  address?: string;
  notes?: string;
}

/**
 * Issue #81: provider contacts listed on the Individual chart Overview.
 * Manager-added/editable; never invented — an empty list renders
 * "No providers yet". `role` carries the provider kind
 * (PCP, neurologist, psychiatrist, dentist, pharmacy, hospital, specialist).
 */
export interface ProviderContact {
  id: string;
  name: string;
  role: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  /** ISP workflow P1: the provider's practice / organization, when the plan gives one. */
  organization?: string;
  /** ISP workflow P1: "pcsp" when placed from an accepted PCSP proposal. */
  source?: "pcsp" | "manual";
  /** ISP workflow P1: the accepted proposal that placed this contact. */
  sourceItemId?: string;
}

export type SexCode = "" | "M" | "F" | "X";
export type MedicaidStatus = "" | "yes" | "no" | "ida" | "cd_only";
export type AllergyStatus = "active" | "resolved";

export type AllergySeverity = "mild" | "moderate" | "severe";

export interface Allergy {
  allergen: string;
  reaction: string;
  status: AllergyStatus;
  /** T689: how bad the reaction gets. Absent = nobody has recorded it. */
  severity?: AllergySeverity;
}

/** T689: worst first, the order the emergency sheet lists allergies in. */
export const ALLERGY_SEVERITIES: ReadonlyArray<{ value: AllergySeverity; label: string }> = [
  { value: "severe", label: "Severe" },
  { value: "moderate", label: "Moderate" },
  { value: "mild", label: "Mild" },
];

/** T689: what the team does if the heart or breathing stops. "" = not recorded, never assumed. */
export type CodeStatus = "" | "full_code" | "dnr" | "limited";

export const CODE_STATUSES: ReadonlyArray<{ value: Exclude<CodeStatus, "">; label: string }> = [
  { value: "full_code", label: "Full code: attempt resuscitation" },
  { value: "dnr", label: "DNR: Do not resuscitate" },
  { value: "limited", label: "Limited treatment: follow the signed order" },
];

export function normalizeCodeStatus(value: unknown): CodeStatus {
  return CODE_STATUSES.find((option) => option.value === value)?.value ?? "";
}

/** Who/when for the allergies list as a whole (one Health write). */
export interface AllergiesStamp {
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
}

/** The allergy list on file for one Individual, and who last changed it. */
export type AllergiesOnFile = Pick<IndividualProfile, "allergies" | "allergiesStamp">;

export interface IndividualProfile {
  legalName: string;
  goesBy: string;
  dmhId: string;
  diagnosis: string;
  waiver: string;
  address: string;
  phone: string;
  language: string;
  implementationStart: string;
  implementationEnd: string;
  serviceCoordinator: string;
  guardians: GuardianContact[];
  /** Issue #81: manager-maintained provider contacts on the Overview. */
  providerContacts: ProviderContact[];
  sex: SexCode;
  medicaidStatus: MedicaidStatus;
  specializedDiet: string;
  specializedMedical: string;
  behaviorSupports: string;
  dailyActivities: string;
  visitHours: string;
  /** Optional program enrollment / admit date. Intake defaults this to today. */
  enrolledOn: string;
  /** Structured allergy list for the consultation packet (Health H1). */
  allergies: Allergy[];
  allergiesStamp: AllergiesStamp | null;
  /**
   * D63: required readiness items marked Not applicable for this
   * Individual, each with its recorded reason. Reasonless rows are
   * dropped on read (normalizeReadinessExclusions).
   */
  readinessExclusions?: ReadinessExclusion[];
  /** Admission upgrade: captured once at intake (data/admission.ts). */
  medicaidNumber?: string;
  /** Who pays for services (waiver, county, private pay…), as entered at intake. */
  fundingSource?: string;
  mobility?: string;
  communication?: string;
  /** Known risks staff must know on day one (falls, choking, elopement…). */
  risks?: string;
  /** T689: printed on the emergency sheet. */
  codeStatus?: CodeStatus;
  /** T689: where the signed order is kept. */
  codeStatusNote?: string;
}

export interface ObligationItem {
  id: string;
  agencyId: string;
  individualId: string;
  kind: ObligationKind;
  mode: ObligationMode;
  title: string;
  detail: string;
  sourcePage: number | null;
  documentVersionId: string | null;
  enabled: boolean;
  frequency: string;
  shiftPeriods: string[];
  expiresOn: string | null;
  createdFrom: ObligationOrigin;
  inventoryState: InventoryState;
  proposed: boolean;
  delegatingRnUserId: string | null;
  rnSignedAt: string | null;
  rnSignatureName: string | null;
  rnSignatureMark: string | null;
  discontinuedAt: string | null;
  discontinueFileId: string | null;
  discontinueTitle: string | null;
  /** LIFEPATH-P3 (delegation forms): full RN delegation form, stored as jsonb. */
  delegationForm?: DelegationForm | null;
}

export interface ObligationSignature {
  id: string;
  agencyId: string;
  obligationId: string;
  userId: string;
  staffName: string;
  openedAt: string | null;
  signedAt: string | null;
  signatureName: string | null;
  signatureMark: string | null;
}

export interface PacketSubmission {
  id: string;
  agencyId: string;
  individualId: string;
  userId: string;
  submittedAt: string;
}

export interface ObligationView {
  item: ObligationItem;
  mySignature: ObligationSignature | null;
  signedCount: number;
  assignedCount: number;
}

export type ClinicalRenewalKind =
  | "annual_physical"
  | "vision"
  | "dental"
  | "flu_shot"
  | "physician_orders";

export type ClinicalEvidenceKind =
  | "consultation"
  | "doctor_notes"
  | "physician_orders"
  | "pdf";

export interface ClinicalRenewal {
  id: string;
  agencyId: string;
  individualId: string;
  kind: ClinicalRenewalKind;
  title: string;
  intervalMonths: number;
  lastUploadedOn: string | null;
  nextDueOn: string;
  lastDocumentTitle: string | null;
  lastEvidenceKind: ClinicalEvidenceKind | null;
  fileId: string | null;
}

export type RenewalStatus = "current" | "due_soon" | "overdue";

export interface PlanStackView {
  individualId: string;
  individualName: string;
  profile: IndividualProfile;
  required: ObligationView[];
  checked: ObligationView[];
  renewals: ClinicalRenewalView[];
  /** The current PCSP, answered by the document record (chartCarePlan, T665). */
  carePlan: import("./chart").CarePlanView | null;
  /** T665: no current plan, but a filed PCSP is waiting for approval. */
  carePlanWaiting?: boolean;
  medications: import("./chart").MedicationView[];
  staffTraining: import("./chart").TrainingRowView[];
  /**
   * T455: staff who work with this person at the house they live in NOW
   * (home house, house-level or person-level assignment). Readiness counts
   * only their training sheets, so it recomputes for a new house after a
   * move. Absent on legacy builders (then every row counts).
   */
  currentHouseStaffIds?: string[];
  myTraining: import("./chart").TrainingRowView | null;
  mySubmissionAt: string | null;
  canSubmit: boolean;
  appointments: Appointment[];
}

export interface ClinicalRenewalView extends ClinicalRenewal {
  status: RenewalStatus;
  /**
   * Who uploaded the current file, when the backend records it (the
   * local backend does; hosted chart_files carries no uploader column
   * yet, so this is null there and removal is gated by role alone).
   */
  fileUploadedBy?: string | null;
  /**
   * EVERY file attached to this renewal, oldest first — not just the
   * latest. Wave 4E (retest batch 312): an evidence upload used to hide
   * the file it replaced, leaving it on the chart with no surface able
   * to reach or remove it. `isCurrent` marks the file the renewal
   * points at (fileId); removing it re-points to the newest remaining.
   */
  files: RenewalFileView[];
}

export interface RenewalFileView {
  id: string;
  title: string;
  uploadedOn: string | null;
  uploadedBy: string | null;
  isCurrent: boolean;
}

/** One attached file as the backends store it, before view assembly. */
export interface RenewalFileRecord {
  id: string;
  title: string;
  uploadedOn?: string | null;
  uploadedBy?: string | null;
  evidenceKind?: ClinicalEvidenceKind | null;
}

/**
 * Assemble a renewal's file list for the view: the files linked to the
 * renewal, oldest first, with the pointed-at file flagged current. A
 * legacy pointed file with no link row yet is appended so it stays
 * reachable (it is by definition the newest — it was current when the
 * link column arrived).
 */
export function renewalFileViews(
  row: ClinicalRenewal,
  linked: RenewalFileRecord[],
): RenewalFileView[] {
  const files = [...linked];
  if (row.fileId && !files.some((file) => file.id === row.fileId)) {
    files.push({
      id: row.fileId,
      title: row.lastDocumentTitle ?? "Uploaded file",
      uploadedOn: row.lastUploadedOn,
      uploadedBy: null,
      evidenceKind: row.lastEvidenceKind,
    });
  }
  return files.map((file) => ({
    id: file.id,
    title: file.title,
    uploadedOn: file.uploadedOn ?? null,
    uploadedBy: file.uploadedBy ?? null,
    isCurrent: file.id === row.fileId,
  }));
}

/**
 * What a chart file is called on screen: the title typed at upload when
 * one was saved, else the stored filename. Retest batch 323: the upload
 * form's per-file titles were kept only as the renewal's "latest" title,
 * so the per-file list could show nothing but filenames. Both backends
 * resolve row titles through here so the two can never drift apart.
 */
export function chartFileDisplayTitle(file: {
  title?: string | null;
  name: string;
}): string {
  const title = file.title?.trim();
  return title ? title : file.name;
}

const KIND_ORDER: Record<ObligationKind, number> = {
  pcsp: 0,
  protocol: 1,
  delegation: 2,
  shift_task: 3,
  inventory: 4,
};

export const blankRnFields = {
  delegatingRnUserId: null as string | null,
  rnSignedAt: null as string | null,
  rnSignatureName: null as string | null,
  rnSignatureMark: null as string | null,
  discontinuedAt: null as string | null,
  discontinueFileId: null as string | null,
  discontinueTitle: null as string | null,
};

const SURVEY_PROFILE_DEFAULTS = {
  sex: "" as SexCode,
  medicaidStatus: "" as MedicaidStatus,
  specializedDiet: "",
  specializedMedical: "",
  behaviorSupports: "",
  dailyActivities: "",
  visitHours: "",
  enrolledOn: "",
  allergies: [] as Allergy[],
  allergiesStamp: null as AllergiesStamp | null,
  readinessExclusions: [] as ReadinessExclusion[],
};

export function emptyProfile(person: IndividualRecord): IndividualProfile {
  return {
    legalName: person.fullName,
    goesBy: person.fullName.split(" ")[0] ?? person.fullName,
    dmhId: "",
    diagnosis: "",
    waiver: "",
    address: "",
    phone: "",
    language: "English",
    implementationStart: "",
    implementationEnd: "",
    serviceCoordinator: "",
    guardians: [],
    providerContacts: [],
    ...SURVEY_PROFILE_DEFAULTS,
  };
}

export function normalizeProfile(
  person: IndividualRecord,
  profile?: Partial<IndividualProfile> | null,
): IndividualProfile {
  const base = emptyProfile(person);
  return {
    ...base,
    ...profile,
    guardians: normalizeGuardianContacts(profile?.guardians),
    providerContacts: normalizeProviderContacts(profile?.providerContacts),
    sex: profile?.sex ?? base.sex,
    medicaidStatus: profile?.medicaidStatus ?? base.medicaidStatus,
    specializedDiet: profile?.specializedDiet ?? "",
    specializedMedical: profile?.specializedMedical ?? "",
    behaviorSupports: profile?.behaviorSupports ?? "",
    dailyActivities: profile?.dailyActivities ?? "",
    visitHours: profile?.visitHours ?? "",
    enrolledOn: profile?.enrolledOn ?? "",
    allergies: normalizeAllergies(profile?.allergies),
    allergiesStamp: normalizeAllergiesStamp(profile?.allergiesStamp),
    readinessExclusions: normalizeReadinessExclusions(profile?.readinessExclusions),
  };
}

/**
 * The profile a cover-page save writes (T520/T521). The edited cover is laid
 * over the STORED profile, so a field the editor never loaded (or a newer
 * key) is kept rather than wiped, and the Not-applicable records always
 * come from what is stored: they change only through setReadinessExclusion,
 * never as a side effect of saving the cover page from a stale screen.
 */
export function coverProfileForSave(
  person: IndividualRecord,
  stored: Partial<IndividualProfile> | Record<string, unknown> | null | undefined,
  edited: IndividualProfile,
): IndividualProfile {
  const base = (stored && typeof stored === "object" ? stored : {}) as Partial<IndividualProfile>;
  const merged = normalizeProfile(person, { ...base, ...edited });
  merged.readinessExclusions = normalizeReadinessExclusions(base.readinessExclusions);
  return merged;
}

/** Plain-language names for the cover-page fields, for save messages. */
export const COVER_FIELD_LABELS: Partial<Record<keyof IndividualProfile, string>> = {
  legalName: "Legal name",
  goesBy: "Goes by",
  dmhId: "DMH ID",
  diagnosis: "Primary diagnosis",
  waiver: "Waiver",
  address: "Address",
  phone: "Phone",
  language: "Language",
  implementationStart: "Implementation start",
  implementationEnd: "Implementation end",
  serviceCoordinator: "Service coordinator",
  sex: "Sex",
  medicaidStatus: "DMH / Medicaid / waiver",
  specializedDiet: "Physician-ordered / specialized diet",
  specializedMedical: "Specialized medical needs",
  behaviorSupports: "Restrictions / BSP",
  dailyActivities: "Scheduled daily activities",
  visitHours: "Hours available for visits",
  fundingSource: "Funding source",
  medicaidNumber: "Medicaid number",
  mobility: "Mobility",
  communication: "Communication",
  risks: "Known risks",
  codeStatus: "Code status",
  codeStatusNote: "Where the signed order is kept",
  guardians: "Guardians and contacts",
  providerContacts: "Provider contacts",
  allergies: "Allergies",
  enrolledOn: "Enrolled on",
};

function sameValue(a: unknown, b: unknown) {
  return JSON.stringify(a ?? "") === JSON.stringify(b ?? "");
}

/**
 * T524: the fields this cover-page save actually changes — the edited form
 * compared with the copy it was opened from. Only these are written, so a
 * field someone else saved meanwhile is never put back to the old value
 * just because this screen still showed it. N/A records are never part of
 * a cover save (setReadinessExclusion owns them).
 */
export function coverPatch(
  edited: IndividualProfile,
  baseline: IndividualProfile,
): Partial<IndividualProfile> {
  const patch: Record<string, unknown> = {};
  const keys = new Set([...Object.keys(edited), ...Object.keys(baseline)]);
  for (const key of keys) {
    if (key === "readinessExclusions") continue;
    const next = (edited as unknown as Record<string, unknown>)[key];
    const before = (baseline as unknown as Record<string, unknown>)[key];
    if (!sameValue(next, before)) patch[key] = next;
  }
  return patch as Partial<IndividualProfile>;
}

/**
 * T524: fields this save changes that someone else also changed (to a
 * different value) since the editor was opened. Saving over them would
 * silently undo the other person's work, so the save is refused instead.
 */
export function coverConflicts(
  stored: IndividualProfile,
  baseline: IndividualProfile,
  patch: Partial<IndividualProfile>,
): (keyof IndividualProfile)[] {
  return (Object.keys(patch) as (keyof IndividualProfile)[]).filter(
    (key) => !sameValue(stored[key], baseline[key]) && !sameValue(stored[key], patch[key]),
  );
}

/** T524: patch keys whose stored value does not match what was saved (read-back check). */
export function coverMismatches(
  readBack: IndividualProfile,
  intended: IndividualProfile,
  patch: Partial<IndividualProfile>,
): (keyof IndividualProfile)[] {
  return (Object.keys(patch) as (keyof IndividualProfile)[]).filter(
    (key) => !sameValue(readBack[key], intended[key]),
  );
}

export function coverFieldList(keys: (keyof IndividualProfile)[]) {
  return keys.map((key) => COVER_FIELD_LABELS[key] ?? String(key)).join(", ");
}

/**
 * T524: someone else saved the same cover-page field after this screen was
 * opened. Nothing was written; the message names the fields.
 */
export class CoverSaveConflictError extends Error {
  readonly fields: (keyof IndividualProfile)[];
  /**
   * T527: the cover page on file, as read for this refused save. "Show the
   * latest" paints it straight away (never the stale copy the editor was
   * opened from) while the rest of the chart reloads.
   */
  readonly latest?: IndividualProfile;
  constructor(fields: (keyof IndividualProfile)[], latest?: IndividualProfile) {
    super(
      `Not saved: someone else changed ${coverFieldList(fields)} after you opened this cover page. ` +
        "Their change is kept. Show the latest, then make your change again.",
    );
    this.name = "CoverSaveConflictError";
    this.fields = fields;
    this.latest = latest;
  }
}

/** Options for a cover-page save (T524). */
export interface CoverSaveOptions {
  /**
   * The profile the editor was opened from. When given, only the fields
   * that differ from it are written, and the save is refused if someone
   * else changed one of those fields in the meantime.
   */
  baseline?: IndividualProfile;
}

export function normalizeAllergies(value: unknown): Allergy[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Partial<Allergy>;
    const allergen = typeof row.allergen === "string" ? row.allergen.trim() : "";
    if (!allergen) return [];
    return [
      {
        allergen,
        reaction: typeof row.reaction === "string" ? row.reaction.trim() : "",
        status: row.status === "resolved" ? "resolved" : "active",
        ...(ALLERGY_SEVERITIES.some((option) => option.value === row.severity) ? { severity: row.severity } : {}),
      },
    ];
  });
}

export function normalizeGuardianContacts(value: unknown): GuardianContact[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Partial<GuardianContact>;
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!name) return [];
    return [
      {
        name,
        relationship: typeof row.relationship === "string" ? row.relationship.trim() : "",
        phone: typeof row.phone === "string" ? row.phone.trim() : "",
        email: typeof row.email === "string" ? row.email.trim() : "",
        preferredContact: typeof row.preferredContact === "string" ? row.preferredContact.trim() : "",
        address: typeof row.address === "string" ? row.address.trim() : "",
        notes: typeof row.notes === "string" ? row.notes.trim() : "",
      },
    ];
  });
}

export function normalizeProviderContacts(value: unknown): ProviderContact[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Partial<ProviderContact>;
    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!name) return [];
    return [
      {
        id: typeof row.id === "string" && row.id.trim() ? row.id : `provider-${index}`,
        name,
        role: typeof row.role === "string" ? row.role.trim() : "",
        phone: typeof row.phone === "string" ? row.phone.trim() : "",
        email: typeof row.email === "string" ? row.email.trim() : "",
        address: typeof row.address === "string" ? row.address.trim() : "",
        notes: typeof row.notes === "string" ? row.notes.trim() : "",
        // Provenance survives a later contact edit (ISP workflow P1).
        ...(typeof row.organization === "string" && row.organization.trim()
          ? { organization: row.organization.trim() }
          : {}),
        ...(row.source === "pcsp" ? { source: "pcsp" as const } : {}),
        ...(typeof row.sourceItemId === "string" && row.sourceItemId
          ? { sourceItemId: row.sourceItemId }
          : {}),
      },
    ];
  });
}

export function normalizeAllergiesStamp(value: unknown): AllergiesStamp | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Partial<AllergiesStamp>;
  const createdByName = typeof row.createdByName === "string" ? row.createdByName.trim() : "";
  const createdAt = typeof row.createdAt === "string" ? row.createdAt : "";
  if (!createdByName || !createdAt) return null;
  return {
    createdBy: typeof row.createdBy === "string" ? row.createdBy : "",
    createdByName,
    createdAt,
    updatedBy: typeof row.updatedBy === "string" ? row.updatedBy : "",
    updatedByName: typeof row.updatedByName === "string" ? row.updatedByName : "",
    updatedAt: typeof row.updatedAt === "string" ? row.updatedAt : "",
  };
}

export function formatAllergiesLabel(allergies: Allergy[]) {
  const rows = normalizeAllergies(allergies);
  if (rows.length === 0) return "";
  return rows
    .map((row) => {
      const reaction = row.reaction ? ` — ${row.reaction}` : "";
      return `${row.allergen} (${[row.status, row.severity].filter(Boolean).join(", ")})${reaction}`;
    })
    .join("; ");
}

export function allergiesChangeDetail(before: Allergy[], after: Allergy[]) {
  const from = formatAllergiesLabel(before) || "(none)";
  const to = formatAllergiesLabel(after) || "(none)";
  if (from === to) return "Allergies unchanged";
  return `Allergies: ${from} → ${to}`;
}

/**
 * T167: the rows the allergy editor opens with — exactly the recorded
 * allergies (normalized copies), and NOTHING when none are recorded. The
 * editor must never hold a row the chart does not show; a pre-seeded row
 * read as an Active allergy and could be saved as one.
 */
export function allergyEditorRows(recorded: Allergy[] | null | undefined): Allergy[] {
  return normalizeAllergies(recorded).map((row) => ({ ...row }));
}

/** T167: true when saving `after` would record nothing new over `before`. */
export function allergiesUnchanged(before: Allergy[], after: Allergy[]) {
  return formatAllergiesLabel(before) === formatAllergiesLabel(after);
}

export function nextAllergiesStamp(
  existing: AllergiesStamp | null,
  actor: { userId: string; fullName: string },
  at: string,
): AllergiesStamp {
  const name = actor.fullName.trim() || "Unknown";
  if (!existing) {
    return {
      createdBy: actor.userId,
      createdByName: name,
      createdAt: at,
      updatedBy: "",
      updatedByName: "",
      updatedAt: "",
    };
  }
  return {
    ...existing,
    updatedBy: actor.userId,
    updatedByName: name,
    updatedAt: at,
  };
}

export function isObligationActive(
  item: ObligationItem,
  today = centralTodayIso(),
  options?: { delegationsExpire?: boolean },
) {
  if (!item.enabled) return false;
  // A delegation stays in effect until the nurse turns it off or rescinds it,
  // unless the agency turned on delegations.expire. reviewDate is a reminder.
  if (item.kind === "delegation") {
    if (item.delegationForm?.rescindReason != null) return false;
    if (options?.delegationsExpire && item.expiresOn && item.expiresOn < today) return false;
    return true;
  }
  if (item.expiresOn && item.expiresOn < today) return false;
  return true;
}

export function sortObligations<T extends { kind: ObligationKind; title: string }>(items: T[]) {
  return [...items].sort((a, b) => {
    const kind = KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
    if (kind !== 0) return kind;
    return a.title.localeCompare(b.title);
  });
}

export function requiredForSigning(items: ObligationItem[], today?: string) {
  return sortObligations(
    items.filter(
      (item) =>
        item.mode === "required" &&
        !item.proposed &&
        isObligationActive(item, today),
    ),
  );
}

/** Typical residential PCSP sections. PM edits these after extraction. */
export function proposeFromPcsp(input: {
  agencyId: string;
  individualId: string;
  documentVersionId: string;
  expiresOn: string | null;
  personName: string;
  effectiveOn: string;
}): ObligationItem[] {
  const base = {
    agencyId: input.agencyId,
    individualId: input.individualId,
    documentVersionId: input.documentVersionId,
    enabled: true,
    createdFrom: "extraction" as const,
    inventoryState: "unchecked" as const,
    proposed: true,
    shiftPeriods: [] as string[],
    expiresOn: input.expiresOn,
    delegatingRnUserId: null as string | null,
    rnSignedAt: null as string | null,
    rnSignatureName: null as string | null,
    rnSignatureMark: null as string | null,
    discontinuedAt: null as string | null,
    discontinueFileId: null as string | null,
    discontinueTitle: null as string | null,
  };

  const pcsp: ObligationItem = {
    ...base,
    id: crypto.randomUUID(),
    kind: "pcsp",
    mode: "required",
    title: `PCSP for ${input.personName}`,
    detail: `I have read and understood the PCSP that started on ${input.effectiveOn}. I had the opportunity to ask questions.`,
    sourcePage: 1,
    frequency: "On plan update",
    proposed: false,
  };

  const protocols: ObligationItem[] = (
    [
      ["Seizure protocol", "Staff follow the individual's seizure protocol and give PRN medication when needed.", 5],
      ["Bowel movement protocol", "Staff follow the bowel protocol on file in the home.", 6],
      ["Behavioral support strategies", "Staff use the positive support strategy plan when the individual is upset.", 7],
      ["PRN medication protocol", "House manager contacts RN/PM before a mood PRN is given.", 7],
      ["Eating / food size", "Food is cut to the planned size. Staff feed or hand utensils as written.", 8],
    ] as [string, string, number][]
  ).map(([title, detail, page]) => ({
    ...base,
    id: crypto.randomUUID(),
    kind: "protocol" as const,
    mode: "required" as const,
    title,
    detail,
    sourcePage: page,
    frequency: "On protocol update",
    expiresOn: null,
    proposed: false,
  }));

  const delegation: ObligationItem = {
    ...base,
    id: crypto.randomUUID(),
    kind: "delegation",
    mode: "required",
    title: "RN delegation of specified nursing task",
    detail:
      "Detected from the plan. PM or RN can turn this on for assigned staff to sign. Off until they do.",
    sourcePage: null,
    frequency: "As delegated",
    enabled: false,
    expiresOn: null,
    proposed: true,
  };

  const outcomes: ObligationItem[] = (
    [
      ["Daily body / skin checks", "Complete head-to-toe skin checks and report breakdown early.", "Daily", 12],
      ["Support while eating", "Stay present at meals, assist as needed, watch for choking.", "Daily", 12],
      ["Monitor self-injurious behavior", "Document SIB and use the support plan.", "Daily", 12],
      ["Tooth brushing support", "Support the individual to brush teeth.", "Daily", 12],
      ["Visit family / community outing", "Support planned family visits and community activities.", "Weekly", 11],
    ] as [string, string, string, number][]
  ).map(([title, detail, frequency, page]) => ({
    ...base,
    id: crypto.randomUUID(),
    kind: "inventory" as const,
    mode: "checked" as const,
    title,
    detail,
    sourcePage: page,
    frequency,
    expiresOn: null,
    proposed: false,
  }));

  const inventory: ObligationItem[] = (
    [
      ["HRST support needs", "Eating, ambulation, transfer, toileting, seizures, skin, bowel, nutrition.", 5],
      ["Adaptive equipment", "Wheelchair, shower chair, lift, and other listed equipment.", 6],
      ["Safety: 24-hour awake staffing", "No home-alone or community-alone time.", 7],
      ["Physician orders / equipment renewals", "Track expired equipment orders. Staff do not sign this.", 6],
      ["Allergies and diet", "Recorded allergies and specialized diet from the cover pages.", 6],
    ] as [string, string, number][]
  ).map(([title, detail, page]) => ({
    ...base,
    id: crypto.randomUUID(),
    kind: "inventory" as const,
    mode: "checked" as const,
    title,
    detail,
    sourcePage: page,
    frequency: "On plan update",
    expiresOn: null,
    proposed: false,
  }));

  return [pcsp, ...protocols, delegation, ...outcomes, ...inventory];
}

export function canEditCover(roleKey: string) {
  return [
    "administrator",
    "program_manager",
  ].includes(roleKey);
}

export function canEditExtraction(roleKey: string, canApprove: boolean) {
  return canApprove || roleKey === "program_manager";
}

export function canToggleDelegation(roleKey: string, role: string, canApprove: boolean) {
  return role === "nurse" || roleKey === "nurse" || canEditExtraction(roleKey, canApprove);
}

/** RN, PM, HM, admin, and auditor see clinical due dates on the chart. */
export function canSeeRenewals(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
    "nurse",
    "auditor",
  ].includes(roleKey);
}

/** Who may upload renewal evidence (and, only through the explicit
 * renewal flow, reset the due date). Compliance administrators keep
 * read-only chart access via canSeeRenewals but do not upload (founder
 * ruling, batch 158); auditors are read-only throughout. */
export function canUploadRenewal(roleKey: string) {
  return (
    canSeeRenewals(roleKey) &&
    roleKey !== "auditor" &&
    roleKey !== "compliance_admin"
  );
}

/**
 * Who may remove an uploaded chart file from a clinical renewal: the
 * manager roles that manage renewal evidence (administrator, PM, RN,
 * HM — the same set that may upload), plus the person who uploaded that
 * file. Auditors and compliance administrators stay read-only. Retest
 * batches 286/289/291: before this, no role — not even an administrator
 * — could take a wrong or test file back off a chart.
 */
export function canRemoveRenewalFile(
  roleKey: string,
  input: { userId: string; uploadedBy: string | null | undefined },
) {
  if (canUploadRenewal(roleKey)) return true;
  if (roleKey === "auditor") return false;
  return Boolean(input.uploadedBy) && input.uploadedBy === input.userId;
}

/**
 * How a renewal upload treats the requirement's dates:
 * - "evidence" (the default): the file is filed as evidence for the
 *   EXISTING requirement — the due date, the date done, and the
 *   overdue state are untouched. Replacing a file is evidence.
 * - "renewal": an explicit renewal — the exam/visit was completed on
 *   `uploadedOn`, so the date done moves there and the next due date
 *   is recomputed from the renewal interval.
 */
export type RenewalUploadMode = "evidence" | "renewal";

export function canSignAsDelegatingRn(roleKey: string, role: string) {
  return role === "nurse" || roleKey === "nurse";
}

export function staffCanSignDelegation(item: ObligationItem) {
  if (item.kind !== "delegation") return true;
  return Boolean(item.enabled && item.rnSignedAt);
}

/**
 * DSP-ASSIGNED-SCOPE (founder ruling, 2026-10-31: "DSPs only see what
 * they are assigned"): is this delegation assigned to the viewer? A
 * delegation names its recipients on the form roster — a row seeded
 * from the recipient picker carries the staff user id; a hand-typed
 * row is keyed by the printed name (the roster signing key). A
 * signature record for the viewer on the item also counts. Used to
 * narrow the Delegations page for DSPs to their own delegations.
 */
export function delegationAssignedToUser(
  view: ObligationView,
  user: Pick<SessionUser, "userId" | "fullName">,
): boolean {
  const item = view.item;
  if (item.kind !== "delegation") return false;
  if (view.mySignature && view.mySignature.userId === user.userId) return true;
  const name = user.fullName.trim().toLowerCase();
  return (item.delegationForm?.roster ?? []).some(
    (row) =>
      row.staffUserId === user.userId ||
      (row.printName.trim().toLowerCase() !== "" &&
        row.printName.trim().toLowerCase() === name),
  );
}

export function addMonths(isoDate: string, months: number) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

export function renewalStatus(
  nextDueOn: string,
  today = centralTodayIso(),
  reminderDays?: number[],
): RenewalStatus {
  if (nextDueOn < today) return "overdue";
  const horizon = reminderDays && reminderDays.length > 0
    ? addDays(today, Math.max(...reminderDays))
    : addMonths(today, 1);
  if (nextDueOn <= horizon) return "due_soon";
  return "current";
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function defaultRenewals(
  agencyId: string,
  individualId: string,
  enrolledOn = centralTodayIso(),
): ClinicalRenewal[] {
  const specs: [ClinicalRenewalKind, string, string][] = [
    ["annual_physical", "Annual physical", addMonths(enrolledOn, 1)],
    ["vision", "Vision exam", addMonths(enrolledOn, 6)],
    ["dental", "Dental exam", addMonths(enrolledOn, 4)],
    ["flu_shot", "Flu shot", addMonths(enrolledOn, 2)],
    ["physician_orders", "Physician orders / equipment", addMonths(enrolledOn, 0)],
  ];
  return specs.map(([kind, title, nextDueOn]) => ({
    id: `${individualId}-${kind}`,
    agencyId,
    individualId,
    kind,
    title,
    intervalMonths: 12,
    lastUploadedOn: null,
    nextDueOn,
    lastDocumentTitle: null,
    lastEvidenceKind: null,
    fileId: null,
  }));
}

export function renewalBadge(status: RenewalStatus) {
  if (status === "overdue") return "Overdue";
  if (status === "due_soon") return "Due soon";
  return "Current";
}

export function applyRenewalUpload(
  row: ClinicalRenewal,
  input: {
    uploadedOn: string;
    documentTitle: string;
    evidenceKind: ClinicalEvidenceKind;
    fileId?: string | null;
  },
): ClinicalRenewal {
  return {
    ...row,
    lastUploadedOn: input.uploadedOn,
    nextDueOn: addMonths(input.uploadedOn, row.intervalMonths),
    lastDocumentTitle: input.documentTitle,
    lastEvidenceKind: input.evidenceKind,
    fileId: input.fileId ?? row.fileId,
  };
}

/**
 * File evidence against the EXISTING requirement: the document title,
 * evidence kind, and file move; lastUploadedOn (the date done) and
 * nextDueOn — and therefore the overdue state — do not. Retest batches
 * 286/289/291: replacing the Vision exam file reset an overdue exam to
 * "Current" with no exam having happened.
 */
export function applyRenewalEvidence(
  row: ClinicalRenewal,
  input: {
    documentTitle: string;
    evidenceKind: ClinicalEvidenceKind;
    fileId?: string | null;
  },
): ClinicalRenewal {
  return {
    ...row,
    lastDocumentTitle: input.documentTitle,
    lastEvidenceKind: input.evidenceKind,
    fileId: input.fileId ?? row.fileId,
  };
}

/** Take the uploaded file off a renewal. Dates and due state are untouched. */
export function applyRenewalFileRemoval(row: ClinicalRenewal): ClinicalRenewal {
  return { ...row, fileId: null, lastDocumentTitle: null, lastEvidenceKind: null };
}

/**
 * Remove ONE attached file from a renewal that may hold several
 * (Wave 4E). Removing a non-current file leaves the renewal row
 * untouched. Removing the current file re-points the renewal to the
 * newest remaining file (the last of `remaining`, oldest-first), or
 * clears the pointer when none remain. Dates and due state never move.
 */
export function applyRenewalFileRemovalFromList(
  row: ClinicalRenewal,
  removedFileId: string,
  remaining: RenewalFileRecord[],
): ClinicalRenewal {
  if (row.fileId !== removedFileId) return row;
  const next = remaining[remaining.length - 1];
  if (!next) return applyRenewalFileRemoval(row);
  return {
    ...row,
    fileId: next.id,
    lastDocumentTitle: next.title,
    lastEvidenceKind: next.evidenceKind ?? row.lastEvidenceKind,
  };
}

/**
 * Validate a renewal upload's date BEFORE any file is stored, so a rejected
 * renewal leaves nothing behind. Returns the date done (YYYY-MM-DD).
 * Evidence uploads ignore the date entirely; an explicit renewal needs a
 * real calendar date that is not in the future.
 */
export function validateRenewalUpload(
  input: { mode?: RenewalUploadMode; uploadedOn: string },
  today: string,
): string {
  const uploadedOn = input.uploadedOn.slice(0, 10);
  if (input.mode !== "renewal") return uploadedOn;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(uploadedOn)
    ? new Date(`${uploadedOn}T00:00:00Z`)
    : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== uploadedOn) {
    throw new Error("Enter the date completed as a real calendar date.");
  }
  if (uploadedOn > today) {
    throw new Error("The date completed cannot be in the future.");
  }
  return uploadedOn;
}

/**
 * A chart change that was partly saved: part of the work is committed (so
 * the screen must reload), and the message says exactly what did not
 * finish. Never used for a change that fully succeeded.
 */
export class ChartChangeIncompleteError extends Error {
  readonly committed = true;
  constructor(message: string) {
    super(message);
    this.name = "ChartChangeIncompleteError";
  }
}
