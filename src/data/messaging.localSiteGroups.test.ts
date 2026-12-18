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
import { houseGroupIntroText, SITE_GROUP_MANAGED_MESSAGE } from "./messaging";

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
  // The house's staff: its home staff (never the auditor) plus, under T489,
  // the program manager(s) who oversee every house in the agency.
  const expected = store.db.memberships
    .filter((row) => row.agencyId === dsp.agencyId && row.roleKey !== "auditor"
      && (row.siteId === site.id || row.roleKey === "program_manager"))
    .map((row) => row.userId)
    .sort();
  assert.deepEqual(detail.participants.map((row) => row.userId).sort(), expected,
    "exactly the house's staff (home staff + overseeing PM)");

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

/**
 * T489 (D66 Therap parity + D67): oversight scope counts as site staff. The
 * demo's agency-wide program manager has no home house and no assignment —
 * exactly the retest seat — and oversees every house in the agency.
 */
function pmMembership(store: MemoryStore) {
  return store.db.memberships.find((row) => row.roleKey === "program_manager" && !row.siteId)!;
}
function usernameOf(store: MemoryStore, userId: string) {
  return store.db.profiles.find((row) => row.id === userId)!.username!;
}

test("T489: an agency-wide PM with no home house is in every house group she oversees, and reads and posts there", async () => {
  const { api, store } = await setup();
  const pm = pmMembership(store);
  const session = await api.signIn(login(usernameOf(store, pm.userId)));
  const houses = store.db.sites.filter((row) => row.agencyId === session.agencyId);
  assert.ok(houses.length >= 2, "fixture: the demo agency has at least two houses");

  const groups = (await api.listMessageThreads()).filter((row) => row.kind === "site_group");
  assert.deepEqual(groups.map((row) => row.siteId).sort(), houses.map((row) => row.id).sort(),
    "one group per overseen house, in her inbox without creating anything");
  for (const group of groups) {
    const sent = await api.sendMessage(group.id, "Overnight checks look good.");
    assert.equal(sent.body, "Overnight checks look good.");
    const detail = await api.getMessageThread(group.id);
    assert.ok(detail.participants.some((row) => row.userId === pm.userId), "she is listed as a member");
  }
  const joins = store.db.audit.filter((row) => row.action === "message_group.member_joined"
    && (row.metadata as { user_id?: string }).user_id === pm.userId);
  assert.equal(joins.length, houses.length, "each join is in the Activity log");
  assert.ok(joins.every((row) => row.actorId === null
    && (row.metadata as { reason?: string; actor?: string }).reason === "oversight"
    && (row.metadata as { actor?: string }).actor === "system"
    && /\(house oversight\)\.$/.test(row.detail)),
    "logged as a system change, with house oversight as the reason");
});

test("T489: removing oversight removes her from the house groups, logged and narrated", async () => {
  const { api, store } = await setup();
  const pm = pmMembership(store);
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.listMessageThreads();
  const groupIds = store.db.messageThreads!.filter((row) => row.kind === "site_group").map((row) => row.id);
  const memberOf = () => store.db.messageParticipants!
    .filter((row) => row.userId === pm.userId && groupIds.includes(row.threadId)).length;
  assert.equal(memberOf(), groupIds.length, "in every house group while she oversees them");

  pm.roleKey = "hr"; // oversight ends (role no longer oversees houses)
  await api.listMessageThreads();
  assert.equal(memberOf(), 0, "out of every house group once oversight ends");
  assert.equal(store.db.audit.filter((row) => row.action === "message_group.member_left"
    && (row.metadata as { user_id?: string }).user_id === pm.userId && row.actorId === null).length,
    groupIds.length, "each leave is Activity-logged as a system change");
});

test("T489: a seat with no house and no oversight has no house group and is not promised one", async () => {
  const { api, store } = await setup();
  const hr = store.db.memberships.find((row) => row.roleKey === "hr" && !row.siteId)!;
  await api.signIn(login(usernameOf(store, hr.userId)));
  const threads = await api.listMessageThreads();
  assert.equal(threads.filter((row) => row.kind === "site_group").length, 0, "no house group");
  const copy = houseGroupIntroText(threads);
  assert.doesNotMatch(copy, /is set up for you/);
  assert.match(copy, /No house group is in your list/);
});
