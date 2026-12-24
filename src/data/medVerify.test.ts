import { test } from "node:test";
import assert from "node:assert/strict";
import { allergyStatement, directionsText, medFacts, medFactsLine } from "./medVerify";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";

/**
 * T746: what staff check before a dose. Dose, route and directions come from
 * the medication; a fact nobody recorded is named as missing, never guessed.
 */
const active = (allergen: string, reaction = "") =>
  ({ allergen, reaction, status: "active" }) as never;
const stamp = { reviewedAt: "2026-12-01" } as never;

test("facts read from the medication, and a blank one says it is not on file", () => {
  assert.deepEqual(
    medFacts({ strength: "500 mg", route: "By mouth", directions: "Twice daily with food" }),
    [
      { label: "Dose", value: "500 mg", missing: false },
      { label: "Route", value: "By mouth", missing: false },
      { label: "Directions", value: "Twice daily with food", missing: false },
    ],
  );
  const blank = medFacts({ strength: " ", route: null });
  assert.deepEqual(blank.map((fact) => fact.missing), [true, true, true]);
  assert.ok(blank.every((fact) => fact.value === "Not on file"));
});

test("the one-line form keeps what is known and names what is missing", () => {
  assert.equal(
    medFactsLine({ strength: "500 mg", route: "By mouth", directions: "Twice daily with food" }),
    "By mouth · Twice daily with food",
  );
  assert.equal(
    medFactsLine({ strength: "500 mg", route: "By mouth", directions: "" }),
    "By mouth · Directions not on file",
  );
  assert.equal(medFactsLine({ strength: "500 mg" }), "Route and directions not on file");
  assert.equal(medFactsLine({ strength: "" }), "Dose, route and directions not on file");
});

test("shorthand is said in words beside the original; everything else is left as written", () => {
  assert.equal(directionsText("BID"), "Twice daily (BID)");
  assert.equal(directionsText("t.i.d."), "Three times daily (t.i.d.)");
  assert.equal(directionsText("BID with food"), "BID with food");
  assert.equal(directionsText("QD"), "QD");
  assert.equal(directionsText(null), "");
});

test("allergies: listed, reviewed as none, and never recorded read differently", () => {
  assert.deepEqual(
    allergyStatement({ allergies: [active("Penicillin", "Hives"), active("Latex")], allergiesStamp: null }),
    { state: "listed", text: "Allergic to Penicillin (Hives), Latex" },
  );
  assert.equal(allergyStatement({ allergies: [active("NKDA")], allergiesStamp: null }).text, "No known allergies");
  assert.equal(allergyStatement({ allergies: [], allergiesStamp: stamp }).text, "No known allergies");
  for (const profile of [undefined, { allergies: [], allergiesStamp: null }]) {
    const none = allergyStatement(profile);
    assert.equal(none.state, "not_recorded");
    assert.equal(none.text, "Allergies not recorded. This does not mean there are none.");
  }
});

test("activating an order puts its route and directions on the MAR, for a DSP too", async () => {
  const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
  const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
  const workspace = await api.loadWorkspace(await api.signIn(login(DEMO_NURSE_USERNAME)));
  const person = workspace.individuals.find((row) => row.name === "Ellis Hart")!;
  const draft = await api.createMedicationOrder({
    prescriptionFile: new File(["%PDF-1.4"], "script.pdf", { type: "application/pdf" }),
    individualId: person.id,
    medicationName: "Fixturamine",
    dose: "250 mg",
    route: "By mouth",
    schedule: "Twice daily with food",
    scheduleTimes: ["08:00", "20:00"],
    prescriberName: "Dr. Rivera",
    reason: "Test",
  });
  await api.activateMedicationOrder(draft.id, { initialCount: 30 });
  await api.signIn(login(DEMO_DSP_USERNAME));
  const row = (await api.getMedInventory(person.id)).find((item) => item.medicationName === "Fixturamine")!;
  assert.equal(row.strength, "250 mg");
  assert.equal(row.route, "By mouth");
  assert.equal(row.directions, "Twice daily with food");
});
