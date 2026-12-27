/**
 * Points: my balance and disputes, what a manager has to decide, and the
 * agency's balances. Used by the Employee Hub and the phone hub.
 */
import { useCallback, useEffect, useId, useState } from "react";
import { AppSelect } from "../../components/AppSelect";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import { CORRECTIVE_ACTION_LEVELS, type CorrectiveActionLevel } from "../../data/performanceRecords";
import {
  canDispute,
  formatPointDate,
  latenessBalance,
  suggestedWriteupLevel,
  type LatenessEntry,
  type LatenessLedger,
  type LatenessWriteup,
} from "../../data/lateness";
import HowScoredLink from "../scoresGuide/HowScoredLink";
import type { GuideSectionId } from "../scoresGuide/scoresGuide";
import "./employeeHub.css";
import "./points.css";

export type PointsApi = Pick<
  ComplyraApi,
  "getLatenessLedger" | "disputeLatenessPoint" | "decideLatenessPoint" | "decideLatenessWriteup"
>;

const KIND_LABELS: Record<LatenessEntry["kind"], string> = {
  late_note: "Late shift note",
  late_recording: "Late medication recording",
  late_clock_in: "Late clock-in",
};

const signed = (balance: number) => (balance > 0 ? `−${balance}` : "0");

function entryState(entry: LatenessEntry): string {
  if (entry.decision === "removed") return `Removed by ${entry.decidedByName ?? "a manager"}: ${entry.decisionReason}`;
  if (entry.decision === "kept") return `Kept by ${entry.decidedByName ?? "a manager"}: ${entry.decisionReason}`;
  if (entry.disputedAt) return `Disputed: ${entry.disputeReason}`;
  if (entry.cleared) return "Cleared by a write-up";
  return "";
}

/** One reason box with one or two ways to save it. */
function ReasonForm({
  label,
  busy,
  actions,
  onCancel,
}: {
  label: string;
  busy: boolean;
  actions: { label: string; primary?: boolean; run: (reason: string) => void }[];
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className="points-form">
      <label>
        {label}
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </label>
      <div className="hub-form-actions">
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={action.primary ? "hub-btn primary" : "hub-btn"}
            disabled={busy || !reason.trim()}
            onClick={() => action.run(reason)}
          >
            {action.label}
          </button>
        ))}
        <button type="button" className="hub-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function WriteupForm({
  suggested,
  busy,
  resets,
  onIssue,
  onCancel,
}: {
  suggested: CorrectiveActionLevel;
  busy: boolean;
  resets: boolean;
  onIssue: (input: {
    level: CorrectiveActionLevel;
    reason: string;
    expectations: string;
    followUpDate: string | null;
  }) => void;
  onCancel: () => void;
}) {
  const [level, setLevel] = useState<CorrectiveActionLevel>(suggested);
  const [reason, setReason] = useState("");
  const [expectations, setExpectations] = useState("");
  const [followUpDate, setFollowUpDate] = useState("");
  const levelId = useId();
  const needsDate = level === "Performance improvement plan";
  return (
    <div className="points-form">
      <label htmlFor={levelId}>Level</label>
      <AppSelect
        id={levelId}
        ariaLabel="Level"
        value={level}
        onChange={(next) => setLevel(next as CorrectiveActionLevel)}
        options={[...CORRECTIVE_ACTION_LEVELS]}
      />
      <label>
        What happened
        <textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label>
        What must change
        <textarea rows={2} value={expectations} onChange={(e) => setExpectations(e.target.value)} />
      </label>
      <label>
        {needsDate ? "Follow-up date" : "Follow-up date (optional)"}
        <input type="date" value={followUpDate} onChange={(e) => setFollowUpDate(e.target.value)} />
      </label>
      <p className="hub-sub">
        {resets ? "The balance returns to 0." : "The balance stays."} The staff member signs it in Performance, and HR gets a copy.
      </p>
      <div className="hub-form-actions">
        <button
          type="button"
          className="hub-btn primary"
          disabled={busy || !reason.trim() || !expectations.trim() || (needsDate && !followUpDate)}
          onClick={() => onIssue({ level, reason, expectations, followUpDate: followUpDate || null })}
        >
          Issue write-up
        </button>
        <button type="button" className="hub-btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

export function PointsPanel({
  api,
  session,
  staffNames,
  initialLedger,
  onHowScored,
}: {
  api: PointsApi;
  session: SessionUser;
  staffNames?: ReadonlyMap<string, string>;
  /** Test seed. */
  initialLedger?: LatenessLedger;
  /** Shells that host the scores guide themselves (the phone's My Hub). */
  onHowScored?: (section: GuideSectionId | undefined) => void;
}) {
  const [ledger, setLedger] = useState<LatenessLedger | null>(initialLedger ?? null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  /** The one open form: "dispute:<id>", "decide:<id>", "issue:<id>", "waive:<id>". */
  const [open, setOpen] = useState<string | null>(null);
  const [person, setPerson] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setLedger(await api.getLatenessLedger());
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load points.");
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (work: () => Promise<void>, done: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await work();
      setOpen(null);
      setMessage(done);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setBusy(false);
    }
  };

  if (!ledger) {
    return (
      <section className="hub-card" aria-label="Points">
        <h2>Points</h2>
        {error ? (
          <>
            <div className="hub-error" role="alert">{error}</div>
            <button type="button" className="hub-btn" onClick={() => void load()}>
              Try again
            </button>
          </>
        ) : (
          <p className="hub-sub">Loading points…</p>
        )}
      </section>
    );
  }

  const me = session.userId;
  const agencyTimezone = session.agencyIdentity?.timezone;
  const isAuditor = session.roleKey === "auditor";
  const nameOf = (userId: string) =>
    ledger.balances.find((row) => row.userId === userId)?.name ?? staffNames?.get(userId) ?? "Staff member";
  const mine = ledger.entries.filter((row) => row.userId === me);
  const balance = ledger.balances.find((row) => row.userId === me)?.balance ?? latenessBalance(ledger.entries, me);
  // The details a manager can see are the ones they may decide.
  const canDecide = (userId: string) => !isAuditor && userId !== me;
  const writeups = ledger.writeups.filter((row) => row.status === "flagged" && row.userId !== me);
  const disputes = ledger.entries.filter((row) => row.disputedAt && !row.decision && row.userId !== me);
  const myFlag = ledger.writeups.find((row) => row.userId === me && row.status === "flagged");
  const balances = [...ledger.balances].sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name));

  const decisionForm = (entry: LatenessEntry) => (
    <ReasonForm
      label="Reason"
      busy={busy}
      onCancel={() => setOpen(null)}
      actions={[
        {
          label: "Remove point",
          primary: true,
          run: (reason) => void act(() => api.decideLatenessPoint(entry.id, true, reason), "Point removed."),
        },
        ...(entry.disputedAt && !entry.decision
          ? [
              {
                label: "Keep point",
                run: (reason: string) => void act(() => api.decideLatenessPoint(entry.id, false, reason), "Point kept."),
              },
            ]
          : []),
      ]}
    />
  );

  const entryRow = (entry: LatenessEntry, showName: boolean) => {
    const state = entryState(entry);
    return (
      <li key={entry.id} className="hub-list-item points-item">
        <div className="hub-item-main">
          <span className="hub-item-title">
            {showName ? `${nameOf(entry.userId)} · ` : ""}
            {KIND_LABELS[entry.kind]}{" "}
            <span className={entry.decision === "removed" || entry.cleared ? "points-off" : "points-on"}>
              −{entry.points}
            </span>
          </span>
          <span className="hub-item-sub">
            {formatPointDate(entry.occurredAt, agencyTimezone)}
            {state ? ` · ${state}` : ""}
            {entry.userId === me && canDispute(entry, new Date())
              ? ` · Dispute by ${formatPointDate(entry.disputeUntil, agencyTimezone)}`
              : ""}
          </span>
          {open === `dispute:${entry.id}` && (
            <ReasonForm
              label="Why is this point wrong?"
              busy={busy}
              onCancel={() => setOpen(null)}
              actions={[
                {
                  label: "Send dispute",
                  primary: true,
                  run: (reason) => void act(() => api.disputeLatenessPoint(entry.id, reason), "Dispute sent to your managers."),
                },
              ]}
            />
          )}
          {open === `decide:${entry.id}` && decisionForm(entry)}
        </div>
        {open !== `dispute:${entry.id}` && entry.userId === me && canDispute(entry, new Date()) && (
          <button type="button" className="hub-btn" onClick={() => setOpen(`dispute:${entry.id}`)}>
            Dispute
          </button>
        )}
        {open !== `decide:${entry.id}` && canDecide(entry.userId) && entry.decision !== "removed" && (
          <button type="button" className="hub-btn" onClick={() => setOpen(`decide:${entry.id}`)}>
            {entry.disputedAt && !entry.decision ? "Decide" : "Remove"}
          </button>
        )}
      </li>
    );
  };

  const writeupRow = (row: LatenessWriteup) => {
    const suggested = suggestedWriteupLevel(ledger.writeups.filter((w) => w.userId === row.userId));
    const disputed = disputes.some((entry) => entry.userId === row.userId);
    return (
      <li key={row.id} className="hub-list-item points-item">
        <div className="hub-item-main">
          <span className="hub-item-title">{nameOf(row.userId)} · Write-up due</span>
          <span className="hub-item-sub">
            Reached {signed(row.balance)} on {formatPointDate(row.flaggedAt, agencyTimezone)} · Next level: {suggested}
            {disputed ? " · Has an open dispute" : ""}
          </span>
          {open === `issue:${row.id}` && (
            <WriteupForm
              suggested={suggested}
              busy={busy}
              resets={ledger.resetAfterWriteup}
              onCancel={() => setOpen(null)}
              onIssue={(input) =>
                void act(() => api.decideLatenessWriteup(row.id, { issue: true, ...input }), "Write-up issued.")
              }
            />
          )}
          {open === `waive:${row.id}` && (
            <ReasonForm
              label="Why waive it? Nothing goes on the staff record, and the balance stays."
              busy={busy}
              onCancel={() => setOpen(null)}
              actions={[
                {
                  label: "Waive write-up",
                  primary: true,
                  run: (reason) =>
                    void act(() => api.decideLatenessWriteup(row.id, { issue: false, reason }), "Write-up waived."),
                },
              ]}
            />
          )}
        </div>
        {canDecide(row.userId) && open !== `issue:${row.id}` && open !== `waive:${row.id}` && (
          <span className="points-actions">
            <button type="button" className="hub-btn primary" onClick={() => setOpen(`issue:${row.id}`)}>
              Issue
            </button>
            <button type="button" className="hub-btn" onClick={() => setOpen(`waive:${row.id}`)}>
              Waive
            </button>
          </span>
        )}
      </li>
    );
  };

  return (
    <div className="points-panel">
      {error && <div className="hub-error" role="alert">{error}</div>}
      <p className="points-message" aria-live="polite">{message}</p>

      {(writeups.length > 0 || disputes.length > 0) && (
        <section className="hub-card" aria-label="To decide">
          <h2>To decide</h2>
          <ul className="hub-list">
            {writeups.map(writeupRow)}
            {disputes.map((entry) => entryRow(entry, true))}
          </ul>
        </section>
      )}

      {!isAuditor && (
        <section className="hub-card" aria-label="My points">
          <div className="hub-row">
            <h2>My points</h2>
            <span className="points-balance">{signed(balance)}</span>
          </div>
          <p className="hub-sub">
            {myFlag
              ? "A write-up is due. A manager will review it with you."
              : `A write-up is due at −${ledger.writeupThreshold}.`}
          </p>
          <HowScoredLink section="points" onOpen={onHowScored} />
          {mine.length === 0 ? (
            <p className="hub-sub">No late items.</p>
          ) : (
            <ul className="hub-list">{mine.map((entry) => entryRow(entry, false))}</ul>
          )}
        </section>
      )}

      <section className="hub-card" aria-label="Agency balances">
        <h2>Agency balances</h2>
        {balances.length === 0 ? (
          <p className="hub-sub">Nobody has lost points.</p>
        ) : (
          <ul className="hub-list">
            {balances.map((row) => {
              const details = row.userId === me ? [] : ledger.entries.filter((entry) => entry.userId === row.userId);
              const shown = person === row.userId;
              return (
                <li key={row.userId}>
                  <div className="hub-list-item">
                    <span className="hub-item-title">{row.name}</span>
                    <span className="points-actions">
                      <strong className="points-on">{signed(row.balance)}</strong>
                      {details.length > 0 && (
                        <button
                          type="button"
                          className="hub-btn"
                          aria-expanded={shown}
                          aria-label={`${shown ? "Hide" : "Show"} points for ${row.name}`}
                          onClick={() => setPerson(shown ? null : row.userId)}
                        >
                          {shown ? "Hide" : "Show"}
                        </button>
                      )}
                    </span>
                  </div>
                  {shown && <ul className="hub-list points-details">{details.map((entry) => entryRow(entry, false))}</ul>}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
