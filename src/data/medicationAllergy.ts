/**
 * Medication-order allergy check (T94) — pure domain logic, no I/O.
 *
 * The chart's allergy list (IndividualProfile.allergies, edited on the
 * Health tab and stored in individual_profiles.profile) is checked against
 * the medication name of an order:
 *
 *   - at ENTRY (create / edit a draft): the form warns live, and the API
 *     refuses to save a matching draft until the warning is acknowledged;
 *   - at ACTIVATION: the API re-reads the chart's allergies at that moment
 *     (so an allergy recorded after the draft was written still counts) and
 *     refuses to activate a matching order without an override reason. The
 *     hosted database repeats the same check in the medication_orders
 *     workflow trigger, so a direct write cannot skip it.
 *
 * MATCH RULE (deliberately simple and auditable — this is not a drug
 * database). Both the medication name and each ACTIVE allergen are split
 * into lower-case word tokens; dose / form / salt words ("tablet", "mg",
 * "hydrochloride", "sulfate"…) and allergy filler words ("allergy", "to",
 * "drugs"…) are dropped, and a short list of common brand names expands to
 * the generic ("Augmentin" → amoxicillin + clavulanate). An allergy matches
 * when either:
 *
 *   1. NAME — a shared token of four or more letters (the allergen names the
 *      ordered drug, or one ingredient of a combination); or
 *   2. CLASS — the ordered drug belongs to one of the drug classes below
 *      (listed member, or a safe class stem such as "-cillin", "-floxacin",
 *      "cef-") AND the allergen names that class ("penicillin", "sulfa",
 *      "NSAID"…) or another member of it (an amoxicillin allergy flags an
 *      ampicillin order).
 *
 * KNOWN LIMITS, stated honestly: misspellings and brand names outside the
 * alias list are not recognised; cross-class sensitivity (for example
 * penicillin → cephalosporin) is NOT flagged; non-drug allergens (foods,
 * latex, dyes) only match when the medication name literally contains them;
 * free-text allergens such as "antibiotics" are too broad to match. The
 * check supports — it never replaces — the prescriber's and nurse's own
 * allergy review.
 *
 * The same rule runs the other way: saving an allergy that matches a
 * medication already on the MAR is refused by name until the person confirms
 * that medication (allergySaveConflicts), and any conflict on file is carried
 * on the medication view that the board, on hand and the MAR all read
 * (medicationAllergyAlert).
 *
 * The rules object below is mirrored byte-for-byte (as JSON) in the hosted
 * migration's private.medication_allergy_rules(); medicationAllergy.test.ts
 * fails if the two drift apart.
 */
import type { Allergy } from "./planStack";
import type { MedicationOrder } from "./types";

export interface AllergyDrugClass {
  key: string;
  label: string;
  /** Allergen words that name the class itself. */
  keywords: string[];
  /** Generic drug names in the class. */
  members: string[];
  /** Name endings that only occur in this class. */
  suffixes: string[];
  /** Name beginnings that only occur in this class. */
  prefixes: string[];
}

export interface AllergyMatchRules {
  stopwords: string[];
  aliases: Record<string, string[]>;
  classes: AllergyDrugClass[];
}

export const ALLERGY_MATCH_RULES: AllergyMatchRules = {
  stopwords: [
    "a", "acetate", "all", "allergic", "allergies", "allergy", "and", "any", "cap", "caps",
    "capsule", "capsules", "chewable", "class", "cream", "delayed", "derivative", "derivatives",
    "dr", "drug", "drugs", "er", "extended", "family", "g", "gel", "hcl", "hydrochloride",
    "injection", "intolerance", "iv", "la", "mcg", "medication", "medications", "meds", "mg",
    "ml", "of", "ointment", "oral", "phosphate", "plus", "po", "potassium", "release",
    "sodium", "solution", "sr", "sulfate", "susp", "suspension", "tab", "tablet", "tablets",
    "tabs", "the", "to", "topical", "trihydrate", "unit", "units", "v", "vk", "with", "xl",
    "xr",
  ],
  aliases: {
    advil: ["ibuprofen"],
    aleve: ["naproxen"],
    amoxil: ["amoxicillin"],
    asa: ["aspirin"],
    augmentin: ["amoxicillin", "clavulanate"],
    bactrim: ["sulfamethoxazole", "trimethoprim"],
    biaxin: ["clarithromycin"],
    celebrex: ["celecoxib"],
    cipro: ["ciprofloxacin"],
    coumadin: ["warfarin"],
    depakote: ["valproate"],
    dilantin: ["phenytoin"],
    keflex: ["cephalexin"],
    lamictal: ["lamotrigine"],
    levaquin: ["levofloxacin"],
    macrobid: ["nitrofurantoin"],
    motrin: ["ibuprofen"],
    naprosyn: ["naproxen"],
    percocet: ["oxycodone", "acetaminophen"],
    rocephin: ["ceftriaxone"],
    septra: ["sulfamethoxazole", "trimethoprim"],
    tegretol: ["carbamazepine"],
    tylenol: ["acetaminophen"],
    vicodin: ["hydrocodone", "acetaminophen"],
    zithromax: ["azithromycin"],
  },
  classes: [
    {
      key: "penicillin",
      label: "penicillin-class antibiotic",
      keywords: ["penicillin", "penicillins", "pcn"],
      members: ["amoxicillin", "ampicillin", "dicloxacillin", "nafcillin", "oxacillin", "penicillin", "piperacillin"],
      suffixes: ["cillin"],
      prefixes: [],
    },
    {
      key: "cephalosporin",
      label: "cephalosporin antibiotic",
      keywords: ["cephalosporin", "cephalosporins"],
      members: ["cefazolin", "cefdinir", "cefepime", "cefuroxime", "ceftriaxone", "cephalexin"],
      suffixes: [],
      prefixes: ["cef", "ceph"],
    },
    {
      key: "sulfonamide",
      label: "sulfonamide (sulfa) antibiotic",
      keywords: ["sulfa", "sulfas", "sulfonamide", "sulfonamides"],
      members: ["sulfadiazine", "sulfamethoxazole", "sulfasalazine", "sulfisoxazole"],
      suffixes: [],
      prefixes: [],
    },
    {
      key: "fluoroquinolone",
      label: "fluoroquinolone antibiotic",
      keywords: ["fluoroquinolone", "fluoroquinolones", "quinolone", "quinolones"],
      members: ["ciprofloxacin", "levofloxacin", "moxifloxacin", "ofloxacin"],
      suffixes: ["floxacin"],
      prefixes: [],
    },
    {
      key: "macrolide",
      label: "macrolide antibiotic",
      keywords: ["macrolide", "macrolides"],
      members: ["azithromycin", "clarithromycin", "erythromycin"],
      suffixes: ["thromycin"],
      prefixes: [],
    },
    {
      key: "tetracycline",
      label: "tetracycline antibiotic",
      keywords: ["tetracycline", "tetracyclines"],
      members: ["doxycycline", "minocycline", "tetracycline"],
      suffixes: ["cycline"],
      prefixes: [],
    },
    {
      key: "nsaid",
      label: "NSAID pain reliever",
      keywords: ["nsaid", "nsaids"],
      members: ["aspirin", "celecoxib", "diclofenac", "etodolac", "ibuprofen", "indomethacin", "ketorolac", "meloxicam", "nabumetone", "naproxen", "piroxicam"],
      suffixes: [],
      prefixes: [],
    },
    {
      key: "opioid",
      label: "opioid",
      keywords: ["narcotic", "narcotics", "opiate", "opiates", "opioid", "opioids"],
      members: ["buprenorphine", "codeine", "fentanyl", "hydrocodone", "hydromorphone", "methadone", "morphine", "oxycodone", "tapentadol", "tramadol"],
      suffixes: [],
      prefixes: [],
    },
    {
      key: "ace_inhibitor",
      label: "ACE inhibitor",
      keywords: [],
      members: ["benazepril", "captopril", "enalapril", "fosinopril", "lisinopril", "quinapril", "ramipril"],
      suffixes: ["pril"],
      prefixes: [],
    },
  ],
};

/** Minimum shared-token length for a NAME match (keeps "tab"/"egg"-style noise out). */
export const NAME_MATCH_MIN_LENGTH = 4;

export interface AllergyConflict {
  /** The allergen exactly as recorded on the chart. */
  allergen: string;
  reaction: string;
  basis: "name" | "class";
  /** The word that matched (shared drug name, or the class label). */
  matchedOn: string;
  /** Plain-language sentence naming the drug and the recorded allergy. */
  message: string;
  /** Set when the conflict is with a medication already on the MAR. */
  medicationId?: string;
}

/** Lower-case word tokens with filler dropped and brand names expanded. */
export function allergyTokens(
  text: string,
  rules: AllergyMatchRules = ALLERGY_MATCH_RULES,
): string[] {
  const stop = new Set(rules.stopwords);
  const raw = (text ?? "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== "" && !stop.has(token));
  const out = new Set<string>(raw);
  for (const token of raw) {
    for (const generic of rules.aliases[token] ?? []) out.add(generic);
  }
  return [...out];
}

export function tokenInClass(token: string, drugClass: AllergyDrugClass): boolean {
  if (drugClass.members.includes(token)) return true;
  if (drugClass.suffixes.some((s) => token.length > s.length && token.endsWith(s))) return true;
  return drugClass.prefixes.some((p) => token.length > p.length && token.startsWith(p));
}

/**
 * Every ACTIVE chart allergy the medication name matches, with the reason.
 * Resolved allergies never match; an order with no match returns [] and
 * proceeds exactly as before.
 */
export function findAllergyConflicts(
  medicationName: string,
  allergies: readonly Pick<Allergy, "allergen" | "reaction" | "status">[] | null | undefined,
  rules: AllergyMatchRules = ALLERGY_MATCH_RULES,
): AllergyConflict[] {
  const drugName = (medicationName ?? "").trim();
  const drugTokens = allergyTokens(drugName, rules);
  if (drugTokens.length === 0) return [];
  const drugSet = new Set(drugTokens);
  const conflicts: AllergyConflict[] = [];
  for (const allergy of allergies ?? []) {
    if (!allergy || allergy.status === "resolved") continue;
    const allergen = (allergy.allergen ?? "").trim();
    if (!allergen) continue;
    const reaction = (allergy.reaction ?? "").trim();
    const allergenTokens = allergyTokens(allergen, rules);
    const shared = allergenTokens.find(
      (token) => token.length >= NAME_MATCH_MIN_LENGTH && drugSet.has(token),
    );
    if (shared) {
      conflicts.push({
        allergen,
        reaction,
        basis: "name",
        matchedOn: shared,
        message: `${drugName} matches the recorded allergy to ${allergen}${
          reaction ? ` (reaction: ${reaction})` : ""
        }.`,
      });
      continue;
    }
    const drugClass = rules.classes.find(
      (c) =>
        drugTokens.some((token) => tokenInClass(token, c)) &&
        allergenTokens.some((token) => c.keywords.includes(token) || tokenInClass(token, c)),
    );
    if (drugClass) {
      conflicts.push({
        allergen,
        reaction,
        basis: "class",
        matchedOn: drugClass.label,
        message: `${drugName} is a ${drugClass.label}, and the chart records an allergy to ${allergen}${
          reaction ? ` (reaction: ${reaction})` : ""
        }.`,
      });
    }
  }
  return conflicts;
}

/** What an RN recorded when the order was activated over an allergy (T94). */
export interface AllergyReview {
  reason: string;
  byName: string;
  at: string | null;
  allergens: readonly string[];
}

/** A medication on the MAR whose name matches an active allergy on the chart. */
export interface MedAllergyAlert {
  allergens: string[];
  messages: string[];
  /** The RN's recorded override when it names every matched allergy; else null: do not give. */
  review: AllergyReview | null;
}

/** An allergen as compared: capitals and spacing never make it a different one. */
const allergenKey = (allergen: string) => allergen.trim().replace(/\s+/g, " ").toLowerCase();

/** The order's override record, or null when nobody recorded one. */
export function orderAllergyReview(
  order:
    | Pick<MedicationOrder, "allergyOverrideReason" | "allergyOverrideByName" | "allergyOverrideAt" | "allergyOverrideAllergens">
    | null
    | undefined,
): AllergyReview | null {
  if (!order?.allergyOverrideReason?.trim()) return null;
  return {
    reason: order.allergyOverrideReason,
    byName: order.allergyOverrideByName,
    at: order.allergyOverrideAt,
    allergens: order.allergyOverrideAllergens ?? [],
  };
}

function unreviewedConflicts(conflicts: AllergyConflict[], review: AllergyReview | null | undefined) {
  const reviewed = new Set((review?.allergens ?? []).map(allergenKey));
  return conflicts.filter((conflict) => !reviewed.has(allergenKey(conflict.allergen)));
}

export function medicationAllergyAlert(
  medicationName: string,
  allergies: Parameters<typeof findAllergyConflicts>[1],
  review?: AllergyReview | null,
): MedAllergyAlert | null {
  const conflicts = findAllergyConflicts(medicationName, allergies);
  if (conflicts.length === 0) return null;
  return {
    allergens: conflictAllergens(conflicts),
    messages: conflicts.map((conflict) => conflict.message),
    review: review && unreviewedConflicts(conflicts, review).length === 0 ? review : null,
  };
}

/** Every surface asks this one question before it offers a dose as routine. */
export function mustNotGive(med: { allergyAlert?: MedAllergyAlert | null }): boolean {
  return Boolean(med.allergyAlert && !med.allergyAlert.review);
}

/**
 * The medications on the MAR that a newly active allergy matches: added,
 * renamed, or made active again. One already active on the chart, or one an RN
 * recorded an override for, does not ask again. The database repeats this
 * (private.guard_allergy_medication_conflict).
 */
export function allergySaveConflicts(
  before: readonly Allergy[],
  after: readonly Allergy[],
  medications: readonly { id: string; name: string; review: AllergyReview | null }[],
): AllergyConflict[] {
  const known = new Set(before.filter((row) => row.status !== "resolved").map((row) => allergenKey(row.allergen)));
  const added = after.filter((row) => row.status !== "resolved" && !known.has(allergenKey(row.allergen)));
  if (added.length === 0) return [];
  return medications.flatMap((med) =>
    unreviewedConflicts(findAllergyConflicts(med.name, added), med.review).map((conflict) => ({
      ...conflict,
      medicationId: med.id,
      message: `${med.name} is an active medication for this Individual, and it matches the allergy to ${conflict.allergen}.`,
    })),
  );
}

/** Activity-log line for an allergy saved over an active medication. */
export function allergySavedOverMedicationDetail(actorName: string, conflicts: readonly AllergyConflict[]): string {
  return `${actorName} confirmed and saved an allergy that matches an active medication. ${conflicts
    .map((conflict) => conflict.message)
    .join(" ")} The medication is marked do not give until a nurse reviews it.`;
}

/** "Penicillin, Sulfa" — the allergens named in a set of conflicts. */
export function conflictAllergens(conflicts: readonly AllergyConflict[]): string[] {
  return [...new Set(conflicts.map((c) => c.allergen))];
}

const REFUSAL_LEAD = {
  entry: "Allergy warning — confirm you have read it before saving this order.",
  activation: "Allergy warning — this order cannot be activated without a recorded override reason.",
  allergy: "Allergy not saved yet. Do not give the medication. Call the nurse or prescriber, then confirm to save the allergy.",
  administration: "Do not give this medication. Call the nurse now.",
} as const;

/**
 * Raised by the order API when a matching order is saved without the
 * warning being acknowledged, or activated without an override reason; by the
 * allergy save when it matches a medication on the MAR; and when a dose is
 * recorded as given over an allergy nobody has reviewed.
 * The UI recognises it by `name` (it survives structured cloning / mocks).
 */
export class AllergyConflictError extends Error {
  readonly conflicts: AllergyConflict[];
  readonly stage: keyof typeof REFUSAL_LEAD;
  constructor(stage: keyof typeof REFUSAL_LEAD, conflicts: AllergyConflict[]) {
    super(`${REFUSAL_LEAD[stage]} ${conflicts.map((c) => c.message).join(" ")}`);
    this.name = "AllergyConflictError";
    this.conflicts = conflicts;
    this.stage = stage;
  }
}

export function isAllergyConflictError(error: unknown): error is AllergyConflictError {
  return (
    error instanceof AllergyConflictError ||
    (error instanceof Error && error.name === "AllergyConflictError")
  );
}

/** Activity-log line for an acknowledged entry warning. */
export function allergyWarningLogDetail(
  actorName: string,
  medicationName: string,
  conflicts: readonly AllergyConflict[],
): string {
  return `${actorName} saved a draft order for ${medicationName} after an allergy warning (${conflictAllergens(
    conflicts,
  ).join(", ")})`;
}

/** Activity-log line for an activation override (who is the log actor; when is its timestamp). */
export function allergyOverrideLogDetail(
  actorName: string,
  medicationName: string,
  conflicts: readonly AllergyConflict[],
  reason: string,
): string {
  return `${actorName} activated ${medicationName} over an active allergy to ${conflictAllergens(
    conflicts,
  ).join(", ")} — override reason: ${reason}`;
}
