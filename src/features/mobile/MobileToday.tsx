/**
 * Mobile home — "Today's tracking" donut card and the Up next list.
 *
 * The donut is a picture of the legend's numbers, never the only record:
 * every segment's fraction and percent are printed beside it, and the
 * center label repeats the overall percent as text. Up next mixes today's
 * remaining med passes (from the MAR data) with the user's personal queue.
 */
import { useMemo, useState } from "react";
import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import { ChevronRight } from "lucide-react";
import "./todayPhone.css";
import type { PersonalWorkItem } from "../../data/dashboard";
import { centralNowHhmm, formatDoseTime } from "./mar";
import {
  TRACK_COLOR,
  upNextPassTone,
  upNextSubsetText,
  type TrackingCategoryId,
} from "./today";
import type { TodayTracking } from "./useTodayTracking";

type UpFilter = "all" | "due" | "done";

interface UpItem {
  id: string;
  state: "due" | "done";
  /** What the timeline marker says: Due, Overdue, Needs review or Done. */
  tone: "due" | "overdue" | "review" | "done";
  timeLabel: string;
  title: string;
  detail: string;
  open: () => void;
}

const RING_R = 57;
const RING_C = 2 * Math.PI * RING_R;

function DonutChart({ tracking }: { tracking: TodayTracking }) {
  const { summary } = tracking;
  return (
    <div className="msh-donut-wrap">
      <svg
        className="msh-donut"
        viewBox="0 0 148 148"
        role="img"
        aria-label={
          summary.hasData
            ? `Today's tracking is ${summary.overallPercent} percent complete: ${summary.segments
                .map((s) => `${s.label} ${s.fractionText}`)
                .join(", ")}`
            : "Nothing is scheduled for tracking today"
        }
      >
        <circle
          cx="74"
          cy="74"
          r={RING_R}
          fill="none"
          stroke={TRACK_COLOR}
          strokeWidth="21"
        />
        {summary.hasData &&
          summary.arcs
            .filter((arc) => arc.color !== TRACK_COLOR && arc.length > 0)
            .map((arc) => {
              const length = (arc.length / summary.overallTotal) * RING_C;
              const offset = (arc.start / summary.overallTotal) * RING_C;
              return (
                <circle
                  key={arc.id}
                  cx="74"
                  cy="74"
                  r={RING_R}
                  fill="none"
                  stroke={arc.color}
                  strokeWidth="21"
                  strokeDasharray={`${length} ${RING_C - length}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 74 74)"
                />
              );
            })}
      </svg>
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

export default function MobileToday({
  tracking,
  queueItems,
  onOpenCategory,
  onOpenTasks,
  onOpenMedications,
  onOpenQueueItem,
  complianceCard,
  yourShift,
  complianceBand,
  medWindowAfterMinutes = 60,
  homeName,
}: {
  /**
   * T633: the home in view. Up next lists this home's med passes and
   * tasks plus the person's own tasks (no home); it says so in words, and
   * each own task is labelled, so a personal item never reads as this
   * home's.
   */
  homeName?: string;
  /** The agency's dose window after the dose time (medication.window_after_minutes). */
  medWindowAfterMinutes?: number;
  tracking: TodayTracking;
  queueItems: PersonalWorkItem[];
  onOpenCategory: (id: TrackingCategoryId) => void;
  onOpenTasks: () => void;
  /**
   * A med-pass row in Up next. Medications live under Health, so this
   * lands on the Health surface — its Medications section opens the MAR.
   */
  onOpenMedications: () => void;
  onOpenQueueItem: (item: PersonalWorkItem) => void;
  /**
   * The personal compliance card, rendered directly below the tracking
   * card — a separate clock (credentials and acknowledgments) from the
   * day's operations, never merged into the tracking donut.
   */
  complianceCard?: React.ReactNode;
  /**
   * The compliance visualization band (personal donut + status bar,
   * plus the house donuts for house-scope roles), rendered at the very
   * top of Home — directly after the shell's greeting, above the shift
   * strip (founder directive, 2026-10-31: the donuts belong on every
   * homepage, mobile included).
   */
  complianceBand?: React.ReactNode;
  /**
   * The "Your shift" strip (the signed-in person's own shift today and
   * its accountability counts, from the Phase 2 engine), rendered above
   * the tracking card when the person has a shift today. Additive only —
   * it never feeds the donut or the tracking math.
   */
  yourShift?: React.ReactNode;
}) {
  const [filter, setFilter] = useState<UpFilter>("all");
  // The list only animates once someone has tapped a filter: motion answers
  // that tap, never the first paint.
  const [filterTouched, setFilterTouched] = useState(false);
  const { summary } = tracking;

  const items = useMemo<UpItem[]>(() => {
    const [nowH, nowM] = centralNowHhmm().split(":").map(Number);
    const nowMinutes = nowH * 60 + nowM;
    const passItems: UpItem[] = tracking.passes.map((pass) => {
      const done = pass.recorded >= pass.total;
      const tone = upNextPassTone({
        doseTime: pass.doseTime,
        done,
        nowMinutes,
        windowAfterMinutes: medWindowAfterMinutes,
      });
      return {
        id: `pass-${pass.personId}-${pass.doseTime}`,
        state: done ? "done" : "due",
        tone,
        timeLabel: formatDoseTime(pass.doseTime),
        title: `Med pass for ${pass.personName}`,
        detail: done
          ? `All ${pass.total} dose${pass.total === 1 ? "" : "s"} recorded`
          : `${pass.total - pass.recorded} of ${pass.total} dose${pass.total === 1 ? "" : "s"} to record`,
        open: onOpenMedications,
      };
    });
    // Overdue first (passes and queue alike), then what is due, then done.
    const duePasses = passItems.filter((item) => item.state === "due");
    const donePasses = passItems.filter((item) => item.state === "done");
    const queue: UpItem[] = queueItems.map((item) => ({
      id: `queue-${item.id}`,
      state: "due",
      tone: item.tone,
      timeLabel: "To do",
      title: item.title,
      detail: item.siteName
        ? `${item.detail} · ${item.siteName}`
        : `${item.detail} · Your own task`,
      open: () => onOpenQueueItem(item),
    }));
    const open = [...duePasses, ...queue];
    return [
      ...open.filter((item) => item.tone === "overdue"),
      ...open.filter((item) => item.tone !== "overdue"),
      ...donePasses,
    ];
  }, [tracking.passes, queueItems, onOpenMedications, onOpenQueueItem, medWindowAfterMinutes]);

  const hasBothStates =
    items.some((item) => item.state === "due") &&
    items.some((item) => item.state === "done");
  const visibleItems = items
    .filter((item) => filter === "all" || item.state === filter)
    .slice(0, 4);
  // The cap is intentional, so it is stated in words: an item past the
  // cap is "not shown here", never silently gone (simulation batch 61).
  const subsetText =
    filter === "all"
      ? upNextSubsetText(visibleItems.length, items.length)
      : null;

  return (
    <>
      {complianceBand}

      {yourShift}

      {complianceCard}

      <section className="msh-upnext" aria-label="Up next">
        <div className="msh-upnext-head">
          <h3 className="msh-card-title">Up next</h3>
          <button
            type="button"
            className="msh-text-button"
            onClick={onOpenTasks}
          >
            See all
          </button>
        </div>
        {hasBothStates && (
          <ToggleGroup
            className="msh-chips"
            aria-label="Filter up next"
            deselectable={false}
            value={[filter]}
            onValueChange={(next) => {
              const v = next[0];
              if (v) {
                setFilter(v as UpFilter);
                setFilterTouched(true);
              }
            }}
          >
            {(
              [
                ["all", "All"],
                ["due", "Still due"],
                ["done", "Done"],
              ] as [UpFilter, string][]
            ).map(([value, label]) => (
              <Toggle
                key={value}
                value={value}
                className={({ pressed }) =>
                  pressed ? "msh-chip active" : "msh-chip"
                }
              >
                {label}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
        {homeName && (
          <p className="msh-section-note msh-upnext-scope">
            At {homeName}, plus your own tasks.
          </p>
        )}
        {/* T633: while today's passes load, an empty list is not a result. */}
        {items.length === 0 && tracking.loading && (
          <p className="msh-empty" role="status">
            Loading what is due&hellip;
          </p>
        )}
        {items.length === 0 && !tracking.loading && (
          <p className="msh-empty">
            {homeName
              ? `Nothing is due at ${homeName} or for you right now.`
              : "Nothing is due for you right now."}
          </p>
        )}
        {items.length > 0 && visibleItems.length === 0 && (
          <p className="msh-empty">
            {filter === "done"
              ? "Nothing recorded done yet."
              : "Nothing still due."}
          </p>
        )}
        {visibleItems.length > 0 && (
          <ol
            key={filter}
            className={filterTouched ? "msh-up-timeline cr-open" : "msh-up-timeline"}
          >
            {visibleItems.map((item, index) => {
              // The first item still due is the one to do next.
              const next =
                item.state === "due" &&
                visibleItems.findIndex((row) => row.state === "due") === index;
              return (
                <li
                  key={item.id}
                  className={`msh-up-item is-${item.tone}${next ? " is-next" : ""}`}
                >
                  <button type="button" className="msh-up-button" onClick={item.open}>
                    <span className="msh-up-node" aria-hidden="true" />
                    <span className="msh-up-body">
                      <span className="msh-up-head">
                        <span className="msh-up-when">{item.timeLabel}</span>
                        <span className="msh-up-state">
                          {next && item.tone === "due"
                            ? "Next"
                            : item.tone === "done"
                              ? "Done"
                              : item.tone === "overdue"
                                ? "Overdue"
                                : item.tone === "review"
                                  ? "Needs review"
                                  : "Due"}
                        </span>
                      </span>
                      <strong className="msh-up-title">{item.title}</strong>
                      <small className="msh-up-detail">{item.detail}</small>
                    </span>
                    <ChevronRight className="msh-up-chevron" size={18} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        {subsetText && <p className="msh-section-note">{subsetText}</p>}
      </section>

      <section className="msh-donut-card" aria-label="Today's tracking">
        <h3 className="msh-card-title">Today&rsquo;s tracking</h3>
        {tracking.loading ? (
          <p className="msh-section-note">Loading today&rsquo;s tracking…</p>
        ) : (
          <div className="msh-donut-flex">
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
          </div>
        )}
      </section>

    </>
  );
}
