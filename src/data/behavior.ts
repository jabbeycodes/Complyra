/**
 * Behavior supports — the behavior support plan on an Individual's chart:
 * the target behaviors the team watches for, the interventions that help,
 * and the crisis steps to follow when a behavior escalates. One current plan
 * per Individual.
 *
 * D69 (Josh, 2026-12-18: "No need for behavior logs … Pull it out."): the
 * behavior data log (one row per observed behavior, with its 30-day summary,
 * correction path and print-out) was removed from the app. Rows already in
 * public.behavior_entries are retained untouched but never surfaced.
 *
 * Pure domain module (types, validation, gates, row mappers), following the
 * same shape as correctiveActions.ts / ger.ts.
 */

import type { SessionUser } from "./types";

export interface BehaviorPlan {
  id: string;
  agencyId: string;
  individualId: string;
  /** What the team watches for, one behavior per line. */
  targetBehaviors: string;
  /** What helps: prevention and de-escalation strategies. */
  interventions: string;
  /** Ordered steps to follow when a behavior escalates. */
  crisisSteps: string;
  active: boolean;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
}

export interface BehaviorPlanDraft {
  targetBehaviors: string;
  interventions: string;
  crisisSteps: string;
}

// ───────────────────────────── Permission gates ─────────────────────────────

/** HM/PM/nurse own the plan itself. */
export function canManageBehaviorPlan(roleKey: string | null | undefined): boolean {
  return (
    roleKey === "house_manager" ||
    roleKey === "program_manager" ||
    roleKey === "nurse" ||
    roleKey === "administrator"
  );
}

/** Read access rides the chart gates; auditors see everything, read-only. */
export function canViewBehavior(session: SessionUser | null): boolean {
  if (!session) return false;
  if (session.permissions["individuals.view"] !== true) return false;
  return session.roleKey !== "hr";
}

// ───────────────────────────── Validation ─────────────────────────────

export function validateBehaviorPlanDraft(draft: BehaviorPlanDraft): string[] {
  const errors: string[] = [];
  if (!draft.targetBehaviors?.trim()) {
    errors.push("List the target behaviors the team watches for.");
  }
  if (!draft.interventions?.trim()) {
    errors.push("Describe the interventions that help.");
  }
  if (!draft.crisisSteps?.trim()) {
    errors.push("Write the crisis steps to follow when a behavior escalates.");
  }
  return errors;
}

/** The plan's target behaviors as a list (one per line). */
export function targetBehaviorList(plan: Pick<BehaviorPlan, "targetBehaviors">): string[] {
  return plan.targetBehaviors
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
}

// ───────────────────────────── DB row mapping ─────────────────────────────

export function buildBehaviorPlanRow(input: {
  agencyId: string;
  individualId: string;
  createdByUserId: string;
  draft: BehaviorPlanDraft;
}): Record<string, unknown> {
  return {
    agency_id: input.agencyId,
    individual_id: input.individualId,
    target_behaviors: input.draft.targetBehaviors.trim(),
    interventions: input.draft.interventions.trim(),
    crisis_steps: input.draft.crisisSteps.trim(),
    active: true,
    created_by_user_id: input.createdByUserId,
  };
}

export function behaviorPlanFromRow(row: Record<string, unknown>): BehaviorPlan {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    individualId: row.individual_id as string,
    targetBehaviors: (row.target_behaviors as string | null) ?? "",
    interventions: (row.interventions as string | null) ?? "",
    crisisSteps: (row.crisis_steps as string | null) ?? "",
    active: row.active !== false,
    createdByUserId: row.created_by_user_id as string,
    createdAt: row.created_at as string,
    updatedAt: (row.updated_at as string | null) ?? (row.created_at as string),
  };
}
