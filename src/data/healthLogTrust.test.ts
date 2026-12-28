/**
 * T493 slice 1 — health-log trust basics, data layer.
 *
 *  - Every captured field renders, labeled (vitals respirations / weight /
 *    height; the bowel-movement blood and pain answers as captured data).
 *  - Vitals capture a time of day.
 *  - Edit is audited (reason required; earlier version kept, with who).
 *  - Remove is a void with a reason: the entry leaves the active list and
 *    every rollup but stays on the record with who voided it and why.
 *  - The list says who recorded each entry.
 *
 * Run: node --import tsx --import ./src/testSupport/cssStub.mts --test src/data/healthLogTrust.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import {
  createEvergreenSeed,
  DEMO_AGENCY_CODE,
  DEMO_DSP_USERNAME,
  DEMO_HM_USERNAME,
} from "./seed";
import { DEMO_PASSWORD } from "./types";
import {
  canEditHealthTrackEntryRow,
  healthTrackEntryFromRow,
  validateHealthTrackDraft,
  validateHealthVoidReason,
} from "./healthTrack";
import {
  HEALTH_KIND_FIELDS,
  formatHealthTime,
  healthTrackDetailLines,
  shownHealthDetails,
} from "../features/healthTrack/kindFields";

const login = (username: string) => ({
  agencyCode: DEMO_AGENCY_CODE,
  username,
  password: DEMO_PASSWORD,
});

function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  return { store, api: new LocalApi(store) };
}

// ───────────────────────── captured fields on the card ─────────────────────────

test("every captured vitals value renders, labeled, with the time formatted", () => {
  const lines = healthTrackDetailLines("vitals", {
    timeOfDay: "14:05",
    temperatureF: "98.6",
    systolic: "118",
    diastolic: "76",
    pulse: "72",
    respirations: "16",
    oxygenSaturation: "97",
    weightLb: "152",
    heightIn: "66",
  });
  const byLabel = Object.fromEntries(lines.map((l) => [l.label, l.value]));
  assert.equal(byLabel["Time"], "2:05 PM");
  assert.equal(byLabel["Respirations"], "16");
  assert.equal(byLabel["Weight (lb)"], "152");
  assert.equal(byLabel["Height (in)"], "66");
  assert.equal(lines[0].label, "Time", "lines follow the form's field order");
});

test("bowel-movement blood and pain answers render as captured data", () => {
  const lines = healthTrackDetailLines("elimination", {
    entryType: "bowel",
    amount: "Medium",
    consistency: "Soft",
    bloodPresent: "yes",
    painNoted: "no",
  });
  const byLabel = Object.fromEntries(lines.map((l) => [l.label, l.value]));
  assert.equal(byLabel["Blood present"], "yes");
  assert.equal(byLabel["Pain noted"], "no");
});

test("blank values are skipped; unknown stored keys are never dropped", () => {
  const lines = healthTrackDetailLines(
    "immunization",
    { vaccineName: "Influenza", doseLabel: "  ", nextDueOn: "2027-10-01", legacyLot: "AB12" },
    (iso) => `D(${iso})`,
  );
  assert.deepEqual(
    lines.map((l) => [l.label, l.value]),
    [
      ["Vaccine", "Influenza"],
      ["Next due", "D(2027-10-01)"],
      ["legacyLot", "AB12"],
    ],
  );
});

test("hidden-field values are not saved (meal fields on a fluid entry)", () => {
  assert.deepEqual(
    shownHealthDetails("intake", {
      entryType: "fluid",
      mealType: "Lunch",
      portion: "All",
      fluidType: "Water",
      fluidOz: "8",
    }),
    { entryType: "fluid", fluidType: "Water", fluidOz: "8" },
  );
});

test("vitals capture a time of day, validated as HH:MM", () => {
  assert.ok(HEALTH_KIND_FIELDS.vitals.some((f) => f.key === "timeOfDay" && f.type === "time"));
  assert.deepEqual(
    validateHealthTrackDraft({ kind: "vitals", occurredOn: "2026-12-19", details: { timeOfDay: "08:30", pulse: "72" } }),
    [],
  );
  assert.ok(
    validateHealthTrackDraft({ kind: "vitals", occurredOn: "2026-12-19", details: { timeOfDay: "8:30pm", pulse: "72" } })
      .some((e) => /time of day/.test(e)),
  );
  assert.equal(formatHealthTime("00:15"), "12:15 AM");
  assert.equal(formatHealthTime("12:00"), "12:00 PM");
});

// ───────────────────────── gates and row mapping ─────────────────────────

test("edit/void gate: author or oversight role, health.record, never a voided row", () => {
  const dsp = { userId: "u1", roleKey: "dsp", permissions: { "health.record": true } };
  const hm = { userId: "u2", roleKey: "house_manager", permissions: { "health.record": true } };
  const auditor = { userId: "u3", roleKey: "auditor", permissions: { "health.record": false } };
  const mine = { recordedByUserId: "u1", voidedAt: null };
  const theirs = { recordedByUserId: "u9", voidedAt: null };
  assert.equal(canEditHealthTrackEntryRow(dsp, mine), true);
  assert.equal(canEditHealthTrackEntryRow(dsp, theirs), false);
  assert.equal(canEditHealthTrackEntryRow(hm, theirs), true);
  assert.equal(canEditHealthTrackEntryRow(auditor, mine), false);
  assert.equal(canEditHealthTrackEntryRow(dsp, { ...mine, voidedAt: "2026-12-19T00:00:00Z" }), false);
  assert.equal(canEditHealthTrackEntryRow(null, mine), false);
});

test("void reason is required and bounded", () => {
  assert.equal(validateHealthVoidReason("  ").length, 1);
  assert.equal(validateHealthVoidReason("x".repeat(501)).length, 1);
  assert.deepEqual(validateHealthVoidReason("Wrong Individual"), []);
});

test("hosted rows map the void columns (absent columns read as active)", () => {
  const base = {
    id: "e1",
    agency_id: "a1",
    individual_id: "i1",
    kind: "vitals",
    occurred_on: "2026-12-19",
    title: "Pulse 72",
    details: {},
    flagged_abnormal: false,
    note: "",
    recorded_by_user_id: "u1",
    created_at: "2026-12-19T14:00:00Z",
  };
  assert.equal(healthTrackEntryFromRow(base).voidedAt, null);
  const voided = healthTrackEntryFromRow({
    ...base,
    voided_at: "2026-12-19T15:00:00Z",
    voided_by: "u2",
    void_reason: "Duplicate",
  });
  assert.equal(voided.voidedAt, "2026-12-19T15:00:00Z");
  assert.equal(voided.voidedByUserId, "u2");
  assert.equal(voided.voidReason, "Duplicate");
});

// ───────────────────────── local API: who, edit, void ─────────────────────────

async function dspWithPerson() {
  const { store, api } = setup();
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const workspace = await api.loadWorkspace(dsp);
  const person = workspace.individuals[0];
  assert.ok(person, "the DSP can see an Individual");
  return { store, api, dsp, person };
}

test("the list says who recorded each entry; voided entries leave it", async () => {
  const { api, dsp, person } = await dspWithPerson();
  const saved = await api.addHealthTrackEntry(person.id, {
    kind: "vitals",
    occurredOn: "2026-12-19",
    details: { timeOfDay: "08:30", pulse: "72" },
  });
  assert.equal(saved.recordedByName, dsp.fullName);
  let rows = await api.listHealthTrackEntries({ individualId: person.id, kind: "vitals" });
  const listed = rows.find((r) => r.id === saved.id)!;
  assert.equal(listed.recordedByName, dsp.fullName);
  assert.equal(listed.details.timeOfDay, "08:30");

  await assert.rejects(() => api.voidHealthTrackEntry(saved.id, "   "), /reason/);
  await api.voidHealthTrackEntry(saved.id, "Recorded for the wrong Individual.");
  rows = await api.listHealthTrackEntries({ individualId: person.id, kind: "vitals" });
  assert.equal(rows.some((r) => r.id === saved.id), false, "a voided entry leaves the list");

  const audit = await api.getHealthTrackAudit({ individualId: person.id, kind: "vitals" });
  const voided = audit.voided.find((r) => r.id === saved.id)!;
  assert.ok(voided, "the voided entry stays on the record");
  assert.equal(voided.voidReason, "Recorded for the wrong Individual.");
  assert.equal(voided.voidedByName, dsp.fullName);
  assert.equal(voided.recordedByName, dsp.fullName);

  await assert.rejects(() => api.voidHealthTrackEntry(saved.id, "Again"), /already voided/);
  await assert.rejects(
    () =>
      api.correctHealthTrackEntry(
        saved.id,
        { kind: "vitals", occurredOn: "2026-12-19", details: { pulse: "80" } },
        "Fix",
      ),
    /voided health record cannot be changed/,
  );
  assert.equal(
    "deleteHealthTrackEntry" in api,
    false,
    "there is no hard-delete path for health entries any more",
  );
});

test("a DSP edits their own entry with a reason; the earlier version is kept with who", async () => {
  const { api, dsp, person } = await dspWithPerson();
  const saved = await api.addHealthTrackEntry(person.id, {
    kind: "elimination",
    occurredOn: "2026-12-19",
    details: { entryType: "bowel", amount: "Small", bloodPresent: "no", painNoted: "no" },
  });
  const edited = await api.correctHealthTrackEntry(
    saved.id,
    {
      kind: "elimination",
      occurredOn: "2026-12-19",
      details: { entryType: "bowel", amount: "Small", bloodPresent: "yes", painNoted: "yes" },
    },
    "Re-checked; blood was present and the person said it hurt.",
  );
  assert.equal(edited.details.bloodPresent, "yes");
  assert.equal(edited.recordedByName, dsp.fullName, "the original recorder stays the author");
  const audit = await api.getHealthTrackAudit({ individualId: person.id, kind: "elimination" });
  const version = audit.versions.find((v) => v.entryId === saved.id)!;
  assert.ok(version, "the earlier version is kept");
  assert.equal(version.details.bloodPresent, "no");
  assert.equal(version.replacedByName, dsp.fullName);
  assert.equal(
    version.correctionRationale,
    "Re-checked; blood was present and the person said it hurt.",
  );
});

test("a DSP cannot void someone else's entry; a house manager can, and reads the trail", async () => {
  const { store, api } = setup();
  const hm = await api.signIn(login(DEMO_HM_USERNAME));
  const person = store.db.individuals.find((row) => row.siteId === hm.siteId)!;
  const saved = await api.addHealthTrackEntry(person.id, {
    kind: "glucose",
    occurredOn: "2026-12-19",
    details: { timeOfDay: "07:45", readingMgDl: "110" },
  });
  await api.signOut();

  await api.signIn(login(DEMO_DSP_USERNAME));
  // Whether or not this DSP works at that home, they may not void it.
  await assert.rejects(
    () => api.voidHealthTrackEntry(saved.id, "Not mine"),
    /only void health records you recorded|not found|access/i,
  );
  await api.signOut();

  await api.signIn(login(DEMO_HM_USERNAME));
  await api.voidHealthTrackEntry(saved.id, "Duplicate of an earlier reading.");
  const audit = await api.getHealthTrackAudit({ individualId: person.id, kind: "glucose" });
  assert.ok(audit.voided.some((r) => r.id === saved.id && r.voidReason === "Duplicate of an earlier reading."));
});

test("a voided intake entry no longer counts toward the day's fluids", async () => {
  const { store, api, person } = await dspWithPerson();
  const fluid = await api.addHealthTrackEntry(person.id, {
    kind: "intake",
    occurredOn: "2026-12-01",
    details: { entryType: "fluid", fluidType: "Water", fluidOz: "40" },
  });
  await api.listHealthTrackEntries({ individualId: person.id, kind: "intake" });
  const lowFluidKey = `incident.followup:health:low-fluid:${person.id}:2026-12-01:`;
  assert.equal(
    store.db.notifications.some((n) => n.dedupeKey.startsWith(lowFluidKey)),
    false,
    "40 oz is not a low-fluid day",
  );
  await api.voidHealthTrackEntry(fluid.id, "Recorded for the wrong Individual.");
  await api.addHealthTrackEntry(person.id, {
    kind: "intake",
    occurredOn: "2026-12-01",
    details: { entryType: "fluid", fluidType: "Juice", fluidOz: "8" },
  });
  assert.ok(
    store.db.notifications.some((n) => n.dedupeKey.startsWith(lowFluidKey)),
    "with the voided 40 oz gone, the 8 oz day alerts as low",
  );
});
