import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CERTIFICATE_STAFF_ROLES,
  certificateReminder,
  certificateReminderNotices,
  latestCertificateReminders,
  longDate,
} from "./certificateReminders";

const cert = { userId: "staff", certificateId: "certificate", certName: "CPR", expiresOn: "2026-12-31" };
const named = { ...cert, holderName: "Pat Example" };
const bands = [60, 30, 7];

test("certificate reminders have one key per band, one per expiry, and a new cycle when the date changes", () => {
  const dates = ["2026-11-02", "2026-11-03", "2026-12-04", "2026-12-26", "2027-01-01", "2027-01-02"];
  const keys = dates.map((today) => certificateReminder("agency", cert, bands, today)?.dedupeKey);
  assert.deepEqual(keys, [
    "certificate.expiring:certificate:2026-12-31:60",
    "certificate.expiring:certificate:2026-12-31:60",
    "certificate.expiring:certificate:2026-12-31:30",
    "certificate.expiring:certificate:2026-12-31:7",
    "certificate.expired:certificate:2026-12-31",
    "certificate.expired:certificate:2026-12-31",
  ]);
  assert.notEqual(certificateReminder("agency", { ...cert, expiresOn: "2027-01-01" }, bands, "2026-12-26")?.dedupeKey, keys[3]);
});

test("an older certificate does not notify when a replacement is on file", () => {
  assert.deepEqual(latestCertificateReminders("agency", [
    cert, { ...cert, certificateId: "replacement", expiresOn: "2027-12-31" },
  ], bands, "2027-01-01"), []);
});

test("lead-time boundaries: the day a threshold is reached it applies; the day before it does not", () => {
  // Certificate expires 2026-12-31; each row is [today, expected reminder].
  const cases: Array<[string, string | null]> = [
    ["2025-12-31", null], // a year out
    ["2026-10-31", null], // 61 days: outside every lead time
    ["2026-11-01", "60"], // 60 days
    ["2026-11-30", "60"], // 31 days: still the 60-day reminder
    ["2026-12-01", "30"], // 30 days
    ["2026-12-23", "30"], // 8 days: still the 30-day reminder
    ["2026-12-24", "7"], // 7 days
    ["2026-12-31", "7"], // expires today: not yet expired
    ["2027-01-01", "expired"], // the day after
  ];
  for (const [today, want] of cases) {
    const notice = certificateReminder("agency", cert, bands, today);
    const got = notice === null ? null
      : notice.type === "certificate.expired" ? "expired"
      : String(notice.dedupeKey).split(":").pop()!;
    assert.equal(got, want, today);
  }
});

test("each reminder reaches the holder and the agency's HR and Administrator seats", () => {
  const notices = certificateReminderNotices("agency", named, bands, "2026-12-12");
  assert.deepEqual(CERTIFICATE_STAFF_ROLES, ["hr", "administrator"]);
  assert.deepEqual(notices.map((n) => [n.userId ?? null, n.roleKey ?? null, n.dedupeKey]), [
    ["staff", null, "certificate.expiring:certificate:2026-12-31:30"],
    [null, "hr", "certificate.expiring:hr:certificate:2026-12-31:30"],
    [null, "administrator", "certificate.expiring:administrator:certificate:2026-12-31:30"],
  ]);
  for (const n of notices) {
    assert.equal(n.agencyId, "agency");
    assert.equal(n.type, "certificate.expiring");
    assert.equal(n.deepLink, "/certificates/certificate");
    assert.equal(n.entityType, "certificate");
    assert.equal(n.entityId, "certificate");
  }
  const expired = certificateReminderNotices("agency", named, bands, "2027-01-05");
  assert.deepEqual(expired.map((n) => n.dedupeKey), [
    "certificate.expired:certificate:2026-12-31",
    "certificate.expired:hr:certificate:2026-12-31",
    "certificate.expired:administrator:certificate:2026-12-31",
  ]);
  assert.deepEqual(certificateReminderNotices("agency", named, bands, "2026-06-01"), []);
});

test("the words name the person, the certificate and the date, and never go stale", () => {
  const [holder, hr] = certificateReminderNotices("agency", named, bands, "2026-12-12");
  assert.equal(holder.title, "Certificate expiring");
  assert.equal(holder.body, "Your CPR expires on December 31, 2026. Upload the renewed copy before then so you stay cleared to work.");
  assert.equal(hr.body, "Pat Example's CPR expires on December 31, 2026. Make sure the renewed copy is on file before then.");
  const [gone, goneHr] = certificateReminderNotices("agency", named, bands, "2027-01-05");
  assert.equal(gone.title, "Certificate expired");
  assert.equal(gone.body, "Your CPR expired on December 31, 2026. Upload a renewed copy so you are cleared to work again.");
  assert.equal(goneHr.body, "Pat Example's CPR expired on December 31, 2026. A renewed copy needs to be on file before they are cleared to work again.");
  // No "in N days": a stored notice must still be true when it is read later.
  for (const n of [holder, hr, gone, goneHr]) assert.doesNotMatch(n.body, /\bin \d+ days?\b/);
  const unnamed = certificateReminderNotices("agency", cert, bands, "2026-12-12")[1];
  assert.match(unnamed.body, /^A staff member's CPR expires on December 31, 2026\./);
});

test("the seat copies are separate for each certificate and each person", () => {
  const notices = latestCertificateReminders("agency", [
    named,
    { ...named, certificateId: "other", userId: "colleague", holderName: "Sam Sample" },
    { ...named, certificateId: "cpi", certName: "CPI" },
  ], bands, "2026-12-12");
  const keys = notices.map((n) => n.dedupeKey);
  assert.equal(notices.length, 9);
  assert.equal(new Set(keys).size, 9, "no two notices share a key");
});

test("long dates read the calendar date with no time-zone shift", () => {
  assert.equal(longDate("2026-01-01"), "January 1, 2026");
  assert.equal(longDate("2026-12-31T00:00:00Z"), "December 31, 2026");
  assert.equal(longDate("not a date"), "not a date");
});
