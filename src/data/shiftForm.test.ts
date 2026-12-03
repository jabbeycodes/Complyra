import assert from "node:assert/strict";
import test from "node:test";
import { shiftFormFromSpan, shiftSpanFromForm } from "./shiftForm";

test("a day shift is saved in the agency's time", () => {
  assert.deepEqual(shiftSpanFromForm("2026-09-14", "08:00", "16:00"), {
    startsAt: "2026-09-14T13:00:00.000Z", endsAt: "2026-09-14T21:00:00.000Z",
  });
});
test("an end earlier than the start is the next morning", () => {
  assert.deepEqual(shiftSpanFromForm("2026-09-14", "22:30", "06:30"), {
    startsAt: "2026-09-15T03:30:00.000Z", endsAt: "2026-09-15T11:30:00.000Z",
  });
});
test("the same start and end is refused, not a 24-hour shift", () => {
  assert.equal(shiftSpanFromForm("2026-09-14", "08:00", "08:00"), null);
});
test("a missing date or time is refused", () => {
  assert.equal(shiftSpanFromForm("", "08:00", "16:00"), null);
  assert.equal(shiftSpanFromForm("2026-09-14", "", "16:00"), null);
});
test("editing an evening shift keeps its own date", () => {
  assert.deepEqual(shiftFormFromSpan("2026-09-15T03:30:00.000Z", "2026-09-15T11:30:00.000Z"), {
    date: "2026-09-14", start: "22:30", end: "06:30",
  });
});
