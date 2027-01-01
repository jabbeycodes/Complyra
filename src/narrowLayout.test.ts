import assert from "node:assert/strict";
import test from "node:test";
import { labelFor } from "./narrowLayout";

test("a cell is named by its column", () => {
  assert.equal(labelFor(["Team member", "Role", ""], 1, 1), "Role");
});
test("the title cell, unnamed columns and spanning cells carry no label", () => {
  assert.equal(labelFor(["Team member", "Role", ""], 0, 1), "");
  assert.equal(labelFor(["Team member", "Role", ""], 2, 1), "");
  assert.equal(labelFor(["Team member", "Role", ""], 1, 2), "");
  assert.equal(labelFor(["Team member"], 4, 1), "");
});
