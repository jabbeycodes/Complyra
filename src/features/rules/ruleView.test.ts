import { test } from "node:test";
import assert from "node:assert/strict";
import { RULE_BY_KEY, formatRuleValue, resolveAllRules, resolveRule, type RuleValueRow } from "../../data/rules";
import { LocalRulesStore } from "../../data/rulesStore";
import { applyToAgencies, diffRules, filterRules, isChanged, ruleAdvice, upcomingChanges } from "./ruleView";

const LIMIT = "overtime.weekly_limit_hours";
const limit = RULE_BY_KEY.get(LIMIT)!;
const row = (over: Partial<RuleValueRow>): RuleValueRow => ({
  id: "r", agencyId: "a", siteId: null, key: LIMIT, value: 45, lock: null, effectiveFrom: "2026-01-01T00:00:00Z",
  reason: "x", setByName: "Op", setAsOperator: true, createdAt: "2026-01-01T00:00:00Z", ...over,
});
const now = new Date("2026-06-01T00:00:00Z");

test("a value put back to the default does not count as changed", () => {
  assert.equal(isChanged(limit, { key: LIMIT, value: 40, lock: "operator", source: "agency" }), false);
  assert.equal(isChanged(limit, { key: LIMIT, value: 45, lock: "operator", source: "agency" }), true);
});

test("one of a unit reads as singular", () => {
  assert.equal(formatRuleValue(RULE_BY_KEY.get("overtime.tolerance_hours")!, 1), "1 hour");
  assert.equal(formatRuleValue(limit, 40), "40 hours");
});

test("search looks in label, help and category and ignores the chosen category", () => {
  const found = filterRules({ query: "shift note", category: "overtime", show: "all", effective: [], scheduled: new Set() });
  assert.deepEqual(found.map((d) => d.key), ["documentation.note_grace_minutes"]);
  assert.ok(filterRules({ query: "overtime", category: "all", show: "all", effective: [], scheduled: new Set() }).length >= 4);
});

test("filters show changed, scheduled, or locked settings only", () => {
  const effective = resolveAllRules([row({})], "a", null, now);
  const get = (show: "changed" | "scheduled" | "locked" | "agency") =>
    filterRules({ query: "", category: "all", show, effective, scheduled: new Set(["prn.followup_minutes"]) }).map((d) => d.key);
  assert.deepEqual(get("changed"), [LIMIT]);
  assert.deepEqual(get("scheduled"), ["prn.followup_minutes"]);
  assert.ok(get("locked").includes(LIMIT) && !get("agency").includes(LIMIT));
});

test("a scheduled change is listed until a later row at the same time cancels it", () => {
  const at = "2026-07-01T00:00:00Z";
  const scheduled = row({ id: "s", value: 50, effectiveFrom: at, createdAt: "2026-05-01T00:00:00Z" });
  const found = upcomingChanges(limit, [scheduled, row({})], now);
  assert.deepEqual(found.map((c) => [c.value, c.before, c.effectiveFrom]), [[50, 45, at]]);
  const cancel = row({ id: "c", value: 45, effectiveFrom: at, createdAt: "2026-05-02T00:00:00Z" });
  assert.deepEqual(upcomingChanges(limit, [cancel, scheduled, row({})], now), []);
  assert.equal(resolveRule([scheduled, row({}), cancel], LIMIT, { agencyId: "a", at: new Date("2026-08-01") }).value, 45);
});

test("settings that contradict each other are explained", () => {
  const with_ = (key: string, value: number | number[]) => (k: string) => (k === key ? value : RULE_BY_KEY.get(k)!.platformDefault);
  assert.equal(ruleAdvice(limit, with_("", 0)), null);
  assert.match(ruleAdvice(limit, with_(LIMIT, 30))!, /notice/i);
  assert.match(ruleAdvice(RULE_BY_KEY.get("accountability.warning_levels")!, with_("accountability.warning_levels", [5, 12]))!, /write-up/i);
  assert.match(ruleAdvice(RULE_BY_KEY.get("prn.reminder_repeat_minutes")!, with_("prn.reminder_repeat_minutes", 90))!, /follow-up/i);
});

test("copying lists only settings whose value or lock differs", () => {
  const from = resolveAllRules([row({ agencyId: "a" }), row({ agencyId: "a", key: "prn.followup_minutes", value: null, lock: "operator" })], "a", null, now);
  const to = resolveAllRules([], "b", null, now);
  const diff = diffRules(from, to);
  assert.deepEqual(diff.map((d) => [d.def.key, d.valueDiffers, d.lockDiffers]), [["prn.followup_minutes", false, true], [LIMIT, true, false]]);
});

test("applying to several agencies reports the ones that failed and keeps the rest", async () => {
  const store = new LocalRulesStore({ userId: "u", fullName: "Op", isOperator: true, adminOfAgencyId: null, memberOfAgencyIds: [] });
  const real = store.setRule.bind(store);
  store.setRule = async (input) => { if (input.agencyId === "bad") throw new Error("No"); return real(input); };
  const result = await applyToAgencies(store, ["x", "bad", "y"], { key: LIMIT, value: 44, reason: "Contract" });
  assert.deepEqual(result, { saved: ["x", "y"], failed: [{ agencyId: "bad", message: "No" }] });
  assert.equal((await store.effectiveRules("y")).find((r) => r.key === LIMIT)!.value, 44);
});
