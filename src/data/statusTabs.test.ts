/** Run: node --import tsx --test src/data/statusTabs.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { REQUIREMENT_STATUS_TABS, matchesStatusTab } from "./statusTabs";

test("every requirement status lands under exactly one tab", () => {
  for (const status of ["Compliant", "Due soon", "Upcoming", "Overdue", "Expired", "Pending review"]) {
    const tabs = REQUIREMENT_STATUS_TABS.filter((tab) => matchesStatusTab(status, tab));
    assert.equal(tabs.length, 1, status);
  }
});

test("Expired counts under Overdue", () => {
  assert.equal(matchesStatusTab("Expired", "Overdue"), true);
  assert.equal(matchesStatusTab("Overdue", "Expired"), false);
});
