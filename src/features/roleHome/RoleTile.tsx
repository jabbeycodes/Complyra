/**
 * RoleTile — one measure on a role home (House Manager / Nurse).
 *
 * The tile is the drill target: the whole card is one button (≥48px) that
 * opens the existing page where the work lives. Its body is either a donut
 * (ReadinessDonut — the house-donut grammar: same ring, same palette, the
 * counts spelled out as text) or a count-with-status line, and it always
 * states its basis in plain words.
 *
 * Loading and failure are first-class states (T43 consistency rule): while
 * inputs load the tile says so and shows NO number; a failed read says the
 * figure is unavailable and is not an all-clear. Status is always icon +
 * text, never color alone.
 */
import type { ReactNode } from "react";
import { ArrowUpRight, CircleAlert, CircleCheck, Clock3, LoaderCircle } from "lucide-react";
import ReadinessDonut from "../personalCompliance/ReadinessDonut";
import type { ComplianceSegment } from "../personalCompliance/personalCompliance";

export type TileState = "loading" | "ready" | "error";

export type StatusLineTone = "good" | "due" | "overdue";

export interface StatusLine {
  tone: StatusLineTone;
  text: string;
}

const TONE_ICON: Record<StatusLineTone, ReactNode> = {
  good: <CircleCheck size={15} aria-hidden="true" />,
  due: <Clock3 size={15} aria-hidden="true" />,
  overdue: <CircleAlert size={15} aria-hidden="true" />,
};

export function StatusLines({ lines }: { lines: StatusLine[] }) {
  return (
    <ul className="role-tile-lines">
      {lines.map((line) => (
        <li key={line.text} className={`role-tile-line tone-${line.tone}`}>
          {TONE_ICON[line.tone]}
          <span>{line.text}</span>
        </li>
      ))}
    </ul>
  );
}

export default function RoleTile({
  title,
  basis,
  state,
  donut,
  figure,
  lines,
  next,
  drillLabel,
  onOpen,
  errorText = "Unavailable right now. This is not an all-clear result.",
}: {
  title: string;
  /** Plain-words basis: what is counted and where it comes from. */
  basis: string;
  state: TileState;
  /** Donut body. The first segment is the good one; its share is the figure. */
  donut?: { segments: ComplianceSegment[]; total: number };
  /** Count body (when there is no donut): the headline number + its noun. */
  figure?: { value: number; noun: string };
  lines?: StatusLine[];
  /** Next-due text ("Next: … · Dec 9, 2026"). */
  next?: string | null;
  /** Accessible name of the drill action, e.g. "Open Appointments". */
  drillLabel: string;
  onOpen: () => void;
  errorText?: string;
}) {
  return (
    <article className="role-tile" aria-label={title}>
      <button type="button" className="role-tile-open" onClick={onOpen} aria-label={`${drillLabel} — ${title}`}>
        <span className="role-tile-title">{title}</span>
        <ArrowUpRight size={16} aria-hidden="true" />
      </button>
      {state === "loading" ? (
        <p className="role-tile-state" role="status">
          <LoaderCircle size={15} aria-hidden="true" className="role-tile-spin" /> Loading — no figure until every
          input has loaded.
        </p>
      ) : state === "error" ? (
        <p className="role-tile-state tone-overdue" role="alert">
          <CircleAlert size={15} aria-hidden="true" /> {errorText}
        </p>
      ) : (
        <div className="role-tile-body">
          {donut ? (
            donut.total > 0 ? (
              <ReadinessDonut
                segments={donut.segments}
                total={donut.total}
                variant="mini"
                label={title}
                center={{
                  value: `${Math.round((donut.segments[0].count / donut.total) * 100)}%`,
                  label: donut.segments[0].label,
                }}
              />
            ) : null
          ) : figure ? (
            <p className="role-tile-figure">
              <strong>{figure.value}</strong> <span>{figure.noun}</span>
            </p>
          ) : null}
          <div className="role-tile-text">
            {donut && donut.total === 0 ? (
              <p className="role-tile-empty">Nothing tracked here yet — this is not a passing score.</p>
            ) : null}
            {lines && lines.length > 0 && <StatusLines lines={lines} />}
            {next && <p className="role-tile-next">{next}</p>}
          </div>
        </div>
      )}
      <p className="role-tile-basis">{basis}</p>
    </article>
  );
}

/** Donut legend lines: counts spelled out with icon + text. */
export function donutLines(
  segments: ComplianceSegment[],
  total: number,
): StatusLine[] {
  return segments.map((segment) => ({
    tone:
      segment.key === "current" ? "good" : segment.key === "dueSoon" ? "due" : "overdue",
    text: `${segment.label}: ${segment.count}${total ? ` (${Math.round((segment.count / total) * 100)}%)` : ""}`,
  }));
}
