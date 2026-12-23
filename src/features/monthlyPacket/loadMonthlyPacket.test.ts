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
    const profile = ctx.workspace.planStacks.find((row) => row.individualId === person.id)!.profile!;
    profile.medicaidNumber = "44332211";
    assert.ok(profile.dmhId, "the demo chart has a DMH number to look for");
    profile.diagnosis = `Card 4433 2211, file ${profile.dmhId}`;
    const file = await loadMonthlyPacket({ ...ctx, individualId: person.id, month });
    const text = await textOf(file);
    assert.match(file.name, /^clinician-packet-.*\.pdf$/);
    assert.ok(text.includes("Clinician review"), role);
    assert.ok(!text.includes("(Could not be read"), `${role} is missing a part`);
    assert.ok(text.includes("Card [number removed], file [number removed]"));
    for (const secret of [profile.dmhId, "44332211", "4433 2211"]) assert.ok(!text.includes(secret), secret);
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

/** Every read either gives all its rows or fails (hostedApi.printReads.test.ts); a failed one must be named on paper. */
for (const [read, section] of [
  ["getMedDoseMarksInRange", "Medicines this month"], ["listGerReports", "Event reports"], ["getIspData", "Shift notes"], ["listAppointments", "Appointments this month"],
] as const) {
  test(`when ${read} cannot give every row, "${section}" says it could not be read`, async () => {
    const ctx = await demoContext("administrator");
    const api = new Proxy(ctx.api, {
      get: (target, key) => (key === read ? async () => { throw new Error("short"); } : Reflect.get(target, key).bind?.(target) ?? Reflect.get(target, key)),
    }) as ComplyraApi;
    const text = await textOf(await loadMonthlyPacket({ ...ctx, api, individualId: ctx.workspace.individuals[0].id, month }));
    const after = text.slice(text.indexOf(`(${section})`));
    assert.match(after.match(/\((?!\d)[^)]*\) Tj[\s\S]*?\(([^)]*)\) Tj/)?.[1] ?? "", /^Could not be read/);
  });
}

test("someone who may not open event or health records is not told there were none", async () => {
  const ctx = await demoContext("administrator");
  const session = { ...ctx.session, permissions: { ...ctx.session.permissions, "individuals.view": false } };
  const text = await textOf(await loadMonthlyPacket({ ...ctx, session, individualId: ctx.workspace.individuals[0].id, month }));
  assert.ok(!text.includes("No event reports were sent in"));
  assert.ok(!text.includes("No health records were written"));
});

test("the packet asks for one person's month of event reports, and a housemate's number never prints", async () => {
  const ctx = await demoContext("administrator");
  const [person, housemate] = ctx.workspace.individuals;
  const stackOf = (id: string) => ctx.workspace.planStacks.find((row) => row.individualId === id)!.profile!;
  stackOf(housemate.id).medicaidNumber = "MO5566778";
  stackOf(person.id).diagnosis = "Shares a room; card 5566-778 is not theirs";
  const asked: unknown[] = [];
  const api = new Proxy(ctx.api, {
    get: (target, key) => (key === "listGerReports"
      ? async (input: unknown) => { asked.push(input); return []; }
      : Reflect.get(target, key).bind?.(target) ?? Reflect.get(target, key)),
  }) as ComplyraApi;
  const text = await textOf(await loadMonthlyPacket({ ...ctx, api, individualId: person.id, month }));
  assert.deepEqual(asked.map((row) => ({ ...(row as object), to: undefined })), [{ siteId: person.siteId, individualId: person.id, from: `${month}-01`, to: undefined }]);
  assert.ok(text.includes("Shares a room; card [number removed]") && !text.includes("5566-778"));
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
