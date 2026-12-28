import { test } from "node:test";
import assert from "node:assert/strict";
import { taskHouseSuffix } from "./taskText";

test("a task that already names its house does not name it twice", () => {
  assert.equal(taskHouseSuffix({ detail: "Cedar House · due 2026-09-15", siteName: "Cedar House" }), "");
  assert.equal(taskHouseSuffix({ detail: "Due 2026-09-15", siteName: "Cedar House" }), " · Cedar House");
  assert.equal(taskHouseSuffix({ detail: "Ellis Hart" }), "");
});

test("a house whose name only starts the same is still named", () => {
  assert.equal(taskHouseSuffix({ detail: "Cedar House Annex · due 2026-09-15", siteName: "Cedar House" }), " · Cedar House");
});
