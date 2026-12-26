/** Due times on the agency's own clock. The database half is supabase/tests/agency_clock_deadline_notices.sql. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agencyClockDay, agencyClockTime } from "./agencyClock";
import { AGENCY_TIMEZONES } from "./agencyIdentity";

const plain = (text: string) => text.replaceAll("\u202f", " ");

test("a due time reads on the agency's clock, and any zone but Central is named", () => {
  const at = "2026-12-26T14:05:00Z";
  assert.equal(plain(agencyClockTime(at, "America/Denver")), "Dec 26, 7:05 AM Mountain time");
  assert.equal(plain(agencyClockTime(at, "America/New_York")), "Dec 26, 9:05 AM Eastern time");
  assert.equal(plain(agencyClockTime("2026-07-01T14:05:00Z", "America/Phoenix")), "Jul 1, 7:05 AM Arizona time");
  for (const zone of ["America/Chicago", "", null, undefined, "Not/AZone"]) {
    assert.equal(plain(agencyClockTime(at, zone)), "Dec 26, 8:05 AM", String(zone));
  }
});

test("a due day is the agency's calendar day", () => {
  const at = "2026-12-26T06:30:00Z";
  assert.equal(agencyClockDay(at, "America/Denver"), "Dec 25");
  assert.equal(agencyClockDay(at, "America/New_York"), "Dec 26");
  for (const zone of ["America/Chicago", "", null, undefined, "Not/AZone"]) assert.equal(agencyClockDay(at, zone), "Dec 26", String(zone));
});

test("the notices the database writes name the zones as the app does", () => {
  const migration = readFileSync("supabase/migrations/20261226110000_agency_clock_deadline_notices.sql", "utf8");
  for (const { value, label } of AGENCY_TIMEZONES) {
    assert.ok(migration.includes(`when '${value}' then '${value === "America/Chicago" ? "" : ` ${label}`}'`), label);
  }
});
