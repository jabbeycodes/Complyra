import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultPacketMonth } from "./MonthlyPacketCard";

test("T690: early in a month the packet opens on the month that just finished", () => {
  assert.equal(defaultPacketMonth("2027-01-04"), "2026-12");
  assert.equal(defaultPacketMonth("2026-12-22"), "2026-12");
});
