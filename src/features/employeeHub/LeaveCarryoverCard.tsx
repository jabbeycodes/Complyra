/**
 * Year-end leave carryover, under Payroll → Pay settings.
 *
 * HR sees who keeps what and who loses what, then confirms. Nothing changes
 * before that, and the database allows one run per year. Gated with the other
 * pay settings on hub.manage_pay_settings; the server checks it again.
 */
import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, CheckCircle2, RefreshCw } from "lucide-react";
import { LEAVE_TYPE_LABELS } from "../mobile/hub";
import type { HrStore } from "../../data/hrStore";
import {
  leaveCarryoverTotals,
  leaveCarryoverYear,
  type CarryoverBasis,
  type LeaveCarryoverLine,
  type LeaveCarryoverPreview,
} from "../../data/leaveCarryover";
import { formatAgencyDate } from "../../data/agencyTime";
import { centralTodayIso } from "../../data/menuRecords";
import type { HubStaffEntry } from "./EmployeeHubPage";

const hours = (n: number) => `${n} ${n === 1 ? "hour" : "hours"}`;
const people = (n: number, verb: [one: string, many: string]) => (n === 1 ? `1 person ${verb[0]}` : `${n} people ${verb[1]}`);

function lineText(line: LeaveCarryoverLine): string {
  const outcome = line.forfeited > 0 ? `Keeps ${line.carried}, loses ${line.forfeited}.` : "Keeps all of it.";
  return `${LEAVE_TYPE_LABELS[line.leaveType]}: ${hours(line.balance)}. ${outcome}`;
}

export function LeaveCarryoverCard({ store, staffList }: { store: HrStore; staffList: HubStaffEntry[] }) {
  const [views, setViews] = useState<LeaveCarryoverPreview[] | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<CarryoverBasis | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      // Inactive ones too: the last policy's limit still applies once it is off.
      const policies = await store.listAccrualPolicies();
      const bases = (["calendar_year", "anniversary"] as const).filter((b) => policies.some((p) => p.carryoverBasis === b));
      const today = centralTodayIso();
      setViews(await Promise.all(bases.map((b) => store.previewLeaveCarryover(b, leaveCarryoverYear(b, today)))));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load the carryover list.");
      setViews((current) => current ?? []);
    }
  }, [store]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setBusy(true);
    setError("");
    setConfirming(null);
    await load();
    setBusy(false);
  };

  const run = async (view: LeaveCarryoverPreview) => {
    setBusy(true);
    setError("");
    try {
      await store.runLeaveCarryover(view.basis, view.year, view.fingerprint);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not run the carryover.");
    }
    setConfirming(null);
    await load();
    setBusy(false);
  };

  return (
    <section className="hub-card hub-pay-card hub-carryover" aria-label="Leave carryover">
      <div className="hub-row">
        <h3>Leave carryover</h3>
        <button className="hub-btn" disabled={busy || views === null} onClick={() => void refresh()}>
          <RefreshCw size={16} aria-hidden="true" /> Refresh list
        </button>
      </div>
      <p className="hub-sub">
        At the start of a new leave year, each person keeps their unused hours up to the policy's limit. Hours over the
        limit are removed. Nothing changes until you run it.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {views === null ? (
        <p>Loading the carryover list…</p>
      ) : views.length === 0 ? (
        !error && <p className="hub-sub">Add an accrual policy first. Its limit decides what carries over.</p>
      ) : (
        views.map((view) => (
          <CarryoverYear
            key={view.basis}
            view={view}
            staffList={staffList}
            busy={busy}
            confirming={confirming === view.basis}
            onAsk={() => setConfirming(view.basis)}
            onCancel={() => setConfirming(null)}
            onRun={() => void run(view)}
          />
        ))
      )}
    </section>
  );
}

function CarryoverYear({
  view,
  staffList,
  busy,
  confirming,
  onAsk,
  onCancel,
  onRun,
}: {
  view: LeaveCarryoverPreview;
  staffList: HubStaffEntry[];
  busy: boolean;
  confirming: boolean;
  onAsk: () => void;
  onCancel: () => void;
  onRun: () => void;
}) {
  const yearly = view.basis === "calendar_year";
  const totals = leaveCarryoverTotals(view.lines);
  const name = (line: LeaveCarryoverLine) =>
    line.staffName || staffList.find((s) => s.userId === line.staffId)?.fullName || "Staff member";
  return (
    <div style={{ marginTop: 16 }}>
      <h4>{yearly ? `Into ${view.year}` : "Work anniversaries"}</h4>
      {view.run && (
        <p className="hub-sub">
          <CheckCircle2 size={16} aria-hidden="true" />{" "}
          {yearly ? `Done for ${view.year}.` : "Last run:"} {view.run.ranBy ? `${view.run.ranBy} ran it on` : "Run on"}{" "}
          {formatAgencyDate(view.run.ranAt)}. {people(view.run.people, ["keeps", "keep"])} {hours(view.run.carriedHours)}.{" "}
          {hours(view.run.forfeitedHours)} removed. To correct one person, post a leave adjustment.
        </p>
      )}
      {view.lines.length === 0 ? (
        !(yearly && view.run) && <p className="hub-sub">No one has hours to carry over right now.</p>
      ) : (
        <>
          <p className="hub-sub">
            {view.canRun
              ? yearly
                ? "Post all of last year's leave hours first. Entries added later are not counted."
                : "These people have started a new leave year."
              : `This is a look ahead, and hours may still change. You can run it from January 1, ${view.year}.`}
          </p>
          <ul className="hub-list" aria-label={yearly ? `Carryover into ${view.year}` : "Anniversary carryover"}>
            {view.lines.map((line) => (
              <li className="hub-list-item" key={`${line.staffId}:${line.leaveType}`}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{name(line)}</span>
                  <span className="hub-item-sub">{lineText(line)}</span>
                  {line.policyActive === false && (
                    <span className="hub-item-sub">
                      Limit from the last policy{line.policyStartsOn ? ` (started ${formatAgencyDate(line.policyStartsOn)})` : ""}, now inactive.
                    </span>
                  )}
                  {!yearly && <span className="hub-item-sub">New leave year began {formatAgencyDate(line.startsOn)}</span>}
                  {line.balanceAfter < 0 && (
                    <span className="hub-item-sub">
                      <AlertTriangle size={16} aria-hidden="true" /> Will be {hours(-line.balanceAfter)} below zero. Hours
                      used since then went past the limit.
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {view.canRun && !confirming && (
            <div className="hub-form-actions" style={{ marginTop: 12 }}>
              {/* The heading above says which carryover; the short label stays on one line on phones. */}
              <button
                className="hub-btn primary"
                aria-label={yearly ? undefined : "Run carryover for work anniversaries"}
                disabled={busy}
                onClick={onAsk}
              >
                <Check size={16} aria-hidden="true" /> {yearly ? `Run ${view.year} carryover` : "Run carryover"}
              </button>
            </div>
          )}
          {view.canRun && confirming && (
            <div className="hub-inline-form" style={{ marginTop: 12 }}>
              <p>
                {`${people(totals.people, ["keeps", "keep"])} ${hours(totals.carriedHours)}. ${hours(totals.forfeitedHours)} ${totals.forfeitedHours === 1 ? "is" : "are"} removed.${yearly ? ` This can be done only once for ${view.year}.` : ""}`}
              </p>
              <div className="hub-form-actions">
                <button className="hub-btn danger" disabled={busy} onClick={onRun}>
                  Yes, run it
                </button>
                <button className="hub-btn" disabled={busy} onClick={onCancel}>
                  Cancel
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
