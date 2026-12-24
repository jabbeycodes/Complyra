import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkspaceView } from "./localApi";
import { plainWorkspace } from "./plainWorkspace";

const typed = "Sample <b>Bold</b> Person";
const view = {
  individuals: [{ id: "p1", name: typed, profile: { legalName: typed } }],
  planStacks: [{ individualId: "p1", individualName: typed, profile: { legalName: typed } }],
  requirements: [{ id: "r1", person: typed }, { id: "r2", person: "Site-wide" }],
  plans: [{ id: "d1", person: typed }],
  activity: [{ id: "a1", text: `Chart opened for ${typed}`, detail: "" }],
} as unknown as WorkspaceView;

test("T728: every copy of a name is cleaned the same way, so names still match each other", () => {
  const plain = plainWorkspace(view);
  assert.equal(plain.individuals[0].name, "Sample Bold Person");
  assert.equal(plain.requirements[0].person, plain.individuals[0].name);
  assert.equal(plain.plans[0].person, plain.individuals[0].name);
  assert.equal(plain.planStacks[0].individualName, plain.individuals[0].name);
  assert.equal(plain.activity[0].text, "Chart opened for Sample Bold Person");
  assert.equal(plain.requirements[1].person, "Site-wide");
});

test("T728: the profile keeps the name as typed, and the loaded rows are not changed", () => {
  const plain = plainWorkspace(view);
  assert.equal(plain.planStacks[0].profile.legalName, typed);
  assert.equal(view.individuals[0].name, typed);
});
