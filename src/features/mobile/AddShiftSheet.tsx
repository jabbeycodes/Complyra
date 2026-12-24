import { useEffect, useMemo, useRef, useState } from "react";
import { AppSelect } from "../../components/AppSelect";
import { hrShiftSpanProblem, type HrShift, type HrTimeOffRequest } from "../../data/hr";
import { createHrStore } from "../../data/hrStore";
import type { ComplyraApi } from "../../data/localApi";
import { shiftClockFromFacts } from "../../data/dueItems";
import { shiftSpanFromForm } from "../../data/shiftForm";
import { publishReadiness, shiftWhen } from "../../data/shiftSafeguards";
import type { SiteFacts } from "../../data/siteReview";
import { readinessReasonText } from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import { addIsoDays, coverageQueryWindow, dayHeading, weekDates } from "../coverage/coverageWeek";
import { checkAssignment, formatHours, overrideNote } from "../coverage/scheduleChecks";
import { useOvertimeLines } from "../employeeHub/useOvertimeLines";
import { useStaffReadiness } from "../readiness/useStaffReadiness";
import { useAssigneeClearanceWarning } from "../training/clearanceWarning";
import MobileSheet from "./MobileSheet";
import { staffPicksForShift, type SchedStaffChoice } from "./scheduling";

/** What the checks read. `null` = that read failed, and the sheet says so. */
type Checks = {
  shifts: HrShift[] | null;
  timeOff: HrTimeOffRequest[] | null;
  unclearedIds: ReadonlySet<string>;
};

/**
 * A new shift for one house, from the phone: the desktop board's "Add
 * someone", through the same store call and the same checks
 * (scheduleChecks). Double-booking blocks; overtime, not cleared and NOT
 * READY need a written reason, kept with the shift. As in the phone's own
 * Change sheet, people on approved time off are not listed.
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
  onSaved: (message: string) => void;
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
      api.listStaffNeedingClearance(site.id).catch(() => []),
    ]).then(([shifts, timeOff, clearance]) => {
      if (!current) return;
      setChecks({
        shifts: shifts?.filter((row) => row.status !== "cancelled") ?? null,
        timeOff,
        unclearedIds: new Set(clearance.filter((row) => !row.clearedForInRatio).map((row) => row.userId)),
      });
    });
    return () => {
      current = false;
    };
  }, [api, store, site.id, weekStart]);

  const span = shiftSpanFromForm(date, start, end);
  const spanProblem = span
    ? hrShiftSpanProblem(span.startsAt, span.endsAt)
    : "Choose two different shift times.";
  const picks = span
    ? staffPicksForShift({
        staff,
        todayIso,
        shift: { id: "", siteId: site.id, ...span },
        timeOff: checks?.timeOff ?? [],
        allShifts: checks?.shifts ?? [],
      })
    : [];
  // A new day or time can take the picked person off the list.
  const person = picks.some((pick) => pick.id === picked) ? staff.find((row) => row.id === picked) : undefined;
  const clearanceWarning = useAssigneeClearanceWarning(api, person?.id ?? null, person?.roleKey ?? null);
  const readiness = useStaffReadiness(
    person ? session : null,
    person?.roleKey ? [{ userId: person.id, roleKey: person.roleKey }] : [],
  );
  const lines = useOvertimeLines(session);
  const checking = !checks || (Boolean(person) && readiness.loading);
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
          uncleared: Boolean(clearanceWarning) || (person.roleKey === "dsp" && checks.unclearedIds.has(person.id)),
          lines,
          notReady: publishReadiness(readiness.byStaff, person.id, readinessReasonText),
        })
      : null;
  const needsReason = Boolean(check?.needsReason.length);
  // Without the shift list, a double-booking could not be seen.
  const canSave =
    !busy &&
    !spanProblem &&
    Boolean(check && checks?.shifts && check.blockers.length === 0) &&
    (!needsReason || Boolean(reason.trim()));

  const close = () => {
    if (!saving.current) onClose();
  };

  async function save() {
    if (!canSave || !span || !person || !check || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      await store.createShift({
        siteId: site.id,
        staffId: person.id,
        title: "Coverage",
        ...span,
        status: "published",
        notes: needsReason ? overrideNote(check.needsReason.map((row) => row.kind), reason) : null,
      });
      onSaved(
        `Saved and published: ${shiftWhen(span.startsAt, span.endsAt)}. ${person.name} was notified just now and will get reminders before it starts.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the shift.");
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
            onChange={setDate}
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
              onClick={() => {
                setStart(from ?? start);
                setEnd(to ?? end);
              }}
            >
              Use {block} hours
            </button>
          ))}
        </div>
        <div className="msh-field-pair">
          <label className="msh-field">
            <span>Starts</span>
            <input type="time" required value={start} onChange={(event) => setStart(event.target.value)} />
          </label>
          <label className="msh-field">
            <span>Ends</span>
            <input type="time" required value={end} onChange={(event) => setEnd(event.target.value)} />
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
              ...picks.map((pick) => ({ value: pick.id, label: pick.label })),
            ]}
          />
        </label>
        <p className="msh-section-note">
          {checks && !checks.timeOff
            ? "Approved time off could not be read. Check it before you save."
            : "Staff on approved time off for this shift are not listed."}
        </p>
        {checks && !checks.shifts && (
          <p className="msh-alert" role="alert">
            Other shifts could not be read, so double-booking cannot be checked. Close this and try again.
          </p>
        )}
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
            <span>Reason (kept with the shift)</span>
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
            {busy ? "Saving…" : "Save shift"}
          </button>
        </div>
      </form>
    </MobileSheet>
  );
}
