/**
 * T690 — the clinician monthly packet: one Individual, one month, ready for a
 * doctor or nurse to read, write on and sign.
 *
 * This module decides WHAT the packet says (pdf/monthlyPacketPdf.ts draws it).
 * It adds nothing of its own: every line comes from a record already on the
 * chart. Three rules shape it:
 *   - A part that could not be read is named as unread. It is never "none".
 *   - A dose with no record is not called given or missed.
 *   - Event reports can name other people, so the packet gives the date, type
 *     and follow-up, and leaves the story in the chart.
 *   - Everything printed goes through one cleaner that takes out identity
 *     numbers (see cleaner in emergencySheet.ts): the lists, the names in the
 *     heading, and the MAR grid.
 */
import { addCalendarDays, completedBeforeVisit, formatClock, isAppointmentRemoved, type Appointment } from "./appointments";
import { ageOn, cleaner, diagnosisList, isNoKnownAllergy, type IdentityNumbers } from "./emergencySheet";
import type { GerReport } from "./ger";
import {
  HEALTH_TRACK_KINDS, HEALTH_TRACK_KIND_LABELS, glucoseOutOfRange, healthEntryNeedsAlert, healthTrackTitle, seizureEntryType, vitalsConcerns,
  type HealthTrackEntry, type HealthTrackKind,
} from "./healthTrack";
import { centralTodayIso } from "./menuRecords";
import { MAR_CELL_LABEL, monthDays, prnAfterText, type MarCellStatus, type MarMonth, type MarMonthRow } from "./marMonth";
import type { IndividualProfile } from "./planStack";
import type { ShiftNoteView } from "./shiftNotes";
import type { MedicationOrder, PrnDoseLog } from "./types";

export const NOT_READ = "Could not be read";

export interface PacketPart {
  title: string;
  state: "listed" | "empty" | "unavailable";
  /** What to print when there is nothing to list. */
  empty: string;
  rows: string[][];
}

export interface MonthlyPacketInput {
  /** "YYYY-MM". */
  month: string;
  /** The agency's Central day. */
  today: string;
  individualId: string;
  name: string;
  dateOfBirth: string;
  siteName: string;
  agencyName: string;
  /** Who made the packet. */
  preparedBy: string;
  profile: IndividualProfile;
  /** The other Individuals' filed numbers, so a housemate's never prints here. */
  others?: readonly IdentityNumbers[];
  /** For each part, null means it could not be read just now. */
  mar: MarMonth | null;
  prnDoses: (PrnDoseLog & { medicationName: string })[] | null;
  /** "hidden" when the preparer's role may not read orders. */
  orders: MedicationOrder[] | "hidden" | null;
  health: HealthTrackEntry[] | null;
  appointments: Appointment[] | null;
  events: GerReport[] | null;
  notes: ShiftNoteView[] | null;
  /** Score level id to the words staff see. */
  levelLabels: Record<string, string>;
}

export interface MonthlyPacket {
  month: string;
  name: string;
  legalName: string;
  /** The name staff look for, used for the file. */
  rosterName: string;
  dateOfBirth: string;
  age: number | null;
  siteName: string;
  agencyName: string;
  preparedBy: string;
  /** Said under the title while the month is still running. */
  coverage: string;
  diagnoses: string[];
  allergies: string;
  glance: { label: string; value: string }[];
  medicines: PacketPart;
  missedDoses: PacketPart;
  prn: PacketPart;
  orderChanges: PacketPart;
  health: PacketPart;
  healthCounts: string;
  appointments: PacketPart;
  upcoming: PacketPart;
  events: PacketPart;
  goals: PacketPart;
  notes: PacketPart;
  mar: MarMonth | null;
}

/** Why this month cannot be printed, or "" when it can. */
export function monthlyPacketProblem(month: string, today: string): string {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return "Choose a month first.";
  return month > today.slice(0, 7) ? "That month has not started yet. Choose an earlier month." : "";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const shortDay = (iso: string) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;

/** "Nov 3 to Nov 9, Nov 14": days in a row are said once. */
function dayRuns(days: string[]): string {
  const runs: [string, string][] = [];
  for (const day of days) {
    const last = runs[runs.length - 1];
    if (last && addCalendarDays(last[1], 1) === day) last[1] = day;
    else runs.push([day, day]);
  }
  return runs.map(([a, b]) => (a === b ? shortDay(a) : `${shortDay(a)} to ${shortDay(b)}`)).join(", ");
}

/** Not given, by the words the MAR uses for it. */
const NOT_GIVEN: MarCellStatus[] = ["missed", "refused", "held", "wasted", "on_hold", "loa"];
/** Written many times a day; counted here, and read in the chart. */
const COUNTED_KINDS: HealthTrackKind[] = ["intake", "elimination", "sleep"];
/** The seizure log also holds "no activity" checks; those are not seizures. */
const isNoSeizureCheck = (entry: HealthTrackEntry) => entry.kind === "seizure" && seizureEntryType(entry.details) === "no activity";

const medicineName = (row: Pick<MarMonthRow, "medicationName" | "strength">) => [row.medicationName, row.strength].filter(Boolean).join(" ");
const cellsOf = (row: MarMonthRow, status: MarCellStatus) => row.cells.filter((cell) => cell.status === status);

function concerns(entry: HealthTrackEntry): string {
  const words = entry.kind === "vitals" ? vitalsConcerns(entry.details)
    : entry.kind === "glucose" && glucoseOutOfRange(entry.details) ? ["Out of range"] : [];
  if (entry.flaggedAbnormal) words.push("Staff marked this as not normal");
  return words.join("; ");
}

function allergyLine(profile: IndividualProfile, clean: (value: string) => string): string {
  const active = profile.allergies.filter((row) => row.status === "active" && row.allergen.trim());
  if (!active.length) return "Not recorded. This does not mean there are none.";
  const real = active.filter((row) => !isNoKnownAllergy(row.allergen));
  if (!real.length) return `The chart records "${clean(active[0].allergen)}"`;
  return real.map((row) => clean([row.allergen, row.reaction && `(${row.reaction})`].filter(Boolean).join(" "))).join("; ");
}

export function buildMonthlyPacket(input: MonthlyPacketInput): MonthlyPacket {
  const { month, today, profile } = input;
  const clean = cleaner(profile, input.others);
  const mar = input.mar && {
    ...input.mar, rows: input.mar.rows.map((row) => ({ ...row, medicationName: clean(row.medicationName), strength: clean(row.strength) })),
  };
  const part = <T,>(title: string, empty: string, source: readonly T[] | null, row: (item: T) => string[]): PacketPart => {
    if (source === null) return { title, state: "unavailable", empty: `${NOT_READ} when this packet was made. Check the chart.`, rows: [] };
    return { title, state: source.length ? "listed" : "empty", empty, rows: source.map((item) => row(item).map(clean)) };
  };
  const days = monthDays(month);
  const inMonth = (day: string | null | undefined) => Boolean(day) && day!.slice(0, 7) === month;
  const byDay = <T>(day: (row: T) => string) => (a: T, b: T) => day(a).localeCompare(day(b));

  const scheduled = mar?.rows.filter((row) => row.kind === "scheduled") ?? null;
  const notGiven = scheduled?.flatMap((row) =>
    row.cells.filter((cell) => NOT_GIVEN.includes(cell.status)).map((cell) => ({ day: cell.date, row: [cell.date, medicineName(row), cell.detail] })),
  ).sort(byDay((item) => item.day)) ?? null;
  const unrecorded = scheduled?.filter((row) => row.noRecordCount > 0).map((row) => ({
    row: [dayRuns(cellsOf(row, "no_record").map((cell) => cell.date)), medicineName(row), `No record for the ${formatClock(row.doseTime ?? "")} dose (${row.noRecordCount})`],
  })) ?? null;

  const prn = input.prnDoses?.filter((dose) => inMonth(dose.givenOn)).sort(byDay((dose) => dose.givenAt)) ?? null;
  const health = input.health?.filter((entry) => inMonth(entry.occurredOn) && !entry.voidedAt).sort(byDay((entry) => entry.occurredOn)) ?? null;
  const listedHealth = health?.filter((entry) => !(COUNTED_KINDS.includes(entry.kind) || isNoSeizureCheck(entry)) || healthEntryNeedsAlert(entry)) ?? null;
  const events = input.events?.filter((row) =>
    (row.individualId === input.individualId || row.linkedIndividualIds.includes(input.individualId))
    && (row.status === "submitted" || row.status === "approved") && inMonth(row.eventDate),
  ).sort(byDay((row) => row.eventDate)) ?? null;
  const notes = input.notes?.filter((note) => inMonth(note.noteDate) && !note.deletedAt).sort(byDay((note) => `${note.noteDate}${note.beginTime ?? ""}`)) ?? null;
  const visits = input.appointments?.filter((row) => !isAppointmentRemoved(row)).sort(byDay((row) => `${row.startsOn}${row.startTime}`)) ?? null;
  const seen = visits?.filter((row) => inMonth(row.startsOn)) ?? null;
  const monthEnd = days[days.length - 1];
  const upcoming = visits?.filter((row) => !row.completedAt && row.startsOn > monthEnd && row.startsOn >= today && row.startsOn <= addCalendarDays(today, 90)) ?? null;
  const visitRow = (row: Appointment) => [row.startsOn, [row.consultant, row.specialty].filter(Boolean).join(", "), row.reason];

  const changes = input.orders === "hidden" ? [] : input.orders?.filter((order) => order.status !== "draft" && !order.discardedAt).flatMap((order) => {
    const what = [order.medicationName, order.dose, order.route, order.schedule].filter(Boolean).join(", ");
    const stopped = order.discontinuedAt ? centralTodayIso(new Date(order.discontinuedAt)) : null;
    return [
      ...(inMonth(order.startDate) ? [[order.startDate.slice(0, 10), "Started", what, order.prescriberName]] : []),
      ...(inMonth(stopped) ? [[stopped!, "Stopped", [what, order.discontinueReason].filter(Boolean).join(". Reason: "), order.prescriberName]] : []),
    ];
  }).sort(byDay((row) => row[0])) ?? null;

  const goals = new Map<string, { title: string; levels: Map<string, number> }>();
  for (const score of notes?.flatMap((note) => note.scores) ?? []) {
    const goal = goals.get(score.taskId) ?? { title: score.taskTitle || "Goal", levels: new Map() };
    const level = input.levelLabels[score.levelId] ?? "Scored";
    goal.levels.set(level, (goal.levels.get(level) ?? 0) + 1);
    goals.set(score.taskId, goal);
  }

  const counts = NOT_GIVEN.map((status) => ({ status, n: scheduled?.reduce((sum, row) => sum + cellsOf(row, status).length, 0) ?? 0 })).filter((row) => row.n);
  const total = counts.reduce((sum, row) => sum + row.n, 0);
  const count = (rows: readonly unknown[] | null) => (rows === null ? NOT_READ : String(rows.length));
  const running = month === today.slice(0, 7) && today < monthEnd;
  const listing = { ...part("Doses not given or not recorded", mar?.totals.due ? "Every scheduled dose due this month is recorded as given." : "No scheduled doses were due this month.", notGiven && unrecorded ? [...notGiven, ...unrecorded] : null, (item) => item.row) };

  return {
    month,
    name: clean(profile.goesBy) || clean(input.name),
    legalName: clean(profile.legalName) || clean(input.name),
    rosterName: clean(input.name),
    dateOfBirth: input.dateOfBirth,
    age: ageOn(input.dateOfBirth, today),
    siteName: clean(input.siteName),
    agencyName: clean(input.agencyName),
    preparedBy: clean(input.preparedBy),
    coverage: running ? `Covers the month so far, through ${shortDay(today)}. This month is not finished.` : "",
    diagnoses: diagnosisList(clean(profile.diagnosis)),
    allergies: allergyLine(profile, clean),
    glance: [
      { label: "Scheduled doses given", value: mar ? `${mar.totals.given} of ${mar.totals.due}` : NOT_READ },
      { label: "Doses not given", value: mar ? (total ? `${total} (${counts.map((row) => `${row.n} ${row.status === "loa" ? "away from home" : MAR_CELL_LABEL[row.status].toLowerCase()}`).join(", ")})` : "0") : NOT_READ },
      { label: "Doses with no record", value: mar ? String(mar.totals.noRecord) : NOT_READ },
      { label: "As-needed doses", value: count(prn) },
      { label: "Seizures", value: count(health?.filter((entry) => entry.kind === "seizure" && !isNoSeizureCheck(entry)) ?? null) },
      { label: "Health readings to look at", value: count(health?.filter(healthEntryNeedsAlert) ?? null) },
      { label: "Appointments", value: count(seen) },
      { label: "Event reports", value: count(events) },
      { label: "Shift notes", value: count(notes) },
    ],
    medicines: part("Medicines this month", "No medicines were on the MAR this month.", mar?.rows ?? null, (row) => [
      medicineName(row), row.kind === "prn" ? "As needed" : formatClock(row.doseTime ?? ""),
      row.kind === "prn" ? `Given ${row.givenCount}` : `${row.givenCount} of ${row.dueCount}`,
      row.offMar ? "Stopped" : "",
    ]),
    missedDoses: listing,
    prn: part("As-needed (PRN) doses", "No as-needed doses were recorded this month.", prn, (dose) => [
      dose.givenOn, clean(dose.medicationName), dose.reason, prnAfterText(dose) ?? "Not recorded", dose.givenByName,
    ]),
    orderChanges: part("Medicine changes", input.orders === "hidden" ? "Medicine orders are not open to the person who made this packet." : "No medicine orders started or stopped this month.", changes, (row) => row),
    health: part("Health records", health?.length ? "Only everyday records were written this month." : "No health records were written this month.", listedHealth && HEALTH_TRACK_KINDS.flatMap((kind) => listedHealth.filter((entry) => entry.kind === kind)), (entry) => [
      entry.occurredOn, HEALTH_TRACK_KIND_LABELS[entry.kind], healthTrackTitle(entry.kind, entry.details),
      [concerns(entry), entry.note].filter((words) => words?.trim()).join(". "),
    ]),
    healthCounts: health
      ? [
        ...[["intake", "Meals and fluids"], ["elimination", "Bathroom records"], ["sleep", "Sleep records"]]
          .map(([kind, label]) => [label, health.filter((entry) => entry.kind === kind).length] as const),
        ["Checks with no seizure activity", health.filter(isNoSeizureCheck).length] as const,
      ]
        .filter(([, n]) => n > 0).map(([label, n]) => `${label}: ${n}`).join(". ")
      : "",
    appointments: part("Appointments this month", "No appointments this month.", seen, (row) => [
      ...visitRow(row), completedBeforeVisit(row)
        // T845: signed before the visit's date; the page must not state it as the outcome.
        ? `Marked completed before this date. Check the date. ${row.visitComments.trim() || "No visit notes recorded"}`
        : row.completedAt ? row.visitComments.trim() || "Completed. No visit notes recorded" : row.startsOn > today ? "Coming up" : "Not marked complete",
    ]),
    upcoming: part("Next appointments", "None scheduled in the next 90 days.", upcoming, visitRow),
    events: part("Event reports", "No event reports were sent in for this month.", events, (row) => [
      row.eventDate, row.eventType, row.severity, row.resolutionStatus === "resolved" ? "Follow-up finished" : row.resolutionStatus === "in_progress" ? "Follow-up under way" : "Follow-up not started",
    ]),
    goals: part("Goals", "No goals were scored this month.", notes && [...goals.values()], (goal) => [
      goal.title, String([...goal.levels.values()].reduce((sum, n) => sum + n, 0)), [...goal.levels].map(([level, n]) => `${level} ${n}`).join(", "),
    ]),
    notes: part("Shift notes", "No shift notes were written this month.", notes, (note) => [note.noteDate, note.shift, note.staffName, note.summary]),
    mar,
  };
}
