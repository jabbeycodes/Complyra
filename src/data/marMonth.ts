import { plainText } from "./plainText";
/**
 * The MAR monthly grid — a pure projection of the records the daily MAR
 * already writes. No new storage: every cell is read from
 *
 *  - dose marks (Given / Missed / LOA / On hold / Refused / Held / Wasted),
 *    one per med × day × time (T614: Wasted is an outcome too),
 *  - dose exceptions (Refused / Held / Wasted) recorded against a med on a day. Since
 *    T545 a Refused/Held save writes a mark for the slot AND an exception
 *    (reason, pills); the pair is one event (pairMarksWithExceptions). An
 *    exception with no mark (older records, the chart's inventory card)
 *    still fills the earliest unmarked dose that day,
 *  - PRN dose logs (one per PRN administration),
 *  - prescriber orders, for the days a med was on order.
 *
 * Rows are medication × scheduled dose time (the audit layout of a paper
 * MAR), then one row per PRN medication. Columns are the days of the month.
 * "Not due" vs "No record" for a dose without a mark uses the agency's own
 * dose window (medication.window_after_minutes), never a hard-coded hour.
 */
import { agencyDayMinutes, doseSlotScheduled, type DoseScheduleStart } from "./doseSchedule";
import type {
  MedDoseException,
  MedDoseMark,
  MedInventoryView,
  MedicationOrder,
  PrnDoseLog,
} from "./types";

/**
 * T545: pair each Refused/Held dose mark with the exception row saved with
 * it (same medication, day and kind; in order — earliest dose time with
 * the earliest exception), so one refusal reads once with its reason and
 * is never counted twice. Exceptions left over had no mark: they are the
 * older day-level records, shown and filled as before.
 */
export function pairMarksWithExceptions(
  marks: MedDoseMark[],
  exceptions: MedDoseException[],
): { byMarkId: Map<string, MedDoseException>; unpaired: MedDoseException[] } {
  const byMarkId = new Map<string, MedDoseException>();
  const pool = new Map<string, MedDoseException[]>();
  for (const exception of [...exceptions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const key = `${exception.medicationId}|${exception.occurredOn}|${exception.kind}`;
    const list = pool.get(key) ?? [];
    list.push(exception);
    pool.set(key, list);
  }
  const paired = new Set<string>();
  const exceptionMarks = marks
    .filter(
      (mark) => mark.status === "refused" || mark.status === "held" || mark.status === "wasted",
    )
    .sort((a, b) => a.doseTime.localeCompare(b.doseTime));
  for (const mark of exceptionMarks) {
    const list = pool.get(`${mark.medicationId}|${mark.doseDate.slice(0, 10)}|${mark.status}`);
    const match = list?.shift();
    if (!match) continue;
    byMarkId.set(mark.id, match);
    paired.add(match.id);
  }
  return { byMarkId, unpaired: exceptions.filter((exception) => !paired.has(exception.id)) };
}

export type MarCellStatus =
  | "given"
  | "missed"
  | "loa"
  | "on_hold"
  | "refused"
  | "held"
  | "wasted"
  | "prn"
  /** Before the order started, after it ended, or a day with no PRN dose. */
  | "not_ordered"
  /** A future dose, or today's dose still inside its window. */
  | "not_due"
  /** A dose past its window with nothing recorded. */
  | "no_record";

export interface MarCell {
  /** ISO date of the column. */
  date: string;
  status: MarCellStatus;
  /** Short code printed in the cell (text, never color alone). */
  code: string;
  /** Full sentence for screen readers and the hover title. */
  detail: string;
  /** Initials of who recorded it, when someone did. */
  initials: string;
  late: boolean;
  /** PRN doses given that day (PRN rows only). */
  prnCount: number;
}

export interface MarMonthRow {
  key: string;
  medicationId: string;
  medicationName: string;
  strength: string;
  kind: "scheduled" | "prn";
  /** "HH:MM" for scheduled rows; null for PRN rows. */
  doseTime: string | null;
  /** True when the med is no longer on the MAR (discontinued) but has records this month. */
  offMar: boolean;
  cells: MarCell[];
  /** Doses that were due this month (scheduled rows). */
  dueCount: number;
  givenCount: number;
  /** Doses past their window with nothing recorded. */
  noRecordCount: number;
}

export interface MarMonthStaff {
  initials: string;
  name: string;
}

export interface MarMonth {
  /** "YYYY-MM". */
  month: string;
  days: string[];
  rows: MarMonthRow[];
  staff: MarMonthStaff[];
  totals: {
    due: number;
    given: number;
    missed: number;
    refused: number;
    /** T614: Held / Wasted / On hold / LOA outcomes are counted, not hidden. */
    held: number;
    wasted: number;
    onHold: number;
    loa: number;
    noRecord: number;
    prn: number;
  };
}

/**
 * Issue #100: what happened after a PRN dose. The recorded result leads, then
 * the follow-up note typed when the dose was given, named so nobody takes one for the other.
 */
export function prnAfterText(log: Pick<PrnDoseLog, "result" | "followUp">): string | null {
  const result = log.result?.trim();
  const note = log.followUp?.trim();
  return [result && note ? result.replace(/\.+$/, "") : result, note && `Follow-up note: ${note}`]
    .filter(Boolean)
    .join(". ") || null;
}

/** The month's PRN doses, oldest first. */
export function prnDoseLines(month: string, logs: PrnDoseLog[]): PrnDoseLog[] {
  return logs
    .filter((log) => log.givenOn.startsWith(`${month}-`))
    .sort((a, b) => a.givenAt.localeCompare(b.givenAt));
}

export const MAR_CELL_LABEL: Record<MarCellStatus, string> = {
  given: "Given",
  missed: "Missed",
  loa: "LOA",
  on_hold: "On hold",
  refused: "Refused",
  held: "Held",
  wasted: "Wasted",
  prn: "PRN given",
  not_ordered: "Not on order",
  not_due: "Not due",
  no_record: "No record",
};

/** The printed legend codes. "Not due" and "Not on order" print blank. */
export const MAR_CELL_CODE: Record<MarCellStatus, string> = {
  given: "G",
  missed: "M",
  loa: "L",
  on_hold: "OH",
  refused: "R",
  held: "H",
  wasted: "W",
  prn: "P",
  not_ordered: "",
  not_due: "",
  no_record: "?",
};

/** Legend order on screen and in print. */
export const MAR_LEGEND: MarCellStatus[] = [
  "given",
  "prn",
  "refused",
  "held",
  "wasted",
  "missed",
  "loa",
  "on_hold",
  "no_record",
  "not_due",
];

/**
 * Plain definitions printed under the legend, so "Held" (H) and "On hold"
 * (OH) never read as the same thing (sim 2026-12-21). Industry usage: a
 * hold is a clinical decision for one dose; "on hold" is the order itself
 * paused by the prescriber.
 */
export const MAR_CELL_DEFINITION: Partial<Record<MarCellStatus, string>> = {
  refused: "The person said no to this dose.",
  held: "Staff or the nurse held back this one dose for a reason (for example, a low pulse).",
  wasted: "The dose was prepared but lost — dropped, spat out, or spoiled — and not given.",
  on_hold: "The prescriber has paused this medication; no dose was due.",
  loa: "The person was away from the home (leave of absence).",
  missed: "The dose was not given and should have been.",
};

/** "2026-11" → every ISO date in that month. */
export function monthDays(month: string): string[] {
  const [year, mon] = month.split("-").map(Number);
  const count = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return Array.from({ length: count }, (_, index) =>
    `${month}-${String(index + 1).padStart(2, "0")}`,
  );
}

/** Shift a "YYYY-MM" month by whole months. */
export function shiftMonth(month: string, delta: number): string {
  const [year, mon] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** "November 2026". */
export function monthLabel(month: string): string {
  const [year, mon] = month.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, mon - 1, 15)));
}

/** "Dee Staff" → "DS"; a single name keeps its first two letters. */
export function staffInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function hhmmMinutes(hhmm: string): number {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm.trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : 0;
}

function formatDoseTime(hhmm: string): string {
  const minutes = hhmmMinutes(hhmm);
  const hour24 = Math.floor(minutes / 60);
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minutes % 60).padStart(2, "0")} ${hour24 < 12 ? "AM" : "PM"}`;
}

interface MedInfo extends DoseScheduleStart {
  medicationId: string;
  name: string;
  strength: string;
  kind: "scheduled" | "prn";
  doseTimes: string[];
  offMar: boolean;
  /**
   * The days the med is on order: one span per non-draft order (start date
   * to discontinue day, inclusive). A med discontinued and re-added under
   * the same medication carries both orders, so the re-added order's start
   * date counts (T490). Bounds: null startsOn = no known start, null
   * endsOn = open-ended.
   */
  spans: OrderSpan[];
}

interface OrderSpan {
  startsOn: string | null;
  endsOn: string | null;
}

export interface BuildMarMonthInput {
  month: string;
  inventory: MedInventoryView[];
  marks: MedDoseMark[];
  prnLogs: PrnDoseLog[];
  /** Orders give start / discontinue dates and names of meds since removed. */
  orders?: MedicationOrder[];
  /** Central "today" and the minutes past midnight it is now (Central). */
  todayIso: string;
  nowMinutes: number;
  /** The agency's dose window: minutes after the dose time it may still be recorded. */
  windowAfterMinutes: number;
}

/** Earliest known start for a med with no order on file. */
function inferredStart(view: MedInventoryView, marks: MedDoseMark[]): string | null {
  const dates = [
    ...(view.deliveries ?? []).map((row) => row.countedOn.slice(0, 10)),
    view.deliveredOn ? view.deliveredOn.slice(0, 10) : null,
    ...marks
      .filter((mark) => mark.medicationId === view.medicationId)
      .map((mark) => mark.doseDate),
  ].filter((value): value is string => Boolean(value));
  return dates.sort()[0] ?? null;
}

/**
 * T490: where a med's span starts when no order is in hand. DSP seats
 * cannot read medication_orders (RLS keeps them MAR-only), so the grid
 * receives no orders there. The activated order's start date still reaches
 * every seat: the activation trigger stamps it on the inventory row as
 * first_dose_date (private.med_first_due_dose / firstDueDose), the same
 * value the Day view schedules from. Only when nothing was stamped (meds
 * set up off-order, or activated before T119) does the earliest delivery /
 * mark stand in — keying the span to a delivery counted on the activation
 * day is what hid the first day of a back-dated order on the DSP Month.
 */
function unreadOrderStart(view: MedInventoryView, marks: MedDoseMark[]): string | null {
  if (view.firstDoseDate) return view.firstDoseDate.slice(0, 10);
  return inferredStart(view, marks);
}

function agencyDayOf(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso.slice(0, 10) : agencyDayMinutes(parsed).date;
}

function medInfos(input: BuildMarMonthInput): MedInfo[] {
  const orders = input.orders ?? [];
  const ordersFor = (medicationId: string) =>
    orders
      .filter((order) => order.medicationId === medicationId && order.status !== "draft")
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  const orderFor = (medicationId: string) => ordersFor(medicationId)[0];
  const spansFor = (medicationId: string, fallbackStart: string | null): OrderSpan[] => {
    const list = ordersFor(medicationId);
    if (list.length === 0) return [{ startsOn: fallbackStart, endsOn: null }];
    return list.map((order) => ({
      startsOn: order.startDate?.slice(0, 10) ?? null,
      endsOn: order.discontinuedAt ? agencyDayOf(order.discontinuedAt) : null,
    }));
  };
  const infos = new Map<string, MedInfo>();
  for (const view of input.inventory) {
    const order = orderFor(view.medicationId);
    infos.set(view.medicationId, {
      medicationId: view.medicationId,
      name: view.medicationName,
      strength: view.strength,
      kind: view.kind,
      doseTimes: [...view.doseTimes].sort(),
      offMar: false,
      spans: spansFor(view.medicationId, order ? null : unreadOrderStart(view, input.marks)),
      firstDoseDate: view.firstDoseDate ?? null,
      firstDoseTime: view.firstDoseTime ?? null,
    });
  }
  // Records for a med no longer on the MAR (discontinued) still belong on
  // the month they happened in: rebuild the row from the order and marks.
  const strays = new Set<string>();
  for (const mark of input.marks) if (!infos.has(mark.medicationId)) strays.add(mark.medicationId);
  for (const log of input.prnLogs) if (!infos.has(log.medicationId)) strays.add(log.medicationId);
  for (const medicationId of strays) {
    const order = orderFor(medicationId);
    const markTimes = [
      ...new Set(
        input.marks
          .filter((mark) => mark.medicationId === medicationId)
          .map((mark) => mark.doseTime),
      ),
    ].sort();
    const isPrn = order ? order.isPrn : markTimes.length === 0;
    infos.set(medicationId, {
      medicationId,
      name: order?.medicationName ?? "Medication no longer on the MAR",
      strength: order?.dose ?? "",
      kind: isPrn ? "prn" : "scheduled",
      doseTimes: markTimes,
      offMar: true,
      spans: spansFor(medicationId, null),
    });
  }
  return [...infos.values()].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === "scheduled" ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

function blankCell(date: string, status: MarCellStatus, detail: string): MarCell {
  return {
    date,
    status,
    code: MAR_CELL_CODE[status],
    detail,
    initials: "",
    late: false,
    prnCount: 0,
  };
}

/**
 * Build the month grid. Refusals and holds are recorded against a med on a
 * day (not a dose time), so each one fills the earliest unmarked dose of
 * that med that day; any extra stays in the day's exception list.
 */
export function buildMarMonth(input: BuildMarMonthInput): MarMonth {
  const days = monthDays(input.month);
  const inMonth = (iso: string) => iso.slice(0, 7) === input.month;
  const marks = input.marks.filter((mark) => inMonth(mark.doseDate));
  const prnLogs = input.prnLogs.filter((log) => inMonth(log.givenOn));
  const markByKey = new Map<string, MedDoseMark>();
  for (const mark of marks) {
    markByKey.set(`${mark.medicationId}|${mark.doseDate}|${mark.doseTime}`, mark);
  }
  const monthExceptions = input.inventory.flatMap((view) =>
    (view.doseExceptions ?? []).filter(
      (exception) =>
        inMonth(exception.occurredOn) &&
        (exception.kind === "refused" || exception.kind === "held" || exception.kind === "wasted"),
    ),
  );
  const { byMarkId: markException, unpaired } = pairMarksWithExceptions(marks, monthExceptions);
  const exceptionsByMedDay = new Map<string, MedDoseException[]>();
  for (const exception of unpaired) {
    const key = `${exception.medicationId}|${exception.occurredOn}`;
    const list = exceptionsByMedDay.get(key) ?? [];
    list.push(exception);
    exceptionsByMedDay.set(key, list);
  }

  const staff = new Map<string, string>();
  const noteStaff = (name: string) => {
    const clean = plainText(name).trim();
    if (!clean) return "";
    const initials = staffInitials(clean);
    staff.set(clean, initials);
    return initials;
  };

  const rows: MarMonthRow[] = [];
  for (const med of medInfos({ ...input, marks, prnLogs })) {
    const onOrder = (date: string) =>
      med.spans.some(
        (span) => (!span.startsOn || date >= span.startsOn) && (!span.endsOn || date <= span.endsOn),
      );

    if (med.kind === "prn") {
      const cells = days.map((date) => {
        const given = prnLogs
          .filter((log) => log.medicationId === med.medicationId && log.givenOn === date)
          .sort((a, b) => a.givenAt.localeCompare(b.givenAt));
        if (given.length === 0) return blankCell(date, "not_ordered", "No PRN dose");
        const initials = [...new Set(given.map((log) => noteStaff(log.givenByName)))]
          .filter(Boolean)
          .join(" ");
        const detail = given
          .map((log) => `PRN given by ${log.givenByName || "staff"}: ${log.reason}. ${log.result?.trim() ? `Result: ${log.result.trim()}` : "Result: not recorded"}`)
          .join("; ");
        return {
          date,
          status: "prn" as const,
          code: given.length > 1 ? `P×${given.length}` : "P",
          detail,
          initials,
          late: false,
          prnCount: given.length,
        };
      });
      if (med.offMar && cells.every((cell) => cell.prnCount === 0)) continue;
      rows.push({
        key: `${med.medicationId}|prn`,
        medicationId: med.medicationId,
        medicationName: med.name,
        strength: med.strength,
        kind: "prn",
        doseTime: null,
        offMar: med.offMar,
        cells,
        dueCount: 0,
        givenCount: cells.reduce((sum, cell) => sum + cell.prnCount, 0),
        noRecordCount: 0,
      });
      continue;
    }

    // Scheduled: hand each day's refusals/holds to the earliest unmarked doses.
    const exceptionFill = new Map<string, MedDoseException>();
    for (const date of days) {
      const pending = [...(exceptionsByMedDay.get(`${med.medicationId}|${date}`) ?? [])].sort(
        (a, b) => a.createdAt.localeCompare(b.createdAt),
      );
      for (const doseTime of med.doseTimes) {
        if (pending.length === 0) break;
        if (markByKey.has(`${med.medicationId}|${date}|${doseTime}`)) continue;
        if (!doseSlotScheduled(med, date, doseTime)) continue;
        exceptionFill.set(`${date}|${doseTime}`, pending.shift()!);
      }
    }

    for (const doseTime of med.doseTimes) {
      let due = 0;
      let given = 0;
      let noRecord = 0;
      const cells = days.map((date): MarCell => {
        const mark = markByKey.get(`${med.medicationId}|${date}|${doseTime}`);
        const timeText = formatDoseTime(doseTime);
        if (mark) {
          due += 1;
          if (mark.status === "given") given += 1;
          const initials = noteStaff(mark.markedByName);
          const late = Boolean(mark.late);
          const paired = markException.get(mark.id);
          return {
            date,
            status: mark.status,
            code: MAR_CELL_CODE[mark.status],
            detail: `${MAR_CELL_LABEL[mark.status]} at ${timeText} by ${
              mark.markedByName || "staff"
            }${paired ? ` · ${paired.reason}` : ""}${
              late ? ` · Late${mark.lateReason ? `: ${mark.lateReason}` : ""}` : ""
            }`,
            initials,
            late,
            prnCount: 0,
          };
        }
        const exception = exceptionFill.get(`${date}|${doseTime}`);
        if (exception) {
          due += 1;
          const kind: MarCellStatus = exception.kind;
          return {
            date,
            status: kind,
            code: MAR_CELL_CODE[kind],
            detail: `${MAR_CELL_LABEL[kind]} · ${exception.reason}`,
            initials: "",
            late: false,
            prnCount: 0,
          };
        }
        if (!onOrder(date)) return blankCell(date, "not_ordered", "Not on order this day");
        // T119: a slot before the activated order's first dose was never owed.
        if (!doseSlotScheduled(med, date, doseTime)) {
          return blankCell(date, "not_ordered", `Before the first scheduled dose · ${timeText}`);
        }
        const future =
          date > input.todayIso ||
          (date === input.todayIso &&
            input.nowMinutes <= hhmmMinutes(doseTime) + input.windowAfterMinutes);
        if (future) return blankCell(date, "not_due", `Not due yet · ${timeText}`);
        due += 1;
        noRecord += 1;
        return blankCell(date, "no_record", `No record for the ${timeText} dose`);
      });
      if (med.offMar && cells.every((cell) => cell.status === "not_ordered" || cell.status === "not_due")) {
        continue;
      }
      rows.push({
        key: `${med.medicationId}|${doseTime}`,
        medicationId: med.medicationId,
        medicationName: med.name,
        strength: med.strength,
        kind: "scheduled",
        doseTime,
        offMar: med.offMar,
        cells,
        dueCount: due,
        givenCount: given,
        noRecordCount: noRecord,
      });
    }
  }

  const count = (status: MarCellStatus) =>
    rows.reduce((sum, row) => sum + row.cells.filter((cell) => cell.status === status).length, 0);
  return {
    month: input.month,
    days,
    rows,
    staff: [...staff.entries()]
      .map(([name, initials]) => ({ name, initials }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    totals: {
      due: rows.reduce((sum, row) => sum + row.dueCount, 0),
      given: rows.reduce((sum, row) => sum + (row.kind === "scheduled" ? row.givenCount : 0), 0),
      missed: count("missed"),
      refused: count("refused"),
      held: count("held"),
      wasted: count("wasted"),
      onHold: count("on_hold"),
      loa: count("loa"),
      noRecord: count("no_record"),
      prn: rows.reduce((sum, row) => sum + (row.kind === "prn" ? row.givenCount : 0), 0),
    },
  };
}
