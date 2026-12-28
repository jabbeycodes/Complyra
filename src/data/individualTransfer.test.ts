/**
 * T455 — move an Individual to another house. Shared rules + the local store
 * mirror of public.transfer_individual (parity with
 * supabase/tests/individual_transfer.sql). Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { defaultPermissions } from "./permissions";
import {
  cleanTransferReason,
  currentHouseStaffIds,
  houseFullMessage,
  housePlacesLabel,
  orderedTransferSites,
  trainingAtCurrentHouse,
  transferAccessLines,
  transferMovesLines,
  transferReasonProblem,
  type TransferPreview,
} from "./individualTransfer";

function api() {
  return new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
}
const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

/* ------------------------------------------------------------------ */
/* Shared rules                                                        */
/* ------------------------------------------------------------------ */

test("T455: a reason is required, whitespace-collapsed, 5–500 characters", () => {
  assert.equal(cleanTransferReason("  Closer   to\nfamily "), "Closer to family");
  assert.match(transferReasonProblem("   ok  ") ?? "", /at least 5 characters/);
  assert.equal(transferReasonProblem("Closer to family"), null);
  assert.match(transferReasonProblem("x".repeat(501)) ?? "", /under 500 characters/);
});

test("T455: the full-house refusal is plain words with the numbers", () => {
  assert.equal(houseFullMessage("Test House", 3, 3), "Test House is full. 3 of 3 places are taken. Choose another house.");
  assert.equal(housePlacesLabel({ people: 2, cap: 3 }), "2 of 3 places taken");
});

test("T455: open houses list first, then full ones, each by name", () => {
  const sites = orderedTransferSites([
    { id: "1", name: "B House", people: 3, cap: 3, full: true, staff: 1 },
    { id: "2", name: "C House", people: 0, cap: 3, full: false, staff: 0 },
    { id: "3", name: "A House", people: 1, cap: 3, full: false, staff: 2 },
  ]);
  assert.deepEqual(sites.map((site) => site.name), ["A House", "C House", "B House"]);
});

const preview: TransferPreview = {
  individualId: "p",
  fromSiteId: "old",
  fromSiteName: "Old House",
  sites: [{ id: "new", name: "New House", people: 1, cap: 3, full: false, staff: 1 }],
  moves: { medications: 1, consents: 2, documents: 0, lifeEvents: 1, openItems: 3 },
  stays: { personAssignments: 1, delegations: 2 },
};

test("T455: the confirm step names what moves and who will see the person — no dates (D68)", () => {
  const moves = transferMovesLines(preview);
  assert.deepEqual(moves, [
    "Chart and profile",
    "1 medicine on the MAR",
    "2 consents",
    "0 documents",
    "1 life event",
    "3 open items",
  ]);
  const access = transferAccessLines(preview, preview.sites[0]);
  assert.match(access[0], /Staff at New House will see this person right away \(1 staff member\)/);
  assert.match(access[1], /Staff at Old House will no longer see this person/);
  assert.match(access[2], /1 staff member is assigned to this person directly and will keep that assignment/);
  assert.match(access[3], /2 nurse delegations stay with the staff at Old House/);
  for (const line of [...moves, ...access]) {
    assert.doesNotMatch(line, /\b(date|start|end date|effective|last day)\b/i, `no date wording: ${line}`);
  }
});

test("T455: readiness counts only staff at the person's current house", () => {
  const person = { id: "p1", siteId: "new" };
  const ids = currentHouseStaffIds(
    person,
    [
      { userId: "old-home", siteId: "old" },
      { userId: "new-home", siteId: "new" },
      { userId: "expired", siteId: "new", expiresOn: "2000-01-01" },
      { userId: "floater", siteId: null },
      { userId: "direct", siteId: null },
    ],
    [
      { userId: "floater", siteId: "new", individualId: null, startsOn: "2026-12-19", endsOn: "2026-12-19" },
      { userId: "direct", siteId: "old", individualId: "p1", startsOn: "2026-01-01", endsOn: null },
      { userId: "expired", siteId: "new", individualId: null, startsOn: "2026-01-01", endsOn: null },
      { userId: "old-home", siteId: "new", individualId: null, startsOn: "2026-01-01", endsOn: "2026-12-18" },
      { userId: "old-home", siteId: null, individualId: "p1", startsOn: "2026-12-20", endsOn: null },
    ],
    "2026-12-19",
  );
  assert.deepEqual(ids, ["direct", "floater", "new-home"]);
  const rows = ["old-home", "new-home"].map((staffUserId) => ({ checklist: { staffUserId } }));
  assert.deepEqual(trainingAtCurrentHouse(rows, ids).map((row) => row.checklist.staffUserId), ["new-home"]);
  assert.equal(trainingAtCurrentHouse(rows, undefined).length, 2, "legacy callers count every row");
});

test("T455: individuals.transfer defaults to administrator and program manager only", () => {
  const holders = ["administrator", "house_manager", "program_manager", "dsp", "nurse", "hr", "auditor"]
    .filter((role) => defaultPermissions(role)["individuals.transfer"]);
  assert.deepEqual(holders, ["administrator", "program_manager"]);
});

/* ------------------------------------------------------------------ */
/* Local store mirror of public.transfer_individual                    */
/* ------------------------------------------------------------------ */

test("T455: a DSP and a house manager (no grant) cannot preview or move", async () => {
  for (const username of [DEMO_DSP_USERNAME, DEMO_HM_USERNAME]) {
    const local = api();
    const session = await local.signIn(login(username));
    const workspace = await local.loadWorkspace(session);
    const person = workspace.individuals[0];
    assert.ok(person, "the role sees at least one person");
    await assert.rejects(() => local.previewIndividualTransfer(person.id), /permission to move people between houses/);
    const other = workspace.sites.find((site) => site.id !== person.siteId) ?? workspace.sites[0];
    await assert.rejects(
      () => local.transferIndividual({ individualId: person.id, toSiteId: other.id, reason: "Closer to family" }),
      /permission to move people between houses/,
    );
  }
});

test("T455: the preview lists every other house with places taken and a full flag", async () => {
  const local = api();
  const session = await local.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await local.loadWorkspace(session);
  const willow = workspace.sites.find((row) => row.name === "Willow House")!;
  const person = workspace.individuals.find((row) => row.siteId === willow.id)!;
  const result = await local.previewIndividualTransfer(person.id);
  assert.equal(result.fromSiteName, "Willow House");
  assert.ok(!result.sites.some((site) => site.id === willow.id), "the current house is not offered");
  const cedar = result.sites.find((site) => site.name === "Cedar House")!;
  assert.equal(cedar.cap, 2);
  assert.equal(cedar.full, true, "the demo Cedar House is full");
});

test("T455: a move is one step — house, records, Activity — and the old house loses the person", async () => {
  const local = api();
  const session = await local.signIn(login(DEMO_ADMIN_USERNAME));
  const workspace = await local.loadWorkspace(session);
  const store = (local as unknown as { store: MemoryStore }).store;
  // The house manager reaches the person through their house only: drop the
  // demo seed's person-level rows for this person so the house is the path.
  const hmApi = new LocalApi(store);
  const hm = await hmApi.signIn(login(DEMO_HM_USERNAME));
  const person = (await hmApi.loadWorkspace(hm)).individuals.find((row) => row.siteId === hm.siteId)!;
  assert.ok(person, "the house manager sees someone at their house");
  const direct = store.db.assignments.filter((a) => a.individualId === person.id && a.userId === hm.userId);
  store.db.assignments = store.db.assignments.filter((a) => !direct.includes(a));
  // Someone else (the nurse) holds a person-level assignment, which names the
  // person, not the house, and is kept (D68).
  const nurseId = store.db.memberships.find((m) => m.roleKey === "nurse" && m.agencyId === hm.agencyId)!.userId;
  store.db.assignments.push({ ...direct[0], id: crypto.randomUUID(), userId: nurseId });

  await local.signIn(login(DEMO_ADMIN_USERNAME));
  const birch = await local.createSite({ name: "Birch House", address: "4 Birch Street", programName: "Residential services" });

  await assert.rejects(
    () => local.transferIndividual({ individualId: person.id, toSiteId: birch.id, reason: " no " }),
    /at least 5 characters/,
  );
  await assert.rejects(
    () => local.transferIndividual({ individualId: person.id, toSiteId: person.siteId, reason: "Closer to family" }),
    /already lives at/,
  );

  const fromName = workspace.sites.find((row) => row.id === person.siteId)!.name;
  const saved = await local.transferIndividual({
    individualId: person.id,
    toSiteId: birch.id,
    reason: "  Closer   to family ",
  });
  assert.equal(saved.toSiteName, "Birch House");
  assert.equal(saved.fromSiteName, fromName);
  assert.equal(saved.reason, "Closer to family");

  assert.equal(store.db.individuals.find((row) => row.id === person.id)!.siteId, birch.id);
  for (const row of store.db.requirements.filter((r) => r.individualId === person.id)) {
    assert.equal(row.siteId, birch.id, "requirements follow the person");
  }
  for (const row of store.db.documentUploads.filter((r) => r.individualId === person.id)) {
    assert.equal(row.siteId, birch.id, "uploads follow the person");
  }

  const entry = store.db.audit.find((row) => row.action === "individual.transferred");
  assert.ok(entry, "an Activity entry is written");
  assert.equal(entry.actorId, session.userId);
  assert.equal(entry.targetId, person.id);
  assert.match(entry.detail, new RegExp(`moved a person from ${fromName} to Birch House\\. Reason: Closer to family`));
  assert.ok(!entry.detail.includes(person.name), "the Activity line never names the person");
  const meta = (entry as { metadata?: Record<string, unknown> }).metadata ?? {};
  assert.equal(meta.from_site_name, fromName);
  assert.equal(meta.to_site_name, "Birch House");
  assert.equal(meta.reason, "Closer to family");

  const hmAgain = await hmApi.signIn(login(DEMO_HM_USERNAME));
  const after = await hmApi.loadWorkspace(hmAgain);
  assert.ok(!after.individuals.some((row) => row.id === person.id), "the old house no longer sees the person");
  assert.ok(
    store.db.assignments.some((a) => a.individualId === person.id && a.userId === nurseId),
    "a person-level assignment is kept (D68)",
  );
});

test("T455: an administrator's per-person grant lets a house manager move someone; revoking takes it away", async () => {
  const local = api();
  const hmFirst = await local.signIn(login(DEMO_HM_USERNAME));
  const hmId = hmFirst.userId;
  await local.signIn(login(DEMO_ADMIN_USERNAME));
  await local.setPipelinePermissionGrant(hmId, "individuals.transfer", true);

  const hm = await local.signIn(login(DEMO_HM_USERNAME));
  const workspace = await local.loadWorkspace(hm);
  const person = workspace.individuals[0];
  const preview = await local.previewIndividualTransfer(person.id);
  assert.equal(preview.individualId, person.id);

  await local.signIn(login(DEMO_ADMIN_USERNAME));
  await local.setPipelinePermissionGrant(hmId, "individuals.transfer", false);
  await local.signIn(login(DEMO_HM_USERNAME));
  await assert.rejects(() => local.previewIndividualTransfer(person.id), /permission to move people between houses/);
});
