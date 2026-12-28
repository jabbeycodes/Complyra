/**
 * T134 (partner retest of PR #427) — the per-person isp.configure grant was
 * recorded but inert: no surface opened for the holder. The chart's ISP data
 * entry now lists the chart's PCSPs and starts / opens / revises a
 * configuration, gated on isp.configure (role default OR an active grant).
 * Three states — never granted / granted / revoked — plus the start entry and
 * site scope. Local-API parity with supabase/tests/isp_configuration_grant_entry.sql.
 *
 * Run: node --import tsx --test src/data/ispConfigurationGrantEntry.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";
import { canConfigureIspData } from "./permissions";

const PASSWORD: string = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

async function as(api: LocalApi, username: string) {
  await api.signOut().catch(() => undefined);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: PASSWORD });
}

async function setup() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  const individual = s.db.individuals.find((p) => p.fullName === "Ellis Hart")!;
  const memberOf = (roleKey: string, pick: (siteId: string | null, userId: string) => boolean) => {
    const m = s.db.memberships.find(
      (row) => row.agencyId === individual.agencyId && (row.roleKey ?? row.role) === roleKey && pick(row.siteId, row.userId),
    );
    assert.ok(m, `no ${roleKey} membership`);
    const profile = s.db.profiles.find((p) => p.id === m.userId)!;
    return { userId: profile.id, username: profile.username };
  };
  const pm = memberOf("program_manager", () => true);
  const dsp = memberOf("dsp", (siteId) => siteId === individual.siteId);
  const otherDsp = memberOf(
    "dsp",
    (siteId, userId) =>
      siteId !== null &&
      siteId !== individual.siteId &&
      !s.db.assignments.some((a) => a.userId === userId && a.individualId === individual.id),
  );
  // A PCSP that has been read, with NO configuration started yet.
  await as(api, pm.username);
  const upload = await api.registerDocumentUpload({
    individualId: individual.id,
    siteId: individual.siteId,
    documentType: "pcsp",
    originalFilename: "pcsp-2026.pdf",
  });
  await api.simulatePcspExtraction(upload.id);
  assert.equal(s.db.ispPrograms.filter((p) => p.sourceUploadId === upload.id).length, 0);
  return { s, api, individual, pm, dsp, otherDsp, upload };
}

async function grant(api: LocalApi, staffId: string, on: boolean) {
  await as(api, DEMO_ADMIN_USERNAME);
  await api.setPipelinePermissionGrant(staffId, "isp.configure", on);
}

test("T134 never granted: a DSP has no ISP data entry and every call is refused", async () => {
  const { api, individual, dsp, upload } = await setup();
  await as(api, dsp.username);
  const session = (await api.getSession())!;
  assert.equal(canConfigureIspData(session), false, "no surface without the permission");
  await assert.rejects(() => api.listIspConfigurationSources(individual.id), /permission/);
  await assert.rejects(() => api.openIspConfigurationDraft(upload.id), /permission/);
});

test("T134 granted: the holder STARTS ISP data on a chart with none, edits, publishes, then opens an Edit revision", async () => {
  const { s, api, individual, dsp, upload } = await setup();
  await grant(api, dsp.userId, true);
  await as(api, dsp.username);
  const session = (await api.getSession())!;
  assert.equal(session.permissions["isp.configure"], true);
  assert.equal(canConfigureIspData(session), true, "the grant opens the surface");

  // Start entry point: the PCSP shows with no configuration yet.
  const before = await api.listIspConfigurationSources(individual.id);
  assert.deepEqual(
    before.map((row) => [row.uploadId, row.state]),
    [[upload.id, "none"]],
  );

  const draftId = await api.openIspConfigurationDraft(upload.id);
  const draft = s.db.ispPrograms.find((p) => p.id === draftId)!;
  assert.equal(draft.status, "draft");
  assert.equal(draft.sourceUploadId, upload.id);
  assert.ok(
    s.db.audit.some((e) => e.action === "isp.configuration_opened" && e.actorId === dsp.userId),
    "starting is logged with the actor",
  );
  assert.equal(await api.openIspConfigurationDraft(upload.id), draftId, "opening again returns the same draft");
  assert.equal((await api.listIspConfigurationSources(individual.id))[0].state, "draft");

  await api.saveIspConfigurationTasks(draftId, [
    {
      section: "outcome",
      groupTitle: "",
      title: "Brush teeth",
      instructions: "",
      scaleKey: "yes_no_refused",
      frequency: "daily",
      measureTarget: "",
      checkSchedule: "",
      sourceItemId: null,
    },
  ]);
  await api.publishIspConfiguration(draftId);
  const published = await api.listIspConfigurationSources(individual.id);
  assert.equal(published[0].state, "published");
  assert.equal(published[0].programId, draftId);

  // Edit on a published configuration opens a draft revision from it.
  const revisionId = await api.openIspConfigurationDraft(upload.id);
  assert.notEqual(revisionId, draftId);
  const revision = (await api.getIspConfiguration(upload.id))!;
  assert.equal(revision.isDraft, true);
  assert.deepEqual(revision.program.tasks.map((t) => t.title), ["Brush teeth"]);
});

test("T134 scope: a grant does not reach a chart outside the holder's site scope", async () => {
  const { api, individual, otherDsp, upload } = await setup();
  await grant(api, otherDsp.userId, true);
  await as(api, otherDsp.username);
  assert.equal(canConfigureIspData((await api.getSession())!), true);
  await assert.rejects(() => api.listIspConfigurationSources(individual.id), /outside your assigned access/);
  await assert.rejects(() => api.openIspConfigurationDraft(upload.id), /outside your assigned access/);
});

test("T134 revoked: revoking the grant removes the entry and refuses every call", async () => {
  const { api, individual, dsp, upload } = await setup();
  await grant(api, dsp.userId, true);
  await as(api, dsp.username);
  await api.openIspConfigurationDraft(upload.id);

  await grant(api, dsp.userId, false);
  await as(api, dsp.username);
  const session = (await api.getSession())!;
  assert.notEqual(session.permissions["isp.configure"], true);
  assert.equal(canConfigureIspData(session), false, "revoking removes the surface");
  await assert.rejects(() => api.listIspConfigurationSources(individual.id), /permission/);
  await assert.rejects(() => api.openIspConfigurationDraft(upload.id), /permission/);
});

test("T134 role default: the Program Manager keeps the entry without any grant", async () => {
  const { api, individual, pm, upload } = await setup();
  await as(api, pm.username);
  const rows = await api.listIspConfigurationSources(individual.id);
  assert.deepEqual(rows.map((row) => [row.uploadId, row.state]), [[upload.id, "none"]]);
});
