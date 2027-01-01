import type { KeyboardEvent, MouseEvent } from "react";
import { ArrowRight, ChevronRight, Plus, UserPlus } from "lucide-react";
import { Avatar, Empty, PageHeading } from "../../components";
import type { Requirement } from "../../domain";
import { housePool } from "../overview/houseCompliance";
import {
  CONSENT_SCORE_EXCLUDED,
  type ConsentScoreInput,
} from "../overview/consentCompliance";
import { agencyStateCode, siteHeroAddressLine } from "../../data/siteAddress";
import { individualsAtSite } from "../../data/dashboard";
import {
  canReadPlacements,
  placementCountLabel,
  placementsAtSites,
  siteCapacityLabel,
  siteIndividualCap,
} from "../../data/siteCapacity";
import {
  isSiteReviewInPlace,
  normalizeSiteFacts,
  type SiteReview,
} from "../../data/siteReview";
import { centralTodayIso } from "../../data/menuRecords";
import type { SessionUser } from "../../data/types";
import "./sitesList.css";

const AVATAR_LIMIT = 4;

export function programSiteCountLabel(count: number): string {
  return `${count} program site${count === 1 ? "" : "s"}`;
}

type SiteCard = {
  id: string;
  name: string;
  address: string;
  city?: string;
  zip?: string;
  program: string;
  color: string;
  manager: string;
};

type PersonCard = {
  id: string;
  name: string;
  site: string;
  siteId?: string | null;
  color?: string;
  photoUrl?: string | null;
};

export default function SitesList(props: {
  session: SessionUser;
  sites: SiteCard[];
  individuals: PersonCard[];
  requirements: Requirement[];
  /**
   * Consent currency in the house score (T43): the cards read the same
   * shared house pool as the Overview and the program-site page.
   */
  consentScore?: ConsentScoreInput;
  siteReviews: SiteReview[];
  siteFilter: string;
  onSiteFilter: (name: string) => void;
  onOpenSite: (siteId: string) => void;
  onAddSite?: () => void;
  onAddPerson?: (siteId: string) => void;
  canAddSite: boolean;
  canAddPerson: boolean;
}) {
  const {
    session,
    sites,
    individuals,
    requirements,
    consentScore = CONSENT_SCORE_EXCLUDED,
    siteReviews,
    siteFilter,
    onSiteFilter,
    onOpenSite,
    onAddSite,
    onAddPerson,
    canAddSite,
    canAddPerson,
  } = props;
  const cap = siteIndividualCap(session.agencyCode);
  const visible = sites.filter(
    (site) => siteFilter === "All sites" || site.name === siteFilter,
  );
  const programCount = new Set(sites.map((row) => row.program)).size;
  // T179: every count on this page is the placements at these sites (by
  // siteId) — the same rows the People list shows — and a viewer who
  // cannot read Individual records sees "not in your access", never 0.
  const readable = canReadPlacements(session);
  const placed = placementsAtSites(individuals, sites);
  const summary = [
    programSiteCountLabel(sites.length),
    placementCountLabel(placed.length, readable),
    `${programCount} program${programCount === 1 ? "" : "s"}`,
  ].join(" · ");

  function openSite(siteId: string, event?: MouseEvent | KeyboardEvent) {
    event?.stopPropagation();
    onOpenSite(siteId);
  }

  return (
    <>
      <PageHeading title="Sites & programs">
        {canAddSite && sites.length > 0 && (
          <button type="button" className="button" onClick={onAddSite} aria-label="Add a site">
            <Plus size={16} /> Add a site
          </button>
        )}
      </PageHeading>
      <div className="list-controls">
        <span>{summary}</span>
        <select
          aria-label="Select site"
          value={siteFilter}
          onChange={(e) => onSiteFilter(e.target.value)}
        >
          <option>All sites</option>
          {sites.map((site) => (
            <option key={site.id}>{site.name}</option>
          ))}
        </select>
      </div>
      {sites.length === 0 ? (
        <div className="sites-empty">
          <Empty
            title="No program sites yet."
            text={
              canAddSite
                ? "Add the first program home to start placing Individuals."
                : "No program sites are in your caseload."
            }
          />
          {canAddSite && (
            <button type="button" className="button primary" onClick={onAddSite} aria-label="Add a site">
              <Plus size={16} /> Add a site
            </button>
          )}
        </div>
      ) : (
        <div className="site-grid">
          {visible.map((site) => {
            const people = individualsAtSite(individuals, site);
            const count = people.length;
            const atCap = readable && count >= cap;
            const address =
              siteHeroAddressLine({
                name: site.name,
                address: site.address,
                city: site.city,
                zip: site.zip,
                stateCode: agencyStateCode(null, session.agencyCode),
              }) || site.address;
            const { population: score } = housePool(site.name, requirements, consentScore);
            const review = siteReviews.find((row) => row.siteId === site.id);
            const reviewInPlace = isSiteReviewInPlace(
              review,
              normalizeSiteFacts(site),
              centralTodayIso(),
            );
            const overflow = Math.max(0, people.length - AVATAR_LIMIT);
            const faces = people.slice(0, AVATAR_LIMIT);
            return (
              <article
                key={site.id}
                className="panel location-card"
                tabIndex={0}
                aria-label={`${site.name}. Open site.`}
                onClick={() => onOpenSite(site.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    openSite(site.id, event);
                  }
                }}
              >
                <div className="location-card-main">
                  <h2>{site.name}</h2>
                  {address ? <p className="location-address">{address}</p> : null}
                  <span className="program-tag">{site.program}</span>
                  <p className="location-capacity">
                    {siteCapacityLabel(count, cap, readable)}
                    {atCap ? <span className="capacity-full">Full</span> : null}
                  </p>
                  {faces.length > 0 && (
                    <div className="location-faces" aria-hidden="true">
                      {faces.map((person) => (
                        <Avatar
                          key={person.id}
                          name={person.name}
                          small
                          color={person.color}
                          src={person.photoUrl}
                        />
                      ))}
                      {overflow > 0 ? (
                        <span className="location-faces-more">+{overflow}</span>
                      ) : null}
                    </div>
                  )}
                  <p className="location-glance muted">
                    {score.assessed ? `${score.score}% current` : score.scoreText}
                    {reviewInPlace ? " · Site review in place" : " · Site review open"}
                  </p>
                </div>
                <div className="heading-actions" onClick={(event) => event.stopPropagation()}>
                  <button
                    type="button"
                    className="button primary"
                    onClick={(event) => openSite(site.id, event)}
                  >
                    Open site <ArrowRight size={16} />
                  </button>
                  {canAddPerson && (
                    <button
                      type="button"
                      className="button"
                      onClick={() => onAddPerson?.(site.id)}
                    >
                      <UserPlus size={16} /> Add an individual
                    </button>
                  )}
                  {/* Secondary utilities keep their own row so the primary actions
                      never wrap 3+1 mid-card (#110 Cut C). */}
                  <div className="location-card-links">
                    <button type="button" className="button" onClick={() => onSiteFilter(site.name)}>
                      Site review pack
                    </button>
                    <button type="button" className="button" onClick={() => onSiteFilter(site.name)}>
                      This month’s checks
                    </button>
                  </div>
                </div>
                <span className="location-open-hint" aria-hidden="true">
                  Open <ChevronRight size={16} />
                </span>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
