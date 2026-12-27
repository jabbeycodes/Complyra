import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { IspProgramTask, IspProgramView } from "../../data/shiftNotes";
import { PlanGoalList, PlanToday, PlanTodayLine, TaskGoalLine } from "./IspPlanParts";

const task = (patch: Partial<IspProgramTask>): IspProgramTask => ({
  id: "t1", programId: "p", title: "Pack lunch", instructions: "Offer two choices.", sortOrder: 0, ...patch,
});
const plan = (tasks: IspProgramTask[]) => ({ sourceUploadId: "up", goalService: "PCSP outcomes: Cook at home", tasks }) as IspProgramView;
const text = (node: React.ReactElement) =>
  renderToStaticMarkup(node).replace(/<svg.*?<\/svg>/g, "").replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

test("the goal is its own statement, not the task's instructions", () => {
  const row = task({ section: "outcome", groupTitle: "Cook at home" });
  assert.equal(text(<TaskGoalLine task={row} program={plan([row])} />), "|Goal:| Cook at home|");
});

test("a task with no goal says so, and only an authorized person gets the button", () => {
  const program = plan([task({})]);
  const staff = text(<PlanGoalList program={program} />);
  assert.match(staff, /No goal recorded for this task/);
  assert.doesNotMatch(staff, /Add the goal/);
  assert.match(text(<PlanGoalList program={program} onAddGoal={() => {}} />), /Add the goal/);
});

test("each state of today carries words as well as an icon", () => {
  const day = {
    state: "due" as const,
    summary: "1 shift entry due, not recorded",
    rows: [
      { id: "day", label: "Day", state: "due" as const, text: "Due, not recorded. Was due by 2:30 p.m." },
      { id: "evening", label: "Evening", state: "not_due" as const, text: "Not due yet. Due by 10:30 p.m." },
    ],
  };
  const html = renderToStaticMarkup(<PlanToday day={day} />);
  assert.equal((html.match(/<svg/g) ?? []).length, 2);
  assert.match(text(<PlanToday day={day} />), /Day:\| Due, not recorded.*Evening:\| Not due yet/);
  assert.match(text(<PlanTodayLine day={day} />), /Today: 1 shift entry due, not recorded/);
});
