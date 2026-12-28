/**
 * T154 / F-ISP-9 (sim retest of #441, 2026-12-09) — the ISP DATA
 * CONFIGURATION editor's task saves wrote only the aggregate
 * "isp.configuration_edited — saved N task(s)" entry. Removing one task,
 * editing another and adding a third left nothing in Activity under the
 * removed or edited task's name, while the program card's editor (#441) logs
 * one entry per task.
 *
 * The configuration save now diffs by task id and emits the card editor's
 * per-task entries (isp.program_task_removed / _added / _edited, same
 * sentences), so an Activity search by task name finds them from both paths.
 * Local-API parity with supabase/tests/isp_configuration_task_activity.sql.
 *
 * Run: node --import tsx --test src/data/ispConfigurationTaskActivity.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import type { ConfigTaskInput } from "./ispConfiguration";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

const PER_TASK = ["isp.program_task_removed", "isp.program_task_added", "isp.program_task_edited"];

function task(title: string, extra: Partial<ConfigTaskInput> = {}): ConfigTaskInput {
  return {
    section: "outcome",
    groupTitle: "Daily living",
    title,
    instructions: "",
    scaleKey: "yes_no_refused",
    frequency: "daily",
    measureTarget: "",
    checkSchedule: "",
    sourceItemId: null,
    ...extra,
  };
}

/** A PM with a configuration draft holding three saved tasks. */
async function configuration() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const pmRow = s.db.memberships.find(
    (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
  )!;
  const username = s.db.profiles.find((p) => p.id === pmRow.userId)!.username;
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp-2026.pdf",
  });
  await api.simulatePcspExtraction(upload.id);
  const draftId = await api.openIspConfigurationDraft(upload.id);
  await api.saveIspConfigurationTasks(draftId, [
    task("Brush teeth"),
    task("Take evening walk"),
    task("Fold laundry"),
  ]);
  const session = (await api.getSession())!;
  const program = s.db.ispPrograms.find((p) => p.id === draftId)!;
  return { s, api, individual, upload, draftId, session, program };
}

/** The editor's view of the draft's tasks: what IspConfigurationWorkspace sends back. */
async function editorTasks(api: LocalApi, uploadId: string): Promise<ConfigTaskInput[]> {
  const view = await api.getIspConfiguration(uploadId);
  return [...view!.program.tasks]
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((t) => ({
      id: t.id,
      section: t.section ?? "outcome",
      groupTitle: t.groupTitle ?? "",
      title: t.title,
      instructions: t.instructions,
      scaleKey: "yes_no_refused",
      frequency: t.frequency ?? "per_shift",
      measureTarget: t.measureTarget ?? "",
      checkSchedule: t.checkSchedule ?? "",
      sourceItemId: t.sourceItemId ?? null,
    }));
}

function perTaskSince(s: MemoryStore, programId: string, mark: number) {
  // The local audit log is newest-first (unshift).
  return s.db.audit.slice(0, s.db.audit.length - mark)
    .filter((e) => e.targetId === programId && PER_TASK.includes(e.action));
}

test("T154: a configuration save that removes, edits and adds logs one entry per task, findable by task name", async () => {
  const { s, api, upload, draftId, session, program } = await configuration();
  const before = await editorTasks(api, upload.id);
  const walk = before.find((t) => t.title === "Take evening walk")!;
  const fold = before.find((t) => t.title === "Fold laundry")!;
  const mark = s.db.audit.length;

  // Remove "Brush teeth", edit "Take evening walk", add "Water the plants".
  await api.saveIspConfigurationTasks(draftId, [
    { ...walk, title: "Take evening walk (20 min)" },
    fold,
    task("Water the plants"),
  ]);

  const entries = perTaskSince(s, draftId, mark);
  assert.deepEqual(entries.map((e) => e.action).sort(), [...PER_TASK].sort(), "exactly one removed, one added, one edited");
  for (const e of entries) {
    assert.equal(e.actorId, session.userId);
    assert.equal(e.targetType, "isp_program");
    assert.ok(e.createdAt);
  }
  const who = "Ellis Hart";
  const byAction = (a: string) => entries.find((e) => e.action === a)!;
  assert.equal(byAction("isp.program_task_removed").detail,
    `${session.fullName} removed the task "Brush teeth" from the draft ISP program "${program.name}" for ${who}.`);
  assert.equal(byAction("isp.program_task_edited").detail,
    `${session.fullName} edited the task "Take evening walk (20 min)" (previously "Take evening walk") in the draft ISP program "${program.name}" for ${who}.`);
  assert.equal(byAction("isp.program_task_added").detail,
    `${session.fullName} added the task "Water the plants" to the draft ISP program "${program.name}" for ${who}.`);
  assert.ok(s.db.audit.slice(0, s.db.audit.length - mark).some((e) => e.action === "isp.configuration_edited"),
    "the aggregate entry is still written alongside");

  // The retest's failing step: Activity search by the removed / edited / added task name.
  for (const [name, verb] of [
    ["Brush teeth", "removed"],
    ["Take evening walk (20 min)", "edited"],
    ["Water the plants", "added"],
  ] as const) {
    const hits = (await api.searchActivity(session, name)).filter((a) => a.detail.includes(`${verb} the task "${name}"`));
    assert.equal(hits.length, 1, `Activity search for "${name}" finds its ${verb} entry`);
  }

  // Kept tasks keep their ids (edit in place, not delete + re-insert).
  const after = s.db.ispProgramTasks.filter((t) => t.programId === draftId).sort((a, b) => a.sortOrder - b.sortOrder);
  assert.deepEqual(after.map((t) => t.title), ["Take evening walk (20 min)", "Fold laundry", "Water the plants"]);
  assert.equal(after[0].id, walk.id);
  assert.equal(after[1].id, fold.id);
});

test("T154: a no-op configuration save writes no per-task entries", async () => {
  const { s, api, upload, draftId } = await configuration();
  const tasks = await editorTasks(api, upload.id);
  const ids = s.db.ispProgramTasks.filter((t) => t.programId === draftId).map((t) => t.id).sort();
  const mark = s.db.audit.length;

  await api.saveIspConfigurationTasks(draftId, tasks);

  assert.equal(perTaskSince(s, draftId, mark).length, 0, "nothing changed, nothing per task");
  assert.deepEqual(s.db.ispProgramTasks.filter((t) => t.programId === draftId).map((t) => t.id).sort(), ids, "ids unchanged");
});

test("T154: a configuration-only field change (frequency) is a per-task edit; a pure reorder is not", async () => {
  const { s, api, upload, draftId } = await configuration();
  const tasks = await editorTasks(api, upload.id);
  let mark = s.db.audit.length;
  await api.saveIspConfigurationTasks(draftId, [...tasks].reverse());
  assert.equal(perTaskSince(s, draftId, mark).length, 0, "reorder alone is not logged per task");

  mark = s.db.audit.length;
  const now = await editorTasks(api, upload.id);
  await api.saveIspConfigurationTasks(draftId, now.map((t) => (t.title === "Fold laundry" ? { ...t, frequency: "weekly" } : t)));
  const entries = perTaskSince(s, draftId, mark);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].action, "isp.program_task_edited");
  assert.match(entries[0].detail, /edited the task "Fold laundry"/);
});

test("T154: the first save of a revision logs only what the editor changed (published ids resolve to the draft's copies)", async () => {
  const { s, api, upload, draftId } = await configuration();
  await api.publishIspConfiguration(draftId);
  const publishedTasks = await editorTasks(api, upload.id); // ids of the PUBLISHED tasks
  const mark = s.db.audit.length;

  const revisionId = await api.startIspConfigurationRevision(upload.id, {
    name: "ISP data revision",
    effectiveOn: "2026-01-01",
    expiresOn: "2026-12-31",
    tasks: publishedTasks.map((t) => (t.title === "Fold laundry" ? { ...t, title: "Fold and put away laundry" } : t)),
  });

  const entries = perTaskSince(s, revisionId, mark);
  assert.deepEqual(entries.map((e) => e.action), ["isp.program_task_edited"], "one edit, no remove-all / add-all");
  assert.match(entries[0].detail, /edited the task "Fold and put away laundry"/);
  assert.equal(s.db.ispProgramTasks.filter((t) => t.programId === revisionId).length, 3);
  assert.equal(s.db.ispProgramTasks.filter((t) => t.programId === draftId).length, 3, "the published version is untouched");
});

test("T154: the card editor and the configuration editor write the same per-task sentences", async () => {
  const { s, api, upload, draftId } = await configuration();
  const tasks = await editorTasks(api, upload.id);
  const brush = tasks.find((t) => t.title === "Brush teeth")!;
  let mark = s.db.audit.length;
  await api.saveIspConfigurationTasks(draftId, tasks.filter((t) => t.id !== brush.id));
  const fromConfig = perTaskSince(s, draftId, mark)[0].detail;

  // Same removal through the Issue #80 card editor on an identical program.
  const card = await configuration();
  const cardTasks = card.s.db.ispProgramTasks
    .filter((t) => t.programId === card.draftId)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .filter((t) => t.title !== "Brush teeth")
    .map((t) => ({ id: t.id, title: t.title, instructions: t.instructions }));
  mark = card.s.db.audit.length;
  await card.api.saveIspProgramTasks(card.draftId, cardTasks);
  const fromCard = perTaskSince(card.s, card.draftId, mark)[0].detail;

  assert.equal(fromConfig, fromCard);
});
