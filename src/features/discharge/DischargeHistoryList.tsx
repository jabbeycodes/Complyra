/**
 * DischargeHistoryList — T456 / T536: the discharge and re-admission history
 * of one person: what happened, the house, the reason, who did it and the
 * note. No dates (D68): status, reason, house, who and the note only.
 *
 * Shown on the archived chart and, after a re-admission, on the active chart.
 * Only archive readers (agency-wide readers and holders of
 * individuals.discharge) get rows: the individual_discharges select policy
 * and the local mirror return nothing to anyone else.
 */
import type { DischargeHistoryRow } from "../../data/individualDischarge";

export function dischargeHistoryLine(row: DischargeHistoryRow): string {
  const house = row.siteName || "a house";
  const what =
    row.kind === "discharged"
      ? `Discharged from ${house}${row.reasonLabel ? ` — ${row.reasonLabel}` : ""}`
      : `Re-admitted to ${house}`;
  return row.actedByName ? `${what} (by ${row.actedByName})` : what;
}

export function DischargeHistoryList({ rows }: { rows: readonly DischargeHistoryRow[] }) {
  return (
    <ul className="discharge-history-list">
      {rows.map((row) => (
        <li key={row.id}>
          <span>{dischargeHistoryLine(row)}</span>
          {row.note && <span className="discharge-history-note">Note: {row.note}</span>}
        </li>
      ))}
    </ul>
  );
}
