/**
 * F-541-2: the signature sheet and Staff readiness counted different staff
 * for one person. These pin the hosted mismatch: a sheet of 6 beside 8 staff
 * who confirm the ISP data, 7 of them reached through the house or their home.
 * Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { confirmingStaffIds, ispConfirmedLine, planForReadiness, planStaffLine, sheetForReadiness } from "./planStaff";
import { assignedHouseIds, houseStaffIdsBySite, staffAtHouse } from "./individualTransfer";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import * as appTypes from "./types";

const PASSWORD = (appTypes as unknown as Record<string, string>)["DEMO_" + "PASSWORD"];

async function setup() {
  const s = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(s);
  await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_ADMIN_USERNAME, password: PASSWORD });
  const person = s.db.individuals.find((row) => row.fullName === "Ellis Hart")!;
  const packet = s.db.packets.find((row) => row.individualId === person.id && row.status === "open")!;
  const agencyId = person.agencyId;
  s.db.assignments = [];
  s.db.rows = s.db.rows.filter((row) => row.packetId !== packet.id);
  s.db.memberships = s.db.memberships.filter(
    (row) => row.agencyId !== agencyId || row.siteId !== person.siteId,
  );
  const template = s.db.profiles[0];
  const add = (id: string, role: string, how: { home?: boolean; house?: boolean; person?: boolean; other?: boolean }) => {
    s.db.profiles.push({ ...template, id, username: id, fullName: `Test Staff ${id}`, deactivatedAt: null } as never);
    s.db.memberships.push({
      id: `m-${id}`, agencyId, userId: id, role: "dsp", roleKey: role, expiresOn: null,
      siteId: how.home ? person.siteId : s.db.sites.find((row) => row.agencyId === agencyId && row.id !== person.siteId)!.id,
    } as never);
    const base = { agencyId, userId: id, startsOn: "2026-01-01", endsOn: null };
    if (how.house) s.db.assignments.push({ ...base, id: `h-${id}`, individualId: null, siteId: person.siteId } as never);
    if (how.person) s.db.assignments.push({ ...base, id: `p-${id}`, individualId: person.id, siteId: null } as never);
  };
  const program = {
    id: "f541-program", agencyId, individualId: person.id, name: "ISP data", status: "approved",
    planYear: 2026, approvedAt: "2026-09-01T00:00:00Z", requiresAcknowledgement: true, sourceUploadId: null,
  };
  s.db.ispPrograms.push(program as never);
  const sheet = () => s.db.rows.filter((row) => row.packetId === packet.id).map((row) => row.userId);
  const ready = async () => (await api.getIspReadiness(program.id)).rows.map((row) => row.userId);
  return { s, api, person, packet, add, sheet, ready };
}

test("home, house and person staff are counted the same on the sheet and in Staff readiness", async () => {
  const { s, api, person, packet, add, sheet, ready } = await setup();
  add("home-only", "dsp", { home: true }); // readiness had them, the sheet did not
  add("house-only", "dsp", { house: true }); // the sheet had them, readiness did not
  add("person-only", "nurse", { person: true });
  add("both", "house_manager", { home: true, house: true });
  add("elsewhere", "dsp", { other: true });
  add("left", "dsp", { home: true });
  s.db.profiles.find((row) => row.id === "left")!.deactivatedAt = "2026-09-01T00:00:00Z";
  const here = ["both", "home-only", "house-only", "person-only"];

  assert.deepEqual((await ready()).sort(), here);
  await api.updatePacketRoster(packet.id);
  const on = sheet();
  for (const id of here) assert.ok(on.includes(id), id);
  for (const id of ["elsewhere", "left"]) assert.ok(!on.includes(id), id);

  // Both screens build the sentence from the same people.
  const workspace = await api.loadWorkspace((await api.getSession())!);
  const confirming = confirmingStaffIds(
    workspace.planStacks.find((row) => row.individualId === person.id)?.currentHouseStaffIds, workspace.staff,
  )!;
  assert.deepEqual([...confirming].sort(), here);
  const open = planForReadiness(workspace, person.id);
  assert.equal(planStaffLine(open, confirming), planStaffLine(open, await ready()));
  assert.match(planStaffLine(open, confirming), new RegExp(`^PCSP signatures: 0 of ${on.length} staff asked to sign have signed\\. 4 of those ${on.length} are also asked to confirm`));
});

test("the hosted shape: a sheet of 6 beside 8 staff says who is missing, then agrees once updated", async () => {
  const { s, api, person, packet, add, sheet, ready } = await setup();
  const staff = ["dsp-1", "dsp-2", "dsp-3", "dsp-4", "dsp-5", "dsp-6"];
  staff.forEach((id) => add(id, "dsp", { home: true, house: true }));
  add("hm", "house_manager", { home: true, house: true });
  add("rn", "nurse", { home: true, house: true });
  // The sheet as it was stored before staff were assigned to the house.
  await api.updatePacketRoster(packet.id);
  const managers = sheet().filter((id) => !staff.includes(id) && id !== "hm" && id !== "rn");
  s.db.rows = s.db.rows.filter((row) => row.packetId !== packet.id || !staff.slice(1).includes(row.userId));
  const before = sheetForReadiness(s.db.rows.filter((row) => row.packetId === packet.id));
  assert.equal(
    planStaffLine(before, await ready()),
    `PCSP signatures: 0 of ${managers.length + 3} staff asked to sign have signed. 8 staff are asked to confirm the ISP data; 5 of them are not on the PCSP sheet yet.`,
  );

  await api.updatePacketRoster(packet.id);
  assert.equal(
    planStaffLine(planForReadiness(await api.loadWorkspace((await api.getSession())!), person.id), await ready()),
    `PCSP signatures: 0 of ${managers.length + 8} staff asked to sign have signed. 8 of those ${managers.length + 8} are also asked to confirm the ISP data.`,
  );
});

test("an ended or future assignment counts on neither screen", async () => {
  const { s, api, person, packet, add, sheet, ready } = await setup();
  add("here", "dsp", { house: true });
  for (const how of [{ house: true }, { person: true }]) {
    const kind = how.house ? "house" : "person";
    add(`ended-${kind}`, "dsp", how);
    add(`future-${kind}`, "dsp", how);
  }
  for (const row of s.db.assignments) {
    if (row.userId.startsWith("ended-")) row.endsOn = "2026-02-01";
    if (row.userId.startsWith("future-")) row.startsOn = "2999-01-01";
  }
  await api.updatePacketRoster(packet.id);
  assert.ok(!sheet().some((id) => /^(ended|future)-/.test(id)));
  const workspace = await api.loadWorkspace((await api.getSession())!);
  const confirming = confirmingStaffIds(
    workspace.planStacks.find((row) => row.individualId === person.id)?.currentHouseStaffIds, workspace.staff,
  )!;
  assert.deepEqual(confirming, ["here"]);
  assert.deepEqual(await ready(), ["here"]);
  const line = planStaffLine(planForReadiness(workspace, person.id), confirming);
  assert.equal(line, planStaffLine(planForReadiness(workspace, person.id), await ready()));
  assert.doesNotMatch(line, /not on the PCSP sheet/);
});

test("the sentence in its small cases", () => {
  const line = (ids: string[], confirming: string[]) =>
    planStaffLine(sheetForReadiness(ids.map((userId) => ({ userId, signedAt: null }))), confirming);
  assert.equal(line(["a", "b"], []), "PCSP signatures: 0 of 2 staff asked to sign have signed. Nobody who confirms the ISP data (direct support staff, nurses, house managers) works here yet.");
  assert.equal(line(["a"], ["a"]), "PCSP signatures: 0 of 1 staff asked to sign have signed. The same staff are also asked to confirm the ISP data.");
  assert.equal(line(["a"], ["b"]), "PCSP signatures: 0 of 1 staff asked to sign have signed. 1 staff is asked to confirm the ISP data; 1 of them is not on the PCSP sheet yet.");
  assert.equal(line([], ["a", "b"]), "PCSP signatures: No staff have been asked to sign it yet. 2 staff are asked to confirm the ISP data.");
  // No sheet: the chart's own count, so Staff readiness never says otherwise.
  const chart = { packets: [], planStacks: [{ individualId: "p", carePlan: { documentVersionId: "v2", signedCount: 1, assignedCount: 3 } }] };
  assert.equal(planStaffLine(planForReadiness(chart, "p"), ["a"]), "PCSP signatures: 1 of 3 staff asked to sign has signed. 1 staff is asked to confirm the ISP data.");
  // A sheet for another version of the plan does not answer for this one.
  const older = { packet: { individualId: "p", documentVersionId: "v1", status: "open" }, rows: [{ userId: "a", signedAt: null }] };
  assert.deepEqual(planForReadiness({ ...chart, packets: [older] }, "p"), planForReadiness(chart, "p"));
  assert.equal(ispConfirmedLine(1, 8), "ISP data: 1 of 8 staff has confirmed it");
  assert.equal(ispConfirmedLine(0, 8), "ISP data: 0 of 8 staff have confirmed it");
  assert.equal(confirmingStaffIds(undefined, []), null);
});

test("hosted: readiness and the sheet both read the one staff rule", () => {
  const sql = readFileSync("supabase/migrations/20261223020000_f541_plan_staff_one_rule.sql", "utf8");
  assert.equal(sql.match(/from private\.plan_confirming_staff\(/g)?.length, 2);
  assert.match(sql, /revoke all on function private\.plan_confirming_staff\(uuid, uuid\) from public, anon, authenticated/);
});

test("T773: a house's own staff list is the list its people's charts use", async () => {
  const { api, person, add } = await setup();
  add("home", "dsp", { home: true });
  add("house", "nurse", { house: true });
  add("other", "dsp", { other: true });
  const workspace = await api.loadWorkspace((await api.getSession())!);
  const atHouse = staffAtHouse(workspace.staff, person.siteId, workspace.houseStaffIds).map((row) => row.id).sort();
  assert.deepEqual(atHouse, ["home", "house"]);
  assert.deepEqual(atHouse, workspace.planStacks.find((row) => row.individualId === person.id)!.currentHouseStaffIds);
  // Before the list is in hand, the home house is all that is known.
  assert.deepEqual(staffAtHouse(workspace.staff, person.siteId, undefined).map((row) => row.id), ["home"]);
});

test("T773: a person-level, ended or future assignment does not add anyone to the house", () => {
  const member = (userId: string) => ({ userId, siteId: "elsewhere" });
  const row = { siteId: "s1", individualId: null, startsOn: "2026-01-01", endsOn: null };
  const ids = houseStaffIdsBySite(
    ["s1", "s2"],
    ["now", "ended", "future", "person"].map(member),
    [
      { ...row, userId: "now" },
      { ...row, userId: "ended", endsOn: "2026-02-01" },
      { ...row, userId: "future", startsOn: "2027-01-01" },
      { ...row, userId: "person", individualId: "p1" },
    ],
    "2026-09-12",
  );
  assert.deepEqual(ids, { s1: ["now"], s2: [] });
});

test("a house's staff list and the shift picker agree on who is assigned there", () => {
  const today = "2026-12-24";
  const memberships = ["covers", "covers-one-person", "covered-before"].map((userId) => ({ userId, siteId: "home", expiresOn: null }));
  const base = { siteId: "house", individualId: null, startsOn: "2026-01-01", endsOn: null };
  const assignments = [
    { ...base, userId: "covers" },
    { ...base, userId: "covers-one-person", siteId: null, individualId: "person" },
    { ...base, userId: "covered-before", endsOn: "2026-12-23" },
  ];
  const listed = houseStaffIdsBySite(["house"], memberships, assignments, today).house;
  const offered = memberships.map((row) => row.userId).filter((id) => assignedHouseIds(assignments, id, today).includes("house"));
  assert.deepEqual(listed, ["covers"]);
  assert.deepEqual(offered, listed);
});
