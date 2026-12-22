import { test } from "node:test";
import assert from "node:assert/strict";
import { addIndividualNeeds, type AddIndividualState } from "./addIndividualNeeds";
import { emptyIntakeDraftFields, intakeDraftMissing } from "../../data/intakeDrafts";

const ready: AddIndividualState = {
  mode: "manual", missingDetails: [], addingSite: false, hasFile: false, pageCount: "", effectiveOn: "2026-12-22",
  existingId: "", duplicateOpen: false,
};

test("T665: an empty form names every missing detail in plain words", () => {
  const needs = addIndividualNeeds({ ...ready, missingDetails: intakeDraftMissing(emptyIntakeDraftFields()) });
  for (const word of ["legal name", "date of birth", "program site"]) assert.ok(needs.includes(word), word);
  assert.deepEqual(addIndividualNeeds(ready), []);
});

test("T665: a name of only spaces is still missing", () => {
  assert.ok(intakeDraftMissing({ ...emptyIntakeDraftFields(), fullName: "   " }).includes("legal name"));
});

test("T665: a PCSP needs its file, a real page count and a date", () => {
  assert.deepEqual(addIndividualNeeds({ ...ready, mode: "pcsp" }), ["the PCSP file", "the page count"]);
  for (const pageCount of ["0", "-1", "1.5", "abc", "10000"]) {
    assert.deepEqual(addIndividualNeeds({ ...ready, mode: "pcsp", hasFile: true, pageCount }), ["the page count"], pageCount);
  }
  assert.deepEqual(addIndividualNeeds({ ...ready, mode: "pcsp", hasFile: true, pageCount: "12" }), []);
});

test("T665: filing for an existing Individual asks who, never the admission details", () => {
  assert.deepEqual(
    addIndividualNeeds({ ...ready, mode: "existing", missingDetails: ["legal name"], hasFile: true, pageCount: "2" }),
    ["the Individual"],
  );
});

test("T665: an unfinished new site and an unresolved duplicate both hold the button", () => {
  assert.deepEqual(addIndividualNeeds({ ...ready, addingSite: true, missingDetails: ["program site"] }), ["the new program site (create it or cancel it)"]);
  assert.match(addIndividualNeeds({ ...ready, duplicateOpen: true }).join(), /duplicate/);
});
