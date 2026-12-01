import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeSectionKey,
  CHART_SECTIONS,
  SHIFT_NOTES_PREVIEW,
  visibleShiftNotes,
} from "./chartSectionList";

test("the active section is the last one at or above the reading line", () => {
  const tops = [
    { key: "overview", top: -900 },
    { key: "care", top: -40 },
    { key: "health", top: 300 },
  ];
  assert.equal(activeSectionKey(tops, 120), "care");
  assert.equal(activeSectionKey(tops, 400), "health");
});

test("before the first section, the first one is active; none when empty", () => {
  assert.equal(activeSectionKey([{ key: "b", top: 500 }, { key: "a", top: 200 }], 120), "a");
  assert.equal(activeSectionKey([], 120), null);
});

test("every section has a unique key, label and selector", () => {
  for (const field of ["key", "label", "selector"] as const) {
    const values = CHART_SECTIONS.map((row) => row[field]);
    assert.equal(new Set(values).size, values.length, `${field} is unique`);
  }
});

test("shift notes show the newest few until the reader asks for all", () => {
  const notes = Array.from({ length: 12 }, (_, i) => i);
  assert.deepEqual(visibleShiftNotes(notes, false), {
    shown: notes.slice(0, SHIFT_NOTES_PREVIEW),
    hidden: 12 - SHIFT_NOTES_PREVIEW,
  });
  assert.deepEqual(visibleShiftNotes(notes, true), { shown: notes, hidden: 0 });
  assert.deepEqual(visibleShiftNotes([1, 2], false), { shown: [1, 2], hidden: 0 });
});
