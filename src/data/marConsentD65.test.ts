import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import type { ConsentRecord } from "./consents";
import {
  consentRequirementItems,
  individualConsentStanding,
} from "../features/overview/consentCompliance";

/**
 * D65 (founder ruling 2026-12-17): consent state never blocks medication
 * administration at the data layer, on any recording path — and consent
 * gaps still count in compliance scoring, unchanged.
 *
 * The Individual's medication consent is put into each gap state
 * (missing, expired, declined) and every recording path is exercised:
 * scheduled marks (Given / Missed / LOA / On hold), PRN dose logs, and
 * dose exceptions (Refused / Held / Wasted).
 */

function login(username: string) {
  return { agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD };
}

type Gap = "missing" | "expired" | "declined";

function medConsent(individualId: string, agencyId: string, patch: Partial<ConsentRecord>): ConsentRecord {
  return {
    id: `d65-med-${individualId}`,
    typeId: "medication",
    individualId,
    agencyId,
    covers: "Medication administration",
    giver: "guardian",
    giverName: "Guardian",
    relationship: "Guardian",
    signedOn: "2024-01-12",
    effectiveOn: "2024-01-12",
    reviewOn: "2027-01-12",
    supersedesId: null,
    createdBy: "hm",
    createdAt: "2024-01-12T15:00:00.000Z",
    activatedBy: "hm",
    activatedAt: "2024-01-12T15:05:00.000Z",
    ...patch,
  };
}

async function fixture(gap: Gap) {
  const st = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(st);
  const person = st.db.individuals.find((p) => p.fullName.includes("Ellis"))!;
  const hm = st.db.profiles.find((p) => p.username === DEMO_HM_USERNAME)!;
  st.db.memberships.find((m) => m.userId === hm.id)!.siteId = person.siteId;

  // Strip every medication consent for the Individual, then set the gap.
  st.db.consents = (st.db.consents ?? []).filter(
    (c) => !(c.individualId === person.id && c.typeId === "medication"),
  );
  if (gap === "expired")
    st.db.consents.push(medConsent(person.id, person.agencyId, { reviewOn: "2020-01-01" }));
  if (gap === "declined")
    st.db.consents.push(medConsent(person.id, person.agencyId, { outcome: "no" }));

  await api.signIn(login(DEMO_HM_USERNAME));
  return { st, api, person };
}

for (const gap of ["missing", "expired", "declined"] as const) {
  test(`D65: ${gap} medication consent never blocks any dose-recording path`, async () => {
    const { api, person } = await fixture(gap);
    const register = await api.getConsents();
    const standing = register.records.filter(
      (r) => r.individualId === person.id && r.typeId === "medication",
    );
    assert.equal(standing.length, gap === "missing" ? 0 : 1, "fixture holds the gap");

    // Scheduled marks: every status, on past-day slots (late reason given)
    // so the dose window never interferes with what is being pinned.
    const medId = `${person.id}-med-keppra`;
    const day = addDaysIso(centralTodayIso(), -1);
    const statuses = ["given", "missed", "loa", "on_hold"] as const;
    const times = ["08:00", "12:00", "16:00", "20:00"];
    for (const [i, status] of statuses.entries()) {
      await api.markMedDose({
        medicationId: medId,
        doseDate: day,
        doseTime: times[i],
        status,
        lateReason: "Entered from the paper MAR",
      });
    }
    const marks = await api.getMedDoseMarks(person.id, day);
    for (const [i, status] of statuses.entries()) {
      const mark = marks.find((m) => m.medicationId === medId && m.doseTime === times[i]);
      assert.equal(mark?.status, status, `${gap}: ${status} recorded`);
    }

    // PRN dose log.
    const views = await api.getMedInventory(person.id);
    const prn = views.find((v) => v.kind === "prn");
    assert.ok(prn, "fixture Individual has a PRN medication");
    await api.logPrnDose(prn!.medicationId, { pills: 1, reason: "Agitation at bedtime" });
    const prnLogs = await api.listPrnDoses(person.id);
    assert.ok(prnLogs.some((log) => log.reason === "Agitation at bedtime"), `${gap}: PRN recorded`);

    // Dose exceptions: refused, held, wasted.
    for (const kind of ["refused", "held", "wasted"] as const) {
      await api.addMedDoseException({
        medicationId: medId,
        kind,
        pillsAffected: 1,
        reason: `D65 ${kind} pin`,
      });
    }
    const after = (await api.getMedInventory(person.id)).find((v) => v.medicationId === medId)!;
    for (const kind of ["refused", "held", "wasted"] as const) {
      assert.ok(
        after.doseExceptions.some((e) => e.kind === kind && e.reason === `D65 ${kind} pin`),
        `${gap}: ${kind} recorded`,
      );
    }
  });
}

test("D65: medication-consent gaps still count in compliance scoring, unchanged", async (t) => {
  // Before the fixture consent's review date, 2027-01-12.
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T20:30:00Z") });
  for (const gap of ["missing", "expired"] as const) {
    const { api, person } = await fixture(gap);
    const register = await api.getConsents();
    const items = consentRequirementItems(register, new Map([[person.siteId, "Home"]]));
    const item = items.find((i) => i.id === `consent:${person.id}:medication`);
    assert.ok(item, `${gap}: the medication consent is a scored item`);
    assert.equal(item!.status, gap === "missing" ? "Overdue" : "Expired", `${gap}: scored as a gap`);
    const standing = individualConsentStanding(register, person.id);
    assert.equal(standing.compliant, false, `${gap}: Individual's consent verdict flips`);
    assert.ok(standing.problems.some((p) => p.typeId === "medication"), `${gap}: gap listed`);
  }
  // A recorded "No" stays an answer on file (scored Compliant, listed as
  // declined) exactly as before D65 — D65 does not change scoring.
  const { api, person } = await fixture("declined");
  const register = await api.getConsents();
  const item = consentRequirementItems(register, new Map([[person.siteId, "Home"]])).find(
    (i) => i.id === `consent:${person.id}:medication`,
  );
  assert.equal(item?.status, "Compliant");
  assert.ok(individualConsentStanding(register, person.id).declined.length > 0);
});
