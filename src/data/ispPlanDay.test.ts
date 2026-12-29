import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SHIFT_STARTS, shiftBlocksFromStarts } from "./dueItems";
import {
  canAddPlanGoal,
  emptyEntriesText,
  planDay,
  planGoalGroups,
  planGoalSectionId,
  planPeriodText,
  taskGoal,
} from "./ispPlanDay";
import type { IspProgramTask, IspProgramView, ShiftNoteView } from "./shiftNotes";
import type { AloneTimeWindow } from "./types";

const TODAY = "2026-12-25";
/** Central wall clock on Dec 25 2026 (CST, UTC-6). */
const at = (hhmm: string) => new Date(`${TODAY}T${hhmm}:00-06:00`);

function task(patch: Partial<IspProgramTask> = {}): IspProgramTask {
  return { id: "t1", programId: "p1", title: "Brush teeth", instructions: "Prompt once.", sortOrder: 0, ...patch };
}
function program(patch: Partial<IspProgramView> = {}): IspProgramView {
  return {
    id: "p1", agencyId: "a", individualId: "i", planYear: "2026", name: "ISP data",
    effectiveOn: "2026-12-01", expiresOn: "2027-11-30", schedule: "per_shift", maxEntriesPerDay: 3,
    scoringMethodId: "m", status: "approved", approvedBy: "u", approvedByName: "PM", approvedAt: "2026-12-01T10:00:00Z",
    createdBy: "u", createdByName: "PM", createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T10:00:00Z",
    tasks: [task()], scoringMethod: null, ...patch,
  };
}
function note(patch: Partial<ShiftNoteView> = {}): ShiftNoteView {
  return {
    id: "n1", agencyId: "a", individualId: "i", programId: "p1", noteDate: TODAY, shift: "7a–3p",
    summary: "s", timeSpentMinutes: 480, staffUserId: "u2", staffName: "Staff One", createdAt: "2026-12-25T20:00:00Z",
    updatedAt: "2026-12-25T20:00:00Z", deletedAt: null, programName: "ISP data", scoringMethodName: "", scores: [], ...patch,
  };
}
const day = (hhmm: string, patch: Partial<Parameters<typeof planDay>[0]> = {}) =>
  planDay({
    program: program(), notes: [], now: at(hhmm), blocks: shiftBlocksFromStarts(DEFAULT_SHIFT_STARTS),
    graceMinutes: 30, staffed24h: true, aloneTime: [], ...patch,
  });

test("a task names the outcome it belongs to, apart from its instructions", () => {
  const goal = taskGoal(task({ section: "outcome", groupTitle: "Live more independently" }), program());
  assert.deepEqual(goal, { label: "Goal", text: "Live more independently" });
});

test("a protocol task names its protocol and is never called a goal", () => {
  assert.deepEqual(taskGoal(task({ section: "protocol", groupTitle: "Seizure protocol" }), program()), {
    label: "Protocol", text: "Seizure protocol",
  });
});

test("a hand-made plan's tasks carry the plan's own goal", () => {
  assert.deepEqual(taskGoal(task(), program({ goalService: " Community integration " })), {
    label: "Plan goal", text: "Community integration",
  });
});

test("the generated goal line of a PCSP plan is not a goal for a task that names none", () => {
  for (const goalService of ["PCSP outcomes: A; B", "ISP data from the current PCSP"]) {
    assert.equal(taskGoal(task(), program({ sourceUploadId: "up", goalService })), null);
  }
  assert.equal(taskGoal(task(), program({ goalService: "  " })), null);
});

test("tasks group under their goal in saved order, with unlinked tasks last", () => {
  const tasks = [
    task({ id: "x", sortOrder: 0 }),
    task({ id: "a1", sortOrder: 1, section: "outcome", groupTitle: "A" }),
    task({ id: "b1", sortOrder: 2, section: "outcome", groupTitle: "B" }),
    task({ id: "a2", sortOrder: 3, section: "outcome", groupTitle: "A" }),
  ];
  const groups = planGoalGroups(program({ sourceUploadId: "up", tasks }));
  assert.deepEqual(groups.map((g) => [g.goal?.text ?? null, g.tasks.map((t) => t.id)]), [
    ["A", ["a1", "a2"]], ["B", ["b1"]], [null, ["x"]],
  ]);
});

test("only a role that can save the goal is offered the way to add it", () => {
  const manual = program();
  const fromPcsp = program({ sourceUploadId: "up" });
  assert.equal(canAddPlanGoal(manual, { roleKey: "program_manager" }), true);
  assert.equal(canAddPlanGoal(manual, { roleKey: "dsp" }), false);
  const granted = { roleKey: "dsp", permissions: { "isp.configure": true as const } };
  assert.equal(canAddPlanGoal(fromPcsp, granted), true);
  // The hand-made plan's save checks the role, so a grant alone would be refused.
  assert.equal(canAddPlanGoal(manual, granted), false);
  assert.equal(planGoalSectionId(fromPcsp), "chart-isp-data");
  assert.equal(planGoalSectionId(manual), "chart-isp-tasks");
});

test("plan dates carry the year on both ends", () => {
  assert.equal(planPeriodText(program()), "Dec 1, 2026 – Nov 30, 2027");
});

test("before a shift's note is due the empty day reads as not due yet", () => {
  const result = day("03:25")!;
  assert.equal(result.state, "not_due");
  assert.deepEqual(result.rows.map((r) => r.state), ["not_due", "not_due", "not_due"]);
  assert.match(result.rows[0].text, /Not due yet.*2:30 p\.m\./);
  assert.match(result.rows[2].text, /6:30 a\.m\. tomorrow/);
});

test("a shift turns due only after it ends and the note grace passes", () => {
  assert.equal(day("14:29")!.rows[0].state, "not_due");
  const late = day("14:30")!;
  assert.equal(late.rows[0].state, "due");
  assert.equal(late.state, "due");
  assert.match(late.rows[0].text, /not recorded/i);
});

test("a recorded shift says who recorded it and how many tasks were scored", () => {
  const result = day("15:00", { notes: [note({ scores: [{ id: "s", noteId: "n1", taskId: "t1", levelId: "l", comment: "", taskTitle: "" }] })] })!;
  assert.equal(result.state, "recorded");
  assert.match(result.rows[0].text, /Recorded.*Staff One.*1 of 1 task scored/);
  assert.equal(result.rows[1].state, "not_due");
});

test("a recorded morning does not hide an evening that is due", () => {
  const result = day("23:00", { notes: [note()] })!;
  assert.equal(result.state, "due");
  assert.deepEqual(result.rows.map((r) => r.state), ["recorded", "due", "not_due"]);
});

test("another plan's entry, or yesterday's, does not count for today", () => {
  const notes = [note({ programId: "p2" }), note({ noteDate: "2026-12-24" })];
  assert.equal(day("15:00", { notes })!.rows[0].state, "due");
});

test("an entry labelled Other counts toward the shift its clock falls in", () => {
  const result = day("23:00", { notes: [note({ shift: "Other", beginTime: "16:00", endTime: "17:00" })] })!;
  assert.deepEqual(result.rows.map((r) => r.state), ["due", "recorded", "not_due"]);
});

test("a shift spent wholly in alone time is not asked for", () => {
  const window = {
    id: "w", agencyId: "a", individualId: "i", recurrence: "once", onDate: TODAY, weekday: null,
    startTime: "14:00", endTime: "22:00", deletedAt: null,
  } as unknown as AloneTimeWindow;
  assert.deepEqual(day("23:00", { aloneTime: [window] })!.rows.map((r) => r.id), ["day", "overnight"]);
});

test("a daily plan is due from the start of the day until it is recorded", () => {
  const daily = program({ schedule: "per_day" });
  assert.equal(day("05:59", { program: daily })!.state, "not_due");
  assert.equal(day("06:00", { program: daily })!.state, "due");
  assert.equal(day("15:00", { program: daily, notes: [note()] })!.state, "recorded");
});

test("a PCSP plan follows its tasks' frequency; its stored schedule is always per shift", () => {
  const weekly = program({ sourceUploadId: "up", tasks: [task({ frequency: "weekly" })] });
  const friday = day("15:00", { program: weekly })!;
  assert.equal(friday.state, "not_due");
  assert.match(friday.rows[0].text, /Dec 26, 2026/);
  assert.equal(day("15:00", { program: weekly, notes: [note({ noteDate: "2026-12-21" })] })!.state, "recorded");
  assert.equal(day("15:00", { program: weekly, notes: [note({ noteDate: "2026-12-19" })] })!.state, "not_due");
  const saturday = planDay({
    program: weekly, notes: [], now: new Date("2026-12-26T09:00:00-06:00"),
    blocks: shiftBlocksFromStarts(DEFAULT_SHIFT_STARTS), graceMinutes: 30, staffed24h: true, aloneTime: [],
  })!;
  assert.equal(saturday.state, "due");
  const daily = program({ sourceUploadId: "up", tasks: [task({ frequency: "weekly" }), task({ id: "t2", frequency: "daily" })] });
  assert.equal(day("15:00", { program: daily })!.rows.length, 1);
  assert.equal(day("15:00", { program: daily })!.state, "due");
});

test("a schedule the app cannot read is never reported as due", () => {
  const custom = program({ schedule: "custom", scheduleComment: "Tuesdays and Thursdays" });
  const result = day("23:00", { program: custom })!;
  assert.equal(result.state, "unscheduled");
  assert.match(result.rows[0].text, /Tuesdays and Thursdays/);
  assert.equal(day("23:00", { staffed24h: false })!.state, "unscheduled");
  assert.equal(day("23:00", { program: custom, notes: [note()] })!.state, "recorded");
});

// Sim 2026-12-28: a line ending "...check the schedule for who is on" was read
// as cut off on the phone's plan card, though all of it was showing.
test("a day with no set entry is explained in finished sentences", () => {
  const unstaffed = day("12:00", { staffed24h: false })!;
  assert.equal(
    unstaffed.summary,
    "No entry today. This home is not staffed around the clock. Check the schedule to see who is working.",
  );
  assert.equal(unstaffed.rows[0].text, unstaffed.summary);
  assert.match(day("12:00", { program: program({ schedule: "custom" }) })!.summary, /sets its own schedule\.$/);
});

test("a plan that is not active today has no state for today", () => {
  assert.equal(day("12:00", { program: program({ status: "draft" }) }), null);
  assert.equal(day("12:00", { program: program({ effectiveOn: "2026-12-26" }) }), null);
  assert.equal(day("12:00", { program: program({ expiresOn: "2026-12-24" }) }), null);
});

test("the empty list says since when nothing was recorded, and only what was loaded", () => {
  assert.equal(emptyEntriesText(program(), 0, TODAY), "No entries recorded since this plan started on Dec 1, 2026.");
  assert.match(emptyEntriesText(program(), 30, TODAY), /30 newest/);
  assert.match(emptyEntriesText(program({ effectiveOn: "2027-01-01" }), 0, TODAY), /starts on Jan 1, 2027/);
});
