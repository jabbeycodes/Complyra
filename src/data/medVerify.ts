/**
 * T746: the facts staff check before they record a dose. One place decides
 * the words, so the phone MAR and the chart MAR cannot disagree. A fact that
 * nobody recorded is named as missing; it is never guessed.
 */
import type { IndividualProfile } from "./planStack";
import { isNoKnownAllergy } from "./emergencySheet";
import type { MedInventoryView } from "./types";

export type MedFactSource = Pick<MedInventoryView, "strength" | "route" | "directions">;

export interface MedFact {
  label: "Dose" | "Route" | "Directions";
  value: string;
  missing: boolean;
}

/** Prescriber shorthand with one meaning, said in words beside the original. */
const SHORTHAND: Record<string, string> = {
  bid: "Twice daily",
  tid: "Three times daily",
  qid: "Four times daily",
};

/** "BID" reads "Twice daily (BID)"; anything else stays exactly as written. */
export function directionsText(raw: string | null | undefined): string {
  const text = (raw ?? "").trim();
  const words = SHORTHAND[text.replace(/\./g, "").toLowerCase()];
  return words ? `${words} (${text})` : text;
}

export function medFacts(med: MedFactSource): MedFact[] {
  const fact = (label: MedFact["label"], raw: string | null | undefined): MedFact => {
    const value = (raw ?? "").trim();
    return { label, value: value || "Not on file", missing: !value };
  };
  return [
    fact("Dose", med.strength),
    fact("Route", med.route),
    fact("Directions", directionsText(med.directions)),
  ];
}

/**
 * Route and directions on one line, for rows whose title already carries the
 * dose: "By mouth · Twice daily with food", "Route and directions not on file".
 */
export function medFactsLine(med: MedFactSource): string {
  const facts = medFacts(med);
  const known = facts.filter((fact) => !fact.missing && fact.label !== "Dose").map((fact) => fact.value);
  const missing = facts.filter((fact) => fact.missing).map((fact) => fact.label.toLowerCase());
  if (missing.length > 0) {
    const last = missing.pop()!;
    const words = missing.length > 0 ? `${missing.join(", ")} and ${last}` : last;
    known.push(`${words.charAt(0).toUpperCase()}${words.slice(1)} not on file`);
  }
  return known.join(" · ");
}

export interface AllergyStatement {
  state: "listed" | "none" | "not_recorded";
  text: string;
}

/**
 * The allergy line at the point of giving a dose. "No known allergies" is
 * said only when the chart says so (an entry, or a reviewed empty list); a
 * blank chart is not proof of none.
 */
export function allergyStatement(
  profile: Pick<IndividualProfile, "allergies" | "allergiesStamp"> | null | undefined,
): AllergyStatement {
  const recorded = (profile?.allergies ?? []).filter((row) => row.allergen.trim());
  const active = recorded.filter((row) => row.status === "active");
  const listed = active.filter((row) => !isNoKnownAllergy(row.allergen));
  if (listed.length > 0) {
    const names = listed.map((row) => {
      const reaction = (row.reaction ?? "").trim();
      return reaction ? `${row.allergen.trim()} (${reaction})` : row.allergen.trim();
    });
    return { state: "listed", text: `Allergic to ${names.join(", ")}` };
  }
  if (active.length > 0 || (recorded.length === 0 && profile?.allergiesStamp)) {
    return { state: "none", text: "No known allergies" };
  }
  if (recorded.length > 0) return { state: "none", text: "No active allergies on the chart" };
  return {
    state: "not_recorded",
    text: "Allergies not recorded. This does not mean there are none.",
  };
}
