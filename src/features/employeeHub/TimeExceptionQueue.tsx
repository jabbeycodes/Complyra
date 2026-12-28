/**
 * Time exception queue (2026-12-18, Paycor study builds #1 + #2).
 *
 * One place where a manager sees what is wrong with a period's time, how
 * severe it is, why, who acknowledged it, and what remains before approval.
 * The workflow follows Paycor's Manage Exceptions (status / severity filters,
 * acknowledge-with-notes, history) — never its forms — and beats it where
 * Paycor is silent: the timecard score always carries its formula in plain
 * words, and every status is an icon plus words.
 *
 * Who sees it: holders of timeclock.manage_exceptions (role default or a
 * per-person grant), for the houses their house-assignment scope covers. The
 * store's listTimeExceptions does the scoping (the database for hosted);
 * this surface never filters by role.
 * Who decides a reported missed punch: hub.review_timecards, unchanged (D64).
 *
 * Design: warm Paper cards, Manrope/DM Sans from tokens, 48px tap targets
 * (hub-btn / hub-chip), status as icon + text, hours never truncated.
 */
import { useEffect, useMemo, useState } from "react";
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  History,
  Info,
  MessageSquare,
  X,
} from "lucide-react";
import { Empty } from "../../components";
import { AppSelect } from "../../components/AppSelect";
import { centralTodayIso } from "../../data/menuRecords";
import { hasHubTeamPermission } from "../../data/permissions";
import type { HrPayPeriod } from "../../data/hr";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";
import {
  DEFAULT_EXCEPTION_FILTER,
  EXCEPTION_QUEUE_ANCHORS,
  MISSED_PUNCH_DENY_NOTE_REQUIRED,
  TIMECARD_SCORE_FORMULA,
  TIME_EXCEPTION_ACK_NOTE_REQUIRED,
  TIME_EXCEPTION_KINDS,
  describeTimeException,
  exceptionQueueHref,
  filterForAnchor,
  filterTimeExceptions,
  timeExceptionTileCounts,
  timecardScore,
  type TimeException,
  type TimeExceptionFilter,
  type TimeExceptionHistoryEntry,
  type TimeExceptionStatus,
  type TimeExceptionTileCounts,
} from "../../data/timeExceptions";
import type { HubSite, HubStaffEntry } from "./EmployeeHubPage";

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                          */
/* ------------------------------------------------------------------ */

function fmtDate(stamp: string): string {
  const d = new Date(`${stamp.slice(0, 10)}T12:00:00`);
  return Number.isNaN(d.getTime())
    ? stamp
    : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : `${d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} · ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** Severity as icon + words (never colour alone). */
export function SeverityBadge({ severity }: { severity: TimeException["severity"] }) {
  return severity === "critical" ? (
    <span className="hub-status overdue hub-exc-badge">
      <AlertOctagon size={16} aria-hidden="true" /> Critical
    </span>
  ) : (
    <span className="hub-status due_soon hub-exc-badge">
      <AlertTriangle size={16} aria-hidden="true" /> Non-critical
    </span>
  );
}

const STATUS_WORDS: Record<TimeExceptionStatus, string> = {
  pending: "Waiting",
  acknowledged: "Acknowledged",
  resolved: "Resolved",
};

export function ExceptionStatusBadge({ status }: { status: TimeExceptionStatus }) {
  const Icon = status === "pending" ? Clock : status === "acknowledged" ? MessageSquare : CheckCircle2;
  const cls = status === "pending" ? "pending" : status === "acknowledged" ? "info" : "complete";
  return (
    <span className={`hub-status ${cls} hub-exc-badge`}>
      <Icon size={16} aria-hidden="true" /> {STATUS_WORDS[status]}
    </span>
  );
}

/**
 * The timecard score with its formula on hover (title) AND tap (the button
 * opens the explanation in place) — Paycor shows the number alone.
 */
export function TimecardScoreBadge({
  rows,
  label,
}: {
  rows: readonly Pick<TimeException, "severity" | "status">[];
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const result = timecardScore(rows);
  const tone = result.score >= 90 ? "complete" : result.score >= 70 ? "due_soon" : "overdue";
  const explanation = `${TIMECARD_SCORE_FORMULA} This timecard: ${result.working}`;
  return (
    <span className="hub-exc-score">
      <button
        type="button"
        className="hub-btn hub-exc-score-btn"
        aria-expanded={open}
        title={explanation}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={`hub-status ${tone}`}>
          {label ?? "Timecard score"}: <strong>{result.score}%</strong>
        </span>
        <Info size={18} aria-hidden="true" />
        <span className="sr-only">How the score is worked out</span>
      </button>
      {open && (
        <span className="hub-exc-score-help" role="note">
          {TIMECARD_SCORE_FORMULA}
          <br />
          <strong>This timecard:</strong> {result.working}
        </span>
      )}
    </span>
  );
}

/**
 * Dashboard tiles: critical, non-critical, missed-punch requests waiting,
 * and (when the host already computed it) approaching overtime. Each tile
 * deep-links to the filtered queue (#/hub/exceptions#<filter>) or, inside
 * the queue, applies the filter in place.
 */
export function TimeExceptionTiles({
  counts,
  approachingOvertime,
  onSelect,
  overtimeHref,
}: {
  counts: TimeExceptionTileCounts | null;
  /** Approaching-overtime count, when the host has it (Attendance computes it). */
  approachingOvertime?: number | null;
  /** In-queue: apply the filter instead of navigating. */
  onSelect?: (anchor: (typeof EXCEPTION_QUEUE_ANCHORS)[keyof typeof EXCEPTION_QUEUE_ANCHORS]) => void;
  overtimeHref?: string;
}) {
  const tiles: Array<{
    anchor: (typeof EXCEPTION_QUEUE_ANCHORS)[keyof typeof EXCEPTION_QUEUE_ANCHORS];
    label: string;
    value: number | null;
    Icon: typeof AlertOctagon;
    tone: string;
  }> = [
    { anchor: EXCEPTION_QUEUE_ANCHORS.critical, label: "Critical exceptions", value: counts?.critical ?? null, Icon: AlertOctagon, tone: "overdue" },
    { anchor: EXCEPTION_QUEUE_ANCHORS.nonCritical, label: "Non-critical exceptions", value: counts?.nonCritical ?? null, Icon: AlertTriangle, tone: "due_soon" },
    { anchor: EXCEPTION_QUEUE_ANCHORS.missedPunch, label: "Missed-punch requests waiting", value: counts?.missedPunchPending ?? null, Icon: Clock, tone: "pending" },
  ];
  return (
    <ul className="hub-exc-tiles" aria-label="Time exceptions at a glance">
      {tiles.map(({ anchor, label, value, Icon, tone }) => {
        const body = (
          <>
            <span className={`hub-exc-tile-icon ${tone}`}>
              <Icon size={22} aria-hidden="true" />
            </span>
            <span className="hub-exc-tile-value">{value == null ? "—" : value}</span>
            <span className="hub-exc-tile-label">{label}</span>
          </>
        );
        return (
          <li key={anchor}>
            {onSelect ? (
              <button type="button" className="hub-exc-tile" onClick={() => onSelect(anchor)}>
                {body}
              </button>
            ) : (
              <a className="hub-exc-tile" href={exceptionQueueHref(anchor)}>
                {body}
              </a>
            )}
          </li>
        );
      })}
      {approachingOvertime != null && (
        <li>
          <a className="hub-exc-tile" href={overtimeHref ?? "#weekly-hours"}>
            <span className="hub-exc-tile-icon due_soon">
              <Clock size={22} aria-hidden="true" />
            </span>
            <span className="hub-exc-tile-value">{approachingOvertime}</span>
            <span className="hub-exc-tile-label">Approaching overtime this week</span>
          </a>
        </li>
      )}
    </ul>
  );
}

function HistoryList({ entries }: { entries: TimeExceptionHistoryEntry[] }) {
  const words: Record<TimeExceptionHistoryEntry["event"], string> = {
    detected: "Found in the punches",
    reported: "Reported by the employee",
    acknowledged: "Acknowledged",
    resolved: "Resolved",
    approved: "Approved — punch added",
    denied: "Denied",
  };
  return (
    <ul className="hub-exc-history">
      {entries.map((h, i) => (
        <li key={i}>
          <strong>{words[h.event]}</strong>
          {h.actorName ? ` · ${h.actorName}` : h.event === "resolved" ? " · System" : ""}
          {h.at ? ` · ${fmtWhen(h.at)}` : ""}
          {h.note ? (
            <>
              <br />
              <span className="hub-item-sub">“{h.note}”</span>
            </>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/* ------------------------------------------------------------------ */
/* Period choice                                                        */
/* ------------------------------------------------------------------ */

const LAST_14 = "last-14";

function addDays(stamp: string, days: number): string {
  const d = new Date(`${stamp}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** The period containing today, else the newest; "last-14" when there are none. */
export function defaultExceptionPeriodId(periods: readonly HrPayPeriod[], today: string): string {
  const current = periods.find((p) => p.startsOn <= today && today <= p.endsOn);
  return current?.id ?? periods[0]?.id ?? LAST_14;
}

function rangeFor(periodId: string, periods: readonly HrPayPeriod[], today: string): { from: string; to: string } {
  const p = periods.find((x) => x.id === periodId);
  return p ? { from: p.startsOn, to: p.endsOn } : { from: addDays(today, -13), to: today };
}

/* ------------------------------------------------------------------ */
/* The queue                                                            */
/* ------------------------------------------------------------------ */

function anchorFromLocation(): string | null {
  if (typeof window === "undefined") return null;
  const hash = window.location.hash ?? "";
  const i = hash.indexOf("#", 1);
  return i === -1 ? null : hash.slice(i + 1);
}

export function TimeExceptionQueue({
  session,
  store,
  staffList,
  sites,
  initialRows,
  initialFilter,
  onOpenTimecard,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  /** Seeds the first render (tests). */
  initialRows?: TimeException[];
  initialFilter?: TimeExceptionFilter;
  /** "Fix on the timecard": open the Timecards tab on this person. */
  onOpenTimecard?: (staffId: string) => void;
}) {
  const today = centralTodayIso();
  const canDecide = hasHubTeamPermission(session, "hub.review_timecards");
  const available = typeof store.listTimeExceptions === "function";
  const [periods, setPeriods] = useState<HrPayPeriod[]>([]);
  const [periodId, setPeriodId] = useState(LAST_14);
  const [rows, setRows] = useState<TimeException[]>(initialRows ?? []);
  const [loading, setLoading] = useState(!initialRows && available);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<TimeExceptionFilter>(
    () => initialFilter ?? filterForAnchor(anchorFromLocation()) ?? { ...DEFAULT_EXCEPTION_FILTER },
  );
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [mode, setMode] = useState<"ack" | "deny" | "approve" | "history" | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // A tile link clicked while the queue is already open.
  useEffect(() => {
    const onHash = () => {
      const next = filterForAnchor(anchorFromLocation());
      if (next) setFilter(next);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let cancelled = false;
    store
      .listPayPeriods()
      .then((p) => {
        if (cancelled) return;
        setPeriods(p);
        setPeriodId((cur) => (cur === LAST_14 ? defaultExceptionPeriodId(p, today) : cur));
      })
      .catch(() => {
        if (!cancelled) setPeriods([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, today]);

  const range = useMemo(() => rangeFor(periodId, periods, today), [periodId, periods, today]);

  useEffect(() => {
    if (initialRows || !store.listTimeExceptions) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    store
      .listTimeExceptions(range)
      .then((r) => {
        if (cancelled) return;
        setRows(r);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load the time exceptions."));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, range.from, range.to, reloadKey]);

  const nameOf = (r: TimeException): string =>
    r.staffName ?? staffList.find((s) => s.userId === r.staffId)?.fullName ?? "A staff member";
  const siteNameOf = (siteId: string | null, fallback?: string | null): string =>
    fallback ?? (siteId ? sites.find((s) => s.id === siteId)?.name ?? "A house" : "No house recorded");

  const counts = useMemo(() => timeExceptionTileCounts(rows), [rows]);
  const visible = useMemo(() => filterTimeExceptions(rows, filter), [rows, filter]);
  const houseOptions = useMemo(() => {
    const ids = new Map<string, string>();
    for (const r of rows) if (r.siteId) ids.set(r.siteId, siteNameOf(r.siteId, r.siteName));
    return [...ids.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows, sites]);
  const scoreRows = useMemo(() => {
    const byStaff = new Map<string, TimeException[]>();
    for (const r of rows) {
      const list = byStaff.get(r.staffId) ?? [];
      list.push(r);
      byStaff.set(r.staffId, list);
    }
    return [...byStaff.entries()]
      .map(([staffId, list]) => ({ staffId, name: nameOf(list[0]), list, score: timecardScore(list).score }))
      .sort((a, b) => a.score - b.score || a.name.localeCompare(b.name));
  }, [rows, staffList]);

  const openAction = (key: string, next: typeof mode) => {
    setError("");
    if (openKey === key && mode === next) {
      setOpenKey(null);
      setMode(null);
      return;
    }
    setOpenKey(key);
    setMode(next);
    setNoteDraft("");
  };

  const acknowledge = async (row: TimeException) => {
    if (!noteDraft.trim()) {
      setError(TIME_EXCEPTION_ACK_NOTE_REQUIRED);
      return;
    }
    if (!store.acknowledgeTimeException) return;
    setBusy(true);
    setError("");
    try {
      await store.acknowledgeTimeException(row.key, noteDraft.trim());
      setOpenKey(null);
      setMode(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(errMessage(err, "Could not acknowledge the exception."));
    } finally {
      setBusy(false);
    }
  };

  const decide = async (row: TimeException, approve: boolean) => {
    if (!row.reportId) return;
    if (!approve && !noteDraft.trim()) {
      setError(MISSED_PUNCH_DENY_NOTE_REQUIRED);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await store.decideMissedPunchReport(row.reportId, approve, noteDraft.trim() || undefined);
      setOpenKey(null);
      setMode(null);
      setReloadKey((k) => k + 1);
    } catch (err) {
      setError(errMessage(err, "Could not decide the missed-punch report."));
    } finally {
      setBusy(false);
    }
  };

  const applyTile = (anchor: (typeof EXCEPTION_QUEUE_ANCHORS)[keyof typeof EXCEPTION_QUEUE_ANCHORS]) => {
    const next = filterForAnchor(anchor);
    if (next) setFilter(next);
  };

  if (!available) {
    return (
      <section className="hub-card" aria-label="Time exceptions">
        <h2>Time exceptions</h2>
        <p className="hub-sub">The exception queue is not available here yet.</p>
      </section>
    );
  }

  return (
    <section className="hub-card hub-exc" aria-label="Time exceptions" id={EXCEPTION_QUEUE_ANCHORS.all}>
      {/* Deep-link targets (#/hub/exceptions#exceptions-critical …). */}
      <span id={EXCEPTION_QUEUE_ANCHORS.critical} className="hub-exc-anchor" />
      <span id={EXCEPTION_QUEUE_ANCHORS.nonCritical} className="hub-exc-anchor" />
      <span id={EXCEPTION_QUEUE_ANCHORS.missedPunch} className="hub-exc-anchor" />
      <h2 style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <AlertOctagon size={20} aria-hidden="true" /> Time exceptions
      </h2>
      <p className="hub-sub">
        Problems with this period’s time, for the houses you work in. Critical ones — a missing clock-in or
        clock-out, or a missed punch an employee reported — should be fixed or acknowledged before the
        timecard is approved. Fixing the punch on the timecard clears its exception by itself.
      </p>
      <TimeExceptionTiles counts={loading ? null : counts} onSelect={applyTile} />
      {error && (
        <div className="hub-error" role="alert">
          {error}
        </div>
      )}
      <div className="hub-form hub-exc-filters">
        <label>
          Pay period
          <AppSelect
            value={periodId}
            onChange={setPeriodId}
            options={[
              ...periods.map((p) => ({ value: p.id, label: `${fmtDate(p.startsOn)} – ${fmtDate(p.endsOn)}` })),
              { value: LAST_14, label: "Last 14 days" },
            ]}
          />
        </label>
        <label>
          Status
          <AppSelect
            value={filter.status}
            onChange={(v) => setFilter((f) => ({ ...f, status: v as TimeExceptionFilter["status"] }))}
            options={[
              { value: "pending", label: "Waiting" },
              { value: "acknowledged", label: "Acknowledged" },
              { value: "resolved", label: "Resolved" },
              { value: "all", label: "All" },
            ]}
          />
        </label>
        <label>
          Severity
          <AppSelect
            value={filter.severity}
            onChange={(v) => setFilter((f) => ({ ...f, severity: v as TimeExceptionFilter["severity"] }))}
            options={[
              { value: "all", label: "Critical and non-critical" },
              { value: "critical", label: "Critical only" },
              { value: "non_critical", label: "Non-critical only" },
            ]}
          />
        </label>
        <label>
          House
          <AppSelect
            value={filter.siteId}
            onChange={(v) => setFilter((f) => ({ ...f, siteId: v }))}
            options={[{ value: "", label: "All my houses" }, ...houseOptions.map(([value, label]) => ({ value, label }))]}
          />
        </label>
      </div>
      {filter.reportsOnly && (
        <p className="hub-sub">
          Showing missed-punch requests only.{" "}
          <button type="button" className="hub-btn" onClick={() => setFilter((f) => ({ ...f, reportsOnly: false }))}>
            Show every exception
          </button>
        </p>
      )}
      {loading ? (
        <p>Loading exceptions…</p>
      ) : visible.length === 0 ? (
        <Empty
          title="Nothing to show"
          text={filter.status === "pending" ? "No exceptions are waiting for these filters." : "No exceptions match these filters."}
          mark="check"
        />
      ) : (
        <ul className="hub-list" aria-label="Exceptions">
          {visible.map((row) => {
            const info = TIME_EXCEPTION_KINDS[row.kind];
            const own = row.staffId === session.userId;
            const isOpen = openKey === row.key;
            const isReport = row.kind === "reported_missed_punch";
            return (
              <li className="hub-list-item hub-exc-row" key={row.key}>
                <div className="hub-item-main">
                  <span className="hub-exc-badges">
                    <SeverityBadge severity={row.severity} />
                    <ExceptionStatusBadge status={row.status} />
                  </span>
                  <span className="hub-item-title">
                    {nameOf(row)} · {info.label}
                  </span>
                  <span className="hub-item-sub">
                    {fmtDate(row.workDate)} · {siteNameOf(row.siteId, row.siteName)} · Reason code {info.reasonCode}
                  </span>
                  <span className="hub-exc-detail">{describeTimeException({ ...row, siteName: row.siteId ? siteNameOf(row.siteId, row.siteName) : null })}</span>
                  {row.status === "pending" && <span className="hub-item-sub">{info.help}</span>}
                  {isOpen && mode === "history" && <HistoryList entries={row.history} />}
                  {isOpen && (mode === "ack" || mode === "deny" || mode === "approve") && (
                    <div className="hub-inline-form" style={{ marginTop: 8 }}>
                      <label className="hub-form-wide">
                        {mode === "ack"
                          ? "Why are you acknowledging it? (required)"
                          : mode === "deny"
                            ? "Note for the employee — they will see it (required to deny)"
                            : "Note (optional)"}
                        <textarea
                          rows={2}
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          placeholder={mode === "ack" ? "Checked the house log; the shift ended on time" : mode === "deny" ? "No shift was scheduled for you that day" : "Checked with the house log"}
                        />
                      </label>
                      <div className="hub-form-actions">
                        {mode === "ack" && (
                          <button type="button" className="hub-btn primary" disabled={busy} onClick={() => acknowledge(row)}>
                            <MessageSquare size={16} aria-hidden="true" /> Save acknowledgment
                          </button>
                        )}
                        {mode === "approve" && (
                          <button type="button" className="hub-btn primary" disabled={busy} onClick={() => decide(row, true)}>
                            <Check size={16} aria-hidden="true" /> Approve — add the punch
                          </button>
                        )}
                        {mode === "deny" && (
                          <button type="button" className="hub-btn danger" disabled={busy} onClick={() => decide(row, false)}>
                            <X size={16} aria-hidden="true" /> Deny the report
                          </button>
                        )}
                        <button type="button" className="hub-btn" disabled={busy} onClick={() => openAction(row.key, mode)}>
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
                <div className="hub-exc-actions">
                  {row.status === "pending" && !isReport && !own && (
                    <button type="button" className="hub-btn" onClick={() => openAction(row.key, "ack")}>
                      <MessageSquare size={16} aria-hidden="true" /> Acknowledge
                    </button>
                  )}
                  {row.status === "pending" && isReport && !own && canDecide && (
                    <>
                      <button type="button" className="hub-btn primary" onClick={() => openAction(row.key, "approve")}>
                        <Check size={16} aria-hidden="true" /> Approve
                      </button>
                      <button type="button" className="hub-btn danger" onClick={() => openAction(row.key, "deny")}>
                        <X size={16} aria-hidden="true" /> Deny
                      </button>
                    </>
                  )}
                  {row.status === "pending" && isReport && !own && !canDecide && (
                    <span className="hub-item-sub">A timecard reviewer decides missed-punch reports.</span>
                  )}
                  {row.status === "pending" && own && (
                    <span className="hub-item-sub">Someone else must handle your own time.</span>
                  )}
                  {row.status === "pending" && !isReport && !own && canDecide && onOpenTimecard && (
                    <button type="button" className="hub-btn" onClick={() => onOpenTimecard(row.staffId)}>
                      Fix on the timecard
                    </button>
                  )}
                  <button type="button" className="hub-btn" aria-expanded={isOpen && mode === "history"} onClick={() => openAction(row.key, "history")}>
                    <History size={16} aria-hidden="true" /> History
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {scoreRows.length > 0 && (
        <section aria-label="Timecard scores" style={{ marginTop: 20 }}>
          <h3>Timecard scores this period</h3>
          <p className="hub-sub">
            {TIMECARD_SCORE_FORMULA} Everyone else in your houses scores 100%.
          </p>
          <ul className="hub-list">
            {scoreRows.map((s) => (
              <li className="hub-list-item" key={s.staffId}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{s.name}</span>
                </div>
                <TimecardScoreBadge rows={s.list} label="Score" />
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Timecards tab: approval awareness                                    */
/* ------------------------------------------------------------------ */

/**
 * Shown above the approve button while critical exceptions are still waiting
 * on this timecard. Approval needs an explicit override note; the database
 * refuses it without one and logs it to Activity with the approver.
 */
export function ExceptionApprovalWarning({
  pending,
  overrideNote,
  onOverrideNoteChange,
}: {
  pending: readonly TimeException[];
  overrideNote: string;
  onOverrideNoteChange: (text: string) => void;
}) {
  return (
    <div className="hub-exc-warning" role="alert" aria-label="Critical exceptions waiting">
      <p className="hub-exc-warning-title">
        <AlertOctagon size={20} aria-hidden="true" />{" "}
        {pending.length === 0
          ? "Critical time exceptions are still waiting on this timecard."
          : `${pending.length} critical time exception${pending.length === 1 ? " is" : "s are"} still waiting on this timecard.`}
      </p>
      {pending.length > 0 && (
        <ul className="hub-exc-warning-list">
          {pending.map((r) => (
            <li key={r.key}>
              <strong>{TIME_EXCEPTION_KINDS[r.kind].label}</strong> · {fmtDate(r.workDate)} — {describeTimeException(r)}
            </li>
          ))}
        </ul>
      )}
      <p className="hub-sub">
        Fix the punches above, or acknowledge the exceptions in the Exceptions tab. To approve anyway, write
        why — the note is saved with the approval and shown in the Activity log with your name.
      </p>
      <label className="hub-form-wide">
        Override note (required to approve anyway)
        <textarea rows={2} value={overrideNote} onChange={(e) => onOverrideNoteChange(e.target.value)} />
      </label>
    </div>
  );
}
