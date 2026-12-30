import assert from "node:assert/strict";
import { test } from "node:test";
import type { PersonalWorkItem } from "./dashboard";
import { taskDueText } from "../features/mobile/taskText";
import { taskGroups, taskSectionId, taskTarget } from "./taskQueue";

const TODAY = "2026-09-12";
const task = (partial: Partial<PersonalWorkItem>): PersonalWorkItem => ({
  id: "t",
  kind: "requirement",
  title: "Task",
  detail: "",
  tone: "due",
  ...partial,
});

/* T837: My Tasks was one flat list. */

test("tasks fall under Overdue, Today, Upcoming, No due date and Needs review, in that order", () => {
  const groups = taskGroups(
    [
      task({ id: "review", tone: "review", dueOn: "2026-09-01" }),
      task({ id: "undated", kind: "training" }),
      task({ id: "later", dueOn: "2026-09-13" }),
      task({ id: "today", dueOn: TODAY }),
      task({ id: "late", tone: "overdue", dueOn: "2026-09-11" }),
    ],
    TODAY,
  );
  assert.deepEqual(
    groups.map((group) => [group.label, group.items.map((item) => item.id)]),
    [
      ["Overdue", ["late"]],
      ["Today", ["today"]],
      ["Upcoming", ["later"]],
      ["No due date", ["undated"]],
      ["Needs review", ["review"]],
    ],
  );
});

test("a heading shows only when it has tasks, and every task shows exactly once", () => {
  const items = [
    task({ id: "a", tone: "overdue" }),
    task({ id: "b", tone: "overdue", dueOn: "2026-08-07" }),
    task({ id: "c", dueOn: "2026-09-18" }),
  ];
  const groups = taskGroups(items, TODAY);
  assert.deepEqual(groups.map((group) => group.label), ["Overdue", "Upcoming"]);
  assert.deepEqual(
    groups.flatMap((group) => group.items.map((item) => item.id)).sort(),
    ["a", "b", "c"],
  );
  assert.deepEqual(taskGroups([], TODAY), []);
});

test("inside a group the earliest due date leads and undated tasks follow", () => {
  const [overdue] = taskGroups(
    [
      task({ id: "undated", tone: "overdue" }),
      task({ id: "newer", tone: "overdue", dueOn: "2026-09-10" }),
      task({ id: "older", tone: "overdue", dueOn: "2026-08-07" }),
    ],
    TODAY,
  );
  assert.deepEqual(overdue.items.map((item) => item.id), ["older", "newer", "undated"]);
});

test("a row says when its task is due, unless the task already says so", () => {
  assert.equal(taskDueText(task({ dueOn: TODAY }), TODAY), "due today");
  assert.equal(taskDueText(task({ dueOn: "2026-09-18" }), TODAY), "due Sep 18, 2026");
  assert.equal(taskDueText(task({ tone: "overdue", dueOn: "2026-09-01" }), TODAY), "was due Sep 1, 2026");
  assert.equal(taskDueText(task({ detail: "Cedar House · due 2026-09-07", dueOn: "2026-09-07" }), TODAY), "");
  assert.equal(taskDueText(task({}), TODAY), "");
});

/* T837: every task opened the person's chart at its top. */

test("a requirement opens its own details, whoever it is about", () => {
  assert.deepEqual(taskTarget(task({ requirementId: "r1", personName: "Ellis Hart" })), {
    to: "requirement",
    requirementId: "r1",
  });
  assert.deepEqual(taskTarget(task({ kind: "review", requirementId: "r2" })), {
    to: "requirement",
    requirementId: "r2",
  });
});

test("a document to sign opens the chart at that document", () => {
  assert.deepEqual(
    taskTarget(task({ kind: "acknowledgment", obligationId: "ob-9", personName: "Ellis Hart" })),
    { to: "chart", personName: "Ellis Hart", section: taskSectionId("ob-9") },
  );
});

test("an acknowledgment sheet opens that sheet", () => {
  assert.deepEqual(
    taskTarget(task({ kind: "acknowledgment", packetId: "p1", personName: "Ellis Hart" })),
    { to: "sheet", packetId: "p1", personName: "Ellis Hart" },
  );
});

test("training opens the checklist; equipment opens the log on the month that is owed", () => {
  assert.deepEqual(taskTarget(task({ kind: "training", personName: "Ellis Hart" })), {
    to: "chart",
    personName: "Ellis Hart",
    section: "chart-my-training",
  });
  assert.deepEqual(
    taskTarget(task({ kind: "monthly", personName: "Ellis Hart", monthKey: "2026-08" })),
    { to: "chart", personName: "Ellis Hart", section: "chart-equipment", monthKey: "2026-08" },
  );
});

test("a home's checks and its site review open that home's panel", () => {
  assert.deepEqual(
    taskTarget(task({ kind: "monthly", siteName: "Cedar House", monthKey: "2026-08" })),
    { to: "site", siteName: "Cedar House", section: "site-monthly", monthKey: "2026-08" },
  );
  assert.deepEqual(taskTarget(task({ kind: "site_review", siteName: "Cedar House" })), {
    to: "site",
    siteName: "Cedar House",
    section: "site-review",
  });
});
