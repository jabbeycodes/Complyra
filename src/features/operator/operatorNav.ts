/**
 * What a Complyrer operator (platform owner) sees. The operator runs the
 * platform rather than a home, so care pages are not offered. This shapes
 * navigation only: database access is decided by RLS.
 */
import type { PendingAgency } from "../../data/types";

export const OPERATOR_NAV = [
  { title: "Platform", pages: ["Platform", "Agencies", "AI settings"] },
  { title: "Complyrer team", pages: ["Staff", "Roles & access", "Activity log"] },
] as const;

export const OPERATOR_PAGES: readonly string[] = [
  ...OPERATOR_NAV.flatMap((group) => [...group.pages]),
  "Settings",
  "Help",
];

/** Phone bar, in order. More opens the rest of the navigation. */
export const OPERATOR_TABS = ["Platform", "Agencies", "Settings", "More"] as const;
export type OperatorTab = (typeof OPERATOR_TABS)[number];

export function operatorTab(page: string): OperatorTab {
  return (OPERATOR_TABS as readonly string[]).includes(page) ? (page as OperatorTab) : "More";
}

export type AgencyFilter = "all" | PendingAgency["status"];

export function agencyCounts(agencies: PendingAgency[]) {
  const count = (status: PendingAgency["status"]) => agencies.filter((a) => a.status === status).length;
  return { active: count("active"), pending: count("pending"), rejected: count("rejected"), total: agencies.length };
}

export function filterAgencies(agencies: PendingAgency[], query: string, status: AgencyFilter) {
  const q = query.trim().toLowerCase();
  return agencies.filter(
    (a) =>
      (status === "all" || a.status === status) &&
      (!q || a.name.toLowerCase().includes(q) || a.agencyCode.toLowerCase().includes(q)),
  );
}
