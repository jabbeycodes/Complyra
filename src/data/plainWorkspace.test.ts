import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkspaceView } from "./localApi";
import { requirementsVisibleTo } from "./dashboard";
import type { SessionUser } from "./types";
import { plainWorkspace } from "./plainWorkspace";

const typed = "Sample <b>Bold</b> Person";
const view = {
  sites: [{ id: "h1", name: "Sample <i>House</i>", manager: typed }],
  staff: [{ id: "s1", name: typed }],
  individuals: [{ id: "p1", name: typed, manager: typed, initials: "S<P", profile: { legalName: typed } }],
  planStacks: [{ individualId: "p1", individualName: typed, profile: { legalName: typed } }],
  requirements: [{ id: "r1", person: typed, owner: typed }, { id: "r2", person: "Site-wide", owner: "" }],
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

test("T728: staff names and avatar letters are plain too, and an owner still matches the staff list", () => {
  const plain = plainWorkspace(view);
  assert.equal(plain.individuals[0].initials, "SP");
  assert.equal(plain.individuals[0].manager, "Sample Bold Person");
  assert.equal(plain.sites[0].manager, "Sample Bold Person");
  assert.equal(plain.sites[0].name, view.sites[0].name, "a house is matched by name, so it is not changed here");
  assert.equal(plain.requirements[0].owner, plain.staff[0].name);
  // My Tasks compares the plain owner with the session's stored name.
  const session = { fullName: typed, roleKey: "dsp" } as SessionUser;
  assert.deepEqual(requirementsVisibleTo(session, plain.requirements).map((row) => row.id), ["r1"]);
});
