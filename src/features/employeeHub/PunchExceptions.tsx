/**
 * Punch exceptions dashboard — filterable list of kiosk/time-clock
 * exceptions for managers, rendered inside the Attendance tab.
 *
 * Consumes Worker 1's `detectPunchExceptions` (kiosk-focused flags),
 * merges the legacy `detectExceptions` late/early/missed/overlap signals
 * (deduped — kiosk rows win), plus `findAutoClockoutCandidates` for
 * still-open clock-ins. (The timecard score moved to the time exception
 * queue, where it always carries its formula.)
 *
 * Each row carries a flag chip and one-tap actions that reuse the existing
 * punch-correction flow:
 *  - "Approve as-is" files a no-change correction and approves it, leaving
 *    an audit trail in Timecard Review.
 *  - "Flag" opens an inline correction request; the staff member is
 *    notified via the hr.punch_exception event.
 * Weekly hours drive overtime notifications from the agency's rule settings
 * (36h approaching and a 41h flag line by default). The day-level "Over
 * schedule" flag (worked longer than scheduled that day) never notifies.
 *
 * A "Remote" filter lists punches made from a personal device under a
 * hub.remote_punch grant. Remote punches are reviewable here but are never
 * scoring demerits — they are not fed into scoreTimecard.
 *
 * `initialExceptions` seeds the first render (tests / SSR).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, Flag } from "lucide-react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { Empty } from "../../components";
import { AppSelect } from "../../components/AppSelect";
import { createSupabaseBrowserClient } from "../../data/index";
import { centralTodayIso } from "../../data/menuRecords";
import { detectExceptions, weeklyHoursStatus } from "../../data/hr";
import { workWeekStart } from "../coverage/scheduleChecks";
import { formatHours, overtimeFlagHours, workWeekRangeLabel } from "../../data/rules";
import { useOperatingRules, useOvertimeLines } from "./useOvertimeLines";
import type { HrPunch, HrPunchRules, HrShift } from "../../data/hr";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";
import { emitHrEvent } from "../notifications/useNotifications";
import { overtimeAlertPayload, overtimeApproachingPayload, punchExceptionPayload } from "../notifications/notify";
import {
  adaptKioskStore,
  isKioskStoreAvailable,
} from "./kioskContracts";
import {
  detectPunchExceptions,
  findAutoClockoutCandidates,
  remotePunchRows,
  type PunchException,
  type PunchExceptionKind,
} from "./punchInsights";
import type { HubSite, HubStaffEntry } from "./EmployeeHubPage";
import { addDaysIso } from "../../data/menuRecords";
import {
  agencyDaysRange,
  agencyInputToIso,
  formatAgencyDate,
  formatAgencyTime,
  isoToAgencyInput,
} from "../../data/agencyTime";

/** Display kinds: Worker 1's flags plus legacy overlap (kiosk detection
 *  doesn't flag overlaps; the legacy signal still does). */
type DisplayKind = PunchExceptionKind;

const KIND_LABELS: Record<DisplayKind, string> = {
  late: "Late",
  early: "Early",
  missed_punch: "Missed punch",
  offline: "Offline",
  auto_clockout: "Still clocked in",
  overtime_trending: "Over schedule",
  overlap: "Overlap",
  remote: "Remote",
};

const KIND_STATUS_CLASS: Record<DisplayKind, string> = {
  late: "overdue",
  early: "due_soon",
  missed_punch: "missing",
  offline: "pending",
  auto_clockout: "locked",
  overtime_trending: "due_soon",
  overlap: "pending",
  remote: "info",
};

/** Legacy hr.ts ExceptionKind → display kind (null = not shown here). */
const LEGACY_KIND_MAP: Record<string, DisplayKind | null> = {
  late_clock_in: "late",
  early_clock_out: "early",
  missed_punch: "missed_punch",
  overlapping_punch: "overlap",
  timecard_unapproved_at_lock: null,
};

function fmtTime(iso: string): string {
  return formatAgencyTime(iso);
}

function fmtDateTime(iso: string): string {
  return `${formatAgencyDate(iso, { year: false })} · ${fmtTime(iso)}`;
}

/** datetime-local value on the agency clock (pairs with agencyInputToIso). */
function toLocalInputValue(iso: string): string {
  return isoToAgencyInput(iso);
}

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

export function PunchExceptions({
  session,
  store,
  staffList,
  sites,
  initialExceptions,
  onChanged,
  onApproachingOvertimeCount,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  initialExceptions?: PunchException[];
  onChanged?: () => void;
  /**
   * Time exception system: the "approaching overtime" tile rides the same
   * strip because this card already computes the week's hours — told the
   * count of staff at or past the agency's approaching line.
   */
  onApproachingOvertimeCount?: (count: number) => void;
}) {
  const notifyClient = useMemo(() => createSupabaseBrowserClient(), []);
  const overtimeLines = useOvertimeLines(session);
  const operating = useOperatingRules(session);
  const flagHours = overtimeFlagHours(overtimeLines);
  const weekRange = workWeekRangeLabel(overtimeLines.weekStartsOn);
  const kiosk = useMemo(() => adaptKioskStore(store), [store]);
  const kioskAvailable = isKioskStoreAvailable(store);
  const [date, setDate] = useState(centralTodayIso());
  const [siteFilter, setSiteFilter] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | DisplayKind>("all");
  const [exceptions, setExceptions] = useState<PunchException[]>(initialExceptions ?? []);
  const [punchesByStaff, setPunchesByStaff] = useState<Record<string, HrPunch[]>>({});
  const [shifts, setShifts] = useState<HrShift[]>([]);
  const [rules, setRules] = useState<HrPunchRules | null>(null);
  const [candidates, setCandidates] = useState<
    { punch: HrPunch; shift: HrShift; clockOutAt: string }[]
  >([]);
  const [weekMinutesByStaff, setWeekMinutesByStaff] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(!initialExceptions);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [flaggingId, setFlaggingId] = useState<string | null>(null);
  const [flagKind, setFlagKind] = useState<"in" | "out">("out");
  const [flagAt, setFlagAt] = useState("");
  const [flagReason, setFlagReason] = useState("");
  const emittedAlerts = useRef<Set<string>>(new Set());

  const visibleStaff = useMemo(
    () => staffList.filter((s) => !siteFilter || s.siteId === siteFilter),
    [staffList, siteFilter],
  );

  const staffName = (userId: string): string =>
    staffList.find((s) => s.userId === userId)?.fullName ?? "Unknown staff";

  useEffect(() => {
    if (initialExceptions) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    // Seven agency days ending on the selected one, as real instants.
    const { from: fromIso, to: toIso } = agencyDaysRange(addDaysIso(date, -6), date);
    // The last night's clock-out is on the morning after: read on for it, and
    // keep only what closes a clock-in from these days.
    const readTo = agencyDaysRange(addDaysIso(date, 1)).to;
    const closing = (rows: HrPunch[]) => {
      const inOrder = [...rows].sort((a, b) => Date.parse(a.punchedAt) - Date.parse(b.punchedAt));
      const after = inOrder.findIndex((p) => Date.parse(p.punchedAt) > Date.parse(toIso));
      if (after < 0) return inOrder;
      return inOrder.slice(0, inOrder[after].kind === "out" ? after + 1 : after);
    };
    const nowIso = new Date().toISOString();

    (async () => {
      try {
        const [punchLists, dayShifts, punchRules] = await Promise.all([
          Promise.all(
            visibleStaff.map((s) =>
              store.listPunches(s.userId, fromIso, readTo).then(closing).catch(() => [] as HrPunch[]),
            ),
          ),
          store.listShifts(fromIso, toIso).catch(() => [] as HrShift[]),
          kioskAvailable ? kiosk.getPunchRules().catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        const punches = punchLists.flat();
        const byStaff: Record<string, HrPunch[]> = {};
        visibleStaff.forEach((s, i) => {
          byStaff[s.userId] = punchLists[i];
        });
        setPunchesByStaff(byStaff);
        setShifts(dayShifts);
        setRules(punchRules);

        // Kiosk-focused exceptions (Worker 1), then the legacy
        // late/early/missed/overlap signals merged in and deduped
        // (kiosk rows win — they carry punch ids).
        const kioskExceptions = detectPunchExceptions({
          punches,
          shifts: dayShifts,
          rules: punchRules,
          nowIso,
        });
        const legacy = detectExceptions({
          punches,
          shifts: dayShifts,
          timecardApprovals: [],
          payPeriods: [],
          nowIso,
          lateClockInMinutes: operating.lateClockInMinutes,
        });
        const seen = new Set(kioskExceptions.map((e) => `${e.staffId}:${e.kind}:${e.at}`));
        const merged: PunchException[] = [...kioskExceptions];
        for (const ex of legacy) {
          const kind = LEGACY_KIND_MAP[ex.kind];
          if (!kind) continue;
          const key = `${ex.staffId}:${kind}:${ex.at}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push({
            kind,
            staffId: ex.staffId,
            detail: ex.detail,
            at: ex.at,
            punchId: null,
          });
        }
        // Remote punches (personal device) — reviewable here, never
        // scoring demerits, so they merge as their own kind.
        for (const row of remotePunchRows(punches)) {
          const key = `${row.staffId}:${row.kind}:${row.at}`;
          if (seen.has(key)) continue;
          seen.add(key);
          merged.push(row);
        }
        merged.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.kind < b.kind ? -1 : 1));
        setExceptions(merged);

        // Auto-clock-out candidates: open clock-ins past shift end + buffer.
        const openIns = new Map<string, HrPunch>();
        const sorted = [...punches].sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : 1));
        for (const p of sorted) {
          if (p.kind === "in") openIns.set(p.staffId, p);
          else openIns.delete(p.staffId);
        }
        setCandidates(
          findAutoClockoutCandidates({
            openPunches: [...openIns.values()],
            shifts: dayShifts,
            rules: punchRules,
            nowIso,
          }),
        );

        // Minutes this work week per staff member (Sunday or Monday, from settings).
        const weekStartMs = Date.parse(agencyDaysRange(workWeekStart(date, overtimeLines.weekStartsOn)).from);
        const weekMin: Record<string, number> = {};
        for (const [staffId, list] of Object.entries(byStaff)) {
          let mins = 0;
          const open: HrPunch[] = [];
          const thisWeek = list.filter((p) => Date.parse(p.punchedAt) >= weekStartMs);
          for (const p of [...thisWeek].sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : 1))) {
            if (p.kind === "in") open.push(p);
            else {
              const first = open.shift();
              if (first) mins += Math.max(0, Math.round((Date.parse(p.punchedAt) - Date.parse(first.punchedAt)) / 60_000));
            }
          }
          for (const rest of open) {
            mins += Math.max(0, Math.round((Date.parse(nowIso) - Date.parse(rest.punchedAt)) / 60_000));
          }
          weekMin[staffId] = mins;
        }
        setWeekMinutesByStaff(weekMin);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(errMessage(err, "Could not load punch exceptions."));
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, date, siteFilter, visibleStaff, kioskAvailable, overtimeLines, operating.lateClockInMinutes]);

  // Weekly overtime notifications from the agency's lines. Once per staff
  // member, week and status while the dashboard is open; the server dedupes too.
  useEffect(() => {
    if (!notifyClient) return;
    const weekLabel = workWeekStart(date, overtimeLines.weekStartsOn);
    for (const [staffId, minutes] of Object.entries(weekMinutesByStaff)) {
      const hours = minutes / 60;
      const status = weeklyHoursStatus(hours, overtimeLines);
      if (status === "ok") continue;
      const key = `${staffId}:${weekLabel}:${status}`;
      if (emittedAlerts.current.has(key)) continue;
      emittedAlerts.current.add(key);
      if (status === "approaching") {
        void emitHrEvent(
          notifyClient,
          overtimeApproachingPayload({
            agencyId: session.agencyId,
            userId: staffId,
            staffId,
            staffName: staffName(staffId),
            hoursWorked: hours,
            weekLabel,
            forStaffMember: true,
            flagHours,
            weekRange,
          }),
        );
      }
      for (const roleKey of ["house_manager", "program_manager"]) {
        void emitHrEvent(
          notifyClient,
          status === "overtime"
            ? overtimeAlertPayload({
                agencyId: session.agencyId,
                roleKey,
                staffId,
                staffName: staffName(staffId),
                hoursWorked: hours,
                thresholdHours: flagHours,
                weekLabel,
              })
            : overtimeApproachingPayload({
                agencyId: session.agencyId,
                roleKey,
                staffId,
                staffName: staffName(staffId),
                hoursWorked: hours,
                weekLabel,
                forStaffMember: false,
                flagHours,
                weekRange,
              }),
        );
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekMinutesByStaff, notifyClient, date, overtimeLines, flagHours, weekRange]);

  useEffect(() => {
    if (!onApproachingOvertimeCount) return;
    onApproachingOvertimeCount(
      Object.values(weekMinutesByStaff).filter((m) => weeklyHoursStatus(m / 60, overtimeLines) !== "ok").length,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekMinutesByStaff, overtimeLines]);


  const filtered = kindFilter === "all" ? exceptions : exceptions.filter((e) => e.kind === kindFilter);
  const kindsPresent = useMemo(
    () => [...new Set(exceptions.map((e) => e.kind))],
    [exceptions],
  );

  /** Approve the punch as-is: file a no-change correction and approve it,
   *  leaving the audit trail in Timecard Review. */
  const approveAsIs = async (ex: PunchException) => {
    if (!ex.punchId) return;
    setBusy(true);
    setError("");
    try {
      await store.approvePunchAsIs(ex.punchId, `Manager approved as-is: ${ex.detail}`);
      setExceptions((prev) => prev.filter((e) => e !== ex));
      onChanged?.();
    } catch (err) {
      setError(errMessage(err, "Could not approve the punch."));
    } finally {
      setBusy(false);
    }
  };

  const openFlagForm = (ex: PunchException) => {
    setFlaggingId(ex.punchId);
    setFlagKind("out");
    setFlagAt(toLocalInputValue(ex.at));
    setFlagReason("");
  };

  const submitFlag = async (ex: PunchException) => {
    if (!ex.punchId) return;
    if (!flagAt || !flagReason.trim()) {
      setError("Pick the correct time and add a reason.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const correction = await store.requestPunchCorrection(ex.punchId, {
        requestedKind: flagKind,
        requestedAt: agencyInputToIso(flagAt) ?? new Date(flagAt).toISOString(),
        reason: flagReason.trim(),
      });
      if (notifyClient) {
        void emitHrEvent(
          notifyClient,
          punchExceptionPayload({
            agencyId: session.agencyId,
            userId: ex.staffId,
            correctionId: correction.id,
            title: "Your punch was flagged for review",
            body: `${staffName(session.userId)} flagged your ${flagKind === "in" ? "clock-in" : "clock-out"} on ${fmtDateTime(ex.at)}: ${flagReason.trim()}`,
          }),
        );
      }
      setFlaggingId(null);
      setFlagReason("");
      setExceptions((prev) => prev.filter((e) => e !== ex));
      onChanged?.();
    } catch (err) {
      setError(errMessage(err, "Could not flag the punch."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="Punch exceptions" style={{ marginTop: 16 }}>
      <div className="hub-row">
        <div>
          <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <AlertTriangle size={18} aria-hidden="true" /> Punch exceptions
          </h2>
          <p className="hub-sub">
            Kiosk and time-clock flags from the last 7 days. Approving files a
            no-change correction for the audit trail; flagging requests a
            correction through the usual flow.
          </p>
        </div>
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      <div className="hub-form" style={{ marginBottom: 12 }}>
        <label>
          Date
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          Site
          <AppSelect
            value={siteFilter}
            onChange={setSiteFilter}
            options={[
              { value: "", label: "All sites" },
              ...sites.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </label>
      </div>
      <ToggleGroup
        className="hub-chip-row"
        aria-label="Filter by exception kind"
        style={{ marginBottom: 12 }}
        deselectable={false}
        value={[kindFilter]}
        onValueChange={(next) => {
          const v = next[0];
          if (v) setKindFilter(v as "all" | DisplayKind);
        }}
      >
        <Toggle
          value="all"
          className={({ pressed }) => (pressed ? "hub-chip selected" : "hub-chip")}
        >
          All ({exceptions.length})
        </Toggle>
        {kindsPresent.map((kind) => (
          <Toggle
            key={kind}
            value={kind}
            className={({ pressed }) => (pressed ? "hub-chip selected" : "hub-chip")}
          >
            {KIND_LABELS[kind]} ({exceptions.filter((e) => e.kind === kind).length})
          </Toggle>
        ))}
      </ToggleGroup>
      {loading ? (
        <p>Loading exceptions…</p>
      ) : filtered.length === 0 ? (
        <Empty
          title="No exceptions"
          text={kindFilter === "all" ? "Nothing flagged in the last 7 days." : `No ${KIND_LABELS[kindFilter].toLowerCase()} flags in the last 7 days.`}
          mark="check"
        />
      ) : (
        <ul className="hub-list">
          {filtered.map((ex, i) => {
            const actionable = ex.punchId !== null;
            return (
              <li className="hub-list-item" key={`${ex.staffId}:${ex.kind}:${ex.at}:${i}`}>
                <div className="hub-item-main">
                  <span className="hub-item-title">
                    {/* Time exception system: the timecard score lives with its
                        plain-words formula on the Exceptions and Timecards tabs;
                        this card no longer shows a second, unexplained score. */}
                    {staffName(ex.staffId)}
                  </span>
                  <span className="hub-item-sub">
                    {ex.detail} · {fmtDateTime(ex.at)}
                  </span>
                  {flaggingId === ex.punchId && ex.punchId && (
                    <div className="hub-inline-form" style={{ marginTop: 8 }}>
                      <div className="hub-form">
                        <label>
                          Correct punch type
                          <AppSelect
                            value={flagKind}
                            onChange={(next) => setFlagKind(next as "in" | "out")}
                            options={[
                              { value: "in", label: "Clock in" },
                              { value: "out", label: "Clock out" },
                            ]}
                          />
                        </label>
                        <label>
                          Correct time
                          <input type="datetime-local" value={flagAt} onChange={(e) => setFlagAt(e.target.value)} />
                        </label>
                        <label className="hub-form-wide">
                          Reason
                          <textarea
                            rows={2}
                            value={flagReason}
                            onChange={(e) => setFlagReason(e.target.value)}
                            placeholder="Left at 3:05 but the kiosk didn't record it"
                          />
                        </label>
                      </div>
                      <div className="hub-form-actions">
                        <button className="hub-btn primary" disabled={busy} onClick={() => submitFlag(ex)}>
                          <Flag size={16} /> Send correction request
                        </button>
                        <button className="hub-btn" onClick={() => setFlaggingId(null)}>Cancel</button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="hub-row">
                  <span className={`hub-status ${KIND_STATUS_CLASS[ex.kind]}`}>
                    {KIND_LABELS[ex.kind]}
                  </span>
                  {actionable ? (
                    <>
                      {ex.kind !== "missed_punch" && (
                        <button className="hub-btn primary" disabled={busy} onClick={() => approveAsIs(ex)}>
                          <Check size={16} /> Approve
                        </button>
                      )}
                      <button className="hub-btn" disabled={busy} onClick={() => openFlagForm(ex)}>
                        <Flag size={16} /> Flag
                      </button>
                    </>
                  ) : (
                    <span className="hub-item-sub">
                      {ex.kind === "missed_punch"
                        ? "Use the missed-punch review below to add the missing punch."
                        : ex.kind === "overtime_trending"
                          ? `Worked longer than scheduled today. Weekly overtime is tracked separately (past ${formatHours(flagHours)} hours).`
                          : ex.kind === "remote"
                            ? "Punched from a personal device — reviewable, not a scoring demerit."
                            : "Resolve in Timecard Review."}
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {(() => {
        const flagged = Object.entries(weekMinutesByStaff)
          .map(([staffId, minutes]) => ({ staffId, hours: minutes / 60, status: weeklyHoursStatus(minutes / 60, overtimeLines) }))
          .filter((row) => row.status !== "ok")
          .sort((a, b) => b.hours - a.hours);
        if (flagged.length === 0) return null;
        return (
          <section aria-label="Weekly hours" id="weekly-hours" style={{ marginTop: 20 }}>
            <h3>Weekly hours ({weekRange})</h3>
            <p className="hub-sub">
              {overtimeLines.toleranceHours > 0
                ? `A heads-up goes out at ${formatHours(overtimeLines.approachingHours)} hours. Overtime is flagged past ${formatHours(flagHours)} hours; up to ${formatHours(overtimeLines.toleranceHours)} hour${overtimeLines.toleranceHours === 1 ? "" : "s"} over ${formatHours(overtimeLines.weeklyLimitHours)} is ignored.`
                : `A heads-up goes out at ${formatHours(overtimeLines.approachingHours)} hours. Overtime is flagged past ${formatHours(flagHours)} hours.`}
            </p>
            <ul className="hub-list">
              {flagged.map((row) => (
                <li className="hub-list-item" key={row.staffId}>
                  <div className="hub-item-main">
                    <span className="hub-item-title">{staffName(row.staffId)}</span>
                    <span className="hub-item-sub">{row.hours.toFixed(1)} hours this week</span>
                  </div>
                  <span className={`hub-status ${row.status === "overtime" ? "overdue" : "due_soon"}`}>
                    {row.status === "overtime" ? "Overtime" : "Approaching overtime"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        );
      })()}
      {candidates.length > 0 && (
        <div style={{ marginTop: 16 }}>
          <h3>Still clocked in after their shift ({candidates.length})</h3>
          <p className="hub-sub">
            {/* T640: nothing closes these automatically yet. Saying it did let a
                missed clock-out pair with the next clock-out days later. */}
            Still clocked in well past their shift end. Complyrer does not clock anyone out on its own: add the
            clock-out on their timecard now, or the next clock-out will be
            paired with this one and count every hour in between.
          </p>
          <ul className="hub-list">
            {candidates.map((c) => (
              <li className="hub-list-item" key={c.punch.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{staffName(c.punch.staffId)}</span>
                  <span className="hub-item-sub">
                    Clocked in {fmtTime(c.punch.punchedAt)} · {c.shift.title}{" "}
                    (shift ended {fmtTime(c.shift.endsAt)}) · no clock-out yet
                  </span>
                </div>
                <span className="hub-status overdue">Needs a clock-out</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
