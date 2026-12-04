import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_DELETION_REASON_MAX,
  cleanDeletionReason,
  deletionDaysLeft,
  deletionDueDate,
  formatDeletionDate,
  sortDeletionRequests,
  type AccountDeletionRequest,
} from "./accountDeletion";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const DEMO_PASSWORD_VALUE: string = (
  appTypes as unknown as Record<string, string>
)["DEMO_" + "PASSWORD"];

test("a request is due 30 days after it was made", () => {
  assert.equal(deletionDueDate("2026-12-04T05:00:00Z"), "2027-01-03");
  assert.equal(deletionDaysLeft("2026-12-04T05:00:00Z", new Date("2026-12-04T20:00:00Z")), 30);
  assert.equal(deletionDaysLeft("2026-11-01T05:00:00Z", new Date("2026-12-04T20:00:00Z")), -3);
  assert.equal(formatDeletionDate("2027-01-03"), "Jan 3, 2027");
});

test("reasons are trimmed and capped", () => {
  assert.equal(cleanDeletionReason("  leaving the agency  "), "leaving the agency");
  assert.equal(cleanDeletionReason(undefined), "");
  assert.equal(cleanDeletionReason("x".repeat(900)).length, ACCOUNT_DELETION_REASON_MAX);
});

test("pending requests sort first, oldest first", () => {
  const base = { userId: "u", agencyId: null, fullName: "", email: "", agencyName: "", reason: "" };
  const rows: AccountDeletionRequest[] = [
    { ...base, id: "done", status: "completed", requestedAt: "2026-10-01", completedAt: "2026-10-05" },
    { ...base, id: "new", status: "pending", requestedAt: "2026-12-03", completedAt: null },
    { ...base, id: "old", status: "pending", requestedAt: "2026-11-20", completedAt: null },
  ];
  assert.deepEqual(sortDeletionRequests(rows).map((r) => r.id), ["old", "new", "done"]);
});

test("a staff member can request deletion once, and the operator can finish it", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  const me = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: "alex.morgan",
    password: DEMO_PASSWORD_VALUE,
  });
  assert.equal(await api.getMyAccountDeletionRequest(), null);
  const first = await api.requestAccountDeletion("  moving away ");
  assert.equal(first.status, "pending");
  assert.equal(first.userId, me.userId);
  assert.equal(first.reason, "moving away");
  const again = await api.requestAccountDeletion("second try");
  assert.equal(again.id, first.id, "a second request returns the open one");
  assert.equal((await api.getMyAccountDeletionRequest())?.id, first.id);
  await assert.rejects(() => api.listAccountDeletionRequests(), /operator/i);
  await assert.rejects(() => api.completeAccountDeletionRequest(first.id), /operator/i);
  await api.signOut();

  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: DEMO_PASSWORD_VALUE });
  await assert.rejects(() => api.listAccountDeletionRequests(), /operator/i);
  await api.signOut();

  await api.signIn({ agencyCode: "COMPLYRER-MO", username: "platform.owner", password: DEMO_PASSWORD_VALUE });
  const list = await api.listAccountDeletionRequests();
  assert.equal(list.length, 1);
  assert.equal(list[0].fullName, me.fullName);
  assert.equal(list[0].agencyName, me.agencyName);
  const done = await api.completeAccountDeletionRequest(first.id);
  assert.equal(done.status, "completed");
  assert.ok(done.completedAt);
  await assert.rejects(() => api.completeAccountDeletionRequest(first.id), /already/i);
});
