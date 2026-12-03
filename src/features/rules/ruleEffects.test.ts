import { test } from "node:test";
import assert from "node:assert/strict";
import { RULE_BY_KEY } from "../../data/rules";
import { RULE_EFFECT_NOTES } from "./ruleEffects";

test("rules without a full live effect say so, and only real rules are named", () => {
  for (const key of Object.keys(RULE_EFFECT_NOTES)) assert.ok(RULE_BY_KEY.has(key), key);
  for (const key of ["writeup_threshold", "warning_levels", "reset_after_writeup", "dispute_window_days"])
    assert.match(RULE_EFFECT_NOTES[`accountability.${key}`], /not applied yet/i);
  assert.equal(RULE_EFFECT_NOTES["prn.frequency_review_count"], undefined);
});
