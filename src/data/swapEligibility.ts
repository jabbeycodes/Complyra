/**
 * T651: which shifts a person can offer for swap, and why a posted swap can
 * or cannot be claimed. The stores and the database enforce the same rules;
 * this says them before anyone taps.
 */
import { shiftsOverlap, type HrShift, type HrShiftSwap } from "./hr";
import type { HrStore } from "./hrStore";
import { shiftHasEnded } from "./shiftSafeguards";

export interface SwapOffer {
  /** Published, not started, not on a swap that can still go ahead. */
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
  const at = input.now ?? new Date();
  const now = at.getTime();
  const upcoming = input.shifts.filter(
    (shift) => shift.staffId === input.staffId && shift.status !== "cancelled" && Date.parse(shift.startsAt) > now,
  );
  const pending = new Set(
    input.swaps.filter((swap) => swapStillPending({ swap, shifts: input.shifts, now: at })).map((swap) => swap.offeredShiftId),
  );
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

/**
 * T807: why a swap nobody decided can no longer go ahead, or null while it
 * still can. Worked out when shown, as a lapsed binder request is: the row
 * stays as it was saved, so nothing is lost or rewritten. The rule is the
 * stores' own: an ended shift cannot be handed over, and a started one cannot
 * be claimed. A shift that could not be read is not called past. The database
 * holds the same rule in private.hr_shift_swap_expired.
 */
export function swapExpiredReason(input: { swap: HrShiftSwap; shifts: HrShift[]; now?: Date }): string | null {
  const { swap, shifts } = input;
  if (swap.status !== "pending") return null;
  const now = input.now ?? new Date();
  const find = (id: string | null) => shifts.find((shift) => shift.id === id);
  const offered = find(swap.offeredShiftId);
  const wanted = find(swap.requestedShiftId);
  const unchanged = "so the swap can no longer go ahead. It changed nobody's schedule.";
  if (offered && shiftHasEnded(offered.endsAt, now)) return `This shift has passed, ${unchanged}`;
  if (wanted && shiftHasEnded(wanted.endsAt, now)) return `The shift asked for in exchange has passed, ${unchanged}`;
  if (offered && !swap.targetStaffId && Date.parse(offered.startsAt) <= now.getTime()) {
    return `This shift started before anyone claimed it, ${unchanged}`;
  }
  return null;
}

/**
 * Whether a swap is still waiting on someone. Every list, count and check of
 * pending swaps asks this, not `status`, which stays "pending" on an expired one.
 */
export function swapStillPending(input: { swap: HrShiftSwap; shifts: HrShift[]; now?: Date }): boolean {
  return input.swap.status === "pending" && !swapExpiredReason(input);
}

/**
 * The swaps and the shifts they are about: last week to 60 days out, plus any
 * older shift that a swap `keep` picks still names.
 */
export async function loadSwapsWithShifts(
  store: Pick<HrStore, "listShiftSwaps" | "listShifts" | "listShiftsById">,
  keep: (swap: HrShiftSwap) => boolean,
): Promise<{ swaps: HrShiftSwap[]; shifts: HrShift[] }> {
  const now = Date.now();
  const [swaps, near] = await Promise.all([
    store.listShiftSwaps(),
    store
      .listShifts(new Date(now - 7 * 86_400_000).toISOString(), new Date(now + 60 * 86_400_000).toISOString())
      .catch(() => [] as HrShift[]),
  ]);
  const have = new Set(near.map((shift) => shift.id));
  const missing = new Set(
    swaps.filter(keep).flatMap((swap) => [swap.offeredShiftId, swap.requestedShiftId]).filter((id): id is string => Boolean(id) && !have.has(id!)),
  );
  const older = missing.size ? ((await store.listShiftsById?.([...missing]).catch(() => null)) ?? []) : [];
  return { swaps, shifts: [...near, ...older] };
}
