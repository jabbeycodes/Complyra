import { test } from "node:test";
import assert from "node:assert/strict";
import { clocksFromShiftLabel, currentNoteShift, isLateShiftNote, ISP_SHIFTS, openingDateFor, shiftNoteTimingProblem } from "./shiftNotes";
import { DEFAULT_SHIFT_STARTS, formatRange, shiftNoteShiftOptions } from "./dueItems";

const HOUSE = shiftNoteShiftOptions(DEFAULT_SHIFT_STARTS);
const at = (local: string, offset = "-06:00") => new Date(`2026-12-${local}:00${offset}`);

test("T801: a new entry opens on the shift running now, with that shift's own hours", () => {
  assert.deepEqual(currentNoteShift(ISP_SHIFTS, at("29T20:38")), {
    shift: "3p–11p", noteDate: "2026-12-29", begin: "15:00", end: "23:00",
  });
  assert.deepEqual(currentNoteShift(ISP_SHIFTS, at("29T09:00")), {
    shift: "7a–3p", noteDate: "2026-12-29", begin: "07:00", end: "15:00",
  });
  assert.deepEqual(currentNoteShift(HOUSE, at("29T20:38")), {
    shift: HOUSE[1], noteDate: "2026-12-29", begin: "14:00", end: "22:00",
  });
});

test("T801: after midnight the overnight entry is dated the day the shift began", () => {
  assert.deepEqual(currentNoteShift(ISP_SHIFTS, at("30T02:10")), {
    shift: "11p–7a", noteDate: "2026-12-29", begin: "23:00", end: "07:00",
  });
  assert.equal(currentNoteShift(ISP_SHIFTS, at("29T23:00"))?.noteDate, "2026-12-29");
  // The first of a month and of a year go back to the day before too.
  assert.equal(currentNoteShift(ISP_SHIFTS, new Date("2027-01-01T01:00:00-06:00"))?.noteDate, "2026-12-31");
});

test("T801: during a handoff the shift that is ending comes first; between shifts, the last one", () => {
  const overlap = ["Day 7:00 a.m.–3:30 p.m.", "Evening 3:00 p.m.–11:00 p.m.", "Overnight 11:00 p.m.–7:00 a.m."];
  assert.equal(currentNoteShift(overlap, at("29T15:10"))?.shift, overlap[0]);
  assert.equal(currentNoteShift(overlap, at("29T15:30"))?.shift, overlap[1]);
  // The one ending first, not the one that began first.
  const nested = ["Day 7:00 a.m.–7:00 p.m.", "Evening 8:00 a.m.–4:00 p.m."];
  assert.equal(currentNoteShift(nested, at("29T15:55"))?.shift, nested[1]);
  const gaps = ["Day 8:00 a.m.–12:00 p.m.", "Evening 4:00 p.m.–8:00 p.m."];
  assert.deepEqual(currentNoteShift(gaps, at("29T13:00")), {
    shift: gaps[0], noteDate: "2026-12-29", begin: "08:00", end: "12:00",
  });
  assert.equal(currentNoteShift(gaps, at("30T06:00"))?.noteDate, "2026-12-29");
});

test("T801: at every quarter hour the opening values can be saved as they stand", () => {
  for (const options of [ISP_SHIFTS, HOUSE]) {
    for (let quarter = 0; quarter < 96; quarter += 1) {
      const now = new Date(at("29T00:00").getTime() + quarter * 15 * 60_000);
      const seeded = currentNoteShift(options, now)!;
      assert.equal(shiftNoteTimingProblem({ noteDate: seeded.noteDate, beginTime: seeded.begin, now }), null, now.toISOString());
    }
  }
});

test("T801: labels without hours seed nothing", () => {
  assert.equal(currentNoteShift(["Other"], at("29T20:38")), null);
  assert.equal(currentNoteShift([], at("29T20:38")), null);
});

test("T801: a label that says a.m. or p.m. once for both times still gives the shift's hours", () => {
  assert.deepEqual(clocksFromShiftLabel("Evening 2:00–10:00 p.m."), { begin: "14:00", end: "22:00" });
  // Every range the house's labels can be written with reads back as itself.
  for (let start = 0; start < 1440; start += 30) {
    for (let length = 60; length <= 960; length += 30) {
      const hhmm = (m: number) => `${String(Math.floor((m % 1440) / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      const label = `Day ${formatRange(start, start + length)}`;
      assert.deepEqual(clocksFromShiftLabel(label), { begin: hhmm(start), end: hhmm(start + length) }, label);
    }
  }
});

test("T801: a note opened after midnight goes back to today when its start time is after midnight", () => {
  const now = at("30T01:00");
  const opening = currentNoteShift(ISP_SHIFTS, now);
  assert.equal(openingDateFor(opening, "23:00", now), "2026-12-29");
  assert.equal(openingDateFor(opening, "00:30", now), "2026-12-30");
  // Not begun yet today, so it can only be yesterday's.
  assert.equal(openingDateFor(opening, "07:00", now), "2026-12-29");
  // By day the date never moves back, so a future start is still refused.
  const evening = at("29T20:38");
  assert.equal(openingDateFor(currentNoteShift(ISP_SHIFTS, evening), "23:00", evening), "2026-12-29");
});

test("T801: an overnight note filed before its shift ends is not late", () => {
  const overnight = { noteDate: "2026-12-29", shift: "11p–7a", beginTime: "23:00", endTime: "07:00" };
  const filed = (note: Partial<Parameters<typeof isLateShiftNote>[0]>, when: Date) =>
    isLateShiftNote({ ...overnight, ...note, createdAt: when.toISOString() });
  assert.equal(filed({}, at("30T02:10")), false);
  assert.equal(filed({}, at("30T07:00")), false);
  assert.equal(filed({}, at("30T07:01")), true);
  assert.equal(filed({}, at("31T02:10")), true);
  assert.equal(filed({ beginTime: undefined, endTime: undefined }, at("30T02:10")), false, "hours from the label");
  // Every other shift keeps the calendar rule.
  assert.equal(filed({ shift: "3p–11p", beginTime: "15:00", endTime: "23:00" }, at("30T00:10")), true);
});
