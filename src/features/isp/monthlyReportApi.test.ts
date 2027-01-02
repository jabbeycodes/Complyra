/**
 * Issue #96 — API-level tests for the monthly summary report lifecycle:
 * draft save (upsert), sign lock, re-open, and the PM/administrator gate.
 * Runs against the in-memory LocalApi (the hosted path mirrors it).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "../../data/localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "../../data/seed";
import { MONTHLY_SUMMARY_CHANGED } from "../../data/shiftNotes";
import { DEMO_PASSWORD } from "../../data/types";
import type { SessionUser } from "../../data/types";

function api() {
  return new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
}

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

async function signInAs(impl: LocalApi, username: string): Promise<SessionUser> {
  return impl.signIn(login(username));
}

async function approvedProgramId(impl: LocalApi, individualId: string): Promise<string> {
  const data = await impl.getIspData(individualId);
  const methodId = data.scoringMethods[0].id;
  const programId = await impl.createIspProgram(individualId, {
    name: "2026 ISP — Monthly report test",
    planYear: "2026",
    effectiveOn: "2026-01-01",
    expiresOn: "2026-12-31",
    schedule: "per_shift",
    maxEntriesPerDay: 3,
    scoringMethodId: methodId,
  });
  await impl.saveIspProgramTasks(programId, [{ title: "Community outing", instructions: "" }]);
  await impl.approveIspProgram(programId);
  return programId;
}

async function individualId(impl: LocalApi, name: string): Promise<string> {
  const admin = await signInAs(impl, DEMO_ADMIN_USERNAME);
  const workspace = await impl.loadWorkspace(admin);
  const person = workspace.individuals.find((i) => i.name === name);
  assert.ok(person, `individual ${name} exists in the demo seed`);
  return person.id;
}

test("issue #96: monthly report draft save / sign / re-open lifecycle", async () => {
  const impl = api();
  const morganId = await individualId(impl, "Morgan Pruitt");
  await signInAs(impl, DEMO_ADMIN_USERNAME);
  const programId = await approvedProgramId(impl, morganId);

  // No report yet.
  assert.equal(await impl.getShiftNoteMonthlyReport(morganId, "2026-09"), null);

  // Draft save.
  const draft = await impl.saveShiftNoteMonthlyReport({
    individualId: morganId,
    programId,
    monthKey: "2026-09",
    narrative: "First draft.",
    basedOn: null,
  });
  assert.equal(draft.narrative, "First draft.");
  assert.equal(draft.signedAt, "");

  // Second save updates the same row (one report per individual + month).
  const updated = await impl.saveShiftNoteMonthlyReport({
    individualId: morganId,
    programId,
    monthKey: "2026-09",
    narrative: "Revised draft.",
    basedOn: draft.updatedAt,
  });
  assert.equal(updated.id, draft.id);
  assert.equal(updated.narrative, "Revised draft.");

  // Signing an empty narrative fails.
  await impl.saveShiftNoteMonthlyReport({
    individualId: morganId,
    programId,
    monthKey: "2026-10",
    narrative: "   ",
    basedOn: null,
  });
  const emptyReport = await impl.getShiftNoteMonthlyReport(morganId, "2026-10");
  assert.ok(emptyReport);
  await assert.rejects(() => impl.signShiftNoteMonthlyReport(emptyReport.id, emptyReport.updatedAt), /before signing/);

  // Sign locks the report.
  await assert.rejects(() => impl.signShiftNoteMonthlyReport(draft.id, draft.updatedAt), new RegExp(MONTHLY_SUMMARY_CHANGED));
  const signed = await impl.signShiftNoteMonthlyReport(draft.id, updated.updatedAt);
  assert.ok(signed.signedAt);
  assert.ok(signed.signedByName);
  assert.ok(signed.signedByTitle);
  await assert.rejects(
    () =>
      impl.saveShiftNoteMonthlyReport({
        individualId: morganId,
        programId,
        monthKey: "2026-09",
        narrative: "Sneaky edit.",
        basedOn: signed.updatedAt,
      }),
    /signed/,
  );

  // Re-open clears the lock and allows edits again.
  const reopened = await impl.reopenShiftNoteMonthlyReport(draft.id);
  assert.equal(reopened.signedAt, "");
  assert.deepEqual(reopened.signedVersions.map((row) => row.narrative), ["Revised draft."]);
  const afterReopen = await impl.saveShiftNoteMonthlyReport({
    individualId: morganId,
    programId,
    monthKey: "2026-09",
    narrative: "Edited after re-open.",
    basedOn: reopened.updatedAt,
  });
  assert.equal(afterReopen.narrative, "Edited after re-open.");

  // Invalid month is rejected.
  await assert.rejects(
    () =>
      impl.saveShiftNoteMonthlyReport({
        individualId: morganId,
        programId,
        monthKey: "2026-13",
        narrative: "x",
        basedOn: null,
      }),
    /valid month/,
  );
});

test("issue #96: DSPs cannot write or sign the monthly summary", async () => {
  const impl = api();
  const morganId = await individualId(impl, "Morgan Pruitt");
  await signInAs(impl, DEMO_ADMIN_USERNAME);
  const programId = await approvedProgramId(impl, morganId);

  await signInAs(impl, DEMO_DSP_USERNAME);
  await assert.rejects(
    () =>
      impl.saveShiftNoteMonthlyReport({
        individualId: morganId,
        programId,
        monthKey: "2026-09",
        narrative: "DSP draft.",
        basedOn: null,
      }),
    /PM or administrator/,
  );

  // A DSP can still read the report once it exists.
  await signInAs(impl, DEMO_ADMIN_USERNAME);
  const draft = await impl.saveShiftNoteMonthlyReport({
    individualId: morganId,
    programId,
    monthKey: "2026-09",
    narrative: "Manager draft.",
    basedOn: null,
  });
  await signInAs(impl, DEMO_DSP_USERNAME);
  const seen = await impl.getShiftNoteMonthlyReport(morganId, "2026-09");
  assert.equal(seen?.id, draft.id);
  await assert.rejects(() => impl.signShiftNoteMonthlyReport(draft.id, draft.updatedAt), /PM or administrator/);
  await assert.rejects(() => impl.reopenShiftNoteMonthlyReport(draft.id), /PM or administrator/);
});

test("a save over someone else's newer summary is refused and theirs is kept", async () => {
  const impl = api();
  const morganId = await individualId(impl, "Morgan Pruitt");
  const programId = await approvedProgramId(impl, morganId);
  const input = { individualId: morganId, programId, monthKey: "2026-09" };
  const first = await impl.saveShiftNoteMonthlyReport({ ...input, narrative: "First.", basedOn: null });
  await assert.rejects(
    () => impl.saveShiftNoteMonthlyReport({ ...input, narrative: "Also new.", basedOn: null }),
    new RegExp(MONTHLY_SUMMARY_CHANGED),
  );
  await impl.saveShiftNoteMonthlyReport({ ...input, narrative: "Second.", basedOn: first.updatedAt });
  await assert.rejects(
    () => impl.saveShiftNoteMonthlyReport({ ...input, narrative: "Late.", basedOn: first.updatedAt }),
    new RegExp(MONTHLY_SUMMARY_CHANGED),
  );
  assert.equal((await impl.getShiftNoteMonthlyReport(morganId, "2026-09"))?.narrative, "Second.");
});
