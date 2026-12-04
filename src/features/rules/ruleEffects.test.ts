import { test } from "node:test";
import assert from "node:assert/strict";
import { RULE_BY_KEY } from "../../data/rules";
import { RULE_EFFECT_NOTES } from "./ruleEffects";

test("rules without a full live effect say so, and only real rules are named", () => {
  for (const key of Object.keys(RULE_EFFECT_NOTES)) assert.ok(RULE_BY_KEY.has(key), key);
  // The points ledger applies every accountability rule.
  assert.deepEqual(Object.keys(RULE_EFFECT_NOTES).filter((key) => key.startsWith("accountability.")), []);
  assert.equal(RULE_EFFECT_NOTES["prn.frequency_review_count"], undefined);
});
