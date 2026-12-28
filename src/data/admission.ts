/**
 * admission.ts — the admission (new-Individual) rules both API halves and
 * the Intake form share.
 *
 * Admission upgrade (2026-12-19, add-a-new-client journey vs Therap, D66):
 *
 *  1. Duplicate check. Before a live Individual is created, anyone already
 *     in the agency with the same legal name AND date of birth — or the
 *     same DMH ID when one is entered — is shown plainly, and creating
 *     anyway needs an explicit "this is a different person" confirmation
 *     with a reason. Enforced at the data layer (hosted: the BEFORE INSERT
 *     trigger private.individuals_admission_duplicate_guard in
 *     20261219120000_admission_upgrade.sql; local: createIndividual).
 *
 *  2. Admission details captured ONCE at intake (sex, phone, address,
 *     language, Medicaid, funding source, guardian and emergency contacts,
 *     physician, pharmacy, diet, mobility, communication, risks) and written
 *     into the Individual's profile — the same record the cover page,
 *     Overview contacts, consents and the medication record already read,
 *     so nothing is typed twice. Drafts (D62) carry the same fields.
 *
 *  3. Activation needs the essentials (legal name, date of birth, program
 *     site, sex, and one guardian or emergency contact with a phone). The
 *     missing ones are listed in plain words.
 */
import type { GuardianContact, IndividualProfile, ProviderContact, SexCode, MedicaidStatus } from "./planStack";

/* ------------------------------------------------------------------ */
/* Admission details                                                   */
/* ------------------------------------------------------------------ */

/** The admission details the intake form captures (flat strings, draft-friendly). */
export interface AdmissionDetails {
  sex: string;
  phone: string;
  address: string;
  language: string;
  medicaidStatus: string;
  medicaidNumber: string;
  fundingSource: string;
  guardianName: string;
  guardianRelationship: string;
  guardianPhone: string;
  emergencyName: string;
  emergencyRelationship: string;
  emergencyPhone: string;
  physicianName: string;
  physicianPhone: string;
  pharmacyName: string;
  pharmacyPhone: string;
  diet: string;
  mobility: string;
  communication: string;
  risks: string;
}

export const ADMISSION_DETAIL_KEYS = [
  "sex",
  "phone",
  "address",
  "language",
  "medicaidStatus",
  "medicaidNumber",
  "fundingSource",
  "guardianName",
  "guardianRelationship",
  "guardianPhone",
  "emergencyName",
  "emergencyRelationship",
  "emergencyPhone",
  "physicianName",
  "physicianPhone",
  "pharmacyName",
  "pharmacyPhone",
  "diet",
  "mobility",
  "communication",
  "risks",
] as const satisfies readonly (keyof AdmissionDetails)[];

/** Free-text care fields that may run longer than a name or a number. */
export const ADMISSION_LONG_KEYS = ["address", "diet", "mobility", "communication", "risks"] as const;

/** Longest value for a long care field (mirrors private.intake_draft_fields). */
export const ADMISSION_LONG_MAX = 1000;

export const SEX_OPTIONS: ReadonlyArray<{ value: SexCode; label: string }> = [
  { value: "F", label: "Female" },
  { value: "M", label: "Male" },
  { value: "X", label: "Another sex or not listed" },
];

export const MEDICAID_OPTIONS: ReadonlyArray<{ value: MedicaidStatus; label: string }> = [
  { value: "yes", label: "Has Medicaid" },
  { value: "no", label: "No Medicaid" },
  { value: "ida", label: "Medicaid applied for" },
  { value: "cd_only", label: "County / DD funds only" },
];

export function emptyAdmissionDetails(): AdmissionDetails {
  return Object.fromEntries(ADMISSION_DETAIL_KEYS.map((key) => [key, ""])) as unknown as AdmissionDetails;
}

/**
 * Trim every known field, drop anything else, and refuse values outside a
 * fixed choice list (mirrors private.intake_draft_fields).
 */
export function normalizeAdmissionDetails(input: Partial<Record<string, unknown>> | null | undefined): AdmissionDetails {
  const out = emptyAdmissionDetails();
  for (const key of ADMISSION_DETAIL_KEYS) {
    const raw = input?.[key];
    const value = typeof raw === "string" ? raw.trim() : "";
    const max = (ADMISSION_LONG_KEYS as readonly string[]).includes(key) ? ADMISSION_LONG_MAX : 200;
    if (value.length > max) throw new Error("Intake draft details are too long.");
    out[key] = value;
  }
  if (out.sex && !SEX_OPTIONS.some((option) => option.value === out.sex)) {
    throw new Error("Choose a listed option for sex.");
  }
  if (out.medicaidStatus && !MEDICAID_OPTIONS.some((option) => option.value === out.medicaidStatus)) {
    throw new Error("Choose a listed Medicaid option.");
  }
  return out;
}

/** True when one guardian or emergency contact has both a name and a phone. */
export function hasReachableContact(details: Pick<AdmissionDetails, "guardianName" | "guardianPhone" | "emergencyName" | "emergencyPhone">): boolean {
  return Boolean(
    (details.guardianName.trim() && details.guardianPhone.trim()) ||
      (details.emergencyName.trim() && details.emergencyPhone.trim()),
  );
}

/**
 * The admission essentials still missing (plain words, form order). The
 * identity three (legal name, date of birth, program site) are named by
 * intakeDraftMissing; this adds the rest.
 */
export function admissionEssentialsMissing(details: AdmissionDetails): string[] {
  const missing: string[] = [];
  if (!details.sex) missing.push("sex");
  if (!hasReachableContact(details)) missing.push("a guardian or emergency contact with a phone number");
  return missing;
}

/**
 * Write the admission details into the Individual's profile. Blank fields
 * never overwrite what is already there; contacts are added once (a
 * contact with the same name and role is not repeated).
 */
export function profileWithAdmission(profile: IndividualProfile, raw: Partial<AdmissionDetails> | null | undefined): IndividualProfile {
  if (!raw) return profile;
  const details = normalizeAdmissionDetails(raw as Record<string, unknown>);
  const next: IndividualProfile = { ...profile };
  if (details.sex) next.sex = details.sex as SexCode;
  if (details.phone) next.phone = details.phone;
  if (details.address) next.address = details.address;
  if (details.language) next.language = details.language;
  if (details.medicaidStatus) next.medicaidStatus = details.medicaidStatus as MedicaidStatus;
  if (details.medicaidNumber) next.medicaidNumber = details.medicaidNumber;
  if (details.fundingSource) next.fundingSource = details.fundingSource;
  if (details.diet) next.specializedDiet = details.diet;
  if (details.mobility) next.mobility = details.mobility;
  if (details.communication) next.communication = details.communication;
  if (details.risks) next.risks = details.risks;

  const guardians: GuardianContact[] = [...(profile.guardians ?? [])];
  const addContact = (name: string, relationship: string, phone: string, role: string) => {
    if (!name) return;
    const relationshipText = relationship ? `${role} · ${relationship}` : role;
    if (guardians.some((row) => row.name.toLowerCase() === name.toLowerCase() && row.relationship === relationshipText)) return;
    guardians.push({ name, relationship: relationshipText, phone, email: "", preferredContact: phone ? "Phone" : "" });
  };
  addContact(details.guardianName, details.guardianRelationship, details.guardianPhone, "Guardian");
  addContact(details.emergencyName, details.emergencyRelationship, details.emergencyPhone, "Emergency contact");
  next.guardians = guardians;

  const providers: ProviderContact[] = [...(profile.providerContacts ?? [])];
  const addProvider = (name: string, phone: string, role: string, idPrefix: string) => {
    if (!name) return;
    if (providers.some((row) => row.name.toLowerCase() === name.toLowerCase() && row.role === role)) return;
    providers.push({
      id: `${idPrefix}-${providers.length + 1}`,
      name,
      role,
      phone,
      email: "",
      address: "",
      notes: "Added at admission",
      source: "manual",
    });
  };
  addProvider(details.physicianName, details.physicianPhone, PRIMARY_PHYSICIAN_ROLE, "admission-physician");
  addProvider(details.pharmacyName, details.pharmacyPhone, PHARMACY_ROLE, "admission-pharmacy");
  next.providerContacts = providers;
  return next;
}

export const PRIMARY_PHYSICIAN_ROLE = "Primary care physician";
export const PHARMACY_ROLE = "Pharmacy";

/** A provider contact that names the Individual's physician (any PCP / doctor role). */
export function isPhysicianContact(contact: Pick<ProviderContact, "role">): boolean {
  return /\b(pcp|physician|doctor|primary care|md|do|nurse practitioner|np)\b/i.test(contact.role);
}

/* ------------------------------------------------------------------ */
/* Duplicate check                                                     */
/* ------------------------------------------------------------------ */

/**
 * T523: a person's name with plain spaces. Non-breaking and other Unicode
 * spaces (everything `\s` matches) become one plain space; the ends are
 * trimmed. Mirrors private.clean_person_name() (20261219150000), which the
 * database applies to every Individual's name and to intake drafts.
 */
export function cleanPersonName(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

/** Mirrors private.normalize_person_name(): case and spacing never hide a match. */
export function normalizePersonName(name: string): string {
  return cleanPersonName(name).toLowerCase();
}

/**
 * T522: the identity a draft's "different person" confirmation belongs to
 * (mirrors private.intake_duplicate_key). Changing the name, date of birth
 * or DMH ID changes the key, and the confirmation no longer applies.
 */
export function intakeDuplicateKey(fields: { fullName?: string; dateOfBirth?: string; dmhId?: string }): string {
  return [
    normalizePersonName(fields.fullName ?? ""),
    (fields.dateOfBirth ?? "").trim(),
    (fields.dmhId ?? "").trim().toLowerCase(),
  ].join("|");
}

/**
 * T522: whether an intake has enough identity to check for a duplicate:
 * a legal name and a complete date of birth, or a DMH ID (same rule as
 * save_intake_draft).
 */
export function intakeDuplicateCheckable(fields: { fullName?: string; dateOfBirth?: string; dmhId?: string }): boolean {
  const name = cleanPersonName(fields.fullName ?? "");
  const dob = (fields.dateOfBirth ?? "").trim();
  return Boolean((name && /^\d{4}-\d{2}-\d{2}$/.test(dob)) || (fields.dmhId ?? "").trim());
}

/** T522: Activity action for a draft saved as a confirmed different person. */
export const INTAKE_DRAFT_DUPLICATE_CONFIRMED_ACTION = "intake_draft.duplicate_confirmed";

export type DuplicateMatchReason = "name_dob" | "dmh_id";

/**
 * One possible duplicate. Name and site are blank when the caller cannot see
 * that record. T565: a match is either a live Individual or another OPEN
 * intake draft for the same person (check_intake_duplicates, 20261221120000).
 */
export interface DuplicateMatch {
  kind: "individual" | "draft";
  individualId: string | null;
  /** T565: the matching open draft (kind "draft", visible only). */
  draftId?: string | null;
  name: string;
  siteName: string;
  dateOfBirth: string;
  reason: DuplicateMatchReason;
  visible: boolean;
  /** T565: who started the matching draft, and when (kind "draft"). */
  startedByName?: string;
  startedAt?: string;
}

/** Shortest "different person" reason accepted (mirrors the trigger). */
export const DUPLICATE_REASON_MIN = 5;

/** The refusal the data layer gives for an unconfirmed possible duplicate. */
export const POSSIBLE_DUPLICATE_MESSAGE =
  "Someone with this name and date of birth, or this DMH ID, is already in your agency. Check them first. If this is a different person, confirm it and say how you know.";

export class PossibleDuplicateError extends Error {
  readonly matches: DuplicateMatch[];
  constructor(matches: DuplicateMatch[] = []) {
    super(POSSIBLE_DUPLICATE_MESSAGE);
    this.name = "PossibleDuplicateError";
    this.matches = matches;
  }
}

export function isPossibleDuplicateMessage(message: string): boolean {
  return message.includes("is already in your agency. Check them first.");
}

/**
 * Pure matcher over a roster (the local API; the hosted path is the
 * check_individual_duplicates RPC + the insert trigger, same rule).
 */
export function findDuplicateMatches(
  people: ReadonlyArray<{ id: string; fullName: string; dateOfBirth: string; dmhId?: string | null }>,
  candidate: { fullName: string; dateOfBirth: string; dmhId?: string | null },
): Array<{ id: string; reason: DuplicateMatchReason }> {
  const name = normalizePersonName(candidate.fullName);
  const dmh = (candidate.dmhId ?? "").trim().toLowerCase();
  const out: Array<{ id: string; reason: DuplicateMatchReason }> = [];
  for (const person of people) {
    if (dmh && (person.dmhId ?? "").trim().toLowerCase() === dmh) {
      out.push({ id: person.id, reason: "dmh_id" });
    } else if (name && candidate.dateOfBirth && normalizePersonName(person.fullName) === name && person.dateOfBirth === candidate.dateOfBirth) {
      out.push({ id: person.id, reason: "name_dob" });
    }
  }
  return out;
}

/**
 * T565: open intake drafts naming the same person (mirrors
 * private.intake_open_draft_matches). The draft being edited is excluded.
 */
export function findDraftDuplicateMatches(
  drafts: ReadonlyArray<{ id: string; fullName: string; dateOfBirth: string; dmhId?: string | null }>,
  candidate: { fullName: string; dateOfBirth: string; dmhId?: string | null },
  excludeDraftId?: string | null,
): Array<{ id: string; reason: DuplicateMatchReason }> {
  return findDuplicateMatches(
    drafts.filter((draft) => draft.id !== excludeDraftId),
    candidate,
  );
}

export function duplicateReasonText(reason: DuplicateMatchReason): string {
  return reason === "dmh_id" ? "Same DMH ID" : "Same name and date of birth";
}

/** Map one row of check_intake_duplicates() / check_individual_duplicates() (hosted JSON). */
export function mapDuplicateMatch(row: Record<string, unknown>): DuplicateMatch {
  const visible = row.visible === true;
  const kind = row.kind === "draft" ? "draft" : "individual";
  return {
    kind,
    individualId: kind === "individual" && visible && row.individual_id ? String(row.individual_id) : null,
    draftId: kind === "draft" && visible && row.intake_draft_id ? String(row.intake_draft_id) : null,
    name: visible ? String(row.full_name ?? "") : "",
    siteName: visible ? String(row.site_name ?? "") : "",
    dateOfBirth: visible ? String(row.date_of_birth ?? "") : "",
    reason: row.match === "dmh_id" ? "dmh_id" : "name_dob",
    visible,
    ...(kind === "draft"
      ? {
          startedByName: visible ? String(row.started_by_name ?? "") : "",
          startedAt: visible ? String(row.started_at ?? "") : "",
        }
      : {}),
  };
}

/* ------------------------------------------------------------------ */
/* Likely matches (T610): shown, never blocking                        */
/* ------------------------------------------------------------------ */

export type LikelyMatchReason = "similar_name_same_dob" | "same_name_other_dob";

export interface LikelyMatch {
  individualId: string;
  name: string;
  siteName: string;
  dateOfBirth: string;
  reason: LikelyMatchReason;
}

function nameTokens(name: string): string[] {
  return normalizePersonName(name)
    .replace(/[^\p{L}\p{N} ]/gu, " ")
    .split(" ")
    .filter(Boolean);
}

/**
 * T610: people on the caller's own roster who are probably, but not
 * certainly, the same person: the same date of birth with the same first
 * and last name (middle names, initials, hyphens and punctuation ignored),
 * or the exact same name with a different date of birth (a typo in either
 * record). Exact matches are left to the duplicate gate, which blocks.
 * Only the roster the caller already reads is searched, so nothing new is
 * disclosed; the result is advice, never a refusal.
 */
export function findLikelyMatches(
  roster: ReadonlyArray<{ id: string; name: string; site?: string; dateOfBirth: string }>,
  candidate: { fullName: string; dateOfBirth: string },
): LikelyMatch[] {
  const name = normalizePersonName(candidate.fullName);
  const tokens = nameTokens(candidate.fullName);
  const dob = candidate.dateOfBirth.trim();
  if (!name || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return [];
  const first = tokens[0] ?? "";
  const last = tokens[tokens.length - 1] ?? "";
  const out: LikelyMatch[] = [];
  for (const person of roster) {
    const theirs = normalizePersonName(person.name);
    if (!theirs) continue;
    const exactName = theirs === name;
    if (exactName && person.dateOfBirth === dob) continue; // the gate's job
    const t = nameTokens(person.name);
    let reason: LikelyMatchReason | null = null;
    if (person.dateOfBirth === dob && tokens.length > 1 && t.length > 1 && t[0] === first && t[t.length - 1] === last) {
      reason = "similar_name_same_dob";
    } else if (exactName) {
      reason = "same_name_other_dob";
    }
    if (reason) {
      out.push({ individualId: person.id, name: person.name, siteName: person.site ?? "", dateOfBirth: person.dateOfBirth, reason });
    }
  }
  return out;
}

export function likelyReasonText(reason: LikelyMatchReason): string {
  return reason === "similar_name_same_dob"
    ? "Similar name, same date of birth"
    : "Same name, different date of birth";
}
