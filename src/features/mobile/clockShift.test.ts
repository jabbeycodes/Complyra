/** T659: the clock screen says which shift, which home, and which time zone. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { HrShift } from "../../data/hr";
import { clockShiftText, shiftForClock } from "./clockShift";

const NOW = new Date("2026-12-22T19:00:00.000Z"); // 1:00 PM Central
const shift = (id: string, startsAt: string, endsAt: string, over: Partial<HrShift> = {}) =>
  ({ id, siteId: "h1", staffId: "me", status: "published", startsAt, endsAt, ...over }) as HrShift;

test("T659: picks the shift running now, else the next one today", () => {
  const running = shift("run", "2026-12-22T14:00:00.000Z", "2026-12-22T22:00:00.000Z");
  const later = shift("later", "2026-12-22T23:00:00.000Z", "2026-12-23T05:00:00.000Z");
  assert.equal(shiftForClock([later, running], "me", NOW)?.id, "run");
  assert.equal(shiftForClock([later], "me", NOW)?.id, "later");
});

test("T659: ignores other people's, unpublished, finished and tomorrow's shifts", () => {
  const rows = [
    shift("other", "2026-12-22T18:00:00.000Z", "2026-12-22T22:00:00.000Z", { staffId: "else" }),
    shift("draft", "2026-12-22T18:00:00.000Z", "2026-12-22T22:00:00.000Z", { status: "scheduled" }),
    shift("done", "2026-12-22T08:00:00.000Z", "2026-12-22T15:00:00.000Z"),
    shift("tomorrow", "2026-12-23T14:00:00.000Z", "2026-12-23T22:00:00.000Z"),
  ];
  assert.equal(shiftForClock(rows, "me", NOW), null);
});

test("T659: an overnight shift that began yesterday is still the shift", () => {
  const night = shift("night", "2026-12-22T04:00:00.000Z", "2026-12-22T13:00:00.000Z");
  assert.equal(shiftForClock([night], "me", new Date("2026-12-22T07:24:00.000Z"))?.id, "night");
});

test("T659: plain words with the home and the time zone", () => {
  const s = shift("run", "2026-12-22T14:00:00.000Z", "2026-12-22T22:00:00.000Z");
  assert.equal(clockShiftText({ shift: s, homeName: "Maple House", failed: false }), "Your shift: 8:00 AM – 4:00 PM Central at Maple House.");
  assert.equal(clockShiftText({ shift: s, homeName: null, failed: false }), "Your shift: 8:00 AM – 4:00 PM Central.");
  assert.equal(clockShiftText({ shift: null, homeName: null, failed: false }), "No shift on your schedule today.");
  assert.equal(clockShiftText({ shift: null, homeName: null, failed: true }), "Your schedule could not be checked.");
});
