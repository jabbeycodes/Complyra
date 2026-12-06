/**
 * ReadinessDonut — the status-mix donut for a personal readiness roll-up,
 * drawn in the grammar of the house compliance donuts
 * (components/StatusMixDonut): same ring, same center total, same legend
 * rows with counts and percents spelled out as text, so no segment is
 * carried by color alone. Segments are Current / Due soon / Missing or
 * expired (personalCompliance.ts).
 *
 * The ring is drawn with Recharts: solid fills straight from each
 * segment's color over a paper track, no animation, no tooltip, no default
 * palette. The chart is decorative (aria-hidden); the figure's aria-label
 * and the legend carry the values.
 */
import { Label, Pie, PieChart } from "recharts";
import type { ComplianceSegment } from "./personalCompliance";

/* Ring geometry in the original 96-unit viewBox: radius 36, stroke 14. */
const VIEWBOX = 96;
const OUTER = 43;
const INNER = 29;
const TRACK = [{ key: "track", value: 1 }];

export default function ReadinessDonut({
  segments,
  total,
  variant = "full",
}: {
  segments: ComplianceSegment[];
  total: number;
  /** "mini" drops the legend for the compact Overview strip. */
  variant?: "full" | "mini";
}) {
  const size = variant === "mini" ? 76 : 180;
  const scale = size / VIEWBOX;
  const filled = total ? segments.filter((segment) => segment.count > 0) : [];
  const data = filled.map((segment) => ({
    key: segment.key,
    value: segment.count,
    fill: segment.color,
  }));

  const summary = segments
    .map((segment) => {
      const pct = total ? Math.round((segment.count / total) * 100) : 0;
      return `${segment.label} ${segment.count} (${pct}%)`;
    })
    .join(", ");

  return (
    <figure
      className={`status-mix${variant === "mini" ? " status-mix-mini" : ""}`}
      aria-label={`Personal compliance status mix. ${summary}`}
    >
      <div
        className="status-mix-chart"
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        <PieChart
          width={size}
          height={size}
          margin={{ top: 0, right: 0, bottom: 0, left: 0 }}
          accessibilityLayer={false}
        >
          <Pie
            data={TRACK}
            dataKey="value"
            cx="50%"
            cy="50%"
            innerRadius={INNER * scale}
            outerRadius={OUTER * scale}
            fill="var(--color-paper)"
            stroke="none"
            isAnimationActive={false}
          >
            <Label
              position="center"
              content={() => (
                <g transform={`scale(${scale})`}>
                  <text
                    x="48"
                    y="46"
                    textAnchor="middle"
                    className="status-mix-total"
                  >
                    {total}
                  </text>
                  <text
                    x="48"
                    y="60"
                    textAnchor="middle"
                    className="status-mix-total-label"
                  >
                    items
                  </text>
                </g>
              )}
            />
          </Pie>
          <Pie
            data={data}
            dataKey="value"
            nameKey="key"
            cx="50%"
            cy="50%"
            innerRadius={INNER * scale}
            outerRadius={OUTER * scale}
            startAngle={90}
            endAngle={-270}
            stroke="none"
            isAnimationActive={false}
          />
        </PieChart>
      </div>
      {variant === "full" && (
        <ul className="status-mix-legend">
          {segments.map((segment) => {
            const pct = total ? Math.round((segment.count / total) * 100) : 0;
            return (
              <li key={segment.key}>
                <i style={{ background: segment.color }} aria-hidden="true" />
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
