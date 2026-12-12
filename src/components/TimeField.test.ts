import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTypedTime } from "./TimeField";

// X9b: the appointment time fields take an exact typed time. The parser
// is what turns that text into the native-compatible "HH:MM" value.
test("parseTypedTime reads 12-hour times with AM/PM in the ways people type them", () => {
  for (const text of ["2:45 PM", "2:45pm", "2:45 p", "02:45 P.M.", "245p", "2.45 pm"]) {
    assert.equal(parseTypedTime(text), "14:45", text);
  }
  assert.equal(parseTypedTime("12:05 am"), "00:05");
  assert.equal(parseTypedTime("12 pm"), "12:00");
  assert.equal(parseTypedTime("9 AM"), "09:00");
  assert.equal(parseTypedTime("noon"), "12:00");
  assert.equal(parseTypedTime("midnight"), "00:00");
});

test("parseTypedTime reads 24-hour times, with or without a colon", () => {
  assert.equal(parseTypedTime("14:45"), "14:45");
  assert.equal(parseTypedTime("1445"), "14:45");
  assert.equal(parseTypedTime("930"), "09:30");
  assert.equal(parseTypedTime("0:00"), "00:00");
  assert.equal(parseTypedTime("23:59"), "23:59");
  // No AM/PM means the 24-hour clock, as a native time value is.
  assert.equal(parseTypedTime("2:45"), "02:45");
});

test("parseTypedTime refuses text that is not a time of day", () => {
  for (const text of ["", "  ", "24:00", "12:60", "13 pm", "0 am", "2:4", "quarter to three", "2:45 xm"]) {
    assert.equal(parseTypedTime(text), null, JSON.stringify(text));
  }
});
