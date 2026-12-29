/**
 * What an ISP plan says about itself on the ISP data screens: the goal each
 * task belongs to, the plan's dates, and where today's entry stands.
 *
 * Nothing here is stored. A task built from a PCSP already carries the
 * outcome, protocol or behavior it came from (groupTitle); a hand-made plan
 * carries one goal for all its tasks (goalService). Today's state uses the
 * house's own shift clock, the agency's note grace and alone time, the same
 * inputs the missing-note list uses, so the two never disagree on the hour.
 */
import {
  aloneIntervalsInBlock,
  applicableAloneWindows,
  blockForShiftLabel,
  formatClock,
  hhmmToMinutes,
  SHIFT_BLOCK_ORDER,
  staffedRemainder,
  zonedWallTimeMs,
  type ShiftBlockDef,
  type ShiftBlockId,
} from "./dueItems";
import { addDaysIso, weekOfSundayIso } from "./hmChecklist";
import type { IspTaskSection } from "./ispConfiguration";
import { centralTodayIso } from "./menuRecords";
import { canConfigureIspData, canConfigureIspTasks } from "./permissions";
import type { IspProgram, IspProgramTask, IspProgramView, ShiftNoteView } from "./shiftNotes";
import type { AloneTimeWindow } from "./types";

const CENTRAL = "America/Chicago";

/* ---------------------------------------------------------------- goals */

export interface TaskGoal {
  label: string;
  text: string;
}

const BASIS_LABELS: Record<IspTaskSection, string> = {
  outcome: "Goal",
  protocol: "Protocol",
  behavior: "Behavior",
  standing_order: "Order",
};

type GoalProgram = Pick<IspProgram, "goalService" | "sourceUploadId">;

/**
 * What the task works toward, or null when nothing is recorded. A PCSP
 * plan's goalService is only the generated list of its outcomes
 * (configurationGoalSummary), so it never stands in for a missing link.
 */
export function taskGoal(
  task: Pick<IspProgramTask, "section" | "groupTitle">,
  program: GoalProgram,
): TaskGoal | null {
  const group = task.groupTitle?.trim();
  if (group) return { label: BASIS_LABELS[task.section ?? "outcome"], text: group };
  const goal = program.goalService?.trim();
  return goal && !program.sourceUploadId ? { label: "Plan goal", text: goal } : null;
}

export interface PlanGoalGroup {
  goal: TaskGoal | null;
  tasks: IspProgramTask[];
}

/** The plan's tasks under what they work toward; tasks with no goal last. */
export function planGoalGroups(program: GoalProgram & Pick<IspProgramView, "tasks">): PlanGoalGroup[] {
  const groups = new Map<string, PlanGoalGroup>();
  for (const task of [...program.tasks].sort((a, b) => a.sortOrder - b.sortOrder)) {
    const goal = taskGoal(task, program);
    const key = goal ? `${goal.label}:${goal.text}` : "";
    const group = groups.get(key) ?? { goal, tasks: [] };
    group.tasks.push(task);
    groups.set(key, group);
  }
  const all = [...groups.values()];
  return [...all.filter((group) => group.goal), ...all.filter((group) => !group.goal)];
}

/** Mirrors the save each kind of plan goes through, so the offer is never refused. */
export function canAddPlanGoal(
  program: Pick<IspProgram, "sourceUploadId">,
  session: Parameters<typeof canConfigureIspData>[0],
): boolean {
  return program.sourceUploadId ? canConfigureIspData(session) : canConfigureIspTasks(session.roleKey);
}

/** The chart section where this plan's goal is written. */
export function planGoalSectionId(program: Pick<IspProgram, "sourceUploadId">): string {
  return program.sourceUploadId ? "chart-isp-data" : "chart-isp-tasks";
}

/* ---------------------------------------------------------------- dates */

const planDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

/** "Dec 1, 2026". A plan can cross a year end, so its dates always say which. */
export function formatPlanDate(iso: string): string {
  const day = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(day.getTime()) ? iso : planDate.format(day);
}

export function planPeriodText(program: Pick<IspProgram, "effectiveOn" | "expiresOn">): string {
  return `${formatPlanDate(program.effectiveOn)} – ${formatPlanDate(program.expiresOn)}`;
}

/* ---------------------------------------------------------------- today */

export type PlanDayState = "recorded" | "not_due" | "due" | "unscheduled";

export interface PlanDayRow {
  id: string;
  label: string;
  state: PlanDayState;
  text: string;
}

export interface PlanDay {
  state: PlanDayState;
  /** One line for a list row. */
  summary: string;
  rows: PlanDayRow[];
}

export interface PlanDayInput {
  program: IspProgramView;
  notes: ShiftNoteView[];
  now: Date;
  /** The house's shift clock. */
  blocks: Record<ShiftBlockId, ShiftBlockDef>;
  /** Minutes after a shift ends before its note counts as missing. */
  graceMinutes: number;
  /** False when the house is not staffed around the clock. */
  staffed24h: boolean;
  aloneTime: AloneTimeWindow[];
}

/**
 * How often the plan asks for an entry. A PCSP plan is always stored as "per
 * shift" and its tasks hold the real frequency; a hand-made plan is the
 * reverse (its tasks only carry the column default).
 */
function planCadence(program: IspProgramView): "per_shift" | "daily" | "weekly" | "custom" {
  if (program.sourceUploadId && program.tasks.length > 0) {
    const asked = new Set(program.tasks.map((task) => task.frequency ?? "per_shift"));
    return asked.has("per_shift") ? "per_shift" : asked.has("daily") ? "daily" : "weekly";
  }
  if (program.schedule === "per_day") return "daily";
  return program.schedule;
}

function noteBlock(note: ShiftNoteView, blocks: PlanDayInput["blocks"]): ShiftBlockId | null {
  const named = blockForShiftLabel(note.shift);
  if (named || !note.beginTime) return named;
  const begin = hhmmToMinutes(note.beginTime);
  return (
    SHIFT_BLOCK_ORDER.find((id) =>
      [begin, begin + 1440].some((minute) => minute >= blocks[id].startMin && minute < blocks[id].endMin),
    ) ?? null
  );
}

function recordedText(notes: ShiftNoteView[], program: IspProgramView): string {
  const fullest = notes.reduce((best, note) => (note.scores.length > best.scores.length ? note : best));
  const total = program.tasks.length;
  return `Recorded by ${fullest.staffName}, ${fullest.scores.length} of ${total} task${total === 1 ? "" : "s"} scored`;
}

/** Where today's entry stands, or null when the plan is not active today. */
export function planDay(input: PlanDayInput): PlanDay | null {
  const { program, now, blocks } = input;
  const today = centralTodayIso(now);
  if (
    program.status !== "approved" ||
    today < program.effectiveOn.slice(0, 10) ||
    today > program.expiresOn.slice(0, 10)
  ) {
    return null;
  }
  const notes = input.notes.filter((note) => note.programId === program.id);
  const todays = notes.filter((note) => note.noteDate.slice(0, 10) === today);
  const one = (label: string, state: PlanDayState, text: string): PlanDay => ({
    state,
    summary: text,
    rows: [{ id: "today", label, state, text }],
  });
  const cadence = planCadence(program);

  if (cadence === "weekly") {
    const weekStart = weekOfSundayIso(today);
    const weekEnd = addDaysIso(weekStart, 6);
    const week = notes.filter((note) => note.noteDate >= weekStart && note.noteDate.slice(0, 10) <= today);
    if (week.length > 0) {
      return one("This week", "recorded", `${recordedText(week, program)} on ${formatPlanDate(week[0].noteDate)}`);
    }
    return today === weekEnd
      ? one("This week", "due", "Due today, not recorded yet")
      : one("This week", "not_due", `Not due yet. Due by ${formatPlanDate(weekEnd)}`);
  }

  if (cadence === "daily") {
    if (todays.length > 0) return one("Today", "recorded", recordedText(todays, program));
    const opens = blocks.day.startMin;
    return now.getTime() < zonedWallTimeMs(today, opens, CENTRAL)
      ? one("Today", "not_due", `Not due yet. The day starts at ${formatClock(opens)}`)
      : one("Today", "due", "Due today, not recorded yet");
  }

  if (cadence === "custom" || !input.staffed24h) {
    if (todays.length > 0) return one("Today", "recorded", recordedText(todays, program));
    const comment = program.scheduleComment?.trim();
    return one(
      "Today",
      "unscheduled",
      cadence === "custom"
        ? `No entry today. This plan sets its own schedule${comment ? `: ${comment}` : "."}`
        : "No entry today. This home is not staffed around the clock. Check the schedule to see who is working.",
    );
  }

  const windows = applicableAloneWindows(input.aloneTime, program.individualId, today);
  const rows = SHIFT_BLOCK_ORDER.flatMap((id): PlanDayRow[] => {
    const block = blocks[id];
    const recorded = todays.filter((note) => noteBlock(note, blocks) === id);
    if (recorded.length > 0) {
      return [{ id, label: block.label, state: "recorded", text: recordedText(recorded, program) }];
    }
    const alone = aloneIntervalsInBlock(windows, block.startMin, block.endMin);
    if (staffedRemainder(block.startMin, block.endMin, alone).length === 0) return [];
    const dueMin = block.endMin + Math.max(0, input.graceMinutes);
    const dueBy = `${formatClock(dueMin)}${dueMin >= 1440 ? " tomorrow" : ""}`;
    return now.getTime() < zonedWallTimeMs(today, dueMin, CENTRAL)
      ? [{ id, label: block.label, state: "not_due", text: `Not due yet. Due by ${dueBy}` }]
      : [{ id, label: block.label, state: "due", text: `Due, not recorded. Was due by ${dueBy}` }];
  });
  // An entry whose shift cannot be told is still an entry.
  const unplaced = todays.filter((note) => noteBlock(note, blocks) === null);
  if (unplaced.length > 0) {
    rows.push({ id: "other", label: "Other", state: "recorded", text: recordedText(unplaced, program) });
  }

  const count = (state: PlanDayState) => rows.filter((row) => row.state === state).length;
  const due = count("due");
  const recorded = count("recorded");
  if (due > 0) return { state: "due", summary: `${due} shift ${due === 1 ? "entry" : "entries"} due, not recorded`, rows };
  if (recorded > 0) {
    const later = count("not_due");
    return {
      state: "recorded",
      summary: `${recorded} shift ${recorded === 1 ? "entry" : "entries"} recorded${later ? `, ${later} not due yet` : ""}`,
      rows,
    };
  }
  if (rows.length > 0) return { state: "not_due", summary: "Nothing due yet", rows };
  return one("Today", "unscheduled", "No entry needed today. Alone time covers every shift.");
}

/** getIspData returns this many of the person's newest notes, across plans. */
const LOADED_NOTES = 30;

/** The empty entries list: since when, and never more than was loaded. */
export function emptyEntriesText(
  program: Pick<IspProgram, "status" | "effectiveOn">,
  loadedNotes: number,
  todayIso: string,
): string {
  if (loadedNotes >= LOADED_NOTES) {
    return `No entries for this plan among this person's ${LOADED_NOTES} newest notes.`;
  }
  if (program.status !== "approved") return "No entries recorded for this plan.";
  const starts = formatPlanDate(program.effectiveOn);
  return todayIso < program.effectiveOn.slice(0, 10)
    ? `This plan starts on ${starts}. No entries yet.`
    : `No entries recorded since this plan started on ${starts}.`;
}
