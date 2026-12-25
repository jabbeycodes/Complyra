import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canStillOffer,
  describeDays,
  evaluatePickup,
  isOpenForResponses,
  nothingAvailableText,
  permanentWeeklyHours,
  unfilledRowLabel,
  validateOpenShiftInput,
  type HrOpenShift,
} from "./openShifts";
import { LocalOpenShiftStore, offerHoursToStaff } from "./openShiftStore";
import { createHrStore } from "./hrStore";
import { readLocalCoverage } from "./localSchedule";
import { rankBids, temporaryWindow } from "../features/employeeHub/OpenShiftsTab";

const NOW = new Date("2026-09-25T12:00:00");

function temp(overrides: Partial<HrOpenShift> = {}): HrOpenShift {
  return {
    id: "os-1",
    agencyId: "agency",
    siteId: "lawton",
    kind: "temporary",
    audience: "site",
    title: "Evening",
    startsAt: new Date("2026-10-02T14:30:00").toISOString(),
    endsAt: new Date("2026-10-02T22:30:00").toISOString(),
    days: [],
    windowStart: null,
    windowEnd: null,
    effectiveFrom: null,
    weeklyHours: 0,
    notes: "",
    slots: 1,
    filledCount: 0,
    pickupMode: "first_come",
    status: "open",
    postedBy: "hm",
    postedByName: "Dana HM",
    createdAt: NOW.toISOString(),
    ...overrides,
  };
}

test("validation explains what's missing in plain words", () => {
  const problems = validateOpenShiftInput(
    { siteId: "", kind: "permanent", audience: "site", title: " ", days: [], windowStart: "", windowEnd: "", effectiveFrom: "" },
    NOW,
  );
  assert.ok(problems.includes("Choose a program site."));
  assert.ok(problems.includes("Choose at least one day of the week."));
  assert.ok(problems.includes("Choose the date the permanent shift starts."));
});

test("temporary shifts must be in the future; agency-wide postings must be permanent", () => {
  const past = validateOpenShiftInput(
    { siteId: "s", kind: "temporary", audience: "agency", title: "x", startsAt: "2026-09-24T14:30:00Z", endsAt: "2026-09-24T22:30:00Z" },
    NOW,
  );
  assert.ok(past.includes("Temporary shifts must start in the future."));
  assert.ok(past.includes("Agency-wide postings are for permanent shifts."));
});

test("permanent weekly hours count overnight windows fully", () => {
  assert.equal(permanentWeeklyHours([1, 2, 3, 4, 5], "14:30", "22:30"), 40);
  assert.equal(permanentWeeklyHours([0, 6], "22:30", "06:30"), 16);
  assert.equal(describeDays([1, 2, 3, 4, 5]), "Mon–Fri");
  assert.equal(describeDays([6, 0]), "Sat, Sun");
});

test("first come is immediate within 40 hours", () => {
  const r = evaluatePickup({ shift: temp(), trainedAtSite: true, existingShifts: [] });
  assert.deepEqual([r.blocker, r.direct, r.wouldBeOvertime], [null, true, false]);
});

test("a pickup that would pass 40 hours becomes a bid, never automatic", () => {
  const existing = [0, 1, 2, 3].map((d) => ({
    startsAt: new Date(`2026-09-${28 + d}T06:00:00`).toISOString(),
    endsAt: new Date(`2026-09-${28 + d}T15:00:00`).toISOString(),
    status: "published" as const,
  }));
  const r = evaluatePickup({ shift: temp(), trainedAtSite: true, existingShifts: existing });
  assert.equal(r.weekHours, 36);
  assert.equal(r.wouldBeOvertime, true);
  assert.equal(r.direct, false);
});

test("untrained staff and overlapping shifts are blocked", () => {
  assert.equal(
    evaluatePickup({ shift: temp(), trainedAtSite: false, existingShifts: [] }).blocker,
    "Not trained at this program site yet.",
  );
  const overlap = [{ startsAt: temp().startsAt!, endsAt: temp().endsAt!, status: "published" as const }];
  assert.equal(
    evaluatePickup({ shift: temp(), trainedAtSite: true, existingShifts: overlap }).blocker,
    "Already scheduled during this time.",
  );
});

test("agency-wide permanent openings accept staff not yet trained at the site", () => {
  const shift = temp({ kind: "permanent", audience: "agency", pickupMode: "approval", weeklyHours: 16, startsAt: null, endsAt: null });
  const r = evaluatePickup({ shift, trainedAtSite: false, existingShifts: [], recurringHours: 32 });
  assert.equal(r.blocker, null);
  assert.equal(r.wouldBeOvertime, true);
  assert.equal(r.direct, false);
});

test("overnight temporary windows end the next day", () => {
  const w = temporaryWindow("2026-10-02", "22:30", "06:30")!;
  assert.equal(new Date(w.endsAt).getTime() - new Date(w.startsAt).getTime(), 8 * 3_600_000);
});

test("bids rank within-40-hours, trained, fewest hours, then earliest", () => {
  const base = { openShiftId: "os", response: "requested" as const, decision: null, respondedAt: "2026-09-25T10:00:00Z" };
  const ranked = rankBids([
    { ...base, id: "a", staffId: "a", staffName: "Over", trainedAtSite: true, wouldBeOvertime: true, weekHoursBefore: 10 },
    { ...base, id: "b", staffId: "b", staffName: "Busy", trainedAtSite: true, wouldBeOvertime: false, weekHoursBefore: 30 },
    { ...base, id: "c", staffId: "c", staffName: "Light", trainedAtSite: true, wouldBeOvertime: false, weekHoursBefore: 8 },
    { ...base, id: "d", staffId: "d", staffName: "New", trainedAtSite: false, wouldBeOvertime: false, weekHoursBefore: 0 },
  ]);
  assert.deepEqual(ranked.map((r) => r.staffName), ["Light", "Busy", "New", "Over"]);
});

test("local store: post, pick up, the slot fills, and a second pickup is refused", async (t) => {
  // The schedule store reads the real clock; these shifts are upcoming only as of NOW.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const clock = () => NOW;
  const hm = new LocalOpenShiftStore({ agencyId: "demo-a", userId: "hm", fullName: "Dana HM", canManageSchedule: true, canPostAgencyWide: false }, clock);
  const id = await hm.postOpenShift({
    siteId: "lawton", kind: "temporary", audience: "site", title: "Evening",
    startsAt: temp().startsAt, endsAt: temp().endsAt, pickupMode: "first_come", slots: 1,
  });
  const dsp = new LocalOpenShiftStore({ agencyId: "demo-a", userId: "dsp1", fullName: "Alex DSP", canManageSchedule: false, canPostAgencyWide: false }, clock);
  assert.equal(await dsp.respond(id, "pick_up"), "picked_up");
  const onTheSchedule = await createHrStore({ agencyId: "demo-a", userId: "hm" }).listShifts(
    temp().startsAt!,
    temp().endsAt!,
    "lawton",
  );
  assert.equal(onTheSchedule.some((shift) => shift.staffId === "dsp1"), true);
  const second = new LocalOpenShiftStore({ agencyId: "demo-a", userId: "dsp2", fullName: "Sam DSP", canManageSchedule: false, canPostAgencyWide: false }, clock);
  await assert.rejects(second.respond(id, "pick_up"), /no longer open/);
});

test("taking a claimed overnight shift off removes it from both days of local coverage", async (t) => {
  // The schedule store reads the real clock; these shifts are upcoming only as of NOW.
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const agencyId = "overnight-claim";
  const manager = new LocalOpenShiftStore({
    agencyId, userId: "manager", fullName: "Test manager", canManageSchedule: true, canPostAgencyWide: false,
  }, () => NOW);
  const times = temporaryWindow("2026-10-02", "22:00", "06:00")!;
  const siteId = "house";
  const posting = await manager.postOpenShift({
    siteId, kind: "temporary", audience: "site", title: "Overnight coverage",
    ...times, pickupMode: "first_come", slots: 1,
  });
  const staff = new LocalOpenShiftStore({
    agencyId, userId: "staff", fullName: "Test staff member", canManageSchedule: false, canPostAgencyWide: false,
  }, () => NOW);
  assert.equal(await staff.respond(posting, "pick_up"), "picked_up");

  const store = createHrStore({ agencyId, userId: "manager" });
  const [shift] = await store.listShifts(times.startsAt, times.endsAt, siteId);
  assert.ok(shift);
  for (const date of ["2026-10-02", "2026-10-03"]) {
    assert.ok(readLocalCoverage(agencyId, siteId, date).some((row) => row.id === shift.id));
  }

  await store.updateShift(shift.id, { status: "cancelled" });
  const [cancelled] = await store.listShifts(times.startsAt, times.endsAt, siteId);
  assert.equal(cancelled?.status, "cancelled");
  for (const date of ["2026-10-02", "2026-10-03"]) {
    assert.deepEqual(readLocalCoverage(agencyId, siteId, date), []);
  }

  await store.deleteShift(shift.id);
  assert.deepEqual(await store.listShifts(times.startsAt, times.endsAt, siteId), []);
});

test("local store: permanent postings are bids the manager approves", async () => {
  const clock = () => NOW;
  const hm = new LocalOpenShiftStore({ agencyId: "demo-b", userId: "hm", fullName: "Dana HM", canManageSchedule: true, canPostAgencyWide: false }, clock);
  const id = await hm.postOpenShift({
    siteId: "lawton", kind: "permanent", audience: "site", title: "Weekday evenings",
    days: [1, 2, 3, 4, 5], windowStart: "14:30", windowEnd: "22:30", effectiveFrom: "2026-10-05", pickupMode: "first_come",
  });
  const dsp = new LocalOpenShiftStore({ agencyId: "demo-b", userId: "dsp1", fullName: "Alex DSP", canManageSchedule: false, canPostAgencyWide: false }, clock);
  assert.equal(await dsp.respond(id, "pick_up"), "requested");
  const bid = (await hm.listResponses()).find((r) => r.staffId === "dsp1")!;
  assert.equal(await hm.decideBid(bid.id, true), "approved");
  assert.equal((await hm.listOpenShifts())[0].status, "filled");
});

test("local store: only HR/administrators post agency-wide", async () => {
  const hm = new LocalOpenShiftStore({ agencyId: "demo-c", userId: "hm", fullName: "Dana HM", canManageSchedule: true, canPostAgencyWide: false }, () => NOW);
  await assert.rejects(
    hm.postOpenShift({ siteId: "lawton", kind: "permanent", audience: "agency", title: "Weekends", days: [0, 6], windowStart: "06:30", windowEnd: "14:30", effectiveFrom: "2026-10-05" }),
    /Only HR/,
  );
});

test("the work week runs Sunday to Saturday: a Sunday shift starts a new week", () => {
  // 36 hours Mon Sep 28 - Thu Oct 1; the next Sunday (Oct 4) is a new week.
  const existing = [0, 1, 2, 3].map((d) => ({
    startsAt: new Date(`2026-09-${28 + d}T06:00:00`).toISOString(),
    endsAt: new Date(`2026-09-${28 + d}T15:00:00`).toISOString(),
    status: "published" as const,
  }));
  const saturday = temp({ startsAt: new Date("2026-10-03T06:30:00").toISOString(), endsAt: new Date("2026-10-03T14:30:00").toISOString() });
  const sunday = temp({ startsAt: new Date("2026-10-04T06:30:00").toISOString(), endsAt: new Date("2026-10-04T14:30:00").toISOString() });
  assert.equal(evaluatePickup({ shift: saturday, trainedAtSite: true, existingShifts: existing }).wouldBeOvertime, true);
  const r = evaluatePickup({ shift: sunday, trainedAtSite: true, existingShifts: existing });
  assert.equal(r.weekHours, 0);
  assert.equal(r.direct, true);
});

test("a Monday work week keeps Sunday in the previous week", () => {
  const existing = [0, 1, 2, 3].map((d) => ({
    startsAt: new Date(`2026-09-${28 + d}T06:00:00`).toISOString(),
    endsAt: new Date(`2026-09-${28 + d}T15:00:00`).toISOString(),
    status: "published" as const,
  }));
  const sunday = temp({ startsAt: new Date("2026-10-04T06:30:00").toISOString(), endsAt: new Date("2026-10-04T14:30:00").toISOString() });
  const lines = { weeklyLimitHours: 40, toleranceHours: 1, approachingHours: 36, weekStartsOn: "monday" as const };
  assert.equal(evaluatePickup({ shift: sunday, trainedAtSite: true, existingShifts: existing, lines }).weekHours > 0, true);
});

test("a higher weekly limit lets a pickup stay direct", () => {
  const worked = (hours: number) => [{
    startsAt: new Date("2026-09-28T00:00:00").toISOString(),
    endsAt: new Date(new Date("2026-09-28T00:00:00").getTime() + hours * 3_600_000).toISOString(),
    status: "published" as const,
  }];
  const lines = { weeklyLimitHours: 45, toleranceHours: 1, approachingHours: 40, weekStartsOn: "sunday" as const };
  // 33.5 + 8 = 41.5, under a 46-hour flag line.
  assert.equal(evaluatePickup({ shift: temp(), trainedAtSite: true, existingShifts: worked(33.5), lines }).direct, true);
});

test("30 minutes over 40 is ignored; past 41 hours becomes a bid", () => {
  const worked = (hours: number) => [{
    startsAt: new Date("2026-09-28T00:00:00").toISOString(),
    endsAt: new Date(new Date("2026-09-28T00:00:00").getTime() + hours * 3_600_000).toISOString(),
    status: "published" as const,
  }];
  // 32.5h + 8h = 40.5h: within tolerance, picked up directly.
  assert.equal(evaluatePickup({ shift: temp(), trainedAtSite: true, existingShifts: worked(32.5) }).direct, true);
  // 33.5h + 8h = 41.5h: past 41, a bid.
  assert.equal(evaluatePickup({ shift: temp(), trainedAtSite: true, existingShifts: worked(33.5) }).direct, false);
});

test("uncovered hours are in Open Shifts only once offered, and then staff can claim them", async () => {
  const actor = { agencyId: "offer-a", canPostAgencyWide: false };
  const hm = new LocalOpenShiftStore({ ...actor, userId: "hm", fullName: "House manager", canManageSchedule: true }, () => new Date());
  const dsp = new LocalOpenShiftStore({ ...actor, userId: "dsp", fullName: "Staff one", canManageSchedule: false }, () => new Date());
  assert.deepEqual(await dsp.listOpenShifts(), []);
  assert.deepEqual(await dsp.listEligibility(), []);

  const cancelled: string[] = [];
  // Picking up writes a real shift row, which refuses hours already over.
  const from = Date.now() + 86_400_000;
  const hours = { startsAt: new Date(from).toISOString(), endsAt: new Date(from + 8 * 3_600_000).toISOString() };
  const said = await offerHoursToStaff({
    store: hm,
    hrStore: { updateShift: async (id, patch) => (cancelled.push(`${id} ${patch.status}`), {} as never) },
    siteId: "lawton",
    ...hours,
    emptyRowId: "row-1",
  });
  assert.match(said, /^Posted\./);
  assert.deepEqual(cancelled, ["row-1 cancelled"]);

  const [offer] = await dsp.listEligibility();
  assert.equal(offer.blocker, null);
  assert.equal(isOpenForResponses(offer.shift), true);
  assert.equal(await dsp.respond(offer.shift.id, "pick_up"), "picked_up");
  assert.deepEqual(await dsp.listEligibility(), []);
});

test("a row that cannot be cleared after offering is said, not hidden", async () => {
  const hm = new LocalOpenShiftStore(
    { agencyId: "offer-b", userId: "hm", fullName: "House manager", canManageSchedule: true, canPostAgencyWide: false },
    () => NOW,
  );
  const said = await offerHoursToStaff({
    store: hm,
    hrStore: { updateShift: async () => { throw new Error("refused"); } },
    siteId: "lawton",
    startsAt: temp().startsAt!,
    endsAt: temp().endsAt!,
    emptyRowId: "row-1",
    now: NOW,
  });
  assert.match(said, /The empty row could not be removed/);
  assert.equal((await hm.listOpenShifts()).length, 1);
});

test("the empty list says why Scheduling can show hours that are not here", () => {
  const manager = nothingAvailableText({ blocked: 0, ownOpen: 0, canPost: true });
  assert.equal(manager.title, "No open shifts right now");
  assert.match(manager.text, /Not covered.*only after someone offers them/);
  assert.match(nothingAvailableText({ blocked: 0, ownOpen: 0, canPost: false }).text, /When a manager posts coverage/);
  const own = nothingAvailableText({ blocked: 0, ownOpen: 1, canPost: true });
  assert.equal(own.title, "Nothing you can take right now");
  assert.match(own.text, /You posted 1 shift that is still open/);
  assert.match(nothingAvailableText({ blocked: 2, ownOpen: 0, canPost: false }).text, /with the reason/);
});

test("hours can be offered until they start, the same moment staff can no longer claim them", () => {
  const start = Date.parse(temp().startsAt!);
  for (const [now, open] of [[start - 1, true], [start, false], [start + 1, false]] as const) {
    assert.equal(canStillOffer(temp().startsAt!, new Date(now)), open);
    assert.equal(isOpenForResponses(temp(), new Date(now)), open);
  }
  assert.equal(canStillOffer("not a time", NOW), false);
});

test("offering a past or started stretch directly is refused before anything is posted or cancelled", async () => {
  const hour = 3_600_000;
  const at = (hours: number) => new Date(NOW.getTime() + hours * hour).toISOString();
  for (const [startsAt, endsAt] of [[at(-10), at(-2)], [at(-2), at(6)], [at(0), at(8)]]) {
    const touched: string[] = [];
    await assert.rejects(
      offerHoursToStaff({
        // A store that would accept anything: the refusal is the offer's own.
        store: { postOpenShift: async () => (touched.push("posted"), "os-1") } as never,
        hrStore: { updateShift: async () => (touched.push("cancelled"), {} as never) },
        siteId: "lawton",
        startsAt,
        endsAt,
        emptyRowId: "row-1",
        now: NOW,
      }),
      /already started, so (it|they) can no longer be offered to staff/,
    );
    assert.deepEqual(touched, []);
  }
});

test("a row nobody is on says whether it can still be offered", () => {
  const { startsAt, endsAt } = temp() as { startsAt: string; endsAt: string };
  assert.equal(unfilledRowLabel({ startsAt, endsAt }, NOW), "Open, not offered to staff");
  assert.equal(unfilledRowLabel({ startsAt, endsAt }, new Date(startsAt)), "Open, already started");
  assert.equal(unfilledRowLabel({ startsAt, endsAt }, new Date(endsAt)), "Ended with nobody assigned");
});
