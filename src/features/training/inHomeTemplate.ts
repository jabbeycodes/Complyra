/**
 * In-home training checklist template: the structure of the agency's paper
 * "Staff Training Checklist (In-Home)" — five site sections plus the
 * individualized section repeated once per Individual — and the agency's own
 * wording on top of Complyrer's built-in items.
 *
 * Nothing agency-specific lives in code: policy numbers, item wording, and the
 * acknowledgment statement come from the agency's saved template
 * (TrainingTemplateSettings). Version 0 is the built-in template.
 *
 * A line's wording is FROZEN when it is assigned (titleSnapshot) so a later
 * template edit never rewrites a line already assigned or signed, and never
 * breaks a line's e-initials seal. Approved sheets are frozen again, whole, in
 * an append-only record (TrainingSheetRecord).
 */
import type {
  TrainingHourRules,
  TrainingSectionNumber,
  TrainingTemplateSettings,
  TrainingTopic,
} from "../../data/types";
import { individualChecklistTopics, siteChecklistTopics } from "./topics";

/** Section headings, in the paper form's order. */
export const IN_HOME_SECTIONS: { section: TrainingSectionNumber; label: string; hint: string }[] = [
  { section: 1, label: "General Information", hint: "Chain of command, policies, timekeeping and expectations." },
  { section: 2, label: "Locations", hint: "Where records, medications, safety gear and shutoffs are kept." },
  { section: 3, label: "Vehicle", hint: "Mileage, vehicle policy, accidents and transporting Individuals." },
  { section: 4, label: "Emergency Procedures", hint: "Fire, medical, missing person, severe weather and alarms." },
  { section: 5, label: "Staff Duties", hint: "Daily routines, documentation, rights and professionalism." },
  { section: 6, label: "Individualized Trainings", hint: "Every item, once for each Individual." },
];

export function sectionLabel(section: TrainingSectionNumber): string {
  return IN_HOME_SECTIONS.find((row) => row.section === section)?.label ?? `Section ${section}`;
}

/** Policies the checklist cites; the agency fills in its own numbers. */
export const POLICY_KEYS: { key: string; label: string }[] = [
  { key: "nursing_contact", label: "When to call nursing" },
  { key: "call_in", label: "Call-in procedure" },
  { key: "vehicle", label: "Vehicle policy" },
];

/**
 * Complyrer's own wording of the staff acknowledgment. An agency that must
 * show its own statement word for word saves it in its template.
 */
export const DEFAULT_ACKNOWLEDGMENT_TEXT =
  "By signing, I confirm I was trained on every item above, I understand it, and I was given the chance to ask questions and get answers.";

export function hourRuleText(rules: TrainingHourRules): string {
  return `At least ${formatHours(rules.minHours)} hours of training, including ${formatHours(rules.minHmHours)} hours with the House Manager, before working in-ratio.`;
}

export const INSTRUCTION_TEXT =
  "Every item is acknowledged with your initials or marked N/A with a reason. Nothing may be left blank.";

export function formatHours(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function builtInTemplate(agencyId: string): TrainingTemplateSettings {
  return {
    agencyId,
    version: 0,
    policyRefs: {},
    itemWording: {},
    acknowledgmentText: DEFAULT_ACKNOWLEDGMENT_TEXT,
    savedByName: null,
    savedAt: null,
  };
}

/** All checklist topics an agency may reword (site sections + individualized). */
export function templateTopics(): TrainingTopic[] {
  return [...siteChecklistTopics(), ...individualChecklistTopics()];
}

/**
 * The wording a NEW line gets under the agency template: the agency's own
 * wording when it saved one, else Complyrer's, plus the agency's policy
 * reference when the item cites one. [Individual] becomes the name.
 */
export function renderTemplateTitle(
  topic: TrainingTopic,
  template: Pick<TrainingTemplateSettings, "policyRefs" | "itemWording"> | null,
  individualName?: string | null,
): string {
  const custom = template?.itemWording[topic.id]?.trim();
  let title = custom || topic.title;
  const ref = topic.policyKey ? template?.policyRefs[topic.policyKey]?.trim() : "";
  if (ref && !title.includes(ref)) title = `${title} (${ref})`;
  return individualName ? title.replaceAll("[Individual]", individualName) : title;
}

/** Validate and normalize an agency template before saving. */
export function normalizeTemplateInput(input: {
  policyRefs: Record<string, string>;
  itemWording: Record<string, string>;
  acknowledgmentText: string;
}): { policyRefs: Record<string, string>; itemWording: Record<string, string>; acknowledgmentText: string } {
  const knownPolicies = new Set(POLICY_KEYS.map((row) => row.key));
  const knownTopics = new Set(templateTopics().map((row) => row.id));
  const policyRefs: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.policyRefs ?? {})) {
    if (!knownPolicies.has(key)) throw new Error(`Unknown policy reference: ${key}`);
    const trimmed = String(value ?? "").trim();
    if (trimmed.length > 40) throw new Error("Policy references are at most 40 characters.");
    if (trimmed) policyRefs[key] = trimmed;
  }
  const itemWording: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.itemWording ?? {})) {
    if (!knownTopics.has(key)) throw new Error(`Unknown checklist item: ${key}`);
    const trimmed = String(value ?? "").trim();
    if (trimmed.length > 200) throw new Error("Item wording is at most 200 characters.");
    if (trimmed) itemWording[key] = trimmed;
  }
  const acknowledgmentText = String(input.acknowledgmentText ?? "").trim();
  if (acknowledgmentText.length < 20) {
    throw new Error("Write the acknowledgment statement staff sign (at least 20 characters).");
  }
  if (acknowledgmentText.length > 1000) throw new Error("The acknowledgment statement is at most 1000 characters.");
  return { policyRefs, itemWording, acknowledgmentText };
}

/* ------------------------------------------------------------------ */
/* Approved resources behind each item                                 */
/* ------------------------------------------------------------------ */

/**
 * Where on an Individual's chart the approved information for an
 * individualized item lives. `anchor` is an element id on the chart page.
 */
export interface TrainingResourceLink {
  label: string;
  anchor: string;
}

const CHART_OVERVIEW: TrainingResourceLink = { label: "Profile & overview", anchor: "overview-heading" };
const CARE_PLAN: TrainingResourceLink = { label: "PCSP / support plan", anchor: "care-plan-heading" };
const BEHAVIOR: TrainingResourceLink = { label: "Behavior support plan", anchor: "behavior-heading" };
const MEDS: TrainingResourceLink = { label: "Medication board (MAR)", anchor: "meds-heading" };
const HEALTH: TrainingResourceLink = { label: "Health trackers & logs", anchor: "health-track-heading" };
const DELEGATIONS: TrainingResourceLink = { label: "Nursing delegations", anchor: "delegations-heading" };
const CARE_RECORDS: TrainingResourceLink = { label: "Care records & protocols", anchor: "chart-care-plans" };
const CONSENTS: TrainingResourceLink = { label: "Consents & guardianship", anchor: "chart-consents" };
const SCHEDULE: TrainingResourceLink = { label: "Appointments & placements", anchor: "chart-appointments" };

/** Individualized item -> the chart sections that hold what staff must review. */
export const INDIVIDUAL_RESOURCES: Record<string, TrainingResourceLink[]> = {
  "chk-6-01": [CHART_OVERVIEW, CARE_PLAN],
  "chk-6-02": [CHART_OVERVIEW, CARE_PLAN],
  "chk-6-03": [CARE_PLAN, CARE_RECORDS],
  "chk-6-04": [CARE_PLAN, CARE_RECORDS],
  "chk-6-05": [CARE_RECORDS, DELEGATIONS, HEALTH],
  "chk-6-06": [CARE_PLAN],
  "chk-6-07": [CARE_PLAN, CARE_RECORDS],
  "chk-6-08": [CONSENTS, CHART_OVERVIEW],
  "chk-6-09": [BEHAVIOR],
  "chk-6-10": [MEDS, HEALTH],
  "chk-6-11": [SCHEDULE, CARE_PLAN],
  "chk-6-12": [HEALTH, DELEGATIONS],
};

/** Site items whose material lives in another Complyrer page. */
export const SITE_RESOURCES: Record<string, { label: string; page: string }[]> = {
  "chk-2-01": [{ label: "Individuals", page: "Individuals" }],
  "chk-2-02": [{ label: "Medications", page: "Supply forecast" }],
  "chk-3-01": [{ label: "Mileage log", page: "Mileage" }],
  "chk-4-01": [{ label: "Drill schedule", page: "Weekly checklist" }],
  "chk-5-05": [{ label: "Delegations", page: "Delegations" }],
};

export function individualResources(topicId: string): TrainingResourceLink[] {
  return INDIVIDUAL_RESOURCES[topicId] ?? [CARE_PLAN];
}
