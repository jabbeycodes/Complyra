import { useEffect, useMemo, useState } from "react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import {
  ISP_SHIFTS,
  canEditShiftNoteRow,
  clocksFromShiftLabel,
  currentNoteShift,
  isLateShiftNote,
  openingDateFor,
  LATE_SHIFT_NOTE_LABEL,
  shiftDurationMinutes,
  shiftNoteTimingProblem,
  waiverServiceNames,
  type IspProgramView,
  type IspScoringMethod,
  type ShiftNoteView,
} from "../../data/shiftNotes";
import {
  canEnterShiftNotes,
  canSeeShiftNotes,
} from "../../data/permissions";
import SignatureAdoption from "../signatures/SignatureAdoption";
import { AppSelect } from "../../components/AppSelect";
import { useIspData } from "../isp/useIspData";
import { ispEntryUnlocked, levelsForTask, planScaleNames, scoreCaption } from "../../data/ispConfiguration";
import { canAddPlanGoal, emptyEntriesText, planGoalSectionId, planPeriodText } from "../../data/ispPlanDay";
import { shiftClockFromFacts } from "../../data/dueItems";
import { PlanGoalList, PlanGoals, PlanScoring, PlanToday, PlanTodayLine, TaskGoalLine, usePlanDay } from "../isp/IspPlanParts";
import MobilePeopleList from "./MobilePeopleList";
import AiDraftPanel from "../isp/AiDraftPanel";
import FallPromptList from "../ger/FallPromptList";
import { useAiDraftLink } from "../isp/useAiDraftLink";
import { noteQuestion, noteValues } from "../isp/noteLeave";
import { sameValues, useLeaveCheck } from "../healthTrack/leaveCheck";
import { mergeDraftIntoSummary } from "../../data/aiShiftNote";
import MobileSiteNotes from "./MobileSiteNotes";
import { PersonHeader } from "./MobileMar";
import { openRecordOn } from "./openRecord";
import type { WorkspaceIndividual } from "./types";
import { centralTodayIso, formatDoseTime } from "./mar";
import {
  groupNotesByDay,
  noteTimeText,
  orderPlans,
  planStatus,
} from "./isp";
import { leavePage } from "../../navigation/leaveGuard";
import type { ChartPerson } from "../../navigation/routes";

/** Read view: the same grouped sections as the entry form, as label/value rows. */
export function NoteReadView({
  note,
  levelCaption,
  individualName,
  program,
}: {
  note: ShiftNoteView;
  levelCaption: (levelId: string) => string;
  individualName?: string;
  /** The plan the note was written against, to show each task's goal. */
  program?: IspProgramView;
}) {
  return (
    <div className="msh-read">
      <section className="msh-read-section">
        <h4>About</h4>
        {individualName && (
          <div className="msh-read-row">
            <span>Individual</span>
            <strong>{individualName}</strong>
          </div>
        )}
        <div className="msh-read-row">
          <span>Plan</span>
          <strong>{note.programName}</strong>
        </div>
        <div className="msh-read-row">
          <span>Entered by</span>
          <strong>
            {note.staffName}
            {note.staffTitle ? ` · ${note.staffTitle}` : ""}
          </strong>
        </div>
      </section>
      <section className="msh-read-section">
        <h4>Collection details</h4>
        <div className="msh-read-row">
          <span>Date (Central)</span>
          <strong>
            {note.noteDate}
            {isLateShiftNote(note) ? ` · ${LATE_SHIFT_NOTE_LABEL}` : ""}
          </strong>
        </div>
        <div className="msh-read-row">
          <span>Shift and time</span>
          <strong>{noteTimeText(note, formatDoseTime)}</strong>
        </div>
        <div className="msh-read-row">
          <span>Location</span>
          <strong>{note.location?.trim() || "Not recorded"}</strong>
        </div>
        <div className="msh-read-row">
          <span>Waiver service</span>
          <strong>{note.waiverService?.trim() || "Not recorded"}</strong>
        </div>
      </section>
      <section className="msh-read-section">
        <h4>Task scores</h4>
        {note.scores.length === 0 && <p className="msh-empty">No tasks scored.</p>}
        {note.scores.map((score) => {
          const task = program?.tasks.find((row) => row.id === score.taskId);
          return (
          <div key={score.id} className="msh-read-row stack">
            <span>{score.taskTitle}</span>
            {task && program && <TaskGoalLine task={task} program={program} />}
            <strong>{levelCaption(score.levelId)}</strong>
            {score.comment && <small>{score.comment}</small>}
          </div>
          );
        })}
      </section>
      <section className="msh-read-section">
        <h4>Overall comment</h4>
        <p className="msh-read-summary">{note.summary}</p>
      </section>
    </div>
  );
}

function EntryForm({
  api,
  session,
  person,
  program,
  siteName,
  initial,
  onSaved,
  onCancel,
  methods = [],
}: {
  api: ComplyraApi;
  session: SessionUser;
  person: WorkspaceIndividual;
  program: IspProgramView;
  siteName: string;
  initial?: ShiftNoteView;
  onSaved: () => void;
  onCancel: () => void;
  /** Agency scoring methods: a configured task scores on its own scale. */
  methods?: IspScoringMethod[];
}) {
  const allMethods = useMemo(
    () => (program.scoringMethod ? [program.scoringMethod, ...methods] : methods),
    [program, methods],
  );
  const shiftOptions = useMemo(() => {
    const base: string[] = [...ISP_SHIFTS];
    if (initial?.shift && !base.includes(initial.shift)) {
      return [initial.shift, ...base];
    }
    return base;
  }, [initial]);
  // A new entry opens on the shift running now, dated the day it began (T801).
  const [openedAt] = useState(() => new Date());
  const [opening] = useState(() => (initial ? null : currentNoteShift(shiftOptions, openedAt)));
  const seededClock = opening ?? clocksFromShiftLabel(initial?.shift ?? shiftOptions[0] ?? "");

  // Null until someone picks a date; a half-typed one is "".
  const [pickedDate, setNoteDate] = useState<string | null>(initial?.noteDate ?? null);
  const [shift, setShift] = useState(initial?.shift ?? opening?.shift ?? shiftOptions[0] ?? "");
  const [beginTime, setBeginTime] = useState(
    initial?.beginTime || seededClock?.begin || "",
  );
  const [endTime, setEndTime] = useState(initial?.endTime || seededClock?.end || "");
  const noteDate = pickedDate ?? openingDateFor(opening, beginTime, openedAt);
  const [location, setLocation] = useState(initial?.location || siteName);
  const [waiverService, setWaiverService] = useState(
    initial?.waiverService || waiverServiceNames()[0] || "",
  );
  const [scores, setScores] = useState(() =>
    program.tasks.map((task) => {
      const existing = initial?.scores.find((score) => score.taskId === task.id);
      return {
        taskId: task.id,
        levelId: existing?.levelId ?? "",
        comment: existing?.comment ?? "",
      };
    }),
  );
  const [summary, setSummary] = useState(initial?.summary ?? "");
  const [signatureUrl, setSignatureUrl] = useState(
    initial?.signatureDataUrl ?? "",
  );
  const [adoptOpen, setAdoptOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const duration = shiftDurationMinutes(beginTime, endTime);
  const timingProblem = shiftNoteTimingProblem({ noteDate, beginTime });
  const isNew = !initial;
  // Mirrors the desktop entry gate (and the API's progress-note rule): a new
  // entry cannot be saved until the plan carries its goal/outcome text.
  const goalMissing = isNew && !(program.goalService ?? "").trim();

  const refreshSignature = async () => {
    try {
      const adopted = await api.getMySignature();
      if (adopted) {
        setSignatureUrl(await api.getSignatureImageUrl(adopted.signaturePath));
      }
    } catch {
      // No readable signature — the save path explains what is missing.
    }
  };

  useEffect(() => {
    if (!initial) void refreshSignature();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api]);

  const canSave =
    noteDate.length > 0 &&
    shift.trim().length > 0 &&
    duration !== null &&
    !timingProblem &&
    waiverServiceNames().includes(waiverService) &&
    summary.trim().length > 0 &&
    (!isNew || signatureUrl.length > 0) &&
    !goalMissing &&
    !busy;

  // AI Phase 2: the draft this new entry is being written from (see useAiDraftLink).
  const aiLink = useAiDraftLink({
    api,
    individualId: person.id,
    programId: program.id,
    summary,
    setSummary,
    scores,
    setScores,
    checkText: summary + " " + scores.map((score) => score.comment).join(" "),
    knownNames: [
      { name: person.name, role: "individual" },
      { name: session.fullName, role: "staff" },
    ],
  });
  const aiDraftId = aiLink.aiDraftId;
  const entered = noteValues({ noteDate, shift, beginTime, endTime, location, waiverService, summary, scores }, !isNew);
  const [opened] = useState(entered);
  const [spoken, setSpoken] = useState("");
  const { closeSaved, onFocus } = useLeaveCheck({
    question: sameValues(opened, entered) && spoken.trim() === "" ? null : noteQuestion(!isNew, "entry"),
    busy,
  });
  const setScore = (
    taskId: string,
    patch: Partial<{ levelId: string; comment: string }>,
  ) =>
    setScores((prev) =>
      prev.map((score) =>
        score.taskId === taskId ? { ...score, ...patch } : score,
      ),
    );

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      // Same payload the desktop ShiftNoteSection writes — one ISP record
      // model for both surfaces, enforced again by the API.
      await api.saveShiftNote({
        noteId: initial?.id,
        individualId: person.id,
        programId: program.id,
        noteDate,
        shift,
        beginTime,
        endTime,
        location,
        staffTitle: initial?.staffTitle || session.jobTitle,
        waiverService,
        signatureDataUrl: signatureUrl || initial?.signatureDataUrl,
        summary,
        timeSpentMinutes: duration,
        scores: scores.filter((score) => score.levelId.length > 0),
        ...(aiDraftId && isNew ? { aiDraftId } : {}),
      });
      closeSaved(onSaved);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form
      className="msh-form"
      onFocus={onFocus}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) void save();
      }}
    >
      <section className="msh-form-section">
        <h4>About</h4>
        <dl className="msh-dl">
          <div>
            <dt>Individual</dt>
            <dd>{person.name}</dd>
          </div>
          <div>
            <dt>Home</dt>
            <dd>{siteName}</dd>
          </div>
          <div>
            <dt>Plan</dt>
            <dd>
              {program.name} · {planPeriodText(program)}
            </dd>
          </div>
        </dl>
      </section>

      <section className="msh-form-section">
        <h4>Collection details</h4>
        <label className="msh-field">
          <span>Date (Central)</span>
          <input
            type="date"
            value={noteDate}
            onChange={(event) => setNoteDate(event.target.value)}
          />
        </label>
        <label className="msh-field">
          <span>Shift</span>
          <AppSelect
            value={shift}
            onChange={(next) => {
              setShift(next);
              if (!initial) {
                const clocks = clocksFromShiftLabel(next);
                if (clocks) {
                  setBeginTime(clocks.begin);
                  setEndTime(clocks.end);
                }
              }
            }}
            options={shiftOptions.map((option) => ({
              value: option,
              label: option,
            }))}
          />
        </label>
        <div className="msh-field-pair">
          <label className="msh-field">
            <span>Start time</span>
            <input
              type="time"
              value={beginTime}
              onChange={(event) => setBeginTime(event.target.value)}
            />
          </label>
          <label className="msh-field">
            <span>End time</span>
            <input
              type="time"
              value={endTime}
              onChange={(event) => setEndTime(event.target.value)}
            />
          </label>
        </div>
        <p className="msh-duration" aria-live="polite">
          {duration !== null
            ? `Duration: ${duration} minutes`
            : "Enter a start and end time to compute the duration."}
        </p>
        {timingProblem && (
          <p className="msh-duration" role="alert">
            {timingProblem}
          </p>
        )}
        <label className="msh-field">
          <span>Location</span>
          <input
            type="text"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
          />
        </label>
        <label className="msh-field">
          <span>Waiver service</span>
          <AppSelect
            value={waiverService}
            onChange={(next) => setWaiverService(next)}
            options={waiverServiceNames().map((name) => ({
              value: name,
              label: name,
            }))}
          />
        </label>
      </section>

      {isNew && (
        <section className="msh-form-section">
          <AiDraftPanel
            api={api}
            individualId={person.id}
            programId={program.id}
            tasks={program.tasks.map((task) => ({ id: task.id, title: task.title }))}
            currentSummary={summary}
            onUseSummary={(text, mode) => setSummary((prev) => mergeDraftIntoSummary(prev, text, mode))}
            onUseScore={(taskId, levelId, comment) => setScore(taskId, { levelId, ...(comment ? { comment } : {}) })}
            onDraftUsed={aiLink.onDraftUsed}
            onDiscardInserted={aiLink.discardInserted}
            inserted={aiLink.hasInserted}
            onWords={setSpoken}
            variant="mobile"
          />
        </section>
      )}

      <section className="msh-form-section">
        <h4>Task scores</h4>
        {program.tasks.length === 0 && (
          <p className="msh-empty">This plan has no tasks to score.</p>
        )}
        {program.tasks.map((task) => {
          const draft = scores.find((score) => score.taskId === task.id);
          const levels = levelsForTask(task, program, allMethods);
          return (
            <div key={task.id} className="msh-task">
              <p className="msh-task-title">{task.title}</p>
              <TaskGoalLine task={task} program={program} />
              {task.instructions && (
                <p className="msh-task-instructions">{task.instructions}</p>
              )}
              <ToggleGroup
                className="msh-segmented"
                aria-label={`Score for ${task.title}`}
                value={draft?.levelId ? [draft.levelId] : []}
                onValueChange={(next) =>
                  setScore(task.id, { levelId: next[0] ?? "" })
                }
              >
                {levels.map((level) => (
                  <Toggle
                    key={level.id}
                    value={level.id}
                    className={({ pressed }) => (pressed ? "active" : "")}
                  >
                    {level.caption}
                  </Toggle>
                ))}
              </ToggleGroup>
              <label className="msh-field">
                <span>Comment for this task</span>
                <input
                  type="text"
                  value={draft?.comment ?? ""}
                  onChange={(event) =>
                    setScore(task.id, { comment: event.target.value })
                  }
                />
              </label>
            </div>
          );
        })}
      </section>

      <section className="msh-form-section">
        <h4>Overall comment</h4>
        <label className="msh-field">
          <span>What the person did, and how you supported a goal in the plan</span>
          <textarea
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            rows={4}
          />
        </label>
        {aiLink.namesInNote.length > 0 && (
            <p className="ai-draft-names" role="status">
              This entry names someone. ISP notes use She, her roommate or staff — please take the name out before you save.
            </p>
          )}
      </section>

      <section className="msh-form-section">
        <h4>Signature</h4>
        {signatureUrl ? (
          <p className="msh-signature-ok">
            Signature on file — this entry is signed as {session.fullName}.
          </p>
        ) : (
          <>
            <p className="msh-section-note">
              A progress note must be signed. Adopt your electronic signature
              once and it is used for your entries.
            </p>
            <button
              type="button"
              className="msh-button secondary"
              onClick={() => setAdoptOpen(true)}
            >
              Add your signature
            </button>
          </>
        )}
      </section>

      {goalMissing && (
        <p className="msh-alert" role="alert">
          This plan has no goal or outcome recorded yet. A manager needs to
          add it in the plan setup (open the chart, ISP section) before new
          entries can be saved.
        </p>
      )}
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <div className="msh-form-actions">
        <button type="button" className="msh-button secondary" onClick={() => leavePage(onCancel)}>
          Back
        </button>
        <button type="submit" className="msh-button primary" disabled={!canSave}>
          {busy ? "Saving…" : initial ? "Save changes" : "Save entry"}
        </button>
      </div>

      {adoptOpen && (
        <SignatureAdoption
          onClose={() => setAdoptOpen(false)}
          onAdopted={() => {
            setAdoptOpen(false);
            void refreshSignature();
          }}
        />
      )}
    </form>
  );
}

type IspStep = "people" | "plans" | "entries" | "read" | "form" | "history";

export default function MobileIsp({
  api,
  session,
  people,
  siteId,
  siteName,
  site,
  initialPersonId,
  onOpenChart,
  onFormActiveChange,
  onBack,
  backLabel,
  onEntrySaved,
}: {
  api: ComplyraApi;
  session: SessionUser;
  people: WorkspaceIndividual[];
  siteId: string;
  siteName: string;
  /** The home's shift clock and staffing, for when an entry is due. */
  site?: Parameters<typeof shiftClockFromFacts>[0] & { staffed24h?: boolean };
  initialPersonId?: string | null;
  onOpenChart: (person: ChartPerson, sectionId?: string) => void;
  /** Lets the shell hide its bottom navigation while the entry form is open. */
  onFormActiveChange?: (active: boolean) => void;
  /**
   * Embedding door (the Quick log chooser): when set, the people
   * picker carries a back button to the host flow. The ISP Data tile
   * mounts this view without it — the shell's own subheader is the
   * way back there.
   */
  onBack?: () => void;
  backLabel?: string;
  /** Embedding door: told after every successful save (drives the host's status refresh). */
  onEntrySaved?: () => void;
}) {
  const todayIso = centralTodayIso();
  const [personId, setPersonId] = useState<string | null>(
    initialPersonId ?? null,
  );
  const shellView = onBack ? "quicklog" : "isp";
  const [step, setStep] = useState<IspStep>(() =>
    initialPersonId
      ? "plans"
      : openRecordOn("openShiftNote", shellView) && canSeeShiftNotes(session.roleKey)
        ? "history"
        : "people",
  );
  const [programId, setProgramId] = useState<string | null>(null);
  const [selectedNote, setSelectedNote] = useState<ShiftNoteView | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    onFormActiveChange?.(step === "form");
  }, [step, onFormActiveChange]);

  const person = people.find((row) => row.id === personId) ?? null;
  const { data, loading, error, reload } = useIspData(
    api,
    personId ?? "",
    Boolean(personId),
  );
  const program =
    data?.programs.find((row) => row.id === programId) ?? null;
  const canEnter = canEnterShiftNotes(session.roleKey);
  const dayOf = usePlanDay({
    api,
    session,
    individualId: personId,
    shiftClock: site && shiftClockFromFacts(site),
    staffed24h: site?.staffed24h !== false,
  });
  const today = program && data ? dayOf(program, data.notes) : null;
  const addGoal =
    program && person && canAddPlanGoal(program, session)
      ? () => onOpenChart({ individualId: person.id }, planGoalSectionId(program))
      : undefined;

  const entries = useMemo(() => {
    if (!data || !programId) return [];
    return data.notes
      .filter((note) => note.programId === programId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [data, programId]);
  const entryGroups = useMemo(
    () => groupNotesByDay(entries, todayIso),
    [entries, todayIso],
  );

  const levelCaption = (levelId: string) => scoreCaption(levelId, program, data?.scoringMethods ?? []);
  // ISP workflow P1: a published configuration opens entry only after this
  // person acknowledged the plan and tasks (the database enforces it too).
  const entryUnlocked = program
    ? ispEntryUnlocked(program, program.acknowledgements ?? [], session.userId)
    : false;
  const [acknowledging, setAcknowledging] = useState(false);
  const [ackError, setAckError] = useState("");

  if (step === "history") {
    return (
      <MobileSiteNotes
        api={api}
        session={session}
        siteId={siteId}
        siteName={siteName}
        people={people}
        view={shellView}
        onBack={() => setStep("people")}
        onCreateEntry={(personId) => {
          setPersonId(personId);
          setProgramId(null);
          setSelectedNote(null);
          setStep("plans");
        }}
      />
    );
  }

  if (step === "people" || !person) {
    return (
      <div>
        {onBack && (
          <button type="button" className="msh-text-button" onClick={onBack}>
            ‹ {backLabel ?? "Back"}
          </button>
        )}
        <p className="msh-section-note">
          Pick the Individual whose plan data you are collecting.
        </p>
        {canSeeShiftNotes(session.roleKey) && (
          <div className="msh-list">
            <button
              type="button"
              className="msh-row"
              onClick={() => setStep("history")}
            >
              <span className="msh-row-main">
                <strong>All entries at {siteName}</strong>
                <small>
                  Shift-note history for everyone at this home, newest first
                </small>
              </span>
              <span className="msh-chevron" aria-hidden="true">
                ›
              </span>
            </button>
          </div>
        )}
        <MobilePeopleList
          people={people}
          onPick={(row) => {
            setPersonId(row.id);
            setProgramId(null);
            setStep("plans");
          }}
        />
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        className="msh-text-button"
        onClick={() =>
          leavePage(() => {
            setPersonId(null);
            setProgramId(null);
            setSelectedNote(null);
            setStep("people");
          })
        }
      >
        ‹ All Individuals
      </button>
      <PersonHeader person={person} onOpenChart={onOpenChart} />
      {step !== "form" && <FallPromptList api={api} session={session} people={[person]} refreshKey={data} />}

      {loading && <p className="msh-empty">Loading plans…</p>}
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}

      {step === "plans" && data && (
        <div className="msh-list">
          {data.programs.length === 0 && (
            <p className="msh-empty">No ISP plans on file for {person.name}.</p>
          )}
          {orderPlans(data.programs, todayIso).map((row) => {
            const status = planStatus(row, todayIso);
            const day = dayOf(row, data.notes);
            const scales = planScaleNames(row, data.scoringMethods);
            return (
              <button
                key={row.id}
                type="button"
                className="msh-row"
                onClick={() => {
                  setProgramId(row.id);
                  setStep("entries");
                }}
              >
                <span className="msh-row-main">
                  <strong>{row.name}</strong>
                  <small>{planPeriodText(row)}</small>
                  <small className="msh-status-text">
                    {status.text} · {row.tasks.length} task
                    {row.tasks.length === 1 ? "" : "s"}
                    {scales ? ` · ${scales}` : ""}
                  </small>
                  {day && <PlanTodayLine day={day} />}
                </span>
                <span className="msh-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
            );
          })}
        </div>
      )}

      {step === "entries" && program && (
        <div>
          <button
            type="button"
            className="msh-text-button"
            onClick={() => setStep("plans")}
          >
            ‹ All plans
          </button>
          <h3 className="msh-pass-title">{program.name}</h3>
          <p className="msh-section-note">
            {planPeriodText(program)} · {planStatus(program, todayIso).text}
          </p>
          {today && <PlanToday day={today} />}
          <PlanScoring program={program} methods={data?.scoringMethods ?? []} />
          {canEnter && planStatus(program, todayIso).selectable && !entryUnlocked && (
            <div className="msh-ack" role="region" aria-label="Acknowledge the plan">
              <p className="msh-ack-status">
                <span aria-hidden="true">●</span> Acknowledge before you enter data
              </p>
              <PlanGoalList program={program} onAddGoal={addGoal} />
              {ackError && <p className="msh-error" role="alert">{ackError}</p>}
              <div className="clear-of-nav">
                <button
                  type="button"
                  className="msh-button primary block"
                  disabled={acknowledging}
                  onClick={async () => {
                    setAcknowledging(true);
                    setAckError("");
                    try {
                      await api.acknowledgeIspProgram(program.id);
                      await reload();
                    } catch (err) {
                      setAckError((err as Error).message ?? "Could not record the acknowledgement.");
                    } finally {
                      setAcknowledging(false);
                    }
                  }}
                >
                  {acknowledging ? "Saving…" : "I have read the plan and tasks"}
                </button>
              </div>
            </div>
          )}
          {canEnter && planStatus(program, todayIso).selectable && entryUnlocked && (
            <button
              type="button"
              className="msh-button primary block"
              onClick={() => {
                setEditing(false);
                setSelectedNote(null);
                setStep("form");
              }}
            >
              Create entry
            </button>
          )}
          {!(canEnter && planStatus(program, todayIso).selectable && !entryUnlocked) && (
            <PlanGoals program={program} onAddGoal={addGoal} />
          )}
          {entryGroups.length === 0 && data && (
            <p className="msh-empty">{emptyEntriesText(program, data.notes.length, todayIso)}</p>
          )}
          {entryGroups.map((group) => (
            <div key={group.dateIso} className="msh-day-group">
              <h4 className="msh-day-heading">
                {group.label ? `${group.label} · ` : ""}
                {group.dateText}
              </h4>
              <div className="msh-list">
                {group.notes.map((note) => (
                  <button
                    key={note.id}
                    type="button"
                    className="msh-row"
                    onClick={() => {
                      setSelectedNote(note);
                      setStep("read");
                    }}
                  >
                    <span className="msh-row-main">
                      <strong>
                        {note.staffName}
                        {note.staffTitle ? ` · ${note.staffTitle}` : ""}
                        {isLateShiftNote(note)
                          ? ` · ${LATE_SHIFT_NOTE_LABEL}`
                          : ""}
                      </strong>
                      <small>{noteTimeText(note, formatDoseTime)}</small>
                      <small>
                        {note.scores.length} of {program.tasks.length} tasks
                        scored
                      </small>
                    </span>
                    <span className="msh-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {step === "read" && selectedNote && program && (
        <div>
          <button
            type="button"
            className="msh-text-button"
            onClick={() => setStep("entries")}
          >
            ‹ All entries
          </button>
          <NoteReadView note={selectedNote} levelCaption={levelCaption} program={program} />
          {canEditShiftNoteRow(session.roleKey, session.userId, selectedNote) &&
          canEnter ? (
            <button
              type="button"
              className="msh-button primary block"
              onClick={() => {
                setEditing(true);
                setStep("form");
              }}
            >
              Edit entry
            </button>
          ) : (
            <p className="msh-section-note">
              Read-only — entries can be edited by their author or a manager.
            </p>
          )}
        </div>
      )}

      {step === "form" && program && (
        <EntryForm
          api={api}
          session={session}
          person={person}
          program={program}
          siteName={siteName}
          methods={data?.scoringMethods ?? []}
          initial={editing ? (selectedNote ?? undefined) : undefined}
          onCancel={() => setStep(editing ? "read" : "entries")}
          onSaved={() => {
            setEditing(false);
            setSelectedNote(null);
            void reload();
            setStep("entries");
            onEntrySaved?.();
          }}
        />
      )}
    </div>
  );
}
