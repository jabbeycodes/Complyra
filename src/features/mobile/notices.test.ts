/** T660: phone notices say which day, group by day, and can be searched. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { NotificationRow } from "../notifications/notify";
import { filterNotices, groupUnreadText, noticeDays, noticeTimeLabel, unreadLine } from "./notices";

const NOW = new Date("2026-12-22T07:25:00.000Z"); // Dec 22, 1:25 AM Central
const row = (id: string, created_at: string, over: Partial<NotificationRow> = {}) =>
  ({ id, type: "training.assigned", title: `Notice ${id}`, body: "", deep_link: "/", entity_id: null, read_at: null, created_at, ...over }) as unknown as NotificationRow;

test("T660: last night's 7 PM reads as yesterday, not as a time still to come", () => {
  assert.equal(noticeTimeLabel("2026-12-22T01:00:00.000Z", NOW), "Yesterday, 7:00 PM Central");
  assert.equal(noticeTimeLabel("2026-12-22T07:05:00.000Z", NOW), "Today, 1:05 AM Central");
  assert.equal(noticeTimeLabel("2026-12-19T18:00:00.000Z", NOW), "Sat, Dec 19, 12:00 PM Central");
  assert.equal(noticeTimeLabel("2025-12-19T18:00:00.000Z", NOW), "Fri, Dec 19, 2025, 12:00 PM Central");
  assert.equal(noticeTimeLabel("nonsense", NOW), "");
});

test("T660: notices sit under their Central day, newest day first", () => {
  const days = noticeDays(
    [row("a", "2026-12-22T07:05:00.000Z"), row("b", "2026-12-22T01:00:00.000Z"), row("c", "2026-12-21T15:00:00.000Z"), row("d", "2026-12-19T18:00:00.000Z")],
    NOW,
  );
  assert.deepEqual(days.map((d) => [d.label, d.groups.length]), [["Today", 1], ["Yesterday", 2], ["Sat, Dec 19", 1]]);
});

test("T660: search reads the title and body; unread only hides read notices", () => {
  const rows = [
    row("1", "2026-12-22T07:05:00.000Z", { title: "Training due", body: "CPR for Staff Member A" }),
    row("2", "2026-12-22T07:04:00.000Z", { title: "New message", read_at: "2026-12-22T07:06:00.000Z" }),
  ];
  const ids = (q: string, unreadOnly = false) => filterNotices(rows, { query: q, unreadOnly }).map((r) => r.id);
  assert.deepEqual(ids(""), ["1", "2"]);
  assert.deepEqual(ids("  cpr "), ["1"]);
  assert.deepEqual(ids("staff training"), ["1"], "every word, in any order");
  assert.deepEqual(ids("", true), ["1"]);
  assert.deepEqual(ids("message", true), []);
});

test("T660: the page says the exact unread count the badge shortens", () => {
  assert.equal(unreadLine(161), "161 unread");
  assert.equal(unreadLine(1), "1 unread");
  assert.equal(unreadLine(0), "Nothing unread");
});

test("T811: a grouped notice says its count is its own, so it cannot be read against the screen's total", () => {
  assert.equal(groupUnreadText(1, 10), "1 of these 10 unread");
  assert.equal(groupUnreadText(10, 10), "All 10 unread");
  assert.equal(groupUnreadText(1, 1), "Unread");
  assert.equal(groupUnreadText(0, 10), "");
});
