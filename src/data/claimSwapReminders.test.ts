/**
 * T650 / T651 / T652: why a shift can or cannot be taken or swapped, and
 * when appointment reminders go out. The database holds the same rules
 * (supabase/tests/t650_t652_claim_swap_reminders.sql).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Appointment } from "./appointments";
import {
  appointmentReminderNotice,
  appointmentSpan,
  dueReminderKinds,
  normalizeReminders,
  reminderTimesText,
} from "./appointmentReminders";
import type { HrShift, HrShiftSwap } from "./hr";
import { createHrStore, type HrSwapScope } from "./hrStore";
import { LocalOpenShiftStore } from "./openShiftStore";
import { blockerHelp, candidateReason, cancelPostingQuestion, postedNotice, type HrOpenShift } from "./openShifts";
import { swapClaimBlocker, swapExpiredReason, swapOffer, swapOfferNote } from "./swapEligibility";

const NOW = new Date("2026-12-22T12:00:00Z");
const hoursOut = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000).toISOString();

function shift(id: string, over: Partial<HrShift> = {}): HrShift {
  return {
    id, agencyId: "a", siteId: "maple", staffId: "one", title: "Day",
    startsAt: hoursOut(24), endsAt: hoursOut(32), status: "published", notes: null, createdBy: "hm",
    ...over,
  } as HrShift;
}

function swap(over: Partial<HrShiftSwap> = {}): HrShiftSwap {
  return {
    id: "w", agencyId: "a", requesterId: "one", offeredShiftId: "s1", requestedShiftId: null,
    targetStaffId: null, status: "pending", decidedBy: null, decidedAt: null, decisionNote: null,
    createdAt: hoursOut(-1), updatedAt: hoursOut(-1), ...over,
  } as HrShiftSwap;
}

test("T651: only published, upcoming, not-yet-offered shifts can be offered, and the note says what was left out", () => {
  const offer = swapOffer({
    now: NOW,
    staffId: "one",
    swaps: [swap({ offeredShiftId: "offered" }), swap({ offeredShiftId: "s1", status: "denied" })],
    shifts: [
      shift("later", { startsAt: hoursOut(72), endsAt: hoursOut(80) }),
      shift("s1"),
      shift("offered"),
      shift("draft", { status: "scheduled" }),
      shift("past", { startsAt: hoursOut(-2) }),
      shift("cancelled", { status: "cancelled" }),
      shift("someone-else", { staffId: "two" }),
    ],
  });
  assert.deepEqual(offer.eligible.map((row) => row.id), ["s1", "later"]);
  assert.equal(swapOfferNote(offer, null), "Left out: 1 still a draft (not published), 1 already offered for swap.");
  const none = swapOffer({ now: NOW, staffId: "nobody", swaps: [], shifts: [] });
  assert.equal(swapOfferNote(none, null), "You have no shift to offer in the next 60 days.");
  assert.equal(swapOfferNote(none, "Staff B"), "Staff B has no shift to offer in the next 60 days.");
});

test("T807: a pending swap expires when it can no longer be approved, and not before", () => {
  const why = (shifts: HrShift[], over: Partial<HrShiftSwap> = {}) => swapExpiredReason({ swap: swap(over), shifts, now: NOW });
  const at = (from: number, to: number, id = "s1") => shift(id, { startsAt: hoursOut(from), endsAt: hoursOut(to) });
  assert.equal(why([at(24, 32)]), null, "still to come");
  assert.match(why([at(-9, -1)])!, /has passed/);
  assert.match(why([at(-8, 0)], { targetStaffId: "two" })!, /has passed/, "it ends this minute");
  // Under way: nobody can claim it any more, but a manager can still hand it to whoever is on the swap.
  assert.match(why([at(-1, 7)])!, /started before anyone claimed it/);
  assert.equal(why([at(-1, 7)], { targetStaffId: "two" }), null);
  // A trade needs both shifts.
  assert.match(why([at(24, 32), at(-9, -1, "theirs")], { targetStaffId: "two", requestedShiftId: "theirs" })!, /in exchange has passed/);
  assert.equal(why([]), null, "a shift that could not be read is not called past");
  for (const status of ["approved", "denied", "cancelled"] as const) assert.equal(why([at(-9, -1)], { status }), null, status);
});

test("T807: an expired swap no longer counts as a shift already offered", () => {
  // Friday was offered for a coworker's shift that has since passed. Friday is still to come.
  const friday = shift("s1");
  const theirs = (from: number, to: number) => shift("theirs", { staffId: "two", startsAt: hoursOut(from), endsAt: hoursOut(to) });
  const trade = swap({ targetStaffId: "two", requestedShiftId: "theirs" });
  const offer = (shifts: HrShift[], swaps = [trade]) => swapOffer({ now: NOW, staffId: "one", swaps, shifts });

  const lapsed = offer([friday, theirs(-9, -1)]);
  assert.equal(lapsed.alreadyOffered, 0);
  assert.deepEqual(lapsed.eligible.map((row) => row.id), ["s1"], "it can be offered again");
  assert.equal(swapOfferNote(lapsed, null), null);

  // Under way with someone named: a manager can still decide it, so it still counts.
  assert.equal(offer([friday, theirs(-1, 7)]).alreadyOffered, 1);
  // The shift asked for could not be read: never called past.
  assert.equal(offer([friday]).alreadyOffered, 1);
  // Offered again: the new one counts, the expired one still does not.
  assert.equal(offer([friday, theirs(-9, -1)], [trade, swap({ id: "again" })]).alreadyOffered, 1);
});

test("T807: the store takes a shift again once its last swap expired, and keeps the old record", async () => {
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const store = createHrStore({ agencyId: "agency-reoffer", userId: "one" });
  const make = (staffId: string, day: number) =>
    store.createShift({ siteId: "maple", staffId, title: "Day", startsAt: future(day), endsAt: future(day + 0.3), status: "published", notes: null });
  const mine = await make("one", 4);
  const theirs = await make("two", 2);
  const trade = await store.createShiftSwap({ offeredShiftId: mine.id, requestedShiftId: theirs.id, targetStaffId: "two" });
  const again = () => store.createShiftSwap({ offeredShiftId: mine.id });
  await assert.rejects(again, /already offered/, "both shifts are still to come");
  await store.updateShift(theirs.id, { startsAt: future(-0.1), endsAt: future(0.2) });
  await assert.rejects(again, /already offered/, "under way: a manager can still decide it");
  await store.updateShift(theirs.id, { startsAt: future(-2), endsAt: future(-1.7), correctionReason: "Test clock" });
  const next = await again();
  assert.equal((await store.listShiftSwaps()).find((row) => row.id === trade.id)?.status, "pending", "the old row is not rewritten");
  await assert.rejects(again, /already offered/, "still only once at a time");
  await store.cancelShiftSwap(next.id);
});

test("T807: a store finds shifts by id, whatever their date", async () => {
  const store = createHrStore({ agencyId: "agency-by-id", userId: "hm" });
  const row = await store.createShift({
    siteId: "maple", staffId: "one", title: "Old", startsAt: "2026-01-05T14:00:00.000Z", endsAt: "2026-01-05T22:00:00.000Z",
    status: "published", notes: null, correctionReason: "Left off",
  });
  assert.deepEqual((await store.listShiftsById!([row.id, "gone"])).map((found) => found.id), [row.id]);
  assert.deepEqual(await store.listShiftsById!([]), []);
});

test("T651: a swap that cannot be claimed says why", () => {
  const offered = shift("s1");
  const claim = (over: { shifts?: HrShift[]; userId?: string; swap?: HrShiftSwap }) =>
    swapClaimBlocker({ swap: swap(), shifts: [offered], userId: "two", now: NOW, ...over });
  assert.equal(claim({}), null);
  assert.match(claim({ userId: "one" }) ?? "", /your own shift/);
  assert.match(claim({ shifts: [] }) ?? "", /taken off the schedule/);
  assert.match(claim({ shifts: [shift("s1", { startsAt: hoursOut(-1) })] }) ?? "", /already started/);
  const mine = shift("mine", { staffId: "two", startsAt: hoursOut(30), endsAt: hoursOut(38) });
  assert.match(claim({ shifts: [offered, mine] }) ?? "", /already work/);
  // The shift given in exchange is not a clash with itself.
  assert.equal(claim({ shifts: [offered, mine], swap: swap({ requestedShiftId: "mine" }) }), null);
});

test("T651: a house manager posts for their own staff only, on that person's record", async () => {
  const swapScope: HrSwapScope = {
    roleKey: "house_manager",
    siteId: "maple",
    staffDirectory: [
      { id: "hm", siteId: "maple" }, { id: "one", siteId: "maple" },
      { id: "two", siteId: "maple" }, { id: "far", siteId: "cedar" },
    ],
  };
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const store = createHrStore({ agencyId: "agency-on-behalf", userId: "hm", swapScope });
  const make = (staffId: string, status: "published" | "scheduled" = "published", day = 2) =>
    store.createShift({
      siteId: "maple", staffId, title: "Day", startsAt: future(day), endsAt: future(day + 0.3), status, notes: null,
    });
  const mine = await make("one");
  const draft = await make("one", "scheduled", 5);
  const far = await make("far");

  await assert.rejects(() => store.createShiftSwap({ offeredShiftId: far.id, onBehalfOfStaffId: "far" }), /houses you schedule/);
  await assert.rejects(() => store.createShiftSwap({ offeredShiftId: draft.id, onBehalfOfStaffId: "one" }), /published shift/);
  await assert.rejects(() => store.createShiftSwap({ offeredShiftId: mine.id, onBehalfOfStaffId: "two" }), /this person's schedule/);
  await assert.rejects(
    () => store.createShiftSwap({ offeredShiftId: mine.id, onBehalfOfStaffId: "one", targetStaffId: "one" }),
    /different person/,
  );
  const posted = await store.createShiftSwap({ offeredShiftId: mine.id, onBehalfOfStaffId: "one", targetStaffId: "two" });
  assert.equal(posted.requesterId, "one");
  assert.equal(posted.postedBy, "hm");
  await assert.rejects(() => store.createShiftSwap({ offeredShiftId: mine.id, onBehalfOfStaffId: "one" }), /already offered/);

  const dsp = createHrStore({ agencyId: "agency-on-behalf", userId: "two", swapScope: { ...swapScope, roleKey: "dsp" } });
  const theirs = await dsp.createShift({
    siteId: "maple", staffId: "one", title: "Day", startsAt: future(9), endsAt: future(9.3), status: "published", notes: null,
  });
  await assert.rejects(() => dsp.createShiftSwap({ offeredShiftId: theirs.id, onBehalfOfStaffId: "one" }), /houses you schedule/);
});

test("T768: the person asked accepts once, and the yes is recorded; only published shifts are offered", async () => {
  const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
  const store = createHrStore({ agencyId: "agency-accept", userId: "one" });
  const make = (day: number, status: "published" | "scheduled" = "published", staffId = "one") =>
    store.createShift({ siteId: "maple", staffId, title: "Day", startsAt: future(day), endsAt: future(day + 0.3), status, notes: null });
  const draft = await make(2, "scheduled");
  await assert.rejects(() => store.createShiftSwap({ offeredShiftId: draft.id }), /Only a published shift/);

  const asked = await store.createShiftSwap({ offeredShiftId: (await make(4)).id, targetStaffId: "two" });
  assert.equal(asked.acceptedAt, null, "being asked is not a yes");
  await assert.rejects(() => store.claimShiftSwap(asked.id, "three"), /offered to someone else/);
  const yes = await store.claimShiftSwap(asked.id, "two");
  assert.ok(yes.acceptedAt);
  assert.equal(yes.status, "pending", "a manager still decides");
  await assert.rejects(() => store.claimShiftSwap(asked.id, "two"), /already accepted/);

  await store.updateShift(asked.offeredShiftId, { notes: "Bring keys" });
  assert.ok((await store.listShiftSwaps())[0].acceptedAt, "a note keeps the yes");
  await store.updateShift(asked.offeredShiftId, { startsAt: future(4.1), endsAt: future(4.4) });
  assert.equal((await store.listShiftSwaps()).find((row) => row.id === asked.id)?.acceptedAt, null, "a moved shift needs a new yes");

  // Two people trading the same hours: the one given up is no clash.
  const mine = await make(12);
  const theirs = await make(12, "published", "two");
  const trade = await store.createShiftSwap({ offeredShiftId: mine.id, requestedShiftId: theirs.id, targetStaffId: "two" });
  assert.ok((await store.claimShiftSwap(trade.id, "two")).acceptedAt);

  const open = await store.createShiftSwap({ offeredShiftId: (await make(6)).id });
  assert.ok((await store.claimShiftSwap(open.id, "three")).acceptedAt, "claiming is a yes too");

  const gone = await make(8);
  const late = await store.createShiftSwap({ offeredShiftId: gone.id, targetStaffId: "two" });
  await store.updateShift(gone.id, { status: "cancelled" });
  await assert.rejects(() => store.claimShiftSwap(late.id, "two"), /can no longer be swapped/);
});

test("T650: the store says why a posting is not open to someone", async () => {
  const base = { agencyId: "agency-eligibility", canPostAgencyWide: false };
  const hm = new LocalOpenShiftStore({ ...base, userId: "hm", fullName: "Manager", canManageSchedule: true });
  const at = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString();
  const post = (title: string, from: number) =>
    hm.postOpenShift({
      siteId: "maple", kind: "temporary", audience: "site", title, startsAt: at(from), endsAt: at(from + 8),
      pickupMode: "first_come", slots: 1, notes: "",
    });
  const first = await post("First", 48);
  await post("Overlapping", 50);
  const dsp = new LocalOpenShiftStore({ ...base, userId: "one", fullName: "Staff", canManageSchedule: false });
  assert.deepEqual((await dsp.listEligibility()).map((row) => row.blocker), [null, null]);
  await dsp.respond(first, "pick_up");
  const rows = await dsp.listEligibility();
  assert.equal(rows.length, 1);
  assert.match(rows[0].blocker ?? "", /Already scheduled/);
  assert.equal(await hm.listCandidates(), null);
});

test("T650: reasons, the posting notice and the cancel question are in plain words", () => {
  assert.match(blockerHelp("Not trained at this program site yet."), /signed in-home training for this house/);
  assert.equal(blockerHelp("A newer rule."), "A newer rule.");
  assert.equal(candidateReason({ blocker: null, wouldBeOvertime: false }), "Can take it");
  assert.match(candidateReason({ blocker: null, wouldBeOvertime: true }), /overtime/);
  const person = { staffId: "x", staffName: "X", wouldBeOvertime: false, weekHours: 0 };
  assert.match(postedNotice([]), /nobody can take it yet/);
  assert.match(postedNotice([{ ...person, blocker: "Not trained at this program site yet." }]), /nobody can take it yet/);
  assert.match(postedNotice([{ ...person, blocker: null }]), /1 person can take it/);
  const posting = {
    id: "o", title: "Evening", kind: "temporary", startsAt: hoursOut(24), endsAt: hoursOut(32), filledCount: 1, slots: 2,
  } as HrOpenShift;
  const question = cancelPostingQuestion(posting, "Maple", 2);
  assert.match(question.body, /Evening, Maple/);
  assert.deepEqual(question.points.slice(1), [
    "2 bids are waiting and will not be answered.",
    "1 already assigned person keeps the shift.",
  ]);
  assert.match(cancelPostingQuestion({ ...posting, filledCount: 0 }, "Maple", 0).points[2], /stay without cover/);
});

const visit = {
  id: "v", agencyId: "a", individualId: "p", startsOn: "2027-03-15", startTime: "14:00", endTime: "15:00",
  timezone: "America/Chicago", consultant: "Dr. Example", visitAddress: "12 Oak St", completedAt: null, deletedAt: null,
} as unknown as Appointment;

test("T652: each reminder has its own window, in the visit's own time zone", () => {
  // 2:00 p.m. Central on 15 March is after the clocks change (UTC-5).
  assert.equal(new Date(appointmentSpan(visit).startMs).toISOString(), "2027-03-15T19:00:00.000Z");
  const due = (iso: string, row = visit) => dueReminderKinds(row, new Date(iso));
  assert.deepEqual(due("2027-03-12T18:59:00Z"), []);
  assert.deepEqual(due("2027-03-12T19:00:00Z"), ["three_days"]);
  assert.deepEqual(due("2027-03-14T19:00:00Z"), ["day_before"]);
  assert.deepEqual(due("2027-03-15T16:30:00Z"), []);
  assert.deepEqual(due("2027-03-15T17:00:00Z"), ["two_hours"]);
  assert.deepEqual(due("2027-03-15T19:00:00Z"), []);
  assert.deepEqual(due("2027-03-15T17:00:00Z", { ...visit, reminders: ["day_before"] }), []);
  assert.deepEqual(due("2027-03-15T17:00:00Z", { ...visit, reminders: [] }), []);
  assert.deepEqual(due("2027-03-15T17:00:00Z", { ...visit, completedAt: "2027-03-15T16:00:00Z" }), []);
  assert.deepEqual(due("2027-03-15T17:00:00Z", { ...visit, deletedAt: "2027-03-15T16:00:00Z" }), []);
  // A zone nobody knows falls back instead of failing.
  assert.deepEqual(due("2027-03-15T17:00:00Z", { ...visit, timezone: "Nowhere/Else" }), ["two_hours"]);
});

test("T652: reminder words", () => {
  assert.equal(reminderTimesText(undefined), "3 days before, the day before and 2 hours before");
  assert.equal(reminderTimesText(["two_hours"]), "2 hours before");
  assert.equal(reminderTimesText([]), "off");
  assert.deepEqual(normalizeReminders(["two_hours", "junk", "three_days"]), ["three_days", "two_hours"]);
  const notice = (kind: "three_days" | "day_before" | "two_hours", iso: string) =>
    appointmentReminderNotice(visit, kind, "Individual A", new Date(iso));
  assert.equal(notice("three_days", "2027-03-12T20:00:00Z").title, "Appointment coming up");
  assert.equal(notice("day_before", "2027-03-14T20:00:00Z").title, "Appointment tomorrow");
  assert.equal(notice("day_before", "2027-03-15T14:00:00Z").title, "Appointment today");
  assert.equal(notice("two_hours", "2027-03-15T17:00:00Z").title, "Appointment within 2 hours");
  assert.match(notice("two_hours", "2027-03-15T17:00:00Z").body, /^Individual A sees Dr\. Example on Mon, Mar 15 at 2:00 .*Visit at 12 Oak St\.$/);
});
