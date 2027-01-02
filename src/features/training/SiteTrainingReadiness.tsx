/**
 * Program-site "Staff Training & Readiness": every staff member's in-home
 * sheet at THIS site, the pipeline counts, who may work in-ratio here, and
 * one-tap assignment of the site's checklist (site sections plus the
 * individualized section for every Individual living here).
 */
import { useState } from "react";
import "./inHomeSheet.css";
import { Empty } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import type { StaffTrainingProfile } from "../../data/types";
import {
  PIPELINE_LABEL,
  pipelineCounts,
  summarizeSheet,
  type InHomeSheetSummary,
  type PipelineBucket,
} from "./inHomeSheet";
import { formatHours } from "./inHomeTemplate";
import { ownReadyLine, siteReadyLine } from "./rosterState";
import { planSignatureLine, type PlanSignatureCount } from "../../data/planSignatures";

export interface SiteTrainingStaffRow {
  userId: string;
  name: string;
  role: string;
  profile: StaffTrainingProfile | null;
}

const TILE_ORDER: PipelineBucket[] = [
  "awaiting_training",
  "in_progress",
  "missing_individual",
  "awaiting_hm",
  "returned",
  "approved",
];

export function siteSheetFor(
  row: SiteTrainingStaffRow,
  siteId: string,
  siteName: string,
  today = centralTodayIso(),
): InHomeSheetSummary | null {
  if (!row.profile) return null;
  return summarizeSheet(row.profile, siteId, siteName, today);
}

export default function SiteTrainingReadiness({
  siteId,
  siteName,
  rows,
  ownOnly = false,
  individualIds,
  plans = [],
  canAssign,
  onChanged,
  onOpenTraining,
}: {
  siteId: string;
  siteName: string;
  rows: SiteTrainingStaffRow[];
  /** The viewer may read only their own training, so `rows` holds them alone. */
  ownOnly?: boolean;
  /** Individuals living at this site (each gets an individualized section). */
  individualIds: string[];
  /** The PCSP of each Individual here, with its one signature count (T742). */
  plans?: readonly (PlanSignatureCount & { individualId: string; name: string })[];
  canAssign: boolean;
  onChanged: (message: string) => void;
  onOpenTraining?: () => void;
}) {
  const { api } = useData();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const today = centralTodayIso();
  const sheets = rows.map((row) => ({ row, sheet: siteSheetFor(row, siteId, siteName, today) }));
  const assigned = sheets.filter((entry) => entry.sheet && entry.sheet.totalLines > 0);
  const counts = pipelineCounts(assigned.map((entry) => entry.sheet as InHomeSheetSummary));
  const readyCount = assigned.filter((entry) => entry.sheet?.ready).length;

  async function assign(userId: string) {
    setBusy(userId);
    setError("");
    try {
      // Site sections once; the individualized section once per Individual.
      // The generator skips lines that already exist, so this never duplicates.
      if (individualIds.length === 0) {
        await api.assignTraining({ userId, siteId, source: "checklist" });
      } else {
        for (const individualId of individualIds) {
          await api.assignTraining({ userId, siteId, individualId, source: "checklist" });
        }
      }
      onChanged("In-home checklist assigned. Anything already assigned was kept, not duplicated.");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="panel" aria-label="Staff training and readiness">
      <h2>Staff Training &amp; Readiness</h2>
      <p className="muted">
        {ownOnly
          ? ownReadyLine(
              {
                onStaffList: rows.length > 0,
                read: rows.some((row) => row.profile),
                hasChecklist: assigned.length > 0,
                ready: readyCount > 0,
              },
              siteName,
            )
          : siteReadyLine(
              {
                ready: readyCount,
                withChecklist: assigned.length,
                unread: rows.filter((row) => !row.profile).length,
                total: rows.length,
              },
              siteName,
            )}
      </p>
      {ownOnly && (
        <p className="muted">
          You can see your own training record and certificates here. Other staff's training records and certificates are
          not part of your access.
        </p>
      )}
      {plans.length > 0 && (
        <div className="inhome-plan-counts">
          <p className="muted">PCSP signatures are counted on their own, apart from this training:</p>
          <ul>
            {plans.map((plan) => (
              <li key={plan.individualId}>
                <strong>{plan.name}</strong>
                {`: ${planSignatureLine(plan)}.`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {error && <p className="form-error">{error}</p>}
      {/* House-wide counts: not shown to someone who can only be counted alone. */}
      {!ownOnly && (
        <div className="inhome-pipeline">
          {TILE_ORDER.map((bucket) => (
            <div key={bucket}>
              <strong>{counts[bucket]}</strong>
              <span className="muted">{PIPELINE_LABEL[bucket]}</span>
            </div>
          ))}
        </div>
      )}
      {rows.length === 0 ? ownOnly ? null : (
        <Empty mark="none" title="No staff" text="No staff are assigned to this home." />
      ) : (
        <div className="table-scroll">
          <table className="data-table">
            <thead>
              <tr>
                <th>Staff</th>
                <th>Checklist</th>
                <th>Progress</th>
                <th>Hours</th>
                <th>In-ratio here</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sheets.map(({ row, sheet }) => {
                const hasSheet = Boolean(sheet && sheet.totalLines > 0);
                return (
                  <tr key={row.userId}>
                    <td>
                      {row.name}
                      <br />
                      <small className="muted">{row.role}</small>
                    </td>
                    <td>
                      {!row.profile ? (
                        <span className="muted">Unavailable</span>
                      ) : !hasSheet ? (
                        <StatusBadge status="attention" label="Not assigned" />
                      ) : sheet!.status === "approved" ? (
                        <StatusBadge status="compliant" label={sheet!.statusLabel} />
                      ) : sheet!.overdue ? (
                        <StatusBadge status="late" label={`${sheet!.statusLabel} · overdue`} />
                      ) : (
                        <StatusBadge status="pending" label={sheet!.statusLabel} />
                      )}
                    </td>
                    <td className="cell-wrap">
                      {hasSheet ? `${sheet!.resolvedLines} / ${sheet!.totalLines} (${sheet!.percent}%)` : "—"}
                    </td>
                    <td className="cell-wrap">
                      {sheet
                        ? `${formatHours(sheet.hoursTotal)}h · ${formatHours(sheet.hoursWithHm)}h HM`
                        : "—"}
                    </td>
                    <td>
                      {!sheet ? (
                        "—"
                      ) : sheet.ready ? (
                        <StatusBadge status="compliant" label="Ready" />
                      ) : (
                        <StatusBadge status="attention" label="Not ready" />
                      )}
                    </td>
                    <td>
                      {canAssign && row.profile && (!hasSheet || (sheet && sheet.individuals.length < individualIds.length)) && (
                        <button
                          type="button"
                          className="button touch"
                          disabled={busy !== null}
                          onClick={() => void assign(row.userId)}
                        >
                          {busy === row.userId ? "Assigning…" : hasSheet ? "Add missing Individuals" : "Assign checklist"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {onOpenTraining && (
        <div className="site-panel-actions">
          <button type="button" className="button" onClick={onOpenTraining}>
            Open sheets on the Training page
          </button>
        </div>
      )}
    </div>
  );
}
