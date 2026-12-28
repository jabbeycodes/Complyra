/**
 * T135 (partner retest of PRs #427 / #438) — the ISP data configuration
 * editor had revision side effects and no way back:
 *   1. opening the editor created a draft revision + an Activity entry;
 *   2. the badge flipped Published → Draft while that revision existed;
 *   3. there was no way to discard a draft.
 * Local-API parity with supabase/tests/isp_configuration_revision_discard.sql.
 *
 * Run: node --import tsx --test src/data/ispConfigurationRevision.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import { activeIspProgram } from "./shiftNotes";
import {
  configurationStatusLabel,
  revisionInProgress,
  type ConfigTaskInput,
} from "./ispConfiguration";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

async function as(api: LocalApi, username: string) {
  await api.signOut().catch(() => undefined);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
}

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

/** A PCSP whose ISP data is PUBLISHED (one task, "Brush teeth"). */
async function published() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const memberOf = (roleKey: string, pick: (siteId: string | null) => boolean) => {
    const m = s.db.memberships.find(
      (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === roleKey && pick(row.siteId),
    );
    assert.ok(m, `no ${roleKey} membership`);
    const profile = s.db.profiles.find((p) => p.id === m.userId)!;
    return { userId: profile.id, username: profile.username };
  };
  const pm = memberOf("program_manager", () => true);
  const dsp = memberOf("dsp", (siteId) => siteId === individual.siteId);
  await as(api, pm.username);
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp-2026.pdf",
  });
  await api.simulatePcspExtraction(upload.id);
  const firstId = await api.openIspConfigurationDraft(upload.id);
  await api.saveIspConfigurationTasks(firstId, [task("Brush teeth")]);
  await api.publishIspConfiguration(firstId);
  const publishedRow = s.db.ispPrograms.find((p) => p.id === firstId)!;
  assert.equal(publishedRow.status, "approved");
  const snapshot = () => {
    const row = s.db.ispPrograms.find((p) => p.id === firstId)!;
    return JSON.stringify({
      row,
      tasks: s.db.ispProgramTasks.filter((t) => t.programId === firstId),
    });
  };
  return { s, api, individual, pm, dsp, upload, publishedId: firstId, snapshot };
}

function draftsOf(s: MemoryStore, uploadId: string) {
  return s.db.ispPrograms.filter((p) => p.sourceUploadId === uploadId && p.status === "draft");
}

test("T135 leg 1: opening a published configuration for editing creates no draft revision and no Activity entry", async () => {
  const { s, api, upload } = await published();
  const programsBefore = s.db.ispPrograms.length;
  const auditBefore = s.db.audit.length;

  // Everything the editor does on open: read the configuration and the list.
  const view = (await api.getIspConfiguration(upload.id))!;
  await api.listIspConfigurationSources(view.program.individualId);
  await api.getIspReadiness(view.published!.id);

  assert.equal(view.isDraft, false, "the editor opens on the published version");
  assert.equal(s.db.ispPrograms.length, programsBefore, "no draft revision was created");
  assert.equal(draftsOf(s, upload.id).length, 0);
  assert.equal(s.db.audit.length, auditBefore, "no Activity entry was written");
  // Only entries written since the editor opened. The audit log is newest-first
  // (unshift), and the setup's own "configuration_opened" entry can share the
  // publish millisecond, so a timestamp comparison is not a reliable boundary.
  const writtenOnOpen = s.db.audit.slice(0, s.db.audit.length - auditBefore);
  assert.ok(!writtenOnOpen.some((e) => e.action === "isp.configuration_opened"));
});

test("T135 leg 1: the draft revision begins at the first save, with the edit applied in the same step", async () => {
  const { s, api, upload, pm, snapshot } = await published();
  const before = snapshot();
  const view = (await api.getIspConfiguration(upload.id))!;
  const revisionId = await api.startIspConfigurationRevision(upload.id, {
    name: view.program.name,
    effectiveOn: view.program.effectiveOn,
    expiresOn: view.program.expiresOn,
    tasks: [task("Brush teeth"), task("Make the bed")],
  });
  const drafts = draftsOf(s, upload.id);
  assert.deepEqual(drafts.map((p) => p.id), [revisionId]);
  assert.deepEqual(
    s.db.ispProgramTasks.filter((t) => t.programId === revisionId).map((t) => t.title),
    ["Brush teeth", "Make the bed"],
    "the first save is applied to the new revision",
  );
  assert.ok(
    s.db.audit.some(
      (e) => e.action === "isp.configuration_revision_started" && e.actorId === pm.userId && e.targetId === revisionId,
    ),
    "the revision start is logged at the edit",
  );
  assert.equal(snapshot(), before, "the published version is untouched by the revision");
  await assert.rejects(
    () =>
      api.startIspConfigurationRevision(upload.id, {
        name: view.program.name,
        effectiveOn: view.program.effectiveOn,
        expiresOn: view.program.expiresOn,
        tasks: [task("Another")],
      }),
    /already in progress/,
    "a second revision never overwrites the open one",
  );
});

test("T135 leg 1: a refused first save leaves no revision behind", async () => {
  const { s, api, upload } = await published();
  const view = (await api.getIspConfiguration(upload.id))!;
  await assert.rejects(
    () =>
      api.startIspConfigurationRevision(upload.id, {
        name: "  ",
        effectiveOn: view.program.effectiveOn,
        expiresOn: view.program.expiresOn,
        tasks: [task("Brush teeth")],
      }),
    /name/,
  );
  assert.equal(draftsOf(s, upload.id).length, 0);
});

test("T135 leg 2: the configuration stays Published while a draft revision exists", async () => {
  const { api, upload, individual, publishedId } = await published();
  const view = (await api.getIspConfiguration(upload.id))!;
  const revisionId = await api.startIspConfigurationRevision(upload.id, {
    name: view.program.name,
    effectiveOn: view.program.effectiveOn,
    expiresOn: view.program.expiresOn,
    tasks: [task("Make the bed")],
  });

  const [source] = await api.listIspConfigurationSources(individual.id);
  assert.equal(source.state, "published", "the badge state stays Published");
  assert.equal(source.revisionInProgress, true, "the revision is a secondary state");
  assert.equal(source.publishedProgramId, publishedId);
  assert.equal(source.draftProgramId, revisionId);

  const withRevision = (await api.getIspConfiguration(upload.id))!;
  assert.equal(withRevision.isDraft, true, "the workspace edits the revision");
  assert.equal(withRevision.published?.id, publishedId);
  assert.equal(configurationStatusLabel(withRevision), "Published");
  assert.equal(revisionInProgress(withRevision), true);
});

test("T135 leg 2: a never-published configuration still reads Draft", async () => {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const pm = s.db.memberships.find(
    (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
  )!;
  await as(api, s.db.profiles.find((p) => p.id === pm.userId)!.username);
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp-new.pdf",
  });
  await api.simulatePcspExtraction(upload.id);
  await api.openIspConfigurationDraft(upload.id);
  const [source] = await api.listIspConfigurationSources(individual.id);
  assert.equal(source.state, "draft");
  assert.equal(source.revisionInProgress, false);
  const view = (await api.getIspConfiguration(upload.id))!;
  assert.equal(view.published, null);
  assert.equal(configurationStatusLabel(view), "Draft");
});

test("T135 leg 3: staff data entry binds to the PUBLISHED version while a draft revision exists", async () => {
  const { api, upload, individual, dsp, publishedId } = await published();
  const view = (await api.getIspConfiguration(upload.id))!;
  const revisionId = await api.startIspConfigurationRevision(upload.id, {
    name: "Revised ISP data",
    effectiveOn: view.program.effectiveOn,
    expiresOn: view.program.expiresOn,
    tasks: [task("Make the bed")],
  });
  const live = view.program;
  const today = live.effectiveOn;

  // The configurer's own read still binds entry to the published version.
  const pmData = await api.getIspData(individual.id);
  assert.equal(activeIspProgram(pmData.programs, individual.id, live.planYear, today)?.id, publishedId);

  // Staff never see the revision at all.
  await as(api, dsp.username);
  const staffData = await api.getIspData(individual.id);
  assert.ok(!staffData.programs.some((p) => p.id === revisionId), "the draft revision never reaches staff");
  const bound = activeIspProgram(staffData.programs, individual.id, live.planYear, today);
  assert.equal(bound?.id, publishedId, "data entry binds to the published version");
  assert.deepEqual(bound?.tasks.map((t) => t.title), ["Brush teeth"], "with the published tasks");
});

test("T135 leg 4: discarding a draft revision records who / when / why, logs it, and leaves the published version untouched", async () => {
  const { s, api, upload, individual, pm, publishedId, snapshot } = await published();
  const view = (await api.getIspConfiguration(upload.id))!;
  const revisionId = await api.startIspConfigurationRevision(upload.id, {
    name: view.program.name,
    effectiveOn: view.program.effectiveOn,
    expiresOn: view.program.expiresOn,
    tasks: [task("Make the bed")],
  });
  const before = snapshot();

  await assert.rejects(() => api.discardIspConfigurationDraft(revisionId, "   "), /reason/, "a reason is required");
  assert.equal(s.db.ispPrograms.find((p) => p.id === revisionId)!.status, "draft");

  await api.discardIspConfigurationDraft(revisionId, "Opened by mistake");
  const discarded = s.db.ispPrograms.find((p) => p.id === revisionId)!;
  assert.equal(discarded.status, "discarded", "the draft is kept as history in a terminal state");
  assert.equal(discarded.discardedBy, pm.userId);
  assert.ok(discarded.discardedByName);
  assert.ok(discarded.discardedAt);
  assert.equal(discarded.discardReason, "Opened by mistake");
  const entry = s.db.audit.find((e) => e.action === "isp.configuration_discarded" && e.targetId === revisionId);
  assert.ok(entry, "the discard is in the Activity log");
  assert.equal(entry.actorId, pm.userId);
  assert.match(entry.detail, /Opened by mistake/);

  assert.equal(snapshot(), before, "the published version is unchanged after the discard");
  const [source] = await api.listIspConfigurationSources(individual.id);
  assert.equal(source.state, "published");
  assert.equal(source.revisionInProgress, false, "the draft is gone from the workspace list");
  assert.equal(source.programId, publishedId);
  const after = (await api.getIspConfiguration(upload.id))!;
  assert.equal(after.isDraft, false);
  assert.equal(after.program.id, publishedId, "the workspace shows the published version again");
  assert.ok(
    !(await api.getIspData(individual.id)).programs.some((p) => p.id === revisionId),
    "a discarded draft is never listed with the Individual's plans",
  );

  await assert.rejects(
    () => api.discardIspConfigurationDraft(revisionId, "Again"),
    /locked|draft/i,
    "a discarded draft cannot be discarded (or edited) again",
  );
  await assert.rejects(() => api.discardIspConfigurationDraft(publishedId, "No"), /locked/, "a published version cannot be discarded");

  // A new revision can start after the discard.
  const next = await api.startIspConfigurationRevision(upload.id, {
    name: view.program.name,
    effectiveOn: view.program.effectiveOn,
    expiresOn: view.program.expiresOn,
    tasks: [task("Walk")],
  });
  assert.notEqual(next, revisionId);
});

test("T135 leg 4: discarding a never-published draft returns the PCSP to Not set up", async () => {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const pm = s.db.memberships.find(
    (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === "program_manager",
  )!;
  await as(api, s.db.profiles.find((p) => p.id === pm.userId)!.username);
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp-new.pdf",
  });
  await api.simulatePcspExtraction(upload.id);
  const draftId = await api.openIspConfigurationDraft(upload.id);
  await api.discardIspConfigurationDraft(draftId, "Wrong plan");
  const [source] = await api.listIspConfigurationSources(individual.id);
  assert.equal(source.state, "none");
  assert.equal(await api.getIspConfiguration(upload.id), null);
  assert.ok(s.db.audit.some((e) => e.action === "isp.configuration_discarded" && /Wrong plan/.test(e.detail)));
});

test("T135 leg 4: only someone who can edit the configuration can discard", async () => {
  const { api, upload, dsp } = await published();
  const view = (await api.getIspConfiguration(upload.id))!;
  const revisionId = await api.startIspConfigurationRevision(upload.id, {
    name: view.program.name,
    effectiveOn: view.program.effectiveOn,
    expiresOn: view.program.expiresOn,
    tasks: [task("Make the bed")],
  });
  await as(api, dsp.username);
  await assert.rejects(() => api.discardIspConfigurationDraft(revisionId, "Not mine"), /permission/);
  await assert.rejects(
    () =>
      api.startIspConfigurationRevision(upload.id, {
        name: "x",
        effectiveOn: view.program.effectiveOn,
        expiresOn: view.program.expiresOn,
        tasks: [],
      }),
    /permission/,
  );
});
