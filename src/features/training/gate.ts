/**
 * LIFEPATH-P2 pure logic: the in-ratio gate and requirement status resolution.
 *
 * The form rule: "Staff must have a minimum of 20 hours of training, with a
 * minimum of 8 hours with the House Manager, before being allowed to work
 * in-ratio." Plus: every required (non-N/A) line complete and the checklist
 * countersigned by staff and the House Manager.
 */
import { canOverseeTraining } from "../../data/chart";
import { centralTodayIso } from "../../data/menuRecords";
import type {
  RequirementLineSignoffInput,
  TrainingHourRules,
  TrainingHoursWaiver,
  TrainingRequirementStatus,
} from "../../data/types";
import type { EffectiveRule } from "../../data/rules";

/**
 * Where the Training surface lands (batch 25): oversight roles
 * (PM/HM/admin) and anyone holding hr.view_staff open on the staff
 * roster — their own record is reachable from there, never the
 * default. Everyone else (DSPs, nurses, auditors) lands on their own
 * record, the only one they may read.
 */
export function trainingLandingMode(input: {
  canViewStaff: boolean;
  roleKey: string;
}): "roster" | "own" {
  return input.canViewStaff || canOverseeTraining(input.roleKey)
    ? "roster"
    : "own";
}

export type RosterPanelState = "loading" | "empty" | "all-clear" | "attention";

/**
 * What the Training roster panels may claim (batch 33). "Everyone is
 * cleared" is a claim about staff: with zero rows loaded it is a
 * passing banner over no data. An empty roster gets the honest empty
 * state instead; the all-clear banner requires at least one row and
 * every row cleared.
 */
export function rosterPanelState(
  rows: readonly { clearedForInRatio: boolean }[] | null,
): RosterPanelState {
  if (!rows) return "loading";
  if (rows.length === 0) return "empty";
  return rows.every((row) => row.clearedForInRatio) ? "all-clear" : "attention";
}

export const IN_RATIO_MIN_HOURS = 20;
export const IN_RATIO_MIN_HM_HOURS = 8;

/** Platform defaults; each agency sets its own in the rule store. */
export const DEFAULT_TRAINING_HOUR_RULES: TrainingHourRules = {
  minHours: IN_RATIO_MIN_HOURS,
  minHmHours: IN_RATIO_MIN_HM_HOURS,
};

/** The agency's in-ratio minimums from effective rules (defaults when missing). */
export function trainingHourRulesFrom(
  effective: EffectiveRule[] | null | undefined,
): TrainingHourRules {
  const num = (key: string, fallback: number) => {
    const value = effective?.find((row) => row.key === key)?.value;
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
  };
  const minHours = num("training.in_ratio_min_hours", IN_RATIO_MIN_HOURS);
  return {
    minHours,
    // House-manager hours are part of the total, never more than it.
    minHmHours: Math.min(num("training.in_ratio_min_hm_hours", IN_RATIO_MIN_HM_HOURS), minHours),
  };
}

/** Default days to finish an assigned in-home checklist (rule training.complete_within_days). */
export const DEFAULT_TRAINING_COMPLETE_DAYS = 14;

/** Due date for a newly assigned in-home checklist, from the agency rule. */
export function trainingDueOnFrom(
  effective: EffectiveRule[] | null | undefined,
  today: string,
): string {
  const value = effective?.find((row) => row.key === "training.complete_within_days")?.value;
  const days =
    typeof value === "number" && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : DEFAULT_TRAINING_COMPLETE_DAYS;
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Per-line training cap: 8 hours — one full training day per dated line.
 * Longer training must be split across separately dated lines, which keeps
 * signedOn dates honest (a line dated one day cannot claim 12 hours) and
 * matches how LifePath logs training-day attendance.
 */
export const TRAINING_LINE_MAX_HOURS = 8;

export interface ValidatedTrainingLineInput {
  initials: string;
  signedOn: string;
  trainerUserId: string;
  hoursTotal: number;
  hoursWithHm: number;
}

/**
 * Shared validator for requirement-line sign-offs (local + hosted APIs and
 * unit tests). Throws a human-readable Error on the first problem.
 */
export function validateTrainingLineInput(
  input: RequirementLineSignoffInput,
  today = centralTodayIso(),
): ValidatedTrainingLineInput {
  const initials = input.initials.trim();
  if (!initials) throw new Error("Type your initials — checkmarks are not allowed.");
  const trainerUserId =
    typeof input.trainerUserId === "string" ? input.trainerUserId.trim() : "";
  if (!trainerUserId) throw new Error("Choose the trainer from the staff roster.");
  const signedOn = (input.signedOn ?? today).slice(0, 10);
  if (signedOn > today) throw new Error("The training date cannot be in the future.");
  const hoursTotal = input.hoursTotal ?? 0;
  const hoursWithHm = input.hoursWithHm ?? 0;
  if (!Number.isFinite(hoursTotal) || !Number.isFinite(hoursWithHm)) {
    throw new Error("Training hours must be numbers.");
  }
  if (hoursTotal < 0 || hoursTotal > TRAINING_LINE_MAX_HOURS) {
    throw new Error(
      `One line covers at most ${TRAINING_LINE_MAX_HOURS} hours — split longer training across dated lines.`,
    );
  }
  if (hoursWithHm < 0) throw new Error("Hours with the house manager cannot be negative.");
  if (hoursWithHm > hoursTotal) {
    throw new Error("Hours with the house manager cannot exceed total hours.");
  }
  return { initials, signedOn, trainerUserId, hoursTotal, hoursWithHm };
}

/** Error surfaced when a write targets a sheet locked by an HM countersignature. */
export const LOCKED_TRAINING_SHEET_MESSAGE =
  "This training sheet is locked by the house manager's countersignature — request a correction to edit it.";

export interface GateSignoff {
  hoursTotal: number;
  hoursWithHm: number;
  na: boolean;
}

export interface GateInputs {
  /** Non-waived signoffs (N/A lines count toward completion but not hours). */
  signoffs: GateSignoff[];
  /** Lines that must be completed or N/A'd (non-waived). */
  requiredTotal: number;
  completeCount: number;
  pendingCount: number;
  overdueCount: number;
  staffCountersigned: boolean;
  hmCountersigned: boolean;
  /** Hours from logged training sessions (added to line hours). */
  sessionHours?: { hoursTotal: number; hoursWithHm: number };
  /**
   * T269: hours from standing catalog course completions (added to line and
   * session hours — the same sum private.training_hours_of() makes).
   */
  courseHours?: { hoursTotal: number; hoursWithHm: number };
  /**
   * D41: the waiver covering the day being judged (see activeHoursWaiver).
   * It meets the HOURS requirement only — every other reason still gates.
   */
  hoursWaiver?: Pick<TrainingHoursWaiver, "reason" | "waivedByName" | "periodEnd"> | null;
}

export interface GateResult {
  cleared: boolean;
  reasons: string[];
  hoursTotal: number;
  hoursWithHm: number;
  /** D41: the hours (total or with the HM) fall short of the minimums. */
  hoursShort: boolean;
  /** D41: the shortfall was met by a waiver (it is in waivedNotes, not reasons). */
  hoursWaived: boolean;
  /** D41: shortfalls a waiver let through — always shown, never silently passed. */
  waivedNotes: string[];
}

/** The hours shortfall lines ("Training hours: 12.0 of 20 required", …). */
export function hourShortfallReasons(
  hours: { hoursTotal: number; hoursWithHm: number },
  rules: TrainingHourRules,
  hmLabel = "house manager",
): string[] {
  const out: string[] = [];
  if (hours.hoursTotal < rules.minHours) {
    out.push(`Training hours: ${hours.hoursTotal.toFixed(1)} of ${rules.minHours} required`);
  }
  if (hours.hoursWithHm < rules.minHmHours) {
    out.push(
      `Hours with the ${hmLabel}: ${hours.hoursWithHm.toFixed(1)} of ${rules.minHmHours} required`,
    );
  }
  return out;
}

/**
 * D41: the waiver in force on `today` — not revoked, and today inside its
 * period (inclusive). The most recently recorded wins if several cover it.
 */
export function activeHoursWaiver(
  waivers: readonly TrainingHoursWaiver[] | null | undefined,
  today = centralTodayIso(),
): TrainingHoursWaiver | null {
  return (
    (waivers ?? [])
      .filter((row) => !row.revokedAt && row.periodStart <= today && today <= row.periodEnd)
      .sort((a, b) => b.waivedAt.localeCompare(a.waivedAt))[0] ?? null
  );
}

/** "— waived by Pat Lee through 2026-12-31: reason" */
export function hoursWaiverSuffix(
  waiver: Pick<TrainingHoursWaiver, "reason" | "waivedByName" | "periodEnd">,
): string {
  return `waived by ${waiver.waivedByName || "a House Manager"} through ${waiver.periodEnd}: ${waiver.reason}`;
}

/** Shared validator for a waiver request (local + hosted APIs; the RPC mirrors it). */
export const TRAINING_WAIVER_MAX_DAYS = 366;
export function validateHoursWaiverInput(input: {
  periodStart: string;
  periodEnd: string;
  reason: string;
}): { periodStart: string; periodEnd: string; reason: string } {
  const reason = (input.reason ?? "").trim();
  if (!reason) throw new Error("Give a reason for waiving the training-hours shortfall.");
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  if (!iso.test(input.periodStart ?? "") || !iso.test(input.periodEnd ?? "")) {
    throw new Error("Choose the first and last day the waiver covers.");
  }
  if (input.periodEnd < input.periodStart) {
    throw new Error("The waiver cannot end before it starts.");
  }
  const days =
    (Date.parse(`${input.periodEnd}T00:00:00Z`) - Date.parse(`${input.periodStart}T00:00:00Z`)) /
    86_400_000;
  if (days >= TRAINING_WAIVER_MAX_DAYS) {
    throw new Error(`A waiver covers at most ${TRAINING_WAIVER_MAX_DAYS} days.`);
  }
  return { periodStart: input.periodStart, periodEnd: input.periodEnd, reason: reason.slice(0, 500) };
}

/** N/A lines satisfy "no blanks" but do not count as training hours. */
export function sumHours(signoffs: GateSignoff[]): { hoursTotal: number; hoursWithHm: number } {
  let hoursTotal = 0;
  let hoursWithHm = 0;
  for (const signoff of signoffs) {
    if (signoff.na) continue;
    hoursTotal += Math.max(0, signoff.hoursTotal);
    hoursWithHm += Math.max(0, signoff.hoursWithHm);
  }
  return { hoursTotal, hoursWithHm };
}

export function evaluateInRatioGate(
  input: GateInputs,
  rules: TrainingHourRules = DEFAULT_TRAINING_HOUR_RULES,
): GateResult {
  const lineHours = sumHours(input.signoffs);
  const hoursTotal =
    lineHours.hoursTotal +
    Math.max(0, input.sessionHours?.hoursTotal ?? 0) +
    Math.max(0, input.courseHours?.hoursTotal ?? 0);
  const hoursWithHm =
    lineHours.hoursWithHm +
    Math.max(0, input.sessionHours?.hoursWithHm ?? 0) +
    Math.max(0, input.courseHours?.hoursWithHm ?? 0);
  const reasons: string[] = [];
  const shortfall = hourShortfallReasons({ hoursTotal, hoursWithHm }, rules);
  const hoursShort = shortfall.length > 0;
  const waiver = hoursShort ? input.hoursWaiver ?? null : null;
  const waivedNotes = waiver
    ? shortfall.map((line) => `${line} — ${hoursWaiverSuffix(waiver)}`)
    : [];
  if (!waiver) reasons.push(...shortfall);
  if (input.overdueCount > 0) {
    reasons.push(`${input.overdueCount} training line${input.overdueCount === 1 ? " is" : "s are"} overdue`);
  }
  if (input.pendingCount > 0) {
    reasons.push(
      `${input.pendingCount} of ${input.requiredTotal} required lines not yet initialed`,
    );
  }
  if (!input.staffCountersigned) reasons.push("Staff signature missing on the training checklist");
  if (!input.hmCountersigned) reasons.push("House manager countersignature missing");
  return {
    cleared: reasons.length === 0,
    reasons,
    hoursTotal,
    hoursWithHm,
    hoursShort,
    hoursWaived: Boolean(waiver),
    waivedNotes,
  };
}

/**
 * Resolve the display status of a requirement.
 * "overdue" is derived when a due date passes; everything else is stored.
 */
export function resolveRequirementStatus(
  stored: TrainingRequirementStatus,
  dueOn: string | null,
  today = centralTodayIso(),
): TrainingRequirementStatus {
  if (stored === "complete" || stored === "waived_na") return stored;
  if (dueOn && dueOn < today) return "overdue";
  return stored;
}

/**
 * The status a training line actually holds once its sign-off is taken into
 * account. A saved, non-N/A sign-off IS the completion record: hosted RLS only
 * lets manager roles update training_requirements, so a DSP initialing their
 * own line used to save the sign-off (hours counted) while the stored status
 * stayed "pending" — the line read Pending and its e-initials seal, which
 * signs resolvedStatus "complete", read invalid. Deriving completion from the
 * sign-off keeps LocalApi and HostedApi identical whatever the column says
 * (migration 20261105120000 also repairs the column server-side).
 */
export function lineStatusWithSignoff(
  stored: TrainingRequirementStatus,
  signoff: { na: boolean } | null,
): TrainingRequirementStatus {
  if (stored === "waived_na") return stored;
  if (signoff && !signoff.na) return "complete";
  // A staff member may mark their own line N/A with a reason (the house
  // manager reviews it before countersigning). Hosted RLS keeps the stored
  // status at "pending" for them, so the N/A sign-off itself is the record.
  if (signoff?.na) return "waived_na";
  return stored;
}

/** Compute the next-due date for simple renewal rules like "annual" or "6-month". */
export function computeNextDueOn(renewalRule: string | null, signedOn: string): string | null {
  if (!renewalRule) return null;
  const rule = renewalRule.trim().toLowerCase();
  const months = rule.includes("annual") ? 12 : rule.includes("6") ? 6 : rule.includes("quarter") ? 3 : null;
  if (months === null) return null;
  const [year, month, day] = signedOn.slice(0, 10).split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1 + months, day));
  return next.toISOString().slice(0, 10);
}
