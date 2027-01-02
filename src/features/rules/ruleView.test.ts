import { test } from "node:test";
import assert from "node:assert/strict";
import { RULE_BY_KEY, formatRuleValue, resolveAllRules, resolveRule, type RuleValueRow } from "../../data/rules";
import { LocalRulesStore } from "../../data/rulesStore";
import { applyToAgencies, diffRules, filterRules, isChanged, ruleAdvice, rulesToSave, upcomingChanges } from "./ruleView";

const LIMIT = "overtime.weekly_limit_hours";
const limit = RULE_BY_KEY.get(LIMIT)!;
const row = (over: Partial<RuleValueRow>): RuleValueRow => ({
  id: "r", seq: 0, agencyId: "a", siteId: null, key: LIMIT, value: 45, clearsValue: false, lock: null, effectiveFrom: "2026-01-01T00:00:00Z",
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

test("a scheduled reset is listed as a return to the platform default", () => {
  const at = "2026-07-01T00:00:00Z";
  const clear = row({ id: "clr", value: null, clearsValue: true, effectiveFrom: at, createdAt: "2026-05-01T00:00:00Z" });
  const found = upcomingChanges(limit, [clear, row({})], now);
  assert.deepEqual(
    found.map((c) => [c.value, c.before, c.clears, c.beforeClears, c.effectiveFrom]),
    [[40, 45, true, false, at]],
  );
  // Cancelling the reset restores the override, and the resolver agrees.
  const undo = row({ id: "u", value: 45, effectiveFrom: at, createdAt: "2026-05-02T00:00:00Z" });
  assert.deepEqual(upcomingChanges(limit, [undo, clear, row({})], now), []);
  assert.equal(resolveRule([row({}), clear, undo], LIMIT, { agencyId: "a", at: new Date("2026-08-01") }).value, 45);
});

test("cancelling a change back to no override is a reset, not a pin", () => {
  const at = "2026-07-01T00:00:00Z";
  const scheduled = row({ id: "s", value: 50, effectiveFrom: at, createdAt: "2026-05-01T00:00:00Z" });
  const found = upcomingChanges(limit, [scheduled], now);
  assert.deepEqual(found.map((c) => [c.value, c.before, c.beforeClears]), [[50, 40, true]]);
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

test("applying a reset clears the override instead of pinning the default", async () => {
  let tick = Date.parse("2026-06-01T00:00:00Z");
  const store = new LocalRulesStore(
    { userId: "u", fullName: "Op", isOperator: true, adminOfAgencyId: null, memberOfAgencyIds: ["z"] },
    () => new Date((tick += 60_000)),
  );
  await store.setRule({ agencyId: "z", key: LIMIT, value: 44, reason: "Contract" });
  const result = await applyToAgencies(store, ["z"], { key: LIMIT, value: null, clearValue: true, reason: "Reset" });
  assert.deepEqual(result, { saved: ["z"], failed: [] });
  const eff = (await store.effectiveRules("z")).find((r) => r.key === LIMIT)!;
  assert.equal(eff.value, 40);
  assert.equal(eff.source, "default");
});

test("putting event deadlines back to default clears each override and writes nothing for the rest", () => {
  const approve = RULE_BY_KEY.get("events.high_approve_hours")!;
  const followUp = RULE_BY_KEY.get("events.high_followup_hours")!;
  const close = RULE_BY_KEY.get("events.high_close_days")!;
  const effective = resolveAllRules([
    row({ key: approve.key, value: 12 }),
    // Pinned to today's default by the old button: it still needs clearing.
    row({ key: followUp.key, value: followUp.platformDefault }),
  ], "a", null, now);
  const edits = [approve, followUp, close].map((def) => ({ def, value: def.platformDefault, reset: true }));
  assert.deepEqual(rulesToSave(edits, effective), [
    { key: approve.key, value: null, clearValue: true },
    { key: followUp.key, value: null, clearValue: true },
  ]);
});

test("a typed deadline is saved as a value, and an unchanged one is not saved", () => {
  const approve = RULE_BY_KEY.get("events.high_approve_hours")!;
  const close = RULE_BY_KEY.get("events.high_close_days")!;
  const effective = resolveAllRules([], "a", null, now);
  assert.deepEqual(rulesToSave([
    { def: approve, value: 6, reset: false },
    { def: close, value: close.platformDefault, reset: false },
  ], effective), [{ key: approve.key, value: 6 }]);
});

test("applying to several agencies reports the ones that failed and keeps the rest", async () => {
  const store = new LocalRulesStore({ userId: "u", fullName: "Op", isOperator: true, adminOfAgencyId: null, memberOfAgencyIds: [] });
  const real = store.setRule.bind(store);
  store.setRule = async (input) => { if (input.agencyId === "bad") throw new Error("No"); return real(input); };
  const result = await applyToAgencies(store, ["x", "bad", "y"], { key: LIMIT, value: 44, reason: "Contract" });
  assert.deepEqual(result, { saved: ["x", "y"], failed: [{ agencyId: "bad", message: "No" }] });
  assert.equal((await store.effectiveRules("y")).find((r) => r.key === LIMIT)!.value, 44);
});
