/**
 * houseCompliance.ts — pure scoping for the Overview's house-compliance
 * donuts (founder directive, 2026-10-28: "Manager overview should have the
 * donut charts first on top to show their house's compliance. The platform
 * is compliance first.").
 *
 * One row per program site the viewer can see, holding exactly that site's
 * requirements plus the score the product already computes for a set of
 * requirements (`metrics` in domain.ts — the same numbers behind the
 * Overview stat cards and the per-site compliance cards). No new metric is
 * invented here; this only slices the existing ones by house.
 *
 * `focusSite` speaks the Overview filter's language: "All sites" or one
 * site name. A specific focus narrows the donuts to that house, matching
 * how the rest of the Overview responds to the filter.
 *
 * Consent currency (founder decision, 2026-11-02) joins the same pool:
 * callers pass a ConsentScoreInput (consentCompliance.ts) and its scored
 * consent items are sliced into each house by the same site-name match,
 * so the donut, the counts, and the score all include consents. When
 * the input is "unknown" the row is flagged `consentUnknown` and carries
 * no figures (T43) — surfaces show a loading state, never a partial
 * requirements-only score.
 */

import type { Requirement } from "../../domain";
import {
  CONSENT_SCORE_EXCLUDED,
  consentTalliesFromItems,
  type ConsentScoreInput,
} from "./consentCompliance";
import { poolLoadState, requirementPopulation } from "./requirementPopulation";

/**
 * THE house score pool (T43). Every surface that shows one house's
 * compliance score — the Overview house donuts and program-site cards,
 * the program-site page hero (on every tab of that page), the Sites
 * list cards, and the mobile home band — builds it here, so the same
 * house shows the same number with the same basis everywhere:
 * the house's requirements (pending review included, Phase 7) plus,
 * once the consent register has loaded, its scored consent items.
 * While the register is loading or failed the population carries no
 * figures (requirementPopulation's honest-load rule), so a partial,
 * requirements-only number can never be shown as the house's score.
 */
export function housePool(
  siteName: string,
  requirements: Requirement[],
  consent: ConsentScoreInput = CONSENT_SCORE_EXCLUDED,
) {
  const items = [
    ...requirements.filter((r) => r.site === siteName),
    ...(consent.kind === "ready"
      ? consent.items.filter((r) => r.site === siteName)
      : []),
  ];
  return {
    items,
    population: requirementPopulation(items, true, poolLoadState(consent)),
  };
}

export interface HouseComplianceRow {
  siteId: string;
  siteName: string;
  /** This house's scored items (requirements plus scored consents). */
  items: Requirement[];
  score: number;
  total: number;
  done: number;
  overdue: number;
  dueSoon: number;
  review: number;
  /** The shared house population (housePool) these figures come from. */
  population: ReturnType<typeof requirementPopulation>;
  /**
   * True when the viewer's consent register has not loaded (or failed):
   * the row carries no figures — the house's score is not known yet.
   */
  consentUnknown: boolean;
  /** Scored consent items in this row (empty when consents don't count). */
  consentTotal: number;
  consentCurrent: number;
  consentNotCurrent: number;
}

export function houseComplianceRows(
  sites: { id: string; name: string }[],
  allItems: Requirement[],
  focusSite: string,
  consent: ConsentScoreInput = CONSENT_SCORE_EXCLUDED,
): HouseComplianceRow[] {
  const scoped =
    focusSite && focusSite !== "All sites"
      ? sites.filter((s) => s.name === focusSite)
      : sites;
  return scoped.map((site) => {
    const { items, population } = housePool(site.name, allItems, consent);
    const tallies = consentTalliesFromItems(items);
    return {
      siteId: site.id,
      siteName: site.name,
      items,
      score: population.score,
      total: population.total,
      done: population.done,
      overdue: population.overdue,
      dueSoon: population.dueSoon,
      review: population.review,
      population,
      consentUnknown: consent.kind === "unknown",
      consentTotal: tallies.total,
      consentCurrent: tallies.current,
      consentNotCurrent: tallies.notCurrent,
    };
  });
}
