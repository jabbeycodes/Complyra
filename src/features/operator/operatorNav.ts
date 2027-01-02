/**
 * What a Complyrer operator (platform owner) sees. The operator runs the
 * platform rather than a home, so care pages are not offered. This shapes
 * navigation only: database access is decided by RLS.
 */
import type { AgencyKind, OperatorAgency, PendingAgency } from "../../data/types";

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
export type KindFilter = "all" | AgencyKind;

/** The Platform counts are about customers, not the demo or Complyrer itself. */
export const customersOnly = (agencies: OperatorAgency[]) => agencies.filter((a) => a.kind === "customer");

export function agencyCounts(agencies: PendingAgency[]) {
  const count = (status: PendingAgency["status"]) => agencies.filter((a) => a.status === status).length;
  return { active: count("active"), pending: count("pending"), rejected: count("rejected"), suspended: count("suspended"), total: agencies.length };
}

export function filterAgencies(agencies: OperatorAgency[], query: string, status: AgencyFilter, kind: KindFilter = "all") {
  const q = query.trim().toLowerCase();
  return agencies.filter(
    (a) =>
      (status === "all" || a.status === status) &&
      (kind === "all" || a.kind === kind) &&
      (!q || a.name.toLowerCase().includes(q) || a.agencyCode.toLowerCase().includes(q)),
  );
}
