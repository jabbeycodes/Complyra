/**
 * The one colour set for every compliance ring and bar (founder,
 * 2026-12-22: "that metrics meter need to be branded well"). Values are the
 * --meter-* tokens in tokens.css, so a ring on the phone, the Overview, a
 * score card and the Dashboard page cannot drift apart again.
 *
 * Deep Moss = in place, Sage = waiting for review, amber = due soon,
 * Clay = overdue or missing, Rule tint = later. List slices in that order:
 * neighbours then stay apart for colour-blind readers (checked in OKLab;
 * worst neighbour 11.5). Colour is never the only cue: slices are separated
 * by a gap and every legend row has an icon, a name and a count.
 */
export type MeterTone = "good" | "review" | "due" | "missing" | "later";

export const METER_COLORS: Record<MeterTone, string> = {
  good: "var(--meter-good)",
  review: "var(--meter-review)",
  due: "var(--meter-due)",
  missing: "var(--meter-missing)",
  later: "var(--meter-later)",
};

export interface MeterSlice {
  key: string;
  count: number;
  color: string;
  /** Takes its share of the ring but shows the bare track. */
  blank?: boolean;
}

export interface MeterArc {
  key: string;
  color: string;
  /** Painted length, not counting the round ends. */
  dash: number;
  /** Where the painted length starts, clockwise from the top. */
  start: number;
}

/**
 * Lays slices round a ring of the given circumference. Ends are round, so a
 * slice needs at least one stroke width to show at all: "1 missing" of 200
 * is drawn as a dot, and the longer slices give up that room between them.
 * The exact numbers are always in the text beside the ring.
 */
export function meterArcs(
  slices: MeterSlice[],
  total: number,
  circumference: number,
  stroke: number,
  gap: number,
): MeterArc[] {
  const counted = slices.reduce((sum, slice) => sum + slice.count, 0);
  const whole = Math.max(total, counted);
  if (whole <= 0) return [];
  const parts = slices.filter((slice) => slice.count > 0);
  if (whole > counted) {
    parts.push({ key: "rest", count: whole - counted, color: "", blank: true });
  }
  if (parts.length === 1) {
    return parts[0].blank ? [] : [{ key: parts[0].key, color: parts[0].color, dash: circumference, start: 0 }];
  }
  const least = stroke + gap;
  const lengths = parts.map((part) => (part.count / whole) * circumference);
  const short = lengths.reduce((sum, length) => sum + Math.max(0, least - length), 0);
  const spare = lengths.reduce((sum, length) => sum + Math.max(0, length - least), 0);
  let cursor = 0;
  return parts.flatMap((part, index) => {
    const natural = lengths[index];
    const length = natural <= least ? least : natural - (short * (natural - least)) / spare;
    const start = cursor + (stroke + gap) / 2;
    cursor += length;
    // A zero-length dash is skipped by some engines even with round ends.
    return part.blank ? [] : [{ key: part.key, color: part.color, dash: Math.max(0.01, length - least), start }];
  });
}
