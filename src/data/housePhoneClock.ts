/**
 * House phone clock: a per-house switch (sites.phone_clock_enabled, on by
 * default) that lets the house's staff clock in and out from their phone.
 * It sits on top of the per-person hub.remote_punch grant and never touches
 * the house kiosk. The database enforces it on hr_punches inserts; this
 * module holds the shared wording and the who-may-change rule.
 */
import type { SessionUser } from "./types";

export const PHONE_CLOCK_OFF_MESSAGE =
  "Phone clock-in is turned off for your home. Use the house kiosk.";

/** One house's row on Settings → Homes. */
export interface HousePhoneClock {
  siteId: string;
  name: string;
  enabled: boolean;
  /** True when the signed-in person may flip this house's switch. */
  canChange: boolean;
}

const AGENCY_WIDE = new Set(["administrator", "compliance_admin", "program_manager"]);

/** Admins and PMs change any house; a house manager only their own. */
export function canChangeHousePhoneClock(
  session: Pick<SessionUser, "roleKey" | "siteId">,
  siteId: string,
): boolean {
  if (AGENCY_WIDE.has(session.roleKey)) return true;
  return session.roleKey === "house_manager" && session.siteId === siteId;
}

/** True when the role sees the phone clock switches at all. */
export function seesHousePhoneClock(session: Pick<SessionUser, "roleKey">): boolean {
  return AGENCY_WIDE.has(session.roleKey) || session.roleKey === "house_manager";
}
