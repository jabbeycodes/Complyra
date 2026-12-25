/** Who may be offered a shift (sim 2026-12-23: auditors, HR and other-house staff were offered). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { shiftCandidates, type CandidateStaff } from "./shiftEligibility";

// Tue Dec 22 2026, 7:00 AM to 3:00 PM Central.
const SHIFT = { id: "s1", siteId: "maple", startsAt: "2026-12-22T13:00:00.000Z", endsAt: "2026-12-22T21:00:00.000Z" };

function person(id: string, over: Partial<CandidateStaff> = {}): CandidateStaff {
  return { id, name: id, roleKey: "dsp", siteId: "maple", expiresOn: null, ...over };
}
function groups(staff: CandidateStaff[], over: Partial<Parameters<typeof shiftCandidates>[0]> = {}) {
  const rows = shiftCandidates({ staff, shift: SHIFT, todayIso: "2026-12-21", timeOff: [], shifts: [], ...over });
  return Object.fromEntries(rows.map((row) => [row.id, row.group]));
}

test("direct care staff of the house are offered; a house assignment counts like a home house", () => {
  assert.deepEqual(
    groups([
      person("dsp"),
      person("hm", { roleKey: "house_manager" }),
      person("nurse", { roleKey: "nurse" }),
      person("assigned", { siteId: "oak", assignedSiteIds: ["maple"] }),
    ]),
    { assigned: "here", dsp: "here", hm: "here", nurse: "here" },
  );
});

test("auditor, HR and billing roles are never offered a direct care shift", () => {
  assert.deepEqual(
    groups([
      person("auditor", { roleKey: "auditor", siteId: null }),
      person("hr", { roleKey: "hr", siteId: null }),
      person("billing", { roleKey: "billing", siteId: null }),
      person("unknown", { roleKey: undefined }),
    ]),
    {},
  );
});

test("other-house staff and managers come after the house's own, each with the consequence in words", () => {
  const rows = shiftCandidates({
    staff: [
      person("a-elsewhere", { siteId: "oak", siteName: "Oak House" }),
      person("b-admin", { roleKey: "administrator", siteId: null }),
      person("z-here"),
    ],
    shift: SHIFT,
    todayIso: "2026-12-21",
    timeOff: [],
    shifts: [],
  });
  assert.deepEqual(rows.map((row) => [row.id, row.group]), [
    ["z-here", "here"],
    ["a-elsewhere", "outside"],
    ["b-admin", "outside"],
  ]);
  assert.equal(rows[1].note, "Works at Oak House, not assigned here. Needs a written reason.");
  assert.equal(rows[2].note, "Not direct care staff. Needs a written reason.");
});

test("someone already on an overlapping shift at any house is listed but cannot be picked", () => {
  const clash = {
    id: "s2", siteId: "oak", siteName: "Oak House", staffId: "busy", status: "scheduled" as const,
    startsAt: "2026-12-22T20:00:00.000Z", endsAt: "2026-12-23T04:00:00.000Z",
  };
  const rows = shiftCandidates({
    staff: [person("busy"), person("free")], shift: SHIFT, todayIso: "2026-12-21", timeOff: [], shifts: [clash],
  });
  assert.deepEqual(rows.map((row) => [row.id, row.group]), [["free", "here"], ["busy", "unavailable"]]);
  assert.equal(rows[1].note, "Already on Tue, Dec 22, 2:00 PM to 10:00 PM at Oak House (a draft).");
  // Touching shifts do not overlap, and the shift never clashes with itself.
  assert.deepEqual(groups([person("busy")], { shifts: [{ ...clash, startsAt: SHIFT.endsAt }, { ...clash, ...SHIFT }] }), { busy: "here" });
});

test("approved time off and an ended membership take a person off the list of choices", () => {
  const off = { staffId: "off", status: "approved" as const, startsOn: "2026-12-22", endsOn: "2026-12-24" };
  const staff = [person("off"), person("gone", { expiresOn: "2026-12-20" }), person("pending")];
  const timeOff = [off, { ...off, staffId: "pending", status: "pending" as const }];
  assert.deepEqual(groups(staff, { timeOff }), { pending: "here", off: "unavailable" });
  // Correcting a shift that already happened: they may really have worked it.
  assert.deepEqual(groups(staff, { timeOff, correction: true }), { off: "here", pending: "here" });
});
