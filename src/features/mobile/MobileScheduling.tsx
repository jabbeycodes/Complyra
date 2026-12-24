import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { HrShift, HrTimeOffRequest } from "../../data/hr";
import { createHrStore } from "../../data/hrStore";
import { createOpenShiftStore } from "../../data/openShiftStore";
import { cancelPostingQuestion, type HrOpenShift } from "../../data/openShifts";
import { confirmDialog } from "../../components/ConfirmDialog";
import { AppSelect } from "../../components/AppSelect";
import { can } from "../../data/status";
import { canEditSiteReview, normalizeSiteFacts, type SiteFacts } from "../../data/siteReview";
import {
  accountabilityStateLabel,
  type ShiftAccountability,
} from "../../data/shiftAccountability";
import {
  addIsoDays,
  chicagoWallClock,
  coverageQueryWindow,
  currentWeekStart,
  dayHeading,
  shiftTimeOnDate,
  shiftTouchesDate,
  weekDates,
} from "../coverage/coverageWeek";
import { centralTodayIso, formatCentralTime } from "./mar";
import AddShiftSheet from "./AddShiftSheet";
import MobileSheet from "./MobileSheet";
import { ConfirmShiftRemoval } from "../scheduling/ShiftSafeguards";
import {
  notesWithPublishOverride,
  publishReadiness,
  shiftWhen,
  uncheckedReadinessMessage,
  type PublishHoldKind,
} from "../../data/shiftSafeguards";
import { useStaffReadiness } from "../readiness/useStaffReadiness";
import { readinessReasonText } from "../../data/staffReadiness";
import { useAssigneeClearance } from "../training/clearanceWarning";
import { unreadChecksMessage } from "../coverage/scheduleChecks";
import { UnreadChecksNotice } from "../scheduling/UnreadChecksNotice";
import { AssigneeReadinessFlag } from "../readiness/ReadinessVerdict";
import {
  accountabilityLine,
  shiftCountText,
  shiftTimeLabel,
  staffPicksForShift,
  weekDayShifts,
  weekShiftsByHouse,
  yourShiftText,
  type SchedStaffChoice,
} from "./scheduling";

/**
 * Mobile Scheduling — the manager's week coverage board on a phone.
 *
 * A phone layout over the desktop board's own stores and semantics
 * (features/coverage/SiteCoverageBoard): shifts load through the HR
 * store, assignments write the assignee of record with updateShift,
 * "Cancel shift" cancels the shift row exactly as the desktop button does,
 * and there is no publish step because the desktop board writes rows
 * directly as published. The accountability line on every card is the
 * Phase 2 engine's rollup (getShiftAccountability) printed in words —
 * the state never rides on color alone.
 *
 * The staff picker adds the phone guard: a person with approved time
 * off overlapping the shift is not offered; a person already holding an
 * overlapping shift is offered with the clash stated in text.
 */
export default function MobileScheduling({
  api,
  session,
  sites,
  staff,
  siteId,
  onSiteChange,
}: {
  api: ComplyraApi;
  session: SessionUser;
  /** With each house's usual shift hours, to say which are not covered. */
  sites: ({ id: string; name: string } & Partial<SiteFacts>)[];
  staff: SchedStaffChoice[];
  /** T672: the shell holds the picked house, so its header can name it. */
  siteId: string | null;
  onSiteChange: (siteId: string) => void;
}) {
  const todayIso = centralTodayIso();
  const [weekStart, setWeekStart] = useState<string>(() => currentWeekStart());
  // Every house's shifts (T724), so an empty house can say where they are.
  const [allShifts, setAllShifts] = useState<HrShift[]>([]);
  const [accountability, setAccountability] = useState<
    Map<string, ShiftAccountability>
  >(new Map());
  // T653: the same postings the desktop board shows. Null = not read.
  const [postings, setPostings] = useState<HrOpenShift[] | null>([]);
  // Null = could not be read: nobody is put on a shift until it is.
  const [timeOff, setTimeOff] = useState<HrTimeOffRequest[] | null>([]);
  // The last read of the shifts failed, so those on screen may be out of date.
  const [shiftsUnread, setShiftsUnread] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [assignShift, setAssignShift] = useState<HrShift | null>(null);
  // T588: the shift waiting on "Yes, cancel the shift".
  const [removing, setRemoving] = useState<HrShift | null>(null);
  /** The sheet that puts a new shift on this week. */
  const [adding, setAdding] = useState(false);
  const loadTicket = useRef(0);

  const canManage =
    canEditSiteReview(session.roleKey) || can(session, "hub.manage_schedule");
  const site = sites.find((row) => row.id === siteId) ?? null;
  const dates = useMemo(() => weekDates(weekStart), [weekStart]);
  const nameById = useMemo(
    () => new Map(staff.map((person) => [person.id, person.name])),
    [staff],
  );

  const openShiftStore = useMemo(
    () =>
      createOpenShiftStore({
        agencyId: session.agencyId,
        userId: session.userId,
        fullName: session.fullName,
        canManageSchedule: can(session, "hub.manage_schedule"),
        readOnly: session.roleKey === "auditor",
        canPostAgencyWide: false,
      }),
    [session],
  );

  const load = useCallback(
    async (forSiteId: string, forWeekStart: string) => {
      const ticket = ++loadTicket.current;
      const store = createHrStore({
        agencyId: session.agencyId,
        userId: session.userId,
      });
      const range = coverageQueryWindow(forWeekStart);
      try {
        const [rows, openings] = await Promise.all([
          store.listShifts(range.fromIso, range.toIso),
          openShiftStore.listOpenShifts().catch(() => null),
        ]);
        if (ticket !== loadTicket.current) return;
        setPostings(
          openings?.filter(
            (row) => row.siteId === forSiteId && row.kind === "temporary" && row.status === "open" && row.startsAt && row.endsAt,
          ) ?? null,
        );
        setAllShifts(rows.filter((row) => row.status !== "cancelled"));
        setShiftsUnread(false);
        // Accountability reads the same local coverage buckets the shift
        // list just loaded (the demo seed lands with that load), so it
        // runs after — the desktop board's order. A failed read leaves
        // the board usable without the lines.
        const rollups = await api
          .getShiftAccountability(forSiteId, range.fromIso, range.toIso)
          .catch(() => [] as ShiftAccountability[]);
        if (ticket !== loadTicket.current) return;
        setAccountability(new Map(rollups.map((row) => [row.shiftId, row])));
        const requests = await store
          .listTimeOffRequests({})
          .catch(() => null);
        if (ticket !== loadTicket.current) return;
        setTimeOff(requests);
        setError("");
      } catch (err) {
        if (ticket !== loadTicket.current) return;
        setShiftsUnread(true);
        setError(
          err instanceof Error ? err.message : "Could not load this week's coverage.",
        );
      } finally {
        if (ticket === loadTicket.current) setLoaded(true);
      }
    },
    [api, session, openShiftStore],
  );

  useEffect(() => {
    if (!siteId) return;
    setLoaded(false);
    void load(siteId, weekStart);
  }, [load, siteId, weekStart]);

  const shifts = useMemo(
    () => allShifts.filter((shift) => shift.siteId === siteId),
    [allShifts, siteId],
  );
  const { houses, noHouse } = useMemo(
    () => weekShiftsByHouse({ sites, shifts: allShifts, dates }),
    [sites, allShifts, dates],
  );
  const hereCount = houses.find((house) => house.id === siteId)?.count ?? 0;
  const elsewhere = houses.filter((house) => house.id !== siteId && house.count > 0);
  const elsewhereCount = elsewhere.reduce((sum, house) => sum + house.count, 0);

  const days = useMemo(
    () => weekDayShifts({ dates, shifts, accountability, todayIso }),
    [dates, shifts, accountability, todayIso],
  );
  // Seven "No shifts published." lines say no more than the one above them.
  const emptyWeek =
    hereCount === 0 &&
    !(postings ?? []).some((row) => dates.some((date) => shiftTouchesDate(row.startsAt!, row.endsAt!, date)));
  const nowIso = new Date().toISOString();

  async function takeOff(shift: HrShift) {
    if (!siteId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({
        agencyId: session.agencyId,
        userId: session.userId,
      });
      // The desktop board's own "Cancel shift": the shift row is cancelled.
      await store.updateShift(shift.id, { status: "cancelled" });
      setRemoving(null);
      setNotice(
        shift.staffId && shift.status === "published"
          ? `Shift cancelled. ${nameById.get(shift.staffId) ?? "The staff member"} was notified.`
          : "Shift cancelled.",
      );
      await load(siteId, weekStart);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not cancel this shift.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function cancelPosting(posting: HrOpenShift) {
    if (!siteId || busy) return;
    if (!(await confirmDialog(cancelPostingQuestion(posting, site?.name ?? "this house", null)))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await openShiftStore.cancelOpenShift(posting.id);
      setNotice("Posting cancelled. These hours are no longer offered to staff.");
      await load(siteId, weekStart);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not cancel this posting.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAssignment(
    shift: HrShift,
    staffId: string,
    override?: { kinds: PublishHoldKind[]; reason: string },
  ) {
    if (!siteId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const store = createHrStore({
        agencyId: session.agencyId,
        userId: session.userId,
      });
      // T586: a NOT READY (or unchecked) person put on a published shift
      // carries the manager's reason in the notes, as on the desktop.
      await store.updateShift(
        shift.id,
        override
          ? { staffId, notes: notesWithPublishOverride(shift.notes, override.kinds, override.reason) }
          : { staffId },
      );
      setAssignShift(null);
      setNotice(
        shift.status === "published"
          ? `${nameById.get(staffId) ?? "Staff member"} is on the shift now and was notified just now.`
          : `${nameById.get(staffId) ?? "Staff member"} is on the shift now.`,
      );
      await load(siteId, weekStart);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the assignment.");
    } finally {
      setBusy(false);
    }
  }

  if (sites.length === 0) {
    return <p className="msh-empty">No houses are in your scope.</p>;
  }

  return (
    <div>
      {sites.length > 1 ? (
        <label className="msh-field">
          <span>House</span>
          <AppSelect
            value={siteId ?? ""}
            onChange={(next) => {
              onSiteChange(next);
              setNotice("");
            }}
            ariaLabel="House"
            options={sites.map((row) => ({
              value: row.id,
              label: row.name,
            }))}
          />
        </label>
      ) : (
        site && <p className="msh-section-note">{site.name} · week coverage</p>
      )}

      <div className="msh-weeknav" role="group" aria-label="Week">
        <button
          type="button"
          className="msh-chip-button"
          onClick={() => setWeekStart(addIsoDays(weekStart, -7))}
        >
          ‹ Prev week
        </button>
        <button
          type="button"
          className="msh-chip-button"
          onClick={() => setWeekStart(currentWeekStart())}
        >
          This week
        </button>
        <button
          type="button"
          className="msh-chip-button"
          onClick={() => setWeekStart(addIsoDays(weekStart, 7))}
        >
          Next week ›
        </button>
      </div>
      <p className="msh-section-note">
        {dayHeading(dates[0])} to {dayHeading(dates[6])} · The person on a
        shift is accountable for everything due in its window.
      </p>
      {canManage && site && (
        <button
          type="button"
          className="msh-button primary block"
          disabled={busy}
          onClick={() => {
            setNotice("");
            setAdding(true);
          }}
        >
          Assign a shift
        </button>
      )}

      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="msh-section-note" role="status">
          {notice}
        </p>
      )}

      {loaded && postings === null && (
        <p className="msh-alert" role="alert">
          Shifts offered to staff could not be read, so they are missing below.
        </p>
      )}

      {loaded && !error && (
        <div className="msh-week-houses" role="status">
          <p>
            <strong>
              {site?.name}: {hereCount === 0 ? "no shifts" : shiftCountText(hereCount)} this week.
            </strong>
            {elsewhereCount > 0 && ` Other houses: ${shiftCountText(elsewhereCount)}.`}
            {noHouse > 0 &&
              canManage &&
              ` ${shiftCountText(noHouse)} saved without a house: open Team Schedule to set it.`}
          </p>
          {hereCount === 0 &&
            elsewhere.map((house) => (
              <button
                key={house.id}
                type="button"
                className="msh-chip-button"
                onClick={() => {
                  onSiteChange(house.id);
                  setNotice("");
                }}
              >
                Show {house.name} ({shiftCountText(house.count)})
              </button>
            ))}
        </div>
      )}

      {!loaded ? (
        <p className="msh-empty">Loading this week's coverage…</p>
      ) : emptyWeek ? null : (
        days.map((day) => {
          const offered = (postings ?? []).filter((row) => shiftTouchesDate(row.startsAt!, row.endsAt!, day.date));
          return (
          <section key={day.date} className="msh-day-group">
            <h3 className="msh-day-heading">
              {day.heading}
              {day.isToday ? " · Today" : ""}
            </h3>
            {day.rows.length === 0 && offered.length === 0 && (
              <p className="msh-section-note">No shifts published.</p>
            )}
            <div className="msh-list">
              {day.rows.map(({ shift, acc }) => {
                const assignee = shift.staffId
                  ? (nameById.get(shift.staffId) ?? acc?.ownerName ?? "Staff")
                  : null;
                return (
                  <div key={shift.id} className="msh-sched-card">
                    <strong>{assignee ?? "Open, not offered to staff"}</strong>
                    <small>
                      {shift.title ? `${shift.title} · ` : ""}
                      {shiftTimeOnDate(shift.startsAt, shift.endsAt, day.date)}
                    </small>
                    {acc ? (
                      <p className="msh-sched-acc">
                        {accountabilityLine(acc, nowIso)}
                      </p>
                    ) : (
                      <p className="msh-sched-acc">
                        {assignee
                          ? `${assignee} · Accountability unavailable for this shift`
                          : "Unowned · Accountability unavailable for this shift"}
                      </p>
                    )}
                    {canManage && (
                      <div className="msh-sched-actions">
                        <button
                          type="button"
                          className="msh-chip-button"
                          disabled={busy}
                          onClick={() => setAssignShift(shift)}
                        >
                          {assignee ? "Change" : "Assign"}
                        </button>
                        <button
                          type="button"
                          className="msh-chip-button"
                          disabled={busy}
                          onClick={() => setRemoving(shift)}
                        >
                          Cancel shift
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
              {offered.map((posting) => (
                <div key={posting.id} className="msh-sched-card">
                  <strong>Posted, waiting for someone</strong>
                  <small>
                    {posting.title ? `${posting.title} · ` : ""}
                    {shiftTimeOnDate(posting.startsAt!, posting.endsAt!, day.date)}
                  </small>
                  <p className="msh-sched-acc">
                    {posting.slots - posting.filledCount} of {posting.slots} {posting.slots === 1 ? "place" : "places"} still open
                  </p>
                  {canManage && (
                    <div className="msh-sched-actions">
                      <button
                        type="button"
                        className="msh-chip-button"
                        disabled={busy}
                        onClick={() => void cancelPosting(posting)}
                      >
                        Cancel posting
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>
          );
        })
      )}

      {removing && (
        <ConfirmShiftRemoval
          description={shiftWhen(removing.startsAt, removing.endsAt)}
          staffName={removing.staffId ? nameById.get(removing.staffId) ?? "Staff member" : null}
          published={removing.status === "published"}
          busy={busy}
          onConfirm={() => void takeOff(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {adding && site && (
        <AddShiftSheet
          api={api}
          session={session}
          site={site}
          facts={normalizeSiteFacts(site)}
          siteNames={sites}
          staff={staff}
          weekStart={weekStart}
          todayIso={todayIso}
          onClose={() => setAdding(false)}
          onSaved={(message) => {
            setAdding(false);
            setNotice(message);
            void load(site.id, weekStart);
          }}
        />
      )}
      {assignShift && (
        <AssignSheet
          api={api}
          session={session}
          shift={assignShift}
          staff={staff}
          todayIso={todayIso}
          timeOff={timeOff}
          allShifts={shifts}
          shiftsUnread={shiftsUnread}
          onRetryChecks={() => load(assignShift.siteId ?? siteId ?? "", weekStart)}
          busy={busy}
          currentName={
            assignShift.staffId
              ? (nameById.get(assignShift.staffId) ?? "Staff")
              : null
          }
          onClose={() => setAssignShift(null)}
          onSave={(staffId, override) => void saveAssignment(assignShift, staffId, override)}
        />
      )}
    </div>
  );
}

/**
 * The staff picker for one shift: who may take it, with approved
 * time-off overlaps excluded and overlapping assignments flagged in
 * text (see scheduling.ts for the rules).
 */
function AssignSheet({
  api,
  session,
  shift,
  staff,
  todayIso,
  timeOff,
  allShifts,
  shiftsUnread,
  onRetryChecks,
  busy,
  currentName,
  onClose,
  onSave,
}: {
  api: ComplyraApi;
  session: SessionUser;
  shift: HrShift;
  staff: SchedStaffChoice[];
  todayIso: string;
  /** Null = could not be read. */
  timeOff: HrTimeOffRequest[] | null;
  allShifts: HrShift[];
  shiftsUnread: boolean;
  /** Reads the week, its shifts and time off again. */
  onRetryChecks: () => Promise<void>;
  busy: boolean;
  currentName: string | null;
  onClose: () => void;
  onSave: (staffId: string, override?: { kinds: PublishHoldKind[]; reason: string }) => void;
}) {
  const picks = useMemo(
    () => staffPicksForShift({ staff, todayIso, shift, timeOff: timeOff ?? [], allShifts }),
    [staff, todayIso, shift, timeOff, allShifts],
  );
  const [picked, setPicked] = useState<string>(shift.staffId ?? "");
  // Batch 59: warn (never block) when the picked staffer is a DSP who is
  // not training-cleared yet. Clearance that could not be read does block.
  const pickedStaff = staff.find((s) => s.id === picked);
  const clearance = useAssigneeClearance(api, pickedStaff?.id ?? null, pickedStaff?.roleKey ?? null);
  const dayLabel = dayHeading(chicagoWallClock(shift.startsAt).date);
  // T586: putting someone on an already-published shift publishes it to
  // them, so it passes the same readiness gate as a publish. No verdict yet
  // (loading, failed, never read) holds it exactly like NOT READY.
  const gated = shift.status === "published" && Boolean(pickedStaff) && picked !== shift.staffId;
  const readiness = useStaffReadiness(
    gated ? session : null,
    gated && pickedStaff?.roleKey ? [{ userId: pickedStaff.id, roleKey: pickedStaff.roleKey }] : [],
  );
  const pickedReadiness = gated && pickedStaff
    ? publishReadiness(readiness.byStaff, pickedStaff.id, readinessReasonText)
    : [];
  const holdKinds: PublishHoldKind[] =
    pickedReadiness === null ? ["unchecked"] : pickedReadiness.length > 0 ? ["not_ready"] : [];
  const [reason, setReason] = useState("");
  const checking = clearance.loading || (gated && readiness.loading);
  const [retrying, setRetrying] = useState(false);
  const unread = unreadChecksMessage({
    shifts: shiftsUnread,
    timeOff: !timeOff,
    clearance: clearance.unread,
  });
  async function retryChecks() {
    setRetrying(true);
    if (clearance.unread) clearance.retry();
    await onRetryChecks();
    setRetrying(false);
  }
  const needsReason = holdKinds.length > 0 && !reason.trim();

  return (
    <MobileSheet
      title={currentName ? "Change who is on this shift" : "Assign this shift"}
      backdropLabel="Close staff picker"
      onClose={onClose}
    >
        <p className="msh-section-note">
          {shift.title ? `${shift.title} · ` : ""}
          {dayLabel} · {shiftTimeLabel(shift.startsAt, shift.endsAt)}
          <br />
          {currentName ? `Currently: ${currentName}` : "Currently open"}
        </p>
        {picks.length === 0 ? (
          <p className="msh-empty">
            Nobody can be offered this shift right now — everyone eligible
            is on approved time off.
          </p>
        ) : (
          <RadioGroup
            className="msh-list"
            aria-label="Who is working"
            value={picked === "" ? null : picked}
            onValueChange={(v) => setPicked(v ?? "")}
          >
            {picks.map((pick) => {
              const selected = picked === pick.id;
              return (
                <Radio
                  key={pick.id}
                  value={pick.id}
                  className={({ checked }) =>
                    `msh-row msh-sched-pick${checked ? " selected" : ""}`
                  }
                >
                  <span className="msh-row-main">
                    <strong>{pick.label}</strong>
                    {pick.overlapWarning && (
                      <small className="msh-sched-warn">{pick.overlapWarning}</small>
                    )}
                  </span>
                  {selected && <span className="msh-current">Selected</span>}
                </Radio>
              );
            })}
          </RadioGroup>
        )}
        {timeOff && (
          <p className="msh-section-note">
            Staff on approved time off for this shift are not listed.
          </p>
        )}
        <UnreadChecksNotice phone message={unread} retrying={retrying} onRetry={() => void retryChecks()} />
        {clearance.warning && (
          <p className="msh-sched-warn" role="alert">
            {clearance.warning}
          </p>
        )}
        <AssigneeReadinessFlag
          staffId={pickedStaff?.id ?? null}
          roleKey={pickedStaff?.roleKey ?? null}
          className="msh-sched-warn readiness-flag"
        />
        {checking && (
          <p className="msh-section-note" role="status">
            Checking {pickedStaff?.name ?? "this person"}&rsquo;s readiness…
          </p>
        )}
        {!checking && holdKinds.length > 0 && (
          <>
            {holdKinds[0] === "unchecked" && (
              <p className="msh-sched-warn" role="alert">
                {uncheckedReadinessMessage(pickedStaff?.name ?? "")}
              </p>
            )}
            <label className="msh-field">
              <span>
                {holdKinds[0] === "unchecked"
                  ? "Reason for publishing before readiness is checked (kept with the shift)"
                  : "Reason for publishing while NOT READY (kept with the shift)"}
              </span>
              <textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
          </>
        )}
        <div className="msh-form-actions">
          <button type="button" className="msh-button secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="msh-button primary"
            disabled={busy || !picked || picked === shift.staffId || checking || Boolean(unread) || needsReason}
            onClick={() =>
              onSave(picked, holdKinds.length > 0 ? { kinds: holdKinds, reason: reason.trim() } : undefined)
            }
          >
            {busy ? "Saving…" : "Save assignment"}
          </button>
        </div>
    </MobileSheet>
  );
}

/**
 * Read-only accountability detail for the signed-in person's own shift —
 * where the Today strip lands for non-managers. The same engine rollup
 * the board prints; no management actions exist here.
 */
export function MobileYourShiftDetail({
  acc,
  siteName,
}: {
  acc: ShiftAccountability;
  siteName: string;
}) {
  const text = yourShiftText(acc);
  return (
    <div>
      <div className="msh-sched-card static">
        <strong>{text.title}</strong>
        <small>
          {siteName ? `${siteName} · ` : ""}
          {accountabilityStateLabel(acc.state)}
        </small>
        <p className="msh-sched-acc">{text.detail}</p>
      </div>
      <h3 className="msh-pass-title">What this shift carries</h3>
      {acc.totalDue === 0 ? (
        <p className="msh-empty">Nothing is due in this shift's window.</p>
      ) : acc.missingItems.length === 0 ? (
        <p className="msh-empty">
          All complete — everything due on this shift is recorded.
        </p>
      ) : (
        <div className="msh-list">
          {acc.missingItems.map((item) => (
            <div key={item.id} className="msh-row static">
              <span className="msh-row-main">
                <strong>{item.label}</strong>
                <small>Due {formatCentralTime(item.dueAt)} Central</small>
              </span>
              <span className="msh-status-text">Still to do</span>
            </div>
          ))}
        </div>
      )}
      <p className="msh-section-note">
        Your manager sees this same list on the Scheduling board.
      </p>
    </div>
  );
}
