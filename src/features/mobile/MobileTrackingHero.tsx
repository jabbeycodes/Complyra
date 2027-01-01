/**
 * Mobile home hero — the "Today's tracking" donut card, the first thing
 * under the greeting (founder ruling, 2026-12-23).
 *
 * The donut is a picture of the legend's numbers, never the only record:
 * every segment's fraction is printed beside it, and the center label
 * repeats the overall percent as text. The figures come from
 * useTodayTracking; nothing is counted here.
 */
import "./todayPhone.css";
import MeterRing from "../../components/MeterRing";
import { TRACK_COLOR, type TrackingCategoryId } from "./today";
import type { TodayTracking } from "./useTodayTracking";

function DonutChart({ tracking }: { tracking: TodayTracking }) {
  const { summary } = tracking;
  return (
    <div className="msh-donut-wrap">
      <MeterRing
        className="msh-donut"
        size={132}
        slices={
          summary.hasData
            ? summary.arcs.map((arc) => ({
                key: arc.id,
                count: arc.length,
                color: arc.color,
                blank: arc.color === TRACK_COLOR,
              }))
            : []
        }
        label={
          summary.hasData
            ? `Today's tracking is ${summary.overallPercent} percent complete: ${summary.segments
                .map((s) => `${s.label} ${s.fractionText}`)
                .join(", ")}`
            : "Nothing is scheduled for tracking today"
        }
      />
      <div className="msh-donut-center" aria-hidden="true">
        {/* T633: with nothing scheduled there is no percent to give. "0%"
            read as a failed day; an empty day is "Nothing due", not 0. */}
        {summary.hasData ? (
          <>
            <strong>{summary.overallPercent}%</strong>
            <span>of today&rsquo;s tracking</span>
          </>
        ) : (
          <>
            <strong className="msh-donut-none">&mdash;</strong>
            <span>Nothing due today</span>
          </>
        )}
      </div>
    </div>
  );
}

export default function MobileTrackingHero({
  tracking,
  onOpenCategory,
}: {
  tracking: TodayTracking;
  onOpenCategory: (id: TrackingCategoryId) => void;
}) {
  const { summary } = tracking;
  return (
    <section className="msh-donut-card" aria-label="Today's tracking">
      <h2 className="msh-card-title">Today&rsquo;s tracking</h2>
      {/* Loading keeps the finished card's height: this card leads Home, so
          growing on arrival would push everything below it down. */}
      <div className="msh-donut-flex">
        {tracking.loading ? (
          <p className="msh-section-note" role="status">
            Loading today&rsquo;s tracking…
          </p>
        ) : (
          <>
            <DonutChart tracking={tracking} />
            <div className="msh-donut-legend">
              {summary.segments.map((segment) => (
                <button
                  key={segment.id}
                  type="button"
                  className="msh-legend-row"
                  onClick={() => onOpenCategory(segment.id)}
                >
                  <span
                    className="msh-legend-dot"
                    aria-hidden="true"
                    style={{ background: segment.color }}
                  />
                  <span className="msh-legend-main">
                    <span className="msh-legend-label">{segment.label}</span>
                    <span className="msh-legend-value">{segment.fractionText}</span>
                    <span className="msh-legend-bar" aria-hidden="true">
                      <span
                        style={{ width: `${segment.percent}%`, background: segment.color }}
                      />
                    </span>
                  </span>
                </button>
              ))}
              {!summary.hasData && (
                <p className="msh-section-note">
                  Nothing scheduled today. When meds, plan data, or checklists
                  are due at this home, they are tracked here.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
