import { test } from "node:test";
import assert from "node:assert/strict";
import { coverProfileForSave, emptyProfile } from "./planStack";
import type { IndividualRecord } from "./types";

const person = { id: "p-1", fullName: "Test Person", dateOfBirth: "1990-01-01" } as IndividualRecord;
const stamp = { recordedBy: "u-1", recordedByName: "A Manager", recordedAt: "2026-12-19T07:00:00.000Z" };

test("T521: a cover-page save never changes the stored Not-applicable records", () => {
  const stored = {
    mobility: "Walks with a walker",
    readinessExclusions: [{ itemKey: "setup:staff", reason: "Lives with family, no staff", ...stamp }],
  };
  // A stale screen that loaded the profile before the N/A was marked.
  const edited = { ...emptyProfile(person), phone: "555-0100", readinessExclusions: [] };
  const saved = coverProfileForSave(person, stored, edited);
  assert.equal(saved.phone, "555-0100");
  assert.deepEqual(saved.readinessExclusions, stored.readinessExclusions);
});

test("T520: a cover-page save keeps intake care details it did not edit and saves the ones it did", () => {
  const stored = { mobility: "Walks with a walker", communication: "Short phrases", risks: "Choking risk" };
  // emptyProfile carries no mobility key: the editor never loaded it.
  const withoutMobility = { ...emptyProfile(person), communication: "Uses a tablet" };
  const saved = coverProfileForSave(person, stored, withoutMobility);
  assert.equal(saved.mobility, "Walks with a walker");
  assert.equal(saved.communication, "Uses a tablet");
  assert.equal(saved.risks, "Choking risk");
});

test("coverProfileForSave works with no stored profile", () => {
  const saved = coverProfileForSave(person, null, { ...emptyProfile(person), risks: "Falls" });
  assert.equal(saved.risks, "Falls");
  assert.deepEqual(saved.readinessExclusions, []);
});
