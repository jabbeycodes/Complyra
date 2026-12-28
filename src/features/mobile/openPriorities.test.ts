import { test } from "node:test";
import assert from "node:assert/strict";
import type { Requirement } from "../../domain";
import { openPrioritiesForHome } from "./MobileOpenPriorities";

const row = (id: string, site: string, status: string, due = "2026-12-01"): Requirement =>
  ({ id, title: id, person: "Site-wide", site, status, due } as unknown as Requirement);

test("open priorities: this home only, urgent first, nothing without a home", () => {
  const items = [
    row("review", "Cedar House", "Pending review", "2026-11-01"),
    row("expired", "Cedar House", "Expired"),
    row("other-home", "Willow House", "Overdue"),
    row("late-b", "Cedar House", "Overdue", "2026-12-05"),
    row("late-a", "Cedar House", "Overdue", "2026-12-02"),
    row("fine", "Cedar House", "Complete"),
  ];
  assert.deepEqual(
    openPrioritiesForHome(items, "Cedar House").map((r) => r.id),
    ["late-a", "late-b", "expired", "review"],
  );
  assert.deepEqual(openPrioritiesForHome(items, null), []);
});
