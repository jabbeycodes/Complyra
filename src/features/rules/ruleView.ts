/** What the Agency rules screen shows, kept free of React so it can be tested. */
import {
  RULE_CATALOG,
  RULE_CATEGORY_LABELS,
  type EffectiveRule,
  type RuleCategory,
  type RuleDefinition,
  type RuleValue,
  type RuleValueRow,
} from "../../data/rules";
import type { RulesStore, SetRuleInput } from "../../data/rulesStore";

export type RuleShow = "all" | "changed" | "scheduled" | "locked" | "agency";

export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Changed means the value differs, not that a row exists: a setting put back is not changed. */
export const isChanged = (def: RuleDefinition, rule?: EffectiveRule) =>
  Boolean(rule) && !sameValue(rule!.value, def.platformDefault);

export const lockOf = (def: RuleDefinition, rule?: EffectiveRule) => rule?.lock ?? def.defaultLock;

export function filterRules(input: {
  query: string;
  category: RuleCategory | "all";
  show: RuleShow;
  effective: EffectiveRule[];
  scheduled: Set<string>;
}): RuleDefinition[] {
  const words = input.query.toLowerCase().split(/\s+/).filter(Boolean);
  return RULE_CATALOG.filter((d) => {
    const rule = input.effective.find((e) => e.key === d.key);
    if (words.length) {
      const text = `${d.label} ${d.help} ${RULE_CATEGORY_LABELS[d.category]}`.toLowerCase();
      if (!words.every((w) => text.includes(w))) return false;
    } else if (input.category !== "all" && d.category !== input.category) return false;
    switch (input.show) {
      case "changed": return isChanged(d, rule);
      case "scheduled": return input.scheduled.has(d.key);
      case "locked": return lockOf(d, rule) === "operator";
      case "agency": return lockOf(d, rule) === "agency";
      default: return true;
    }
  });
}

export interface UpcomingChange {
  id: string;
  /** Passed back unchanged when cancelling, so the new row lands on the same instant. */
  effectiveFrom: string;
  /** The value in force from that time (the platform default for a reset). */
  value: RuleValue;
  /** True when this change is a reset back to the platform default. */
  clears: boolean;
  /** The value in force just before this change. */
  before: RuleValue;
  /** True when "just before" was no override at all: cancelling must clear, not set. */
  beforeClears: boolean;
}

/** Future agency-wide changes that will really change the value, soonest first. */
export function upcomingChanges(def: RuleDefinition, history: RuleValueRow[], now: Date): UpcomingChange[] {
  const rows = history
    .filter((r) => r.key === def.key && r.siteId === null && (r.value !== null || r.clearsValue))
    .sort((a, b) => Date.parse(a.effectiveFrom) - Date.parse(b.effectiveFrom) || Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.seq - b.seq);
  let value: RuleValue = def.platformDefault;
  let overridden = false;
  const out: UpcomingChange[] = [];
  rows.forEach((r, i) => {
    const at = Date.parse(r.effectiveFrom);
    const next = rows[i + 1];
    if (next && Date.parse(next.effectiveFrom) === at) return; // superseded at the same instant
    const nextValue = r.clearsValue ? def.platformDefault : r.value!;
    const nextOverridden = !r.clearsValue;
    if (at > now.getTime() && (!sameValue(nextValue, value) || nextOverridden !== overridden))
      out.push({
        id: r.id,
        effectiveFrom: r.effectiveFrom,
        value: nextValue,
        clears: r.clearsValue,
        before: value,
        beforeClears: !overridden,
      });
    value = nextValue;
    overridden = nextOverridden;
  });
  return out;
}

export type RuleSave = Pick<SetRuleInput, "key" | "value" | "clearValue">;

/**
 * What to save when several settings are edited together. A setting put back
 * with "Use defaults" clears its override, and is skipped when it has none;
 * writing the default as a value would pin it.
 */
export function rulesToSave(
  edits: { def: RuleDefinition; value: RuleValue; reset: boolean }[],
  effective: EffectiveRule[],
): RuleSave[] {
  return edits.flatMap(({ def, value, reset }): RuleSave[] => {
    const rule = effective.find((r) => r.key === def.key);
    if (reset) return rule && rule.source !== "default" ? [{ key: def.key, value: null, clearValue: true }] : [];
    return sameValue(value, rule?.value ?? def.platformDefault) ? [] : [{ key: def.key, value }];
  });
}

/** A warning, never a block: settings that would work against each other. */
export function ruleAdvice(def: RuleDefinition, value: (key: string) => RuleValue): string | null {
  const num = (key: string) => Number(value(key));
  switch (def.key) {
    case "overtime.weekly_limit_hours":
    case "overtime.approaching_hours":
      return num("overtime.approaching_hours") >= num("overtime.weekly_limit_hours")
        ? "The approaching-overtime notice would come at or after the weekly limit."
        : null;
    case "accountability.warning_levels":
    case "accountability.writeup_threshold": {
      const levels = value("accountability.warning_levels");
      return Array.isArray(levels) && levels.some((n) => n >= num("accountability.writeup_threshold"))
        ? "A warning at or past the write-up point would come too late."
        : null;
    }
    case "prn.followup_minutes":
    case "prn.reminder_repeat_minutes":
      return num("prn.reminder_repeat_minutes") > num("prn.followup_minutes")
        ? "Reminders would repeat less often than the follow-up is due."
        : null;
    default:
      return null;
  }
}

export interface RuleDiff {
  def: RuleDefinition;
  from: EffectiveRule;
  to: EffectiveRule;
  valueDiffers: boolean;
  lockDiffers: boolean;
}

export function diffRules(from: EffectiveRule[], to: EffectiveRule[]): RuleDiff[] {
  return RULE_CATALOG.flatMap((def) => {
    const a = from.find((r) => r.key === def.key);
    const b = to.find((r) => r.key === def.key);
    if (!a || !b) return [];
    const valueDiffers = !sameValue(a.value, b.value);
    const lockDiffers = a.lock !== b.lock;
    return valueDiffers || lockDiffers ? [{ def, from: a, to: b, valueDiffers, lockDiffers }] : [];
  });
}

/** One change, agency by agency. A failure never stops or hides the others. */
export async function applyToAgencies(
  store: RulesStore,
  agencyIds: string[],
  change: Omit<SetRuleInput, "agencyId">,
): Promise<{ saved: string[]; failed: { agencyId: string; message: string }[] }> {
  const saved: string[] = [];
  const failed: { agencyId: string; message: string }[] = [];
  for (const agencyId of agencyIds) {
    try {
      await store.setRule({ ...change, agencyId });
      saved.push(agencyId);
    } catch (err) {
      failed.push({ agencyId, message: err instanceof Error ? err.message : "Could not save." });
    }
  }
  return { saved, failed };
}
