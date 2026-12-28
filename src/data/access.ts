import { canAccessSite } from "./dashboard";
import { hasPermission } from "./permissions";
import { todayStamp } from "./status";
import type { IndividualRecord, SessionUser, StaffAssignment } from "./types";

/**
 * Does an ACTIVE HOUSE assignment place this user at `siteId`?
 * Active = startsOn <= today and (endsOn null or >= today), mirroring
 * the staff_assignments branch of private.can_read_site.
 *
 * D68 retest (access scope): only a HOUSE-level row (no individualId)
 * places someone at a house. A person-level row covers that one
 * Individual (assignmentCoversIndividual) and never the rest of the
 * house — not its roster, its site filter, its group or its delegations.
 * `individuals` is kept for call-site compatibility; it is no longer read.
 */
export function assignmentCoversSite(
  who: Pick<SessionUser, "userId" | "agencyId">,
  siteId: string,
  assignments: StaffAssignment[],
  _individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  return assignments.some((a) => a.agencyId === who.agencyId &&
    a.userId === who.userId &&
    !a.individualId &&
    a.startsOn <= today &&
    (!a.endsOn || a.endsOn >= today) &&
    a.siteId === siteId);
}

/**
 * D68 retest: does an ACTIVE PERSON-level assignment name this one
 * Individual? Mirrors the person branch of private.can_read_individual.
 */
export function assignmentCoversIndividual(
  who: Pick<SessionUser, "userId" | "agencyId">,
  individualId: string,
  assignments: StaffAssignment[],
  today = todayStamp(),
): boolean {
  return assignments.some((a) => a.agencyId === who.agencyId &&
    a.userId === who.userId &&
    a.individualId === individualId &&
    a.startsOn <= today &&
    (!a.endsOn || a.endsOn >= today));
}

/**
 * Site scope for MANAGE actions (delegation creation is the first
 * caller): the viewer's membership home site, an agency-wide role, or —
 * for dsp/nurse/house_manager — a house an active HOUSE-level staff
 * assignment places them at (D68 retest: never a person-level row).
 * Mirrors private.can_read_site. Deliberately NOT
 * canReadIndividual: manage actions gate on their own permission keys,
 * not individuals.view, and a NULL membership site never implies
 * coverage on its own.
 */
export function canActAtSite(
  session: SessionUser,
  siteId: string,
  assignments: StaffAssignment[],
  individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  if (canAccessSite(session, siteId)) return true;
  if (!["dsp", "nurse", "house_manager"].includes(session.roleKey)) return false;
  return assignmentCoversSite(session, siteId, assignments, individuals, today);
}

/**
 * The DSP scope rule over one Individual (the DSP branch of
 * canReadIndividual): the DSP's membership home site, a started
 * person-level assignment to this Individual, or a started house-level
 * assignment to their house. DSP access
 * deliberately ignores assignment endsOn (see canReadIndividual).
 * Used to validate delegation recipients: a recipient must be a DSP
 * this rule covers for the delegation's Individual.
 */
export function dspScopeCoversIndividual(
  member: Pick<SessionUser, "userId" | "agencyId" | "siteId">,
  person: Pick<IndividualRecord, "id" | "agencyId" | "siteId">,
  assignments: StaffAssignment[],
  individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  if (person.agencyId !== member.agencyId) return false;
  // Membership home: a DSP whose membership names this site works there
  // even before any staff_assignments row exists (mirrors the membership
  // branch of private.dsp_works_at_site).
  if (member.siteId && member.siteId === person.siteId) return true;
  // D68 retest: a person-level row covers only its own Individual; only a
  // house-level row covers the house's other Individuals.
  return assignments.some((a) => a.agencyId === member.agencyId &&
    a.userId === member.userId &&
    a.startsOn <= today &&
    (a.individualId === person.id ||
      (!a.individualId && a.siteId === person.siteId)));
}

/**
 * OPERATIONAL recipient eligibility for a NEW delegation — stricter than
 * dspScopeCoversIndividual on purpose. Read access deliberately ignores
 * assignment endsOn (a former DSP can still correct their own notes),
 * but handing someone a current delegation requires them to be at the
 * Individual's site NOW: membership home site, or an ACTIVE assignment
 * (startsOn <= today and (endsOn null or >= today)) to the Individual
 * or their site. Used ONLY by listDelegationRecipients and
 * createDelegation validation, in both APIs.
 */
export function dspRecipientCoversIndividual(
  member: Pick<SessionUser, "userId" | "agencyId" | "siteId">,
  person: Pick<IndividualRecord, "id" | "agencyId" | "siteId">,
  assignments: StaffAssignment[],
  individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  if (person.agencyId !== member.agencyId) return false;
  // Membership home: a DSP whose membership names this site works there
  // now, even before any staff_assignments row exists.
  if (member.siteId && member.siteId === person.siteId) return true;
  // D68 retest: a person-level row makes them eligible for that one
  // Individual only, never for the house's other Individuals.
  return assignments.some((a) => a.agencyId === member.agencyId &&
    a.userId === member.userId &&
    a.startsOn <= today &&
    (!a.endsOn || a.endsOn >= today) &&
    (a.individualId === person.id ||
      (!a.individualId && a.siteId === person.siteId)));
}

/**
 * Is this staff member active at `siteId` right now — membership home
 * site, or an ACTIVE staff assignment that places them there
 * (assignmentCoversSite: startsOn <= today, endsOn null or >= today)?
 * The corrective-action assignee rule: an action at a home is assigned
 * only to staff who currently work at that home.
 */
export function staffActiveAtSite(
  member: Pick<SessionUser, "userId" | "agencyId" | "siteId">,
  siteId: string,
  assignments: StaffAssignment[],
  individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  if (member.siteId && member.siteId === siteId) return true;
  return assignmentCoversSite(member, siteId, assignments, individuals, today);
}

/**
 * Roles that hold corrective actions agency-wide: the site on a record
 * never narrows these viewers. Mirrors the management tier in the
 * corrective_actions RLS (private.corrective_action_in_scope).
 */
export const CORRECTIVE_ACTION_AGENCY_ROLES = [
  "administrator",
  "degreed_professional_manager",
  "program_manager",
] as const;

/**
 * Site scope for one corrective action (reviewer HOLD on PR #199,
 * 2026-10-31): an action belongs to the home that raised it. Agency
 * management (CORRECTIVE_ACTION_AGENCY_ROLES) and platform admins see
 * every action in the agency; auditors see everything read-only
 * (writes stay gated on correctiveActions.manage, which auditors do
 * not hold). Everyone else reaches an action only through its site —
 * canActAtSite: membership home or an active assignment there. An
 * action with NO site is agency-level: management only. Mirrors
 * private.corrective_action_in_scope in
 * 20261031170000_hm_corrective_actions_seed.sql.
 */
export function correctiveActionInScope(
  session: SessionUser,
  action: {
    agencyId: string;
    siteId: string | null;
  },
  assignments: StaffAssignment[],
  individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  if (action.agencyId !== session.agencyId) return false;
  if (session.platformAdmin) return true;
  if ((CORRECTIVE_ACTION_AGENCY_ROLES as readonly string[]).includes(session.roleKey)) {
    return true;
  }
  if (session.roleKey === "auditor") return true;
  if (!action.siteId) return false;
  return canActAtSite(session, action.siteId, assignments, individuals, today);
}

/**
 * Care records require both a permission and a current assignment/scope.
 * DSPs see every Individual at a house they work at (their membership
 * home, or a house-level assignment) — plus, D68 retest, exactly the one
 * Individual a person-level assignment names (never that person's
 * housemates), because staff cover
 * each other's Individuals during a shift, e.g. when the second staff member
 * leaves early. Access does not end when the DSP is reassigned, so they can
 * always go back and correct their own notes and MAR entries; it ends only
 * when their agency membership ends. Nurses and house managers read their
 * membership home site plus any site a staff assignment places them at.
 * Mirrors private.can_read_individual.
 */
/**
 * T456: who reads a DISCHARGED person's archived chart — agency-wide readers
 * and holders of individuals.discharge; never house-scoped staff. Mirrors
 * private.can_read_discharged (20261219230000).
 */
export function canReadDischarged(session: Pick<SessionUser, "roleKey" | "permissions" | "role">): boolean {
  return (
    ["administrator", "compliance_admin", "degreed_professional_manager", "program_manager", "auditor"].includes(
      session.roleKey,
    ) || hasPermission(session, "individuals.discharge")
  );
}

export function canReadIndividual(
  session: SessionUser,
  person: Pick<IndividualRecord, "id" | "agencyId" | "siteId" | "status">,
  assignments: StaffAssignment[],
  individuals: Pick<IndividualRecord, "id" | "siteId">[] = [],
  today = todayStamp(),
): boolean {
  if (person.agencyId !== session.agencyId || !hasPermission(session, "individuals.view")) return false;
  // T456: a discharged person's archive is for agency-wide readers only.
  if (person.status === "discharged" && !canReadDischarged(session)) return false;
  if (session.roleKey !== "dsp") {
    if (canAccessSite(session, person.siteId)) return true;
    // Assignment caseload (staff scope repair, corrected design
    // 2026-10-31): a nurse or house manager also reads the Individuals
    // at a site a staff assignment places them at — a site assignment
    // there, or an assignment to an Individual who lives there.
    // Coverage is never inferred from a NULL membership site: nurses
    // are agency-wide clinical reviewers through explicit role
    // widenings elsewhere, and canReadIndividual staying false for an
    // unassigned nurse is load-bearing (the hosted GER scope guard
    // relies on it). Mirrors the staff_assignments branch of
    // private.can_read_site.
    if (session.roleKey !== "nurse" && session.roleKey !== "house_manager") return false;
    // D68 retest: a house row covers the house; a person row covers only
    // that Individual (mirrors private.can_read_individual's person branch).
    return assignmentCoversSite(session, person.siteId, assignments, individuals, today) ||
      assignmentCoversIndividual(session, person.id, assignments, today);
  }
  return dspScopeCoversIndividual(session, person, assignments, individuals, today);
}

export function assertCalendarDate(value: string, message = "Use a valid date.") {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) ||
      !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) ||
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) {
    throw new Error(message);
  }
}
