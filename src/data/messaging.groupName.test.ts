import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import {
  GROUP_NAME_NEEDS_GROUP,
  SITE_GROUP_NAME_MESSAGE,
  canRenameThread,
  threadNameField,
} from "./messaging";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";

/** T783: a staff-started group can be named at the start and renamed later. */

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

async function cast() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const idOf = (role: string) =>
    store.db.memberships.find((row) => row.agencyId === admin.agencyId && row.roleKey === role)!.userId;
  const dsp = store.db.profiles.find((row) => row.username === DEMO_DSP_USERNAME)!.id;
  return { api, store, admin, dsp, nurse: idOf("nurse"), manager: idOf("house_manager") };
}

test("a group takes the name given at the start, and any member can rename it", async () => {
  const { api, dsp, nurse } = await cast();
  const id = await api.createMessageThread({
    recipientUserIds: [dsp, nurse], subject: "Weekend team", body: "Who is on Saturday?",
  });
  assert.equal((await api.getMessageThread(id)).title, "Weekend team");

  await api.signOut();
  const member = await api.signIn(login(DEMO_DSP_USERNAME));
  await api.renameMessageThread(id, "  Weekend \n  cover ");
  const renamed = await api.getMessageThread(id);
  assert.equal(renamed.title, "Weekend cover", "spaces are tidied");
  const note = renamed.messages.at(-1)!;
  assert.equal(note.kind, "system");
  assert.equal(note.body, `${member.fullName} renamed this group to “Weekend cover”.`);
});

test("a rename never counts as an unread message", async () => {
  const { api, dsp, nurse } = await cast();
  const id = await api.createMessageThread({ recipientUserIds: [dsp, nurse], body: "Hello" });
  await api.signOut();
  await api.signIn(login(DEMO_DSP_USERNAME));
  await api.markThreadRead(id);
  await api.signOut();
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  await api.renameMessageThread(id, "Weekend team");
  await api.signOut();
  await api.signIn(login(DEMO_DSP_USERNAME));
  const row = (await api.listMessageThreads()).find((thread) => thread.id === id)!;
  assert.equal(row.title, "Weekend team");
  assert.equal(row.unreadCount, 0);
});

test("a blank name goes back to people's names; the same name again writes nothing", async () => {
  const { api, admin, dsp, nurse } = await cast();
  const id = await api.createMessageThread({ recipientUserIds: [dsp, nurse], subject: "Weekend team", body: "Hi" });
  await api.renameMessageThread(id, "Weekend team");
  assert.equal((await api.getMessageThread(id)).messages.length, 1);
  await api.renameMessageThread(id, "   ");
  const cleared = await api.getMessageThread(id);
  assert.equal(cleared.subject, "");
  assert.equal(cleared.messages.at(-1)!.body, `${admin.fullName} removed this group's name.`);
});

test("refused: a house group, a two-person conversation, a long name, and someone outside the group", async () => {
  const { api, dsp, nurse, manager } = await cast();
  const pair = await api.createMessageThread({ recipientUserIds: [nurse], subject: "Refill", body: "Hi" });
  const group = await api.createMessageThread({ recipientUserIds: [nurse, manager], body: "Hi" });
  await assert.rejects(api.renameMessageThread(pair, "New"), { message: GROUP_NAME_NEEDS_GROUP });
  await assert.rejects(api.renameMessageThread(group, "x".repeat(121)), /limited to 120 characters/);
  await api.signOut();
  await api.signIn(login(DEMO_DSP_USERNAME));
  assert.ok(dsp);
  await assert.rejects(api.renameMessageThread(group, "New"), { message: "Conversation not found." });
  const house = (await api.listMessageThreads()).find((thread) => thread.kind === "site_group")!;
  await assert.rejects(api.renameMessageThread(house.id, "New"), { message: SITE_GROUP_NAME_MESSAGE });
  assert.equal(canRenameThread(house), false);
});

test("the Activity log records who renamed a group, never the private name", async () => {
  const { api, store, admin, dsp, nurse } = await cast();
  const id = await api.createMessageThread({ recipientUserIds: [dsp, nurse], subject: "Old words", body: "Hi" });
  await api.renameMessageThread(id, "Private words");
  const row = store.db.audit.find((item) => item.action === "message_group.renamed" && item.targetId === id)!;
  assert.equal(row.actorId, admin.userId);
  assert.doesNotMatch(JSON.stringify(row), /Private words|Old words/);
});

test("names show plainly: typed formatting tags are not part of a group's name", async () => {
  const { api, dsp, nurse } = await cast();
  const id = await api.createMessageThread({ recipientUserIds: [dsp, nurse], subject: "<b>Weekend</b> team", body: "Hi" });
  assert.equal((await api.getMessageThread(id)).title, "Weekend team");
  await api.renameMessageThread(id, "<i>Night</i> team");
  const detail = await api.getMessageThread(id);
  assert.equal(detail.title, "Night team");
  assert.match(detail.messages.at(-1)!.body, /to “Night team”\.$/);
});

test("the start form asks for a group name once two or more people are picked", () => {
  assert.equal(threadNameField(1).label, "Subject (optional)");
  assert.equal(threadNameField(2).label, "Group name (optional)");
});

test("hosted: a rename is one RPC; a database error never reaches the screen", async () => {
  const calls: unknown[] = [];
  let error: { code: string; message: string } | null = null;
  const api = new HostedApi({
    rpc: async (name: string, args: unknown) => (calls.push([name, args]), { data: null, error }),
  } as unknown as SupabaseClient);
  (api as unknown as { requireSession(): Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "u", agencyId: "a", roleKey: "dsp", role: "dsp", fullName: "Staff" }) as SessionUser;
  await api.renameMessageThread("t1", " Weekend  team ");
  assert.deepEqual(calls, [["rename_message_thread", { p_thread_id: "t1", p_name: "Weekend team" }]]);

  const original = console.error;
  console.error = () => {};
  try {
    error = { code: "42501", message: "permission denied for table message_threads" };
    await assert.rejects(api.renameMessageThread("t1", "x"), { message: "Couldn't rename that group. Please try again." });
    error = { code: "P0001", message: SITE_GROUP_NAME_MESSAGE };
    await assert.rejects(api.renameMessageThread("t1", "x"), { message: SITE_GROUP_NAME_MESSAGE });
  } finally {
    console.error = original;
  }
});
