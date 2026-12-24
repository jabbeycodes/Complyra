import { test } from "node:test";
import assert from "node:assert/strict";
import { activeFilterSummary, requirementListEmpty, scopeHomesText } from "./emptyScope";

test("T629: a filtered Review queue that hides items never reads as all-clear", () => {
  const empty = requirementListEmpty({ page: "Review queue", filters: ["Maple House"], inScope: 1 });
  assert.equal(empty.filtered, true);
  assert.equal(empty.mark, "quiet");
  assert.equal(empty.title, "Nothing waiting for review matches these filters");
  assert.match(empty.text, /Showing only: Maple House\./);
  assert.match(empty.text, /1 item waiting for review in your scope is outside these filters/);
});

test("T629: an empty Review queue across the whole scope is the one all-clear", () => {
  const empty = requirementListEmpty({ page: "Review queue", filters: [], inScope: 0 });
  assert.equal(empty.filtered, false);
  assert.equal(empty.mark, "check");
  assert.equal(empty.title, "Nothing is waiting for review");
});

test("T629: filters that hide nothing do not claim to hide anything", () => {
  const empty = requirementListEmpty({ page: "Requirements", filters: ["search “fire”"], inScope: 0 });
  assert.equal(empty.filtered, false);
  assert.equal(empty.title, "No requirements yet");
  assert.notEqual(empty.mark, "check");
});

test("T630: Requirements filtered-empty names every filter and the hidden count", () => {
  const empty = requirementListEmpty({
    page: "Requirements",
    filters: ["Cedar House", "search “fire”", "Overdue"],
    inScope: 12,
  });
  assert.equal(empty.title, "No requirements match these filters");
  assert.match(empty.text, /Cedar House · search “fire” · Overdue/);
  assert.match(empty.text, /12 requirements in your scope are outside these filters/);
});

test("T630: category and audit pages word their own true-empty", () => {
  assert.equal(requirementListEmpty({ page: "Training", filters: [], inScope: 0 }).title, "No Training requirements");
  assert.equal(requirementListEmpty({ page: "Audit center", filters: [], inScope: 0 }).title, "No requirements in your scope");
  const audit = requirementListEmpty({ page: "Audit center", filters: ["due Sep 1, 2026 to Sep 30, 2026"], inScope: 3 });
  assert.equal(audit.filtered, true);
  assert.match(audit.text, /3 requirements in your scope are outside these filters/);
});

test("activeFilterSummary drops blanks", () => {
  assert.equal(activeFilterSummary([null, "A", "", false, "B", undefined]), "A · B");
});

test("T657: a hidden count names the homes it covers", () => {
  assert.equal(scopeHomesText(24, true), "the whole agency");
  assert.equal(scopeHomesText(2, false), "the 2 homes you can see");
  assert.equal(scopeHomesText(1, false), "the 1 home you can see");
  assert.equal(scopeHomesText(0, false), "no homes assigned");
  const empty = requirementListEmpty({
    page: "Requirements",
    filters: ["Cedar House"],
    inScope: 6,
    scope: scopeHomesText(2, false),
  });
  assert.match(empty.text, /6 requirements in your scope \(the 2 homes you can see\) are outside these filters\./);
});
