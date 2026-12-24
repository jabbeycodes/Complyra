/** T690: the chart shows the newest 30 notes. A printed month must hold every note in it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoContext } from "../testSupport/reportRuns";

test("notes for a printed date range are all there, not the newest 30", async () => {
  const { api } = await demoContext("administrator");
  const store = (api as unknown as { store: { db: { shiftNotes: Record<string, unknown>[] } } }).store;
  const sample = store.db.shiftNotes[0];
  for (let i = 0; i < 45; i += 1) {
    store.db.shiftNotes.push({ ...sample, id: `extra-${i}`, noteDate: `2026-03-${String((i % 15) + 1).padStart(2, "0")}`, deletedAt: null });
  }
  const id = String(sample.individualId);
  const march = await api.getIspData(id, { from: "2026-03-01", to: "2026-03-31" });
  assert.equal(march.notes.length, 45);
  assert.ok((await api.getIspData(id)).notes.length <= 30, "the chart's own list is unchanged");
});
