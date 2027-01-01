/**
 * DashboardParts — the filter bar, KPI tiles, named worklists, the people
 * ranking and the program manager's house-manager groups.
 *
 * Filters follow the house filter standard: instant (no Apply), every
 * active filter visible, a live count, and one Clear that resets all.
 * Every row and tile is a ≥48px button that drills into the real record
 * or narrows the worklist below.
 */
import { useState } from "react";
import {
  ArrowRight,
  Building2,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock3,
  CalendarClock,
  RotateCcw,
  Search,
  UserRound,
  Users,
} from "lucide-react";
import {
  TIME_WINDOW_LABELS,
  filtersActive,
  type DashboardFilterState,
  type PersonRow,
  type StatusCounts,
  type TimeWindow,
} from "./dashboardFilters";
import { StackBar, countsLine } from "./DashboardCharts";
import { personLabel, type LabelPerson } from "../../components/personLabel";
import {
  WORK_STATUS_LABELS,
  WORK_TYPE_LABELS,
  type WorkItem,
  type WorkStatus,
  type WorkSubject,
  type WorkType,
} from "./workItems";
import { formatIsoDate } from "../roleHome/roleHome";
import { SuggestionInput } from "../../components/SuggestionInput";
import { pickedPerson, type PersonChoice } from "../../components/personLabel";

const STATUS_ICON: Record<WorkStatus, typeof CircleAlert> = {
  overdue: CircleAlert,
  missing: CircleAlert,
  dueSoon: Clock3,
  upcoming: CalendarClock,
  complete: CircleCheck,
};

export function StatusTag({ status }: { status: WorkStatus }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className={`work-status work-status-${status}`}>
      <Icon size={13} aria-hidden="true" /> {WORK_STATUS_LABELS[status]}
    </span>
  );
}

// ───────────────────────────── Filters ─────────────────────────────

export function FilterBar({
  filters,
  onChange,
  houses,
  managers,
  people,
  types,
  shown,
}: {
  filters: DashboardFilterState;
  onChange: (next: DashboardFilterState) => void;
  houses: { id: string; name: string }[];
  /** Program manager / administrator: filter by house manager. */
  managers?: { id: string; name: string }[];
  /** Who the Person box offers. */
  people: (PersonChoice & { kind: "individual" | "staff" })[];
  types: WorkType[];
  /** Live count of open items the lists show; null while sources load (no figure). */
  shown: number | null;
}) {
  const set = (patch: Partial<DashboardFilterState>) => onChange({ ...filters, ...patch });
  const toggle = <T,>(list: T[], value: T) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  const active = filtersActive(filters);
  return (
    <section className="panel dash-filters" aria-label="Filters">
      <div className="dash-filter-row">
        {houses.length > 1 && (
          <label className="select-shell dash-filter-select">
            <Building2 size={16} aria-hidden="true" />
            <select
              aria-label="Filter by house"
              value={filters.houseId ?? ""}
              onChange={(e) => set({ houseId: e.target.value || null })}
            >
              <option value="">All houses ({houses.length})</option>
              {houses.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name}
                </option>
              ))}
            </select>
          </label>
        )}
        {managers && managers.length > 0 && (
          <label className="select-shell dash-filter-select">
            <Users size={16} aria-hidden="true" />
            <select
              aria-label="Filter by house manager"
              value={filters.managerId ?? ""}
              onChange={(e) => set({ managerId: e.target.value || null })}
            >
              <option value="">All house managers</option>
              {managers.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="dash-filter-search">
          <Search size={16} aria-hidden="true" />
          <SuggestionInput
            type="search"
            ariaLabel="Filter by person"
            placeholder="Person"
            autoComplete="off"
            value={filters.person}
            onChange={(next) => {
              const { text, id } = pickedPerson(people, next);
              const kind = people.find((p) => p.id === id)?.kind;
              set({
                person: text,
                individualId: kind === "individual" ? id : null,
                staffId: kind === "staff" ? id : null,
              });
            }}
            suggestions={people.map((p) => p.label)}
          />
        </label>
        <label className="select-shell dash-filter-select">
          <CalendarClock size={16} aria-hidden="true" />
          <select
            aria-label="Time window"
            value={filters.window}
            onChange={(e) => set({ window: e.target.value as TimeWindow })}
          >
            {(Object.keys(TIME_WINDOW_LABELS) as TimeWindow[]).map((w) => (
              <option key={w} value={w}>
                {TIME_WINDOW_LABELS[w]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="dash-chip-row" role="group" aria-label="Filter by status">
        {(["overdue", "missing", "dueSoon", "upcoming", "complete"] as WorkStatus[]).map((s) => (
          <button
            key={s}
            type="button"
            className="dash-chip"
            aria-pressed={filters.statuses.includes(s)}
            onClick={() => set({ statuses: toggle(filters.statuses, s) })}
          >
            {WORK_STATUS_LABELS[s]}
          </button>
        ))}
      </div>
      <div className="dash-chip-row" role="group" aria-label="Filter by item type">
        {types.map((t) => (
          <button
            key={t}
            type="button"
            className="dash-chip"
            aria-pressed={filters.types.includes(t)}
            onClick={() => set({ types: toggle(filters.types, t) })}
          >
            {WORK_TYPE_LABELS[t]}
          </button>
        ))}
      </div>
      <div className="dash-filter-foot">
        <p aria-live="polite">
          {shown === null
            ? active
              ? `${active} filter${active === 1 ? "" : "s"} on · loading — counts appear once every source is in`
              : "Loading — counts appear once every source is in"
            : active
              ? `${active} filter${active === 1 ? "" : "s"} on · ${shown} open item${shown === 1 ? "" : "s"} shown`
              : `${shown} open item${shown === 1 ? "" : "s"} across your caseload`}
        </p>
        <button
          type="button"
          className="button dash-clear"
          disabled={!active}
          onClick={() =>
            onChange({ houseId: null, managerId: null, person: "", individualId: null, staffId: null, types: [], statuses: [], window: "any" })
          }
        >
          <RotateCcw size={15} aria-hidden="true" /> Clear filters
        </button>
      </div>
    </section>
  );
}

// ───────────────────────────── KPI tiles ─────────────────────────────

export function KpiRow({
  counts,
  people,
  loading,
  onPick,
  onPeople,
}: {
  counts: StatusCounts;
  people: number;
  loading: boolean;
  onPick: (statuses: WorkStatus[]) => void;
  onPeople: () => void;
}) {
  const tiles: { label: string; value: number; statuses: WorkStatus[] | null; icon: typeof CircleAlert; tone: string; foot: string }[] = [
    { label: "Overdue", value: counts.overdue, statuses: ["overdue"], icon: CircleAlert, tone: "attention", foot: "Past due or expired" },
    { label: "Missing", value: counts.missing, statuses: ["missing"], icon: CircleAlert, tone: "attention", foot: "No record on file" },
    { label: "Due soon", value: counts.dueSoon, statuses: ["dueSoon"], icon: Clock3, tone: "dueSoon", foot: "Inside the due window" },
    { label: "Coming up", value: counts.upcoming, statuses: ["upcoming"], icon: CalendarClock, tone: "upcoming", foot: "Scheduled later" },
    { label: "People to follow up", value: people, statuses: null, icon: UserRound, tone: "attention", foot: "With overdue or due-soon work" },
  ];
  return (
    <div className="dash-kpis">
      {tiles.map((t) => (
        <button
          key={t.label}
          type="button"
          className={`dash-kpi tone-${t.tone}`}
          onClick={() => (t.statuses ? onPick(t.statuses) : onPeople())}
          aria-label={loading ? `${t.label}: loading` : `${t.label}: ${t.value}. Show the list`}
        >
          <span className="dash-kpi-label">
            <t.icon size={15} aria-hidden="true" /> {t.label}
          </span>
          <strong className="dash-kpi-value">{loading ? "—" : t.value}</strong>
          <small>{loading ? "Loading — no figure yet" : t.foot}</small>
        </button>
      ))}
    </div>
  );
}

// ───────────────────────────── Named lists ─────────────────────────────

const LIST_PREVIEW = 8;

function whenText(item: WorkItem, today: string): string {
  if (!item.dueOn) return item.siteName;
  const date = formatIsoDate(item.dueOn);
  if (item.status === "overdue") return `${item.siteName} · due ${date}`;
  if (item.dueOn === today) return `${item.siteName} · due today`;
  return `${item.siteName} · ${item.status === "complete" ? "" : "due "}${date}`;
}

const SUBJECT_KIND: Record<WorkItem["subject"]["kind"], string> = {
  individual: "Individual",
  staff: "Staff",
  house: "House",
};

/** Who a row is about. An Individual who shares a name with another in view carries their birth date. */
function subjectLabel(subject: WorkSubject, individuals: readonly LabelPerson[]): string {
  const person = subject.kind === "individual" ? individuals.find((p) => p.id === subject.id) : undefined;
  return person ? personLabel(person, individuals) : subject.name;
}

export function WorkList({
  id,
  title,
  description,
  items,
  individuals,
  today,
  loading,
  emptyText,
  onOpen,
}: {
  id: string;
  title: string;
  description: string;
  items: WorkItem[];
  /** The Individuals in view. */
  individuals: readonly LabelPerson[];
  today: string;
  loading: boolean;
  emptyText: string;
  onOpen: (item: WorkItem) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, LIST_PREVIEW);
  return (
    <section className="panel dash-list" aria-labelledby={`${id}-title`} id={id}>
      <div className="panel-heading">
        <div>
          <h2 id={`${id}-title`}>
            {title} {!loading && <span className="count-pill">{items.length}</span>}
          </h2>
          <p>{description}</p>
        </div>
      </div>
      {loading ? (
        <p className="dash-empty" role="status">
          Loading — the list appears once every source has loaded.
        </p>
      ) : items.length === 0 ? (
        <p className="dash-empty">{emptyText}</p>
      ) : (
        <ul className="dash-rows">
          {shown.map((item) => (
            <li key={item.id}>
              <button type="button" className="dash-row" onClick={() => onOpen(item)}>
                <span className="dash-row-main">
                  <strong>{subjectLabel(item.subject, individuals)}</strong>
                  <span className="dash-row-title">{item.title}</span>
                  <small>
                    {SUBJECT_KIND[item.subject.kind]} · {WORK_TYPE_LABELS[item.type]} · {whenText(item, today)}
                  </small>
                  {item.detail && <small className="dash-row-detail">{item.detail}</small>}
                </span>
                <StatusTag status={item.status} />
                <ChevronRight size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && items.length > LIST_PREVIEW && (
        <button type="button" className="text-button dash-show-all" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${items.length}`} <ArrowRight size={14} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

export function PeopleList({
  rows,
  individuals,
  loading,
  onOpen,
  onFocus,
}: {
  rows: PersonRow[];
  /** The Individuals in view. */
  individuals: readonly LabelPerson[];
  loading: boolean;
  onOpen: (row: PersonRow) => void;
  /** Narrow to this row: an Individual or staff member by ID, a house by name. */
  onFocus: (person: { label: string; individualId: string | null; staffId: string | null }) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = (all ? rows : rows.slice(0, LIST_PREVIEW)).map((row) => ({
    row,
    label: subjectLabel(row.top.subject, individuals),
    individualId: row.kind === "individual" ? row.top.subject.id : null,
    staffId: row.kind === "staff" ? row.top.subject.id : null,
  }));
  return (
    <section className="panel dash-list" aria-labelledby="dash-people-title" id="dash-people">
      <div className="panel-heading">
        <div>
          <h2 id="dash-people-title">
            People to follow up {!loading && <span className="count-pill">{rows.length}</span>}
          </h2>
          <p>Individuals, staff and houses ranked by overdue, then due-soon work.</p>
        </div>
      </div>
      {loading ? (
        <p className="dash-empty" role="status">
          Loading — the list appears once every source has loaded.
        </p>
      ) : rows.length === 0 ? (
        <p className="dash-empty">No one has open work in this view.</p>
      ) : (
        <ul className="dash-rows">
          {shown.map(({ row, label, individualId, staffId }) => (
            <li key={row.key} className="dash-person">
              <button type="button" className="dash-row" onClick={() => onOpen(row)}>
                <span className="dash-row-main">
                  <strong>{label}</strong>
                  <small>
                    {SUBJECT_KIND[row.kind]} · {row.siteName} · next: {row.top.title}
                  </small>
                </span>
                <span className="dash-person-counts">
                  {row.overdue > 0 && (
                    <span className="work-status work-status-overdue">
                      <CircleAlert size={13} aria-hidden="true" /> {row.overdue} overdue
                    </span>
                  )}
                  {row.dueSoon > 0 && (
                    <span className="work-status work-status-dueSoon">
                      <Clock3 size={13} aria-hidden="true" /> {row.dueSoon} due soon
                    </span>
                  )}
                  {row.upcoming > 0 && (
                    <span className="work-status work-status-upcoming">
                      <CalendarClock size={13} aria-hidden="true" /> {row.upcoming} coming up
                    </span>
                  )}
                </span>
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="text-button dash-person-focus"
                onClick={() => onFocus({ label, individualId, staffId })}
                aria-label={label === row.name ? `Show only ${row.name}'s items` : `Show only items for ${label}`}
              >
                Show items
              </button>
            </li>
          ))}
        </ul>
      )}
      {!loading && rows.length > LIST_PREVIEW && (
        <button type="button" className="text-button dash-show-all" onClick={() => setAll(!all)} aria-expanded={all}>
          {all ? "Show fewer" : `Show all ${rows.length}`} <ArrowRight size={14} aria-hidden="true" />
        </button>
      )}
    </section>
  );
}

// ───────────────────────── House managers (PM / admin) ─────────────────────────

export interface ManagerGroup {
  /** House manager's user id, or null for houses with no manager on record. */
  id: string | null;
  name: string;
  readiness: string | null;
  houses: { siteId: string; name: string; counts: StatusCounts; individuals: number; staff: number }[];
}

export function ManagerGroups({
  groups,
  loading,
  onOpenHouse,
  onFocusManager,
  onFocusHouse,
}: {
  groups: ManagerGroup[];
  loading: boolean;
  onOpenHouse: (siteId: string) => void;
  onFocusManager: (id: string) => void;
  onFocusHouse: (siteId: string) => void;
}) {
  const scale = Math.max(1, ...groups.flatMap((g) => g.houses.map((h) => h.counts.total)));
  return (
    <section className="panel dash-managers" aria-labelledby="dash-managers-title">
      <div className="panel-heading">
        <div>
          <h2 id="dash-managers-title">House managers and their houses</h2>
          <p>Each manager's houses with their open work. Open a house, or narrow the dashboard to one manager.</p>
        </div>
      </div>
      <ul className="dash-manager-grid">
        {groups.map((g) => {
          const total = g.houses.reduce(
            (t, h) => ({ attention: t.attention + h.counts.overdue + h.counts.missing, dueSoon: t.dueSoon + h.counts.dueSoon }),
            { attention: 0, dueSoon: 0 },
          );
          return (
            <li key={g.id ?? "none"} className="dash-manager-card">
              <div className="dash-manager-head">
                <span className="house-roster-icon" aria-hidden="true">
                  <UserRound size={18} />
                </span>
                <span className="dash-manager-name">
                  <strong>{g.name}</strong>
                  <small>
                    {g.houses.length} house{g.houses.length === 1 ? "" : "s"}
                    {g.readiness ? ` · ${g.readiness}` : ""}
                    {loading ? "" : ` · ${total.attention} overdue or missing · ${total.dueSoon} due soon`}
                  </small>
                </span>
                {g.id && (
                  <button type="button" className="text-button" onClick={() => onFocusManager(g.id as string)}>
                    Focus
                  </button>
                )}
              </div>
              <ul className="dash-manager-houses">
                {g.houses.map((h) => (
                  <li key={h.siteId}>
                    <button type="button" className="dash-manager-house" onClick={() => onFocusHouse(h.siteId)} aria-label={`Show only ${h.name}`}>
                      <span className="dash-house-name">
                        <Building2 size={14} aria-hidden="true" /> {h.name}
                      </span>
                      {!loading && <StackBar counts={h.counts} scale={scale} />}
                      <small>
                        {h.individuals} Individual{h.individuals === 1 ? "" : "s"} · {h.staff} staff
                        {loading ? " · loading…" : ` · ${countsLine(h.counts)}`}
                      </small>
                    </button>
                    <button type="button" className="dash-icon-button" onClick={() => onOpenHouse(h.siteId)} aria-label={`Open ${h.name}`}>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
