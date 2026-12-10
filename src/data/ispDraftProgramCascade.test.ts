/**
 * T146 / F-ISP-1 + T151 / F-ISP-6. Local-API parity with
 * supabase/tests/isp_draft_program_discard_cascade.sql:
 *   - discarding a configuration draft cascades to every draft program from
 *     the same PCSP (same reason / actor / time), takes it out of the chart's
 *     approval queue, and logs each program's discard;
 *   - approving a discarded or orphaned program is refused;
 *   - the Issue #80 task editor logs each removed / added / edited task and
 *     keeps task ids;
 *   - a live draft program still approves normally.
 *
 * Run: node --import tsx --test src/data/ispDraftProgramCascade.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore, ispProgramOrphaned } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import type { ConfigTaskInput } from "./ispConfiguration";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

function task(title: string): ConfigTaskInput {
  return {
    section: "outcome",
    groupTitle: "",
    title,
    instructions: "",
    scaleKey: "yes_no_refused",
    frequency: "daily",
    measureTarget: "",
    checkSchedule: "",
    sourceItemId: null,
  };
}

/** A Program Manager with a never-published configuration draft (one task). */
async function draft() {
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
  await api.saveIspConfigurationTasks(draftId, [task("Leftover retest task")]);
  const session = (await api.getSession())!;
  return { s, api, individual, upload, draftId, session };
}

test("T146: discarding the configuration discards its draft program and takes it out of the approval queue", async () => {
  const { s, api, individual, upload, draftId, session } = await draft();
  // A sibling draft generated from the same PCSP (e.g. a duplicate from a race).
  const original = s.db.ispPrograms.find((p) => p.id === draftId)!;
  s.db.ispPrograms.push({ ...original, id: "isp-sibling", name: "Sibling draft" });
  s.db.ispProgramTasks.push({ id: "ispt-sibling", programId: "isp-sibling", title: "Sibling task", instructions: "", sortOrder: 0 });

  const queueBefore = (await api.getIspData(individual.id)).programs.filter((p) => p.status === "draft").map((p) => p.id);
  assert.ok(queueBefore.includes(draftId) && queueBefore.includes("isp-sibling"), "both drafts are in the approval queue");

  await api.discardIspConfigurationDraft(draftId, "Wrong PCSP");

  const rows = [draftId, "isp-sibling"].map((id) => s.db.ispPrograms.find((p) => p.id === id)!);
  for (const row of rows) {
    assert.equal(row.status, "discarded");
    assert.equal(row.discardReason, "Wrong PCSP");
    assert.equal(row.discardedBy, session.userId);
  }
  assert.equal(rows[0].discardedAt, rows[1].discardedAt, "the same discard timestamp");
  const after = await api.getIspData(individual.id);
  assert.ok(!after.programs.some((p) => p.id === draftId || p.id === "isp-sibling"), "gone from the chart's program list");
  assert.ok(!after.programs.some((p) => p.tasks.some((t) => t.title === "Leftover retest task")), "its task is gone from the chart");
  const sources = await api.listIspConfigurationSources(individual.id);
  assert.equal(sources.find((src) => src.uploadId === upload.id)?.state, "none");
  const entries = s.db.audit.filter((e) => e.action === "isp.program_discarded");
  assert.deepEqual(entries.map((e) => e.targetId).sort(), [draftId, "isp-sibling"].sort());
  for (const e of entries) {
    assert.equal(e.actorId, session.userId);
    assert.match(e.detail, /Wrong PCSP/);
  }
  assert.ok(s.db.audit.some((e) => e.action === "isp.configuration_discarded" && e.targetId === draftId));
});

test("T146: approving a discarded program is refused, even from a stale card", async () => {
  const { s, api, draftId } = await draft();
  await api.discardIspConfigurationDraft(draftId, "Wrong PCSP");
  await assert.rejects(() => api.approveIspProgram(draftId), /discarded \(Wrong PCSP\)\. A discarded draft cannot be approved/);
  await assert.rejects(() => api.saveIspProgramTasks(draftId, []), /discarded/);
  await assert.rejects(() => api.updateIspProgram(draftId, { name: "Renamed" }), /discarded/);
  const row = s.db.ispPrograms.find((p) => p.id === draftId)!;
  assert.equal(row.status, "discarded");
  assert.equal(s.db.ispProgramTasks.filter((t) => t.programId === draftId).length, 1, "the task is kept as history");
});

test("T146: an already-orphaned draft (its configuration was discarded) cannot be approved", async () => {
  const { s, api, draftId } = await draft();
  const original = s.db.ispPrograms.find((p) => p.id === draftId)!;
  // Legacy data: a sibling draft that the pre-cascade discard left behind.
  const orphan = { ...original, id: "isp-orphan", createdAt: "2026-01-01T00:00:00.000Z" };
  s.db.ispPrograms.push(orphan);
  s.db.ispProgramTasks.push({ id: "ispt-orphan", programId: "isp-orphan", title: "Orphan task", instructions: "", sortOrder: 0 });
  original.status = "discarded";
  original.discardedAt = "2026-06-01T00:00:00.000Z";
  assert.equal(ispProgramOrphaned(orphan, s.db.ispPrograms), true);
  await assert.rejects(() => api.approveIspProgram("isp-orphan"), /came from ISP data that was discarded/);
  // A configuration started AFTER the discard is not an orphan.
  assert.equal(ispProgramOrphaned({ ...orphan, createdAt: "2026-07-01T00:00:00.000Z" }, s.db.ispPrograms), false);
});

test("T151: removing a task from a draft program is in the Activity log (actor, time, task, program)", async () => {
  const { s, api, individual, session } = await draft();
  const data = await api.getIspData(individual.id);
  const programId = await api.createIspProgram(individual.id, {
    name: "Manual draft",
    planYear: "2026",
    effectiveOn: "2026-01-01",
    expiresOn: "2026-12-31",
    schedule: "per_shift",
    maxEntriesPerDay: 1,
    scoringMethodId: data.scoringMethods[0].id,
  });
  assert.ok(s.db.audit.some((e) => e.action === "isp.program_created" && e.targetId === programId));
  await api.saveIspProgramTasks(programId, [
    { title: "Morning walk", instructions: "" },
    { title: "Evening call", instructions: "Call family" },
  ]);
  assert.equal(s.db.audit.filter((e) => e.action === "isp.program_task_added" && e.targetId === programId).length, 2);
  const walk = s.db.ispProgramTasks.find((t) => t.programId === programId && t.title === "Morning walk")!;

  await api.saveIspProgramTasks(programId, [{ id: walk.id, title: "Morning walk (20 min)", instructions: "" }]);

  const removed = s.db.audit.find((e) => e.action === "isp.program_task_removed" && e.targetId === programId);
  assert.ok(removed, "the removal is logged");
  assert.equal(removed.actorId, session.userId);
  assert.ok(removed.createdAt);
  assert.match(removed.detail, /removed the task "Evening call" from the draft ISP program "Manual draft"/);
  assert.ok(s.db.audit.some((e) => e.action === "isp.program_task_edited" && /Morning walk \(20 min\)/.test(e.detail)));
  const tasks = s.db.ispProgramTasks.filter((t) => t.programId === programId);
  assert.deepEqual(tasks.map((t) => [t.id, t.title]), [[walk.id, "Morning walk (20 min)"]], "the kept task keeps its id");

  await api.updateIspProgram(programId, { goalService: "Community outings" });
  assert.ok(s.db.audit.some((e) => e.action === "isp.program_updated" && e.targetId === programId && /goal service/.test(e.detail)));
});

test("T146: a live draft program still approves normally (and is logged)", async () => {
  const { s, api, individual } = await draft();
  const data = await api.getIspData(individual.id);
  const programId = await api.createIspProgram(individual.id, {
    name: "Live draft",
    planYear: "2026",
    effectiveOn: "2026-01-01",
    expiresOn: "2026-12-31",
    schedule: "per_shift",
    maxEntriesPerDay: 1,
    scoringMethodId: data.scoringMethods[0].id,
  });
  await api.saveIspProgramTasks(programId, [{ title: "Evening routine", instructions: "" }]);
  await api.approveIspProgram(programId);
  assert.equal(s.db.ispPrograms.find((p) => p.id === programId)!.status, "approved");
  assert.ok(s.db.audit.some((e) => e.action === "isp.program_approved" && e.targetId === programId));
  await assert.rejects(() => api.approveIspProgram(programId), /already approved/);
});
