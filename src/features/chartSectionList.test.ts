import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeSectionKey,
  CHART_SECTIONS,
  sectionsWithCurrent,
  SHIFT_NOTES_PREVIEW,
  visibleShiftNotes,
} from "./chartSectionList";

const row = (key: string, top: number, bottom: number, listed = true) => ({ key, top, bottom, listed });

test("the active section is the last one at or above the reading line", () => {
  const rows = [row("overview", -900, -60), row("care", -40, 280), row("health", 300, 900)];
  assert.equal(activeSectionKey(rows, 120), "care");
  assert.equal(activeSectionKey(rows, 400), "health");
  // In the gap between two cards, the one just read.
  assert.equal(activeSectionKey(rows, 290), "care");
});

test("before the first section, the first one is active; none when empty", () => {
  assert.equal(activeSectionKey([row("b", 500, 600), row("a", 200, 400)], 120), "a");
  assert.equal(activeSectionKey([], 120), null);
});

test("T778: a card with no row of its own is named, not the section above it", () => {
  const rows = [row("mar", -2000, 90), row("alone", 100, 400, false), row("staff", 414, 3000)];
  assert.equal(activeSectionKey(rows, 80), "mar");
  assert.equal(activeSectionKey(rows, 150), "alone");
  assert.equal(activeSectionKey(rows, 420), "staff");
});

test("T778: side by side, a listed section on the line wins over an unlisted card", () => {
  const rows = [row("mar", 0, 900), row("alone", 0, 300, false)];
  assert.equal(activeSectionKey(rows, 100), "mar");
  // A long neighbour still on the line beats a short card that has ended.
  assert.equal(activeSectionKey([row("mar", 0, 900), row("short", 20, 60)], 100), "mar");
});

test("T778: the sheet gains the unlisted card you are in, in page order, and only that one", () => {
  const cards = [
    { key: "mar", label: "MAR", listed: true },
    { key: "alone", label: "Alone time", listed: false },
    { key: "messages", label: "Messages", listed: false },
    { key: "staff", label: "Staff", listed: true },
  ];
  const labels = (key: string | null) => sectionsWithCurrent(cards, key).map((card) => card.label);
  assert.deepEqual(labels("mar"), ["MAR", "Staff"]);
  assert.deepEqual(labels("alone"), ["MAR", "Alone time", "Staff"]);
  assert.deepEqual(labels(null), ["MAR", "Staff"]);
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
