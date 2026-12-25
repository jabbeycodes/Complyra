/**
 * dashboardScope.ts — which houses each role dashboard covers. Built on
 * the existing access model only (sitesVisibleTo); a dashboard may narrow
 * a role's caseload, never widen it.
 *
 *  - Administrator: every visible house (the agency).
 *  - Program manager: the houses of the house managers they supervise
 *    (profiles.supervisor_id). When no house manager names them as
 *    supervisor, the PM's agency-wide access applies and every house
 *    shows — the page says so rather than showing nothing.
 *  - House manager / nurse: their visible houses (membership home plus
 *    active assignments).
 */
import { staffAtHouse } from "../../data/individualTransfer";
import type { StatusCounts } from "./dashboardFilters";
import { statusCounts } from "./dashboardFilters";
import type { WorkItem } from "./workItems";
import type { ManagerGroup } from "./DashboardParts";

export interface ScopeStaff {
  id: string;
  name: string;
  siteId: string | null;
  roleKey: string;
  supervisorId?: string | null;
}

export interface ScopeSite {
  id: string;
  name: string;
  manager?: string;
}

/** House managers and the houses each one runs. */
export function houseManagerHouses(
  sites: ScopeSite[],
  staff: ScopeStaff[],
): Map<string, { manager: ScopeStaff; siteIds: Set<string> }> {
  const map = new Map<string, { manager: ScopeStaff; siteIds: Set<string> }>();
  for (const member of staff) {
    if (member.roleKey !== "house_manager") continue;
    const siteIds = new Set<string>();
    for (const site of sites) {
      if (site.id === member.siteId || (site.manager && site.manager === member.name)) siteIds.add(site.id);
    }
    map.set(member.id, { manager: member, siteIds });
  }
  return map;
}

export function programManagerScope<T extends ScopeSite>(
  viewerId: string,
  sites: T[],
  staff: ScopeStaff[],
): { sites: T[]; supervised: boolean } {
  const managers = [...houseManagerHouses(sites, staff).values()].filter(
    (m) => m.manager.supervisorId === viewerId,
  );
  if (!managers.length) return { sites, supervised: false };
  const ids = new Set(managers.flatMap((m) => [...m.siteIds]));
  return { sites: sites.filter((s) => ids.has(s.id)), supervised: true };
}

/** Groups for the PM / administrator "House managers and their houses" view. */
export function managerGroups(input: {
  sites: ScopeSite[];
  staff: ScopeStaff[];
  items: WorkItem[];
  people: { siteId: string }[];
  readinessOf: (userId: string) => string | null;
  /** T773: who works at each house (WorkspaceView.houseStaffIds). */
  houseStaffIds?: Record<string, string[]>;
}): ManagerGroup[] {
  const { sites, staff, items, people } = input;
  const managers = houseManagerHouses(sites, staff);
  const houseRow = (site: ScopeSite) => ({
    siteId: site.id,
    name: site.name,
    counts: statusCounts(items.filter((i) => i.siteId === site.id)) as StatusCounts,
    individuals: people.filter((p) => p.siteId === site.id).length,
    staff: staffAtHouse(staff, site.id, input.houseStaffIds).length,
  });
  const covered = new Set<string>();
  const groups: ManagerGroup[] = [];
  for (const { manager, siteIds } of [...managers.values()].sort((a, b) => a.manager.name.localeCompare(b.manager.name))) {
    const houses = sites.filter((s) => siteIds.has(s.id));
    if (!houses.length) continue;
    houses.forEach((h) => covered.add(h.id));
    groups.push({ id: manager.id, name: manager.name, readiness: input.readinessOf(manager.id), houses: houses.map(houseRow) });
  }
  const orphans = sites.filter((s) => !covered.has(s.id));
  if (orphans.length) {
    groups.push({ id: null, name: "No house manager on record", readiness: null, houses: orphans.map(houseRow) });
  }
  return groups;
}
