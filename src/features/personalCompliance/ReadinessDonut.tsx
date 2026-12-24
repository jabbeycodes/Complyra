/**
 * ReadinessDonut — the status-mix donut for a personal readiness roll-up,
 * drawn in exactly the grammar of the house compliance donuts
 * (components/StatusMixDonut): same ring, same center total, same legend
 * rows with counts and percents spelled out as text, so no segment is
 * carried by color alone. Segments are Current / Due soon / Missing or
 * expired (personalCompliance.ts).
 *
 * House style (#398): solid segment fills over the Paper token track, no
 * animation, no tooltip. The ring is decorative (aria-hidden); the
 * figure's aria-label and the legend carry the values.
 */
import MeterRing, { MeterMark } from "../../components/MeterRing";
import type { LabelledSlice } from "../../components/scoreSlices";

export default function ReadinessDonut({
  segments,
  total,
  variant = "full",
  label = "Personal compliance",
  center,
  size = variant === "mini" ? 76 : 180,
  showPercent = true,
}: {
  segments: LabelledSlice[];
  total: number;
  /** "mini" drops the legend for the compact Overview strip. */
  variant?: "full" | "mini";
  /**
   * What the ring measures, for its accessible name. Defaults to the
   * personal-compliance wording; role-home tiles name their own measure.
   */
  label?: string;
  /**
   * Optional center override (score donuts show the score, e.g. "82%",
   * over a short word such as "in place"). Defaults to the total.
   */
  center?: { value: string; label: string };
  size?: number;
  /**
   * False when the centre is a weighted score: a share of the count beside
   * it would read as a second, different score.
   */
  showPercent?: boolean;
}) {
  const summary = segments
    .map((segment) => {
      const pct = total ? Math.round((segment.count / total) * 100) : 0;
      return `${segment.label} ${segment.count}${showPercent ? ` (${pct}%)` : ""}`;
    })
    .join(", ");

  return (
    <figure
      className={`status-mix${variant === "mini" ? " status-mix-mini" : ""}`}
      aria-label={`${label} status mix. ${summary}`}
    >
      <MeterRing
        slices={segments}
        total={total}
        size={size}
        center={center ?? { value: String(total), label: "items" }}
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
                  {segment.count}{showPercent ? ` · ${pct}%` : ""}
                </strong>
              </li>
            );
          })}
        </ul>
      )}
    </figure>
  );
}
