import { test } from "node:test";
import assert from "node:assert/strict";
import { fallbackEntryKey, readPlaces, rememberPlace } from "./scrollPlace";

test("T727: a place is kept per entry, newest last, and the oldest drop off", () => {
  const places = new Map<string, number>();
  for (let i = 0; i < 70; i += 1) rememberPlace(places, `entry-${i}`, i);
  assert.equal(places.size, 60);
  assert.equal(places.has("entry-9"), false);
  rememberPlace(places, "entry-10", 480.6);
  assert.equal([...places.keys()].at(-1), "entry-10");
  assert.equal(places.get("entry-10"), 481);
  rememberPlace(places, "entry-10", -30);
  assert.equal(places.get("entry-10"), 0, "a rubber-band overscroll is the top");
});

test("T727: places survive a reload and unreadable storage counts as none", () => {
  const places = new Map([["a", 500], ["b", 0]]);
  assert.deepEqual(readPlaces(JSON.stringify([...places])), places);
  for (const bad of [null, "", "{", "{}", '[["a"],["b","x"],3]']) assert.equal(readPlaces(bad).size, 0);
});

test("T727: without the Navigation API, shell screens sharing an address are told apart", () => {
  assert.notEqual(
    fallbackEntryKey("#/overview", { mobileView: "home" }),
    fallbackEntryKey("#/overview", { mobileView: "tasks" }),
  );
  assert.equal(fallbackEntryKey("#/overview", null), "#/overview|");
});
