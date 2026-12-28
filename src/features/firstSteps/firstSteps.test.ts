import { test } from "node:test";
import assert from "node:assert/strict";
import { firstStepStates, firstStepsComplete, firstStepsVisible, type FirstStepFacts } from "./firstSteps";

const NEW: FirstStepFacts = { site: false, individual: false, staff: false, shift: false, medication: false };
const DONE: FirstStepFacts = { site: true, individual: true, staff: true, shift: true, medication: true };
const states = (facts: FirstStepFacts) => firstStepStates(facts).map((step) => step.state);

test("T645: a new agency starts at the home; what needs it waits", () => {
  assert.deepEqual(states(NEW), ["next", "blocked", "todo", "blocked", "blocked"]);
  assert.equal(firstStepStates(NEW)[1].waitingFor, "Add a home first.");
});

test("each saved record moves the list on", () => {
  assert.deepEqual(states({ ...NEW, site: true }), ["done", "next", "todo", "blocked", "blocked"]);
  assert.deepEqual(states({ ...NEW, site: true, staff: true }), ["done", "next", "done", "todo", "blocked"]);
  assert.deepEqual(states({ ...DONE, medication: false }), ["done", "done", "done", "done", "next"]);
});

test("a running agency never sees the list while checks load or fail", () => {
  assert.equal(firstStepsVisible({ ...DONE, shift: null, medication: null }), false);
  assert.equal(firstStepsVisible({ ...DONE, shift: "unknown" }), false);
  assert.equal(firstStepsComplete({ ...DONE, shift: "unknown" }), false);
  assert.equal(firstStepsVisible({ ...DONE, shift: false }), true);
});

test("a failed or pending check is never shown as done or to do", () => {
  assert.deepEqual(states({ ...NEW, shift: null, medication: "unknown" }).slice(3), ["checking", "unknown"]);
});
