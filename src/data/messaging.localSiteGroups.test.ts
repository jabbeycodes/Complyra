import assert from "node:assert/strict";
import { test } from "node:test";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import { centralTodayIso } from "./menuRecords";
import { SITE_GROUP_MANAGED_MESSAGE } from "./messaging";

/**
 * D67 (local / demo store): one staff group per program site, named after
 * it, in every member's inbox without anyone creating it; membership follows
 * home house + house assignments; nobody adds by hand; changes are logged
 * as system changes. Mirrors 20261217220000 (pgTAP: messaging_site_groups.sql).
 */

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  return { api, store };
}

test("each member sees their house's group, named exactly after the site, without creating it", async () => {
  const { api, store } = await setup();
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const home = store.db.memberships.find((row) => row.userId === dsp.userId)!.siteId!;
  const site = store.db.sites.find((row) => row.id === home)!;
  const groups = (await api.listMessageThreads()).filter((row) => row.kind === "site_group");
  assert.deepEqual(groups.map((row) => row.title), [site.name]);
  assert.equal(groups[0].siteId, site.id);

  const detail = await api.getMessageThread(groups[0].id);
  const expected = store.db.memberships
    .filter((row) => row.agencyId === dsp.agencyId && row.siteId === site.id && row.roleKey !== "auditor")
    .map((row) => row.userId)
    .sort();
  assert.deepEqual(detail.participants.map((row) => row.userId).sort(), expected,
    "exactly the house's staff");

  const sent = await api.sendMessage(groups[0].id, "Van keys are on the hook.");
  assert.equal(sent.body, "Van keys are on the hook.");
  await assert.rejects(
    api.addThreadParticipant(groups[0].id, store.db.memberships.find((row) => row.siteId !== site.id && row.userId !== dsp.userId && row.siteId)!.userId),
    (err: Error) => err.message === SITE_GROUP_MANAGED_MESSAGE,
  );
});

test("a house assignment joins the group; ending it leaves; both are logged as system changes", async () => {
  const { api, store } = await setup();
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const dspMembership = store.db.memberships.find(
    (row) => row.agencyId === admin.agencyId && row.roleKey === "dsp" && row.siteId,
  )!;
  const otherSite = store.db.sites.find(
    (row) => row.agencyId === admin.agencyId && row.id !== dspMembership.siteId,
  )!;
  // Materialise the groups as they stand.
  await api.listMessageThreads();
  const group = () =>
    store.db.messageThreads!.find((row) => row.kind === "site_group" && row.siteId === otherSite.id)!;
  const isMember = () =>
    store.db.messageParticipants!.some(
      (row) => row.threadId === group().id && row.userId === dspMembership.userId,
    );
  assert.equal(isMember(), false, "not a member before the assignment");

  const added = await api.addStaffAssignment({ userId: dspMembership.userId, siteId: otherSite.id });
  await api.listMessageThreads();
  assert.equal(isMember(), true, "an assignment starting today joins");
  assert.ok(store.db.audit.some((row) => row.action === "message_group.member_joined"
    && row.targetId === group().id && row.actorId === null
    && (row.metadata as { user_id?: string }).user_id === dspMembership.userId));

  const today = centralTodayIso();
  const yesterday = new Date(`${today}T12:00:00Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  await api.endStaffAssignment(added.id, yesterday.toISOString().slice(0, 10));
  await api.listMessageThreads();
  assert.equal(isMember(), false, "an ended assignment leaves");
  assert.ok(store.db.audit.some((row) => row.action === "message_group.member_left"
    && row.targetId === group().id && row.actorId === null));
  assert.ok(store.db.messages!.some((row) => row.threadId === group().id && row.kind === "system"
    && /left this house group\.$/.test(row.body)), "the group sees a visible note");
});
