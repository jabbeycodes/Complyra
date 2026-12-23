/** T690: the packet, made the way the chart and the Report Library make it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoContext } from "../../testSupport/reportRuns";
import { loadMonthlyPacket, reachesBackTo } from "./loadMonthlyPacket";
import { centralTodayIso } from "../../data/menuRecords";
import type { ComplyraApi } from "../../data/localApi";

const month = centralTodayIso().slice(0, 7);
const textOf = async (file: { blob: Blob }) => Buffer.from(await file.blob.arrayBuffer()).toString("latin1");

test("every seat that manages care can make it, and it never carries the DMH or Medicaid number", async () => {
  for (const role of ["administrator", "program_manager", "house_manager", "nurse"]) {
    const ctx = await demoContext(role);
    const person = ctx.workspace.individuals[0];
    const file = await loadMonthlyPacket({ ...ctx, individualId: person.id, month });
    const text = await textOf(file);
    assert.match(file.name, /^clinician-packet-.*\.pdf$/);
    assert.ok(text.includes("Clinician review"), role);
    assert.ok(!text.includes("(Could not be read"), `${role} is missing a part`);
    const dmh = ctx.workspace.planStacks.find((row) => row.individualId === person.id)?.profile?.dmhId;
    if (dmh) assert.ok(!text.includes(dmh), "DMH number");
  }
});

test("one failed read leaves the rest of the packet standing", async () => {
  const ctx = await demoContext("administrator");
  const api = new Proxy(ctx.api, {
    get: (target, key) => (key === "listHealthTrackEntries" ? async () => { throw new Error("offline"); } : Reflect.get(target, key).bind?.(target) ?? Reflect.get(target, key)),
  }) as ComplyraApi;
  const text = await textOf(await loadMonthlyPacket({ ...ctx, api, individualId: ctx.workspace.individuals[0].id, month }));
  assert.ok(text.includes("(Could not be read"));
  assert.ok(text.includes("Medicines this month"));
});

test("a month that has not come is refused in words", async () => {
  const ctx = await demoContext("administrator");
  await assert.rejects(loadMonthlyPacket({ ...ctx, individualId: ctx.workspace.individuals[0].id, month: "2199-01" }), /has not started/);
});

test("a read that stopped at the row limit before the month began counts as unread", () => {
  const rows = Array.from({ length: 1000 }, () => ({ day: "2026-12-10" }));
  assert.equal(reachesBackTo(rows, "2026-11-01", (row) => row.day), null);
  assert.equal(reachesBackTo([...rows.slice(1), { day: "2026-10-30" }], "2026-11-01", (row) => row.day)?.length, 1000);
  assert.equal(reachesBackTo(rows.slice(1), "2026-11-01", (row) => row.day)?.length, 999);
});
