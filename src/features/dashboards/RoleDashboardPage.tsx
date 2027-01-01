/**
 * RoleDashboardPage — the role dashboard as its OWN page (founder
 * redesign, 2026-12-07). The Overview stays the home; this page is a
 * separate destination for administrators, program managers, house
 * managers and nurses (roleDashboardKind).
 *
 * "Must be comprehensive and show even names of people missing items and
 * coming up items, overdue items … shouldn't just show donuts … proper
 * filters and wide filters depending on the caseload … tapping items leads
 * to more details."
 *
 * Layout (one column on a phone; a container-query grid on wider screens):
 *  1. Filters (house, house manager, person, status, item type, window).
 *  2. KPI tiles — each narrows the named lists.
 *  3. Compliance scores (ComplianceScoresPanel — Agency, DMH and QA from
 *     the one score model, #433/#434) for administrators, program managers
 *     and house managers. It is the page's ONE house-score section: it
 *     replaced the former House compliance donuts (their register + consent
 *     percent is counted in the DMH score; their team-readiness line rides
 *     on each house row). It follows the filters below and drills by
 *     writing back to them — house → one house → one Individual.
 *  4. Role picture — PM/admin: house managers and their houses; HM: their
 *     houses with every Individual's indicator.
 *  5. Charts — status donut, due timeline, houses compared, work by type,
 *     completion trend (only where history exists).
 *  6. Named lists ranked by urgency — overdue or missing, due soon, coming
 *     up — plus the people to follow up.
 *  7. The verified #423 / #424 role tiles for house managers and nurses.
 *
 * Every number comes from ONE filtered pool (useDashboardData →
 * applyFilters), so a tile, the chart segment and the list it opens agree.
 */
import { useMemo, useState } from "react";
import { CircleAlert } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { roleDashboardKind } from "../../data/dashboard";
import { todayIso } from "../../data/chart";
import type { Requirement } from "../../domain";
import { CONSENT_SCORE_EXCLUDED, type ConsentScoreInput } from "../overview/consentCompliance";
import HouseManagerHome from "../roleHome/HouseManagerHome";
import NurseHome from "../roleHome/NurseHome";
import ComplianceScoresPanel from "../scores/ComplianceScoresPanel";
import HouseRoster, { rosterInsights } from "./HouseRoster";
import {
  EMPTY_FILTERS,
  applyFilters,
  byHouse,
  byType,
  completionTrend,
  dueTimeline,
  namedLists,
  peopleRanking,
  statusCounts,
  timelineDrill,
  type DashboardFilterState,
  type PersonRow,
} from "./dashboardFilters";
import { DueSummary, HouseBars, StatusDonut, TrendColumns, TypeBars } from "./DashboardCharts";
import { FilterBar, KpiRow, ManagerGroups, PeopleList, WorkList } from "./DashboardParts";
import { houseManagerHouses, managerGroups, programManagerScope } from "./dashboardScope";
import { ROLE_TYPES, useDashboardData } from "./useDashboardData";
import type { DrillTarget, WorkItem, WorkStatus } from "./workItems";
import type { ChartPerson } from "../../navigation/routes";
import "./dashboards.css";
import { personLabel, personLabelById } from "../../components/personLabel";

export interface RoleDashboardProps {
  /** The viewer's visible sites (sitesVisibleTo). */
  sites: { id: string; name: string; program?: string; manager?: string }[];
  /** The viewer's visible requirement register (the Overview's pool). */
  requirements?: Requirement[];
  consentScore?: ConsentScoreInput;
  onNavigate: (page: string, status?: string) => void;
  onOpenHouse: (siteId: string) => void;
  onOpenControlledCounts?: (siteId: string) => void;
  onOpenPerson: (person: ChartPerson, section?: string) => void;
  onOpenRequirement?: (requirementId: string) => void;
  onOpenStaff?: (name: string) => void;
}

const LEDE = {
  administrator: "The whole agency: every house, every person, every exception. Tap anything to open it.",
  program_manager: "Your house managers and their houses. Tap anything to open it.",
  house_manager: "Everything under your houses at a glance. Tap anything to open it.",
  nurse: "The clinical picture across your sites. Tap anything to open it.",
} as const;

export default function RoleDashboardPage({
  sites: visibleSites,
  requirements,
  consentScore = CONSENT_SCORE_EXCLUDED,
  onNavigate,
  onOpenHouse,
  onOpenControlledCounts,
  onOpenPerson,
  onOpenRequirement,
  onOpenStaff,
}: RoleDashboardProps) {
  const { session, workspace } = useData();
  const kind = roleDashboardKind(session);
  const register = requirements ?? workspace?.requirements ?? [];
  const staffRows = useMemo(
    () =>
      (workspace?.staff ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        siteId: s.siteId,
        roleKey: s.roleKey,
        supervisorId: s.supervisorId ?? null,
      })),
    [workspace],
  );
  const scope = useMemo(() => {
    if (kind === "program_manager" && session) return programManagerScope(session.userId, visibleSites, staffRows);
    return { sites: visibleSites, supervised: false };
  }, [kind, session, visibleSites, staffRows]);
  const sites = scope.sites;
  const data = useDashboardData({
    kind: kind ?? "nurse",
    sites,
    requirements: register,
    consentScore,
  });
  const [filters, setFilters] = useState<DashboardFilterState>(EMPTY_FILTERS);
  const today = todayIso();

  const managerHouses = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const [id, row] of houseManagerHouses(sites, staffRows)) if (row.siteIds.size) map.set(id, row.siteIds);
    return map;
  }, [sites, staffRows]);

  if (!kind || !session || !workspace) return null;

  const filtered = applyFilters(data.items, filters, today, managerHouses);
  const counts = statusCounts(filtered);
  const lists = namedLists(filtered);
  const people = peopleRanking(filtered);
  const houseRows = byHouse(filtered, sites);
  const typeRows = byType(filtered);
  const timeline = dueTimeline(filtered, today);
  const trendSource = filtered.some((i) => i.type === "requirement")
    ? register
        .filter((r) => sites.some((s) => s.name === r.site) && (!filters.houseId || sites.find((s) => s.id === filters.houseId)?.name === r.site))
        .map((r) => r.completedAt)
    : [];
  const trend = kind === "nurse" ? null : completionTrend(trendSource, today);
  const showManagers = kind === "administrator" || kind === "program_manager";
  const managers = showManagers
    ? [...houseManagerHouses(sites, staffRows).values()]
        .filter((m) => m.siteIds.size)
        .map((m) => ({ id: m.manager.id, name: personLabelById(m.manager.id, m.manager.name, workspace.staff) }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : undefined;
  // The people offered by the Person box: one line each, so two who share a
  // name (Individuals, staff, or one of each) can be told apart and picked.
  const siteIds = new Set(sites.map((s) => s.id));
  const birthDates = new Map(workspace.individuals.map((p) => [p.id, p.dateOfBirth] as const));
  const searchable = [
    ...data.people.map((p) => ({ kind: "individual" as const, id: p.id, name: p.name, site: p.site, dateOfBirth: birthDates.get(p.id) })),
    ...(ROLE_TYPES[kind].includes("training")
      ? workspace.staff
          .filter((s) => s.siteId && siteIds.has(s.siteId))
          .map((s) => ({ kind: "staff" as const, id: s.id, name: s.name, site: s.site, role: s.role, email: s.email }))
      : []),
  ];
  const personChoices = searchable
    .map((p) => ({ kind: p.kind, id: p.id, name: p.name, label: personLabel(p, searchable) }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const focusSites = filters.houseId ? sites.filter((s) => s.id === filters.houseId) : filters.managerId
    ? sites.filter((s) => managerHouses.get(filters.managerId as string)?.has(s.id))
    : sites;

  const inView = workspace.individuals.filter((p) => focusSites.some((s) => s.id === p.siteId));

  const scrollToLists = () =>
    document.getElementById("dash-lists")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const pickStatuses = (statuses: WorkStatus[]) => {
    setFilters({ ...filters, statuses });
    scrollToLists();
  };
  const drill = (target: DrillTarget) => {
    if (target.kind === "requirement") {
      if (onOpenRequirement) onOpenRequirement(target.requirementId);
      else onNavigate("Requirements");
    } else if (target.kind === "chart") onOpenPerson(target, target.section);
    else if (target.kind === "staff") (onOpenStaff ? onOpenStaff(target.name) : onNavigate("Staff"));
    else if (target.kind === "site") onOpenHouse(target.siteId);
    else if (target.kind === "controlled_count") {
      if (onOpenControlledCounts) onOpenControlledCounts(target.siteId);
      else onNavigate("Controlled counts");
    } else onNavigate(target.page);
  };
  const openItem = (item: WorkItem) => drill(item.drill);
  const openPerson = (row: PersonRow) => {
    if (row.kind === "house" && row.top.siteId) onOpenHouse(row.top.siteId);
    else drill(row.top.drill);
  };
  const loading = data.loading;
  const groups = showManagers
    ? managerGroups({ sites: focusSites, staff: staffRows, items: filtered, people: data.people, readinessOf: data.readinessOf, houseStaffIds: workspace?.houseStaffIds })
    : [];
  const houseNoun = `${sites.length} house${sites.length === 1 ? "" : "s"}`;

  return (
    <div className="role-dashboard">
      <div className="dashboard-heading">
        <div className="heading-row">
          <h1>Dashboard</h1>
        </div>
        <p className="role-dashboard-lede">{LEDE[kind]}</p>
        <p className="role-dashboard-scope">
          {kind === "administrator"
            ? `Agency-wide · ${houseNoun}`
            : kind === "program_manager"
              ? scope.supervised
                ? `The houses of the house managers you supervise · ${houseNoun}`
                : `No house manager lists you as supervisor yet, so every house in your access shows · ${houseNoun}`
              : `Your ${houseNoun}`}
          {` · ${data.people.length} Individual${data.people.length === 1 ? "" : "s"}`}
          {ROLE_TYPES[kind].includes("training")
            ? ` · ${data.staff.filter((s) => s.siteId && sites.some((x) => x.id === s.siteId)).length} staff`
            : ""}
        </p>
      </div>

      <FilterBar
        filters={filters}
        onChange={setFilters}
        houses={sites}
        managers={managers}
        people={personChoices}
        types={ROLE_TYPES[kind]}
        shown={loading ? null : counts.open}
      />

      {data.failed.length > 0 && (
        <p className="dash-failed" role="alert">
          <CircleAlert size={16} aria-hidden="true" /> Could not load: {data.failed.join(", ")}. Those items are left
          out below — this is not an all-clear.
        </p>
      )}

      <KpiRow
        counts={counts}
        people={people.filter((p) => p.overdue + p.dueSoon > 0).length}
        loading={loading}
        onPick={pickStatuses}
        onPeople={() => document.getElementById("dash-people")?.scrollIntoView({ behavior: "smooth", block: "start" })}
      />

      <ComplianceScoresPanel
        sites={sites}
        focusSiteIds={focusSites.map((s) => s.id)}
        person={filters}
        onFocusHouse={(siteId) =>
          setFilters({ ...filters, houseId: siteId, person: "", individualId: null, staffId: null, ...(siteId ? {} : { managerId: null }) })
        }
        onFocusPerson={(p) => setFilters({ ...filters, person: p?.label ?? "", individualId: p?.id ?? null, staffId: null })}
        onOpenHouse={onOpenHouse}
        onOpenPerson={onOpenPerson}
        team={{ bySite: data.teamBySite, state: data.teamState }}
      />

      {showManagers && (
        <ManagerGroups
          groups={groups}
          loading={loading}
          onOpenHouse={onOpenHouse}
          onFocusManager={(id) => setFilters({ ...filters, managerId: id, houseId: null })}
          onFocusHouse={(siteId) => setFilters({ ...filters, houseId: siteId })}
        />
      )}
      {kind === "house_manager" && (
        <HouseRoster
          title="Your houses at a glance"
          description="Every Individual at your houses with their indicator. Open a house for its full page."
          sites={focusSites}
          people={data.people}
          insights={rosterInsights({
            people: data.people,
            sites: focusSites,
            requirements: [...register, ...(consentScore.kind === "ready" ? consentScore.items : [])],
            planStacks: workspace.planStacks,
            loading: consentScore.kind === "unknown",
          })}
          onOpenHouse={onOpenHouse}
          onOpenPerson={onOpenPerson}
        />
      )}

      <div className="dash-chart-grid">
        <section className="panel dash-chart" aria-labelledby="dash-mix-title">
          <div className="panel-heading">
            <div>
              <h2 id="dash-mix-title">Status mix</h2>
              <p>Every item in this view. Tap a status to list it.</p>
            </div>
          </div>
          {loading ? <ChartLoading /> : counts.total ? <StatusDonut counts={counts} onPick={pickStatuses} /> : <NothingHere />}
        </section>
        <section className="panel dash-chart" aria-labelledby="dash-timeline-title">
          <div className="panel-heading">
            <div>
              <h2 id="dash-timeline-title">When it falls due</h2>
              <p>Open work by due date. Tap a row to list it.</p>
            </div>
          </div>
          {loading ? (
            <ChartLoading />
          ) : (
            <DueSummary
              buckets={timeline}
              onPick={(bucket) => {
                setFilters({ ...filters, ...timelineDrill(bucket) });
                scrollToLists();
              }}
            />
          )}
        </section>
        <section className="panel dash-chart dash-chart-wide" aria-labelledby="dash-houses-title">
          <div className="panel-heading">
            <div>
              <h2 id="dash-houses-title">Houses compared</h2>
              <p>Worst first. Tap a house to narrow the dashboard; the arrow opens the house.</p>
            </div>
          </div>
          {loading ? (
            <ChartLoading />
          ) : (
            <HouseBars
              rows={houseRows.filter((r) => focusSites.some((s) => s.id === r.siteId))}
              onPickHouse={(siteId) => setFilters({ ...filters, houseId: siteId })}
              onOpenHouse={onOpenHouse}
            />
          )}
        </section>
        <section className="panel dash-chart" aria-labelledby="dash-types-title">
          <div className="panel-heading">
            <div>
              <h2 id="dash-types-title">Open work by type</h2>
              <p>Largest first. Tap a type to list it.</p>
            </div>
          </div>
          {loading ? (
            <ChartLoading />
          ) : (
            <TypeBars
              rows={typeRows}
              onPick={(type) => {
                setFilters({ ...filters, types: [type] });
                scrollToLists();
              }}
            />
          )}
        </section>
        {!loading && trend && (
          <section className="panel dash-chart" aria-labelledby="dash-trend-title">
            <div className="panel-heading">
              <div>
                <h2 id="dash-trend-title">Completed per week</h2>
                <p>Requirements completed in the last 8 weeks, from the register's completion dates.</p>
              </div>
            </div>
            <TrendColumns series={trend} onOpen={() => onNavigate("Requirements", "Compliant")} />
          </section>
        )}
      </div>

      <div className="dash-list-grid" id="dash-lists">
        <WorkList
          id="dash-overdue"
          title="Overdue or missing"
          description="Oldest first — who is missing what, by name."
          items={lists.overdue}
          individuals={inView}
          today={today}
          loading={loading}
          emptyText="Nothing overdue or missing in this view."
          onOpen={openItem}
        />
        <WorkList
          id="dash-duesoon"
          title="Due soon"
          description="Soonest first."
          items={lists.dueSoon}
          individuals={inView}
          today={today}
          loading={loading}
          emptyText="Nothing due soon in this view."
          onOpen={openItem}
        />
        <WorkList
          id="dash-upcoming"
          title="Coming up"
          description="Scheduled later, soonest first."
          items={lists.upcoming}
          individuals={inView}
          today={today}
          loading={loading}
          emptyText="Nothing scheduled later in this view."
          onOpen={openItem}
        />
        <PeopleList
          rows={people}
          individuals={inView}
          loading={loading}
          onOpen={openPerson}
          onFocus={({ label, individualId, staffId }) => {
            // The Person box then says the same as when a staff member is picked there.
            const picked = staffId && personChoices.find((p) => p.kind === "staff" && p.id === staffId);
            setFilters({ ...filters, person: picked ? picked.label : label, individualId, staffId });
            scrollToLists();
          }}
        />
      </div>

      <HouseManagerHome
        sites={focusSites}
        onNavigate={(page) => onNavigate(page)}
        onOpenHouses={(houses) => (houses.length === 1 ? onOpenHouse(houses[0].id) : onNavigate("Sites & programs"))}
      />
      <NurseHome
        sites={focusSites}
        onNavigate={(page) => onNavigate(page)}
        onOpenHouses={(houses) => (houses.length === 1 ? onOpenHouse(houses[0].id) : onNavigate("Sites & programs"))}
        onOpenPerson={onOpenPerson}
      />
    </div>
  );
}

function ChartLoading() {
  return (
    <p className="dash-empty" role="status">
      Loading — no chart until every source has loaded.
    </p>
  );
}

function NothingHere() {
  return <p className="dash-empty">Nothing in this view. Clear a filter to widen it.</p>;
}
