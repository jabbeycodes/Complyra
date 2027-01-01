/** T779: in-app identity requests. The database half is supabase/tests/binder_identity_requests.sql. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  BINDER_REQUEST_DAYS, BINDER_REQUEST_LABELS, binderRequestDay, binderRequestState, latestBinderRequest,
  type BinderRequest,
} from "./binderRequests";
import { createHrStore } from "./hrStore";
import { BINDER_REQUEST_FIELDS } from "../features/newHireBinder/useBinderRequests";
import { isIdentityDocumentKey } from "./documentClasses";
import { isNotificationType, notificationCategory, notificationDestination } from "../features/notifications/notify";

const NOW = Date.parse("2026-12-25T18:00:00Z");
const request = (over: Partial<BinderRequest> = {}): BinderRequest => ({
  id: "r1", agencyId: "a", staffId: "s", itemKey: "drivers-license", requestedByName: "HR Person",
  requestedAt: "2026-12-25T17:00:00Z", expiresAt: "2027-01-01T17:00:00Z", cancelledAt: null, answeredAt: null, ...over,
});

test("a request is open only while unanswered, uncancelled and inside its week", () => {
  assert.equal(binderRequestState(request(), NOW), "open");
  assert.equal(binderRequestState(request({ expiresAt: "2026-12-25T18:00:00Z" }), NOW), "expired");
  assert.equal(binderRequestState(request({ cancelledAt: "2026-12-25T17:30:00Z" }), NOW), "cancelled");
  assert.equal(binderRequestState(request({ answeredAt: "2026-12-25T17:30:00Z" }), NOW), "answered");
  assert.equal(binderRequestState(request({ expiresAt: "not a date" }), NOW), "expired", "an unreadable end date is closed");
});

test("the newest request for the item is the one shown", () => {
  const rows = [request({ id: "old", requestedAt: "2026-12-01T00:00:00Z" }), request({ id: "new" }),
    request({ id: "i9", itemKey: "i9-employment-eligibility", requestedAt: "2026-12-26T00:00:00Z" })];
  assert.equal(latestBinderRequest(rows, "drivers-license")?.id, "new");
  assert.equal(latestBinderRequest(rows, "mvr"), null);
  // Cancelled and asked again in the same instant: the open one is shown, in either order.
  const pair = [request({ id: "cancelled", cancelledAt: "2026-12-25T17:00:00Z" }), request({ id: "again" })];
  assert.equal(latestBinderRequest(pair, "drivers-license")?.id, "again");
  assert.equal(latestBinderRequest([...pair].reverse(), "drivers-license")?.id, "again");
});

test("dates are the agency's day, not the UTC one", () => {
  assert.equal(binderRequestDay("2027-01-02T03:00:00Z"), "Jan 1, 2027");
});

test("both request routes, the database and the file rules name the same identity items", () => {
  const keys = Object.keys(BINDER_REQUEST_LABELS);
  assert.deepEqual(keys.sort(), Object.keys(BINDER_REQUEST_FIELDS).sort());
  for (const key of keys) assert.ok(isIdentityDocumentKey(key), `${key} opens only through the signed-in route`);
  const sql = readFileSync(new URL("../../supabase/migrations/20261225140000_t779_binder_identity_requests.sql", import.meta.url), "utf8");
  for (const key of keys) assert.ok(sql.includes(`'${key}'`), key);
  assert.ok(sql.includes(`interval '${BINDER_REQUEST_DAYS} days'`));
});

test("the notice is a known type, sits with records, and opens the Employee Hub", () => {
  assert.ok(isNotificationType("document.requested"));
  assert.equal(notificationCategory("document.requested"), "records");
  assert.equal(notificationDestination("/hub/binder")?.page, "Employee Hub");
});

test("demo store: ask, see it from the other side, upload answers it; cancel and ask again", async (t) => {
  // Two people on one shared computer: both stores read the same saved records.
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    setItem: (key: string, value: string) => saved.set(key, value),
    getItem: (key: string) => saved.get(key) ?? null,
    removeItem: (key: string) => saved.delete(key),
  } });
  t.after(() => Reflect.deleteProperty(globalThis, "localStorage"));
  const staff = "t779-staff";
  const hr = createHrStore({ agencyId: "t779-agency", userId: "t779-hr", roleKey: "hr" });
  const self = createHrStore({ agencyId: "t779-agency", userId: staff, roleKey: "dsp" });
  await hr.requestBinderDocument(staff, "drivers-license");
  await assert.rejects(hr.requestBinderDocument(staff, "drivers-license"), /already asked/);
  await assert.rejects(hr.requestBinderDocument(staff, "mvr"), /Choose/);
  await assert.rejects(hr.requestBinderDocument("t779-hr", "drivers-license"), /own binder/);
  const state = async (store: typeof hr) => {
    const latest = latestBinderRequest(await store.listBinderRequests(staff), "drivers-license");
    return latest && binderRequestState(latest);
  };
  assert.equal(await state(self), "open");
  await hr.cancelBinderRequest((await hr.listBinderRequests(staff))[0].id);
  assert.equal(await state(self), "cancelled");
  await hr.requestBinderDocument(staff, "drivers-license");
  assert.equal(await state(self), "open");
  await self.uploadBinderDocument({ staffId: staff, itemKey: "drivers-license", uploaderName: "Worker",
    file: new File(["%PDF-1.4"], "license.pdf", { type: "application/pdf" }) });
  assert.equal(await state(hr), "answered");
});
