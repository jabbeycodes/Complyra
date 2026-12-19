/**
 * ScoreCards — the Agency / DMH / Quality Assurance score donuts in the
 * shared donut language (ReadinessDonut: same ring, legend rows with
 * counts and percents in text, nothing carried by colour alone), each
 * with its basis in plain words and the list of what is missing.
 *
 * Every card reads ONE pool from the shared score model, so a house's
 * card here matches the same house anywhere else.
 */
import { AlertTriangle, CheckCircle2, CircleDashed, Clock, XCircle } from "lucide-react";
import type { ReactElement } from "react";
import ReadinessDonut from "../personalCompliance/ReadinessDonut";
import {
  SCORE_LABELS,
  poolSegments,
  scoreOf,
  type ItemState,
  type ScoreFilter,
  type ScoreKind,
  type ScorePool,
  type ScoreSet,
} from "./scoreModel";
import HowScoredLink from "../scoresGuide/HowScoredLink";
import { guideSectionForScore } from "../scoresGuide/scoresGuide";
import "./scores.css";

const STATE_TEXT: Record<ItemState, string> = {
  met: "In place",
  expiring: "Due again soon",
  open: "Due / in review",
  missing: "Missing",
};

function StateIcon({ state }: { state: ItemState }) {
  const size = 16;
  if (state === "missing") return <XCircle size={size} aria-hidden="true" className="score-icon missing" />;
  if (state === "open") return <Clock size={size} aria-hidden="true" className="score-icon open" />;
  if (state === "expiring") return <AlertTriangle size={size} aria-hidden="true" className="score-icon expiring" />;
  return <CheckCircle2 size={size} aria-hidden="true" className="score-icon met" />;
}

function headline(pool: ScorePool): { icon: ReactElement; text: string } {
  if (!pool.final) {
    return { icon: <CircleDashed size={16} aria-hidden="true" />, text: pool.scoreText };
  }
  if (pool.score === null) return { icon: <CircleDashed size={16} aria-hidden="true" />, text: "Not assessed" };
  if (pool.missing + pool.open === 0) {
    return { icon: <CheckCircle2 size={16} aria-hidden="true" className="score-icon met" />, text: "Everything in place" };
  }
  return {
    icon: <AlertTriangle size={16} aria-hidden="true" className="score-icon missing" />,
    text: `${pool.missing + pool.open} need${pool.missing + pool.open === 1 ? "s" : ""} attention`,
  };
}

export function ScoreCard({
  pool,
  showSite = false,
  missingLimit = 8,
}: {
  pool: ScorePool;
  /** Show the house name on each missing item (multi-house scopes). */
  showSite?: boolean;
  missingLimit?: number;
}) {
  const label = SCORE_LABELS[pool.kind];
  const head = headline(pool);
  const shown = pool.attention.slice(0, missingLimit);
  return (
    <section className="score-card" aria-label={label.title}>
      <header className="score-card-head">
        <h3>{label.title}</h3>
        <p className="score-card-status">
          {head.icon}
          <span>{head.text}</span>
        </p>
      </header>
      {pool.final && pool.total > 0 ? (
        <ReadinessDonut
          segments={poolSegments(pool)}
          total={pool.total}
          label={label.title}
          center={{ value: pool.scoreText, label: "in place" }}
        />
      ) : (
        <figure className="status-mix score-card-empty" role="status" aria-busy={pool.load === "loading"}>
          <svg className="status-mix-chart" viewBox="0 0 96 96" width="180" height="180" aria-hidden="true">
            <circle cx="48" cy="48" r="36" fill="none" stroke="#e8dcc8" strokeWidth="14" />
            <text x="48" y="53" textAnchor="middle" className="status-mix-total-label">
              {pool.final ? "Not assessed" : pool.scoreText}
            </text>
          </svg>
        </figure>
      )}
      <p className="score-card-basis">{pool.basis}</p>
      <p className="score-card-about">{label.about}</p>
      <HowScoredLink section={guideSectionForScore(pool.kind)} />
      {pool.final && pool.attention.length > 0 && (
        <details className="score-missing">
          <summary>
            What's missing or due ({pool.attention.length})
          </summary>
          <ul>
            {shown.map((item) => (
              <li key={item.id}>
                <StateIcon state={item.state} />
                <div>
                  <strong>{item.title}</strong>
                  <span className="score-missing-meta">
                    {STATE_TEXT[item.state]}
                    {item.individualName ? ` · ${item.individualName}` : ""}
                    {showSite ? ` · ${item.siteName}` : ""}
                  </span>
                  <span className="score-missing-detail">{item.detail}</span>
                </div>
              </li>
            ))}
          </ul>
          {pool.attention.length > shown.length && (
            <p className="score-missing-more">
              {pool.attention.length - shown.length} more — narrow to one house to see them all.
            </p>
          )}
        </details>
      )}
    </section>
  );
}

/** The score cards for one scope (a set of houses or one house). */
export function ScoreCardRow({
  set,
  filter = {},
  kinds = ["agency", "dmh", "qa"],
  showSite = false,
  missingLimit,
}: {
  set: ScoreSet;
  filter?: ScoreFilter;
  kinds?: ScoreKind[];
  showSite?: boolean;
  missingLimit?: number;
}) {
  return (
    <div className="score-card-row">
      {kinds.map((kind) => (
        <ScoreCard key={kind} pool={scoreOf(set, kind, filter)} showSite={showSite} missingLimit={missingLimit} />
      ))}
    </div>
  );
}
