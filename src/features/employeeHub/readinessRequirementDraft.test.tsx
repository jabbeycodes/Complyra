/** Mapping a Team Compliance requirement to a DMH check (audit item C1). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { draftFromRequirement, emptyRequirementDraft, requirementInputFromDraft } from "./readinessRequirementDraft";

const base = { ...emptyRequirementDraft(), key: " chk-5-13 ", label: "Abuse", kind: "training" as const };

test("an unmapped new requirement leaves the mapping out", () => {
  const { input } = requirementInputFromDraft(base);
  assert.equal(input!.dmhRequirementId, undefined);
  assert.equal(input!.key, "chk-5-13");
});

test("a mapped requirement carries names, interval and roles", () => {
  const { input } = requirementInputFromDraft({ ...base, dmhRequirementId: "abuse-neglect-training-annual", recordKeys: " chk-5-13, , ane ", dueEveryDays: "365", roleKeys: ["dsp"] });
  assert.deepEqual(
    [input!.dmhRequirementId, input!.dmhRecordKeys, input!.dueEveryDays, input!.requiredRoleKeys],
    ["abuse-neglect-training-annual", ["chk-5-13", "ane"], 365, ["dsp"]],
  );
});

test("unmapping an existing requirement clears it", () => {
  const draft = draftFromRequirement({ id: "r1", agencyId: "a", key: "cpr", label: "CPR", kind: "certificate", dueEveryDays: 730, requiredRoleKeys: ["dsp"], active: true, dmhRequirementId: "first-aid-cpr-biennial", dmhRecordKeys: ["CPR"] });
  assert.equal(draft.recordKeys, "CPR");
  const { input } = requirementInputFromDraft({ ...draft, dmhRequirementId: "" });
  assert.equal(input!.id, "r1");
  assert.equal(input!.dmhRequirementId, null);
});

test("the wrong kind, a bad interval or a blank key is refused", () => {
  assert.match(requirementInputFromDraft({ ...base, kind: "acknowledgment", dmhRequirementId: "abuse-neglect-training-annual" }).error!, /training/);
  assert.match(requirementInputFromDraft({ ...base, dueEveryDays: "0" }).error!, /days/);
  assert.match(requirementInputFromDraft({ ...base, dueEveryDays: "1.5" }).error!, /days/);
  assert.match(requirementInputFromDraft({ ...base, key: " " }).error!, /required/);
});
