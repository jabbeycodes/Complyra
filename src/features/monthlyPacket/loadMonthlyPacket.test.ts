/** T690: the packet, made the way the chart and the Report Library make it. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { demoContext } from "../../testSupport/reportRuns";
import { loadMonthlyPacket, reachesBackTo } from "./loadMonthlyPacket";
import { centralTodayIso } from "../../data/menuRecords";
import { LocalApi, MemoryStore, type ComplyraApi } from "../../data/localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE } from "../../data/seed";
import { DEMO_PASSWORD } from "../../data/types";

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
  ["getMedDoseMarksInRange", "Medicines this month"], ["listGerReportsAbout", "Event reports"], ["getIspData", "Shift notes"], ["listAppointments", "Appointments this month"],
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

/** A demo sign-in with its store in hand, so a test decides which event reports the month holds. */
async function storeContext(role: string, prepare: (store: MemoryStore, userId: string) => void = () => {}) {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const userId = store.db.memberships.find((row) => row.roleKey === role)!.userId;
  prepare(store, userId);
  const api = new LocalApi(store);
  const { username } = store.db.profiles.find((row) => row.id === userId)!;
  const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
  return { store, api, session, workspace: await api.loadWorkspace(session) };
}

/** Leaves exactly one sent-in event report, about this person, dated the first of the month. */
function onlyReportAbout(store: MemoryStore, person: { id: string; siteId: string }) {
  const sample = store.db.gerReports!.find((row) => row.status === "submitted" || row.status === "approved");
  assert.ok(sample, "the demo agency has a sent-in event report");
  store.db.gerReports = [{
    ...sample, siteId: person.siteId, individualId: person.id, linkedIndividualIds: [], eventDate: `${month}-01`, eventType: "Elopement/Wandering",
  }];
}

const NONE = [
  "No event reports were sent in", "No health records were written", "No medicine orders started or stopped", "No medicines were on the MAR",
  "No scheduled doses were due", "No as-needed doses were recorded", "No appointments this month", "None scheduled in the next 90 days",
  "No shift notes were written", "No goals were scored",
];

test("without permission to view Individuals, no part of the packet says there was nothing", async () => {
  for (const role of ["administrator", "program_manager", "house_manager", "nurse", "auditor"]) {
    const ctx = await demoContext(role);
    const session = { ...ctx.session, permissions: { ...ctx.session.permissions, "individuals.view": false } };
    // The hosted database hides the rows instead of refusing (private.can_read_individual), so these answer with empty lists.
    const hidden = new Set<PropertyKey>(["listGerReportsAbout", "listHealthTrackEntries", "listMedicationOrders", "listAppointments", "getMedDoseMarksInRange"]);
    const refused = new Set<PropertyKey>(["getMedInventory", "listPrnDoses", "getIspData"]);
    const api = new Proxy(ctx.api, {
      get: (target, key) => (hidden.has(key) ? async () => []
        : refused.has(key) ? async () => { throw new Error("Individual not found."); }
          : Reflect.get(target, key).bind?.(target) ?? Reflect.get(target, key)),
    }) as ComplyraApi;
    const text = await textOf(await loadMonthlyPacket({ ...ctx, api, session, individualId: ctx.workspace.individuals[0].id, month }));
    for (const words of NONE) assert.ok(!text.includes(words), `${role}: "${words}"`);
    assert.ok(text.includes("(Could not be read"), role);
  }
});

test("a house manager covering a second house is not told its event reports were none", async () => {
  const ctx = await storeContext("house_manager", (store, userId) => {
    const home = store.db.memberships.find((row) => row.userId === userId)!.siteId;
    const away = store.db.individuals.find((row) => row.siteId !== home)!;
    store.db.assignments.push({ ...store.db.assignments[0], id: "covers-away", userId, individualId: null, siteId: away.siteId, startsOn: "2026-01-01", endsOn: null });
  });
  const person = ctx.workspace.individuals.find((row) => row.siteId !== ctx.session.siteId);
  assert.ok(person, "the covered house is in the workspace, so its packet can be made");
  onlyReportAbout(ctx.store, person);
  const text = await textOf(await loadMonthlyPacket({ ...ctx, individualId: person.id, month }));
  assert.ok(!text.includes("No event reports were sent in"));
});

test("a reader with both permissions sees the month's event reports, and a month with none still says so", async () => {
  for (const role of ["administrator", "program_manager", "house_manager", "nurse", "auditor"]) {
    const ctx = await storeContext(role);
    const person = ctx.workspace.individuals[0];
    onlyReportAbout(ctx.store, person);
    const listed = await textOf(await loadMonthlyPacket({ ...ctx, individualId: person.id, month }));
    assert.ok(listed.includes("Elopement/Wandering"), `${role} sees the report`);
    assert.ok(!listed.includes("No event reports were sent in"), role);
    ctx.store.db.gerReports = [];
    const empty = await textOf(await loadMonthlyPacket({ ...ctx, individualId: person.id, month }));
    assert.ok(empty.includes("No event reports were sent in"), `${role} is told a true none`);
  }
});

/** Moves someone to a new house today, the way the app does it, after a report about them was filed at the old one. */
async function movedThisMonth(filed: "about them" | "naming them as also involved" | "nothing") {
  const ctx = await storeContext("administrator");
  const { store, api } = ctx;
  const person = ctx.workspace.individuals[0];
  const oldHome = person.siteId;
  onlyReportAbout(store, { id: person.id, siteId: oldHome });
  if (filed === "nothing") store.db.gerReports = [];
  if (filed === "naming them as also involved") {
    const housemate = ctx.workspace.individuals.find((row) => row.siteId === oldHome && row.id !== person.id)!;
    Object.assign(store.db.gerReports![0], { individualId: housemate.id, linkedIndividualIds: [person.id] });
  }
  const newHome = await api.createSite({ name: "Birch House", address: "4 Birch Street", programName: "Residential services" });
  await api.transferIndividual({ individualId: person.id, toSiteId: newHome.id, reason: "Closer to family" });
  const packetFor = async (role: string) => {
    const member = store.db.memberships.find((row) => row.roleKey === role)!;
    // The house manager runs the new house; the nurse is assigned to the person.
    if (role === "house_manager") member.siteId = newHome.id;
    if (role === "nurse") store.db.assignments.push({ ...store.db.assignments[0], id: "nurse-person", userId: member.userId, individualId: person.id, startsOn: "2026-01-01", endsOn: null });
    const { username } = store.db.profiles.find((row) => row.id === member.userId)!;
    const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
    return textOf(await loadMonthlyPacket({ api, session, workspace: await api.loadWorkspace(session), individualId: person.id, month }));
  };
  return { store, packetFor };
}

test("after a house move, the month's packet still lists the event reports filed at the old house", async () => {
  for (const filed of ["about them", "naming them as also involved"] as const) {
    const { packetFor } = await movedThisMonth(filed);
    for (const role of filed === "about them" ? ["administrator", "program_manager", "nurse", "auditor"] : ["administrator"]) {
      const text = await packetFor(role);
      assert.ok(text.includes("Elopement/Wandering"), `${role}, report ${filed}`);
      assert.ok(!text.includes("No event reports were sent in"), role);
    }
  }
});

test("the new house's manager is not shown the old house's reports, and is not told there were none", async () => {
  // With nothing on file the answer is the same: this reader cannot see the old house, so cannot know.
  for (const filed of ["about them", "naming them as also involved", "nothing"] as const) {
    const { packetFor } = await movedThisMonth(filed);
    const text = await packetFor("house_manager");
    assert.ok(!text.includes("Elopement/Wandering"), filed);
    assert.ok(!text.includes("No event reports were sent in"), filed);
    assert.ok(text.slice(text.indexOf("(Event reports)")).includes("(Could not be read"), filed);
  }
});

test("a move before the month began does not hide the new house's own list from its manager", async () => {
  const { store, packetFor } = await movedThisMonth("nothing");
  store.db.audit.find((row) => row.action === "individual.transferred")!.createdAt = "2026-01-05T18:00:00.000Z";
  assert.ok((await packetFor("house_manager")).includes("No event reports were sent in"));
});

test("the packet asks for one person's month of event reports, and a housemate's number never prints", async () => {
  const ctx = await demoContext("administrator");
  const [person, housemate] = ctx.workspace.individuals;
  const stackOf = (id: string) => ctx.workspace.planStacks.find((row) => row.individualId === id)!.profile!;
  stackOf(housemate.id).medicaidNumber = "MO5566778";
  stackOf(person.id).diagnosis = "Shares a room; card 5566-778 is not theirs";
  const asked: unknown[] = [];
  const api = new Proxy(ctx.api, {
    get: (target, key) => (key === "listGerReportsAbout"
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
