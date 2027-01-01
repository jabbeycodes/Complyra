/** Form state for a Team Compliance requirement and its DMH check mapping. */
import type { HrReadinessRequirement } from "../../data/hr";
import type { HrReadinessRequirementInput } from "../../data/hrStore";
import { STAFF_RECORD_CHECKS } from "../../data/readinessEvidence";

export interface RequirementDraft {
  id: string;
  key: string;
  label: string;
  kind: HrReadinessRequirement["kind"];
  /** Days, as typed; empty = no interval. */
  dueEveryDays: string;
  roleKeys: string[];
  dmhRequirementId: string;
  /** Comma separated. */
  recordKeys: string;
  active: boolean;
  wasMapped: boolean;
}

export function emptyRequirementDraft(): RequirementDraft {
  return { id: "", key: "", label: "", kind: "certificate", dueEveryDays: "", roleKeys: [], dmhRequirementId: "", recordKeys: "", active: true, wasMapped: false };
}

export function draftFromRequirement(row: HrReadinessRequirement): RequirementDraft {
  return {
    id: row.id,
    key: row.key,
    label: row.label,
    kind: row.kind,
    dueEveryDays: row.dueEveryDays == null ? "" : String(row.dueEveryDays),
    roleKeys: row.requiredRoleKeys,
    dmhRequirementId: row.dmhRequirementId ?? "",
    recordKeys: (row.dmhRecordKeys ?? []).join(", "),
    active: row.active,
    wasMapped: Boolean(row.dmhRequirementId),
  };
}

export function requirementInputFromDraft(
  draft: RequirementDraft,
): { input?: HrReadinessRequirementInput; error?: string } {
  const key = draft.key.trim();
  const label = draft.label.trim();
  if (!key || !label) return { error: "Key and label are required." };
  const days = draft.dueEveryDays.trim();
  if (days && (!/^\d+$/.test(days) || Number(days) < 1))
    return { error: "Enter the renewal interval as a whole number of days." };
  const check = STAFF_RECORD_CHECKS[draft.dmhRequirementId];
  if (draft.dmhRequirementId && !check) return { error: "Choose a DMH check from the list." };
  if (check && check.kind !== draft.kind)
    return { error: `${check.label} is proven by a ${check.kind}. Change the kind to ${check.kind}.` };
  const input: HrReadinessRequirementInput = {
    ...(draft.id ? { id: draft.id } : {}),
    key,
    label,
    kind: draft.kind,
    dueEveryDays: days ? Number(days) : null,
    requiredRoleKeys: draft.roleKeys,
    active: draft.active,
  };
  if (check) {
    input.dmhRequirementId = draft.dmhRequirementId;
    input.dmhRecordKeys = draft.recordKeys.split(",").map((name) => name.trim()).filter(Boolean);
  } else if (draft.wasMapped) {
    input.dmhRequirementId = null;
    input.dmhRecordKeys = [];
  }
  return { input };
}
