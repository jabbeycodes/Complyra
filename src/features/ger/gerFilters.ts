import {
  deriveGerResolutionDisplay, type GerEventType, type GerReport, type GerSeverity,
} from "../../data/ger";
import { GER_STATUS_LABELS } from "../mobile/fieldLogs";

/**
 * T796: search and filters for a home's event reports, shared by the
 * Reporting tab and the phone. They only narrow the reports the server
 * already gave this reader (a DSP's own, or the home's); nothing is fetched.
 */
export const GER_RESOLUTION_LABELS: Record<string, string> = {
  unaddressed: "Unaddressed",
  in_progress: "In progress",
  overdue: "Overdue",
  resolved: "Resolved",
};

export type GerFilters = {
  query: string;
  individualId: string;
  eventType: GerEventType | "";
  severity: GerSeverity | "";
  from: string;
  to: string;
};

export const NO_GER_FILTERS: GerFilters = {
  query: "", individualId: "", eventType: "", severity: "", from: "", to: "",
};

export const gerFiltersActive = (filters: GerFilters) =>
  Object.values(filters).some((value) => value.trim() !== "");

/** A person's name, or null for someone the reader may not name. */
export type GerNameOf = (individualId: string) => string | null;

const peopleIn = (report: GerReport) => [report.individualId, ...(report.linkedIndividualIds ?? [])];

function searchText(report: GerReport, nameOf: GerNameOf) {
  const day = new Date(`${report.eventDate}T12:00:00`);
  const dates = Number.isNaN(day.getTime())
    ? []
    : (["long", "short"] as const).map((month) => day.toLocaleDateString("en-US", { month, day: "numeric", year: "numeric" }));
  return [
    report.eventType, report.severity, report.location, report.description, report.reporterName,
    GER_STATUS_LABELS[report.status], GER_RESOLUTION_LABELS[deriveGerResolutionDisplay(report)],
    ...peopleIn(report).map(nameOf), report.eventDate, ...dates,
  ].filter(Boolean).join(" ").toLowerCase();
}

/** Filters AND together, and every word typed must be found (as the Documents search does). Order is kept. */
export function filterGerReports(reports: readonly GerReport[], filters: GerFilters, nameOf: GerNameOf): GerReport[] {
  const words = filters.query.toLowerCase().split(/\s+/).filter(Boolean);
  return reports.filter((report) => {
    if (filters.individualId && !peopleIn(report).includes(filters.individualId)) return false;
    if (filters.eventType && report.eventType !== filters.eventType) return false;
    if (filters.severity && report.severity !== filters.severity) return false;
    if (filters.from && report.eventDate < filters.from) return false;
    if (filters.to && report.eventDate > filters.to) return false;
    if (words.length === 0) return true;
    const text = searchText(report, nameOf);
    return words.every((word) => text.includes(word));
  });
}

/** The people these reports are about, by name: only those the reader may name. */
export function gerPeople(reports: readonly GerReport[], nameOf: GerNameOf): { id: string; name: string }[] {
  return [...new Set(reports.flatMap(peopleIn))]
    .flatMap((id) => {
      const name = nameOf(id);
      return name ? [{ id, name }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
