/**
 * D49: a manually created draft ISP program (the chart's "New ISP program",
 * no source PCSP) is discarded through the same discardIspConfigurationDraft
 * path as a PCSP-built draft. Local-API parity with
 * supabase/tests/isp_manual_draft_discard.sql:
 *   - a reason is required; without one the draft is untouched;
 *   - with one, the row becomes discarded (who / when / why), leaves the
 *     chart's program list, and gets ONE isp.program_discarded Activity entry
 *     worded for a manual draft — no "ISP data configuration" entry;
 *   - an approved (published) program is refused and untouched;
 *   - another draft for the same Individual is untouched (no cascade).
 *
 * Run: node --import tsx --test src/data/ispManualDraftDiscard.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

/** A Program Manager signed in, with a seeded Individual in scope. */
async function signedIn() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const pmRow = s.db.memberships.find(
    (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
  )!;
  const username = s.db.profiles.find((p) => p.id === pmRow.userId)!.username;
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
  const session = (await api.getSession())!;
  const data = await api.getIspData(individual.id);
  const create = (name: string) =>
    api.createIspProgram(individual.id, {
      name,
      planYear: "2026",
      effectiveOn: "2026-01-01",
      expiresOn: "2026-12-31",
      schedule: "per_shift",
      maxEntriesPerDay: 1,
      scoringMethodId: data.scoringMethods[0].id,
    });
  return { s, api, individual, session, create };
}

test("D49: a manual draft is discarded with a reason, leaves the chart and is logged once, worded for a manual draft", async () => {
  const { s, api, individual, session, create } = await signedIn();
  const programId = await create("Manual draft");
  const otherId = await create("Another manual draft");
  await api.saveIspProgramTasks(programId, [{ title: "Morning walk", instructions: "" }]);
  const row = s.db.ispPrograms.find((p) => p.id === programId)!;
  assert.ok(!row.sourceUploadId, "fixture: the draft has no source PCSP");

  await api.discardIspConfigurationDraft(programId, "  Opened by mistake  ");

  assert.equal(row.status, "discarded");
  assert.equal(row.discardReason, "Opened by mistake");
  assert.equal(row.discardedBy, session.userId);
  assert.ok(row.discardedAt);
  const after = await api.getIspData(individual.id);
  assert.ok(!after.programs.some((p) => p.id === programId), "gone from the chart's program list");
  assert.equal(s.db.ispPrograms.find((p) => p.id === otherId)!.status, "draft", "another manual draft is untouched");

  const entries = s.db.audit.filter((e) => e.targetId === programId && /discarded/.test(e.action));
  assert.equal(entries.length, 1, "exactly one Activity entry for the discard");
  assert.equal(entries[0].action, "isp.program_discarded");
  assert.equal(entries[0].actorId, session.userId);
  assert.match(
    entries[0].detail,
    /discarded the draft ISP program "Manual draft" for .+: Opened by mistake\. It was never approved and has left the approval queue\./,
  );
  assert.doesNotMatch(entries[0].detail, /ISP data configuration/, "no configuration is mentioned");
  assert.ok(
    !s.db.audit.some((e) => e.action === "isp.configuration_discarded" && e.targetId === programId),
    "no ISP data configuration entry for a manual draft",
  );
});

test("D49: discarding a manual draft without a reason is refused and leaves it a draft", async () => {
  const { s, api, create } = await signedIn();
  const programId = await create("Manual draft");
  for (const reason of ["", "   "]) {
    await assert.rejects(
      () => api.discardIspConfigurationDraft(programId, reason),
      /Give a reason for discarding this draft/,
    );
  }
  assert.equal(s.db.ispPrograms.find((p) => p.id === programId)!.status, "draft");
  assert.ok(!s.db.audit.some((e) => e.targetId === programId && /discarded/.test(e.action)), "nothing logged");
});

test("D49: an approved (published) program is never discarded through this path", async () => {
  const { s, api, create } = await signedIn();
  const programId = await create("Approved program");
  await api.saveIspProgramTasks(programId, [{ title: "Evening routine", instructions: "" }]);
  await api.approveIspProgram(programId);
  await assert.rejects(
    () => api.discardIspConfigurationDraft(programId, "Trying anyway"),
    /Published ISP data is locked/,
  );
  assert.equal(s.db.ispPrograms.find((p) => p.id === programId)!.status, "approved");
  assert.ok(!s.db.audit.some((e) => e.targetId === programId && /discarded/.test(e.action)), "nothing logged");
});
