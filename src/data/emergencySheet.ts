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
  /** "unreadable" = the chart has one, but it could not be added to this sheet. */
  photo?: "on_file" | "unreadable" | "missing";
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

const REMOVED = "[number removed]";
/** Between the parts of a number: a space, or a dash or dot with or without spaces. */
const GAP = "(?:[ \\t\\u00a0]*[-.\\u2010-\\u2015][ \\t\\u00a0]*|[ \\t\\u00a0]+)";
/** 123-45-6789, 123 45 6789, 123.45.6789. A phone number is grouped 3-3-4, so it stays. */
const SSN = new RegExp(`\\d{3}${GAP}\\d{2}${GAP}\\d{4}(?!\\d)`, "g");
/** 5735550144 or 15735550144: ten digits in a row are read as a phone number. */
const PHONE = "1?[2-9]\\d{2}[2-9]\\d{6}(?!\\d)";
/** Eight or more digits in a row: an undashed Social Security number, or a Medicaid number with no label. */
const LONG_NUMBER = new RegExp(`(?!${PHONE})\\d{8,}(?!\\d|\\s*(?:units?|iu|cfu|mg|mcg|ml)\\b)`, "gi");
/** "MO7788990", "IL-2345678": the way states letter their Medicaid numbers. Capitals only; "RX" is a prescription. */
const LETTERED_NUMBER = new RegExp(`(?!RX)[A-Z]{2}[- ]?(?!${PHONE})\\d{6,12}(?!\\d)`, "g");
const LABEL = "\\b(medicaid|medicare|mo ?healthnet|dcn|dmh|ssn|social security)((?:\\s+(?:id|number|no\\.?))*\\s*[:#-]?\\s*)";
/** "Medicaid ID: 12345678", "DCN 87654321", "Medicaid 1234 5678". A phone number after the word stays. */
const LABELED_ID = new RegExp(`${LABEL}(?!\\(?\\d{3}\\)?[-. ]?\\d{3}[-. ]\\d{4}\\b)(?:(?=\\d(?: ?\\d){7})\\d{2,}(?: \\d{2,}){1,3}\\b|(?=[a-z-]{0,5}\\d)[a-z0-9][a-z0-9-]{4,})`, "gi");
/** "DMH 4821". "DMH 2026 review" is a year. */
const LABELED_SHORT_ID = new RegExp(`${LABEL}(?!(?:19|20)\\d{2}\\b)\\d{3,4}(?![\\w-])`, "gi");

/**
 * Takes out each match, unless `notAfter` fits what comes just before it. The
 * check is made here because a lookbehind in the pattern is a syntax error on
 * the older iPhones the app supports (iOS 15). Patterns here have no capture groups.
 */
function takeOut(text: string, pattern: RegExp, notAfter: RegExp): string {
  return text.replace(pattern, (match: string, at: number, whole: string) =>
    (notAfter.test(whole.slice(Math.max(0, at - 2), at)) ? match : REMOVED));
}

/** Whose numbers to take out. */
export type IdentityNumbers = Pick<IndividualProfile, "medicaidNumber" | "dmhId">;

/** One filed number, however it is spaced or hyphenated, and without its letters when the digits alone would give it away. */
function filedNumber(id: string): string[] {
  const spelled = (value: string) => [...value].join("[\\s\\u2010-\\u2015-]{0,3}");
  const digits = id.replace(/^[a-z]+|[a-z]+$/gi, "");
  return digits !== id && /^\d{5,}$/.test(digits) ? [spelled(id), spelled(digits)] : [spelled(id)];
}

/**
 * Free text as printed: trimmed, and with Social Security, Medicaid and DMH
 * numbers taken out. Pass the other Individuals the reader can see, so a
 * housemate's number typed into this person's note goes too.
 *
 * A number of three characters or fewer is taken out only after a word such as
 * "DMH" or "ID": "100" may be a DMH number, but it is also a dose.
 */
export function cleaner(profile: IdentityNumbers, others: readonly IdentityNumbers[] = []): (value: string | null | undefined) => string {
  // "pending" or "N/A" in the box is a word, not a number.
  const filed = (people: readonly IdentityNumbers[]) => [...new Set(people.flatMap((row) => [row.medicaidNumber, row.dmhId])
    .map((id) => (id ?? "").replace(/[^a-z0-9]/gi, "")).filter((id) => /\d/.test(id)))];
  const own = filed([profile]);
  const all = filed([profile, ...others]);
  const long = all.filter((id) => id.length >= 5).flatMap(filedNumber).sort((a, b) => b.length - a.length);
  const short = all.filter((id) => id.length < 5);
  const bare = own.filter((id) => /^(?!19|20)\d{4}$/.test(id));
  const patterns: [RegExp, RegExp][] = [
    ...(long.length ? [[new RegExp(`(?:${long.join("|")})(?![a-z0-9])`, "gi"), /[a-z0-9]$/i] as [RegExp, RegExp]] : []),
    ...(bare.length ? [[new RegExp(`(?:${bare.join("|")})(?![\\w:/-]|[.,]\\d|\\s*(?:%|(?:mg|mcg|g|ml|l|oz|lbs?|iu|units?|steps|k?cal|calories)\\b))`, "gi"), /[\w.,:/$-]$/] as [RegExp, RegExp]] : []),
    [SSN, /\d$/], [LETTERED_NUMBER, /[a-z0-9]$/i], [LONG_NUMBER, /[\d+]$|\d[.,]$/],
  ];
  const labeledShort = short.length
    ? new RegExp(`\\b((?:dmh|medicaid|dcn|id|case|file|client|consumer|record|chart)(?:[\\s.:#-]+(?:id|number|no|is))*[\\s.:#-]*)(?:${short.join("|")})(?![\\w-])`, "gi")
    : null;
  return (value) => {
    let text = patterns.reduce((words, [id, notAfter]) => takeOut(words, id, notAfter), (value ?? "").trim());
    if (labeledShort) text = text.replace(labeledShort, `$1${REMOVED}`);
    return text.replace(LABELED_ID, `$1$2${REMOVED}`).replace(LABELED_SHORT_ID, `$1$2${REMOVED}`);
  };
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

/** A provider contact whose role says guardian, family or emergency contact, not a professional. */
function isPersonalRole(role: string): boolean {
  if (/\bguardian ad litem\b/i.test(role)) return false;
  return /\b(co-?)?guardian\b|\bconservator\b|\bpower of attorney\b|\bpoa\b|\bemergency contact\b|\bnext of kin\b/i.test(role)
    || role.split(/[/,·]/).some((part) =>
      /^\s*(mother|father|mom|dad|parent|step(mother|father)|sister|brother|sibling|aunt|uncle|cousin|niece|nephew|grand(mother|father|parent)|son|daughter|spouse|wife|husband)\s*$/i.test(part));
}

const sameName = (a: string, b: string) => a.replace(/\s+/g, " ").trim().toLowerCase() === b.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Everyone on the chart who could be called, in call order. Plan review adds
 * every person a plan names to the provider contacts, co-guardians included
 * (T706), so both lists are read. A person on both is listed once.
 */
export function emergencyContacts(profile: Pick<IndividualProfile, "guardians" | "providerContacts">): GuardianContact[] {
  const people = profile.guardians.map((row) => ({ ...row }));
  for (const row of profile.providerContacts.filter((contact) => isPersonalRole(contact.role))) {
    const known = people.find((person) => sameName(person.name, row.name));
    if (!known) people.push({ name: row.name, relationship: row.role, phone: row.phone, email: row.email, preferredContact: "" });
    else if (!known.phone.trim()) known.phone = row.phone;
  }
  return rankEmergencyContacts(people);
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

/** What the sheet needs from outside the cover page. */
export interface EmergencySheetFacts {
  dateOfBirth: string;
  photo: NonNullable<EmergencySheetInput["photo"]>;
  protocols: string[];
  medicineCount: number;
}

/** What the sheet cannot say because the chart does not. Shown on screen before printing, and on the sheet. */
export function emergencySheetGaps(profile: IndividualProfile, facts: EmergencySheetFacts): string[] {
  const allergies = activeAllergies(profile);
  const partial = allergies.filter((row) => !isNoKnownAllergy(row.allergen) && (!row.severity || !row.reaction.trim())).length;
  const gaps: [boolean, string][] = [
    [facts.photo === "missing", "Photo"],
    [facts.photo === "unreadable", "Photo (it is on the chart but could not be added here)"],
    [!facts.dateOfBirth.trim(), "Date of birth"],
    [allergies.length === 0, "Allergies"],
    [partial > 0, `Severity or reaction for ${partial} ${partial === 1 ? "allergy" : "allergies"}`],
    [!profile.codeStatus, "Code status"],
    [!emergencyContacts(profile).some((row) => row.phone.trim()), "Emergency contact with a phone number"],
    [!profile.communication?.trim(), "Communication"],
    [!profile.mobility?.trim(), "Mobility and fall risk"],
    [!profile.specializedDiet.trim(), "Diet and swallowing"],
    [!profile.risks?.trim(), "Known risks"],
    [!facts.protocols.some((title) => title.trim()), "Protocols"],
    ...PROVIDER_KINDS.map(({ gap, roles }): [boolean, string] => [!providerFor(profile.providerContacts, roles), gap]),
    [diagnosisList(profile.diagnosis).length === 0, "Diagnoses"],
    [facts.medicineCount === 0, "Medicines"],
  ];
  return gaps.filter(([missing]) => missing).map(([, label]) => label);
}

export function buildEmergencySheet(input: EmergencySheetInput): EmergencySheet {
  const { profile, behaviorPlan } = input;
  const clean = cleaner(profile);
  const legalName = clean(profile.legalName) || clean(input.name);
  const active = activeAllergies(profile);
  const listed = active.filter((row) => !isNoKnownAllergy(row.allergen)).sort((a, b) => severityRank(a) - severityRank(b));
  const stamp = profile.allergiesStamp;
  const codeStatus = CODE_STATUSES.find((option) => option.value === profile.codeStatus);
  const contacts = emergencyContacts(profile);
  const plan = behaviorPlan === "unavailable" ? null : behaviorPlan;
  const protocols = [...new Set(input.protocols.map(clean).filter(Boolean))];
  const providers = PROVIDER_KINDS.map(({ kind, roles }) => ({ kind, row: providerFor(profile.providerContacts, roles) }));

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
    // Once one is known, a missing one is named beside it. None at all is one line in the gaps.
    providers: providers.some(({ row }) => row)
      ? providers.map(({ kind, row }) => row
        ? {
            kind,
            name: [clean(row.name), clean(row.organization)].filter(Boolean).join(", "),
            phone: clean(row.phone) || "No phone on file",
            address: clean(row.address),
          }
        : { kind, name: NOT_RECORDED, phone: "", address: "" })
      : [],
    medications: input.medications.map((row) => ({ ...row, name: clean(row.name), directions: clean(row.directions) })),
    diagnoses: diagnosisList(clean(profile.diagnosis)),
    gaps: emergencySheetGaps(profile, {
      dateOfBirth: input.dateOfBirth, photo: input.photo ?? "missing", protocols, medicineCount: input.medications.length,
    }),
  };
}
