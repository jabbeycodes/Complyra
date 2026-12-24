/**
 * HouseComplianceDonuts — the first content on the manager Overview
 * (founder directive, 2026-10-28: "Manager overview should have the donut
 * charts first on top to show their house's compliance. The platform is
 * compliance first.").
 *
 * One status-mix donut per house the viewer manages, drawn by the same
 * StatusMixDonut component the Overview's Status mix panel uses, fed by
 * that house's requirements only (houseCompliance.ts slices; domain's
 * `metrics` scores — no new compliance math). Every donut travels with
 * text: the house's percent current, its complete/total counts, and how
 * much needs attention, so nothing rides on color alone. Tapping a house
 * focuses the Overview on it, like the site compliance cards below.
 *
 * House managers, program managers and agency administrators see the
 * requirement register and staff readiness for each house in scope.
 * HR sees only the staff readiness roll-up for each house.
 */
import { ShieldCheck } from "lucide-react";
import { useData } from "../../data/DataProvider";
import type { Requirement } from "../../domain";
import { Badge } from "../../components";
import StatusMixDonut from "../../components/StatusMixDonut";
import { houseComplianceRows } from "./houseCompliance";
import {
  CONSENT_SCORE_EXCLUDED,
  type ConsentScoreInput,
} from "./consentCompliance";
import {
  housePopulationSplit,
  teamReadinessPopulation,
  useTeamComplianceBySiteState,
} from "./teamCompliance";
import {
  HOUSE_DONUT_ROLES as MANAGER_ROLES,
  teamAttention,
  teamAttentionText,
} from "../personalCompliance/personalCompliance";
import HowScoredLink from "../scoresGuide/HowScoredLink";

interface Props {
  sites: { id: string; name: string }[];
  allItems: Requirement[];
  /** The Overview's site filter: "All sites" or a site name. */
  focusSite: string;
  onSite: (siteName: string) => void;
  /**
   * Consent currency in the score (founder decision, 2026-11-02).
   * Defaults to excluded — the pre-decision composition — for callers
   * that do not load the consent register.
   */
  consentScore?: ConsentScoreInput;
}

export default function HouseComplianceDonuts({
  sites,
  allItems,
  focusSite,
  onSite,
  consentScore = CONSENT_SCORE_EXCLUDED,
}: Props) {
  const { session, workspace } = useData();
  const isManager = Boolean(session && MANAGER_ROLES.has(session.roleKey));
  const isHr = session?.roleKey === "hr";
  const scopedSites =
    focusSite && focusSite !== "All sites"
      ? sites.filter((site) => site.name === focusSite)
      : sites;
  const registerRows = isManager
    ? houseComplianceRows(scopedSites, allItems, "All sites", consentScore)
    : [];
  // T170: the same staff population Employee Hub → Team Compliance
  // counts (teamReadinessPopulation), placed in houses by membership home.
  const population = teamReadinessPopulation(session, workspace);
  const team = useTeamComplianceBySiteState(
    isManager || isHr ? session : null,
    population.map((s) => ({
      userId: s.id,
      roleKey: s.roleKey,
      siteId: s.siteId,
    })),
    isManager || isHr ? scopedSites : [],
    { includeUnhoused: true },
  );
  if ((!isManager && !isHr) || !scopedSites.length) return null;
  // Split against every house (not just the focused one): "no home
  // house" must mean no home at all, not "another house".
  const split = housePopulationSplit(population, sites);
  const houseStaffIds = (siteId: string) =>
    population.filter((s) => s.siteId === siteId).map((s) => s.id);

  const heading = isManager ? "House compliance" : "House team readiness";

  return (
    <section className="panel house-compliance" aria-label={heading}>
      <div className="panel-heading">
        <div>
          <h2>
            <ShieldCheck size={16} /> {heading}
          </h2>
          {isManager && (
            <p>
              Compliance first —{" "}
              {scopedSites.length === 1
                ? "how your house stands today."
                : "how each of your houses stands today."}
            </p>
          )}
        </div>
        {isManager && <HowScoredLink section="house" />}
      </div>
      <div className="house-compliance-grid">
        {scopedSites.map(({ id, name }, index) => {
          const row = registerRows[index];
          const house = team.bySite.get(id);
          const houseIds = houseStaffIds(id);
          const houseAttention = teamAttention(houseIds, team.byStaff).needAttention;
          return (
            <div className="house-compliance-card" key={id || name}>
              <div className="house-compliance-head">
                <button
                  type="button"
                  className="house-compliance-name"
                  onClick={() => onSite(name)}
                  aria-label={`Focus the overview on ${name}`}
                >
                  {name}
                </button>
                {row && row.population.assessed && (
                  <Badge status={row.population.status} />
                )}
              </div>
              {row && (!row.population.final ? (
                <p className="house-compliance-empty" role="status" aria-busy={row.population.load === "loading"}>
                  {row.population.load === "error"
                    ? "Consent records could not load, so this house's score cannot be shown. Reload the page to try again."
                    : "Loading this house's score — it appears once requirements and consents are both in."}
                </p>
              ) : row.population.assessed ? (
                <>
                  <p className="house-compliance-score">
                    <strong>{row.score}%</strong> current · {row.done} of{" "}
                    {row.total} {row.population.itemNoun} complete
                    {row.review > 0 ? ` · ${row.review} awaiting review` : ""}
                    {row.overdue > 0
                      ? ` · ${row.overdue} need${row.overdue === 1 ? "s" : ""} attention`
                      : " · nothing overdue"}
                    {row.dueSoon > 0 ? ` · ${row.dueSoon} due soon` : ""}
                  </p>
                  <StatusMixDonut
                    items={row.items}
                    includesConsents={row.population.includesConsents}
                    center={{ value: `${row.score}%`, label: "current" }}
                  />
                  {row.consentTotal > 0 && (
                    <p className="house-compliance-team">
                      Consents: {row.consentCurrent} of {row.consentTotal}{" "}
                      current
                      {row.consentNotCurrent > 0
                        ? ` · ${row.consentNotCurrent} not current`
                        : ""}
                    </p>
                  )}
                </>
              ) : (
                // #179 follow-up: an untracked house never claims 100%.
                <p className="house-compliance-empty">
                  No requirements are tracked for this house yet. Consents, monthly checks, binders and DMH readiness are assessed separately.
                </p>
              ))}
              {/* T170: three honest states instead of one ambiguous
                  "unavailable or no staff population" line. */}
              {houseIds.length === 0 ? (
                <p className="house-compliance-empty">
                  No staff have {name} as their home house.
                  {split.unhoused > 0
                    ? ` ${split.unhoused} of the ${split.total} staff Team Compliance counts have no home house set — set each person's home on the Staff page.`
                    : ""}
                </p>
              ) : team.failed ? (
                <p className="house-compliance-empty" role="alert">
                  Team readiness could not load for {name}. Reload the page to try again.
                </p>
              ) : !team.loaded || !house ? (
                <p className="house-compliance-empty" role="status" aria-busy="true">
                  Loading team readiness for {houseIds.length} staff…
                </p>
              ) : (
                <p className="house-compliance-team">
                  Team readiness: <strong>{house.ready}</strong> of {house.total} staff READY ·{" "}
                  <strong>{house.notReady}</strong> NOT READY · {house.fullyCurrent} current in
                  assigned readiness checks ·{" "}
                  {houseAttention} need{houseAttention === 1 ? "s" : ""} attention
                  (NOT READY, or READY with a requirement due soon) · {house.unassessed} not assessed
                </p>
              )}
            </div>
          );
        })}
      </div>
      {team.loaded && !team.failed && split.total > 0 && (
        // T170: the whole population, so the house cards reconcile with
        // Employee Hub → Team Compliance (same staff, same verdicts).
        <p className="house-compliance-population" data-population-total={split.total}>
          Across all {split.total} staff in Team Compliance
          {split.unhoused > 0
            ? ` (${split.housed} with a home house, ${split.unhoused} with no home house set)`
            : ""}
          : {teamAttentionText(teamAttention(population.map((s) => s.id), team.byStaff))}
        </p>
      )}
    </section>
  );
}
