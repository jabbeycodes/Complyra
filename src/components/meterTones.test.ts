import assert from "node:assert/strict";
import { test } from "node:test";
import { meterArcs } from "./meterTones";

const C = 250;
const slice = (key: string, count: number, blank = false) => ({ key, count, color: key, blank });
const arcs = (slices: ReturnType<typeof slice>[], total = 0) => meterArcs(slices, total, C, 9, 2);

test("one status fills the whole ring, and an empty pool draws nothing", () => {
  assert.deepEqual(arcs([slice("good", 12), slice("missing", 0)]), [{ key: "good", color: "good", dash: C, start: 0 }]);
  assert.deepEqual(arcs([slice("good", 0)]), []);
});

test("slices keep their share, with a clear gap between the round ends", () => {
  const [good, missing] = arcs([slice("good", 15), slice("missing", 15)]);
  assert.equal(good.dash, missing.dash);
  assert.equal(good.dash + 9 + 2, C / 2);
  assert.equal(missing.start - (good.start + good.dash), 9 + 2);
});

test("one missing item of 200 still shows, and nothing runs past the top", () => {
  const [good, due, missing] = arcs([slice("good", 198), slice("due", 1), slice("missing", 1)]);
  assert.equal(due.dash, 0.01);
  assert.equal(missing.dash, 0.01);
  assert.ok(good.dash > 200);
  assert.ok(missing.start + missing.dash + 4.5 <= C + 0.02);
});

test("a total above the slices, or a blank slice, leaves bare track", () => {
  const [good] = arcs([slice("good", 5)], 10);
  assert.equal(good.dash + 11, C / 2);
  assert.deepEqual(arcs([slice("a", 1), slice("a-left", 1, true)]).map((arc) => arc.key), ["a"]);
  assert.deepEqual(arcs([slice("a-left", 3, true)]), []);
});
