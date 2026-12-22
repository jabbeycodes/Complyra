/**
 * T664 (2026-12-22): deactivating a staff account, the client-facing half.
 *
 * The database does the work and holds every rule
 * (public.deactivate_staff / reactivate_staff / staff_account_status in
 * 20261222060000): the login is banned, sessions end at once, the membership
 * is ended rather than deleted, and records keep their author. This module is
 * the wording and the roster split the screens share.
 *
 * Roster rule (the same shape T456 uses for discharged Individuals): a
 * deactivated person is not in workspace.staff, so no active list, picker or
 * count can offer them. They are in workspace.deactivatedStaff. Anything that
 * only needs a NAME for an old record reads everyStaff().
 */
export type StaffAccountStatus = "active" | "not_started" | "ended" | "deactivated";

export interface StaffAccountEpisode {
  id: string;
  reason: string;
  deactivatedBy: string;
  deactivatedAt: string;
  reactivatedBy: string | null;
  reactivatedAt: string | null;
  reactivatedReason: string | null;
}

export interface StaffAccountView {
  status: "active" | "not_started" | "deactivated";
  /** Why this account cannot be changed by the viewer, in plain words. */
  blocked: string | null;
  upcomingShifts: number;
  history: StaffAccountEpisode[];
}

export const STAFF_STATUS_LABEL: Record<StaffAccountStatus, string> = {
  active: "Active",
  not_started: "Sign-in not set up yet",
  ended: "Access ended",
  deactivated: "Deactivated",
};

export type StaffStatusFilter = "current" | "deactivated" | "all";

export function canDeactivateStaff(permissions: Record<string, boolean> | undefined): boolean {
  return permissions?.["members.deactivate"] === true;
}

/** An ended membership: the last day of access is before today. */
export function accessEnded(expiresOn: string | null | undefined, today: string): boolean {
  return Boolean(expiresOn && String(expiresOn).slice(0, 10) < today);
}

export function staffAccountStatus(
  row: { accountStatus?: "active" | "not_started" | "deactivated"; expiresOn?: string | null },
  today = "",
): StaffAccountStatus {
  if (row.accountStatus === "deactivated") return "deactivated";
  if (accessEnded(row.expiresOn, today)) return "ended";
  return row.accountStatus ?? "active";
}

/** Current and deactivated staff together, for resolving names on records. */
export function everyStaff<T>(workspace: { staff: T[]; deactivatedStaff?: T[] } | null | undefined): T[] {
  return workspace ? [...workspace.staff, ...(workspace.deactivatedStaff ?? [])] : [];
}

export function staffForFilter<T>(filter: StaffStatusFilter, current: T[], deactivated: T[]): T[] {
  return filter === "current" ? current : filter === "deactivated" ? deactivated : [...current, ...deactivated];
}

/** What the confirmation says will happen. */
export function deactivationPoints(name: string, upcomingShifts: number): string[] {
  return [
    `${name} is signed out everywhere now and cannot sign in or clock in.`,
    ...(upcomingShifts > 0
      ? [upcomingShifts === 1
          ? "1 upcoming shift becomes an open shift. Someone else needs to cover it."
          : `${upcomingShifts} upcoming shifts become open shifts. Someone else needs to cover them.`]
      : []),
    "Their notes, signatures, timecards and training stay on file under their name.",
    "You can reactivate the account later.",
  ];
}
