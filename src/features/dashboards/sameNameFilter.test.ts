/** Two Individuals may share a name: the person filter must be able to hold ONE of them, by ID. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { focusedIndividual } from "../scores/ComplianceScoresPanel";
import { EMPTY_FILTERS, applyFilters, filtersActive } from "./dashboardFilters";
import type { WorkItem } from "./workItems";

const NAME = "Same Name";
const item = (id: string, kind: WorkItem["subject"]["kind"], subjectId: string | null) =>
  ({ id, type: "requirement", title: id, detail: "", subject: { kind, id: subjectId, name: NAME }, siteId: "a",
    siteName: "Home A", status: "overdue", dueOn: null, drill: { kind: "site", siteId: "a" } }) as WorkItem;
const pool = [item("a", "individual", "first"), item("b", "individual", "second"), item("c", "staff", "first"), item("d", "individual", null)];
const ids = (patch: object) => applyFilters(pool, { ...EMPTY_FILTERS, person: NAME, ...patch }, "2026-12-05").map((row) => row.id);

test("a chosen Individual narrows the lists to their own items", () => {
  assert.deepEqual(ids({ individualId: "first" }), ["a"], "not the other one's, not a staff member's, not a row with no ID");
  assert.deepEqual(ids({ individualId: "second" }), ["b"]);
  assert.deepEqual(ids({}), ["a", "b", "c", "d"], "a typed name is still a search");
  assert.equal(filtersActive({ ...EMPTY_FILTERS, person: NAME, individualId: "first" }), 1);
});

test("the scores follow the chosen Individual and never fall back to the name", () => {
  const people = ["first", "second"].map((id) => ({ id, name: NAME, siteId: "a" }));
  assert.equal(focusedIndividual(people, { person: NAME, individualId: "second" })?.id, "second");
  assert.equal(focusedIndividual(people, { person: NAME, individualId: null }), null, "the name alone fits both");
  assert.equal(focusedIndividual(people.slice(0, 1), { person: NAME, individualId: "second" }), null, "out of view: not the other one");
  assert.equal(focusedIndividual(people.slice(0, 1), { person: NAME, individualId: null })?.id, "first");
});

test("a chosen staff member narrows the lists to their own items", () => {
  assert.deepEqual(ids({ staffId: "first" }), ["c"], "not an Individual of that name, even with the same ID");
  assert.deepEqual(ids({ staffId: "nobody" }), []);
  assert.equal(filtersActive({ ...EMPTY_FILTERS, person: NAME, staffId: "first" }), 1);
  const people = [{ id: "first", name: NAME, siteId: "a" }];
  assert.equal(focusedIndividual(people, { person: NAME, individualId: null, staffId: "x" }), null, "scores never move to an Individual of that name");
});
