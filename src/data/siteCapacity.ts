import { normalizeAgencyCode } from "./agencyCode";
import { hasPermission } from "./permissions";
import type { SessionUser } from "./types";

/** Production agencies: hard max Individuals living at one program site. */
export const PRODUCTION_SITE_INDIVIDUAL_CAP = 3;

/** Evergreen demo houses: hard max 2 per site so the 2×2 roster stays honest. */
export const DEMO_SITE_INDIVIDUAL_CAP = 2;

/** Seeded preview agency. Any other provider code uses the production cap. */
export const DEMO_SITE_CAPACITY_AGENCY_CODE = "EVERGREEN-MO";

export function isDemoAgencyCode(agencyCode: string) {
  return normalizeAgencyCode(agencyCode) === DEMO_SITE_CAPACITY_AGENCY_CODE;
}

export function siteIndividualCap(agencyCode: string) {
  return isDemoAgencyCode(agencyCode)
    ? DEMO_SITE_INDIVIDUAL_CAP
    : PRODUCTION_SITE_INDIVIDUAL_CAP;
}

export function countIndividualsAtSite<T extends { siteId?: string | null; status?: string | null }>(
  people: T[],
  siteId: string,
) {
  // T456: a discharged person keeps their last house as history but holds
  // no seat (mirrors private.site_active_people).
  return people.filter((person) => person.siteId === siteId && person.status !== "discharged").length;
}

/* ------------------------------------------------------------------ */
/* Site placement counts (T179)                                        */
/* ------------------------------------------------------------------ */

/**
 * Whether this viewer can read Individual records at all. The hosted
 * workspace loader returns NO individuals without `individuals.view`
 * (and the individuals RLS policy, private.can_read_individual, requires
 * the same permission), so for such a viewer an empty list is "not in
 * your access" — never "0 Individuals" or "No one is placed here".
 */
export function canReadPlacements(
  session: Pick<SessionUser, "permissions" | "role"> | null | undefined,
): boolean {
  return Boolean(session && hasPermission(session, "individuals.view"));
}

/**
 * Individuals placed at ANY of these sites (the Sites list summary).
 * Same placement rule as `individualsAtSite` (data/dashboard.ts) — the
 * siteId is the source of truth, the name only for rows without one — so
 * the summary always equals the sum of the site cards and the People list.
 */
export function placementsAtSites<T extends { site?: string; siteId?: string | null }>(
  people: T[],
  sites: Array<{ id: string; name: string }>,
): T[] {
  const ids = new Set(sites.map((s) => s.id));
  const names = new Set(sites.map((s) => s.name));
  return people.filter((person) =>
    person.siteId ? ids.has(person.siteId) : names.has(person.site ?? ""),
  );
}

/**
 * D68 retest: the Individuals a viewer's people views show — the placements
 * at their visible houses (placementsAtSites) PLUS anyone they read through
 * a person-level assignment, whose house is deliberately not visible.
 * Order follows `people`.
 */
export function individualsInScope<T extends { id: string; site?: string; siteId?: string | null }>(
  people: T[],
  sites: Array<{ id: string; name: string }>,
  assignedIndividualIds: readonly string[] = [],
): T[] {
  const placed = new Set(placementsAtSites(people, sites).map((person) => person.id));
  const assigned = new Set(assignedIndividualIds);
  return people.filter((person) => placed.has(person.id) || assigned.has(person.id));
}

/** Words for a placement count the viewer cannot read. */
export const PLACEMENTS_NOT_IN_ACCESS = "Individuals not in your access";

/** "3 individuals", or the not-in-access words. */
export function placementCountLabel(count: number, readable: boolean): string {
  if (!readable) return PLACEMENTS_NOT_IN_ACCESS;
  return `${count} individual${count === 1 ? "" : "s"}`;
}

export function siteAtCapacityMessage(currentCount: number, cap: number) {
  return `This site already has ${currentCount} Individuals (max ${cap}).`;
}

/**
 * Block Intake / add / reassign onto a site that is already at cap.
 * Display on the Sites list uses the same numbers; enforcement stays with #57.
 */
export function assertSiteHasCapacity(input: {
  siteName: string;
  agencyCode: string;
  currentCount: number;
  adding?: number;
}) {
  const cap = siteIndividualCap(input.agencyCode);
  const next = input.currentCount + (input.adding ?? 1);
  if (next <= cap) return;
  throw new Error(siteAtCapacityMessage(input.currentCount, cap));
}

export function siteCapacityLabel(currentCount: number, cap: number, readable = true) {
  if (!readable) return `${PLACEMENTS_NOT_IN_ACCESS} (max ${cap})`;
  return `${currentCount} of ${cap} Individuals`;
}
