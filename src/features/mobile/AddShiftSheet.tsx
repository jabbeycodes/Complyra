import { useEffect, useMemo, useRef, useState } from "react";
import { AppSelect } from "../../components/AppSelect";
import { hrShiftSpanProblem, type HrShift, type HrTimeOffRequest } from "../../data/hr";
import { createHrStore } from "../../data/hrStore";
import type { ComplyraApi } from "../../data/localApi";
import { shiftClockFromFacts } from "../../data/dueItems";
import { shiftSpanFromForm } from "../../data/shiftForm";
import { TimeOffConflictError, publishReadiness, shiftHasEnded, shiftWhen } from "../../data/shiftSafeguards";
import type { SiteFacts } from "../../data/siteReview";
import { readinessReasonText } from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import { addIsoDays, coverageQueryWindow, dayHeading, weekDates } from "../coverage/coverageWeek";
import { checkAssignment, formatHours, overrideNote, unreadChecksMessage } from "../coverage/scheduleChecks";
import { useOvertimeLines } from "../employeeHub/useOvertimeLines";
import { useStaffReadiness } from "../readiness/useStaffReadiness";
import { UnreadChecksNotice } from "../scheduling/UnreadChecksNotice";
import { useAssigneeClearance } from "../training/clearanceWarning";
import MobileSheet from "./MobileSheet";
import { PHONE_TIME_OFF_REFUSAL, PICK_GROUP_LABELS, staffPicksForShift, type SchedStaffChoice } from "./scheduling";

/** What the checks read. `null` = that read failed, and the sheet says so. */
type Checks = {
  shifts: HrShift[] | null;
  timeOff: HrTimeOffRequest[] | null;
  unclearedIds: ReadonlySet<string> | null;
};

/**
 * A new shift for one house, from the phone: the desktop board's "Add
 * someone", through the same store call and the same checks
 * (scheduleChecks). Double-booking blocks; overtime, not cleared, NOT READY
 * and coming from outside the house need a written reason, kept with the
 * shift. A check that could not be read refuses the save. Hours that are
 * already over are saved as a correction. As in the phone's own Change
 * sheet, people on approved time off are not listed.
 */
export default function AddShiftSheet({
  api,
  session,
  site,
  facts,
  siteNames,
  staff,
  weekStart,
  todayIso,
  onClose,
  onSaved,
}: {
  api: ComplyraApi;
  session: SessionUser;
  site: { id: string; name: string };
  facts: SiteFacts;
  siteNames: readonly { id: string; name: string }[];
  staff: SchedStaffChoice[];
  weekStart: string;
  todayIso: string;
  onClose: () => void;
  /** `saved`: the new row, so the caller can write its Activity log entry (X7 d). */
  onSaved: (message: string, saved?: { shift: HrShift; corrected: boolean }) => void;
}) {
  const dates = weekDates(weekStart);
  const clock = shiftClockFromFacts(facts);
  const store = useMemo(
    () => createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey }),
    [session.agencyId, session.userId, session.roleKey],
  );
  const [date, setDate] = useState(() => (dates.includes(todayIso) ? todayIso : dates[0]));
  const [start, setStart] = useState(clock.dayStart ?? "06:00");
  const [end, setEnd] = useState(clock.dayEnd ?? "14:00");
  const [picked, setPicked] = useState("");
  const [reason, setReason] = useState("");
  const [checks, setChecks] = useState<Checks | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  // Every house, a week either side: a Monday work week and overnights.
  useEffect(() => {
    let current = true;
    void Promise.all([
      store
        .listShifts(
          coverageQueryWindow(addIsoDays(weekStart, -7)).fromIso,
          coverageQueryWindow(addIsoDays(weekStart, 7)).toIso,
        )
        .catch(() => null),
      store.listTimeOffRequests({}).catch(() => null),
      api.listStaffNeedingClearance(site.id).catch(() => null),
    ]).then(([shifts, timeOff, clearance]) => {
      if (!current) return;
      setChecks({
        shifts: shifts?.filter((row) => row.status !== "cancelled") ?? null,
        timeOff,
        unclearedIds:
          clearance && new Set(clearance.filter((row) => !row.clearedForInRatio).map((row) => row.userId)),
      });
    });
    return () => {
      current = false;
    };
  }, [api, store, site.id, weekStart, attempt]);

  const span = shiftSpanFromForm(date, start, end);
  const spanProblem = span
    ? hrShiftSpanProblem(span.startsAt, span.endsAt)
    : "Choose two different shift times.";
  // Hours already over go on the record as a correction, with a reason.
  const correcting = Boolean(span && shiftHasEnded(span.endsAt));
  const picks = span
    ? staffPicksForShift({
        staff,
        todayIso,
        shift: { id: "", siteId: site.id, ...span },
        timeOff: checks?.timeOff ?? [],
        allShifts: (checks?.shifts ?? []).map((row) => ({
          ...row,
          siteName: siteNames.find((house) => house.id === row.siteId)?.name,
        })),
        correction: correcting,
      })
    : [];
  // A new day or time can take the picked person off the list.
  const pick = picks.find((row) => row.id === picked);
  const person = pick ? staff.find((row) => row.id === pick.id) : undefined;
  // A correction does not ask about clearance, so it is not read.
  const clearance = useAssigneeClearance(api, correcting ? null : (person?.id ?? null), person?.roleKey ?? null);
  const readiness = useStaffReadiness(
    person ? session : null,
    person?.roleKey ? [{ userId: person.id, roleKey: person.roleKey }] : [],
  );
  const lines = useOvertimeLines(session);
  const checking = !checks || (Boolean(person) && !correcting && (readiness.loading || clearance.loading));
  const check =
    person && span && checks && !checking
      ? checkAssignment({
          shiftId: null,
          staffId: person.id,
          staffName: person.name,
          ...span,
          agencyShifts: (checks.shifts ?? []).map((row) => ({
            id: row.id,
            staffId: row.staffId,
            startsAt: row.startsAt,
            endsAt: row.endsAt,
            siteName: siteNames.find((house) => house.id === row.siteId)?.name,
          })),
          approvedLeave: [],
          uncleared: Boolean(clearance.warning) || (person.roleKey === "dsp" && Boolean(checks.unclearedIds?.has(person.id))),
          lines,
          notReady: publishReadiness(readiness.byStaff, person.id, readinessReasonText),
          outsideNote: pick?.group === "outside" ? pick.note : null,
          correction: correcting,
        })
      : null;
  const needsReason = Boolean(check?.needsReason.length);
  // Nobody is saved past a check that could not be read. Clearance is a DSP's.
  const unread =
    checks &&
    unreadChecksMessage({
      shifts: !checks.shifts,
      timeOff: !checks.timeOff,
      clearance: person?.roleKey === "dsp" && (!checks.unclearedIds || clearance.unread),
      correction: correcting,
    });
  const canSave =
    !busy &&
    !spanProblem &&
    !unread &&
    Boolean(check && check.blockers.length === 0) &&
    (!needsReason || Boolean(reason.trim()));

  const close = () => {
    if (!saving.current) onClose();
  };

  function retryChecks() {
    setChecks(null);
    setAttempt((n) => n + 1);
    clearance.retry();
  }

  /**
   * A reason answers the checks for one day and time, so a new one starts
   * blank. Why a past shift is corrected does not depend on the time.
   */
  function changeSpan(next: { date?: string; start?: string; end?: string }) {
    const times = shiftSpanFromForm(next.date ?? date, next.start ?? start, next.end ?? end);
    if (next.date !== undefined) setDate(next.date);
    if (next.start !== undefined) setStart(next.start);
    if (next.end !== undefined) setEnd(next.end);
    if (!(correcting && times && shiftHasEnded(times.endsAt))) setReason("");
  }

  async function save() {
    if (!canSave || !span || !person || !check || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const created = await store.createShift({
        siteId: site.id,
        staffId: person.id,
        title: "Coverage",
        ...span,
        status: "published",
        // The store writes a correction's reason into the notes itself.
        ...(correcting
          ? { notes: null, correctionReason: reason.trim() }
          : { notes: needsReason ? overrideNote(check.needsReason.map((row) => row.kind), reason) : null }),
      });
      onSaved(
        correcting
          ? `Past shift corrected: ${shiftWhen(span.startsAt, span.endsAt)}, ${person.name}. The reason is in the activity log.`
          : `Saved and published: ${shiftWhen(span.startsAt, span.endsAt)}. ${person.name} was notified just now and will get reminders before it starts.`,
        { shift: created, corrected: correcting },
      );
    } catch (err) {
      setError(err instanceof TimeOffConflictError ? PHONE_TIME_OFF_REFUSAL : err instanceof Error ? err.message : "Could not save the shift.");
      setBusy(false);
    } finally {
      saving.current = false;
    }
  }

  return (
    <MobileSheet title={`Assign a shift at ${site.name}`} backdropLabel="Close assign a shift" onClose={close}>
      <form
        className="msh-add-shift"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <label className="msh-field">
          <span>Day</span>
          <AppSelect
            ariaLabel="Day"
            value={date}
            onChange={(next) => changeSpan({ date: next })}
            options={dates.map((day) => ({
              value: day,
              label: `${dayHeading(day)}${day === todayIso ? " · Today" : ""}`,
            }))}
          />
        </label>
        <div className="msh-sched-actions msh-shift-presets">
          {(
            [
              ["day", clock.dayStart, clock.dayEnd],
              ["evening", clock.eveningStart, clock.eveningEnd],
              ["overnight", clock.overnightStart, clock.overnightEnd],
            ] as const
          ).map(([block, from, to]) => (
            <button
              key={block}
              type="button"
              className="msh-chip-button"
              onClick={() => changeSpan({ start: from ?? start, end: to ?? end })}
            >
              Use {block} hours
            </button>
          ))}
        </div>
        <div className="msh-field-pair">
          <label className="msh-field">
            <span>Starts</span>
            <input type="time" required value={start} onChange={(event) => changeSpan({ start: event.target.value })} />
          </label>
          <label className="msh-field">
            <span>Ends</span>
            <input type="time" required value={end} onChange={(event) => changeSpan({ end: event.target.value })} />
          </label>
        </div>
        {spanProblem ? (
          <p className="msh-alert" role="alert">
            {spanProblem}
          </p>
        ) : (
          span && <p className="msh-section-note">{shiftWhen(span.startsAt, span.endsAt)}</p>
        )}
        <label className="msh-field">
          <span>Who is working</span>
          <AppSelect
            ariaLabel="Who is working"
            value={person?.id ?? ""}
            onChange={(next) => {
              setPicked(next);
              setReason("");
            }}
            disabled={!checks}
            options={[
              { value: "", label: "Choose a person" },
              ...(["here", "outside", "unavailable"] as const).flatMap((group) => {
                const rows = picks.filter((row) => row.group === group);
                return rows.length === 0
                  ? []
                  : [{
                      label: PICK_GROUP_LABELS[group],
                      options: rows.map((row) => ({
                        value: row.id,
                        label: group === "unavailable" ? `${row.label}. ${row.note}` : row.label,
                        disabled: group === "unavailable",
                      })),
                    }];
              }),
            ]}
          />
        </label>
        {!correcting && checks?.timeOff && (
          <p className="msh-section-note">Staff on approved time off for this shift are not listed.</p>
        )}
        <UnreadChecksNotice phone message={unread} retrying={false} onRetry={retryChecks} />
        {checking && (
          <p className="msh-section-note" role="status">
            Checking {person ? `${person.name}’s readiness` : "this week’s schedule"}…
          </p>
        )}
        {check && (
          <div role="status">
            <p className="msh-section-note">
              {person?.name}: {formatHours(check.weekHours)} this week with this shift
            </p>
            {[...check.blockers, ...check.needsReason.map((row) => row.text), ...check.warnings].map((text) => (
              <p key={text} className="msh-sched-warn">
                {text}
              </p>
            ))}
          </div>
        )}
        {needsReason && check?.blockers.length === 0 && (
          <label className="msh-field">
            <span>{correcting ? "Reason for the correction (kept with the shift)" : "Reason (kept with the shift)"}</span>
            <textarea rows={2} required value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
        )}
        {error && (
          <p className="msh-alert" role="alert">
            {error}
          </p>
        )}
        <div className="msh-form-actions">
          <button type="button" className="msh-button secondary" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" className="msh-button primary" disabled={!canSave}>
            {busy ? "Saving…" : correcting ? "Save correction" : "Save shift"}
          </button>
        </div>
      </form>
    </MobileSheet>
  );
}
