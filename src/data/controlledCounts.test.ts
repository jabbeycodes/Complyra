/**
 * Controlled count at shift change: LocalApi against the same rules the
 * database enforces (supabase/tests/controlled_med_shift_counts.sql).
 */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME, DEMO_HM_USERNAME, DEMO_NURSE_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import {
  controlledCountCompliant, controlledCountDueItems, controlledCountSlots, controlledCountState,
  CountUnexplainedError, differenceText, openControlledCountSlot, parseCount, type ControlledCountView,
} from "./controlledCounts";
import { buildAttentionFeed } from "./attentionFeed";
import { siteDueWorkItems } from "../features/dashboards/workItems";
import { ReauthRequiredError } from "../features/signatures/signatureUtils";
import { notificationDestination } from "../features/notifications/notify";

const NOW = Date.parse("2026-12-16T20:30:00Z"); // 2:30 PM Central, half an hour into evening

async function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const as = async (username: string) => {
    const session = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
    return session;
  };
  const managerId = (await as(DEMO_HM_USERNAME)).userId;
  const dsp = await as(DEMO_DSP_USERNAME);
  const siteId = dsp.siteId!;
  // The demo house manager works at this home for these tests.
  const manager = store.db.memberships.find((row) => row.userId === managerId)!;
  manager.siteId = siteId;
  // Exactly one controlled medication at the home, last counted at 12.
  const people = new Set(store.db.individuals.filter((row) => row.siteId === siteId).map((row) => row.id));
  const mine = store.db.medications.filter((row) => people.has(row.individualId));
  for (const med of mine) med.controlled = false;
  const med = mine.find((row) => row.kind === "prn") ?? { ...mine[0], id: "test-prn", kind: "prn" as const, pillsPerDay: 0 };
  if (!mine.includes(med)) store.db.medications.push(med);
  Object.assign(med, { controlled: true, remainingPills: 12, lastDeliveryOn: "2026-12-15", sourceOrderId: null });
  store.db.medicationDeliveries = store.db.medicationDeliveries.filter((row) => row.medicationId !== med.id);
  const submit = async (counted: number, explanation: string | null = null) => {
    const { slot } = await api.getControlledCount(siteId);
    return api.submitControlledCount({ siteId, ...slot, lines: [{ medicationId: med.id, counted, explanation }] });
  };
  return { store, api, as, siteId, med, dsp, submit };
}

test("shift changes follow the home's own start times, across the clock change", () => {
  const at = Date.parse("2026-12-16T20:30:00Z");
  assert.deepEqual(openControlledCountSlot({}, at), {
    countDate: "2026-12-16", shiftBlock: "evening",
    changeAt: "2026-12-16T20:00:00.000Z", endsAt: "2026-12-17T04:00:00.000Z",
  });
  // Opens an hour before the change.
  assert.equal(openControlledCountSlot({}, Date.parse("2026-12-17T02:59:00Z")).shiftBlock, "evening");
  assert.equal(openControlledCountSlot({}, Date.parse("2026-12-17T03:00:00Z")).shiftBlock, "overnight");
  assert.equal(openControlledCountSlot({ eveningShiftStart: "15:00" }, at).changeAt, "2026-12-16T21:00:00.000Z");
  assert.equal(openControlledCountSlot({ eveningShiftStart: "16:00" }, at).shiftBlock, "day");
  // Nov 1 2026: clocks go back, the 6 a.m. change is 12:00 UTC, not 11:00.
  const fall = controlledCountSlots({}, Date.parse("2026-10-31T10:00:00Z"), Date.parse("2026-11-01T13:00:00Z"));
  assert.deepEqual(fall.map((slot) => slot.changeAt), [
    "2026-10-31T11:00:00.000Z", "2026-10-31T19:00:00.000Z", "2026-11-01T03:00:00.000Z", "2026-11-01T12:00:00.000Z",
  ]);
});

test("a typed count is a plain number or nothing", () => {
  assert.equal(parseCount("17"), 17);
  assert.equal(parseCount(" 17.5 "), 17.5);
  for (const bad of ["", "-1", "1e3", "seventeen", "17.555", "Infinity"]) assert.equal(parseCount(bad), null, bad);
  assert.equal(differenceText(18, 17), "18 expected, 17 counted (1 short)");
});

test("two different people sign, each with a fresh password", async (t) => {
  const { store, api, as, siteId, med, dsp, submit } = await setup(t);
  assert.equal(controlledCountState(await api.getControlledCount(siteId)), "due");
  await assert.rejects(submit(12), ReauthRequiredError);
  assert.equal(store.db.controlledMedCounts?.length ?? 0, 0);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await submit(12);
  let view = await api.getControlledCount(siteId);
  assert.equal(controlledCountState(view), "awaiting_second");
  await assert.rejects(api.signControlledCount(view.count!.id), /A second person has to sign/);

  await as(DEMO_HM_USERNAME);
  await assert.rejects(api.signControlledCount(view.count!.id), ReauthRequiredError);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await api.signControlledCount(view.count!.id);
  view = await api.getControlledCount(siteId);
  assert.equal(controlledCountState(view), "complete");
  assert.equal(view.count!.outgoingUserId, dsp.userId);
  assert.notEqual(view.count!.oncomingUserId, dsp.userId);
  assert.equal(controlledCountCompliant(view), true);
  assert.equal(store.db.audit.filter((row) => row.action.startsWith("controlled_count.")).length, 2);
  await assert.rejects(submit(12), /already signed by two people/);
  assert.equal(med.remainingPills, 12);
});

test("a signature with no usable count is refused and leaves nothing behind", async (t) => {
  const { store, api, siteId, submit } = await setup(t);
  await api.verifySigningPassword(DEMO_PASSWORD);
  // What a caller that skips the page could send.
  for (const bad of [null, undefined, "", "12", NaN, Infinity, -1, 100001]) {
    await assert.rejects(submit(bad as number, "a reason does not stand in for a count"), /Enter a valid count for /, String(bad));
  }
  const { slot } = await api.getControlledCount(siteId);
  await assert.rejects(api.submitControlledCount({ siteId, ...slot, lines: [] }), /Count every controlled medication/);
  assert.equal(store.db.controlledMedCounts?.length ?? 0, 0);
  assert.equal(store.db.audit.filter((row) => row.action.startsWith("controlled_count.")).length, 0);
});

test("a difference is explained, flagged, sent at once, and stays open until someone else closes it", async (t) => {
  const { store, api, as, siteId, med, submit } = await setup(t);
  await api.verifySigningPassword(DEMO_PASSWORD);
  // Before the first signature nothing the page is given says what is expected.
  assert.doesNotMatch(JSON.stringify(await api.getControlledCount(siteId)), /expected/);
  await assert.rejects(submit(11), (error: unknown) => {
    assert.ok(error instanceof CountUnexplainedError);
    assert.deepEqual(error.medicationIds, [med.id]);
    assert.doesNotMatch(error.message, /\d/, "the refusal does not give the figure either");
    return true;
  });
  assert.equal(store.db.controlledMedCounts?.length ?? 0, 0);
  await submit(11, "One tablet not in the bottle");
  // Told before the second signature.
  const notices = store.db.notifications!.filter((row) => row.type === "med.count_discrepancy");
  const roles = new Set(notices.map((row) => store.db.memberships.find((m) => m.userId === row.userId)?.roleKey));
  assert.ok(roles.has("house_manager") && roles.has("nurse"), [...roles].join());
  assert.match(notices[0].body, /12 expected, 11 counted/);
  const target = notificationDestination(notices[0].deepLink)!;
  assert.deepEqual([target.page, target.siteId], ["Controlled counts", siteId], "the notice opens the home it is about");

  let view = await api.getControlledCount(siteId);
  assert.equal(controlledCountCompliant(view), false);
  const due = await api.getSiteDueItems(siteId);
  const off = due.items.find((item) => item.id.startsWith("cc:off:"))!;
  assert.equal(off.severity, "overdue");
  assert.equal(off.individualId, med.individualId);
  await assert.rejects(api.resolveControlledDiscrepancy(view.openDiscrepancies[0].id, "fine"), /closes a count discrepancy/);

  // The house manager gives the second signature, so may not close it.
  await as(DEMO_HM_USERNAME);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await api.signControlledCount(view.count!.id);
  view = await api.getControlledCount(siteId);
  assert.equal(med.remainingPills, 11, "the next shift starts from what was in the bottle");
  assert.equal(view.openDiscrepancies.length, 1, "signing does not clear the flag");
  await assert.rejects(api.resolveControlledDiscrepancy(view.openDiscrepancies[0].id, "fine"), /someone else has to close it/);

  await as(DEMO_NURSE_USERNAME);
  await assert.rejects(api.resolveControlledDiscrepancy(view.openDiscrepancies[0].id, " "), /Write what you found/);
  await assert.rejects(api.setMedicationControlled(med.id, false, "typo"), /Close the open count discrepancy first/);
  await api.resolveControlledDiscrepancy(view.openDiscrepancies[0].id, "Dropped and destroyed, form on file");
  assert.equal(controlledCountCompliant(await api.getControlledCount(siteId)), true);
});

test("a recount before the second signature keeps the first and carries one flag", async (t) => {
  const { store, api, siteId, submit } = await setup(t);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await submit(11, "One short");
  await submit(10, "Two short");
  const view = await api.getControlledCount(siteId);
  assert.equal(view.openDiscrepancies.length, 1);
  assert.equal(view.openDiscrepancies[0].counted, 10);
  assert.deepEqual(store.db.controlledMedCounts!.map((row) => row.status), ["replaced", "awaiting_second"]);
});

test("another agency's home cannot be read or signed", async (t) => {
  const { store, api, siteId, submit } = await setup(t);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await submit(12);
  const id = store.db.controlledMedCounts![0].id;
  store.db.sites.push({ ...store.db.sites.find((row) => row.id === siteId)!, id: "elsewhere", agencyId: "another-agency" });
  store.db.controlledMedCounts![0].siteId = "elsewhere";
  await assert.rejects(api.getControlledCount("elsewhere"), /outside your assigned access/);
  await assert.rejects(api.signControlledCount(id), /outside your assigned access/);
});

test("who may change which medications are counted", async (t) => {
  const { api, as, siteId, med } = await setup(t);
  await assert.rejects(api.setMedicationControlled(med.id, false, "x"), /Only an RN, program manager or administrator/);
  await as(DEMO_HM_USERNAME);
  await assert.rejects(api.setMedicationControlled(med.id, false, "x"), /Only an RN, program manager or administrator/);
  await as(DEMO_NURSE_USERNAME);
  await assert.rejects(api.setMedicationControlled(med.id, false), /Say why/);
  await api.setMedicationControlled(med.id, false, "Not a scheduled drug");
  assert.equal(controlledCountState(await api.getControlledCount(siteId)), "none");
  await api.setMedicationControlled(med.id, true);
  // Counts are owed from now on, and one skipped shift reads as missed.
  assert.equal((await api.getControlledCount(siteId)).missed.length, 0);
  t.mock.timers.setTime(NOW + 16 * 3_600_000);
  await as(DEMO_NURSE_USERNAME);
  assert.deepEqual((await api.getControlledCount(siteId)).missed.map((row) => row.shiftBlock), ["overnight"]);
});

test("due rows reach the dashboards and the attention feed", () => {
  const view = {
    siteId: "s1", siteName: "Home A", count: null, recent: [],
    slot: { countDate: "2026-12-16", shiftBlock: "evening", changeAt: "2026-12-16T20:00:00.000Z", endsAt: "2026-12-17T04:00:00.000Z", staffed: true },
    medications: [{ medicationId: "m1", individualId: "i1", individualName: "Person One", name: "Clonazepam", strength: "0.5 mg", kind: "scheduled", discontinued: false }],
    openDiscrepancies: [{ id: "l1", individualId: "i1", individualName: "Person One", medicationName: "Clonazepam", strength: "0.5 mg", expected: 18, counted: 17 }],
    missed: [{ countDate: "2026-12-16", shiftBlock: "day", changeAt: "2026-12-16T12:00:00.000Z", oneSignature: false }],
  } as unknown as ControlledCountView;
  const items = controlledCountDueItems(view, NOW);
  assert.deepEqual(items.map((item) => [item.id.split(":")[1], item.severity]), [["off", "overdue"], ["due", "due"], ["missed", "overdue"]]);
  assert.equal(controlledCountDueItems(view, NOW + 3_600_000)[1].severity, "overdue");
  assert.equal(controlledCountDueItems({ ...view, slot: { ...view.slot, staffed: false } }, NOW).length, 2);

  const work = siteDueWorkItems({ id: "s1", name: "Home A" }, { items }, [{ id: "i1", name: "Person One" } as never]);
  assert.deepEqual(work.map((row) => row.subject.kind), ["individual", "house", "house"]);
  assert.ok(work.every((row) => row.drill.kind === "controlled_count" && row.drill.siteId === "s1"));

  const feed = buildAttentionFeed({
    riskContext: { now: new Date(NOW), certificates: [], checklists: [], training: [], medications: [], requirements: [], correctiveActions: [] },
    timelineFacts: { now: new Date(NOW), certificates: [], checklists: [], trainings: [], planRenewals: [], medications: [], correctiveActions: [], providerRecertification: null },
    controlledCounts: [{ item: items[0], siteId: "s1", siteName: "Home A" }],
  } as never);
  assert.equal(feed[0].severity, "critical");
  assert.equal(feed[0].deepLink, "/controlled-counts/s1");
});

test("a home with no controlled medications owes nothing, now or a week on", async (t) => {
  const { api, as, siteId, med } = await setup(t);
  med.controlled = false;
  for (const later of [0, 7 * 86_400_000]) {
    t.mock.timers.setTime(NOW + later);
    await as(DEMO_DSP_USERNAME);
    const view = await api.getControlledCount(siteId);
    assert.deepEqual([view.medications, view.missed, view.count], [[], [], null]);
    assert.equal(controlledCountState(view, Date.now()), "none");
    // Four hours past the shift change, when a home that owes a count is overdue.
    assert.deepEqual(controlledCountDueItems(view, Date.now() + 4 * 3_600_000), []);
    assert.equal(controlledCountCompliant(view), true);
    const due = await api.getSiteDueItems(siteId);
    assert.deepEqual(due.items.filter((item) => item.kind === "controlled_count"), []);
    await api.verifySigningPassword(DEMO_PASSWORD);
    await assert.rejects(
      api.submitControlledCount({ siteId, ...view.slot, lines: [] }), /no controlled medications to count/);
  }
});

test("a home owes counts from the day a person arrives, not from before", async (t) => {
  const { store, api, as, siteId, med, dsp } = await setup(t);
  med.controlledSince = new Date(NOW - 6 * 86_400_000).toISOString();
  assert.ok((await api.getControlledCount(siteId)).missed.length > 10, "the home they lived in all week missed counts");
  // They move to a home that had nothing to count.
  store.db.sites.push({ ...store.db.sites.find((row) => row.id === siteId)!, id: "new-home", name: "New Home" });
  store.db.individuals.find((row) => row.id === med.individualId)!.siteId = "new-home";
  store.db.audit.unshift({
    id: "move-1", agencyId: dsp.agencyId, actorId: dsp.userId, action: "individual.transferred", targetType: "individual",
    targetId: med.individualId, detail: "", createdAt: new Date(NOW).toISOString(), metadata: { to_site_id: "new-home" },
  });
  store.db.memberships.find((row) => row.userId === dsp.userId)!.siteId = "new-home";
  await as(DEMO_DSP_USERNAME);
  let view = await api.getControlledCount("new-home");
  assert.equal(view.medications.length, 1);
  assert.deepEqual(view.missed, []);
  assert.equal(controlledCountState(view), "due", "this shift's count is still owed");
  t.mock.timers.setTime(NOW + 16 * 3_600_000);
  await as(DEMO_DSP_USERNAME);
  view = await api.getControlledCount("new-home");
  assert.deepEqual(view.missed.map((row) => row.shiftBlock), ["overnight"]);
});

test("a signed shift count answers a count marked unknown, even when nothing was missing", async (t) => {
  const { store, api, as, siteId, med, submit } = await setup(t);
  // With a count on file, a matching shift count adds nothing to supply history.
  store.db.medicationDeliveries.push({
    id: "on-file", medicationId: med.id, countedOn: "2026-12-15", countedAt: "2026-12-15T15:00:00.000Z",
    remainingPills: 12, pillsPerDay: 0, recordedBy: "u",
  });
  await as(DEMO_HM_USERNAME);
  await api.markMedCountUnknown({ medicationId: med.id, reason: "Safe key missing" });
  await as(DEMO_DSP_USERNAME);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await submit(12);
  assert.ok(med.countUnknownAt, "one signature is not a finished count");
  await as(DEMO_HM_USERNAME);
  await api.verifySigningPassword(DEMO_PASSWORD);
  await api.signControlledCount((await api.getControlledCount(siteId)).count!.id);
  assert.equal(med.countUnknownAt, null);
  assert.equal(store.db.medicationDeliveries.filter((row) => row.medicationId === med.id).length, 1);
});
