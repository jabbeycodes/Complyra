/**
 * An allergy and an active medication for the same Individual must never sit
 * on a chart unnoticed. T94 guards the order side (create / activate); these
 * cases pin the other side: saving the allergy is refused by name until the
 * person confirms, and any conflict on file is carried on the medication view
 * every surface reads (board, on hand, MAR). Test people are generic.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { LocalApi, MemoryStore } from "./localApi";
import { HostedApi } from "./hostedApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD, type SessionUser } from "./types";
import { isAllergyConflictError } from "./medicationAllergy";
import type { Allergy } from "./planStack";

const allergy = (allergen: string, extra: Partial<Allergy> = {}): Allergy => ({
  allergen, reaction: "Hives", status: "active", ...extra,
});
const conflictNaming = (...words: RegExp[]) => (err: unknown) => {
  assert.ok(isAllergyConflictError(err), String(err));
  for (const word of words) assert.match(err.message, word);
  return true;
};

async function setup(medicationName = "Amoxicillin", overrideFor: Allergy[] = [], isPrn = false) {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const session = await api.signIn({
    agencyCode: DEMO_AGENCY_CODE, username: DEMO_NURSE_USERNAME, password: DEMO_PASSWORD,
  });
  const workspace = await api.loadWorkspace(session);
  const person = workspace.individuals[0];
  store.db.individuals.find((p) => p.id === person.id)!.profile = {
    ...store.db.individuals.find((p) => p.id === person.id)!.profile, allergies: overrideFor,
  } as never;
  const draft = await api.createMedicationOrder({
    individualId: person.id, medicationName, dose: "500 mg", route: "By mouth", schedule: "BID",
    scheduleTimes: isPrn ? [] : ["08:00"], isPrn, prescriberName: "Dr. Prescriber", reason: "Infection",
    startDate: "2020-01-01", allergyWarningAcknowledged: true,
    prescriptionFile: new File(["%PDF-1.4"], "script.pdf", { type: "application/pdf" }),
  });
  const order = await api.activateMedicationOrder(draft.id, {
    initialCount: 20, ...(overrideFor.length ? { allergyOverrideReason: "Prescriber confirmed tolerance" } : {}),
  });
  const onFile = () => store.db.individuals.find((p) => p.id === person.id)!.profile?.allergies ?? [];
  const view = async () =>
    (await api.getMedInventory(person.id)).find((row) => row.medicationId === order.medicationId)!;
  return { store, api, person, order, medicationId: order.medicationId!, onFile, view };
}

test("adding an allergy that matches an active medication is refused, names both, and saves nothing", async () => {
  const { api, person, onFile } = await setup();
  await assert.rejects(
    () => api.updateIndividualAllergies(person.id, [allergy("  AMOXICILLIN ")]),
    conflictNaming(/not saved/i, /Amoxicillin is an active medication/, /allergy to AMOXICILLIN/),
  );
  assert.deepEqual(onFile(), []);
});

test("a same-class allergy, a rename and a reactivation are guarded too", async () => {
  const { api, person } = await setup();
  await assert.rejects(() => api.updateIndividualAllergies(person.id, [allergy("Penicillin")]), conflictNaming(/Penicillin/));
  await api.updateIndividualAllergies(person.id, [allergy("Penicilin")]); // misspelt: no match
  await assert.rejects(() => api.updateIndividualAllergies(person.id, [allergy("Penicillin")]), conflictNaming(/Penicillin/));
  await api.updateIndividualAllergies(person.id, [allergy("Penicillin", { status: "resolved" })]);
  await assert.rejects(() => api.updateIndividualAllergies(person.id, [allergy("Penicillin")]), conflictNaming(/Penicillin/));
});

test("unrelated and resolved allergies save as before; a discontinued medication never blocks", async () => {
  const { api, person, order, onFile } = await setup();
  await api.updateIndividualAllergies(person.id, [allergy("Latex"), allergy("Amoxicillin", { status: "resolved" })]);
  assert.equal(onFile().length, 2);
  await api.discontinueMedicationOrder(order.id, "Course finished");
  await api.updateIndividualAllergies(person.id, [allergy("Amoxicillin")]);
  assert.equal(onFile().length, 1);
});

test("a confirmed conflict saves the allergy, is logged, and marks the medication do-not-give", async () => {
  const { store, api, person, medicationId, onFile, view } = await setup();
  assert.equal((await view()).allergyAlert, null);
  await assert.rejects(
    () => api.updateIndividualAllergies(person.id, [allergy("Amoxicillin")], { confirmedMedicationIds: ["another-med"] }),
    conflictNaming(/Amoxicillin/), "a confirmation covers only the medication it names",
  );
  await api.updateIndividualAllergies(person.id, [allergy("Amoxicillin")], { confirmedMedicationIds: [medicationId] });
  assert.equal(onFile().length, 1);
  const logged = store.db.audit.find((e) => e.action === "allergies.saved_over_medication");
  assert.match(logged?.detail ?? "", /Amoxicillin/);
  const { allergyAlert } = await view();
  assert.deepEqual(allergyAlert?.allergens, ["Amoxicillin"]);
  assert.equal(allergyAlert?.review, null, "nobody has reviewed it");
  // The same list plus an unrelated change does not ask again.
  await api.updateIndividualAllergies(person.id, [allergy("Amoxicillin", { reaction: "Rash" }), allergy("Latex")]);
});

test("a nurse's recorded override shows as reviewed and covers only the allergy it names", async () => {
  const { api, person, view } = await setup("Amoxicillin", [allergy("Amoxicillin")]);
  assert.equal((await view()).allergyAlert?.review?.reason, "Prescriber confirmed tolerance");
  await assert.rejects(
    () => api.updateIndividualAllergies(person.id, [allergy("Amoxicillin"), allergy("Penicillin")]),
    conflictNaming(/allergy to Penicillin/),
  );
});

test("Given is not recordable in one step over an unreviewed allergy; other outcomes are", async () => {
  const { api, person, medicationId } = await setup();
  await api.updateIndividualAllergies(person.id, [allergy("Amoxicillin")], { confirmedMedicationIds: [medicationId] });
  const dose = { medicationId, doseDate: "2026-12-01", doseTime: "08:00", lateReason: "Late entry" };
  await assert.rejects(() => api.markMedDose({ ...dose, status: "given" }), conflictNaming(/Do not give/, /Amoxicillin/));
  await api.markMedDose({ ...dose, status: "held" });
  // A dose that really was given must still be chartable, deliberately.
  await api.markMedDose({ ...dose, doseDate: "2026-12-02", status: "given", allergyConfirmed: true });
});

test("a PRN dose over an unreviewed allergy needs the same confirmation", async () => {
  const { api, person, medicationId } = await setup("Amoxicillin", [], true);
  await api.updateIndividualAllergies(person.id, [allergy("Amoxicillin")], { confirmedMedicationIds: [medicationId] });
  await assert.rejects(() => api.logPrnDose(medicationId, { reason: "Pain" }), conflictNaming(/Do not give/));
  await api.logPrnDose(medicationId, { reason: "Pain", allergyConfirmed: true });
});

/** Hosted reads as a DSP sees them: row security returns no medication_orders rows. */
function hostedAsDsp(status: Record<string, unknown>[], allergies: Allergy[]) {
  const tables: Record<string, unknown> = {
    individuals: { id: "person-1", agency_id: "agency-1" },
    medications: ["Amoxicillin", "Oldmed"].map((name, i) => ({
      id: `med-${i + 1}`, agency_id: "agency-1", individual_id: "person-1", name, strength: "500 mg",
      kind: "scheduled", pills_per_day: 1, remaining_pills: 5, source_order_id: `order-${i + 1}`,
    })),
    individual_profiles: { profile: { allergies } },
  };
  const from = (table: string) => {
    const query: Record<string, unknown> = {};
    for (const step of ["select", "eq", "in", "order", "limit"]) query[step] = () => query;
    const single = async () => ({ data: tables[table] ?? null, error: null });
    return Object.assign(query, {
      single, maybeSingle: single,
      then: (done: (value: unknown) => unknown) => Promise.resolve({ data: tables[table] ?? [], error: null }).then(done),
    });
  };
  const rpc = async (name: string) => ({ data: name === "medication_mar_status" ? status : null, error: null });
  const api = new HostedApi({ from, rpc } as unknown as SupabaseClient);
  (api as unknown as { requireSession: () => Promise<SessionUser> }).requireSession = async () =>
    ({ userId: "dsp-1", agencyId: "agency-1", roleKey: "dsp", fullName: "Staff One" }) as SessionUser;
  return api;
}

test("hosted: a DSP's board and on-hand list drop a discontinued medication and flag the allergy", async () => {
  const views = await hostedAsDsp(
    [{ medication_id: "med-1", on_mar: true }, { medication_id: "med-2", on_mar: false }],
    [allergy("Amoxicillin")],
  ).getMedInventory("person-1");
  assert.deepEqual(views.map((row) => row.medicationName), ["Amoxicillin"]);
  assert.equal(views[0].allergyAlert?.review, null);
  assert.deepEqual(views[0].allergyAlert?.allergens, ["Amoxicillin"]);
});
