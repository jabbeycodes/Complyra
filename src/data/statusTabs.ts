/**
 * The Requirements status tabs: the page's one status control. They
 * replaced a tab row plus a status dropdown that filtered the same list
 * (page audit, 2026-12-01). Every requirement status has a tab; Expired
 * sits under Overdue, the way the list has always counted it.
 */
export const REQUIREMENT_STATUS_TABS = [
  "Overdue",
  "Due soon",
  "Upcoming",
  "Pending review",
  "Compliant",
] as const;

export function matchesStatusTab(itemStatus: string, tab: string): boolean {
  return itemStatus === tab || (tab === "Overdue" && itemStatus === "Expired");
}
