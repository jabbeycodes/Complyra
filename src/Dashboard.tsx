import { Toggle, ToggleGroup } from "@ui-sdk/react/toggle";
import HowScoredLink from "./features/scoresGuide/HowScoredLink";
import { useData } from "./data/DataProvider";
import { hasPermission } from "./data/permissions";
import { poolLoadState, requirementPopulation } from "./features/overview/requirementPopulation";
import { housePool } from "./features/overview/houseCompliance";
import MonthlyCheckAttention from "./features/overview/MonthlyCheckAttention";
import ConsentsAttentionSummary from "./features/consents/ConsentsAttentionSummary";
import CareScreeningAttention from "./features/CareScreeningAttention";
import { useState } from "react";
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible";
import {
  ArrowUpRight,
  ArrowRight,
  ShieldCheck,
  Clock3,
  CircleAlert,
  Files,
  ChevronRight,
  Sparkles,
  Check,
  Building2,
  MoreHorizontal,
  CalendarDays,
  FileText,
  Activity as ActivityIcon,
  ClipboardCheck,
  PenLine,
  BookOpen,
} from "lucide-react";
import { categories, metrics } from "./domain";
import type { Requirement, Activity } from "./domain";
import { Badge, Empty } from "./components";
import StatusMixDonut, { StatusMixRing } from "./components/StatusMixDonut";
import type { PersonalWorkItem } from "./data/dashboard";
import { centralTodayIso } from "./data/menuRecords";
import { taskGroups } from "./data/taskQueue";
import { taskDueText } from "./features/mobile/taskText";
import type { SiteReview } from "./data/siteReview";
import { isSiteReviewInPlace, normalizeSiteFacts } from "./data/siteReview";
import { todayIso } from "./data/chart";
import SiteCoverageBoard from "./features/coverage/SiteCoverageBoard";
import FirstStepsCard from "./features/firstSteps/FirstStepsCard";
import UnpublishedWeekAlert from "./features/overview/UnpublishedWeekAlert";
import HouseComplianceDonuts from "./features/overview/HouseComplianceDonuts";
import HouseComparePanel from "./features/overview/HouseComparePanel";
import {
  CONSENT_SCORE_EXCLUDED,
  consentTalliesFromItems,
  type ConsentScoreInput,
} from "./features/overview/consentCompliance";
import PersonalComplianceOverviewCard, {
  PersonalComplianceStrip,
} from "./features/personalCompliance/PersonalComplianceCard";
import GerDashboardSections from "./features/ger/GerDashboardSections";
import { HealthReviewList } from "./features/healthTrack/HealthReview";
import HouseRoster, { rosterInsights } from "./features/dashboards/HouseRoster";
import "./features/overview/dashboard.css";
import { AGENCY_TIME_ZONE } from "./data/agencyDay";
import { formatAgencyTime } from "./data/agencyTime";
import type { ChartPerson } from "./navigation/routes";

interface SiteCard {
  id: string;
  name: string;
  address: string;
  program: string;
  manager: string;
  color?: string;
  wellWater?: boolean;
  lastWaterTestOn?: string;
}

interface Props {
  items: Requirement[];
  allItems: Requirement[];
  /**
   * Consent currency in the house scores (founder decision, 2026-11-02).
   * Ready items merge into the scored pool for the house donuts, the
   * status mix, and the program-site cards below; "unknown" withholds
   * the site-card scores rather than presenting requirements-only
   * figures as final. Defaults to excluded (the pre-decision
   * composition). The `scorecard` prop is still accepted but no
   * longer read: the scoped Overview headline composition (the
   * site-filtered pool, read through requirementPopulation) landed
   * with the agency-admin slice 2 tranche.
   */
  consentScore?: ConsentScoreInput;
  scorecard?: {
    score: number;
    total: number;
    done: number;
    overdue: number;
    dueSoon: number;
    review: number;
  };
  activity: Activity[];
  sites: SiteCard[];
  siteReviews?: SiteReview[];
  individuals: { name: string; site: string }[];
  site: string;
  personalItems: PersonalWorkItem[];
  /** T837: opens one of the viewer's tasks where it is finished. */
  onOpenTask: (item: PersonalWorkItem) => void;
  /**
   * Whether the weekly coverage board renders on the Overview. A house
   * manager runs one home, so the board does not belong on their Overview —
   * it lives with the home itself. Defaults to true (agency-wide roles).
   */
  showCoverageBoard?: boolean;
  /**
   * Header snapshot label (wave 6 item 6): "Sample agency snapshot" is
   * demo-only framing — the parent passes it only for the demo
   * workspace; real agencies pass null and no label renders.
   */
  snapshotLabel?: string | null;
  /** Opens the Employee Hub with the My Compliance tab selected. */
  onOpenMyCompliance?: () => void;
  /** T561: opens the Employee Hub on Team Schedule (where shifts are published). */
  onOpenTeamSchedule?: () => void;
  onSite: (s: string) => void;
  onNavigate: (page: string, status?: string) => void;
  onRequirement: (r: Requirement) => void;
  onOpenPerson: (person: ChartPerson) => void;
  /** T663: one event report (GER) on its own page. */
  onOpenEventReport?: (reportId: string) => void;
  /** Open a house's detail page (the "Your houses" cards). */
  onOpenHouse?: (siteId: string) => void;
  onCopilot: () => void;
  /**
   * Opens the full Activity log page. Optional: App passes it only when the
   * viewer's role may open that page (pageVisible) — roles that cannot
   * (e.g. HR) get the Recent activity preview without dead-end controls
   * whose navigation silently no-ops (sim batches 171/183).
   */
  onActivity?: () => void;
}

function scoreTone(score: number, overdue: number) {
  if (overdue > 0 || score < 70) return "warn";
  if (score < 90) return "watch";
  return "good";
}

export default function Dashboard({
  items,
  allItems,
  consentScore = CONSENT_SCORE_EXCLUDED,
  activity,
  sites,
  siteReviews = [],
  individuals,
  site,
  personalItems,
  onOpenTask,
  snapshotLabel = null,
  showCoverageBoard = true,
  onOpenMyCompliance,
  onOpenTeamSchedule,
  onSite,
  onNavigate,
  onRequirement,
  onOpenPerson,
  onOpenEventReport,
  onOpenHouse,
  onCopilot,
  onActivity,
}: Props) {
  const [sitesOpen, setSitesOpen] = useState(true);
  const today = centralTodayIso();
  const focusedSite = sites.find((row) => row.name === site) ?? (sites.length === 1 ? sites[0] : null);
  // The scored pool for the current Overview scope: the site-filtered
  // requirements plus, once the consent register has loaded, the scored
  // consent items in the same scope (consentCompliance.ts; founder
  // decision, 2026-11-02). While the register is unknown (loading or
  // failed) the pool is incomplete: the headline, stats, donut and the
  // site-card scores below all show a loading state, never a partial
  // requirements-only figure (T43). The headline reads this scoped pool
  // through requirementPopulation: a scope the viewer cannot read, or a
  // pool with no assessed records, is reported as such — never as a
  // passing score. (The API `scorecard` prop is still accepted for
  // compatibility but no longer drives this scoped Overview.)
  const { api, session, workspace } = useData();
  const canReadRequirements = Boolean(session && hasPermission(session, "individuals.view"));
  const scopedConsentItems =
    consentScore.kind === "ready"
      ? consentScore.items.filter((r) => site === "All sites" || r.site === site)
      : [];
  const scopedItems = [...items, ...scopedConsentItems];
  // T43: while consents load (or failed) the agency population carries no
  // figures, so every stat below shows the loading state, not a partial.
  const agency = requirementPopulation(scopedItems, canReadRequirements, poolLoadState(consentScore));
  /** A count from the agency pool, or the pool's load state when not final. */
  const figure = (n: number) => (agency.final ? n : agency.scoreText);
  const focusedSites = site === "All sites" ? sites : sites.filter(row => row.name === site);
  const risks = items.filter((r) => ["Overdue", "Expired"].includes(r.status));
  const focusedSiteNames = new Set(focusedSites.map((row) => row.name));
  const rosterPeople = (workspace?.individuals ?? []).filter((p) => focusedSiteNames.has(p.site));

  return (
    <div className="dash">
      <div className="dashboard-heading">
        <div className="heading-row">
          <h1>Overview</h1>
        </div>
      </div>
      <div className="scope-row">
        <div className="scope-controls">
          <label className="select-shell">
            <Building2 size={16} />
            <select
              aria-label="Filter by site"
              value={site}
              onChange={(e) => onSite(e.target.value)}
            >
              <option>All sites</option>
              {sites.map((s) => (
                <option key={s.name}>{s.name}</option>
              ))}
            </select>
          </label>
          <span className="scope-divider" />
          <span className="date-label">
            <CalendarDays size={15} />{" "}
            {new Date().toLocaleDateString("en-US", {
              timeZone: AGENCY_TIME_ZONE,
              month: "long",
              day: "numeric",
              year: "numeric",
            })}
          </span>
        </div>
        {snapshotLabel && (
          <span className="snapshot-label">
            <span /> {snapshotLabel}
          </span>
        )}
      </div>
      {/* T645: a new agency's first steps, until each is done. */}
      <FirstStepsCard
        onOpen={(page) =>
          page === "Team schedule"
            ? (onOpenTeamSchedule ?? (() => onNavigate("Employee Hub")))()
            : onNavigate(page)
        }
      />
      {/* Personal compliance (2026-10-29): manager roles get the slim strip
          pinned above House compliance; every other role gets the full
          card as the Overview's lead element. Each self-gates by role, and
          both are site-independent — always the signed-in user's own. */}
      <PersonalComplianceStrip
        onView={onOpenMyCompliance ?? (() => onNavigate("Employee Hub"))}
      />
      <PersonalComplianceOverviewCard
        onView={onOpenMyCompliance ?? (() => onNavigate("Employee Hub"))}
      />
      {/* T561: an unpublished current week is said plainly, with its fix. */}
      <UnpublishedWeekAlert
        sites={focusedSites}
        onOpenTeamSchedule={onOpenTeamSchedule ?? (() => onNavigate("Employee Hub"))}
      />
      <HouseComplianceDonuts
        sites={sites}
        allItems={allItems}
        focusSite={site}
        onSite={onSite}
        consentScore={consentScore}
      />
      {/* Your houses (founder redesign, 2026-12-07): the Overview is the
          home again — role dashboards moved to their own Dashboard page.
          Each house opens its detail page; each Individual carries an
          overdue / due soon / on track chip from the house-score pool. */}
      {canReadRequirements && onOpenHouse && (
        <HouseRoster
          sites={focusedSites}
          people={rosterPeople}
          insights={rosterInsights({
            people: rosterPeople,
            sites: focusedSites,
            requirements: [
              ...allItems,
              ...(consentScore.kind === "ready" ? consentScore.items : []),
            ],
            planStacks: workspace?.planStacks ?? [],
            loading: consentScore.kind === "unknown",
          })}
          onOpenHouse={onOpenHouse}
          onOpenPerson={onOpenPerson}
        />
      )}
      {onOpenHouse && <HouseComparePanel sites={focusedSites} onOpenHouse={onOpenHouse} onOpenPerson={onOpenPerson} />}
      {agency.overdue > 0 && (
      <div className="readiness-banner">
        <div className="readiness-symbol">
          <ShieldCheck size={25} />
        </div>
        <div>
          <strong>
            {agency.overdue} {agency.overdue === 1 ? "item needs" : "items need"}{" "}
            attention
          </strong>
        </div>
        <button onClick={() => onNavigate("Requirements", "Overdue")}>
          Review <ArrowRight size={16} />
        </button>
      </div>
      )}
      {canReadRequirements && <div className="stat-grid">
        <button
          className="stat-card"
          onClick={() => onNavigate("Requirements")}
        >
          <div className="stat-label">
            Agency current{" "}
            <span className="stat-icon purple">
              <ShieldCheck size={17} />
            </span>
          </div>
          <div className={`stat-value${agency.assessed ? "" : " population-unassessed"}`}>
            {agency.scoreText}
          </div>
          <div className="stat-foot">
            {agency.assessed ? (
              <>
                <span className="positive">
                  <Check size={13} /> {agency.done} complete
                </span>
                <span>
                  of {agency.total} {agency.itemNoun}
                  {agency.review ? ` · ${agency.review} awaiting review` : ""}
                </span>
              </>
            ) : (
              <span>{agency.final ? agency.status : "Shown once consent records are in"}</span>
            )}
          </div>
        </button>
        <button
          className="stat-card"
          onClick={() => onNavigate("Requirements", "Overdue")}
        >
          <div className="stat-label">
            Needs attention{" "}
            <span className="stat-icon red">
              <CircleAlert size={17} />
            </span>
          </div>
          <div className="stat-value">
            {figure(agency.overdue)}
            {agency.final && <span className="stat-descriptor">items</span>}
          </div>
          <div className="stat-foot">
            <span className="priority-dot" /> Overdue or expired{" "}
            <ArrowUpRight size={14} />
          </div>
        </button>
        <button
          className="stat-card"
          data-tour="due-next"
          onClick={() => onNavigate("Requirements", "Due soon")}
        >
          <div className="stat-label">
            Due in the next 7 days{" "}
            <span className="stat-icon amber">
              <Clock3 size={17} />
            </span>
          </div>
          <div className="stat-value">
            {figure(agency.dueSoon)}
            {agency.final && <span className="stat-descriptor">requirements</span>}
          </div>
          <div className="stat-foot">
            Due soon <ArrowUpRight size={14} />
          </div>
        </button>
        <button
          className="stat-card"
          onClick={() => onNavigate("Review queue", "Pending review")}
        >
          <div className="stat-label">
            Ready for your review{" "}
            <span className="stat-icon blue">
              <Files size={17} />
            </span>
          </div>
          <div className="stat-value">
            {figure(agency.review)}
            {agency.final && <span className="stat-descriptor">requirements</span>}
          </div>
          <div className="stat-foot">
            <span className="review-dot" /> Pending review{" "}
            <ArrowUpRight size={14} />
          </div>
        </button>
      </div>}
      <div className="dash-columns">
        <div className="dash-main">
          <section className="panel personal-queue">
            <div className="panel-heading">
              <div>
                <h2>
                  Your work{" "}
                  <span className="count-pill">{personalItems.length}</span>
                </h2>
                <p>What is waiting on you, not the whole agency.</p>
              </div>
            </div>
            {personalItems.length ? (
              taskGroups(personalItems, today).map((group) => (
              <section key={group.id} aria-labelledby={`your-work-${group.id}`}>
              <h3 className="personal-queue-group" id={`your-work-${group.id}`}>
                {`${group.label} (${group.items.length})`}
              </h3>
              <div className="personal-queue-list">
                {group.items.map((item) => (
                  <button
                    type="button"
                    className={`personal-queue-row ${item.tone}`}
                    key={item.id}
                    onClick={() => onOpenTask(item)}
                  >
                    <span className={`personal-queue-icon ${item.tone}`}>
                      {item.kind === "training" ? (
                        <BookOpen size={17} />
                      ) : item.kind === "acknowledgment" ? (
                        <PenLine size={17} />
                      ) : item.kind === "review" ? (
                        <ClipboardCheck size={17} />
                      ) : item.kind === "monthly" || item.kind === "site_review" ? (
                        <Building2 size={17} />
                      ) : (
                        <CircleAlert size={17} />
                      )}
                    </span>
                    <span>
                      <strong>{item.title}</strong>
                      <small>{[item.detail, taskDueText(item, today)].filter(Boolean).join(" · ")}</small>
                    </span>
                    <em>
                      {item.kind === "review"
                        ? "Review"
                        : item.tone === "due"
                          ? "Due soon"
                          : "Waiting on you"}
                    </em>
                    <ChevronRight size={16} />
                  </button>
                ))}
              </div>
              </section>
              ))
            ) : (
              <Empty title="Nothing pending" mark="check" />
            )}
          </section>
          {canReadRequirements && (
          <section className="panel priorities-panel" data-tour="risk-list">
            <div className="panel-heading">
              <div>
                <h2>
                  Needs attention{" "}
                  <span className="count-pill">{risks.length}</span>
                </h2>
              </div>
              <button
                className="text-button"
                onClick={() => onNavigate("Requirements", "Overdue")}
              >
                View all <ArrowRight size={14} />
              </button>
            </div>
            <div className="risk-list">
              {risks.length ? (
                risks.map((r, i) => (
                  <button
                    className="risk-row"
                    key={r.id}
                    onClick={() => onRequirement(r)}
                  >
                    <div className={`risk-icon ${i === 1 ? "amber" : "red"}`}>
                      {i === 1 ? (
                        <Clock3 size={19} />
                      ) : i === 2 ? (
                        <Building2 size={19} />
                      ) : (
                        <FileText size={19} />
                      )}
                    </div>
                    <div className="risk-copy">
                      <strong>{r.title}</strong>
                      <span>
                        {r.person === "Site-wide" ? r.site : r.person}{" "}
                        <span className="dot-separator">·</span>{" "}
                        {r.person === "Site-wide" ? r.owner : r.site}
                      </span>
                      <span className="risk-meta">
                        {r.category} <span>·</span> Assigned to{" "}
                        {r.owner.split(" ")[0]}
                      </span>
                    </div>
                    <div className="risk-end">
                      <Badge status={r.status} />
                      <ChevronRight size={17} />
                    </div>
                  </button>
                ))
              ) : (
                <Empty title="No overdue items" mark="check" />
              )}
            </div>
          </section>
          )}
          {canReadRequirements && <section className="panel agency-hero" data-tour="command-center">
            <Collapsible open={sitesOpen} onOpenChange={(open) => setSitesOpen(open)}>
            <CollapsibleTrigger
              className="agency-hero-toggle"
              aria-controls="site-compliance-grid"
            >
              <div className="agency-hero-copy">
                <h2>Agency compliance</h2>
                <p>
                  {agency.assessed ? agency.basis : agency.explanation}
                </p>
              </div>
              <div className={`agency-hero-score ${agency.assessed ? scoreTone(agency.score, agency.overdue) : "watch"}`}>
                {agency.assessed ? (
                  <StatusMixRing items={scopedItems} score={agency.scoreText} size={132} />
                ) : (
                  <strong>{agency.scoreText}</strong>
                )}
                <span>{agency.scopeName}</span>
              </div>
              <span className="agency-hero-hint">
                {sitesOpen ? "Hide site scores" : "View program site scores"}{" "}
                <ChevronRight size={16} />
              </span>
            </CollapsibleTrigger>
            <p className="agency-hero-help">
              <HowScoredLink section="house" />
            </p>
            <CollapsiblePanel className="site-score-block" id="site-compliance-grid">
                <div className="panel-heading site-score-heading">
                  <div>
                    <h3>Program site compliance</h3>
                    <p>
                      {sites.length === 1
                        ? "The home you are assigned to."
                        : "Homes you can see. Open a card to focus this dashboard."}
                    </p>
                  </div>
                  <button
                    className="text-button"
                    onClick={() => onNavigate("Sites & programs")}
                  >
                    All sites <ArrowRight size={14} />
                  </button>
                </div>
                {sites.length ? (
                  <ToggleGroup
                    className="site-score-grid"
                    value={site === "All sites" ? [] : [site]}
                    onValueChange={(next) => onSite(next[0] ?? "All sites")}
                  >
                    {focusedSites.map((s) => {
                      // T43: the same shared house pool the house donuts and
                      // the program-site page read — one number per house.
                      const { items: siteItems, population: sm } = housePool(s.name, allItems, consentScore);
                      const consentTallies = consentTalliesFromItems(siteItems);
                      const people = individuals.filter((p) => p.site === s.name).length;
                      const reviewInPlace = isSiteReviewInPlace(
                        siteReviews.find((row) => row.siteId === s.id),
                        normalizeSiteFacts(s),
                        todayIso(),
                      );
                      return (
                        <Toggle
                          key={s.id || s.name}
                          value={s.name}
                          className={({ pressed }) =>
                            `site-score-card ${sm.assessed ? scoreTone(sm.score, sm.overdue) : "watch"}${pressed ? " selected" : ""}`
                          }
                          aria-label={
                            !sm.final
                              ? `${s.name} compliance score: ${sm.status.toLowerCase()}`
                              : `${s.name} ${sm.includesConsents ? "requirements and consents" : "requirement register"} ${sm.scoreText}`
                          }
                        >
                          <div className="site-score-top">
                            <span className={`house-icon ${s.color ?? "purple"}`}>
                              <Building2 size={18} />
                            </span>
                            <Badge
                              status={sm.overdue ? "Needs attention" : sm.status}
                            />
                          </div>
                          <strong>{s.name}</strong>
                          <small>{s.program || s.address}</small>
                          <div className="site-score-value">
                            {sm.assessed ? (
                              <StatusMixRing items={siteItems} score={sm.scoreText} size={112} />
                            ) : (
                              sm.scoreText
                            )}
                          </div>
                          <div className="site-score-meta">
                            <span>
                              {people} individual{people === 1 ? "" : "s"}
                              {" · "}
                              {reviewInPlace ? "Review in place" : "Review open"}
                            </span>
                            {!sm.final ? (
                              <span>
                                {sm.load === "error"
                                  ? "Consent records could not load — no score shown."
                                  : "Score appears once consent records load."}
                              </span>
                            ) : sm.assessed ? (
                              <span>{sm.basis}</span>
                            ) : null}
                            {!sm.final ? null : sm.overdue ? (
                              <span className="overdue-text">
                                {sm.overdue} need attention
                                {consentTallies.notCurrent > 0
                                  ? ` · ${consentTallies.notCurrent} consent${consentTallies.notCurrent === 1 ? "" : "s"} not current`
                                  : ""}
                              </span>
                            ) : (
                              <span className="positive">
                                <Check size={13} /> {sm.status}
                              </span>
                            )}
                          </div>
                        </Toggle>
                      );
                    })}
                  </ToggleGroup>
                ) : (
                  <Empty
                    title="No assigned program sites"
                    text="When you are assigned to a home, its compliance score will show here."
                  />
                )}
            </CollapsiblePanel>
            </Collapsible>
          </section>}
        </div>
        <aside className="dash-rail" aria-label="Overview summary">
          {canReadRequirements && (
          <section className="panel category-panel">
            <div className="panel-heading">
              <div>
                <h2>Compliance by category</h2>
              </div>
              <span className="subtle-icon">
                <ShieldCheck size={18} />
              </span>
            </div>
            <div className="category-list">
              {categories.map((category, i) => {
                const group = items.filter((r) => r.category === category);
                const cm = requirementPopulation(group);
                return (
                  <button
                    key={category}
                    className="category-row"
                    onClick={() => onNavigate(category)}
                  >
                    <div>
                      <span>{category}</span>
                      <strong>{cm.scoreText}</strong>
                    </div>
                    <div className="progress-track">
                      <span
                        className={
                          i === 4
                            ? "progress-fill sand"
                            : cm.score === 100
                              ? "progress-fill done"
                              : "progress-fill clay"
                        }
                        style={{ width: `${cm.assessed ? cm.score : 0}%` }}
                      />
                    </div>
                  </button>
                );
              })}
              {consentScore.kind === "ready" &&
                (() => {
                  // The Consents row: consent currency as its own category
                  // line, over the same site focus as the panel. Rendered
                  // only once the register has loaded — never estimated.
                  const group = consentScore.items.filter(
                    (r) => site === "All sites" || r.site === site,
                  );
                  if (!group.length) return null;
                  const cm = metrics(group);
                  return (
                    <button
                      key="Consents"
                      className="category-row"
                      onClick={() => onNavigate("Consents")}
                    >
                      <div>
                        <span>Consents</span>
                        <strong>{cm.score}%</strong>
                      </div>
                      <div className="progress-track">
                        <span
                          className={
                            cm.score === 100
                              ? "progress-fill done"
                              : "progress-fill clay"
                          }
                          style={{ width: `${cm.score}%` }}
                        />
                      </div>
                    </button>
                  );
                })()}
            </div>
            <div className="category-key">
              <span>
                <i />
                Completed
              </span>
              <span>
                <i />
                Remaining
              </span>
              <span>{agency.final ? `${agency.total} ${agency.itemNoun}` : agency.scoreText}</span>
            </div>
          </section>
          )}
          {canReadRequirements && <section className="panel status-mix-panel">
            <div className="panel-heading">
              <div>
                <h2>Status mix</h2>
              </div>
            </div>
            <StatusMixDonut
              items={scopedItems}
              includesConsents={agency.includesConsents}
              pending={agency.final ? undefined : agency.status}
            />
          </section>}
          <section className="panel activity-panel dashboard-activity">
            <div className="panel-heading">
              <div>
                <h2>Recent activity</h2>
              </div>
              {onActivity && (
                <button
                  className="icon-button"
                  aria-label="View full activity timeline"
                  onClick={onActivity}
                >
                  <MoreHorizontal size={20} />
                </button>
              )}
            </div>
            <div className="activity-list">
              {site !== "All sites" && <p>Activity is agency-wide. Open Activity log to inspect event details.</p>}
              {(site === "All sites" ? activity.slice(0, 3) : []).map((a, i) => (
                <div className="activity-row" key={a.id}>
                  <span
                    className={`activity-icon ${a.kind === "complete" ? "green" : a.kind === "alert" ? "red" : "purple"}`}
                  >
                    {a.kind === "complete" ? (
                      <Check size={14} />
                    ) : a.kind === "document" ? (
                      <FileText size={14} />
                    ) : (
                      <ActivityIcon size={14} />
                    )}
                  </span>
                  <div>
                    <strong>{a.text}</strong>
                    <p>{a.detail}</p>
                    <small>
                      {i === 0
                        ? "Most recent"
                        : `${formatAgencyTime(a.time)} Central`}
                    </small>
                  </div>
                </div>
              ))}
            </div>
            {onActivity && (
              <button className="activity-link" onClick={onActivity}>
                View activity log <ArrowRight size={14} />
              </button>
            )}
          </section>
          <button className="copilot-banner" onClick={onCopilot}>
            <span className="copilot-banner-icon">
              <Sparkles size={21} />
            </span>
            <span>
              <strong>Records lookup</strong>
            </span>
            <span className="copilot-banner-action">
              Ask Complyrer <ArrowUpRight size={17} />
            </span>
          </button>
          <section className="panel dash-scope-note" aria-label={agency.includesConsents ? "Requirements and consents score scope" : "Requirement score scope"}>
            <p>{site === "All sites" ? "All authorized sites" : site} · {agency.scopeName}</p>
            <p>{agency.explanation}</p>
            <p>Audit Me uses a different, weighted readiness score. Your work and My compliance always concern you, across your authorized sites.</p>
          </section>
        </aside>
      </div>
      <div className="dash-followup">
        <ConsentsAttentionSummary siteId={focusedSite?.id ?? null} onOpen={() => onNavigate("Consents")} />
        <CareScreeningAttention siteId={focusedSite?.id ?? null} onOpenPerson={onOpenPerson} />
        <MonthlyCheckAttention site={site} onOpenSite={(name) => { onSite(name); onNavigate("Sites & programs"); }} onOpenPerson={onOpenPerson} />
        <HealthReviewList
          className="panel"
          api={api}
          session={session}
          siteId={focusedSite?.id ?? null}
          people={workspace?.individuals ?? []}
          onOpenPerson={(individualId) => onOpenPerson({ individualId })}
          refreshKey={workspace}
        />
        {/* THERAP-CORE-GAPS-1: event reports awaiting review + open follow-up. */}
        <GerDashboardSections onOpenPerson={onOpenPerson} onOpenReport={onOpenEventReport} siteId={focusedSite?.id ?? null} />
        {showCoverageBoard && (
          <SiteCoverageBoard siteId={focusedSite?.id ?? null} />
        )}
      </div>
    </div>
  );
}
