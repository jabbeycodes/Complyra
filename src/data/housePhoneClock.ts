/**
 * House phone clock: a per-house switch (sites.phone_clock_enabled, on by
 * default) that lets the house's staff clock in and out from their phone.
 * It sits on top of the per-person hub.remote_punch grant and never touches
 * the house kiosk. The database enforces it on hr_punches inserts; this
 * module holds the shared wording and the who-may-change rule.
 *
 * D64 ripple (2026-12-18): who may flip the switch is the grantable
 * permission timeclock.manage_remote_punch — HR + administrator by default,
 * grantable to / revocable from any one person in Manage access. It is no
 * longer role-locked to administrator / program manager / house manager.
 * The database checks the same permission (public.set_site_phone_clock and
 * private.guard_site_phone_clock, 20261218020000).
 */
import { hasPermission, type PermissionMap } from "./permissions";

export const PHONE_CLOCK_OFF_MESSAGE =
  "Phone clock-in is turned off for your home. Use the house kiosk.";

export const PHONE_CLOCK_REFUSED_MESSAGE =
  "You don't have permission to change phone clock-in. An administrator can grant it in Manage access.";

/** One house's row on Settings → Homes. */
export interface HousePhoneClock {
  siteId: string;
  name: string;
  enabled: boolean;
  /** True when the signed-in person may flip this house's switch. */
  canChange: boolean;
}

type PermissionSession = { permissions?: Partial<PermissionMap>; role?: string };

/** The permission holder changes any house in their agency. */
export function canChangeHousePhoneClock(session: PermissionSession, _siteId?: string): boolean {
  return hasPermission(session, "timeclock.manage_remote_punch");
}

/** Only seats that may change the switches are offered them at all. */
export function seesHousePhoneClock(session: PermissionSession): boolean {
  return hasPermission(session, "timeclock.manage_remote_punch");
}
