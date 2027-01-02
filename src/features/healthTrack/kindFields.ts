import {
  BM_CONSISTENCIES,
  CONTINENCE_STATES,
  ELIMINATION_AMOUNTS,
  GLUCOSE_CONTEXTS,
  MEAL_PORTIONS,
  MEAL_TYPES,
  MENSES_FLOWS,
  SEIZURE_ENTRY_TYPES,
  SKIN_BODY_LOCATIONS,
  SKIN_CHANGES,
  SKIN_OBSERVATIONS,
  SLEEP_QUALITIES,
  type HealthTrackKind,
} from "../../data/healthTrack";

/**
 * The per-kind detail fields for a health tracker entry — ONE definition
 * shared by the chart's Trackers-and-logs section and the mobile Health
 * quick-log sheets, so the two surfaces can never drift apart on fields,
 * labels, options, or conditional visibility. Validation lives in
 * data/healthTrack (validateHealthTrackDraft) and is likewise shared.
 */

export interface KindField {
  key: string;
  label: string;
  type?: "date" | "time" | "select" | "checkbox-text";
  options?: readonly string[];
  /** Render only when the current detail values call for it. */
  when?: (details: Record<string, string>) => boolean;
}

export const HEALTH_KIND_FIELDS: Record<HealthTrackKind, KindField[]> = {
  immunization: [
    { key: "vaccineName", label: "Vaccine" },
    { key: "doseLabel", label: "Dose (e.g. Annual, Booster)" },
    { key: "nextDueOn", label: "Next due", type: "date" },
  ],
  lab: [
    { key: "testName", label: "Test" },
    { key: "resultValue", label: "Result" },
    { key: "unit", label: "Unit" },
    { key: "referenceRange", label: "Reference range" },
  ],
  infection: [
    { key: "infectionType", label: "Infection" },
    { key: "bodySite", label: "Where on the body" },
    { key: "symptoms", label: "Symptoms" },
    { key: "treatment", label: "Treatment" },
    { key: "resolvedOn", label: "Resolved on", type: "date" },
    {
      key: "confirmedPositive",
      label: "Confirmed positive",
      type: "select",
      options: ["no", "yes"],
    },
  ],
  sleep: [
    { key: "hoursSlept", label: "Hours slept" },
    { key: "quality", label: "Quality", type: "select", options: SLEEP_QUALITIES },
    { key: "interruptions", label: "Interruptions" },
  ],
  intake: [
    {
      key: "entryType",
      label: "Meal or fluid",
      type: "select",
      options: ["meal", "fluid"],
    },
    {
      key: "mealType",
      label: "Meal",
      type: "select",
      options: MEAL_TYPES,
      when: (d) => d.entryType !== "fluid",
    },
    {
      key: "portion",
      label: "Portion eaten",
      type: "select",
      options: MEAL_PORTIONS,
      when: (d) => d.entryType !== "fluid",
    },
    {
      key: "appetiteNote",
      label: "Appetite note",
      when: (d) => d.entryType !== "fluid",
    },
    {
      key: "fluidType",
      label: "Fluid",
      when: (d) => d.entryType === "fluid",
    },
    {
      key: "fluidOz",
      label: "Ounces",
      when: (d) => d.entryType === "fluid",
    },
  ],
  elimination: [
    {
      key: "entryType",
      label: "Type",
      type: "select",
      options: ["bowel", "urination", "emesis"],
    },
    { key: "timeOfDay", label: "Time", type: "time" },
    {
      key: "amount",
      label: "Amount",
      type: "select",
      options: ELIMINATION_AMOUNTS,
    },
    {
      key: "consistency",
      label: "Consistency",
      type: "select",
      options: BM_CONSISTENCIES,
      when: (d) => d.entryType !== "urination" && d.entryType !== "emesis",
    },
    {
      key: "color",
      label: "Color",
      when: (d) => d.entryType !== "urination" && d.entryType !== "emesis",
    },
    {
      key: "bloodPresent",
      label: "Blood present",
      type: "select",
      options: ["no", "yes"],
      when: (d) => d.entryType !== "urination" && d.entryType !== "emesis",
    },
    {
      key: "painNoted",
      label: "Pain noted",
      type: "select",
      options: ["no", "yes"],
      when: (d) => d.entryType !== "urination" && d.entryType !== "emesis",
    },
    {
      key: "continence",
      label: "Continence",
      type: "select",
      options: CONTINENCE_STATES,
      when: (d) => d.entryType === "urination",
    },
  ],
  vitals: [
    // T493: a vitals check is a moment in the day — capture when it was taken.
    { key: "timeOfDay", label: "Time", type: "time" },
    { key: "temperatureF", label: "Temperature (°F)" },
    { key: "systolic", label: "Systolic" },
    { key: "diastolic", label: "Diastolic" },
    { key: "pulse", label: "Pulse" },
    { key: "respirations", label: "Respirations" },
    { key: "oxygenSaturation", label: "Oxygen saturation (%)" },
    { key: "weightLb", label: "Weight (lb)" },
    { key: "heightIn", label: "Height (in)" },
  ],
  weight: [
    { key: "timeOfDay", label: "Time", type: "time" },
    { key: "weightLb", label: "Weight (lb)" },
    { key: "method", label: "How weighed" },
  ],
  seizure: [
    {
      key: "entryType",
      label: "Seizure or no activity",
      type: "select",
      options: SEIZURE_ENTRY_TYPES,
    },
    { key: "timeOfDay", label: "Time", type: "time" },
    {
      key: "seizureType",
      label: "Type / description",
      when: (d) => d.entryType !== "no activity",
    },
    {
      key: "durationMinutes",
      label: "Duration (minutes)",
      when: (d) => d.entryType !== "no activity",
    },
    {
      key: "triggers",
      label: "Possible triggers",
      when: (d) => d.entryType !== "no activity",
    },
    {
      key: "postEventState",
      label: "After the event",
      when: (d) => d.entryType !== "no activity",
    },
  ],
  menses: [
    { key: "endOn", label: "Ended on", type: "date" },
    { key: "flow", label: "Flow", type: "select", options: MENSES_FLOWS },
    { key: "symptoms", label: "Symptoms" },
  ],
  skin: [
    {
      key: "bodyLocation",
      label: "Where on the body",
      type: "select",
      options: SKIN_BODY_LOCATIONS,
    },
    {
      key: "observation",
      label: "Observation",
      type: "select",
      options: SKIN_OBSERVATIONS,
    },
    {
      key: "changeSinceLast",
      label: "Change since last check",
      type: "select",
      options: SKIN_CHANGES,
    },
    { key: "sizeDescription", label: "Size" },
    { key: "description", label: "Description" },
    { key: "followUpOn", label: "Follow-up date", type: "date" },
  ],
  glucose: [
    { key: "timeOfDay", label: "Time", type: "time" },
    { key: "readingMgDl", label: "Reading (mg/dL)" },
    {
      key: "context",
      label: "Context",
      type: "select",
      options: GLUCOSE_CONTEXTS,
    },
    { key: "symptoms", label: "Symptoms" },
  ],
  respiratory: [
    { key: "timeOfDay", label: "Time", type: "time" },
    { key: "treatmentType", label: "Treatment" },
    { key: "response", label: "Response" },
  ],
};

/**
 * An option as a dropdown shows it: stored "bowel" reads "Bowel". Display
 * only; the option's own text is still the value that is saved.
 */
export function healthOptionLabel(option: string): string {
  return option.charAt(0).toUpperCase() + option.slice(1);
}

/** The date field's label per kind ("Date given", "Night of", …). */
export const HEALTH_DATE_LABELS: Record<HealthTrackKind, string> = {
  immunization: "Date given",
  lab: "Date collected",
  infection: "Started on",
  sleep: "Night of",
  intake: "Date",
  elimination: "Date",
  vitals: "Date taken",
  weight: "Date weighed",
  seizure: "Date",
  menses: "Started on",
  skin: "Date checked",
  glucose: "Date",
  respiratory: "Date",
};

/** "8:30 AM" for a stored "08:30"; anything else is shown as stored. */
export function formatHealthTime(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return hhmm.trim();
  const hour24 = Number(match[1]);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${match[2]} ${hour24 < 12 ? "AM" : "PM"}`;
}

/**
 * The details a form actually shows: values typed into a field that a
 * later choice hid (meal fields left behind on a fluid entry, bowel
 * fields on a urination entry) are not saved, so a card never shows a
 * value the form had stopped asking for.
 */
export function shownHealthDetails(
  kind: HealthTrackKind,
  details: Record<string, string>,
): Record<string, string> {
  const hidden = new Set(
    (HEALTH_KIND_FIELDS[kind] ?? [])
      .filter((field) => field.when && !field.when(details))
      .map((field) => field.key),
  );
  return Object.fromEntries(
    Object.entries(details).filter(([key]) => !hidden.has(key)),
  );
}

export interface HealthDetailLine {
  key: string;
  label: string;
  /** The value as displayed (dates and times formatted for reading). */
  value: string;
}

/** jsonb may hand back a number or boolean; show it rather than drop it. */
function asText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "string" ? value : String(value);
}

/**
 * Every captured detail of an entry, labeled, in the kind's field order —
 * what the chart's cards and the printout show under the title (T493).
 * The title is a one-line summary that leaves fields out (a vitals title
 * has no respirations, weight, or height; a bowel-movement title has no
 * blood or pain answer), so a card must never rely on it alone. Blank
 * values are skipped; a stored key with no field definition (an older or
 * newer shape) is still shown, never dropped. Captured yes/no flags such
 * as "Blood present" and "Pain noted" are shown exactly as recorded —
 * data on the entry, not a separate log.
 */
export function healthTrackDetailLines(
  kind: HealthTrackKind,
  details: Record<string, string>,
  formatDate: (iso: string) => string = (iso) => iso,
): HealthDetailLine[] {
  const lines: HealthDetailLine[] = [];
  const fields = HEALTH_KIND_FIELDS[kind] ?? [];
  const known = new Set(fields.map((field) => field.key));
  for (const field of fields) {
    const raw = asText(details[field.key]).trim();
    if (!raw) continue;
    lines.push({
      key: field.key,
      label: field.label,
      value:
        field.type === "date"
          ? formatDate(raw)
          : field.type === "time"
            ? formatHealthTime(raw)
            : raw,
    });
  }
  for (const [key, stored] of Object.entries(details)) {
    if (known.has(key)) continue;
    const raw = asText(stored).trim();
    if (!raw) continue;
    lines.push({ key, label: key, value: raw });
  }
  return lines;
}
