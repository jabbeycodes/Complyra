/**
 * T792: a plan built from a PCSP scores each task on its own scale, and keeps
 * a default method on the plan. What a plan says about its scoring, and how a
 * saved score reads back, must come from the tasks' scales, never the default.
 */
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { ISP_SCALES, inferScale, levelsForTask, type IspScaleKey } from "./ispConfiguration";
import { buildMonthlyPacket, type MonthlyPacketInput } from "./monthlyPacket";
import type { MemoryStore } from "./localApi";
import { demoContext } from "../testSupport/reportRuns";
import { REPORT_RUNNERS } from "../features/reports/reportRunners";
import type { IspScoringMethod } from "./shiftNotes";
import { centralTodayIso } from "./menuRecords";

// A day shift that has already happened, whatever time the suite runs.
mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T22:00:00Z") });

const PLAN = "2026 ISP — Daily living supports";

/** Ellis Hart's plan, scored the way a published PCSP plan is. */
async function planOnScales(scales: IspScaleKey[]) {
  const ctx = await demoContext("administrator");
  const db = (ctx.api as unknown as { store: MemoryStore }).store.db;
  const program = db.ispPrograms.find((row) => row.name === PLAN)!;
  const methods = Object.fromEntries((Object.keys(ISP_SCALES) as IspScaleKey[]).map((key) => {
    const method: IspScoringMethod = {
      id: `m-${key}`, agencyId: program.agencyId, name: ISP_SCALES[key].name, scaleKey: key,
      levels: ISP_SCALES[key].levels.map((level, i) => ({ ...level, id: `${key}-${i}`, sortOrder: i })),
      createdBy: "", createdByName: "Complyrer", createdAt: "2026-01-01T00:00:00.000Z",
    };
    db.ispScoringMethods.push(method);
    return [key, method];
  })) as Record<IspScaleKey, IspScoringMethod>;
  program.scoringMethodId = methods.yes_no_refused.id;
  program.goalService = "Live more independently at home";
  program.effectiveOn = "2026-01-01";
  program.expiresOn = "2099-12-31";
  const all = db.ispProgramTasks.filter((task) => task.programId === program.id);
  const tasks = all.slice(0, scales.length);
  db.ispProgramTasks = db.ispProgramTasks.filter((task) => task.programId !== program.id || tasks.includes(task));
  tasks.forEach((task, i) => { task.scoringMethodId = methods[scales[i]].id; });
  return { ctx, program, tasks, methods };
}

const partialAssist = (method: IspScoringMethod) => method.levels.find((level) => level.caption === "Partial assist")!;

async function saveScore(setup: Awaited<ReturnType<typeof planOnScales>>, taskId: string, levelId: string) {
  const { ctx, program } = setup;
  await ctx.api.saveShiftNote({
    individualId: program.individualId, programId: program.id, noteDate: centralTodayIso(), shift: "7a–3p",
    beginTime: "07:00", endTime: "15:00", location: "Home", staffTitle: "Administrator",
    waiverService: "Individualized Supported Living", signatureDataUrl: "data:image/png;base64,iVBORw0KGgo=",
    summary: "She washed her face and staff helped with her hair.", timeSpentMinutes: 480,
    scores: [{ taskId, levelId, comment: "" }],
  });
}

test("Partial is offered on the tasks whose scale has it, and only on those", async () => {
  const { program, tasks, methods } = await planOnScales(["independence", "yes_no_refused", "numeric"]);
  const captions = tasks.map((task) => levelsForTask(task, program, Object.values(methods)).map((level) => level.caption));
  assert.deepEqual(captions, [
    ["Independent", "Verbal prompt", "Partial assist", "Full assist"],
    ["Yes", "No", "Refused"],
    ["Completed", "Not completed", "Refused"],
  ]);
  // The plan's own wording picks the scale; a plain outcome does not gain one.
  assert.equal(inferScale("Level of assistance: independent, verbal prompt, partial assist, full assist"), "independence");
  assert.equal(inferScale("Prepare a simple meal with staff support."), "yes_no_refused");
});

test("a Partial assist score saves, reads back, and is counted as Partial assist", async () => {
  const setup = await planOnScales(["independence", "yes_no_refused"]);
  const { ctx, program, tasks, methods } = setup;
  const level = partialAssist(methods.independence);
  await saveScore(setup, tasks[0].id, level.id);
  const data = await ctx.api.getIspData(program.individualId);
  const note = data.notes.find((row) => row.scores.some((score) => score.levelId === level.id))!;
  assert.equal(note.scores[0].taskId, tasks[0].id);
  // A level from another scale is refused, so Partial cannot land on a Yes / No task.
  await assert.rejects(() => saveScore(setup, tasks[1].id, level.id), /Choose a valid score/);

  const month = note.noteDate.slice(0, 7);
  const packet = buildMonthlyPacket({
    month, today: note.noteDate, individualId: program.individualId, name: "Ellis Hart", dateOfBirth: "1990-04-12",
    siteName: "Cedar House", agencyName: "Agency", preparedBy: "Staff",
    profile: ctx.workspace.individuals.find((row) => row.id === program.individualId)!.profile,
    mar: null, prnDoses: null, orders: null, health: null, appointments: null, events: null, notes: [note],
    levelLabels: Object.fromEntries(data.scoringMethods.flatMap((m) => m.levels.map((l) => [l.id, l.caption]))),
  } as MonthlyPacketInput);
  assert.deepEqual(packet.goals.rows, [[tasks[0].title, "1", "Partial assist 1"]]);
});

for (const [scales, expected] of [
  [["independence"], ["Independence scale"]],
  [["independence", "yes_no_refused"], ["Independence scale", "Yes / No / Refused"]],
] as [IspScaleKey[], string[]][]) {
  test(`the printed report names the scoring the tasks use: ${expected.join(" and ")}`, async () => {
    const setup = await planOnScales(scales);
    const { ctx, program, tasks, methods } = setup;
    await saveScore(setup, tasks[0].id, partialAssist(methods.independence).id);
    const today = centralTodayIso();
    const siteId = ctx.workspace.individuals.find((row) => row.id === program.individualId)!.siteId;
    const file = await REPORT_RUNNERS["shift-notes-report"](ctx, {
      siteId, individualId: program.individualId, from: today, to: today,
    } as Parameters<(typeof REPORT_RUNNERS)["shift-notes-report"]>[1]);
    const pdf = Buffer.from(await file.blob.arrayBuffer()).toString("latin1");
    assert.ok(pdf.includes("Partial assist"), "the score itself prints");
    for (const name of expected) assert.ok(pdf.includes(name), `prints ${name}`);
    if (!expected.includes("Yes / No / Refused")) {
      assert.ok(!pdf.includes("Yes / No / Refused"), "does not print a scale no task uses");
    }
  });
}
