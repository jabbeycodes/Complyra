import assert from "node:assert/strict";
import { test } from "node:test";
import { clearedLine, siteReadyLine } from "./rosterState";

test("T773: the house's sentence accounts for every staff member", () => {
  assert.equal(
    siteReadyLine({ ready: 1, withChecklist: 7, unread: 1, total: 10 }, "Cedar House"),
    "1 of 10 staff is ready to work in-ratio at Cedar House. 2 have no in-home checklist here yet. 1 training record could not be read.",
  );
  assert.equal(
    siteReadyLine({ ready: 3, withChecklist: 3, unread: 0, total: 3 }, "Cedar House"),
    "3 of 3 staff are ready to work in-ratio at Cedar House.",
  );
  assert.equal(siteReadyLine({ ready: 0, withChecklist: 0, unread: 0, total: 0 }, "Oak House"), "No staff work at Oak House yet.");
});

test("T773: the Training page's sentence", () => {
  assert.equal(clearedLine(1, 12), "1 of 12 staff is cleared to work in-ratio.");
  assert.equal(clearedLine(0, 12), "0 of 12 staff are cleared to work in-ratio.");
});
