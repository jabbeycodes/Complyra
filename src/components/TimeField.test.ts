import { test } from "node:test";
import assert from "node:assert/strict";
import { meridiemChoices, parseTypedTime } from "./TimeField";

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
  assert.equal(parseTypedTime("0:00"), "00:00");
  assert.equal(parseTypedTime("23:59"), "23:59");
  assert.equal(parseTypedTime("00:30"), "00:30");
  assert.equal(parseTypedTime("13:00"), "13:00");
});

// #395 follow-up: "2:45" used to be read as 02:45, so an afternoon visit
// typed without PM was booked for the middle of the night.
test("a 12-hour time with no AM or PM is never guessed", () => {
  for (const [text, am, pm] of [
    ["2:45", "02:45", "14:45"],
    ["02:45", "02:45", "14:45"],
    ["930", "09:30", "21:30"],
    ["0930", "09:30", "21:30"],
    ["2", "02:00", "14:00"],
    ["1.15", "01:15", "13:15"],
    ["11:59", "11:59", "23:59"],
    ["12:00", "00:00", "12:00"],
    ["12:30", "00:30", "12:30"],
  ]) {
    assert.equal(parseTypedTime(text), null, text);
    assert.deepEqual(meridiemChoices(text), { am, pm }, text);
  }
});

test("there is nothing to ask when the time is clear or is not a time", () => {
  for (const text of ["2:45 PM", "2:45a", "14:45", "0:15", "00:15", "13:00", "noon", "", "2:4", "2:75", "24:00", "lunch"]) {
    assert.equal(meridiemChoices(text), null, JSON.stringify(text));
  }
});

test("parseTypedTime refuses text that is not a time of day", () => {
  for (const text of ["", "  ", "24:00", "12:60", "13 pm", "0 am", "2:4", "quarter to three", "2:45 xm"]) {
    assert.equal(parseTypedTime(text), null, JSON.stringify(text));
  }
});
