/**
 * T651: which shifts a person can offer for swap, and why a posted swap can
 * or cannot be claimed. The stores and the database enforce the same rules;
 * this says them before anyone taps.
 */
import { shiftsOverlap, type HrShift, type HrShiftSwap } from "./hr";

export interface SwapOffer {
  /** Published, not started, not already offered: these can be offered. */
  eligible: HrShift[];
  drafts: number;
  alreadyOffered: number;
}

export function swapOffer(input: {
  shifts: HrShift[];
  swaps: HrShiftSwap[];
  staffId: string;
  now?: Date;
}): SwapOffer {
  const now = (input.now ?? new Date()).getTime();
  const upcoming = input.shifts.filter(
    (shift) => shift.staffId === input.staffId && shift.status !== "cancelled" && Date.parse(shift.startsAt) > now,
  );
  const pending = new Set(input.swaps.filter((swap) => swap.status === "pending").map((swap) => swap.offeredShiftId));
  const published = upcoming.filter((shift) => shift.status === "published");
  return {
    eligible: published
      .filter((shift) => !pending.has(shift.id))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    drafts: upcoming.length - published.length,
    alreadyOffered: published.filter((shift) => pending.has(shift.id)).length,
  };
}

/** Why the list is empty (or short), in one plain line; null when nothing is left out. */
export function swapOfferNote(offer: SwapOffer, who: string | null): string | null {
  const left: string[] = [];
  if (offer.drafts > 0) left.push(`${offer.drafts} still a draft (not published)`);
  if (offer.alreadyOffered > 0) left.push(`${offer.alreadyOffered} already offered for swap`);
  if (offer.eligible.length === 0) {
    const none = who
      ? `${who} has no shift to offer in the next 60 days.`
      : "You have no shift to offer in the next 60 days.";
    return left.length ? `${none} Left out: ${left.join(", ")}.` : none;
  }
  return left.length ? `Left out: ${left.join(", ")}.` : null;
}

/** Why this person cannot claim the swap, or null when they can. */
export function swapClaimBlocker(input: {
  swap: HrShiftSwap;
  shifts: HrShift[];
  userId: string;
  now?: Date;
}): string | null {
  const { swap, shifts, userId } = input;
  if (swap.requesterId === userId) return "This is your own shift. A coworker can claim it.";
  const offered = shifts.find((shift) => shift.id === swap.offeredShiftId);
  if (!offered) return "You cannot see this shift, or it was taken off the schedule.";
  if (Date.parse(offered.startsAt) <= (input.now ?? new Date()).getTime()) return "This shift has already started.";
  const clash = shifts.some(
    (shift) =>
      shift.staffId === userId &&
      shift.status !== "cancelled" &&
      shift.id !== offered.id &&
      shift.id !== swap.requestedShiftId &&
      shiftsOverlap(offered, shift),
  );
  return clash ? "You already work during this shift." : null;
}
