/**
 * therapCoreGapsApi.test.ts — THERAP-CORE-GAPS-1 through the local API:
 * event reports (draft -> submit -> approve, follow-up lifecycle, manager
 * alerts), behavior plans + log, and health trackers with alerts.
 *
 * Run: node --import tsx --test src/data/therapCoreGapsApi.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_ADMIN_USERNAME,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
  DEMO_NURSE_USERNAME,
} from "./seed";
import { DEMO_PASSWORD as DEMO_PW } from "./types";

function makeStore() {
  return new MemoryStore(structuredClone(createEvergreenSeed()));
}

const login = (username: string) => ({
  agencyCode: DEMO_AGENCY_CODE,
  username,
  password: DEMO_PW,
});

/** An individual who lives at the demo house manager's site. */
function personAtHmSite(store: MemoryStore, hmSiteId: string | null) {
  const person = store.db.individuals.find((row) => row.siteId === hmSiteId);
  assert.ok(person, "seed has an individual at the HM site");
  return person!;
}

test("ger api: draft -> submit alerts managers -> approve -> resolve", async () => {
  const store = makeStore();
  const api = new LocalApi(store);

  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = personAtHmSite(store, hm.siteId);

  const draft = await api.createGerReport({
    siteId: person.siteId,
    individualId: person.id,
    eventDate: "2026-10-26",
    eventTime: "09:15",
    location: "Kitchen",
    eventType: "Fall",
    severity: "High",
    description: "Slipped on a wet floor.",
    immediateActions: "First aid; vitals checked.",
    notificationsMade: [{ party: "Guardian", name: "Mary", atTime: "09:40" }],
    reporterName: "House Manager",
    reporterSignature: "House Manager",
    reporterDate: "2026-10-26",
  });
  assert.equal(draft.status, "draft");
  assert.equal(draft.resolutionStatus, "unaddressed");

  const submitted = await api.submitGerReport(draft.id);
  assert.equal(submitted.status, "submitted");

  // Alerts: HM direct + program_manager + nurse broadcasts, deduped.
  const alerts = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(`incident.followup:ger:${draft.id}:`),
  );
  assert.ok(alerts.some((n) => n.userId === hm.userId), "HM got a direct alert");
  assert.ok(alerts.some((n) => n.roleKey === "program_manager"));
  assert.ok(alerts.some((n) => n.roleKey === "nurse"));
  assert.ok(!alerts.some((n) => n.roleKey === "auditor"), "auditors get no alerts");
  const alertCount = alerts.length;
  await api.listAgencyGerReports();
  const after = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(`incident.followup:ger:${draft.id}:`),
  );
  assert.equal(after.length, alertCount, "relisting never duplicates alerts");

  // Dashboard list includes the submitted report for the HM.
  const agencyRows = await api.listAgencyGerReports();
  assert.ok(agencyRows.some((r) => r.id === draft.id));

  // A DSP cannot review.
  await api.signOut();
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() => api.reviewGerReport(draft.id, "approved"));

  // The nurse approves, then works the follow-up to resolution.
  await api.signOut();
  await api.signIn(login(DEMO_NURSE_USERNAME));
  const approved = await api.reviewGerReport(draft.id, "approved", "Reviewed.");
  assert.equal(approved.status, "approved");

  await assert.rejects(() =>
    api.updateGerResolution(draft.id, { resolutionStatus: "resolved" }),
  );
  const resolved = await api.updateGerResolution(draft.id, {
    resolutionStatus: "resolved",
    assignedManagerUserId: hm.userId,
    resolutionDueOn: "2026-10-30",
    closureNote: "Floor mat replaced; guardian updated.",
  });
  assert.equal(resolved.resolutionStatus, "resolved");
  assert.ok(resolved.resolvedAt);

  // Approved reports are locked against edits.
  await assert.rejects(() =>
    api.updateGerReport(draft.id, {
      siteId: person.siteId,
      individualId: person.id,
      eventDate: "2026-10-26",
      eventTime: "09:15",
      location: "Kitchen",
      eventType: "Fall",
      severity: "Low",
      description: "Changed.",
      immediateActions: "",
      reporterName: "House Manager",
      reporterSignature: "House Manager",
      reporterDate: "2026-10-26",
    }),
  );
});

test("behavior api: plan is manager-owned, log is open to DSP", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  void admin;
  const person = store.db.individuals[0];

  const plan = await api.saveBehaviorPlan(person.id, {
    targetBehaviors: "Verbal outbursts\nLeaving the area",
    interventions: "Offer a break and a quiet space.",
    crisisSteps: "1. Step back. 2. Give space. 3. Call the house manager.",
  });
  assert.equal(plan.individualId, person.id);
  const fetched = await api.getBehaviorPlan(person.id);
  assert.equal(fetched?.id, plan.id);

  await api.signOut();
  await api.signIn(login(DEMO_DSP_USERNAME));
  await assert.rejects(() =>
    api.saveBehaviorPlan(person.id, {
      targetBehaviors: "X",
      interventions: "Y",
      crisisSteps: "Z",
    }),
  );
  const entry = await api.addBehaviorEntry(person.id, {
    occurredOn: "2026-10-26",
    occurredAtTime: "18:20",
    behavior: "Verbal outbursts",
    antecedent: "Dinner ran late",
    durationMinutes: 8,
    intensity: "Moderate",
    interventionUsed: "Offered a break",
    outcome: "Calmed",
  });
  assert.equal(entry.behavior, "Verbal outbursts");
  const entries = await api.listBehaviorEntries(person.id);
  assert.equal(entries.length, 1);
});

test("health api batch 2: core tracker alerts reach HM + PM + nurse only", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = personAtHmSite(store, hm.siteId);

  const entryAlerts = (entryId: string) =>
    store.db.notifications.filter((n) =>
      n.dedupeKey.startsWith(`incident.followup:health:${entryId}:`),
    );
  const expectAlert = async (
    draft: Parameters<typeof api.addHealthTrackEntry>[1],
    shouldAlert: boolean,
  ) => {
    const entry = await api.addHealthTrackEntry(person.id, draft);
    const alerts = entryAlerts(entry.id);
    if (shouldAlert) {
      assert.ok(alerts.some((n) => n.userId === hm.userId), "HM got a direct alert");
      assert.ok(alerts.some((n) => n.roleKey === "program_manager"));
      assert.ok(alerts.some((n) => n.roleKey === "nurse"));
      assert.ok(
        !alerts.some((n) => n.roleKey === "auditor"),
        "auditors get no alerts",
      );
    } else {
      assert.equal(alerts.length, 0, `no alert for ${entry.title}`);
    }
    return entry;
  };

  // Every seizure alerts.
  await expectAlert(
    {
      kind: "seizure",
      occurredOn: "2026-10-26",
      details: { seizureType: "Tonic-clonic seizure", durationMinutes: "2" },
    },
    true,
  );
  // A refused meal alerts; a half-eaten meal does not.
  await expectAlert(
    {
      kind: "intake",
      occurredOn: "2026-10-26",
      details: { entryType: "meal", mealType: "Lunch", portion: "Refused" },
    },
    true,
  );
  await expectAlert(
    {
      kind: "intake",
      occurredOn: "2026-10-26",
      details: { entryType: "meal", mealType: "Dinner", portion: "Half" },
    },
    false,
  );
  // Fever vitals alert; in-range vitals do not.
  await expectAlert(
    { kind: "vitals", occurredOn: "2026-10-26", details: { temperatureF: "101.2" } },
    true,
  );
  await expectAlert(
    {
      kind: "vitals",
      occurredOn: "2026-10-26",
      details: { temperatureF: "98.6", systolic: "120", diastolic: "80", pulse: "72" },
    },
    false,
  );
  // Blood in the stool alerts.
  await expectAlert(
    {
      kind: "elimination",
      occurredOn: "2026-10-26",
      details: {
        entryType: "bowel",
        consistency: "Loose",
        bloodPresent: "yes",
        painNoted: "no",
      },
    },
    true,
  );
  // Out-of-range glucose alerts; in-range does not.
  await expectAlert(
    { kind: "glucose", occurredOn: "2026-10-26", details: { readingMgDl: "310" } },
    true,
  );
  await expectAlert(
    { kind: "glucose", occurredOn: "2026-10-26", details: { readingMgDl: "110" } },
    false,
  );
  // Skin breakdown alerts.
  await expectAlert(
    {
      kind: "skin",
      occurredOn: "2026-10-26",
      details: { bodyLocation: "Left foot", observation: "Open area / breakdown" },
    },
    true,
  );
  // Menses and an unflagged respiratory treatment alert nobody.
  await expectAlert(
    { kind: "menses", occurredOn: "2026-10-26", details: { flow: "Moderate" } },
    false,
  );
  await expectAlert(
    {
      kind: "respiratory",
      occurredOn: "2026-10-26",
      details: { treatmentType: "Nebulizer treatment", response: "Breathing eased" },
    },
    false,
  );

  // Very-low fluid day: 8 oz recorded on a finished day alerts once.
  await api.addHealthTrackEntry(person.id, {
    kind: "intake",
    occurredOn: "2026-10-20",
    details: { entryType: "fluid", fluidType: "Water", fluidOz: "8" },
  });
  const lowFluidPrefix = `incident.followup:health:low-fluid:${person.id}:2026-10-20:`;
  const first = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(lowFluidPrefix),
  );
  assert.ok(first.length >= 3, "low-fluid day alerted HM + PM + nurse");
  assert.ok(first.some((n) => n.userId === hm.userId));
  assert.ok(!first.some((n) => n.roleKey === "auditor"));
  await api.listHealthTrackEntries({ individualId: person.id, kind: "intake" });
  const second = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(lowFluidPrefix),
  );
  assert.equal(second.length, first.length, "low-fluid alert is deduped");
});

test("health api: flagged lab alerts managers; overdue immunization alerts once", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = personAtHmSite(store, hm.siteId);

  const lab = await api.addHealthTrackEntry(person.id, {
    kind: "lab",
    occurredOn: "2026-10-26",
    details: { testName: "A1C", resultValue: "9.4", unit: "%" },
    flaggedAbnormal: true,
  });
  const labAlerts = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(`incident.followup:health:${lab.id}:`),
  );
  assert.ok(labAlerts.some((n) => n.roleKey === "nurse"));
  assert.ok(labAlerts.some((n) => n.userId === hm.userId));

  // A plain sleep record alerts nobody.
  const before = store.db.notifications.length;
  await api.addHealthTrackEntry(person.id, {
    kind: "sleep",
    occurredOn: "2026-10-26",
    details: { hoursSlept: "6", quality: "Fair", interruptions: "2" },
  });
  assert.equal(store.db.notifications.length, before);

  // Overdue immunization: the alert fires when the list is read, once.
  const shot = await api.addHealthTrackEntry(person.id, {
    kind: "immunization",
    occurredOn: "2025-10-01",
    details: { vaccineName: "Influenza", doseLabel: "Annual", nextDueOn: "2026-10-01" },
  });
  await api.listHealthTrackEntries({ individualId: person.id, kind: "immunization" });
  const firstCount = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(`incident.followup:health:${shot.id}:`),
  ).length;
  assert.ok(firstCount > 0, "overdue immunization alerted");
  await api.listHealthTrackEntries({ individualId: person.id, kind: "immunization" });
  const secondCount = store.db.notifications.filter((n) =>
    n.dedupeKey.startsWith(`incident.followup:health:${shot.id}:`),
  ).length;
  assert.equal(secondCount, firstCount, "overdue alert is deduped");
});

test("ger api: a report filed under the wrong home is rejected", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = personAtHmSite(store, hm.siteId);
  const otherSite = store.db.sites.find(
    (row) => row.id !== person.siteId && row.agencyId === hm.agencyId,
  );
  assert.ok(otherSite, "seed has a second site");

  // Claiming another home for this Individual must fail: the report, its
  // dashboard rows, and its alerts belong to the Individual's home.
  await assert.rejects(
    () =>
      api.createGerReport({
        siteId: otherSite!.id,
        individualId: person.id,
        eventDate: "2026-10-26",
        eventTime: "10:00",
        location: "Kitchen",
        immediateActions: "Checked on them.",
        eventType: "Fall",
        severity: "Low",
        description: "Filed under the wrong home.",
        reporterName: "House Manager",
        reporterSignature: "House Manager",
        reporterDate: "2026-10-26",
      }),
    /must be filed under the home/,
  );
});

test("ger api: a linked Individual from another home is rejected", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = personAtHmSite(store, hm.siteId);
  const elsewhere = store.db.individuals.find(
    (row) => row.siteId !== person.siteId && row.agencyId === hm.agencyId,
  );
  assert.ok(elsewhere, "seed has an individual at another home");

  await assert.rejects(
    () =>
      api.createGerReport({
        siteId: person.siteId,
        individualId: person.id,
        linkedIndividualIds: [elsewhere!.id],
        eventDate: "2026-10-26",
        eventTime: "10:00",
        location: "Kitchen",
        immediateActions: "Checked on them.",
        eventType: "Fall",
        severity: "Low",
        description: "Links an Individual from another home.",
        reporterName: "House Manager",
        reporterSignature: "House Manager",
        reporterDate: "2026-10-26",
      }),
    /linked Individual must live/,
  );
});

test("ger api: changing the Individual on a draft re-derives the home", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const admin = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const first = store.db.individuals.find((row) => row.agencyId === admin.agencyId);
  assert.ok(first);
  const second = store.db.individuals.find(
    (row) => row.agencyId === admin.agencyId && row.siteId !== first!.siteId,
  );
  assert.ok(second, "seed has an individual at a second home");

  const created = await api.createGerReport({
    siteId: first!.siteId,
    individualId: first!.id,
    eventDate: "2026-10-26",
    eventTime: "10:00",
    location: "Kitchen",
    immediateActions: "Checked on them.",
    eventType: "Fall",
    severity: "Low",
    description: "About the first Individual.",
    reporterName: "Admin",
    reporterSignature: "Admin",
    reporterDate: "2026-10-26",
  });
  assert.equal(created.siteId, first!.siteId);

  // The edit form still carries the OLD siteId; the stored report must
  // follow the new Individual's home, not the stale form value.
  const updated = await api.updateGerReport(created.id, {
    siteId: first!.siteId,
    individualId: second!.id,
    eventDate: "2026-10-26",
    eventTime: "10:00",
    location: "Kitchen",
    immediateActions: "Checked on them.",
    eventType: "Fall",
    severity: "Low",
    description: "Corrected to the second Individual.",
    reporterName: "Admin",
    reporterSignature: "Admin",
    reporterDate: "2026-10-26",
  });
  assert.equal(updated.individualId, second!.id);
  assert.equal(updated.siteId, second!.siteId);
});

test("behavior api: a correction needs a rationale and preserves the original", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const person = store.db.individuals[0];

  await api.signIn(login(DEMO_DSP_USERNAME));
  const entry = await api.addBehaviorEntry(person.id, {
    occurredOn: "2026-10-26",
    occurredAtTime: "18:20",
    behavior: "Verbal outbursts",
    antecedent: "Dinner ran late",
    durationMinutes: 8,
    intensity: "Moderate",
    interventionUsed: "Offered a break",
    outcome: "Calmed",
  });

  // The nurse may correct another recorder's entry — but never without
  // stating the reason.
  await api.signOut();
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await assert.rejects(
    () =>
      api.correctBehaviorEntry(
        entry.id,
        {
          occurredOn: "2026-10-26",
          occurredAtTime: "18:20",
          behavior: "Verbal outbursts",
          antecedent: "Dinner ran late",
          durationMinutes: 8,
          intensity: "Moderate",
          interventionUsed: "Offered a break",
          outcome: "De-escalated",
        },
        "   ",
      ),
    /reason for the correction/,
  );

  const corrected = await api.correctBehaviorEntry(
    entry.id,
    {
      occurredOn: "2026-10-26",
      occurredAtTime: "18:20",
      behavior: "Verbal outbursts",
      antecedent: "Dinner ran late",
      durationMinutes: 8,
      intensity: "Moderate",
      interventionUsed: "Offered a break",
      outcome: "De-escalated",
    },
    "Outcome confirmed with the home team by phone.",
  );
  assert.equal(corrected.outcome, "De-escalated");
  assert.equal(corrected.recordedByUserId, entry.recordedByUserId);

  const history = store.db.behaviorEntryHistory.filter(
    (row) => row.entryId === entry.id,
  );
  assert.equal(history.length, 1);
  assert.equal(history[0].outcome, "Calmed");
  assert.equal(history[0].isCorrection, true);
  assert.equal(
    history[0].correctionRationale,
    "Outcome confirmed with the home team by phone.",
  );
  assert.ok(history[0].replacedByUserId);
});

test("health api: a correction needs a rationale and preserves the original", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = personAtHmSite(store, hm.siteId);

  const lab = await api.addHealthTrackEntry(person.id, {
    kind: "lab",
    occurredOn: "2026-10-26",
    details: { testName: "A1C", resultValue: "9.4", unit: "%" },
    flaggedAbnormal: true,
    note: "Result phoned in",
  });

  await api.signOut();
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await assert.rejects(
    () =>
      api.correctHealthTrackEntry(
        lab.id,
        {
          kind: "lab",
          occurredOn: "2026-10-26",
          details: { testName: "A1C", resultValue: "7.9", unit: "%" },
          flaggedAbnormal: true,
          note: "Result phoned in",
        },
        "",
      ),
    /reason for the correction/,
  );

  const corrected = await api.correctHealthTrackEntry(
    lab.id,
    {
      kind: "lab",
      occurredOn: "2026-10-26",
      details: { testName: "A1C", resultValue: "7.9", unit: "%" },
      flaggedAbnormal: true,
      note: "Result phoned in",
    },
    "Result value verified against the lab portal.",
  );
  assert.equal(corrected.details.resultValue, "7.9");
  assert.equal(corrected.recordedByUserId, lab.recordedByUserId);

  const history = store.db.healthTrackEntryHistory.filter(
    (row) => row.entryId === lab.id,
  );
  assert.equal(history.length, 1);
  assert.equal(history[0].details.resultValue, "9.4");
  assert.equal(history[0].isCorrection, true);
  assert.equal(
    history[0].correctionRationale,
    "Result value verified against the lab portal.",
  );
});

// ───────────────────────────── X8 ─────────────────────────────

test("X8: a weight entry is recorded and listed under its own tracker", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const person = personAtHmSite(store, dsp.siteId);
  const weight = await api.addHealthTrackEntry(person.id, {
    kind: "weight",
    occurredOn: "2026-10-26",
    details: { weightLb: "151.2", timeOfDay: "07:10", method: "Standing scale" },
  });
  assert.equal(weight.kind, "weight");
  assert.equal(weight.title, "Weight 151.2 lb");
  const listed = await api.listHealthTrackEntries({ individualId: person.id, kind: "weight" });
  assert.deepEqual(listed.map((e) => e.id), [weight.id]);
  assert.equal(listed[0].details.method, "Standing scale");
  const vitals = await api.listHealthTrackEntries({ individualId: person.id, kind: "vitals" });
  assert.ok(!vitals.some((e) => e.id === weight.id), "weight is not filed under vitals");
});

test("X8: a no-seizure-activity check is recorded without alerting", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const person = personAtHmSite(store, dsp.siteId);
  const check = await api.addHealthTrackEntry(person.id, {
    kind: "seizure",
    occurredOn: "2026-10-26",
    details: { entryType: "no activity", timeOfDay: "22:00" },
  });
  assert.equal(check.title, "No seizure activity observed");
  assert.equal(
    store.db.notifications.filter((n) =>
      n.dedupeKey.startsWith(`incident.followup:health:${check.id}:`),
    ).length,
    0,
  );
});

test("X8: the author edits their own health entry; the prior version is kept", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const person = personAtHmSite(store, dsp.siteId);
  const vitals = await api.addHealthTrackEntry(person.id, {
    kind: "vitals",
    occurredOn: "2026-10-26",
    details: { pulse: "72", respirations: "16" },
    note: "Morning check",
  });

  const edited = await api.updateHealthTrackEntry(vitals.id, {
    kind: "vitals",
    occurredOn: "2026-10-26",
    details: { pulse: "74", respirations: "16", weightLb: "150" },
    note: "Morning check",
  });
  assert.equal(edited.id, vitals.id);
  assert.equal(edited.details.pulse, "74");
  assert.equal(edited.details.weightLb, "150");
  assert.equal(edited.recordedByUserId, vitals.recordedByUserId);
  assert.equal(edited.createdAt, vitals.createdAt);

  const listed = await api.listHealthTrackEntries({ individualId: person.id, kind: "vitals" });
  assert.equal(listed.find((e) => e.id === vitals.id)?.details.pulse, "74");

  // Audit trail: the replaced version is preserved, marked as an edit
  // (not a correction), with who changed it.
  const history = store.db.healthTrackEntryHistory.filter((row) => row.entryId === vitals.id);
  assert.equal(history.length, 1);
  assert.equal(history[0].details.pulse, "72");
  assert.equal(history[0].isCorrection, false);
  assert.equal(history[0].correctionRationale, null);
  assert.equal(history[0].replacedByUserId, dsp.userId);

  // A no-change edit and a kind change are refused.
  await assert.rejects(
    () =>
      api.updateHealthTrackEntry(vitals.id, {
        kind: "vitals",
        occurredOn: "2026-10-26",
        details: { pulse: "74", respirations: "16", weightLb: "150" },
        note: "Morning check",
      }),
    /does not change the record/,
  );
  await assert.rejects(
    () =>
      api.updateHealthTrackEntry(vitals.id, {
        kind: "weight",
        occurredOn: "2026-10-26",
        details: { weightLb: "150" },
      }),
    /cannot be moved to another tracker/,
  );
  // Validation still applies on an edit.
  await assert.rejects(
    () =>
      api.updateHealthTrackEntry(vitals.id, {
        kind: "vitals",
        occurredOn: "2026-10-26",
        details: { pulse: "900" },
      }),
    /Pulse must be between/,
  );
});

test("X8: edit scope — a DSP cannot edit another's entry; a manager role can", async () => {
  const store = makeStore();
  const api = new LocalApi(store);
  const dspSession = await api.signIn(login(DEMO_DSP_USERNAME));
  const person = personAtHmSite(store, dspSession.siteId);
  await api.signOut();
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const sleep = await api.addHealthTrackEntry(person.id, {
    kind: "sleep",
    occurredOn: "2026-10-26",
    details: { hoursSlept: "7", quality: "Good" },
  });
  await api.signOut();

  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  assert.notEqual(dsp.userId, sleep.recordedByUserId);
  await assert.rejects(
    () =>
      api.updateHealthTrackEntry(sleep.id, {
        kind: "sleep",
        occurredOn: "2026-10-26",
        details: { hoursSlept: "5", quality: "Poor" },
      }),
    /only edit health records you recorded/,
  );

  // A DSP-authored entry: an administrator may edit it, and an alert
  // fires when the edit makes the entry clinically significant.
  const seizure = await api.addHealthTrackEntry(person.id, {
    kind: "seizure",
    occurredOn: "2026-10-26",
    details: { entryType: "no activity" },
  });
  await api.signOut();
  await api.signIn(login(DEMO_ADMIN_USERNAME));
  const edited = await api.updateHealthTrackEntry(seizure.id, {
    kind: "seizure",
    occurredOn: "2026-10-26",
    details: { entryType: "seizure", seizureType: "Absence", durationMinutes: "1" },
  });
  assert.equal(edited.title, "Absence — 1 min");
  assert.ok(
    store.db.notifications.some((n) =>
      n.dedupeKey.startsWith(`incident.followup:health:${seizure.id}:`),
    ),
    "the edited-in seizure alerts managers",
  );
});
