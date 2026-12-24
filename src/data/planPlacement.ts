/**
 * T697: how a diagnosis, an allergy and the plan dates read from a PCSP land
 * on the chart, and what is still left for a person to do.
 *
 * Add used to mark a diagnosis or allergy "Added" and leave the chart as it
 * was. These are the rules both stores follow now; the hosted half is
 * private.place_plan_fact() and place_plan_dates() in
 * supabase/migrations/20261222110000_t697_t699_plan_reaches_chart.sql.
 */
import { assertCalendarDate } from "./access";
import { ALLERGY_SEVERITIES, type Allergy, type IndividualProfile } from "./planStack";

type Detail = Record<string, unknown>;

const text = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");

/** "No known allergies" and its variants: a statement, never an allergen. */
const NO_ALLERGY = /^(?:none|n\/a|nka|nkda|nkfa|no|denies)\b/i;

/* ---------------------------- diagnoses ---------------------------- */

/** One diagnosis as the chart lists it: "Epilepsy (G40.909)". The list is separated by ";". */
export function diagnosisEntry(item: { title: string; detail: Detail }): string {
  const name = text(item.detail.diagnosis) || text(item.title.replace(/^\s*diagnosis\s*:\s*/i, ""));
  const code = text(item.detail.icd_code);
  const entry = code && !name.toLowerCase().includes(code.toLowerCase()) ? `${name} (${code})` : name;
  return entry.replace(/\s*;\s*/g, ", ").slice(0, 300);
}

/** Same diagnosis whether or not one of them carries its code. */
export function diagnosisKey(entry: string): string {
  return text(entry).toLowerCase().replace(/\s*\([a-z][0-9][0-9a-z.]*\)$/, "");
}

const diagnosisList = (chart: string) => chart.split(/[;\n]/).map((row) => row.trim()).filter(Boolean);

export function addDiagnosis(chart: string, entry: string): { text: string; already: boolean } {
  const rows = diagnosisList(chart);
  if (rows.some((row) => diagnosisKey(row) === diagnosisKey(entry))) return { text: chart, already: true };
  return { text: chart.trim() ? `${chart.trim()}; ${entry}` : entry, already: false };
}

/** The list without this exact entry, or null when it was edited since. */
export function removeDiagnosis(chart: string, entry: string): string | null {
  const rows = diagnosisList(chart);
  const at = rows.lastIndexOf(entry);
  return at < 0 ? null : rows.filter((_, index) => index !== at).join("; ");
}

/* ---------------------------- allergies ---------------------------- */

/** The allergy as the chart records it, or null for "no known allergies". */
export function allergyEntry(item: { title: string; detail: Detail }): Allergy | null {
  const allergen =
    text(item.detail.allergen) || text(item.title.replace(/^\s*allergy\s*:\s*/i, "").split(" — ")[0]);
  if (!allergen || NO_ALLERGY.test(allergen)) return null;
  const stated = text(item.detail.severity);
  const severity = ALLERGY_SEVERITIES.find((option) => option.value === stated.toLowerCase())?.value;
  const reaction = text(item.detail.reaction) || text(item.detail.text);
  return {
    allergen: allergen.slice(0, 200),
    // Words the chart's severity list does not have ("life threatening") stay with the reaction.
    reaction: (severity || !stated ? reaction : reaction ? `${reaction} (${stated})` : stated).slice(0, 300),
    status: "active",
    ...(severity ? { severity } : {}),
  };
}

export const allergyKey = (allergen: string) => text(allergen).toLowerCase();

/* ---------------------------- plan dates --------------------------- */

/** A real calendar date as YYYY-MM-DD, or "": "2026-02-31" is not one. Same rule as private.plan_iso_day(). */
export function isoDay(value: unknown): string {
  const day = typeof value === "string" ? value.trim().slice(0, 10) : "";
  try {
    assertCalendarDate(day);
    return day;
  } catch {
    return "";
  }
}

/** False when both dates are there but do not read as a start and a later (or same-day) end. */
export function planRangeReads(start: string, end: string): boolean {
  if (!start.trim() || !end.trim()) return true;
  const [from, to] = [isoDay(start), isoDay(end)];
  return Boolean(from && to && from <= to);
}

export function planDates(extracted: unknown): { start: string; end: string } {
  const plan = (extracted as { plan?: { effective_date?: unknown; expiry_date?: unknown } | null } | null)?.plan;
  return { start: isoDay(plan?.effective_date), end: isoDay(plan?.expiry_date) };
}

/**
 * Plan dates the cover page is missing. A date already there is never changed,
 * and nothing is filled when the cover page would then end before it starts:
 * a person has to check which date is right.
 */
export function blankCoverDates(
  profile: Pick<IndividualProfile, "implementationStart" | "implementationEnd">,
  dates: { start: string; end: string },
): Partial<Pick<IndividualProfile, "implementationStart" | "implementationEnd">> {
  const patch = {
    ...(dates.start && !profile.implementationStart.trim() ? { implementationStart: dates.start } : {}),
    ...(dates.end && !profile.implementationEnd.trim() ? { implementationEnd: dates.end } : {}),
  };
  const cover = { ...profile, ...patch };
  return planRangeReads(cover.implementationStart, cover.implementationEnd) ? patch : {};
}

/* ----------------------- what still needs a person ------------------ */

/** Cover-page facts a PCSP extraction does not fill in. */
const COVER_BY_HAND: [keyof IndividualProfile, string][] = [
  ["dmhId", "DMH ID"],
  ["waiver", "Waiver"],
  ["address", "Address"],
  ["phone", "Phone"],
  ["serviceCoordinator", "Service coordinator"],
  ["guardians", "Guardian or family contact"],
  ["behaviorSupports", "Restrictions / BSP"],
];

export function coverFieldsToEnter(profile: IndividualProfile): string[] {
  return COVER_BY_HAND.filter(([key]) => {
    const value = profile[key];
    return Array.isArray(value) ? value.length === 0 : !String(value ?? "").trim();
  }).map(([, label]) => label);
}
