import assert from "node:assert/strict";
import { test } from "node:test";
import type { SupabaseClient } from "@supabase/supabase-js";
import { HostedApi } from "./hostedApi";
import { LocalApi, MemoryStore } from "./localApi";
import {
  CONVERSATION_NOT_FOUND,
  GROUP_LEAVE_NEEDS_GROUP,
  SITE_GROUP_LEAVE_MESSAGE,
  canLeaveThread,
} from "./messaging";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";

/** T839: leaving a group ends the membership; hiding only tidies the list. */

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

async function cast() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const idOf = (role: string) =>
    store.db.memberships.find((row) => row.agencyId === admin.agencyId && row.roleKey === role)!.userId;
  const dsp = store.db.profiles.find((row) => row.username === DEMO_DSP_USERNAME)!.id;
  const as = async (username: string) => {
    await api.signOut();
    return api.signIn(login(username));
  };
  return { api, store, admin, dsp, nurse: idOf("nurse"), manager: idOf("house_manager"), as };
}

/** A group of three in which the DSP has written, then left. */
async function afterLeaving() {
  const setup = await cast();
  const { api, dsp, nurse, as } = setup;
  const id = await api.createMessageThread({
    recipientUserIds: [dsp, nurse], subject: "Weekend team", body: "Who is on Saturday?",
  });
  const leaver = await as(DEMO_DSP_USERNAME);
  await api.sendMessage(id, "Marigold shift is mine");
  await api.leaveMessageThread(id);
  return { ...setup, id, leaver };
}

test("someone who leaves is no longer a member and loses every way in", async () => {
  const { api, store, id, dsp } = await afterLeaving();
  assert.ok(!store.db.messageParticipants!.some((row) => row.threadId === id && row.userId === dsp));
  assert.ok(!(await api.listMessageThreads()).some((row) => row.id === id));
  assert.deepEqual(await api.searchMessages("Marigold"), []);
  for (const attempt of [
    () => api.getMessageThread(id),
    () => api.sendMessage(id, "Still here"),
    () => api.markThreadRead(id),
    () => api.addThreadParticipant(id, dsp),
    () => api.leaveMessageThread(id),
  ]) {
    await assert.rejects(attempt(), { message: CONVERSATION_NOT_FOUND });
  }
});

test("a newer message does not reach someone who left, unlike a hidden conversation", async () => {
  const { api, store, id, dsp, as } = await afterLeaving();
  const notices = () => store.db.notifications!.filter((row) => row.userId === dsp && row.entityId === id).length;
  const before = notices();
  await as(DEMO_ADMIN_USERNAME);
  await api.sendMessage(id, "New plan for Sunday");
  assert.equal(notices(), before, "no new bell entry");
  await as(DEMO_DSP_USERNAME);
  assert.ok(!(await api.listMessageThreads()).some((row) => row.id === id), "it does not come back");
});

test("the group keeps every message under its author's name and sees who left", async () => {
  const { api, id, dsp, leaver, as } = await afterLeaving();
  await as(DEMO_ADMIN_USERNAME);
  const detail = await api.getMessageThread(id);
  assert.ok(!detail.participants.some((row) => row.userId === dsp));
  const kept = detail.messages.find((row) => row.body === "Marigold shift is mine")!;
  assert.equal(kept.senderName, leaver.fullName);
  const note = detail.messages.at(-1)!;
  assert.equal(note.kind, "system");
  assert.equal(note.body, `${leaver.fullName} left this conversation.`);
  assert.equal(detail.unreadCount, 1, "the note is not an unread message");
  assert.equal((await api.searchMessages("Marigold"))[0].senderName, leaver.fullName);
});

test("someone still in the group can add the person back", async () => {
  const { api, id, dsp, as } = await afterLeaving();
  await as(DEMO_ADMIN_USERNAME);
  await api.addThreadParticipant(id, dsp);
  await as(DEMO_DSP_USERNAME);
  assert.ok((await api.getMessageThread(id)).messages.some((row) => row.body === "Who is on Saturday?"));
});

test("refused: a two-person conversation, a house group, and someone outside the group", async () => {
  const { api, nurse, manager, as } = await cast();
  const pair = await api.createMessageThread({ recipientUserIds: [nurse], body: "Hi" });
  const group = await api.createMessageThread({ recipientUserIds: [nurse, manager], body: "Hi" });
  assert.equal(canLeaveThread(await api.getMessageThread(pair)), false);
  assert.equal(canLeaveThread(await api.getMessageThread(group)), true);
  await assert.rejects(api.leaveMessageThread(pair), { message: GROUP_LEAVE_NEEDS_GROUP });
  await as(DEMO_DSP_USERNAME);
  await assert.rejects(api.leaveMessageThread(group), { message: CONVERSATION_NOT_FOUND });
  const house = (await api.listMessageThreads()).find((row) => row.kind === "site_group")!;
  assert.equal(canLeaveThread(house), false);
  await assert.rejects(api.leaveMessageThread(house.id), { message: SITE_GROUP_LEAVE_MESSAGE });
});

test("the Activity log records who left, never the group's private name", async () => {
  const { store, id, dsp } = await afterLeaving();
  const rows = store.db.audit.filter((row) => row.action === "message_group.member_left" && row.targetId === id);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actorId, dsp);
  assert.doesNotMatch(JSON.stringify(rows[0]), /Weekend team/);
});

function hosted(client: unknown) {
  const api = new HostedApi(client as SupabaseClient);
  (api as unknown as { requireSession(): Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "u1", agencyId: "a", roleKey: "dsp", role: "dsp", fullName: "Staff One" }) as SessionUser;
  return api;
}

test("hosted: leaving is one RPC; a database error never reaches the screen", async () => {
  const calls: unknown[] = [];
  let error: { code: string; message: string } | null = null;
  const api = hosted({ rpc: async (name: string, args: unknown) => (calls.push([name, args]), { data: null, error }) });
  await api.leaveMessageThread("t1");
  assert.deepEqual(calls, [["leave_message_thread", { p_thread_id: "t1" }]]);
  const original = console.error;
  console.error = () => {};
  try {
    error = { code: "42501", message: "permission denied for table message_participants" };
    await assert.rejects(api.leaveMessageThread("t1"), { message: "Couldn't leave that group. Please try again." });
    error = { code: "P0001", message: GROUP_LEAVE_NEEDS_GROUP };
    await assert.rejects(api.leaveMessageThread("t1"), { message: GROUP_LEAVE_NEEDS_GROUP });
  } finally {
    console.error = original;
  }
});

test("hosted: messages from someone who left keep their author's name", async () => {
  const at = "2026-12-30T10:00:00Z";
  const tables: Record<string, Record<string, unknown>[]> = {
    message_threads: [{ id: "t1", agency_id: "a", kind: "direct", subject: "", created_by: "u1", created_at: at, last_message_at: at }],
    message_participants: ["u1", "u2"].map((user_id) => ({ thread_id: "t1", agency_id: "a", user_id, added_at: at, last_read_at: at })),
    messages: [{ id: "m1", thread_id: "t1", agency_id: "a", sender_id: "gone", kind: "user", body: "Marigold shift", created_at: at }],
    profiles: [["u1", "Staff One"], ["u2", "Staff Two"], ["gone", "Staff Three"]].map(([id, full_name]) => ({ id, full_name })),
    memberships: [],
  };
  // The few query steps these reads use, over the rows above.
  const from = (table: string) => {
    let rows = tables[table];
    const query = {
      select: () => query,
      order: () => query,
      limit: () => query,
      ilike: () => query,
      eq: (column: string, value: unknown) => ((rows = rows.filter((row) => row[column] === value)), query),
      in: (column: string, values: unknown[]) => ((rows = rows.filter((row) => values.includes(row[column]))), query),
      maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
      then: (done: (answer: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
    };
    return query;
  };
  const api = hosted({ from });
  const detail = await api.getMessageThread("t1");
  assert.equal(detail.messages[0].senderName, "Staff Three");
  assert.deepEqual(detail.participants.map((row) => row.fullName), ["Staff One", "Staff Two"]);
  assert.equal((await api.listMessageThreads())[0].lastMessageSenderName, "Staff Three");
  assert.equal((await api.searchMessages("Marigold"))[0].senderName, "Staff Three");
});
