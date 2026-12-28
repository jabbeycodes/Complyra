import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Radio, RadioGroup } from "@ui-sdk/react/radio";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import type { HrShift, HrTimeOffRequest } from "../../data/hr";
import { createHrStore } from "../../data/hrStore";
import { DataContext } from "../../data/DataProvider";
import { recordScheduleChange, shiftActivityDetail } from "../coverage/scheduleActivityLog";
import { createOpenShiftStore, offerHoursToStaff } from "../../data/openShiftStore";
import { canStillOffer, cancelPostingQuestion, describeOpenShiftWhen, offerHoursQuestion, slotsLeft, unfilledRowLabel, type HrOpenShift } from "../../data/openShifts";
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
import { useWeekOffset } from "../coverage/useWeekOffset";
import { centralTodayIso, formatCentralTime } from "./mar";
import AddShiftSheet from "./AddShiftSheet";
import MobileSheet from "./MobileSheet";
import { ConfirmShiftRemoval, ShiftAckLine } from "../scheduling/ShiftSafeguards";
import { useMinuteClock } from "../scheduling/useMinuteClock";
import {
  TimeOffConflictError,
  notesWithPublishOverride,
  publishReadiness,
  shiftHasEnded,
  shiftWhen,
  uncheckedReadinessMessage,
  type OverlapShift,
  type PublishHoldKind,
} from "../../data/shiftSafeguards";
import { useStaffReadiness } from "../readiness/useStaffReadiness";
import { readinessReasonText } from "../../data/staffReadiness";
import { useAssigneeClearance } from "../training/clearanceWarning";
import { shiftNotesForDisplay, unreadChecksMessage } from "../coverage/scheduleChecks";
import { UnreadChecksNotice } from "../scheduling/UnreadChecksNotice";
import { AssigneeReadinessFlag } from "../readiness/ReadinessVerdict";
import {
  PHONE_TIME_OFF_REFUSAL,
  PICK_GROUP_LABELS,
  accountabilityLine,
  noOpenShiftsText,
  offeredSummary,
  openWeek,
  shiftCountText,
  shiftTimeLabel,
  staffPicksForShift,
  weekDayShifts,
  weekShiftsByHouse,
  yourShiftText,
  type OpenWeekItem,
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
 * directly as published. Every change writes its Activity log entry
 * (X7 d). The accountability line on every card is the
 * Phase 2 engine's rollup (getShiftAccountability) printed in words —
 * the state never rides on color alone.
 *
 * The staff picker adds the phone guard: a person with approved time
 * off overlapping the shift is not offered; a person already holding an
 * overlapping shift is listed with the clash in text and cannot be picked.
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
  const [weekOffset, setWeekOffset] = useWeekOffset("phoneSchedule");
  const weekStart = addIsoDays(currentWeekStart(), weekOffset * 7);
  // Every house's shifts (T724), so an empty house can say where they are.
  const [allShifts, setAllShifts] = useState<HrShift[]>([]);
  const [accountability, setAccountability] = useState<
    Map<string, ShiftAccountability>
  >(new Map());
  // T653: the same postings the desktop board shows. Null = not read.
  const [sitePostings, setSitePostings] = useState<HrOpenShift[] | null>([]);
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
  // The shift or posting whose details are open.
  const [detail, setDetail] = useState<OpenWeekItem | null>(null);
  const loadTicket = useRef(0);
  // X7 (d): reload the workspace after an Activity log entry so the log
  // shows it; absent outside the DataProvider (tests).
  const refreshWorkspace = useContext(DataContext)?.refresh ?? null;

  const canManage =
    canEditSiteReview(session.roleKey) || can(session, "hub.manage_schedule");
  // Posting is the database's own rule: only a schedule manager may offer hours.
  const canOffer = can(session, "hub.manage_schedule");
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
        setSitePostings(
          openings?.filter((row) => row.siteId === forSiteId && row.status === "open") ?? null,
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
  // Dated postings go under their day; weekly ones only in "Open shifts".
  const postings = useMemo(
    () => sitePostings?.filter((row) => row.kind === "temporary" && row.startsAt && row.endsAt) ?? null,
    [sitePostings],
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
  const now = useMinuteClock();
  const nowIso = now.toISOString();
  const open = openWeek({
    dates,
    shifts,
    postings: sitePostings,
    hours: site ? normalizeSiteFacts(site) : null,
    now,
  });
  const nameOf = (shift: HrShift) =>
    shift.staffId
      ? (nameById.get(shift.staffId) ?? accountability.get(shift.id)?.ownerName ?? "Staff")
      : null;
  /** Close the details first, so focus goes back to the card and not to a closed sheet. */
  const fromDetail = (next: () => void) => {
    flushSync(() => setDetail(null));
    next();
  };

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
      await recordScheduleChange(
        api,
        {
          action: "shift.cancelled",
          detail: shiftActivityDetail({
            who: shift.staffId ? (nameById.get(shift.staffId) ?? "Staff member") : null,
            siteName: site?.name,
            startsAt: shift.startsAt,
            endsAt: shift.endsAt,
          }),
          shiftId: shift.id,
        },
        refreshWorkspace,
      );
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

  /** Turn uncovered hours, or an unfilled row, into a posting staff can claim. */
  async function offerHours(startsAt: string, endsAt: string, row?: HrShift) {
    if (!siteId || busy) return;
    if (!(await confirmDialog(offerHoursQuestion(shiftWhen(startsAt, endsAt), site?.name ?? "This house")))) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const said = await offerHoursToStaff({
        store: openShiftStore,
        hrStore: createHrStore({ agencyId: session.agencyId, userId: session.userId }),
        siteId,
        startsAt,
        endsAt,
        title: row?.title,
        emptyRowId: row?.id,
      });
      setNotice(said);
      await load(siteId, weekStart);
      await recordScheduleChange(
        api,
        {
          action: "open_shift.posted",
          detail: shiftActivityDetail({ who: null, siteName: site?.name, startsAt, endsAt }),
          shiftId: row?.id ?? null,
        },
        refreshWorkspace,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not offer this shift to staff.");
    } finally {
      setBusy(false);
    }
  }

  async function saveAssignment(
    shift: HrShift,
    staffId: string,
    override?: { kinds: PublishHoldKind[]; reason: string },
  ) {
    const correcting = shiftHasEnded(shift.endsAt);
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
        override && correcting
          ? { staffId, correctionReason: override.reason }
          : override
          ? { staffId, notes: notesWithPublishOverride(shift.notes, override.kinds, override.reason) }
          : { staffId },
      );
      setAssignShift(null);
      setNotice(
        correcting
          ? `Past shift corrected: ${nameById.get(staffId) ?? "Staff member"} worked it. The reason is in the activity log.`
          : shift.status === "published"
          ? `${nameById.get(staffId) ?? "Staff member"} is on the shift now and was notified just now.`
          : `${nameById.get(staffId) ?? "Staff member"} is on the shift now.`,
      );
      await load(siteId, weekStart);
      await recordScheduleChange(
        api,
        {
          action: correcting ? "shift.corrected" : "shift.updated",
          detail: shiftActivityDetail({
            who: nameById.get(staffId) ?? "Staff member",
            siteName: site?.name,
            startsAt: shift.startsAt,
            endsAt: shift.endsAt,
          }),
          shiftId: shift.id,
        },
        refreshWorkspace,
      );
    } catch (err) {
      setError(err instanceof TimeOffConflictError ? PHONE_TIME_OFF_REFUSAL : err instanceof Error ? err.message : "Could not save the assignment.");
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
          onClick={() => setWeekOffset((o) => o - 1)}
        >
          ‹ Prev<span className="msh-week-word"> week</span>
        </button>
        <button
          type="button"
          className="msh-chip-button"
          onClick={() => setWeekOffset(0)}
        >
          This week
        </button>
        <button
          type="button"
          className="msh-chip-button"
          onClick={() => setWeekOffset((o) => o + 1)}
        >
          Next<span className="msh-week-word"> week</span> ›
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

      {loaded && !error && (
        <section className="msh-day-group" aria-labelledby="msh-open-shifts">
          <h3 id="msh-open-shifts" className="msh-day-heading">
            Open shifts ({open.items.length})
          </h3>
          {open.items.length === 0 ? (
            <p className="msh-sched-none">
              {noOpenShiftsText({
                week: open,
                siteName: site?.name ?? "this house",
                postingsRead: sitePostings !== null,
              })}
            </p>
          ) : (
            <div className="msh-list">
              {open.items.map((item) => (
                <button key={item.id} type="button" className="msh-row" onClick={() => setDetail(item)}>
                  <span className="msh-row-main">
                    <strong>{openItemTitle(item)}</strong>
                    <small>{openItemWhen(item)}</small>
                  </span>
                  <span className="msh-chevron" aria-hidden="true">
                    ›
                  </span>
                </button>
              ))}
            </div>
          )}
          {offeredSummary(open) && <p className="msh-sched-none">{offeredSummary(open)}</p>}
          {open.notCovered.length > 0 && (
            <p className="msh-sched-none">
              <strong>Not covered: {shiftCountText(open.notCovered.length)}.</strong> These are usual hours
              still ahead this week with nobody scheduled. They have not been offered to staff, so they are not in Open Shifts and
              nobody can claim them yet.
              {canOffer && " To offer one, tap Offer to staff under its day below."}
            </p>
          )}
        </section>
      )}

      {!loaded ? (
        <p className="msh-empty">Loading this week's coverage…</p>
      ) : emptyWeek && !(canOffer && open.notCovered.length > 0) ? null : (
        days.map((day) => {
          const offered = (postings ?? []).filter((row) => shiftTouchesDate(row.startsAt!, row.endsAt!, day.date));
          const notCovered = open.notCovered.filter((row) => row.date === day.date);
          // A week with nothing on it lists only the days there is something to offer.
          if (emptyWeek && notCovered.length === 0) return null;
          return (
          <section key={day.date} className="msh-day-group">
            <h3 className="msh-day-heading">
              {day.heading}
              {day.isToday ? " · Today" : ""}
            </h3>
            {!emptyWeek && day.rows.length === 0 && offered.length === 0 && (
              <p className="msh-section-note">No shifts published.</p>
            )}
            {!canOffer && notCovered.length > 0 && (
              <p className="msh-section-note">
                Not covered: {notCovered.map((row) => shiftTimeLabel(row.startsAt, row.endsAt)).join("; ")}
              </p>
            )}
            <div className="msh-list">
              {day.rows.map(({ shift, acc }) => {
                const assignee = nameOf(shift);
                return (
                  <div key={shift.id} className="msh-sched-card">
                    <button
                      type="button"
                      className="msh-sched-open"
                      onClick={() => setDetail({ kind: "shift", id: shift.id, shift })}
                    >
                      <span className="msh-row-main">
                        <strong>{assignee ?? unfilledRowLabel(shift, now)}</strong>
                        <small>
                          {shift.title ? `${shift.title} · ` : ""}
                          {shiftTimeOnDate(shift.startsAt, shift.endsAt, day.date)}
                        </small>
                        <span className="msh-sched-acc">
                          {acc
                            ? accountabilityLine(acc, nowIso)
                            : `${assignee ?? "Unowned"} · Accountability unavailable for this shift`}
                        </span>
                      </span>
                      <span className="msh-chevron" aria-hidden="true">
                        ›
                      </span>
                    </button>
                    {canManage && (
                      <div className="msh-sched-actions">
                        {canOffer && !shift.staffId && canStillOffer(shift.startsAt, now) && (
                          <button
                            type="button"
                            className="msh-chip-button"
                            disabled={busy}
                            onClick={() => void offerHours(shift.startsAt, shift.endsAt, shift)}
                          >
                            Offer to staff
                          </button>
                        )}
                        <button
                          type="button"
                          className="msh-chip-button"
                          disabled={busy}
                          onClick={() => setAssignShift(shift)}
                        >
                          {shiftHasEnded(shift.endsAt) ? "Correct past shift" : assignee ? "Change" : "Assign"}
                        </button>
                        {!shiftHasEnded(shift.endsAt) && (
                          <button
                            type="button"
                            className="msh-chip-button"
                            disabled={busy}
                            onClick={() => setRemoving(shift)}
                          >
                            Cancel shift
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {offered.map((posting) => (
                <div key={posting.id} className="msh-sched-card">
                  <button
                    type="button"
                    className="msh-sched-open"
                    onClick={() => setDetail({ kind: "posting", id: posting.id, posting })}
                  >
                    <span className="msh-row-main">
                      <strong>Posted, waiting for someone</strong>
                      <small>
                        {posting.title ? `${posting.title} · ` : ""}
                        {shiftTimeOnDate(posting.startsAt!, posting.endsAt!, day.date)}
                      </small>
                      <span className="msh-sched-acc">{placesText(posting)}</span>
                    </span>
                    <span className="msh-chevron" aria-hidden="true">
                      ›
                    </span>
                  </button>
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
              {canOffer &&
                notCovered.map((row) => {
                  const label = shiftTimeLabel(row.startsAt, row.endsAt);
                  return (
                    // Hours, not a shift: a plain row, so it never reads as one more shift card.
                    <div key={row.startsAt} className="msh-sched-gap">
                      <span>Not covered: {label}</span>
                      <button
                        type="button"
                        className="msh-chip-button"
                        aria-label={`Offer to staff: ${day.heading}, ${label}`}
                        disabled={busy}
                        onClick={() => void offerHours(row.startsAt, row.endsAt)}
                      >
                        Offer to staff
                      </button>
                    </div>
                  );
                })}
            </div>
          </section>
          );
        })
      )}

      {detail && (
        <ShiftDetailSheet
          item={detail}
          siteName={site?.name ?? ""}
          assignee={detail.kind === "shift" ? nameOf(detail.shift) : null}
          acc={accountability.get(detail.id) ?? null}
          canManage={canManage}
          canOffer={canOffer}
          busy={busy}
          onOffer={(shift) => fromDetail(() => void offerHours(shift.startsAt, shift.endsAt, shift))}
          onAssign={(shift) => fromDetail(() => setAssignShift(shift))}
          onCancelShift={(shift) => fromDetail(() => setRemoving(shift))}
          onCancelPosting={(posting) => fromDetail(() => void cancelPosting(posting))}
          onClose={() => setDetail(null)}
        />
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
          onSaved={(message, saved) => {
            setAdding(false);
            setNotice(message);
            void load(site.id, weekStart);
            if (saved) {
              void recordScheduleChange(
                api,
                {
                  action: saved.corrected ? "shift.corrected" : "shift.created",
                  detail: shiftActivityDetail({
                    who: saved.shift.staffId ? (nameById.get(saved.shift.staffId) ?? "Staff member") : null,
                    siteName: site.name,
                    startsAt: saved.shift.startsAt,
                    endsAt: saved.shift.endsAt,
                  }),
                  shiftId: saved.shift.id,
                },
                refreshWorkspace,
              );
            }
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
          allShifts={allShifts.map((row) => ({ ...row, siteName: sites.find((house) => house.id === row.siteId)?.name }))}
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

function placesText(posting: HrOpenShift): string {
  return `${slotsLeft(posting)} of ${posting.slots} ${posting.slots === 1 ? "place" : "places"} still open`;
}

function openItemTitle(item: OpenWeekItem): string {
  return item.kind === "shift" ? unfilledRowLabel(item.shift) : "Posted, waiting for someone";
}

/** "Fri, Sep 11 · 3:00 PM – 11:00 PM · Evening shift", or the weekly pattern of a permanent posting. */
function openItemWhen(item: OpenWeekItem): string {
  const { startsAt, endsAt, title } = item.kind === "shift" ? item.shift : item.posting;
  const when =
    startsAt && endsAt
      ? `${dayHeading(chicagoWallClock(startsAt).date)} · ${shiftTimeLabel(startsAt, endsAt)}`
      : item.kind === "posting"
        ? `Every week · ${describeOpenShiftWhen(item.posting)}`
        : "";
  return title ? `${when} · ${title}` : when;
}

/** Everything the board knows about one shift or posting, and what can be done with it. */
function ShiftDetailSheet({
  item,
  siteName,
  assignee,
  acc,
  canManage,
  canOffer,
  busy,
  onOffer,
  onAssign,
  onCancelShift,
  onCancelPosting,
  onClose,
}: {
  item: OpenWeekItem;
  siteName: string;
  assignee: string | null;
  acc: ShiftAccountability | null;
  canManage: boolean;
  canOffer: boolean;
  busy: boolean;
  onOffer: (shift: HrShift) => void;
  onAssign: (shift: HrShift) => void;
  onCancelShift: (shift: HrShift) => void;
  onCancelPosting: (posting: HrOpenShift) => void;
  onClose: () => void;
}) {
  const shift = item.kind === "shift" ? item.shift : null;
  const posting = item.kind === "posting" ? item.posting : null;
  // As on the card: a shift that is over is corrected, never cancelled.
  const ended = shift !== null && shiftHasEnded(shift.endsAt);
  const notes = canManage ? (shift ? shiftNotesForDisplay(shift.notes) : posting?.notes) : null;
  const facts: [string, string][] = [
    ["Who", assignee ?? openItemTitle(item)],
    ["When", openItemWhen(item)],
    ["House", siteName],
  ];
  if (shift) facts.push(["Status", shift.status === "published" ? "Published" : "Not published yet"]);
  if (posting) {
    facts.push(
      ["Places", placesText(posting)],
      [
        "How staff take it",
        posting.kind === "permanent" || posting.pickupMode === "approval"
          ? "Staff ask for it and a manager approves"
          : "First person to take it gets it",
      ],
      ["Posted by", posting.postedByName],
    );
  }
  if (acc) {
    facts.push([
      "Work due",
      acc.totalDue === 0 ? "Nothing due on this shift" : `${acc.doneCount} of ${acc.totalDue} done`,
    ]);
  }
  if (notes) facts.push(["Notes", notes]);
  return (
    <MobileSheet title="Shift details" backdropLabel="Close shift details" closeButton onClose={onClose}>
      <dl className="msh-sched-facts">
        {facts
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {shift && <ShiftAckLine shift={shift} />}
      {canManage && (
        <div className="msh-sched-actions">
          {shift && (
            <>
              {canOffer && !shift.staffId && canStillOffer(shift.startsAt) && (
                <button type="button" className="msh-chip-button" disabled={busy} onClick={() => onOffer(shift)}>
                  Offer to staff
                </button>
              )}
              <button type="button" className="msh-chip-button" disabled={busy} onClick={() => onAssign(shift)}>
                {ended ? "Correct past shift" : assignee ? "Change who is on it" : "Assign someone"}
              </button>
              {!ended && (
                <button type="button" className="msh-chip-button" disabled={busy} onClick={() => onCancelShift(shift)}>
                  Cancel shift
                </button>
              )}
            </>
          )}
          {posting && (
            <button type="button" className="msh-chip-button" disabled={busy} onClick={() => onCancelPosting(posting)}>
              Cancel posting
            </button>
          )}
        </div>
      )}
      {acc && acc.missingItems.length > 0 && (
        <>
          <h4 className="msh-day-heading">
            {Date.parse(acc.endsAt) <= Date.now() ? "Missing" : "Still to do"}
          </h4>
          <ul className="msh-sched-todo">
            {acc.missingItems.map((entry) => (
              <li key={entry.id}>
                {entry.label}, due {formatCentralTime(entry.dueAt)}
              </li>
            ))}
          </ul>
        </>
      )}
    </MobileSheet>
  );
}

/**
 * The staff picker for one shift: who may take it, with approved time off
 * left out and anyone already working then listed but not pickable (see
 * data/shiftEligibility.ts). A shift that is over is corrected here, with a
 * written reason.
 */
const HOLD_REASON_LABELS: Partial<Record<PublishHoldKind, string>> = {
  past: "Reason for the correction (kept with the shift)",
  outside: "Reason for covering from outside this house (kept with the shift)",
  unchecked: "Reason for publishing before readiness is checked (kept with the shift)",
  not_ready: "Reason for publishing while NOT READY (kept with the shift)",
};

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
  allShifts: OverlapShift[];
  shiftsUnread: boolean;
  /** Reads the week, its shifts and time off again. */
  onRetryChecks: () => Promise<void>;
  busy: boolean;
  currentName: string | null;
  onClose: () => void;
  onSave: (staffId: string, override?: { kinds: PublishHoldKind[]; reason: string }) => void;
}) {
  const correcting = shiftHasEnded(shift.endsAt);
  const picks = staffPicksForShift({ staff, todayIso, shift, timeOff: timeOff ?? [], allShifts, correction: correcting });
  const [picked, setPicked] = useState<string>(shift.staffId ?? "");
  // Batch 59: warn (never block) when the picked staffer is a DSP who is
  // not training-cleared yet. Clearance that could not be read does block.
  // A correction does not ask about clearance, so it is not read.
  const pickedStaff = staff.find((s) => s.id === picked);
  const clearance = useAssigneeClearance(api, correcting ? null : (pickedStaff?.id ?? null), pickedStaff?.roleKey ?? null);
  const dayLabel = dayHeading(chicagoWallClock(shift.startsAt).date);
  // T586: putting someone on an already-published shift publishes it to
  // them, so it passes the same readiness gate as a publish. No verdict yet
  // (loading, failed, never read) holds it exactly like NOT READY.
  const gated = !correcting && shift.status === "published" && Boolean(pickedStaff) && picked !== shift.staffId;
  const readiness = useStaffReadiness(
    gated ? session : null,
    gated && pickedStaff?.roleKey ? [{ userId: pickedStaff.id, roleKey: pickedStaff.roleKey }] : [],
  );
  const pickedReadiness = gated && pickedStaff
    ? publishReadiness(readiness.byStaff, pickedStaff.id, readinessReasonText)
    : [];
  const pick = picks.find((row) => row.id === picked);
  const outsideNote = gated && pick?.group === "outside" ? pick.note : null;
  const holdKinds: PublishHoldKind[] = [
    ...(correcting && picked && picked !== shift.staffId ? (["past"] as const) : []),
    ...(outsideNote ? (["outside"] as const) : []),
    ...(pickedReadiness === null ? (["unchecked"] as const) : pickedReadiness.length > 0 ? (["not_ready"] as const) : []),
  ];
  const [reason, setReason] = useState("");
  const checking = clearance.loading || (gated && readiness.loading);
  const [retrying, setRetrying] = useState(false);
  const unread = unreadChecksMessage({
    shifts: shiftsUnread,
    timeOff: !timeOff,
    clearance: clearance.unread,
    correction: correcting,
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
      title={correcting ? "Correct a past shift" : currentName ? "Change who is on this shift" : "Assign this shift"}
      backdropLabel="Close staff picker"
      onClose={onClose}
    >
        <p className="msh-section-note">
          {shift.title ? `${shift.title} · ` : ""}
          {dayLabel} · {shiftTimeLabel(shift.startsAt, shift.endsAt)}
          <br />
          {currentName ? `Currently: ${currentName}` : "Currently open"}
        </p>
        {correcting && (
          <p className="msh-section-note">
            This shift has already ended. Pick who really worked it and write why the record is being corrected.
          </p>
        )}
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
            {picks.map((pick, index) => {
              const selected = picked === pick.id;
              return (
                <Fragment key={pick.id}>
                {pick.group !== picks[index - 1]?.group && (
                  <p className="msh-day-heading">{PICK_GROUP_LABELS[pick.group]}</p>
                )}
                <Radio
                  value={pick.id}
                  disabled={pick.group === "unavailable"}
                  className={({ checked }) =>
                    `msh-row msh-sched-pick${checked ? " selected" : ""}`
                  }
                >
                  <span className="msh-row-main">
                    <strong>{pick.label}</strong>
                    {pick.note && <small className="msh-sched-warn">{pick.note}</small>}
                  </span>
                  {selected && <span className="msh-current">Selected</span>}
                </Radio>
                </Fragment>
              );
            })}
          </RadioGroup>
        )}
        {!correcting && timeOff && (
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
          staffId={correcting ? null : (pickedStaff?.id ?? null)}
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
            {holdKinds.includes("unchecked") && (
              <p className="msh-sched-warn" role="alert">
                {uncheckedReadinessMessage(pickedStaff?.name ?? "")}
              </p>
            )}
            <label className="msh-field">
              <span>
                {holdKinds.length > 1
                  ? "Reason for putting them on this shift (kept with the shift)"
                  : HOLD_REASON_LABELS[holdKinds[0]]}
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
            disabled={busy || !picked || picked === shift.staffId || pick?.group === "unavailable" || checking || Boolean(unread) || needsReason}
            onClick={() =>
              onSave(picked, holdKinds.length > 0 ? { kinds: holdKinds, reason: reason.trim() } : undefined)
            }
          >
            {busy ? "Saving…" : correcting ? "Save correction" : "Save assignment"}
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
