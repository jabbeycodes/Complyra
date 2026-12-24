/**
 * DashboardCharts — the dashboards' visual vocabulary, chosen per job
 * (dataviz form heuristic):
 *
 *  - StatusDonut: part-to-whole of the filtered pool (one whole, ≤4 parts).
 *  - HouseBars: stacked horizontal bars to COMPARE houses on one baseline.
 *  - DueSummary: overdue as one count, then bars for the work still ahead
 *    (built from the items' own due dates — no invented history).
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
import MeterRing from "../../components/MeterRing";
import { METER_COLORS } from "../../components/meterTones";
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

/* The shared ring order and colours (components/meterTones.ts). */
const RING_ORDER: ChartStatus[] = ["complete", "upcoming", "dueSoon", "attention"];
const RING_COLORS: Record<ChartStatus, string> = {
  complete: METER_COLORS.good,
  upcoming: METER_COLORS.later,
  dueSoon: METER_COLORS.due,
  attention: METER_COLORS.missing,
};

/** Part-to-whole donut; each legend row narrows the lists to that status. */
export function StatusDonut({
  counts,
  onPick,
}: {
  counts: StatusCounts;
  onPick: (statuses: WorkStatus[]) => void;
}) {
  return (
    <div className="dash-donut">
      <MeterRing
        className="dash-donut-svg"
        size={160}
        slices={RING_ORDER.map((key) => ({ key, count: chartCount(counts, key), color: RING_COLORS[key] }))}
        center={{ value: String(counts.open), label: "open" }}
        label={`${counts.open} open of ${counts.total} items`}
      />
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

/**
 * Open work by when it falls due. Overdue work is a count of its own above
 * the bars (T748): on one scale, 535 overdue left 30 due this week as a
 * sliver. The bars compare only the work still ahead, and say so.
 */
export function DueSummary({
  buckets,
  onPick,
}: {
  buckets: { bucket: TimelineBucket; count: number }[];
  onPick: (bucket: TimelineBucket) => void;
}) {
  const overdue = buckets.find((b) => b.bucket === "overdue")?.count ?? 0;
  const ahead = buckets.filter((b) => b.bucket !== "overdue");
  const max = Math.max(1, ...ahead.map((b) => b.count));
  const total = ahead.reduce((n, b) => n + b.count, 0);
  return (
    <div className="dash-due">
      {overdue > 0 ? (
        <button type="button" className="dash-due-alert" onClick={() => onPick("overdue")}>
          <CircleAlert size={22} aria-hidden="true" />
          <strong>{overdue}</strong>
          <span>overdue or missing now</span>
        </button>
      ) : (
        <p className="dash-due-clear">
          <CircleCheck size={22} aria-hidden="true" /> Nothing is overdue.
        </p>
      )}
      <p className="dash-due-note">
        {total === 0
          ? "Nothing else is waiting."
          : `${total} not overdue. The bars compare these ${total} only.`}
      </p>
      {total > 0 && (
        <ol className="dash-due-bars">
          {ahead.map((b) => (
            <li key={b.bucket}>
              <button
                type="button"
                className="dash-due-bar"
                onClick={() => onPick(b.bucket)}
                aria-label={`${TIMELINE_LABELS[b.bucket]}: ${b.count} open`}
              >
                <span>{TIMELINE_LABELS[b.bucket]}</span>
                <span className="dash-due-track" aria-hidden="true">
                  {b.count > 0 && (
                    <span
                      className={`dash-due-fill ${b.bucket === "week1" ? "fill-dueSoon" : "fill-upcoming"}`}
                      style={{ width: `${(b.count / max) * 100}%` }}
                    />
                  )}
                </span>
                <strong>{b.count}</strong>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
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
