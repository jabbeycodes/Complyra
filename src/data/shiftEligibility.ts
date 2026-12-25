/**
 * Who may be offered a shift. One rule for the coverage board, Team Schedule
 * and the phone, so a direct care shift is never offered to an auditor, HR or
 * billing account, and anyone who needs a written reason says so before they
 * are picked.
 */
import { chicagoWallClock } from "../features/coverage/coverageWeek";
import type { HrShift, HrTimeOffRequest } from "./hr";
import { findShiftOverlaps, shiftWhen, type OverlapShift } from "./shiftSafeguards";

/** The roles the database counts as a house's care staff (isp_configuration_readiness). */
const DIRECT_CARE_ROLES = new Set(["dsp", "house_manager", "nurse"]);
/** They run houses and do step in, but only with a written reason. */
const COVERING_MANAGER_ROLES = new Set(["administrator", "program_manager"]);

export interface CandidateStaff {
  id: string;
  name: string;
  roleKey?: string;
  siteId: string | null;
  siteName?: string | null;
  /** Houses they are assigned to besides their home house. */
  assignedSiteIds?: readonly string[];
  /** Last day of their membership. */
  expiresOn?: string | null;
}

export type CandidateGroup = "here" | "outside" | "unavailable";

export interface ShiftCandidate {
  id: string;
  name: string;
  group: CandidateGroup;
  /** Why they are not simply offered; null for the house's own staff. */
  note: string | null;
}

/**
 * What picking this person means for `siteId`: null for the house's own care
 * staff, otherwise the sentence that asks for a reason.
 */
export function outsideHouseNote(person: CandidateStaff, siteId: string | null): string | null {
  if (!DIRECT_CARE_ROLES.has(person.roleKey ?? "")) return "Not direct care staff. Needs a written reason.";
  if (!siteId || person.siteId === siteId || person.assignedSiteIds?.includes(siteId)) return null;
  return `${person.siteName ? `Works at ${person.siteName}, not` : "Not"} assigned here. Needs a written reason.`;
}

const GROUP_ORDER: CandidateGroup[] = ["here", "outside", "unavailable"];

/** The people to list for a shift: the house's own first, then outside, then those who cannot be picked. */
export function shiftCandidates(input: {
  staff: readonly CandidateStaff[];
  shift: Pick<HrShift, "id" | "siteId" | "startsAt" | "endsAt">;
  todayIso: string;
  timeOff: ReadonlyArray<Pick<HrTimeOffRequest, "staffId" | "status" | "startsOn" | "endsOn">>;
  /** Every house's shifts around this one. */
  shifts: readonly OverlapShift[];
  /** The shift is over: approved time off no longer rules out who really worked it. */
  correction?: boolean;
}): ShiftCandidate[] {
  const { id, siteId, startsAt, endsAt } = input.shift;
  const firstDay = chicagoWallClock(startsAt).date;
  // A shift ending at midnight does not touch the next day.
  const lastDay = chicagoWallClock(new Date(Date.parse(endsAt) - 60_000).toISOString()).date;
  return input.staff
    .filter(
      (person) =>
        (DIRECT_CARE_ROLES.has(person.roleKey ?? "") || COVERING_MANAGER_ROLES.has(person.roleKey ?? "")) &&
        (!person.expiresOn || person.expiresOn >= input.todayIso),
    )
    .map((person): ShiftCandidate => {
      const row = (group: CandidateGroup, note: string | null) => ({ id: person.id, name: person.name, group, note });
      const clash = findShiftOverlaps({ id, staffId: person.id, startsAt, endsAt }, input.shifts)[0];
      if (clash) {
        const where = clash.siteName ? ` at ${clash.siteName}` : "";
        const draft = clash.status === "scheduled" ? " (a draft)" : "";
        return row("unavailable", `Already on ${shiftWhen(clash.startsAt, clash.endsAt)}${where}${draft}.`);
      }
      const off = input.timeOff.some(
        (request) =>
          request.staffId === person.id &&
          request.status === "approved" &&
          request.startsOn <= lastDay &&
          request.endsOn >= firstDay,
      );
      if (off && !input.correction) return row("unavailable", "On approved time off.");
      const outside = outsideHouseNote(person, siteId);
      return row(outside ? "outside" : "here", outside);
    })
    .sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || a.name.localeCompare(b.name));
}
