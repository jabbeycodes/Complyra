import assert from "node:assert/strict";
import { test } from "node:test";
import { certificateReminder, latestCertificateReminders } from "./certificateReminders";

const cert = { userId: "staff", certificateId: "certificate", certName: "CPR", expiresOn: "2026-12-31" };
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
