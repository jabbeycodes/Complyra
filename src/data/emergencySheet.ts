/**
 * T689 — the emergency sheet: what 911, an emergency room or a ride-along
 * needs about one Individual, on one or two pages.
 *
 * This module decides WHAT the sheet says (pdf/emergencySheetPdf.ts draws
 * it). Two rules shape it:
 *   - A blank is never printed as a blank, and never read as "none". Empty
 *     sections are left out and named once in `gaps`.
 *   - Only what a responder needs. DMH ID, Medicaid number, funding and
 *     Social Security numbers never reach the sheet.
 */
import type { BehaviorPlan } from "./behavior";
import {
  ALLERGY_SEVERITIES, CODE_STATUSES, type Allergy, type GuardianContact, type IndividualProfile, type ProviderContact,
} from "./planStack";

export const NOT_RECORDED = "Not recorded";
/** Contacts printed; the rest are counted, and stay in the chart. */
const TOP_CONTACTS = 3;

export interface EmergencyMedication {
  name: string;
  strength: string;
  kind: string;
  /** Dose, route and times from the active order, when the preparer may read orders. */
  directions: string;
}

export interface EmergencySheetInput {
  /** The roster name, used when the profile has no legal name. */
  name: string;
  dateOfBirth: string;
  siteName: string;
  siteAddress: string;
  profile: IndividualProfile;
  medications: EmergencyMedication[];
  /** Titles of the protocols on the chart. */
  protocols: string[];
  /** null = none on file; "unavailable" = it could not be read just now. */
  behaviorPlan: Pick<BehaviorPlan, "targetBehaviors" | "interventions" | "crisisSteps"> | null | "unavailable";
  houseTeam: { name: string; role: string }[];
  /** The agency's Central day, YYYY-MM-DD. */
  today: string;
}

export interface EmergencySheet {
  preferredName: string;
  legalName: string;
  dateOfBirth: string;
  age: number | null;
  sex: string;
  language: string;
  siteName: string;
  siteAddress: string;
  phone: string;
  codeStatus: { recorded: boolean; label: string; note: string };
  allergies: {
    state: "listed" | "none_known" | "not_recorded";
    rows: { allergen: string; severity: string; reaction: string }[];
    /** The chart's own words when it records no known allergies ("NKDA"). */
    statement: string;
    updated: { at: string; by: string } | null;
  };
  support: { label: string; text: string }[];
  contacts: { name: string; relationship: string; phone: string }[];
  moreContacts: number;
  houseTeam: { name: string; role: string }[];
  providers: { kind: string; name: string; phone: string; address: string }[];
  medications: EmergencyMedication[];
  diagnoses: string[];
  gaps: string[];
}

const SSN = /\b\d{3}-\d{2}-\d{4}\b/g;

/** Free text as printed: trimmed, and with any Social Security number taken out. */
export function clean(value: string | null | undefined): string {
  return (value ?? "").trim().replace(SSN, "[number removed]");
}

export function ageOn(dateOfBirth: string, today: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(dateOfBirth)) return null;
  const years = Number(today.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  const age = today.slice(5, 10) < dateOfBirth.slice(5, 10) ? years - 1 : years;
  return age >= 0 ? age : null;
}

/** An "allergen" that really records that there are none. */
export function isNoKnownAllergy(allergen: string): boolean {
  return /^(none( known)?|n\/a|nka|nkda|nkfa|no (known )?([a-z]+ )?allerg(y|ies)|denies( any)?( allergies)?)\.?$/i.test(allergen.trim());
}

function activeAllergies(profile: IndividualProfile): Allergy[] {
  return profile.allergies.filter((row) => row.status === "active" && row.allergen.trim());
}

/** Worst first; one with no severity recorded sits right after the severe ones, since it may be severe. */
function severityRank(row: Allergy): number {
  return { severe: 0, unknown: 1, moderate: 2, mild: 3 }[row.severity ?? "unknown"];
}

/**
 * Who to call first: anyone with a phone number before anyone without, then
 * the named emergency contact, the guardian, and everyone else in the order
 * the chart lists them.
 */
export function rankEmergencyContacts(contacts: readonly GuardianContact[]): GuardianContact[] {
  const rank = (row: GuardianContact) =>
    (row.phone.trim() ? 0 : 10)
    + (/emergency/i.test(row.relationship) ? 0 : /guardian|conservator|power of attorney|\bpoa\b/i.test(row.relationship) ? 1 : 2);
  return contacts.filter((row) => row.name.trim()).sort((a, b) => rank(a) - rank(b));
}

const PROVIDER_KINDS: { kind: string; gap: string; roles: RegExp[] }[] = [
  {
    kind: "Primary care",
    gap: "Primary care doctor",
    // A role that says so, else a plain "Physician". A specialist is never passed off as the primary doctor.
    roles: [/\bpcp\b|\bprimary\b|\bfamily (doctor|physician|medicine|practice)\b/i, /^(physician|doctor|md|do|np|nurse practitioner)$/i],
  },
  { kind: "Pharmacy", gap: "Pharmacy", roles: [/pharmac/i] },
  { kind: "Hospital", gap: "Hospital", roles: [/hospital/i] },
];

function providerFor(contacts: readonly ProviderContact[], roles: RegExp[]): ProviderContact | undefined {
  for (const role of roles) {
    const matches = contacts.filter((row) => row.name.trim() && role.test(row.role.trim()));
    if (matches.length) return matches.find((row) => row.phone.trim()) ?? matches[0];
  }
  return undefined;
}

/** One diagnosis per line or semicolon. A comma stays put: "Diabetes, type 2" is one diagnosis. */
export function diagnosisList(diagnosis: string): string[] {
  return diagnosis.split(/[;\n]/).map((row) => row.replace(/^\s*[-•*]\s*/, "").trim()).filter(Boolean);
}

/** What the sheet cannot say because the chart does not. Shown on screen before printing, and on the sheet. */
export function emergencySheetGaps(profile: IndividualProfile): string[] {
  const allergies = activeAllergies(profile);
  const partial = allergies.filter((row) => !isNoKnownAllergy(row.allergen) && (!row.severity || !row.reaction.trim())).length;
  const gaps: [boolean, string][] = [
    [allergies.length === 0, "Allergies"],
    [partial > 0, `Severity or reaction for ${partial} ${partial === 1 ? "allergy" : "allergies"}`],
    [!profile.codeStatus, "Code status"],
    [!profile.guardians.some((row) => row.name.trim() && row.phone.trim()), "Emergency contact with a phone number"],
    [!profile.communication?.trim(), "Communication"],
    [!profile.mobility?.trim(), "Mobility and fall risk"],
    [!profile.specializedDiet.trim(), "Diet and swallowing"],
    ...PROVIDER_KINDS.map(({ gap, roles }): [boolean, string] => [!providerFor(profile.providerContacts, roles), gap]),
    [diagnosisList(profile.diagnosis).length === 0, "Diagnoses"],
  ];
  return gaps.filter(([missing]) => missing).map(([, label]) => label);
}

export function buildEmergencySheet(input: EmergencySheetInput): EmergencySheet {
  const { profile, behaviorPlan } = input;
  const legalName = clean(profile.legalName) || clean(input.name);
  const active = activeAllergies(profile);
  const listed = active.filter((row) => !isNoKnownAllergy(row.allergen)).sort((a, b) => severityRank(a) - severityRank(b));
  const stamp = profile.allergiesStamp;
  const codeStatus = CODE_STATUSES.find((option) => option.value === profile.codeStatus);
  const contacts = rankEmergencyContacts(profile.guardians);
  const plan = behaviorPlan === "unavailable" ? null : behaviorPlan;
  const protocols = [...new Set(input.protocols.map(clean).filter(Boolean))];

  return {
    preferredName: clean(profile.goesBy) || legalName,
    legalName,
    dateOfBirth: input.dateOfBirth,
    age: ageOn(input.dateOfBirth, input.today),
    sex: { F: "Female", M: "Male", X: "X", "": "" }[profile.sex],
    language: clean(profile.language),
    siteName: input.siteName,
    siteAddress: input.siteAddress,
    phone: clean(profile.phone),
    codeStatus: { recorded: Boolean(codeStatus), label: codeStatus?.label ?? NOT_RECORDED, note: clean(profile.codeStatusNote) },
    allergies: {
      state: listed.length ? "listed" : active.length ? "none_known" : "not_recorded",
      rows: listed.map((row) => ({
        allergen: clean(row.allergen),
        severity: ALLERGY_SEVERITIES.find((option) => option.value === row.severity)?.label ?? NOT_RECORDED,
        reaction: clean(row.reaction) || NOT_RECORDED,
      })),
      statement: listed.length ? "" : clean(active[0]?.allergen),
      updated: stamp ? { at: stamp.updatedAt || stamp.createdAt, by: stamp.updatedByName || stamp.createdByName } : null,
    },
    support: [
      { label: "Communication", text: clean(profile.communication) },
      { label: "Mobility and falls", text: clean(profile.mobility) },
      { label: "Diet and swallowing", text: clean(profile.specializedDiet) },
      { label: "Known risks", text: clean(profile.risks) },
      { label: "Medical needs", text: clean(profile.specializedMedical) },
      { label: "Protocols on file", text: protocols.join("; ") },
      { label: "Behavior supports", text: clean(profile.behaviorSupports) },
      { label: "Behaviors to watch for", text: clean(plan?.targetBehaviors) },
      { label: "What helps", text: clean(plan?.interventions) },
      { label: "Crisis steps", text: clean(plan?.crisisSteps) },
      {
        label: "Behavior plan",
        text: behaviorPlan === "unavailable" ? "It could not be read when this sheet was made. Check the chart." : "",
      },
    ].filter((row) => row.text),
    contacts: contacts.slice(0, TOP_CONTACTS).map((row) => ({
      name: clean(row.name), relationship: clean(row.relationship), phone: clean(row.phone) || "No phone on file",
    })),
    moreContacts: Math.max(0, contacts.length - TOP_CONTACTS),
    houseTeam: input.houseTeam,
    providers: PROVIDER_KINDS.flatMap(({ kind, roles }) => {
      const row = providerFor(profile.providerContacts, roles);
      return row
        ? [{
            kind,
            name: [clean(row.name), clean(row.organization)].filter(Boolean).join(", "),
            phone: clean(row.phone) || "No phone on file",
            address: clean(row.address),
          }]
        : [];
    }),
    medications: input.medications.map((row) => ({ ...row, name: clean(row.name), directions: clean(row.directions) })),
    diagnoses: diagnosisList(clean(profile.diagnosis)),
    gaps: emergencySheetGaps(profile),
  };
}
