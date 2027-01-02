/**
 * Publishing a week (X7 a). A shift is either a draft ("scheduled", which
 * staff do not see yet) or published. The Scheduling board writes the rows
 * it adds as published; drafts come from the Employee Hub's Team Schedule
 * and from edited drafts. "Publish week" publishes the shown week's drafts.
 *
 * The control is always offered while a week is shown, empty or not, and
 * stays after saves: an empty or already-published week answers with a
 * notice instead of being disabled or hidden.
 *
 * Every draft still goes through the publish gate (shiftSafeguards
 * publishGate, T586): this module only runs the gate's answer — the clear
 * drafts, plus the held ones the manager chose to publish anyway with a
 * written reason — and words the result.
 */
import type { HrShift } from "../../data/hr";
import type { HrShiftInput } from "../../data/hrStore";
import { notesWithPublishOverride, type GateResult } from "../../data/shiftSafeguards";
import { shiftTouchesDate } from "./coverageWeek";

/** The draft shifts on the given week's dates, in start order. */
export function draftShiftsToPublish<T extends Pick<HrShift, "id" | "status" | "startsAt" | "endsAt">>(
  shifts: readonly T[],
  dates: readonly string[],
): T[] {
  return shifts
    .filter(
      (row) =>
        row.status === "scheduled" &&
        dates.some((date) => shiftTouchesDate(row.startsAt, row.endsAt, date)),
    )
    .sort((a, b) => (a.startsAt < b.startsAt ? -1 : a.startsAt > b.startsAt ? 1 : 0));
}

export interface PublishRunResult<T> {
  published: number;
  /** Drafts left as drafts: held by the gate and not chosen. */
  held: number;
  failures: Array<{ shift: T; error: unknown }>;
}

/**
 * Publishes what the gate cleared, and the held drafts in `overrideIds`
 * with the reason kept on each (an overridable hold only; a hold that
 * cannot be overridden, such as a double booking, is never published).
 * One refusal from the store does not stop the rest.
 */
export async function publishGatedDrafts<T extends HrShift>(input: {
  gate: GateResult<T>;
  overrideIds: readonly string[];
  reason: string;
  update: (id: string, patch: Partial<HrShiftInput>) => Promise<unknown>;
}): Promise<PublishRunResult<T>> {
  const failures: PublishRunResult<T>["failures"] = [];
  let published = 0;
  let held = 0;
  const run = async (shift: T, patch: Partial<HrShiftInput>) => {
    try {
      await input.update(shift.id, patch);
      published += 1;
    } catch (error) {
      failures.push({ shift, error });
    }
  };
  for (const shift of input.gate.clear) await run(shift, { status: "published" });
  const reason = input.reason.trim();
  for (const row of input.gate.held) {
    const overridable = row.holds.every((hold) => hold.overridable);
    if (!overridable || !reason || !input.overrideIds.includes(row.shift.id)) {
      held += 1;
      continue;
    }
    const kinds = row.holds.map((hold) => hold.kind);
    await run(row.shift, {
      status: "published",
      notes: notesWithPublishOverride(row.shift.notes, kinds, reason),
      ...(kinds.includes("time_off") ? { timeOffReason: reason } : {}),
    });
  }
  return { published, held, failures };
}

/** The usual hours still ahead this week that no shift and no posting covers. */
export interface UncoveredWeek {
  count: number;
  /** How many houses they are at. */
  houses: number;
}

/** T808: "Not covered: 13 shifts." Said before publishing, and when there is nothing to publish. */
export function uncoveredCountText({ count, houses }: UncoveredWeek): string {
  return `Not covered: ${count} shift${count === 1 ? "" : "s"}${houses > 1 ? ` across ${houses} houses` : ""}.`;
}

/**
 * What the board says after Publish week. It says what publishing did:
 * the shifts are no longer drafts, so staff can see them (the converse of
 * the drafts "staff cannot see" line). It never claims anyone was notified:
 * this code does not send or confirm a notice. Team Schedule, which counts
 * the people whose shifts were published, passes `notified`.
 */
export function publishWeekNotice(input: {
  published: number;
  weekHasShifts: boolean;
  held?: number;
  /** Shifts the save refused; they are still drafts. */
  failed?: number;
  /** How many people the published shifts belong to, on a screen that counts them. */
  notified?: number;
  /** The reasons follow this text, instead of standing above it. */
  reasonsFollow?: boolean;
  /** T808: usual hours nobody covers, said when there was nothing to publish. */
  uncovered?: number;
}): string {
  const held = input.held ?? 0;
  const failed = input.failed ?? 0;
  const heldLine = held > 0 ? ` ${held} stay${held === 1 ? "s" : ""} a draft.` : "";
  // A refused save is never "already published": those shifts are still drafts.
  const failedLine =
    failed > 0
      ? ` ${failed} ${failed === 1 ? "shift" : "shifts"} could not be published and ${failed === 1 ? "stays a draft" : "stay drafts"}${input.reasonsFollow ? "." : "; the reason is shown above."}`
      : "";
  if (input.published > 0) {
    const one = input.published === 1;
    if (input.notified !== undefined) {
      const told = `${input.notified} staff member${input.notified === 1 ? " was" : "s were"} notified just now.`;
      return `Published ${input.published} ${one ? "shift" : "shifts"}. ${told}${heldLine}${failedLine}`;
    }
    return `Published ${input.published} ${one ? "shift" : "shifts"} for this week. Staff can see ${one ? "it" : "them"} on their schedule now.${heldLine}${failedLine}`;
  }
  if (held > 0 || failed > 0) return `Nothing was published.${heldLine}${failedLine}`;
  const nothing = input.weekHasShifts
    ? "Nothing to publish: every shift on this week is already published."
    : "Nothing to publish yet: this week has no shifts. Add someone, fill the open hours, or use last week first.";
  return input.uncovered ? `${nothing} ${uncoveredCountText({ count: input.uncovered, houses: 1 })}` : nothing;
}
