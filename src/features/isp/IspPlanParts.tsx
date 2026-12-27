/**
 * The parts of an ISP plan both the phone and the chart show: what each task
 * works toward, and where today's entry stands. Every state carries an icon
 * and words, never color alone.
 */
import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, ChevronDown, CircleHelp, Clock3, Info, Target } from "lucide-react";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "@ui-sdk/react/collapsible";
import type { ComplyraApi } from "../../data/localApi";
import { DEFAULT_SHIFT_STARTS, shiftBlocksFromStarts, type ShiftStarts } from "../../data/dueItems";
import { ISP_FREQUENCY_LABELS, planScales } from "../../data/ispConfiguration";
import {
  formatPlanDate,
  planDay,
  planGoalGroups,
  taskGoal,
  type PlanDay,
  type PlanDayState,
} from "../../data/ispPlanDay";
import { centralTodayIso } from "../../data/menuRecords";
import type { IspProgramTask, IspProgramView, IspScoringMethod, ShiftNoteView } from "../../data/shiftNotes";
import type { AloneTimeWindow, SessionUser } from "../../data/types";
import { useOperatingRules } from "../employeeHub/useOvertimeLines";

const NO_GOAL = "No goal recorded for this task";

/** One task's goal, on its own line, apart from the task's instructions. */
export function TaskGoalLine({ task, program }: { task: IspProgramTask; program: IspProgramView }) {
  const goal = taskGoal(task, program);
  return (
    <span className="isp-goal-line" data-missing={goal ? undefined : "true"}>
      {goal ? <Target size={16} aria-hidden /> : <CircleHelp size={16} aria-hidden />}
      <span>{goal ? <><strong>{goal.label}:</strong> {goal.text}</> : NO_GOAL}</span>
    </span>
  );
}

/** The plan's tasks under the goal each one works toward. */
export function PlanGoalList({
  program,
  withInstructions = false,
  onAddGoal,
}: {
  program: IspProgramView;
  withInstructions?: boolean;
  /** Set only for someone who can save the goal. */
  onAddGoal?: () => void;
}) {
  return (
    <div className="isp-goal-groups">
      {planGoalGroups(program).map(({ goal, tasks }) => (
        <section key={goal ? `${goal.label}:${goal.text}` : "none"} className="isp-goal-group">
          <h4 className="isp-goal-line" data-missing={goal ? undefined : "true"}>
            {goal ? <Target size={18} aria-hidden /> : <CircleHelp size={18} aria-hidden />}
            <span>
              {goal
                ? `${goal.label}: ${goal.text}`
                : `No goal recorded for ${tasks.length === 1 ? "this task" : `these ${tasks.length} tasks`}`}
            </span>
          </h4>
          <ul>
            {tasks.map((task) => (
              <li key={task.id}>
                {task.title}
                {task.frequency ? ` · ${ISP_FREQUENCY_LABELS[task.frequency]}` : ""}
                {withInstructions && task.checkSchedule ? ` · ${task.checkSchedule}` : ""}
                {withInstructions && task.instructions && <span className="muted"> — {task.instructions}</span>}
              </li>
            ))}
          </ul>
          {!goal &&
            (onAddGoal ? (
              <button type="button" className="button isp-goal-add" onClick={onAddGoal}>
                Add the goal
              </button>
            ) : (
              <p className="muted">A program manager adds it in the plan setup on the chart.</p>
            ))}
        </section>
      ))}
    </div>
  );
}

export function PlanGoals(props: Parameters<typeof PlanGoalList>[0]) {
  const [open, setOpen] = useState(true);
  const count = props.program.tasks.length;
  if (count === 0) return null;
  return (
    <Collapsible className="isp-goals" open={open} onOpenChange={(next) => setOpen(next)}>
      <CollapsibleTrigger className="isp-goals-trigger">
        <span>
          Goals and tasks ({count} task{count === 1 ? "" : "s"})
        </span>
        <ChevronDown size={20} aria-hidden />
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <PlanGoalList {...props} />
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** The choices staff score with, scale by scale, readable before an entry is opened. */
export function PlanScoring({ program, methods }: { program: IspProgramView; methods: IspScoringMethod[] }) {
  const scales = planScales(program, methods);
  if (scales.length === 0) return null;
  return (
    <section className="isp-scoring" aria-label="How tasks are scored">
      <h4>How tasks are scored</h4>
      <ul>
        {scales.map(({ method, choices, taskCount }) => (
          <li key={method.id}>
            {method.name.replace(/\s/g, "") === choices.replace(/\s/g, "") ? <strong>{choices}</strong> : <><strong>{method.name}:</strong> {choices}</>}
            {taskCount > 0 && ` · ${taskCount} task${taskCount === 1 ? "" : "s"}`}
          </li>
        ))}
      </ul>
    </section>
  );
}

const STATE_ICONS: Record<PlanDayState, typeof Clock3> = {
  recorded: CheckCircle2,
  not_due: Clock3,
  due: AlertTriangle,
  unscheduled: Info,
};

/** Today in one line, for a plan's row in a list. */
export function PlanTodayLine({ day }: { day: PlanDay }) {
  const Icon = STATE_ICONS[day.state];
  return (
    <small className="isp-today-line" data-state={day.state}>
      <Icon size={16} aria-hidden />
      <span>Today: {day.summary}</span>
    </small>
  );
}

/** Today's entry, shift by shift when the plan asks for one each shift. */
export function PlanToday({ day }: { day: PlanDay }) {
  return (
    <section className="isp-today" aria-label="Today's entry">
      <h4>Today · {formatPlanDate(centralTodayIso())}</h4>
      <ul>
        {day.rows.map((row) => {
          const Icon = STATE_ICONS[row.state];
          return (
            <li key={row.id} className="isp-today-line" data-state={row.state}>
              <Icon size={18} aria-hidden />
              <span>
                <strong>{row.label}:</strong> {row.text}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * Reads the note grace and this person's alone time, and answers where any
 * of their plans stands today. The clock moves on its own, so a screen left
 * open does not keep saying "not due yet" after the shift's note is due.
 */
export function usePlanDay({
  api,
  session,
  individualId,
  shiftClock = DEFAULT_SHIFT_STARTS,
  staffed24h = true,
}: {
  api: Pick<ComplyraApi, "listAloneTime">;
  session: Parameters<typeof useOperatingRules>[0] & Partial<SessionUser>;
  individualId: string | null;
  shiftClock?: ShiftStarts;
  staffed24h?: boolean;
}): (program: IspProgramView, notes: ShiftNoteView[]) => PlanDay | null {
  const { noteGraceMinutes } = useOperatingRules(session);
  const [alone, setAlone] = useState<{ individualId: string; windows: AloneTimeWindow[] } | null>(null);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!individualId) return;
    let cancelled = false;
    const keep = (windows: AloneTimeWindow[]) => {
      if (!cancelled) setAlone({ individualId, windows });
    };
    api.listAloneTime(individualId).then(keep, () => keep([]));
    return () => {
      cancelled = true;
    };
  }, [api, individualId]);
  const clockKey = JSON.stringify(shiftClock);
  const blocks = useMemo(() => shiftBlocksFromStarts(JSON.parse(clockKey) as ShiftStarts), [clockKey]);
  return (program, notes) =>
    // Alone time first: until it is read, "due" could be wrong.
    alone && alone.individualId === individualId
      ? planDay({ program, notes, now, blocks, graceMinutes: noteGraceMinutes, staffed24h, aloneTime: alone.windows })
      : null;
}
