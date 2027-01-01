import { shiftSpanOnServiceDate } from "./dueItems";
import type { HrShift } from "./hr";

const HR_KEY = "complyrer.hr.v1";
const OPEN_KEY = "complyra.openShifts.v1";

export type LocalCoverageShift = {
  id: string;
  staffUserId: string;
  staffName: string;
  startsAt: string;
  endsAt: string;
};

type StoredShift = {
  id?: string;
  siteId?: string | null;
  staffId?: string | null;
  startsAt?: string;
  endsAt?: string;
  status?: string;
};

/** Shifts created from an open-shift pickup in this page, including when storage is off. */
const claimed = new Map<string, HrShift[]>();

export function rememberClaimedShift(agencyId: string, shift: HrShift): void {
  const rows = claimed.get(agencyId) ?? [];
  claimed.set(agencyId, [...rows.filter((row) => row.id !== shift.id), shift]);
}

export function forgetClaimedShift(agencyId: string, shiftId: string): void {
  const remaining = claimedCoverageShifts(agencyId).filter((row) => row.id !== shiftId);
  if (remaining.length) claimed.set(agencyId, remaining);
  else claimed.delete(agencyId);
}

export function claimedCoverageShifts(agencyId: string): HrShift[] {
  return claimed.get(agencyId) ?? [];
}

function readJson(key: string): Record<string, unknown> | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function touches(startsAt: string, endsAt: string, serviceDate: string): boolean {
  const span = shiftSpanOnServiceDate(startsAt, endsAt, serviceDate);
  return Boolean(span && span.start < 1440 && span.end > 0);
}

/**
 * The demo schedule lives in the browser, split by the person who saved it.
 * The house dashboard and the due list both read every bucket for the agency.
 */
export function readLocalCoverage(
  agencyId: string,
  siteId: string,
  serviceDate: string,
): LocalCoverageShift[] {
  const byId = new Map<string, LocalCoverageShift>();
  const add = (shift: StoredShift, staffName = "Staff") => {
    if (!shift.id || !shift.startsAt || !shift.endsAt) return;
    byId.delete(shift.id);
    if (shift.siteId && shift.siteId !== siteId) return;
    if (shift.status === "cancelled") return;
    if (!touches(shift.startsAt, shift.endsAt, serviceDate)) return;
    byId.set(shift.id, {
      id: shift.id,
      staffUserId: shift.staffId ?? "",
      staffName: shift.staffId ? staffName : "Open",
      startsAt: shift.startsAt,
      endsAt: shift.endsAt,
    });
  };

  for (const shift of claimedCoverageShifts(agencyId)) add(shift);
  const hr = readJson(HR_KEY);
  const agency = hr?.[agencyId];
  if (agency && typeof agency === "object") {
    for (const bucket of Object.values(agency as Record<string, { shifts?: StoredShift[] }>)) {
      for (const shift of bucket?.shifts ?? []) add(shift);
    }
  }
  const openRoot = readJson(OPEN_KEY);
  const openBucket = openRoot?.[agencyId] as { shifts?: Array<StoredShift & { kind?: string }> } | undefined;
  for (const shift of openBucket?.shifts ?? []) {
    if (shift.kind && shift.kind !== "temporary") continue;
    if (shift.status && shift.status !== "open") continue;
    add({ ...shift, staffId: null, status: "published" }, "Open");
  }
  return [...byId.values()];
}

/**
 * T558: true once this house has ever had a (not cancelled) shift in the
 * demo schedule — assigned, claimed or an open posting. A house on a
 * schedule owes no note on a day nobody is scheduled; a house that has
 * never been scheduled keeps the assigned-DSP fallback.
 */
export function siteHasLocalSchedule(agencyId: string, siteId: string): boolean {
  const mine = (shift: StoredShift) =>
    Boolean(shift.id) && (!shift.siteId || shift.siteId === siteId) && shift.status !== "cancelled";
  if (claimedCoverageShifts(agencyId).some((shift) => mine(shift))) return true;
  const agency = readJson(HR_KEY)?.[agencyId];
  if (agency && typeof agency === "object") {
    for (const bucket of Object.values(agency as Record<string, { shifts?: StoredShift[] }>)) {
      if ((bucket?.shifts ?? []).some(mine)) return true;
    }
  }
  const openBucket = readJson(OPEN_KEY)?.[agencyId] as { shifts?: StoredShift[] } | undefined;
  return (openBucket?.shifts ?? []).some(mine);
}
