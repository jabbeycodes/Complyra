import { useState } from "react";
import { Modal } from "../components";
import MeterRing, { MeterMark } from "./MeterRing";
import { METER_COLORS } from "./meterTones";
import { statusMix, type Requirement } from "../domain";

const SLICES = [
  { key: "compliant" as const, label: "Compliant", color: METER_COLORS.good },
  { key: "review" as const, label: "Pending review", color: METER_COLORS.review },
  { key: "dueSoon" as const, label: "Due soon", color: METER_COLORS.due },
  { key: "overdue" as const, label: "Overdue or expired", color: METER_COLORS.missing },
  { key: "upcoming" as const, label: "Upcoming", color: METER_COLORS.later },
];

function mixRows(items: Requirement[]) {
  const mix = statusMix(items);
  return SLICES.map((slice) => ({ ...slice, count: mix[slice.key] })).filter(
    (row) => row.key !== "upcoming" || row.count > 0,
  );
}

/** The ring alone, for a card that is itself a button and says the rest in text. */
export function StatusMixRing({ items, score, size }: { items: Requirement[]; score: string; size: number }) {
  return <MeterRing slices={mixRows(items)} size={size} className="status-mix-ring" center={{ value: score, label: "current" }} label={`${score} current`} />;
}

export default function StatusMixDonut({
  items,
  includesConsents = false,
  pending,
  center,
}: {
  items: Requirement[];
  /**
   * True when the rendered pool includes scored consent items. Callers
   * pass requirementPopulation(items).includesConsents (the population
   * contract in features/overview) — this component sits below features
   * and cannot import it. The label then names both populations,
   * matching the population's scopeName; the default keeps the
   * requirements-only wording byte-identical.
   */
  includesConsents?: boolean;
  /**
   * T43 honest load: when the pool behind this donut is not fully loaded
   * (or failed), pass a short state word ("Loading", "Unavailable"). The
   * donut then draws only its empty track with that word in the centre
   * and no counts, so a partial pool is never drawn as the population.
   */
  pending?: string;
  /** The figure in the middle (a house shows its score). Defaults to the item count. */
  center?: { value: string; label: string };
}) {
  const [selected, setSelected] = useState<string | null>(null);
  if (pending) {
    return (
      <figure
        className="status-mix"
        role="status"
        aria-busy={pending === "Loading"}
        aria-label={`Status mix: ${pending.toLowerCase()}. No counts are shown until every record is in.`}
      >
        <MeterRing center={{ label: pending }} />
      </figure>
    );
  }
  const selectedRows = selected ? items.filter(item => selected === "compliant" ? item.status === "Compliant" : selected === "dueSoon" ? item.status === "Due soon" : selected === "overdue" ? ["Overdue", "Expired"].includes(item.status) : selected === "review" ? item.status === "Pending review" : item.status === "Upcoming") : [];
  const rows = mixRows(items);
  const total = rows.reduce((sum, row) => sum + row.count, 0);

  const summary = rows
    .map((row) => {
      const pct = total ? Math.round((row.count / total) * 100) : 0;
      return `${row.label} ${row.count} (${pct}%)`;
    })
    .join(", ");

  return (
    <figure
      className="status-mix"
      aria-label={`${includesConsents ? "Requirements and consents" : "Requirement"} status mix. ${summary}`}
    >
      <MeterRing slices={rows} center={center ?? { value: String(total), label: "items" }} />
      <ul className="status-mix-legend">
        {rows.map((row) => {
          const pct = total ? Math.round((row.count / total) * 100) : 0;
          return (
            <li key={row.key}>
              <MeterMark color={row.color} />
              <button type="button" className="text-button" onClick={() => setSelected(row.key)} aria-label={`View ${row.count} ${row.label.toLowerCase()} requirement records`}>{row.label}</button>
              <strong>
                {row.count} · {pct}%
              </strong>
            </li>
          );
        })}
      </ul>
      {selected !== null && <Modal title="Requirement source records" onClose={() => setSelected(null)} wide>
        <p>{selectedRows.length} matching requirement record{selectedRows.length === 1 ? "" : "s"} in this chart's authorized scope.</p>
        {!selectedRows.length ? <p>No records in this status. This does not assess other compliance areas.</p> : <ul className="record-list">{selectedRows.map(row => <li key={row.id} className="record-row">
          <div><strong>{row.title}</strong><p>{row.person} · {row.site} · {row.status} · due {row.due}</p><p>Owner: {row.owner} · {row.source}, page {row.page}</p><p>Evidence: {row.evidence || "Not recorded"}</p></div>
        </li>)}</ul>}
      </Modal>}
    </figure>
  );
}
