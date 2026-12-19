/**
 * behavior.test.ts — behavior plan domain rules. D69 (2026-12-18) removed
 * the behavior log; this module carries the plan only.
 *
 * Run: node --import tsx --test src/data/behavior.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as behavior from "./behavior";
import {
  canManageBehaviorPlan,
  targetBehaviorList,
  validateBehaviorPlanDraft,
} from "./behavior";

test("behavior: gates — managers own the plan", () => {
  assert.equal(canManageBehaviorPlan("house_manager"), true);
  assert.equal(canManageBehaviorPlan("nurse"), true);
  assert.equal(canManageBehaviorPlan("dsp"), false);
});

test("behavior: plan validation names the missing pieces", () => {
  assert.deepEqual(
    validateBehaviorPlanDraft({
      targetBehaviors: "Verbal outbursts",
      interventions: "Offer a break",
      crisisSteps: "1. Step back",
    }),
    [],
  );
  assert.ok(
    validateBehaviorPlanDraft({
      targetBehaviors: "",
      interventions: "",
      crisisSteps: "",
    }).length === 3,
  );
});

test("behavior: target list splits plan lines", () => {
  assert.deepEqual(
    targetBehaviorList({ targetBehaviors: " Yelling \n\nLeaving the area " }),
    ["Yelling", "Leaving the area"],
  );
});

test("behavior: D69 — the behavior log domain is gone", () => {
  const exported = behavior as unknown as Record<string, unknown>;
  for (const name of [
    "BEHAVIOR_INTENSITIES",
    "canRecordBehavior",
    "canCorrectBehaviorEntry",
    "validateBehaviorEntryDraft",
    "validateBehaviorCorrection",
    "summarizeBehaviorEntries",
    "buildBehaviorEntryRow",
    "behaviorEntryFromRow",
  ]) {
    assert.equal(exported[name], undefined, `${name} must not be exported`);
  }
});
