import test from "node:test";
import assert from "node:assert/strict";
import {
  appointmentRangeText,
  completedBeforeVisit,
  completedVisitDateProblem,
  thirtyDayRange,
  visitAheadText,
  visitIsAhead,
} from "./appointments";
import { addDaysIso, centralTodayIso as todayIso } from "./menuRecords";
import { DEMO_PASSWORD } from "./types";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "./seed";
import type { SaveConsultationFormInput } from "./consultationForms";

/**
 * T797: on December 29, 2026 the Completed list held visits dated January 4
 * and January 12, 2027. They were signed weeks early: nothing compared the
 * visit's date with the day it was completed.
 */
const visit = (startsOn: string, completedAt: string | null = null, timezone = "America/Chicago") => ({ startsOn, completedAt, timezone });
const DEC_29 = new Date("2026-12-29T23:23:00-06:00");

test("a visit is ahead until its own day starts, on the visit's clock", () => {
  assert.equal(visitIsAhead(visit("2027-01-04"), DEC_29), true);
  assert.equal(visitIsAhead(visit("2027-01-12"), DEC_29), true);
  assert.equal(visitIsAhead(visit("2026-12-29"), DEC_29), false);
  assert.equal(visitIsAhead(visit("2026-12-15"), DEC_29), false);
  // 11:23 PM Central on the 29th is already the 30th in New York, not in Denver.
  assert.equal(visitIsAhead(visit("2026-12-30"), DEC_29), true);
  assert.equal(visitIsAhead(visit("2026-12-30", null, "America/New_York"), DEC_29), false);
  assert.equal(visitIsAhead(visit("2026-12-30", null, "America/Denver"), DEC_29), true);
  // An unreadable zone is read as Central, as the database does.
  assert.equal(visitIsAhead(visit("2026-12-30", null, "Nowhere/Else"), DEC_29), true);
  assert.match(visitAheadText(visit("2027-01-04")), /January 4, 2027/);
});

test("the two hosted visits are recognised as completed before their date", () => {
  assert.equal(completedBeforeVisit(visit("2027-01-04", "2026-12-06T18:46:05Z")), true);
  assert.equal(completedBeforeVisit(visit("2027-01-12", "2026-12-13T23:25:54Z")), true);
  assert.equal(completedBeforeVisit(visit("2026-12-04", "2026-12-04T21:57:21Z")), false);
  // 9 PM Central is the next day in UTC; it is still the visit's day.
  assert.equal(completedBeforeVisit(visit("2026-12-04", "2026-12-05T03:00:00Z")), false);
  assert.equal(completedBeforeVisit(visit("2027-01-04")), false);
});

test("a completed visit cannot be moved past the day it was completed, and can be corrected", () => {
  const done = visit("2026-12-04", "2026-12-04T21:57:21Z");
  assert.match(completedVisitDateProblem(done, "2027-01-04") ?? "", /completed on December 4, 2026/);
  assert.equal(completedVisitDateProblem(done, "2026-12-03"), null);
  const early = visit("2027-01-04", "2026-12-06T18:46:05Z");
  assert.equal(completedVisitDateProblem(early, "2027-01-04"), null, "an edit that leaves the date alone still saves");
  assert.equal(completedVisitDateProblem(early, "2026-12-06"), null);
  assert.equal(completedVisitDateProblem(visit("2027-01-04"), "2027-02-01"), null, "an open visit moves freely");
});

test("the count line accounts for marked days outside the range", () => {
  assert.equal(
    appointmentRangeText(3, 4, "December 2026"),
    "3 appointments in this range. 4 more marked in December 2026 are outside it.",
  );
  assert.equal(
    appointmentRangeText(1, 1, "December 2026"),
    "1 appointment in this range. 1 more marked in December 2026 is outside it.",
  );
  assert.equal(appointmentRangeText(3, 0, "January 2027"), "3 appointments in this range.");
  assert.deepEqual(thirtyDayRange("2026-12-29"), { from: "2026-12-29", to: "2027-01-27" });
});

async function withVisit(startsOn: string) {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const nurse = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_NURSE_USERNAME, password: DEMO_PASSWORD });
  const person = (await api.loadWorkspace(nurse)).individuals[0];
  const draft = { startsOn, startTime: "05:00", endTime: "05:15", timezone: "America/Chicago", consultant: "Clinic A" };
  const { id } = await api.createAppointment({ individualId: person.id, ...draft });
  const row = () => store.db.appointments.find((item) => item.id === id)!;
  const file = new File(["%PDF-1.4 packet"], "packet.pdf", { type: "application/pdf" });
  return { api, store, id, draft, row, file };
}
const signed = (appointmentId: string, status: "signed" | "draft"): SaveConsultationFormInput => ({
  appointmentId, status, reasonForVisit: "Annual", findings: "Well.", ordersAndChanges: "", medicationChanges: "", comments: "",
  followUpRequired: false, followUpDate: null, followUpDetails: "", providerName: "Provider A",
  providerSignature: "data:image/png;base64,iVBORw0KGgo=", signedOn: todayIso(),
});

test("local: a visit tomorrow can be neither completed nor signed; a draft still saves", async () => {
  const { api, store, id, row, file } = await withVisit(addDaysIso(todayIso(), 1));
  const files = store.db.chartFiles.length;
  await assert.rejects(() => api.completeAppointment({ appointmentId: id, file }), /can be completed from that day/);
  assert.equal(row().completedAt, null);
  assert.equal(store.db.chartFiles.length, files, "no orphan file is stored");
  await assert.rejects(() => api.saveConsultationForm(signed(id, "signed")), /can be completed from that day/);
  assert.equal((await api.saveConsultationForm(signed(id, "draft"))).status, "draft");
});

test("local: a visit today completes, and then cannot be moved to a later day", async () => {
  const { api, id, draft, row, file } = await withVisit(todayIso());
  await api.completeAppointment({ appointmentId: id, file });
  assert.ok(row().completedAt);
  await assert.rejects(() => api.updateAppointment(id, { ...draft, startsOn: addDaysIso(todayIso(), 6) }), /was completed on/);
  assert.equal(row().startsOn, todayIso());
  await api.updateAppointment(id, { ...draft, startsOn: addDaysIso(todayIso(), -1) });
  assert.equal(row().startsOn, addDaysIso(todayIso(), -1));
});
