/**
 * Mobile Health — the day-to-day trackers on a phone.
 *
 * The chart's Trackers-and-logs section carries thirteen kinds; the mobile
 * Health home carries the EIGHT observational logs staff record during a
 * shift — intake, elimination, vitals, weight, blood glucose, skin
 * monitoring, seizures, and menses. (Immunizations, labs, infections, sleep, and
 * respiratory treatments stay on the chart in this phase.) Medications
 * are NOT a tracker here: the MAR is its own mobile view, and the Health
 * home deep-links to it rather than duplicating it.
 *
 * These trackers are observational logs, not scheduled obligations —
 * there is no "due" rule to invent. A row's status is purely factual:
 * what was logged today, and when the last entry was. Pure functions so
 * the wording is unit-tested without rendering.
 */
import {
  HEALTH_TRACK_KIND_LABELS,
  seizureEntryType,
  weightReadings,
  type HealthTrackEntry,
  type HealthTrackKind,
} from "../../data/healthTrack";
import { HEALTH_KIND_FIELDS } from "../healthTrack/kindFields";
import { centralNowHhmm, formatDoseTime, formatIsoDay, shiftIsoDate } from "./mar";

/**
 * The trackers on the mobile Health home, in display order. Vital
 * signs lead (founder direction, 2026-12-01: medications first, then the
 * logs starting with vitals); weight sits beside them, and the rest follow
 * in daily-driver order.
 */
export const MOBILE_HEALTH_KINDS: readonly HealthTrackKind[] = [
  "vitals",
  "weight",
  "intake",
  "elimination",
  "glucose",
  "skin",
  "seizure",
  "menses",
];

/**
 * Kinds that happen when they happen (an event, a cycle, a weigh-in) rather
 * than on a daily rhythm — for these the useful status is the last-logged date,
 * never a "missing today" framing.
 */
export const EPISODIC_HEALTH_KINDS: ReadonlySet<HealthTrackKind> = new Set([
  "weight",
  "seizure",
  "menses",
]);

export function healthKindLabel(kind: HealthTrackKind): string {
  return HEALTH_TRACK_KIND_LABELS[kind];
}

/** Newest first: by record date, then by the instant it was recorded. */
export function sortHealthEntries(
  entries: readonly HealthTrackEntry[],
): HealthTrackEntry[] {
  return [...entries].sort((a, b) =>
    b.occurredOn !== a.occurredOn
      ? b.occurredOn.localeCompare(a.occurredOn)
      : b.createdAt.localeCompare(a.createdAt),
  );
}

function entryHeadline(entry: HealthTrackEntry): string {
  const time = entry.details.timeOfDay?.trim();
  return time ? `${entry.title} · ${formatDoseTime(time)}` : entry.title;
}

/**
 * "Last seizure today at 9:00 AM. " when the newest seizure-log entry is a
 * "no activity" check, so a later check never hides a seizure on record.
 */
function lastSeizureLead(
  sorted: readonly HealthTrackEntry[],
  todayIso: string,
): string {
  const newest = sorted[0];
  if (newest?.kind !== "seizure" || seizureEntryType(newest.details) === "seizure") return "";
  const seizure = sorted.find((entry) => seizureEntryType(entry.details) === "seizure");
  if (!seizure) return "";
  const day = seizure.occurredOn === todayIso ? "today" : formatIsoDay(seizure.occurredOn);
  const time = seizure.details.timeOfDay?.trim();
  return `Last seizure ${day}${time ? ` at ${formatDoseTime(time)}` : ""}. `;
}

/**
 * "154.5 lb with vitals today. " when the newest weight on record was taken
 * during a vitals check, so the Weight row agrees with the chart's Weight tab.
 */
function vitalsWeightLead(
  entries: readonly HealthTrackEntry[],
  todayIso: string,
): string {
  const newest = weightReadings(entries)[0];
  if (!newest?.withVitals) return "";
  const day = newest.occurredOn === todayIso ? "today" : formatIsoDay(newest.occurredOn);
  return `${newest.weightLb} lb with vitals ${day}. `;
}

export interface TrackerStatus {
  kind: HealthTrackKind;
  label: string;
  /** Entries of this kind dated today. */
  todayCount: number;
  /** The newest entry of this kind, any date (null when never logged). */
  lastEntry: HealthTrackEntry | null;
  /** Status in words — never color alone. */
  text: string;
  /** today: an entry dated today · earlier: last entry before today · never. */
  state: "today" | "earlier" | "never";
  /** The row's first status line: when it was last logged. */
  when: string;
  /** The row's second status line: what the newest entry said ("" if none). */
  detail: string;
}

/**
 * One tracker's status for the Health home. `entries` is the person's
 * full entry list (any kind, any date); `todayIso` is Central today,
 * matching the rest of the mobile shell.
 */
export function trackerStatus(
  entries: readonly HealthTrackEntry[],
  kind: HealthTrackKind,
  todayIso: string,
): TrackerStatus {
  const sorted = sortHealthEntries(
    entries.filter((entry) => entry.kind === kind),
  );
  const todays = sorted.filter((entry) => entry.occurredOn === todayIso);
  const lastEntry = sorted[0] ?? null;
  const label = healthKindLabel(kind);
  const lead =
    kind === "weight" ? vitalsWeightLead(entries, todayIso) : lastSeizureLead(sorted, todayIso);
  let text: string;
  if (todays.length > 0) {
    const latest = todays[0];
    text =
      todays.length === 1
        ? `Logged today · ${entryHeadline(latest)}`
        : `${todays.length} logged today · latest: ${entryHeadline(latest)}`;
  } else if (lastEntry) {
    text = EPISODIC_HEALTH_KINDS.has(kind)
      ? `Last logged ${formatIsoDay(lastEntry.occurredOn)} · ${lastEntry.title}`
      : `Nothing yet today · last: ${formatIsoDay(lastEntry.occurredOn)} · ${lastEntry.title}`;
  } else {
    text = "Nothing logged yet";
  }
  let state: TrackerStatus["state"];
  let when: string;
  let detail: string;
  if (todays.length > 0) {
    state = "today";
    when = todays.length === 1 ? "Logged today" : `${todays.length} logged today`;
    detail = todays.length === 1 ? entryHeadline(todays[0]) : `Latest: ${entryHeadline(todays[0])}`;
  } else if (lastEntry) {
    state = "earlier";
    when = EPISODIC_HEALTH_KINDS.has(kind)
      ? `Last logged ${formatIsoDay(lastEntry.occurredOn)}`
      : `Nothing yet today · last ${formatIsoDay(lastEntry.occurredOn)}`;
    detail = lastEntry.title;
  } else {
    state = "never";
    when = "Nothing logged yet";
    detail = "";
  }
  return {
    kind,
    label,
    todayCount: todays.length,
    lastEntry,
    text: lead ? `${text}. ${lead.trim()}` : text,
    state,
    when,
    detail: `${lead}${detail}`.trim(),
  };
}

/** All tracker statuses for one person, in display order. */
export function healthHomeStatuses(
  entries: readonly HealthTrackEntry[],
  todayIso: string,
): TrackerStatus[] {
  return MOBILE_HEALTH_KINDS.map((kind) => trackerStatus(entries, kind, todayIso));
}

/**
 * How many entries across the mobile trackers are dated today.
 * Summed from the same trackerStatus counts the Health home renders, so
 * a house-level total (the Quick log chooser sums this over the home's
 * Individuals) can never drift from what the Health home itself shows.
 */
export function todaysHealthEntryCount(
  entries: readonly HealthTrackEntry[],
  todayIso: string,
): number {
  return MOBILE_HEALTH_KINDS.reduce(
    (sum, kind) => sum + trackerStatus(entries, kind, todayIso).todayCount,
    0,
  );
}

/**
 * Starting detail values for a quick-log sheet: kinds that carry a
 * time-of-day start at the current Central time so logging "now" is one
 * tap; everything else starts blank, exactly as on the chart.
 */
export function initialHealthDetails(
  kind: HealthTrackKind,
  now: Date = new Date(),
): Record<string, string> {
  const details: Record<string, string> = {};
  if (HEALTH_KIND_FIELDS[kind].some((field) => field.key === "timeOfDay")) {
    details.timeOfDay = centralNowHhmm(now);
  }
  return details;
}

/** Yesterday's ISO date — used by tests and date stepping, kept tiny. */
export function healthYesterdayIso(todayIso: string): string {
  return shiftIsoDate(todayIso, -1);
}

/** "3 trackers logged today" — a count of facts, never a target. */
export function healthTodaySummary(statuses: readonly TrackerStatus[]): string {
  const logged = statuses.filter((status) => status.state === "today").length;
  if (logged === 0) return "Nothing logged yet today";
  return `${logged} tracker${logged === 1 ? "" : "s"} logged today`;
}
