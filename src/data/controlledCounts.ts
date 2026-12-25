/**
 * Controlled medication count at every shift change.
 *
 * The outgoing and the oncoming staff member count together and each sign
 * with their own password. The store works out the expected figure (the same
 * one a delivery count is checked against); a difference needs an
 * explanation, flags the medication and the home, and tells the house manager
 * and RN when it is found. Hosted rules live in
 * 20261224180000_controlled_med_shift_counts.sql; LocalApi mirrors them with
 * the helpers here.
 */
import { centralWallTimeMs, formatPillCount } from "../features/mobile/medcount";
import { formatCentralTime, formatIsoDay } from "../features/mobile/mar";
import {
  SHIFT_BLOCKS,
  minutesToHhmm,
  parseClockMinutes,
  type ShiftBlockId,
  type SiteDueItem,
} from "./dueItems";
import { agencyDay } from "./agencyDay";

export interface ControlledCountSlot {
  countDate: string;
  shiftBlock: ShiftBlockId;
  changeAt: string;
  endsAt: string;
  /** False when the home is not staffed around the clock and nobody is scheduled. */
  staffed: boolean;
}

export interface ControlledCountMedication {
  medicationId: string;
  individualId: string;
  individualName: string;
  name: string;
  strength: string;
  kind: "scheduled" | "prn";
  /** No longer ordered, but still in the home: counted until none is left. */
  discontinued: boolean;
}

export interface ControlledCountLine {
  id: string;
  countId: string;
  medicationId: string;
  individualId: string;
  individualName: string;
  medicationName: string;
  strength: string;
  expected: number | null;
  counted: number;
  isDiscrepancy: boolean;
  explanation: string | null;
  resolvedAt: string | null;
  resolvedByName: string | null;
  finding: string | null;
  countedAt: string;
  shiftBlock: ShiftBlockId;
  countDate: string;
  outgoingUserId: string;
  outgoingName: string;
  oncomingUserId: string | null;
  oncomingName: string | null;
}

export interface ControlledCount {
  id: string;
  status: "awaiting_second" | "complete" | "replaced";
  countDate: string;
  shiftBlock: ShiftBlockId;
  changeAt: string;
  countedAt: string;
  outgoingUserId: string;
  outgoingName: string;
  oncomingUserId: string | null;
  oncomingName: string | null;
  oncomingSignedAt: string | null;
  lines: ControlledCountLine[];
}

export interface MissedControlledCount {
  countDate: string;
  shiftBlock: ShiftBlockId;
  changeAt: string;
  /** Someone counted, but nobody gave the second signature. */
  oneSignature: boolean;
}

/**
 * What the page is given. The expected figure is not part of it until the
 * first person signs; from then on it is on the count's lines.
 */
export interface ControlledCountView {
  siteId: string;
  siteName: string;
  slot: ControlledCountSlot;
  medications: ControlledCountMedication[];
  count: ControlledCount | null;
  openDiscrepancies: ControlledCountLine[];
  missed: MissedControlledCount[];
  recent: ControlledCount[];
}

export interface ControlledCountEntry {
  medicationId: string;
  counted: number;
  explanation: string | null;
}

/**
 * The first signature was refused: these medications differ from the records
 * and have no explanation. It does not say what was expected, so a recount
 * still comes from the bottle.
 */
export class CountUnexplainedError extends Error {
  readonly medicationIds: string[];
  constructor(message: string, medicationIds: string[]) {
    super(message);
    this.name = "CountUnexplainedError";
    this.medicationIds = medicationIds;
  }
}

export interface SubmitControlledCountInput {
  siteId: string;
  countDate: string;
  shiftBlock: ShiftBlockId;
  lines: ControlledCountEntry[];
}

const SIGNERS = ["administrator", "program_manager", "house_manager", "nurse", "dsp"];
const MANAGERS = ["administrator", "program_manager", "house_manager", "nurse"];

export const canSeeControlledCounts = (roleKey: string) => [...SIGNERS, "auditor"].includes(roleKey);
export const canSignControlledCount = (roleKey: string) => SIGNERS.includes(roleKey);
/** Who closes a discrepancy, and who marks a medication controlled. */
export const canManageControlledCounts = (roleKey: string) => MANAGERS.includes(roleKey);
export const canRemoveFromControlledCount = (roleKey: string) =>
  ["administrator", "program_manager", "nurse"].includes(roleKey);

export function countDiffers(expected: number | null, counted: number): boolean {
  return expected !== null && Math.round(expected * 100) !== Math.round(counted * 100);
}

/** What was typed, as a count; null when it is not a usable figure. */
export function parseCount(text: string): number | null {
  if (!/^\d+(\.\d{1,2})?$/.test(text.trim())) return null;
  const value = Number(text);
  return value <= 100000 ? value : null;
}

/** "18 expected, 17 counted (1 short)" */
export function differenceText(expected: number, counted: number): string {
  const gap = Math.round((counted - expected) * 100) / 100;
  return `${formatPillCount(expected)} expected, ${formatPillCount(counted)} counted (${formatPillCount(Math.abs(gap))} ${gap < 0 ? "short" : "over"})`;
}

/** "Evening shift change, 2:00 PM Thu, Dec 24" */
export function shiftChangeLabel(slot: Pick<ControlledCountSlot, "shiftBlock" | "changeAt">): string {
  return `${SHIFT_BLOCKS[slot.shiftBlock].label} shift change, ${formatCentralTime(slot.changeAt)} ${formatIsoDay(agencyDay(slot.changeAt))}`;
}

/** The page for one home. A link that names no home opens the first one. */
export function controlledCountsLink(siteId: string): string {
  return `/controlled-counts/${encodeURIComponent(siteId)}`;
}

// ───────────────────────── Shift changes (LocalApi) ─────────────────────────

const HOUR_MS = 3_600_000;
/** A count opens this long before its shift change. */
export const COUNT_OPENS_BEFORE_MS = HOUR_MS;
/** It reads overdue this long after the shift change. */
export const COUNT_OVERDUE_AFTER_MS = HOUR_MS;

export interface ShiftStartFacts {
  dayShiftStart?: string;
  eveningShiftStart?: string;
  overnightShiftStart?: string;
}

/** Every shift change between two moments, oldest first. Mirrors controlled_count_slots. */
export function controlledCountSlots(
  facts: ShiftStartFacts,
  fromMs: number,
  toMs: number,
): Omit<ControlledCountSlot, "staffed">[] {
  const starts: [ShiftBlockId, number][] = [
    ["day", parseClockMinutes(facts.dayShiftStart ?? "") ?? 6 * 60],
    ["evening", parseClockMinutes(facts.eveningShiftStart ?? "") ?? 14 * 60],
    ["overnight", parseClockMinutes(facts.overnightShiftStart ?? "") ?? 22 * 60],
  ];
  const first = agencyDay(new Date(fromMs).toISOString());
  const days = Math.ceil((toMs - fromMs) / (24 * HOUR_MS)) + 3;
  const changes: { countDate: string; shiftBlock: ShiftBlockId; at: number }[] = [];
  for (let i = -1; i <= days; i += 1) {
    const day = new Date(Date.parse(`${first}T12:00:00Z`) + i * 24 * HOUR_MS).toISOString().slice(0, 10);
    for (const [shiftBlock, minutes] of starts) {
      changes.push({ countDate: day, shiftBlock, at: centralWallTimeMs(day, minutesToHhmm(minutes)) });
    }
  }
  changes.sort((a, b) => a.at - b.at);
  return changes.flatMap((change, index) => {
    const next = changes[index + 1];
    if (!next || change.at < fromMs || change.at > toMs) return [];
    return [{
      countDate: change.countDate,
      shiftBlock: change.shiftBlock,
      changeAt: new Date(change.at).toISOString(),
      endsAt: new Date(next.at).toISOString(),
    }];
  });
}

/** The shift change whose count is open now. */
export function openControlledCountSlot(facts: ShiftStartFacts, nowMs: number) {
  return controlledCountSlots(facts, nowMs - 48 * HOUR_MS, nowMs + COUNT_OPENS_BEFORE_MS).at(-1)!;
}

// ───────────────────────────── What is owed ─────────────────────────────

export type ControlledCountState = "none" | "not_staffed" | "due" | "overdue" | "awaiting_second" | "complete";

export function controlledCountState(view: ControlledCountView, nowMs = Date.now()): ControlledCountState {
  if (view.count?.status === "complete") return "complete";
  if (view.count) return "awaiting_second";
  if (view.medications.length === 0) return "none";
  if (!view.slot.staffed) return "not_staffed";
  return nowMs > Date.parse(view.slot.changeAt) + COUNT_OVERDUE_AFTER_MS ? "overdue" : "due";
}

/** The home is in compliance only with no open discrepancy and nothing overdue. */
export function controlledCountCompliant(view: ControlledCountView, nowMs = Date.now()): boolean {
  return (
    view.openDiscrepancies.length === 0 &&
    view.missed.length === 0 &&
    !controlledCountDueItems(view, nowMs).some((item) => item.severity === "overdue")
  );
}

/** Due-item rows for the home: open discrepancies, this shift's count, missed counts. */
export function controlledCountDueItems(view: ControlledCountView, nowMs = Date.now()): SiteDueItem[] {
  const home = { kind: "controlled_count" as const, individualId: "", individualName: "" };
  const items: SiteDueItem[] = view.openDiscrepancies.map((line) => ({
    id: `cc:off:${line.id}`,
    kind: "controlled_count",
    severity: "overdue",
    individualId: line.individualId,
    individualName: line.individualName,
    title: "Controlled count is off",
    line2: `${line.individualName} · ${line.medicationName} ${line.strength}`.trim(),
    line3: `${differenceText(line.expected ?? 0, line.counted)}. Stays open until a manager or RN records what they found.`,
  }));

  const state = controlledCountState(view, nowMs);
  const change = shiftChangeLabel(view.slot);
  const late = nowMs > Date.parse(view.slot.changeAt) + COUNT_OVERDUE_AFTER_MS;
  const slotId = `${view.siteId}:${view.slot.countDate}:${view.slot.shiftBlock}`;
  if (state === "due" || state === "overdue") {
    items.push({
      ...home,
      id: `cc:due:${slotId}`,
      severity: state,
      title: "Controlled medication count",
      line2: change,
      line3: "The outgoing and oncoming staff count together and both sign.",
    });
  } else if (state === "awaiting_second") {
    items.push({
      ...home,
      id: `cc:second:${slotId}`,
      severity: late ? "overdue" : "due",
      title: "Controlled count needs a second signature",
      line2: change,
      line3: `Counted by ${view.count!.outgoingName}`,
    });
  }
  if (view.missed.length > 0) {
    items.push({
      ...home,
      id: `cc:missed:${view.siteId}`,
      severity: "overdue",
      title: view.missed.length === 1 ? "1 controlled count missed" : `${view.missed.length} controlled counts missed`,
      line2: "Last 7 days",
      line3: `Most recent: ${shiftChangeLabel(view.missed[0])}`,
    });
  }
  return items;
}

/** LocalApi's stored row. */
export interface StoredControlledCount extends Omit<ControlledCount, "lines"> {
  agencyId: string;
  siteId: string;
  /** `supersededAt`: off again on a recount, which carries the flag instead. */
  lines: (ControlledCountLine & { supersededAt?: string | null })[];
}
