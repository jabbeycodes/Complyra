/**
 * ComplianceScoresPanel — the Dashboard page's ONE house-score section
 * (founder spec, 2026-12-07: "a viewer sees the combined score across
 * their caseload, filters down to ONE house, and sees what is missing at a
 * glance"; fix-lane decision, 2026-12-08: one dashboard surface, no
 * duplicate score presentation, the Dashboard's filters rule).
 *
 * It replaces the dashboard's former "House compliance" section
 * (HouseComplianceDonuts): that section's register + consent percent is
 * now counted inside the DMH score, and its per-house team-readiness line
 * is carried on each house row below, so nothing it showed is lost.
 *
 *   All houses in view → the combined Agency / DMH / QA pools, with one
 *                        row per house (tap = narrow the dashboard to it)
 *   one house          → that house's pools, one row per Individual
 *                        (tap = narrow the dashboard to that person)
 *   one Individual     → that person's own items inside the house
 *
 * The panel holds NO filter state of its own: the level comes from the
 * Dashboard's house / house-manager / person filters, and every drill
 * here writes back to those same filters, so the lists, charts and scores
 * always describe the same slice. Every level is a slice of ONE item list
 * from the shared score model (scoreModel.ts), so the houses add up to
 * the combined figure and the missing list is there at every level.
 *
 * Honest load: no figure — score, "to fix" count or team count — is shown
 * until every record the figure counts has loaded.
 */
import { useMemo } from "react";
import { useIndividualReadiness } from "../readiness/useIndividualReadiness";
import { IndividualReadinessCompact, individualReadinessLine } from "../readiness/IndividualReadinessSummary";
import { ArrowLeft, ArrowUpRight, Gauge } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { HOUSE_DONUT_ROLES } from "../personalCompliance/personalCompliance";
import type { TeamHouseReadiness } from "../overview/teamCompliance";
import { personLabel } from "../../components/personLabel";
import { ScoreCardRow } from "./ScoreCards";
import { canSeeQaScores, useScoreSet } from "./useScoreSet";
import { SCORE_LABELS, scoreOf, type ScoreFilter, type ScoreKind, type ScoreSet } from "./scoreModel";
import type { ChartPerson } from "../../navigation/routes";
import "./scores.css";

type TeamLoad = "loading" | "ready" | "failed";

export interface ScopeIndividual {
  id: string;
  name: string;
  siteId: string;
}

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The one Individual the Dashboard's person filter names, if it names
 * exactly one: an exact name wins, otherwise a single prefix/contains
 * match. A search that matches several people (or only staff) keeps the
 * scores at the house level.
 */
export function individualForQuery(people: readonly ScopeIndividual[], query: string): ScopeIndividual | null {
  const q = normalize(query);
  if (!q) return null;
  const exact = people.filter((p) => normalize(p.name) === q);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const words = (name: string) => normalize(name).split(" ");
  const hits = people.filter(
    (p) => normalize(p.name).includes(q) || q.split(" ").every((part) => words(p.name).some((w) => w.startsWith(part))),
  );
  return hits.length === 1 ? hits[0] : null;
}

type PersonFilterValue = { person: string; individualId: string | null; staffId?: string | null };

/**
 * The one Individual in view: the chosen one by ID, or the one a typed search
 * names. A chosen one who is not in these houses is nobody, never a namesake;
 * so is a chosen staff member.
 */
export function focusedIndividual<T extends ScopeIndividual>(
  people: readonly T[],
  filter: PersonFilterValue,
): T | null {
  if (filter.staffId) return null;
  if (filter.individualId) return people.find((p) => p.id === filter.individualId) ?? null;
  const id = individualForQuery(people, filter.person)?.id;
  return people.find((p) => p.id === id) ?? null;
}

/** The score filter for one level of the drill-down. */
export function scoresFilter(input: {
  focusSiteIds: readonly string[];
  individual: ScopeIndividual | null;
}): ScoreFilter {
  if (input.individual) return { siteIds: [input.individual.siteId], individualId: input.individual.id };
  return { siteIds: [...input.focusSiteIds] };
}

function rowLine(set: ScoreSet, kinds: ScoreKind[], filter: ScoreFilter): { text: string; label: string } {
  const parts = kinds.map((k) => {
    const pool = scoreOf(set, k, filter);
    const fix = pool.final && pool.missing + pool.open > 0 ? ` (${pool.missing + pool.open} to fix)` : "";
    return `${SCORE_LABELS[k].short} ${pool.scoreText}${fix}`;
  });
  return { text: parts.join(" · "), label: parts.join(", ") };
}

function teamLine(team: TeamHouseReadiness | undefined, state: TeamLoad): string | null {
  if (state === "loading") return "Team readiness loading…";
  if (state === "failed") return "Team readiness could not load.";
  if (!team || team.total === 0) return null;
  return `Team: ${team.ready} of ${team.total} staff READY${team.notReady ? ` · ${team.notReady} NOT READY` : ""}`;
}

export default function ComplianceScoresPanel({
  sites,
  focusSiteIds,
  person,
  onFocusHouse,
  onFocusPerson,
  onOpenHouse,
  onOpenPerson,
  team,
}: {
  /** Every house in the dashboard's scope (already scoped to the viewer). */
  sites: { id: string; name: string }[];
  /** The houses the dashboard's house / house-manager filters leave in view. */
  focusSiteIds: readonly string[];
  /** The dashboard's person filter: a typed search, or one chosen person. */
  person: PersonFilterValue;
  /** Narrow the dashboard to one house (null = every house in scope). */
  onFocusHouse: (siteId: string | null) => void;
  /** Narrow the dashboard to one Individual (null clears the person filter). */
  onFocusPerson: (person: { id: string; label: string } | null) => void;
  onOpenHouse: (siteId: string) => void;
  onOpenPerson: (person: ChartPerson) => void;
  /** Per-house team readiness from the dashboard's own load (no second read). */
  team?: { bySite: ReadonlyMap<string, TeamHouseReadiness>; state: TeamLoad };
}) {
  const { session, workspace } = useData();
  const siteIds = useMemo(() => sites.map((s) => s.id), [sites]);
  // Scores are built once for the whole scope; the filters only slice it.
  const set = useScoreSet(siteIds);
  // D63: per-Individual chart readiness — the same computation the chart
  // and the Individuals roster use, never a slice of a house score.
  const readinessOf = useIndividualReadiness();
  const allowed = Boolean(session && HOUSE_DONUT_ROLES.has(session.roleKey));
  if (!allowed || !set || !sites.length) return null;

  const focusSet = new Set(focusSiteIds);
  const focusSites = sites.filter((s) => focusSet.has(s.id));
  const scopePeople = (workspace?.individuals ?? [])
    .filter((p) => focusSet.has(p.siteId))
    .map((p, _, all) => ({ id: p.id, name: p.name, siteId: p.siteId, label: personLabel(p, all) }));
  const individual = focusedIndividual(scopePeople, person);
  const oneHouse = individual ? sites.find((s) => s.id === individual.siteId) ?? null : focusSites.length === 1 ? focusSites[0] : null;
  const kinds: ScoreKind[] = canSeeQaScores(session) ? ["agency", "dmh", "qa"] : ["agency", "dmh"];
  const filter = scoresFilter({ focusSiteIds: focusSites.map((s) => s.id), individual });
  const narrowedFromAll = focusSites.length < sites.length;
  const houseNoun = (n: number) => `${n} house${n === 1 ? "" : "s"}`;
  const scopeText = individual
    ? `${individual.label} at ${oneHouse?.name ?? "their house"}: only items that belong to this person.`
    : oneHouse
      ? `${oneHouse.name} only. Tap an Individual to see just their items.`
      : narrowedFromAll
        ? `${houseNoun(focusSites.length)} in this view, combined. Tap a house to narrow the dashboard to it.`
        : `All ${houseNoun(sites.length)} in your view, combined. Tap a house to narrow the dashboard to it.`;
  const housePeople = oneHouse && !individual ? scopePeople.filter((p) => p.siteId === oneHouse.id) : [];
  const unmatchedPerson = person.person.trim() && !individual;

  return (
    <section className="panel compliance-scores" aria-labelledby="dash-scores-title">
      <div className="panel-heading">
        <div>
          <h2 id="dash-scores-title">
            <Gauge size={18} aria-hidden="true" /> Compliance scores
          </h2>
          <p>{scopeText}</p>
          {unmatchedPerson && (
            <p className="compliance-scores-note">
              {person.individualId
                ? `${person.person} is not in the houses shown, so the scores stay at the house level.`
                : "The person filter does not name exactly one Individual, so the scores stay at the house level."}
            </p>
          )}
        </div>
        {(individual || (oneHouse && sites.length > 1)) && (
          <button
            type="button"
            className="text-button compliance-scores-back"
            onClick={() => (individual ? onFocusPerson(null) : onFocusHouse(null))}
          >
            <ArrowLeft size={16} aria-hidden="true" />
            {individual ? `Whole house` : "All houses"}
          </button>
        )}
      </div>
      <div className="compliance-scores-body">
        {individual && <IndividualReadinessCompact readiness={readinessOf(individual.id)} limit={20} />}
        <ScoreCardRow
          set={set}
          filter={filter}
          kinds={kinds}
          showSite={!oneHouse}
          missingLimit={oneHouse ? 50 : 8}
        />
        {!oneHouse && focusSites.length > 1 && (
          <div className="compliance-scores-drill">
            <h3>By house</h3>
            <ul className="dash-house-bars" aria-label="Scores by house">
              {focusSites.map((s) => {
                const line = rowLine(set, kinds, { siteIds: [s.id] });
                const teamText = team ? teamLine(team.bySite.get(s.id), team.state) : null;
                return (
                  <li key={s.id} className="dash-house-bar">
                    <button
                      type="button"
                      className="dash-house-pick"
                      onClick={() => onFocusHouse(s.id)}
                      aria-label={`Show only ${s.name}: ${line.label}`}
                    >
                      <span className="dash-house-name">{s.name}</span>
                      <small className="dash-house-counts">{line.text}</small>
                      {teamText && <small className="dash-house-counts">{teamText}</small>}
                    </button>
                    <button
                      type="button"
                      className="dash-icon-button"
                      onClick={() => onOpenHouse(s.id)}
                      aria-label={`Open ${s.name}`}
                    >
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {oneHouse && !individual && (
          <div className="compliance-scores-drill">
            {team && teamLine(team.bySite.get(oneHouse.id), team.state) && (
              <p className="compliance-scores-team">{teamLine(team.bySite.get(oneHouse.id), team.state)}</p>
            )}
            {housePeople.length > 0 && (
              <>
                <h3>By Individual</h3>
                <ul className="dash-house-bars" aria-label="Scores by Individual">
                  {housePeople.map((p) => {
                    const scores = rowLine(set, kinds, { siteIds: [oneHouse.id], individualId: p.id });
                    const readinessText = individualReadinessLine(readinessOf(p.id));
                    const line = { text: `${readinessText} · ${scores.text}`, label: `${readinessText}, ${scores.label}` };
                    return (
                      <li key={p.id} className="dash-house-bar">
                        <button
                          type="button"
                          className="dash-house-pick"
                          onClick={() => onFocusPerson(p)}
                          aria-label={`Show only ${p.label}: ${line.label}`}
                        >
                          <span className="dash-house-name" id={`score-person-${p.id}`}>{p.label}</span>
                          <small className="dash-house-counts">{line.text}</small>
                        </button>
                        <button
                          type="button"
                          className="dash-icon-button"
                          onClick={() => onOpenPerson({ individualId: p.id })}
                          aria-label={`Open ${p.name}'s chart`}
                          aria-describedby={`score-person-${p.id}`}
                        >
                          <ArrowUpRight size={16} aria-hidden="true" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
