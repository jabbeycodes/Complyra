import { requirementPopulation } from "../overview/requirementPopulation";
/**
 * Mobile home compliance band — the visualization the founder asked
 * never to leave off a homepage (2026-10-31): the personal compliance
 * donut and its status-mix bar, plus each house's compliance donut for
 * the roles with house scope, pinned to the top of mobile Home directly
 * after the greeting, before the shift strip and the tiles.
 *
 * Every figure is the desktop Overview's own: the personal roll-up from
 * usePersonalCompliance (the assigned-requirements population behind
 * Employee Hub → My Compliance) and house rows from complianceBand.ts, which slices
 * houseComplianceRows exactly as the desktop Overview does. Nothing is
 * scored here.
 *
 * Doors: the personal block opens My Hub at its My Compliance section
 * (the full breakdown); a house card scopes the whole mobile home to
 * that house, the shell's per-site view.
 */
import { useMemo, useState } from "react";
import { ShieldCheck } from "lucide-react";
import type { WorkspaceView } from "../../data/localApi";
import type { SessionUser } from "../../data/types";
import ReadinessDonut from "../personalCompliance/ReadinessDonut";
import {
  NO_ITEMS_ASSIGNED_TEXT,
  formatDueDate,
  personalComplianceSegments,
  readinessStatusLabel,
} from "../personalCompliance/personalCompliance";
import {
  usePersonalCompliance,
  type PersonalComplianceState,
} from "../personalCompliance/usePersonalCompliance";
import {
  bandHouseRows,
  houseHasDonut,
  houseSlices,
  houseSliceTotal,
  segmentBarParts,
  type HouseSlice,
} from "./complianceBand";
import type { HouseComplianceRow } from "../overview/houseCompliance";
import { useConsentScoreInput } from "../consents/useConsentRegister";

/* ------------------------------ personal ------------------------------ */

export function MobileComplianceBandPersonal({
  state,
  onOpen,
}: {
  state: PersonalComplianceState;
  onOpen: () => void;
}) {
  const { loading, error, summary } = state;
  const hasData = summary.total > 0 && !loading && !error;
  // T185: the donut renders whenever the population is in hand — an
  // empty ring when it is genuinely empty, never swapped for an icon.
  const showDonut = !loading && !error;
  const parts = hasData ? segmentBarParts(summary) : [];
  return (
    <button
      type="button"
      className="msh-band-personal"
      onClick={onOpen}
      aria-label={
        hasData
          ? `My compliance: ${summary.percentCurrent}% current, ${summary.current} of ${summary.total} complete. Open my compliance in My Hub`
          : "My compliance. Open my compliance in My Hub"
      }
    >
      <span className="msh-band-personal-main">
        {showDonut ? (
          <ReadinessDonut
            segments={personalComplianceSegments(summary)}
            total={summary.total}
            variant="mini"
          />
        ) : (
          <span className="msh-band-icon" aria-hidden="true">
            <ShieldCheck size={26} />
          </span>
        )}
        <span className="msh-band-copy">
          <span className="msh-band-title">
            My compliance
            <span className="msh-chevron" aria-hidden="true">
              ›
            </span>
          </span>
          {error ? (
            <small role="alert">{error}</small>
          ) : loading ? (
            <small>Loading your compliance…</small>
          ) : summary.total === 0 ? (
            <small>{NO_ITEMS_ASSIGNED_TEXT}</small>
          ) : (
            <>
              <strong className="msh-band-percent">
                {summary.percentCurrent}% current
              </strong>
              <small>
                {summary.current} of {summary.total} complete
                {summary.attentionCount > 0
                  ? ` · ${summary.attentionCount} need${summary.attentionCount === 1 ? "s" : ""} attention`
                  : " · nothing needs attention"}
              </small>
              {summary.attention[0] && (
                <small className="msh-compliance-next">
                  Next: {summary.attention[0].requirement.label} ·{" "}
                  {readinessStatusLabel(summary.attention[0].status)}
                  {summary.attention[0].dueOn ? ` · due ${formatDueDate(summary.attention[0].dueOn)}` : ""}
                </small>
              )}
            </>
          )}
        </span>
      </span>
      {hasData && (
        <>
          <span className="msh-band-bar" aria-hidden="true">
            {parts
              .filter((part) => part.count > 0)
              .map((part) => (
                <span
                  key={part.key}
                  className="msh-band-bar-seg"
                  style={{ width: `${part.percent}%`, background: part.color }}
                />
              ))}
          </span>
          <span className="msh-band-bar-legend">
            {parts.map((part) => (
              <span key={part.key} className="msh-band-bar-item">
                <span
                  className="msh-band-dot"
                  aria-hidden="true"
                  style={{ background: part.color }}
                />
                {part.label} {part.count} · {Math.round(part.percent)}%
              </span>
            ))}
          </span>
        </>
      )}
    </button>
  );
}

/* ------------------------------- houses ------------------------------- */

const RING_R = 36;
const RING_C = 2 * Math.PI * RING_R;

/**
 * The house donut at phone size — the StatusMixDonut ring (same radius,
 * track, slice colors, and center total) drawn from the same statusMix
 * counts, sized to sit in a mini card.
 */
function HouseMiniDonut({
  slices,
  includesConsents = false,
}: {
  slices: HouseSlice[];
  /**
   * True when the slices were counted from a pool that includes scored
   * consent items — the caller passes
   * requirementPopulation(row.items).includesConsents, the same
   * detection the desktop StatusMixDonut label uses, so the aria
   * prefix names the population the ring actually renders.
   */
  includesConsents?: boolean;
}) {
  const total = houseSliceTotal(slices);
  let offset = 0;
  const arcs = slices.map((slice) => {
    const length = total ? (slice.count / total) * RING_C : 0;
    const arc = { ...slice, length, offset };
    offset -= length;
    return arc;
  });
  const summary = slices
    .map((slice) => {
      const pct = total ? Math.round((slice.count / total) * 100) : 0;
      return `${slice.label} ${slice.count} (${pct}%)`;
    })
    .join(", ");
  return (
    <svg
      className="msh-band-house-chart"
      viewBox="0 0 96 96"
      width="76"
      height="76"
      role="img"
      aria-label={`${includesConsents ? "Requirements and consents" : "Requirement"} status mix. ${summary}`}
    >
      <circle
        cx="48"
        cy="48"
        r={RING_R}
        fill="none"
        stroke="#e8dcc8"
        strokeWidth="14"
      />
      {arcs.map((arc) =>
        arc.length <= 0 ? null : (
          <circle
            key={arc.key}
            cx="48"
            cy="48"
            r={RING_R}
            fill="none"
            stroke={arc.color}
            strokeWidth="14"
            strokeDasharray={`${arc.length} ${RING_C}`}
            strokeDashoffset={arc.offset}
            strokeLinecap="butt"
            transform="rotate(-90 48 48)"
          />
        ),
      )}
      <text x="48" y="46" textAnchor="middle" className="status-mix-total">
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
    </svg>
  );
}

export function MobileComplianceBandHouse({
  row,
  onOpen,
}: {
  row: HouseComplianceRow;
  onOpen: (siteId: string) => void;
}) {
  if (row.consentUnknown) {
    // The consent register has not loaded (or failed): the row carries no
    // figures, so the band shows the load state rather than a partial
    // figure as the house's standing (T43).
    const failed = row.population?.load === "error";
    return (
      <button
        type="button"
        className="msh-band-house"
        onClick={() => onOpen(row.siteId)}
        aria-busy={!failed}
        aria-label={`${row.siteName}: compliance score ${failed ? "unavailable — consent records could not load" : "is loading — consent records are still loading"}. Open the house page`}
      >
        <span className="msh-band-house-name">{row.siteName}</span>
        <span className="msh-band-house-empty">
          {failed
            ? "Consent records could not load, so this house's score cannot be shown."
            : "Loading this house's score — it appears once consent records are in."}
        </span>
      </button>
    );
  }
  const hasDonut = houseHasDonut(row);
  return (
    <button
      type="button"
      className="msh-band-house"
      onClick={() => onOpen(row.siteId)}
      aria-label={
        hasDonut
          ? `${row.siteName}: ${row.score}% current, ${row.done} of ${row.total} ${requirementPopulation(row.items).itemNoun} complete. Open the house page`
          : `${row.siteName}: no requirements tracked yet. Open the house page`
      }
    >
      <span className="msh-band-house-name">{row.siteName}</span>
      {hasDonut ? (
        <>
          <HouseMiniDonut
            slices={houseSlices(row)}
            includesConsents={requirementPopulation(row.items).includesConsents}
          />
          <span className="msh-band-house-score">
            <strong>{row.score}%</strong> current
          </span>
          <small>
            {row.done} of {row.total} {requirementPopulation(row.items).itemNoun} complete
            {row.review > 0 ? ` · ${row.review} awaiting review` : ""}
          </small>
          <small className="msh-status-text">
            {row.overdue > 0
              ? `${row.overdue} need${row.overdue === 1 ? "s" : ""} attention`
              : row.total
                ? "No overdue requirements"
                : "Not assessed — consents, monthly checks and binders are separate"}
            {row.dueSoon > 0 ? ` · ${row.dueSoon} due soon` : ""}
          </small>
          {row.consentTotal > 0 && (
            <small className="msh-status-text">
              Consents: {row.consentCurrent} of {row.consentTotal} current
              {row.consentNotCurrent > 0
                ? ` · ${row.consentNotCurrent} not current`
                : ""}
            </small>
          )}
        </>
      ) : (
        <span className="msh-band-house-empty">
          {requirementPopulation(row.items).scoreText}. No requirements are
          tracked for this house yet. Consents, monthly checks and binders
          are assessed separately.
        </span>
      )}
    </button>
  );
}

/** T649: how many houses show before "Show all" (two rows on a phone). */
const HOUSES_SHOWN = 4;

/** The house cards, wrapped so none is cut off at the screen edge. */
export function MobileComplianceBandHouses({
  houses,
  onOpen,
}: {
  houses: HouseComplianceRow[];
  onOpen: (siteId: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? houses : houses.slice(0, HOUSES_SHOWN);
  return (
    <>
      <div className="msh-band-houses" role="group" aria-label="House compliance">
        {shown.map((row) => (
          <MobileComplianceBandHouse
            key={row.siteId || row.siteName}
            row={row}
            onOpen={onOpen}
          />
        ))}
      </div>
      {houses.length > HOUSES_SHOWN && (
        <button
          type="button"
          className="msh-band-more"
          aria-expanded={showAll}
          onClick={() => setShowAll((value) => !value)}
        >
          {showAll ? "Show fewer houses" : `Show all ${houses.length} houses`}
        </button>
      )}
    </>
  );
}

/* -------------------------------- band -------------------------------- */

export default function MobileComplianceBand({
  session,
  workspace,
  onOpenCompliance,
  onOpenSite,
}: {
  session: SessionUser;
  workspace: WorkspaceView;
  /** Opens My Hub at its My Compliance section. */
  onOpenCompliance: () => void;
  /** Scopes the mobile home to the tapped house. */
  onOpenSite: (siteId: string) => void;
}) {
  const personal = usePersonalCompliance(session);
  // Consent currency counts in the house scores (founder decision,
  // 2026-11-02) — the same ConsentScoreInput the desktop Overview uses,
  // so the band and the donuts cannot disagree.
  const consentScore = useConsentScoreInput(workspace.sites);
  const houses = useMemo(
    () =>
      bandHouseRows(
        session,
        workspace.sites,
        workspace.staff,
        workspace.requirements,
        workspace.assignmentSiteIds,
        consentScore,
      ),
    [session, workspace, consentScore],
  );
  return (
    <section className="msh-band" aria-label="Compliance">
      <MobileComplianceBandPersonal state={personal} onOpen={onOpenCompliance} />
      {houses !== null &&
        (houses.length === 0 ? (
          <p className="msh-band-note">No houses in your scope yet.</p>
        ) : (
          <MobileComplianceBandHouses houses={houses} onOpen={onOpenSite} />
        ))}
    </section>
  );
}
