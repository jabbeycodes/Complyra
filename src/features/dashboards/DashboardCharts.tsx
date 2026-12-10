/**
 * DashboardCharts — the dashboards' visual vocabulary, chosen per job
 * (dataviz form heuristic):
 *
 *  - StatusDonut: part-to-whole of the filtered pool (one whole, ≤4 parts).
 *  - HouseBars: stacked horizontal bars to COMPARE houses on one baseline.
 *  - TimelineColumns: open work by when it falls due (a forward look built
 *    from the items' own due dates — no invented history).
 *  - TypeBars: ranked horizontal bars, one hue, largest first.
 *  - TrendColumns: completions per week, only where history exists.
 *
 * Palette (locked house colors, validated with the dataviz validator:
 * CVD ΔE ≥ 11.5, normal-vision ΔE ≥ 15.6): Clay = overdue or missing,
 * amber = due soon, Sage = coming up, deep Moss = complete. Amber's
 * contrast on paper is below 3:1, so every chart carries visible labels
 * and counts; status is always icon + text, never color alone. Every
 * segment, bar, column and legend row is a button that narrows the lists
 * or opens the record.
 */
import { ArrowUpRight, CircleAlert, CircleCheck, Clock3, CalendarClock } from "lucide-react";
import type { ReactNode } from "react";
import {
  TIMELINE_LABELS,
  type HouseRow,
  type StatusCounts,
  type TimelineBucket,
} from "./dashboardFilters";
import { WORK_TYPE_LABELS, type WorkStatus, type WorkType } from "./workItems";

export type ChartStatus = "attention" | "dueSoon" | "upcoming" | "complete";

export const CHART_STATUS: { key: ChartStatus; label: string; statuses: WorkStatus[]; icon: ReactNode }[] = [
  { key: "attention", label: "Overdue or missing", statuses: ["overdue", "missing"], icon: <CircleAlert size={15} aria-hidden="true" /> },
  { key: "dueSoon", label: "Due soon", statuses: ["dueSoon"], icon: <Clock3 size={15} aria-hidden="true" /> },
  { key: "upcoming", label: "Coming up", statuses: ["upcoming"], icon: <CalendarClock size={15} aria-hidden="true" /> },
  { key: "complete", label: "Complete", statuses: ["complete"], icon: <CircleCheck size={15} aria-hidden="true" /> },
];

export function chartCount(counts: StatusCounts, key: ChartStatus): number {
  if (key === "attention") return counts.overdue + counts.missing;
  return counts[key];
}

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

/** Part-to-whole donut; each legend row narrows the lists to that status. */
export function StatusDonut({
  counts,
  onPick,
}: {
  counts: StatusCounts;
  onPick: (statuses: WorkStatus[]) => void;
}) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const gap = counts.total > 1 ? 2 : 0;
  let offset = 0;
  const arcs = CHART_STATUS.map((s) => {
    const n = chartCount(counts, s.key);
    const len = counts.total ? (n / counts.total) * c : 0;
    const arc = { key: s.key, dash: Math.max(0, len - gap), offset };
    offset += len;
    return arc;
  }).filter((a) => a.dash > 0);
  return (
    <div className="dash-donut">
      <svg viewBox="0 0 140 140" className="dash-donut-svg" role="img" aria-label={`${counts.open} open of ${counts.total} items`}>
        <circle cx="70" cy="70" r={r} className="dash-donut-track" />
        {arcs.map((a) => (
          <circle
            key={a.key}
            cx="70"
            cy="70"
            r={r}
            className={`dash-donut-arc fill-${a.key}`}
            strokeDasharray={`${a.dash} ${c - a.dash}`}
            strokeDashoffset={-a.offset}
            transform="rotate(-90 70 70)"
          />
        ))}
        <text x="70" y="68" textAnchor="middle" className="dash-donut-value">
          {counts.open}
        </text>
        <text x="70" y="88" textAnchor="middle" className="dash-donut-unit">
          open
        </text>
      </svg>
      <ul className="dash-legend">
        {CHART_STATUS.map((s) => {
          const n = chartCount(counts, s.key);
          return (
            <li key={s.key}>
              <button type="button" className={`dash-legend-row tone-${s.key}`} onClick={() => onPick(s.statuses)}>
                <span className={`dash-swatch fill-${s.key}`} aria-hidden="true" />
                {s.icon}
                <span className="dash-legend-label">{s.label}</span>
                <strong>{n}</strong>
                <small>{pct(n, counts.total)}%</small>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** One thin stacked bar (attention | due soon | coming up | complete). */
export function StackBar({ counts, scale }: { counts: StatusCounts; scale: number }) {
  return (
    <span className="dash-stack" aria-hidden="true">
      {CHART_STATUS.map((s) => {
        const n = chartCount(counts, s.key);
        return n ? (
          <span key={s.key} className={`dash-stack-seg fill-${s.key}`} style={{ flexGrow: n, flexBasis: 0 }} />
        ) : null;
      })}
      <span className="dash-stack-rest" style={{ flexGrow: Math.max(0, scale - counts.total), flexBasis: 0 }} />
    </span>
  );
}

export function countsLine(counts: StatusCounts): string {
  return `${counts.overdue + counts.missing} overdue or missing · ${counts.dueSoon} due soon · ${counts.upcoming} coming up · ${counts.complete} complete`;
}

/** Houses compared on one baseline; tap a house to narrow, or open it. */
export function HouseBars({
  rows,
  onPickHouse,
  onOpenHouse,
}: {
  rows: HouseRow[];
  onPickHouse: (siteId: string) => void;
  onOpenHouse: (siteId: string) => void;
}) {
  const scale = Math.max(1, ...rows.map((r) => r.counts.total));
  if (!rows.length) return <p className="dash-empty">No houses in this view.</p>;
  return (
    <ul className="dash-house-bars">
      {rows.map((row) => (
        <li key={row.siteId} className="dash-house-bar">
          <button type="button" className="dash-house-pick" onClick={() => onPickHouse(row.siteId)} aria-label={`Show only ${row.name}: ${countsLine(row.counts)}`}>
            <span className="dash-house-name">{row.name}</span>
            <StackBar counts={row.counts} scale={scale} />
            <small className="dash-house-counts">{countsLine(row.counts)}</small>
          </button>
          <button type="button" className="dash-icon-button" onClick={() => onOpenHouse(row.siteId)} aria-label={`Open ${row.name}`}>
            <ArrowUpRight size={16} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Open work by when it falls due. Each column narrows the lists. */
export function TimelineColumns({
  buckets,
  onPick,
}: {
  buckets: { bucket: TimelineBucket; count: number }[];
  onPick: (bucket: TimelineBucket) => void;
}) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <ol className="dash-columns-chart">
      {buckets.map((b) => (
        <li key={b.bucket}>
          <button
            type="button"
            className="dash-column"
            onClick={() => onPick(b.bucket)}
            aria-label={`${TIMELINE_LABELS[b.bucket]}: ${b.count} open`}
          >
            <span className="dash-column-value">{b.count}</span>
            <span className="dash-column-track">
              <span
                className={`dash-column-fill ${b.bucket === "overdue" ? "fill-attention" : b.bucket === "week1" ? "fill-dueSoon" : "fill-upcoming"}`}
                style={{ height: `${Math.round((b.count / max) * 100)}%` }}
              />
            </span>
            <span className="dash-column-label">{TIMELINE_LABELS[b.bucket]}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Ranked bars, one hue: which kinds of work are open, largest first. */
export function TypeBars({
  rows,
  onPick,
}: {
  rows: { type: WorkType; open: number; overdue: number }[];
  onPick: (type: WorkType) => void;
}) {
  const max = Math.max(1, ...rows.map((r) => r.open));
  if (!rows.length) return <p className="dash-empty">Nothing open in this view.</p>;
  return (
    <ul className="dash-type-bars">
      {rows.map((row) => (
        <li key={row.type}>
          <button type="button" className="dash-type-bar" onClick={() => onPick(row.type)}>
            <span className="dash-type-label">{WORK_TYPE_LABELS[row.type]}</span>
            <span className="dash-type-track" aria-hidden="true">
              <span className="dash-type-fill" style={{ width: `${Math.max(4, Math.round((row.open / max) * 100))}%` }} />
            </span>
            <strong>{row.open}</strong>
            <small>{row.overdue ? `${row.overdue} overdue` : "none overdue"}</small>
          </button>
        </li>
      ))}
    </ul>
  );
}

function weekLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

/** Completions per week (register completedAt history). */
export function TrendColumns({
  series,
  onOpen,
}: {
  series: { start: string; count: number }[];
  onOpen: () => void;
}) {
  const max = Math.max(1, ...series.map((s) => s.count));
  const total = series.reduce((n, s) => n + s.count, 0);
  return (
    <div className="dash-trend">
      <ol className="dash-trend-columns">
        {series.map((s) => (
          <li key={s.start}>
            <button
              type="button"
              className="dash-trend-column"
              onClick={onOpen}
              aria-label={`Week of ${weekLabel(s.start)}: ${s.count} completed`}
              title={`Week of ${weekLabel(s.start)}: ${s.count} completed`}
            >
              <span className="dash-trend-fill fill-complete" style={{ height: `${Math.round((s.count / max) * 100)}%` }} />
            </button>
          </li>
        ))}
      </ol>
      <p className="dash-trend-axis">
        <span>Week of {weekLabel(series[0].start)}</span>
        <span>{total} completed in {series.length} weeks</span>
        <span>This week</span>
      </p>
    </div>
  );
}
