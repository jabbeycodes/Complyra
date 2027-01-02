/**
 * BinderDonut — the binder board's donut, drawn in exactly the grammar
 * of the platform's compliance donuts (components/StatusMixDonut and
 * personalCompliance/ReadinessDonut): same ring geometry, same track,
 * same legend rows with counts and percents spelled out as text, so no
 * segment is carried by color alone. The center carries the headline
 * percent complete; the segments say how the rest of the ring divides
 * (satisfied / awaiting verification / outstanding).
 */
import MeterRing, { MeterMark } from "../../components/MeterRing";
import type { BinderDonutSegmentData } from "./binderBoardStats";

export default function BinderDonut({
  segments,
  total,
  percent,
  variant = "full",
  label = "Binder completion",
}: {
  segments: BinderDonutSegmentData[];
  /** Required items the ring divides (the segments' denominator). */
  total: number;
  /** Satisfied share as a whole percent — the center number. */
  percent: number;
  /** "mini" drops the legend for cards and the binder header. */
  variant?: "full" | "mini";
  /** What the ring describes, for the accessible summary. */
  label?: string;
}) {
  const summary = segments
    .map((segment) => {
      const pct = total ? Math.round((segment.count / total) * 100) : 0;
      return `${segment.label} ${segment.count} (${pct}%)`;
    })
    .join(", ");

  return (
    <figure
      className={`status-mix binder-donut${variant === "mini" ? " status-mix-mini" : ""}`}
      aria-label={`${label}: ${percent}% complete. ${summary}`}
    >
      <MeterRing
        slices={segments}
        total={total}
        size={variant === "mini" ? 76 : 180}
        center={{ value: `${percent}%`, label: "complete" }}
      />
      {variant === "full" && (
        <ul className="status-mix-legend">
          {segments.map((segment) => {
            const pct = total ? Math.round((segment.count / total) * 100) : 0;
            return (
              <li key={segment.key}>
                <MeterMark color={segment.color} />
                <span>{segment.label}</span>
                <strong>
                  {segment.count} · {pct}%
                </strong>
              </li>
            );
          })}
        </ul>
      )}
    </figure>
  );
}
