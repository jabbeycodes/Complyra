/**
 * Issue #96 — pure aggregation logic for the monthly shift notes report.
 *
 * All functions here are side-effect free so the report math (day-grid
 * bucketing, staff initials, signature log, CSV) is unit-testable without
 * the API layer.
 *
 * Wording: "Individual/Individuals" only — never client/patient, never T-Log.
 */

import { centralTodayIso } from "../../data/menuRecords";
import { canConfigureIspTasks } from "../../data/permissions";
import { levelsForTask } from "../../data/ispConfiguration";
import {
  type IspProgramView,
  type IspScoringMethod,
  type ShiftNoteView,
} from "../../data/shiftNotes";
import { csvCell } from "../../domain";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** "2026-09-17" -> "2026-09". */
export function monthKeyOf(dateStr: string): string {
  return dateStr.slice(0, 7);
}

export function isValidMonthKey(monthKey: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey);
}

export function monthStartOf(monthKey: string): string {
  return `${monthKey}-01`;
}

export function monthEndOf(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${monthKey}-${String(lastDay).padStart(2, "0")}`;
}

export function daysInMonth(monthKey: string): number {
  return Number(monthEndOf(monthKey).slice(8, 10));
}

/** "2026-09" -> "September 2026". */
export function monthDisplayLabel(monthKey: string): string {
  const [year, month] = monthKey.split("-").map(Number);
  return `${MONTH_NAMES[month - 1] ?? ""} ${year}`;
}

/**
 * The ISP program the monthly report covers: the latest approved program for
 * the Individual whose effective range covers the selected month (not
 * necessarily "today", so past months report against the program that was
 * active then). Draft programs are never returned.
 */
export function reportProgramForMonth(
  programs: IspProgramView[],
  individualId: string,
  monthKey: string,
): IspProgramView | null {
  const start = monthStartOf(monthKey);
  const end = monthEndOf(monthKey);
  const candidates = programs.filter(
    (program) =>
      program.individualId === individualId &&
      program.status === "approved" &&
      program.effectiveOn.slice(0, 10) <= end &&
      program.expiresOn.slice(0, 10) >= start,
  );
  candidates.sort((a, b) => b.approvedAt.localeCompare(a.approvedAt));
  return candidates[0] ?? null;
}

export interface ReportObjective {
  id: string;
  title: string;
  instructions: string;
  /** The plan this objective is in. */
  planName: string;
  scaleName: string;
  /** False for a scale with no Yes, such as levels of help: a share of Yes means nothing there. */
  hasYes: boolean;
  /** The days of the month this objective could be scored on, both included; from > to when none. */
  from: string;
  to: string;
}

export interface MonthPlans {
  /** The plan the summary is filed under. Null when no plan covered the month. */
  main: IspProgramView | null;
  /** Every plan the month's notes were written on, and the main one, oldest first. */
  plans: IspProgramView[];
  objectives: ReportObjective[];
  /** Notes on a plan this reader cannot open (staff see only the approved one). */
  hiddenNotes: number;
}

const centralDay = (iso: string) => (iso ? centralTodayIso(new Date(iso)) : "");
const dayBefore = (day: string) =>
  new Date(Date.parse(`${day}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

/**
 * The plans and objectives a month's report covers. A plan replaced part-way
 * through the month still has that month's earlier scores, so its objectives
 * are listed too instead of the scores dropping out.
 */
export function plansForMonth(
  programs: IspProgramView[],
  scoringMethods: IspScoringMethod[],
  individualId: string,
  monthKey: string,
  notes: ShiftNoteView[],
  today: string = centralTodayIso(),
): MonthPlans {
  const mine = programs.filter(
    (program) => program.individualId === individualId && (program.status === "approved" || program.status === "superseded"),
  );
  const noted = new Set(notes.map((note) => note.programId));
  const covering = mine
    .filter((program) => program.effectiveOn.slice(0, 10) <= monthEndOf(monthKey) && program.expiresOn.slice(0, 10) >= monthStartOf(monthKey))
    .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt));
  const main =
    reportProgramForMonth(mine, individualId, monthKey) ??
    covering.find((program) => noted.has(program.id)) ??
    covering[0] ??
    mine.find((program) => noted.has(program.id)) ??
    null;
  const plans = mine
    .filter((program) => program === main || noted.has(program.id))
    .sort((a, b) => a.approvedAt.localeCompare(b.approvedAt));
  const objectives = plans.flatMap((program, index) => {
    const replacedOn = program.status === "superseded" && plans[index + 1] ? centralDay(plans[index + 1].approvedAt) : "";
    const ends = [monthEndOf(monthKey), program.expiresOn.slice(0, 10), today];
    if (replacedOn) ends.push(dayBefore(replacedOn));
    const from = [monthStartOf(monthKey), program.effectiveOn.slice(0, 10)].sort()[1];
    const to = ends.sort()[0];
    const methods = program.scoringMethod ? [program.scoringMethod, ...scoringMethods] : scoringMethods;
    return program.tasks.map((task) => {
      const levels = levelsForTask(task, program, methods);
      return {
        id: task.id,
        title: task.title,
        instructions: task.instructions,
        planName: program.name,
        scaleName:
          methods.find((method) => method.levels.some((level) => level.id === levels[0]?.id))?.name ?? "",
        hasYes: levels.some((level) => scoreBucketForLevelCaption(level.caption) === "yes"),
        from,
        to,
      };
    });
  });
  const known = new Set(plans.map((program) => program.id));
  return { main, plans, objectives, hiddenNotes: notes.filter((note) => !known.has(note.programId)).length };
}

/** Every level a score in these plans could have used, across all scales. */
export function reportLevels(plans: IspProgramView[], scoringMethods: IspScoringMethod[]): ReportLevel[] {
  const methods = [...plans.flatMap((plan) => (plan.scoringMethod ? [plan.scoringMethod] : [])), ...scoringMethods];
  return [...new Map(methods.flatMap((method) => method.levels).map((level) => [level.id, level])).values()];
}

/** Shift notes (non-deleted) whose note date falls in the given month. */
export function notesInMonth(notes: ShiftNoteView[], monthKey: string): ShiftNoteView[] {
  return notes.filter(
    (note) => !note.deletedAt && monthKeyOf(note.noteDate) === monthKey,
  );
}

/**
 * Bucket notes by day-of-month. Each day's notes are sorted by shift then
 * creation time so the grid is stable.
 */
export function bucketNotesByDay(notes: ShiftNoteView[]): Map<number, ShiftNoteView[]> {
  const buckets = new Map<number, ShiftNoteView[]>();
  for (const note of notes) {
    const day = Number(note.noteDate.slice(8, 10));
    if (!Number.isFinite(day) || day < 1) continue;
    const list = buckets.get(day) ?? [];
    list.push(note);
    buckets.set(day, list);
  }
  for (const list of buckets.values()) {
    list.sort(
      (a, b) => a.shift.localeCompare(b.shift) || a.createdAt.localeCompare(b.createdAt),
    );
  }
  return buckets;
}

/** "Jean Masumbuko" -> "JM"; "Sam" -> "SA"; "" -> "". */
export function initialsForName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export interface SignatureEntry {
  staffUserId: string;
  name: string;
  initials: string;
  title: string;
}

/**
 * Every staff member who recorded notes in the set, deduplicated, sorted by
 * name. Titles come from the agency staff directory when available.
 */
export function collectSignatureLog(
  notes: ShiftNoteView[],
  staffTitleByUserId?: Map<string, string>,
): SignatureEntry[] {
  const byUser = new Map<string, SignatureEntry>();
  for (const note of notes) {
    if (!byUser.has(note.staffUserId)) {
      byUser.set(note.staffUserId, {
        staffUserId: note.staffUserId,
        name: note.staffName || "Staff member",
        initials: initialsForName(note.staffName),
        title: staffTitleByUserId?.get(note.staffUserId) ?? "",
      });
    }
  }
  const log = [...byUser.values()].sort((a, b) => a.name.localeCompare(b.name));
  // Two people with the same initials are numbered, so a cell still says who.
  const sharing = new Map<string, SignatureEntry[]>();
  for (const entry of log) sharing.set(entry.initials, [...(sharing.get(entry.initials) ?? []), entry]);
  for (const entries of sharing.values()) {
    if (entries.length > 1) entries.forEach((entry, index) => { entry.initials += index + 1; });
  }
  return log;
}

/** Cell text for one task on one day: "Y · JM" entries stacked per note. */
export function dayCellEntries(
  taskId: string,
  dayNotes: ShiftNoteView[],
  shortLabelByLevelId: Map<string, string>,
  signatures: SignatureEntry[] = [],
): string[] {
  const entries: string[] = [];
  for (const note of dayNotes) {
    for (const score of note.scores) {
      if (score.taskId !== taskId) continue;
      const label = shortLabelByLevelId.get(score.levelId) ?? "?";
      const initials =
        signatures.find((entry) => entry.staffUserId === note.staffUserId)?.initials ?? initialsForName(note.staffName);
      entries.push(`${label} · ${initials}`);
    }
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* Monthly score summary (founder request): Yes/No count clarity for    */
/* the whole month plus a per-week breakdown, per objective. Therap's   */
/* report has no summary at all — just the raw grid. This section is    */
/* the clearer figures-first view: exact counts, percentages, and days  */
/* with no data shown as unscored rather than silently dropped.         */
/* Refused and N/A scores are reported as separate counts, never folded */
/* into Yes/No.                                                         */
/* ------------------------------------------------------------------ */

/**
 * The chart bucket a score level falls into. Scoring levels are
 * agency-defined, so this maps by caption: anything not recognizably
 * Yes/No/Refused (e.g. "N/A", "Not applicable", custom levels) lands in
 * "other" so nothing is hidden.
 */
export type ScoreBucket = "yes" | "no" | "refused" | "other";

export function scoreBucketForLevelCaption(caption: string): ScoreBucket {
  const text = caption.trim().toLowerCase();
  if (text === "yes") return "yes";
  if (text === "no") return "no";
  if (text === "refused") return "refused";
  return "other";
}

/**
 * Week of the month, 1–5, as plain 7-day chunks: days 1–7 → week 1,
 * 8–14 → week 2, 15–21 → week 3, 22–28 → week 4, 29–end → week 5.
 * Simple and unambiguous on a printed report.
 */
export function weekOfMonthIndex(day: number): number {
  return Math.min(5, Math.max(1, Math.ceil(day / 7)));
}

/**
 * Day-range label for a week, e.g. "1–7". Returns "" when the week has no
 * days in the month (week 5 of February); the UI skips those rows.
 */
export function weekDayRangeLabel(monthKey: string, week: number): string {
  const days = daysInMonth(monthKey);
  const start = (week - 1) * 7 + 1;
  if (start > days) return "";
  return `${start}–${Math.min(week * 7, days)}`;
}

export interface TaskScoreRef {
  id: string;
  title: string;
  hasYes?: boolean;
  from?: string;
  to?: string;
}

export interface ScoreBucketCounts {
  yes: number;
  no: number;
  refused: number;
  other: number;
  /** What "other" is made of, e.g. "Full assist 3, Partial assist 2". */
  otherDetail?: string;
}

export interface ObjectiveWeekBreakdown extends ScoreBucketCounts {
  /** 1–5. */
  week: number;
  /** e.g. "1–7". */
  dayRange: string;
}

export interface ObjectiveScoreSummary {
  taskId: string;
  taskTitle: string;
  taskNumber: number;
  /** Month-wide score counts. */
  yes: number;
  no: number;
  refused: number;
  other: number;
  /** Days of the month with at least one score recorded for this objective. */
  daysScored: number;
  /** Days of the month with no score for this objective (never hidden). */
  daysUnscored: number;
  /** Rounded 0–100 Yes share of all scored attempts; 0 when nothing scored. */
  yesPercent: number;
  /** False when the scale has no Yes level. */
  hasYes?: boolean;
  /** Weeks 1–5. */
  weeks: ObjectiveWeekBreakdown[];
}

/** The Yes share as shown: a dash when nothing was scored or the scale has no Yes. */
export function yesShare(
  objective: ScoreBucketCounts & { yesPercent: number; hasYes?: boolean },
): string {
  const scored = objective.yes + objective.no + objective.refused + objective.other;
  return scored === 0 || objective.hasYes === false ? "—" : `${objective.yesPercent}%`;
}

/** The "Other" cell: how many, and of what. */
export function otherCell(counts: ScoreBucketCounts): string {
  return counts.otherDetail ? `${counts.other} (${counts.otherDetail})` : String(counts.other);
}

function detailOf(captions: string[]): { otherDetail?: string } {
  if (captions.length === 0) return {};
  const counts = new Map<string, number>();
  for (const caption of captions) counts.set(caption, (counts.get(caption) ?? 0) + 1);
  return { otherDetail: [...counts].map(([caption, count]) => `${caption} ${count}`).join(", ") };
}

/**
 * Per-objective monthly score summary: month totals plus a per-week
 * breakdown of Yes/No/Refused/N/A counts. Pass notes already filtered to
 * the month (notesInMonth). Scores for tasks not in `tasks` are ignored;
 * deleted notes are skipped.
 */
export function buildObjectiveScoreSummary(
  notes: ShiftNoteView[],
  tasks: TaskScoreRef[],
  levelCaptionById: Map<string, string>,
  monthKey: string,
): ObjectiveScoreSummary[] {
  const indexByTaskId = new Map(tasks.map((task, index) => [task.id, index]));
  const perTask: Array<{
    weeks: ScoreBucketCounts[];
    others: string[][];
    days: Set<number>;
  }> = tasks.map(() => ({
    weeks: Array.from({ length: 5 }, () => ({ yes: 0, no: 0, refused: 0, other: 0 })),
    others: Array.from({ length: 5 }, () => []),
    days: new Set<number>(),
  }));
  for (const note of notes) {
    if (note.deletedAt) continue;
    const day = Number(note.noteDate.slice(8, 10));
    if (!Number.isFinite(day) || day < 1) continue;
    const week = weekOfMonthIndex(day) - 1;
    for (const score of note.scores) {
      const taskIndex = indexByTaskId.get(score.taskId);
      if (taskIndex === undefined) continue;
      const caption = levelCaptionById.get(score.levelId) ?? "";
      const bucket = scoreBucketForLevelCaption(caption);
      if (bucket === "other") perTask[taskIndex].others[week].push(caption || "Scored");
      perTask[taskIndex].weeks[week][bucket] += 1;
      perTask[taskIndex].days.add(day);
    }
  }
  return tasks.map((task, index) => {
    const weeks = perTask[index].weeks.map((counts, weekIndex) => ({
      ...counts,
      ...detailOf(perTask[index].others[weekIndex]),
      week: weekIndex + 1,
      dayRange: weekDayRangeLabel(monthKey, weekIndex + 1),
    }));
    const yes = weeks.reduce((sum, w) => sum + w.yes, 0);
    const no = weeks.reduce((sum, w) => sum + w.no, 0);
    const refused = weeks.reduce((sum, w) => sum + w.refused, 0);
    const other = weeks.reduce((sum, w) => sum + w.other, 0);
    const scored = yes + no + refused + other;
    const days = perTask[index].days;
    const daysScored = days.size;
    // Only days that could have been scored: not those still to come, nor those outside the plan.
    const from = task.from ?? monthStartOf(monthKey);
    const to = task.to ?? monthEndOf(monthKey);
    let daysUnscored = 0;
    for (let day = 1; day <= daysInMonth(monthKey); day += 1) {
      const iso = `${monthKey}-${String(day).padStart(2, "0")}`;
      if (iso >= from && iso <= to && !days.has(day)) daysUnscored += 1;
    }
    return {
      taskId: task.id,
      taskTitle: task.title,
      taskNumber: index + 1,
      yes,
      no,
      refused,
      other,
      ...detailOf(perTask[index].others.flat()),
      ...(task.hasYes === undefined ? {} : { hasYes: task.hasYes }),
      daysScored,
      daysUnscored,
      yesPercent: scored === 0 ? 0 : Math.round((yes / scored) * 100),
      weeks,
    };
  });
}

export interface ReportLevel {
  id: string;
  caption: string;
  shortLabel: string;
}

/**
 * Raw month's notes as CSV: one row per task score so every data point is
 * preserved. Column order is stable for case-manager handoffs.
 *
 * Pass `scoreSummary` to append the monthly score summary (per-objective
 * month totals plus weekly Yes/No breakdowns) after the raw rows.
 */
export function buildNotesCsv(
  notes: ShiftNoteView[],
  programName: string,
  levels: ReportLevel[],
  scoreSummary?: ObjectiveScoreSummary[],
): string {
  const captionById = new Map(levels.map((level) => [level.id, level.caption]));
  const shortById = new Map(levels.map((level) => [level.id, level.shortLabel]));
  const header = [
    "Program",
    "Date",
    "Shift",
    "Staff",
    "Task",
    "Score",
    "Score short",
    "Score comment",
    "Shift summary",
    "Time spent (min)",
  ];
  const rows: string[][] = [header];
  const sorted = [...notes].sort(
    (a, b) => a.noteDate.localeCompare(b.noteDate) || a.createdAt.localeCompare(b.createdAt),
  );
  for (const note of sorted) {
    if (note.scores.length === 0) {
      rows.push([
        note.programName || programName,
        note.noteDate,
        note.shift,
        note.staffName,
        "",
        "",
        "",
        "",
        note.summary,
        note.timeSpentMinutes === null ? "" : String(note.timeSpentMinutes),
      ]);
      continue;
    }
    for (const score of note.scores) {
      rows.push([
        note.programName || programName,
        note.noteDate,
        note.shift,
        note.staffName,
        score.taskTitle,
        captionById.get(score.levelId) ?? score.levelId,
        shortById.get(score.levelId) ?? "",
        score.comment,
        note.summary,
        note.timeSpentMinutes === null ? "" : String(note.timeSpentMinutes),
      ]);
    }
  }
  return (
    rows.map((row) => row.map((cell) => csvCell(cell)).join(",")).join("\r\n") +
    "\r\n" +
    (scoreSummary
      ? buildMonthlyScoreSummaryCsvRows(scoreSummary)
          .map((row) => row.map((cell) => csvCell(cell)).join(","))
          .join("\r\n") + "\r\n"
      : "")
  );
}

/**
 * The monthly score summary as CSV rows, appended after the raw-notes
 * rows: per-objective month totals, then the per-week Yes/No breakdown.
 * One CSV download keeps everything together.
 */
export function buildMonthlyScoreSummaryCsvRows(
  summary: ObjectiveScoreSummary[],
): string[][] {
  const rows: string[][] = [
    [],
    ["Monthly score summary"],
    [
      "Objective",
      "Yes (month)",
      "No (month)",
      "Refused",
      "N/A or other",
      "Days scored",
      "Days without scores",
      "Yes %",
    ],
  ];
  for (const objective of summary) {
    rows.push([
      `${objective.taskNumber}. ${objective.taskTitle}`,
      String(objective.yes),
      String(objective.no),
      String(objective.refused),
      otherCell(objective),
      String(objective.daysScored),
      String(objective.daysUnscored),
      yesShare(objective),
    ]);
  }
  rows.push([]);
  rows.push(["Weekly breakdown"]);
  rows.push(["Objective", "Week", "Days", "Yes", "No", "Refused", "N/A or other"]);
  for (const objective of summary) {
    for (const week of objective.weeks) {
      if (!week.dayRange) continue;
      rows.push([
        `${objective.taskNumber}. ${objective.taskTitle}`,
        `Week ${week.week}`,
        week.dayRange,
        String(week.yes),
        String(week.no),
        String(week.refused),
        otherCell(week),
      ]);
    }
  }
  return rows;
}

/** Writing/signing the monthly summary is gated to PMs and administrators. */
export function canWriteMonthlySummary(roleKey: string): boolean {
  return canConfigureIspTasks(roleKey);
}

export function canSignMonthlySummary(
  roleKey: string,
  signedAt: string,
): boolean {
  return canWriteMonthlySummary(roleKey) && signedAt === "";
}

export function canReopenMonthlySummary(
  roleKey: string,
  signedAt: string,
): boolean {
  return canWriteMonthlySummary(roleKey) && signedAt !== "";
}

