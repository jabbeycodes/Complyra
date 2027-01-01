import { Search } from "lucide-react";
import Disclosure from "../../components/Disclosure";
import { GER_EVENT_TYPES, GER_SEVERITIES, type GerReport } from "../../data/ger";
import { gerFiltersActive, gerPeople, NO_GER_FILTERS, type GerFilters, type GerNameOf } from "./gerFilters";
import "./gerFilters.css";
import { personLabel, type LabelPerson } from "../../components/personLabel";

/** T796: the search field and filters above a home's event reports, desktop and phone. */
export default function GerReportFilters({
  reports,
  shown,
  filters,
  onChange,
  nameOf,
  personOf,
}: {
  /** Every report loaded for this home, before filtering. */
  reports: readonly GerReport[];
  /** How many the list shows now. */
  shown: number;
  filters: GerFilters;
  onChange: (next: GerFilters) => void;
  nameOf: GerNameOf;
  /** The Individual behind an ID, to tell apart two who share a name. */
  personOf: (individualId: string) => LabelPerson | undefined;
}) {
  const set = (patch: Partial<GerFilters>) => onChange({ ...filters, ...patch });
  const picked = [filters.individualId, filters.eventType, filters.severity, filters.from, filters.to].filter(Boolean).length;
  const people = gerPeople(reports, nameOf).map((person) => ({ ...personOf(person.id), ...person }));
  return (
    <div className="ger-find" role="search" aria-label="Event reports">
      <label className="ger-find-search">
        <Search size={18} aria-hidden="true" />
        <input
          type="search"
          aria-label="Search event reports"
          placeholder="Search person, event, place or words"
          value={filters.query}
          onChange={(event) => set({ query: event.target.value })}
        />
      </label>
      <Disclosure className="ger-find-more" label="Filters" summary={picked ? `${picked} active` : "Person · Type · Severity · Dates"}>
        <div className="ger-find-fields">
          <label>
            Individual
            <select aria-label="Individual" value={filters.individualId} onChange={(event) => set({ individualId: event.target.value })}>
              <option value="">All Individuals</option>
              {people.map((person) => (
                <option key={person.id} value={person.id}>{personLabel(person, people)}</option>
              ))}
            </select>
          </label>
          <label>
            Event type
            <select aria-label="Event type" value={filters.eventType} onChange={(event) => set({ eventType: event.target.value as GerFilters["eventType"] })}>
              <option value="">All types</option>
              {GER_EVENT_TYPES.map((type) => <option key={type}>{type}</option>)}
            </select>
          </label>
          <label>
            Severity
            <select aria-label="Severity" value={filters.severity} onChange={(event) => set({ severity: event.target.value as GerFilters["severity"] })}>
              <option value="">All severities</option>
              {GER_SEVERITIES.map((severity) => <option key={severity}>{severity}</option>)}
            </select>
          </label>
          <label>
            From
            <input type="date" aria-label="From event date" value={filters.from} onChange={(event) => set({ from: event.target.value })} />
          </label>
          <label>
            To
            <input type="date" aria-label="To event date" value={filters.to} onChange={(event) => set({ to: event.target.value })} />
          </label>
        </div>
      </Disclosure>
      {gerFiltersActive(filters) && (
        <div className="ger-find-result">
          <span role="status">{`${shown} of ${reports.length} ${reports.length === 1 ? "report" : "reports"}`}</span>
          <button type="button" className="button" onClick={() => onChange(NO_GER_FILTERS)}>Clear filters</button>
        </div>
      )}
    </div>
  );
}
