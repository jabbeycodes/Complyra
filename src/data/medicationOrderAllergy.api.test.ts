/**
 * T94 — LocalApi coverage for the medication-order allergy gate and draft
 * discard: the entry warning, the activation gate (refused without an
 * override, logged with one), an allergy recorded AFTER the draft, the
 * discard path, and the unchanged lifecycle for a non-matching order.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD, type CreateMedicationOrderInput } from "./types";
import { isAllergyConflictError } from "./medicationAllergy";
import type { Allergy } from "./planStack";

/** D61: a prescription (script) on file, so activation is not refused for a missing script. */
const testScript = () => new File(["%PDF-1.4"], "script.pdf", { type: "application/pdf" });


async function setup() {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const session = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE,
    username: DEMO_NURSE_USERNAME,
    password: DEMO_PASSWORD,
  });
  const workspace = await api.loadWorkspace(session);
  const person = workspace.individuals.find((p) => p.name === "Ellis Hart");
  assert.ok(person, "seed includes the test Individual");
  return { store, api, person };
}

const ANTIBIOTIC_ALLERGY: Allergy = {
  allergen: "Amoxicillin",
  reaction: "Hives",
  status: "active",
};

function orderInput(individualId: string, medicationName: string): CreateMedicationOrderInput {
  return {
    individualId,
    medicationName,
    dose: "500 mg",
    route: "By mouth",
    schedule: "BID",
    scheduleTimes: ["08:00", "20:00"],
    prescriberName: "Dr. Prescriber",
    reason: "Infection",
    prescriptionFile: testScript(),
  };
}

function auditActions(store: MemoryStore, targetId: string) {
  return store.db.audit.filter((e) => e.targetId === targetId).map((e) => e.action);
}

test("entry: a drug matching an active allergy is warned and not saved until acknowledged", async () => {
  const { store, api, person } = await setup();
  await api.updateIndividualAllergies(person.id, [ANTIBIOTIC_ALLERGY]);

  await assert.rejects(
    () => api.createMedicationOrder(orderInput(person.id, "Amoxicillin")),
    (err: unknown) => {
      assert.ok(isAllergyConflictError(err));
      assert.equal(err.stage, "entry");
      assert.match(err.message, /Amoxicillin matches the recorded allergy to Amoxicillin/);
      return true;
    },
  );
  const before = await api.listMedicationOrders(person.id);
  assert.equal(before.filter((o) => o.medicationName === "Amoxicillin").length, 0, "nothing saved");

  const draft = await api.createMedicationOrder({
    prescriptionFile: testScript(),
    ...orderInput(person.id, "Amoxicillin"),
    allergyWarningAcknowledged: true,
  });
  assert.equal(draft.status, "draft");
  assert.ok(auditActions(store, draft.id).includes("medication.order_allergy_warning"));
});

test("activation: refused without an override; succeeds with a reason, which is recorded and logged", async () => {
  const { store, api, person } = await setup();
  await api.updateIndividualAllergies(person.id, [ANTIBIOTIC_ALLERGY]);
  const draft = await api.createMedicationOrder({
    prescriptionFile: testScript(),
    ...orderInput(person.id, "Amoxicillin"),
    allergyWarningAcknowledged: true,
  });

  await assert.rejects(
    () => api.activateMedicationOrder(draft.id, { initialCount: 20 }),
    (err: unknown) => isAllergyConflictError(err) && err.stage === "activation",
  );
  await assert.rejects(
    () => api.activateMedicationOrder(draft.id, { initialCount: 20, allergyOverrideReason: "   " }),
    (err: unknown) => isAllergyConflictError(err),
    "a blank reason is no override",
  );
  // The refusal left nothing on the MAR.
  const [still] = (await api.listMedicationOrders(person.id)).filter((o) => o.id === draft.id);
  assert.equal(still.status, "draft");
  assert.equal(still.medicationId, null);
  const inv = await api.getMedInventory(person.id);
  assert.ok(!inv.some((row) => row.medicationName === "Amoxicillin"), "no MAR row after refusal");

  const active = await api.activateMedicationOrder(draft.id, {
    initialCount: 20,
    allergyOverrideReason: "Prescriber confirmed prior tolerance",
  });
  assert.equal(active.status, "active");
  assert.equal(active.allergyOverrideReason, "Prescriber confirmed prior tolerance");
  assert.ok(active.allergyOverrideBy, "who");
  assert.ok(active.allergyOverrideByName, "who (name)");
  assert.ok(active.allergyOverrideAt, "when");
  assert.deepEqual(active.allergyOverrideAllergens, ["Amoxicillin"], "which allergy");

  const override = store.db.audit.find(
    (e) => e.targetId === draft.id && e.action === "medication.order_allergy_override",
  );
  assert.ok(override, "override written to the Activity log");
  assert.match(override.detail, /activated Amoxicillin over an active allergy to Amoxicillin/);
  assert.match(override.detail, /override reason: Prescriber confirmed prior tolerance/);
  assert.ok(override.actorId && override.createdAt, "who + when on the log entry");

  const after = await api.getMedInventory(person.id);
  assert.ok(after.some((row) => row.medicationId === active.medicationId), "now on the MAR");
});

test("an allergy recorded AFTER the draft is still caught at activation", async () => {
  const { api, person } = await setup();
  const draft = await api.createMedicationOrder(orderInput(person.id, "Bactrim DS"));
  assert.equal(draft.status, "draft", "no allergy yet — saved without a warning");

  await api.updateIndividualAllergies(person.id, [
    { allergen: "Sulfa drugs", reaction: "Rash", status: "active" },
  ]);
  await assert.rejects(
    () => api.activateMedicationOrder(draft.id, { initialCount: 10 }),
    (err: unknown) => {
      assert.ok(isAllergyConflictError(err));
      assert.match(err.message, /sulfonamide \(sulfa\) antibiotic/);
      assert.match(err.message, /Sulfa drugs/);
      return true;
    },
  );
});

test("discard: a draft can be discarded, never reaches the MAR, and the discard is logged", async () => {
  const { store, api, person } = await setup();
  await api.updateIndividualAllergies(person.id, [ANTIBIOTIC_ALLERGY]);
  const draft = await api.createMedicationOrder({
    prescriptionFile: testScript(),
    ...orderInput(person.id, "Amoxicillin"),
    allergyWarningAcknowledged: true,
  });

  const discarded = await api.discardMedicationOrder(draft.id, "Entered in error");
  assert.equal(discarded.status, "discarded");
  assert.equal(discarded.discardReason, "Entered in error");
  assert.ok(discarded.discardedBy && discarded.discardedAt);
  assert.equal(discarded.medicationId, null);
  assert.ok(auditActions(store, draft.id).includes("medication.order_discarded"));

  await assert.rejects(
    () =>
      api.activateMedicationOrder(draft.id, {
        initialCount: 5,
        allergyOverrideReason: "anything",
      }),
    /Only a draft order can be activated/,
  );
  await assert.rejects(
    () => api.updateMedicationOrder(draft.id, { dose: "250 mg" }),
    /Only a draft order can be edited/,
  );
  const inv = await api.getMedInventory(person.id);
  assert.ok(!inv.some((row) => row.medicationName === "Amoxicillin"), "never on the MAR");
  const worklist = await api.listMedicationOrderWorklist();
  assert.ok(!worklist.some((o) => o.id === draft.id), "off the review worklist");
});

test("discard applies to ANY draft (not only allergy-flagged) and never to an active order", async () => {
  const { api, person } = await setup();
  const plain = await api.createMedicationOrder(orderInput(person.id, "Metformin"));
  const discarded = await api.discardMedicationOrder(plain.id);
  assert.equal(discarded.status, "discarded");
  assert.equal(discarded.discardReason, "");

  const other = await api.createMedicationOrder(orderInput(person.id, "Lisinopril"));
  await api.activateMedicationOrder(other.id, { initialCount: 30 });
  await assert.rejects(() => api.discardMedicationOrder(other.id), /Only a draft order can be discarded/);
});

test("a non-matching order runs the full lifecycle unchanged (draft -> activate -> MAR)", async () => {
  const { store, api, person } = await setup();
  await api.updateIndividualAllergies(person.id, [ANTIBIOTIC_ALLERGY]);
  const draft = await api.createMedicationOrder(orderInput(person.id, "Levetiracetam"));
  const active = await api.activateMedicationOrder(draft.id, { initialCount: 60 });
  assert.equal(active.status, "active");
  assert.equal(active.allergyOverrideReason, "");
  assert.deepEqual(active.allergyOverrideAllergens, []);
  const inv = await api.getMedInventory(person.id);
  const fed = inv.find((row) => row.medicationId === active.medicationId);
  assert.ok(fed, "on the MAR");
  assert.deepEqual(fed.doseTimes, ["08:00", "20:00"]);
  const actions = auditActions(store, draft.id);
  assert.ok(!actions.includes("medication.order_allergy_warning"));
  assert.ok(!actions.includes("medication.order_allergy_override"));
});

test("a resolved allergy does not block", async () => {
  const { api, person } = await setup();
  await api.updateIndividualAllergies(person.id, [{ ...ANTIBIOTIC_ALLERGY, status: "resolved" }]);
  const draft = await api.createMedicationOrder(orderInput(person.id, "Amoxicillin"));
  const active = await api.activateMedicationOrder(draft.id, { initialCount: 20 });
  assert.equal(active.status, "active");
});
