import {
  SHIFT_BLOCK_ORDER,
  blockFullyCovered,
  formatClock,
  formatRange,
  shiftSpanOnServiceDate,
  usualOwnerForBlock,
  type ShiftBlockDef,
  type ShiftBlockId,
} from "../../data/dueItems";
import { canStillOffer } from "../../data/openShifts";
import { addIsoDays, chicagoShiftInstants, chicagoWallClock, shiftTouchesDate } from "./coverageWeek";

export type PlanShift = {
  id: string;
  staffId: string | null;
  staffName: string;
  startsAt: string;
  endsAt: string;
};

export type HouseWriter = { userId: string; name: string };

export type OwedLine = {
  blockId: ShiftBlockId;
  carryover: boolean;
  text: string;
};

function dueLabel(endsAt: string, graceMinutes: number): string {
  const wall = chicagoWallClock(endsAt);
  const [hour, minute] = wall.hhmm.split(":").map(Number);
  const due = (hour * 60 + minute + graceMinutes) % 1440;
  return formatClock(due);
}

/**
 * One line per house block. A person on a published shift owes the note after
 * their own end. Truth rule: a line names someone as covering a block ONLY
 * when an assigned shift actually covers it. Hours nobody covers read
 * "Not covered" — on a day with shifts the usual DSP is named only as owing
 * the note, never as holding the block. T558: a day nobody is scheduled
 * names no one as owing a note — nobody was on duty. A covering
 * DSP listed in `unclearedStaffIds` is flagged in the line: scheduled is
 * not the same as cleared to work alone.
 */
export function owedLinesForDay(input: {
  date: string;
  blocks: Record<ShiftBlockId, ShiftBlockDef>;
  shifts: PlanShift[];
  writers: HouseWriter[];
  graceMinutes: number;
  /** DSP user ids positively known to be not cleared for in-ratio work. */
  unclearedStaffIds?: ReadonlySet<string>;
}): OwedLine[] {
  const assigned = input.shifts.filter((shift) => shift.staffId);
  const open = input.shifts.filter((shift) => !shift.staffId);
  // `shifts` holds the shifts that touch this calendar day (assigned and open).
  const dayHasSchedule = input.shifts.length > 0;
  // The schedule grid uses calendar days. Note ownership and due times
  // still follow the full shift, including its end on the following day.
  const segments = SHIFT_BLOCK_ORDER.flatMap((blockId) => {
    const block = input.blocks[blockId];
    const today = { ...block, endMin: Math.min(block.endMin, 1440), carryover: false };
    const segments = today.endMin > today.startMin ? [today] : [];
    if (block.endMin > 1440) {
      segments.push({
        ...block,
        startMin: Math.max(0, block.startMin - 1440),
        endMin: block.endMin - 1440,
        carryover: true,
      });
    }
    return segments;
  });
  return segments.map((block) => {
    const { id: blockId, carryover } = block;
    const label = input.blocks[blockId].endMin > 1440
      ? `${block.label} ${formatRange(block.startMin, block.endMin)}`
      : block.label;
    const covering = assigned.filter((shift) => {
      const span = shiftSpanOnServiceDate(shift.startsAt, shift.endsAt, input.date);
      return Boolean(span && span.start < block.endMin && block.startMin < span.end);
    });
    const openHere = open.some((shift) => {
      const span = shiftSpanOnServiceDate(shift.startsAt, shift.endsAt, input.date);
      return Boolean(span && span.start < block.endMin && block.startMin < span.end);
    });
    const spans = covering.flatMap((shift) => {
      const span = shiftSpanOnServiceDate(shift.startsAt, shift.endsAt, input.date);
      return span ? [span] : [];
    });
    const full = blockFullyCovered(spans, block.startMin, block.endMin);
    const owner = usualOwnerForBlock(input.writers, blockId);
    const uncleared = input.unclearedStaffIds;
    const displayName = (shift: PlanShift) =>
      `${shift.staffName}${shift.staffId && uncleared?.has(shift.staffId) ? " (not cleared to work alone)" : ""}`;
    if (covering.length > 0 && full) {
      const who = covering
        .map((shift) => `${displayName(shift)}, note due ${dueLabel(shift.endsAt, input.graceMinutes)}`)
        .join(" · ");
      return { blockId, carryover, text: `${label} · ${who}` };
    }
    if (covering.length > 0) {
      const who = covering.map((shift) => displayName(shift)).join(", ");
      const gapOwner = owner && covering.some((shift) => shift.staffId === owner.userId)
        ? input.writers.find((writer) => writer.userId !== owner.userId) ?? null
        : owner;
      const rest = gapOwner ? `${gapOwner.name} owes the note for the rest` : "the rest of this block is still open";
      return { blockId, carryover, text: `${label} · ${who} covers part · ${rest}` };
    }
    if (openHere) {
      const duty = owner ? ` · ${owner.name} owes the note until someone does` : "";
      return { blockId, carryover, text: `${label} · Open for a PRN · nobody has taken it${duty}` };
    }
    if (dayHasSchedule && owner) {
      return { blockId, carryover, text: `${label} · Not covered · no one is scheduled · ${owner.name} owes the note` };
    }
    if (!dayHasSchedule) {
      // T558: nobody is named as owing a note for a day nobody works.
      return { blockId, carryover, text: `${label} · Not covered · no one is scheduled` };
    }
    return { blockId, carryover, text: `${label} · Not covered · no one is scheduled · nobody assigned to this home` };
  });
}

export type FillRow = {
  date: string;
  staffId: string;
  start: string;
  end: string;
  title: string;
};

/** T650: the usual blocks nobody (and no posting) covers on a day, still ahead. */
export function openBlocksForDay(input: {
  date: string;
  blocks: Record<ShiftBlockId, ShiftBlockDef>;
  existing: PlanShift[];
  now?: Date;
}): Array<{ blockId: ShiftBlockId; start: string; end: string }> {
  return rowsToFill({
    dates: [input.date],
    blocks: input.blocks,
    existing: input.existing,
    // Only the hours matter here, so one stand-in owner per block.
    writers: [{ userId: "", name: "" }],
  }).flatMap((row) => {
    const blockId = SHIFT_BLOCK_ORDER.find((id) => row.title === `${input.blocks[id].label} coverage`);
    if (!blockId || !canStillOffer(chicagoShiftInstants(row.date, row.start, row.end).startsAt, input.now)) return [];
    return [{ blockId, start: row.start, end: row.end }];
  });
}

/** Usual DSP on each block the published week does not already cover. */
export function rowsToFill(input: {
  dates: string[];
  blocks: Record<ShiftBlockId, ShiftBlockDef>;
  existing: PlanShift[];
  writers: HouseWriter[];
}): FillRow[] {
  const rows: FillRow[] = [];
  for (const date of input.dates) {
    for (const blockId of SHIFT_BLOCK_ORDER) {
      const block = input.blocks[blockId];
      const owner = usualOwnerForBlock(input.writers, blockId);
      if (!owner) continue;
      const spans = input.existing.flatMap((shift) => {
        const span = shiftSpanOnServiceDate(shift.startsAt, shift.endsAt, date);
        return span ? [span] : [];
      });
      const already = spans.some((span) => span.start < block.endMin && block.startMin < span.end);
      if (already) continue;
      const start = `${String(Math.floor(block.startMin / 60)).padStart(2, "0")}:${String(block.startMin % 60).padStart(2, "0")}`;
      const endMinute = block.endMin % 1440;
      const end = `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`;
      rows.push({ date, staffId: owner.userId, start, end, title: `${block.label} coverage` });
    }
  }
  return rows;
}

export type CopyRow = {
  staffId: string | null;
  startsAt: string;
  endsAt: string;
  title: string;
};

/** Move last week's published rows onto the target week, same Chicago clocks. */
export function rowsToCopy(input: {
  previous: PlanShift[];
  previousWeekStart: string;
  targetWeekStart: string;
  target: PlanShift[];
}): CopyRow[] {
  const previousDates = Array.from({ length: 7 }, (_, index) => addIsoDays(input.previousWeekStart, index));
  const rows: CopyRow[] = [];
  for (const shift of input.previous) {
    if (!shift.staffId) continue;
    if (!previousDates.some((date) => shiftTouchesDate(shift.startsAt, shift.endsAt, date))) continue;
    const start = chicagoWallClock(shift.startsAt);
    const end = chicagoWallClock(shift.endsAt);
    const dayOffset = previousDates.indexOf(start.date);
    if (dayOffset < 0) continue;
    const nextDate = addIsoDays(input.targetWeekStart, dayOffset);
    const times = chicagoShiftInstants(nextDate, start.hhmm, end.hhmm);
    const already = input.target.some(
      (row) => row.staffId === shift.staffId && row.startsAt === times.startsAt && row.endsAt === times.endsAt,
    );
    if (already) continue;
    rows.push({
      staffId: shift.staffId,
      startsAt: times.startsAt,
      endsAt: times.endsAt,
      title: "Coverage",
    });
  }
  return rows;
}
