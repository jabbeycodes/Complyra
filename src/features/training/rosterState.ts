import type { StaffClearanceRow } from "../../data/types";

/**
 * T773: the two training readiness sentences. The Training page counts staff
 * cleared at every house they work in; a house's Training tab counts who is
 * ready at that house. Both count each person once, checklist or not.
 */
export function clearedLine(cleared: number, total: number): string {
  return `${cleared} of ${total} staff ${cleared === 1 ? "is" : "are"} cleared to work in-ratio.`;
}

export function siteReadyLine(
  { ready, withChecklist, unread, total }: { ready: number; withChecklist: number; unread: number; total: number },
  siteName: string,
): string {
  if (total === 0) return `No staff work at ${siteName} yet.`;
  const without = total - withChecklist - unread;
  return [
    `${ready} of ${total} staff ${ready === 1 ? "is" : "are"} ready to work in-ratio at ${siteName}.`,
    without > 0 ? `${without} ${without === 1 ? "has" : "have"} no in-home checklist here yet.` : "",
    unread > 0 ? `${unread} training ${unread === 1 ? "record" : "records"} could not be read.` : "",
  ].filter(Boolean).join(" ");
}

/** The house's sentence for someone who may read only their own training record. */
export function ownReadyLine(
  { onStaffList, read, hasChecklist, ready }: { onStaffList: boolean; read: boolean; hasChecklist: boolean; ready: boolean },
  siteName: string,
): string {
  if (!onStaffList) return `You are not on the staff list for ${siteName}.`;
  if (!read) return "Your training record could not be read.";
  if (!hasChecklist) return `You have no in-home checklist at ${siteName} yet.`;
  return ready
    ? `You are ready to work in-ratio at ${siteName}.`
    : `You are not ready to work in-ratio at ${siteName} yet.`;
}

/**
 * Wave 7S (simulation batches 75/76 + batch 103 / Pass 7 roll-up): the
 * Training page's clearance verdict is derived from the staff roster
 * through this one selector, so no surface can print a verdict the
 * roster doesn't support — the same honest-state pattern as rights
 * packets (#219) and consents (#226):
 *
 * - load failed       → "error"   (no verdict; the page offers a retry)
 * - not loaded yet    → "loading" (no verdict, no counts)
 * - loaded, zero rows → "empty"   (honest "no staff in scope" — NEVER
 *                                  "Everyone is cleared": an empty roster
 *                                  proves nothing about clearance)
 * - loaded, rows      → "ready"   (the verdict and the counts come from
 *                                  exactly the rows the page displays)
 *
 * Every row's own verdict is the canonical profile verdict
 * (getStaffTrainingProfile().clearedForInRatio — evaluateInRatioGate);
 * this selector only decides what the PAGE may claim from the rows it
 * was actually handed. Same selector shape as PR #229 so the two
 * training waves converge on one implementation.
 */
export type TrainingRosterView =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "empty" }
  | {
      kind: "ready";
      rows: StaffClearanceRow[];
      notCleared: StaffClearanceRow[];
      allCleared: boolean;
    };

export function trainingRosterView(
  rows: StaffClearanceRow[] | null,
  failed: boolean,
): TrainingRosterView {
  if (failed) return { kind: "error" };
  if (!rows) return { kind: "loading" };
  if (rows.length === 0) return { kind: "empty" };
  const notCleared = rows.filter((row) => !row.clearedForInRatio);
  return { kind: "ready", rows, notCleared, allCleared: notCleared.length === 0 };
}
