/**
 * T638: the step between "Lock period" / "Export CSV" and the write.
 *
 * Shows, in plain words, everything the database will check
 * (public.pay_period_close_check) and, for an export, what the file will
 * hold: people, rows, regular / overtime / leave totals, rows with no pay
 * rate, and who is left out. With nothing unfinished, one tap confirms.
 * With anything unfinished, each item is listed and going ahead needs a
 * reason, which is saved on the period and written to the Activity log.
 */
import { useState } from "react";
import { AlertTriangle, CheckCircle2, Download, Lock, RotateCw } from "lucide-react";
import type { HrPayPeriod } from "../../data/hr";
import type { PayrollBlocker, PayrollCloseStage } from "../../data/payrollCloseCheck";
import { describePayPeriod, payrollDate } from "../../data/payrollIntegrity";
import type { WeightedRateWeek } from "../../data/payrollSites";

export interface PayrollExportPreviewPerson {
  staffId: string;
  name: string;
  regularHours: number;
  overtimeHours: number;
  leaveHours: number;
  totalHours: number;
  /** One line per row in the file: house (or none) and its rate (or none). */
  lines: { siteName: string | null; payRate: string | null; hours: number }[];
  weightedWeeks: WeightedRateWeek[];
}

export interface PayrollExportPreview {
  people: PayrollExportPreviewPerson[];
  rowCount: number;
  blankRateRows: number;
  totals: { regular: number; overtime: number; leave: number; total: number };
  /** People with a timecard or time in the period who are NOT in the file. */
  leftOut: { name: string; state: string }[];
  /** Time left out because an overlapping pay period's file pays it. */
  paidElsewhere: { staffId: string; name: string; workedHours: number; leaveHours: number; periods: string[] }[];
}

const h = (hours: number) => `${hours.toFixed(2)} h`;
const money = (n: number) => `$${n.toFixed(2)}`;

export function PayPeriodClosePanel({
  stage,
  period,
  blockers,
  preview,
  failed,
  error,
  busy,
  onRetry,
  onConfirm,
  onCancel,
}: {
  stage: PayrollCloseStage;
  period: HrPayPeriod;
  /** Null while the check is loading, and when it failed. */
  blockers: PayrollBlocker[] | null;
  /** Export only; null while it is being built. */
  preview?: PayrollExportPreview | null;
  /** The check could not run: nothing can be confirmed until it does. */
  failed: boolean;
  error: string;
  busy: boolean;
  onRetry: () => void;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const hasBlockers = (blockers?.length ?? 0) > 0;
  const checked = !failed && blockers !== null && (stage === "lock" || !!preview);
  const canConfirm = !busy && checked && (!hasBlockers || reason.trim().length > 0);
  const title = describePayPeriod(period);
  const confirmLabel =
    stage === "lock"
      ? hasBlockers
        ? "Lock anyway"
        : "Yes, lock this period"
      : hasBlockers
        ? "Export anyway"
        : "Download file and mark exported";

  return (
    <section
      className="hub-inline-form payroll-close"
      aria-label={stage === "lock" ? `Lock ${title}` : `Export ${title}`}
      data-testid={`payroll-close-${stage}`}
    >
      <h3>{stage === "lock" ? `Lock ${title}?` : `Export ${title}?`}</h3>
      <p className="hub-sub">
        {stage === "lock"
          ? "Locking stops timecards in this period from changing. You can reopen it later, with a reason."
          : period.status === "exported"
            ? "This period was exported before. This downloads a new file; if payroll already ran from the old one, only send this one if your payroll company expects a correction."
            : "This downloads the file for your payroll company and marks the period exported. Only approved timecards are in the file."}
      </p>

      {stage === "export" && preview && <ExportSummary preview={preview} />}

      {error && (
        <div className="hub-error" role="alert">
          {error}
        </div>
      )}

      {failed ? (
        <p className="payroll-close-warn">
          <AlertTriangle size={20} aria-hidden="true" />
          <span>
            <strong>Not checked.</strong> This period can't be {stage === "lock" ? "locked" : "exported"} until the
            check works.
          </span>
        </p>
      ) : !checked ? (
        <p className="hub-sub" role="status">
          Checking this pay period…
        </p>
      ) : !hasBlockers ? (
        <p className="payroll-close-ok" role="status">
          <CheckCircle2 size={20} aria-hidden="true" />
          <span>
            <strong>Ready.</strong> Every timecard is approved and unchanged, nobody has time without a timecard, and
            every approved hour has a pay rate.
          </span>
        </p>
      ) : (
        <div className="payroll-close-blockers" role="status">
          <p>
            <strong>
              {blockers.length === 1 ? "1 thing to look at first" : `${blockers.length} things to look at first`}
            </strong>
          </p>
          <ul>
            {blockers.map((b, i) => (
              <li key={`${b.code}:${b.staffId ?? ""}:${i}`} data-testid="payroll-close-blocker">
                <AlertTriangle size={18} aria-hidden="true" />
                <span>{b.message}</span>
              </li>
            ))}
          </ul>
          <label>
            Why are you going ahead anyway?
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={1000}
              rows={2}
              required
              aria-describedby="payroll-close-reason-help"
            />
          </label>
          <span className="hub-item-sub" id="payroll-close-reason-help">
            Your reason is saved with this pay period and shown in the Activity log. Or cancel and fix these first.
          </span>
        </div>
      )}

      <div className="hub-form-actions">
        {failed ? (
          <button className="hub-btn primary" disabled={busy} onClick={onRetry}>
            <RotateCw size={16} aria-hidden="true" /> Try again
          </button>
        ) : (
          <button
            className={`hub-btn ${hasBlockers ? "danger" : "primary"}`}
            disabled={!canConfirm}
            onClick={() => onConfirm(reason.trim())}
          >
            {stage === "lock" ? <Lock size={16} aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}{" "}
            {confirmLabel}
          </button>
        )}
        <button className="hub-btn" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </section>
  );
}

function ExportSummary({ preview }: { preview: PayrollExportPreview }) {
  const { totals } = preview;
  return (
    <div className="payroll-close-summary" data-testid="payroll-export-preview">
      <p>
        <strong>
          In the file: {preview.people.length} {preview.people.length === 1 ? "person" : "people"},{" "}
          {preview.rowCount} {preview.rowCount === 1 ? "row" : "rows"}
        </strong>
      </p>
      <ul className="payroll-close-totals">
        <li>Regular {h(totals.regular)}</li>
        <li>Overtime {h(totals.overtime)}</li>
        <li>Paid leave {h(totals.leave)}</li>
        <li>
          <strong>Total {h(totals.total)}</strong>
        </li>
      </ul>
      {preview.blankRateRows > 0 && (
        <p className="payroll-close-warn">
          <AlertTriangle size={18} aria-hidden="true" />
          <span>
            {preview.blankRateRows === 1
              ? "1 row has no pay rate."
              : `${preview.blankRateRows} rows have no pay rate.`}{" "}
            Your payroll company will use the rate it has on file, if any.
          </span>
        </p>
      )}
      {preview.paidElsewhere.length > 0 && (
        <div data-testid="payroll-paid-elsewhere">
          <p className="payroll-close-warn">
            <AlertTriangle size={18} aria-hidden="true" />
            <span>
              <strong>Left out so it is not paid twice.</strong> These periods overlap, and this time is paid in the
              period approved first:
            </span>
          </p>
          <ul className="payroll-close-leftout">
            {preview.paidElsewhere.map((p) => (
              <li key={p.staffId}>
                {p.name} —{" "}
                {[p.workedHours > 0 && `${h(p.workedHours)} worked`, p.leaveHours > 0 && `${h(p.leaveHours)} paid leave`]
                  .filter(Boolean)
                  .join(" and ")}
                , paid in {p.periods.join(" and ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.leftOut.length > 0 && (
        <div>
          <p>
            <strong>Not in the file (not approved):</strong>
          </p>
          <ul className="payroll-close-leftout">
            {preview.leftOut.map((p) => (
              <li key={p.name}>
                {p.name} — {p.state}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.people.length > 0 && (
        <details>
          <summary>See each person</summary>
          <ul className="hub-list">
            {preview.people.map((p) => (
              <li className="hub-list-item" key={p.staffId} data-testid="payroll-export-person">
                <div className="hub-item-main">
                  <span className="hub-item-title">{p.name}</span>
                  <span className="hub-item-sub">
                    {h(p.regularHours)} regular · {h(p.overtimeHours)} overtime
                    {p.leaveHours > 0 ? ` · ${h(p.leaveHours)} paid leave` : ""} · {h(p.totalHours)} total
                  </span>
                  {p.lines.map((l, i) => (
                    <span className="hub-item-sub" key={i}>
                      {l.siteName ?? "No house"}: {h(l.hours)} at{" "}
                      {l.payRate ? `${money(Number(l.payRate))}/h` : "no pay rate"}
                    </span>
                  ))}
                  {p.weightedWeeks.map((w) => (
                    <span className="hub-item-sub" key={w.startsOn} data-testid="payroll-weighted-week">
                      Week {payrollDate(w.startsOn)} – {payrollDate(w.endsOn)}: two or more pay rates with{" "}
                      {h(w.overtimeMinutes / 60)} overtime. Estimated regular rate {money(w.regularRate)}/h (weighted
                      average), so overtime about {money(w.overtimeRate)}/h.
                      {w.splitWeek
                        ? " This week is split across two pay periods; the rate counts the whole week, so it can change if hours in the other period change."
                        : ""}{" "}
                      Your payroll company calculates the pay.
                    </span>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
