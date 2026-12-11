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
import { useTeamComplianceBySite } from "./teamCompliance";
import { HOUSE_DONUT_ROLES as MANAGER_ROLES } from "../personalCompliance/personalCompliance";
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
  const teamBySite = useTeamComplianceBySite(
    isManager || isHr ? session : null,
    (workspace?.staff ?? []).map((s) => ({
      userId: s.id,
      roleKey: s.roleKey,
      siteId: s.siteId,
    })),
    isManager || isHr ? scopedSites : [],
  );
  if ((!isManager && !isHr) || !scopedSites.length) return null;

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
          const team = teamBySite.get(id);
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
              {team && team.total > 0 ? (
                <p className="house-compliance-team">
                  Team readiness: <strong>{team.ready}</strong> of {team.total} staff READY ·{" "}
                  <strong>{team.notReady}</strong> NOT READY · {team.fullyCurrent} current in
                  assigned readiness checks · {team.needAttention} need
                  {team.needAttention === 1 ? "s" : ""} attention · {team.unassessed} not assessed
                </p>
              ) : (
                <p>Team readiness unavailable or no staff population in this scope.</p>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
