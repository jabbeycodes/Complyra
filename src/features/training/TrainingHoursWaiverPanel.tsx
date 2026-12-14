/**
 * D41 (founder decision 2026-12-05) recorded training-hours waivers; D55
 * (founder decision 2026-12-14) made training hours tracked, never enforced.
 *
 * Since D55 nothing requires a waiver, so this is a RECORD surface only: the
 * waivers already recorded for a staff member (who, the period, the reason,
 * and any revocation) stay readable as history. No waive or revoke action is
 * offered here — nothing a waiver could unblock is gated any more. The rows
 * and their Activity-log entries are untouched (the data layer keeps them).
 */
import "./inHomeSheet.css";
import { formatDate } from "../../components";
import { centralTodayIso } from "../../data/menuRecords";
import type { StaffTrainingProfile, TrainingHoursWaiver } from "../../data/types";

function waiverPeriod(row: TrainingHoursWaiver): string {
  return `${formatDate(row.periodStart)} – ${formatDate(row.periodEnd)}`;
}

function waiverState(row: TrainingHoursWaiver, today: string): string {
  if (row.revokedAt) {
    return `revoked by ${row.revokedByName} on ${formatDate(row.revokedAt.slice(0, 10))}: ${row.revokeReason}`;
  }
  if (row.periodEnd < today) return "ended";
  if (row.periodStart > today) return `starts ${formatDate(row.periodStart)}`;
  return "in period";
}

export default function TrainingHoursWaiverPanel({ profile }: { profile: StaffTrainingProfile }) {
  const today = centralTodayIso();
  const history = [...(profile.hoursWaivers ?? [])].sort((a, b) =>
    b.waivedAt.localeCompare(a.waivedAt),
  );
  if (history.length === 0) return null;

  return (
    <section className="inhome-waiver" aria-label="Training-hours waiver records">
      <details className="inhome-waiver-history">
        <summary>Waiver records ({history.length})</summary>
        <ul>
          {history.map((row) => (
            <li key={row.id}>
              <strong>{waiverPeriod(row)}</strong> — recorded by {row.waivedByName} on{" "}
              {formatDate(row.waivedAt.slice(0, 10))}: {row.reason}
              <span className="muted"> · {waiverState(row, today)}</span>
            </li>
          ))}
        </ul>
      </details>
    </section>
  );
}
