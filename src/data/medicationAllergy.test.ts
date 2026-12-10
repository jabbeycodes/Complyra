/**
 * T94 — the medication-order allergy match rule (pure). The hosted
 * database runs the same rule from a JSON copy of ALLERGY_MATCH_RULES; the
 * last test fails if that copy drifts from the TypeScript constant.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  ALLERGY_MATCH_RULES,
  AllergyConflictError,
  allergyTokens,
  findAllergyConflicts,
  isAllergyConflictError,
} from "./medicationAllergy";
import type { Allergy } from "./planStack";

const active = (allergen: string, reaction = ""): Allergy => ({
  allergen,
  reaction,
  status: "active",
});

test("the exact drug named in an active allergy is flagged, naming drug and allergy", () => {
  const [hit, ...rest] = findAllergyConflicts("Amoxicillin", [active("Amoxicillin", "Hives")]);
  assert.equal(rest.length, 0);
  assert.equal(hit.basis, "name");
  assert.equal(hit.allergen, "Amoxicillin");
  assert.match(hit.message, /Amoxicillin matches the recorded allergy to Amoxicillin \(reaction: Hives\)/);
});

test("case, dose/form words, and combination products still match by name", () => {
  for (const drug of ["AMOXICILLIN 500 MG CAPSULE", "amoxicillin-clavulanate", "Amoxicillin/Clavulanate potassium"]) {
    assert.equal(findAllergyConflicts(drug, [active("amoxicillin")]).length, 1, drug);
  }
  assert.equal(findAllergyConflicts("Tylenol with Codeine #3", [active("Codeine")]).length, 1);
});

test("listed brand names expand to the generic", () => {
  assert.equal(findAllergyConflicts("Augmentin", [active("Amoxicillin")])[0]?.basis, "name");
  assert.equal(findAllergyConflicts("Keflex", [active("Cephalexin")])[0]?.basis, "name");
  assert.equal(findAllergyConflicts("Bactrim DS", [active("Sulfa drugs")])[0]?.basis, "class");
});

test("a class allergy flags members of the class, and a member allergy flags its siblings", () => {
  const penicillin = findAllergyConflicts("Ampicillin", [active("Penicillin")]);
  assert.equal(penicillin[0]?.basis, "class");
  assert.match(penicillin[0].message, /penicillin-class antibiotic/);
  assert.equal(findAllergyConflicts("Ampicillin", [active("Amoxicillin")]).length, 1);
  assert.equal(findAllergyConflicts("Ibuprofen", [active("NSAIDs")]).length, 1);
  assert.equal(findAllergyConflicts("Levofloxacin", [active("fluoroquinolones")]).length, 1);
  assert.equal(findAllergyConflicts("Ceftriaxone", [active("cephalosporins")]).length, 1);
});

test("no false-positive noise: unrelated drugs, salts, and non-drug allergens do not match", () => {
  const chart = [active("Penicillin"), active("Sulfa"), active("Peanuts"), active("Latex")];
  for (const drug of [
    "Metformin",
    "Levetiracetam",
    "Ferrous sulfate", // "sulfate" is a salt, not a sulfa antibiotic
    "Morphine sulfate",
    "Docusate sodium",
    "Potassium chloride",
    "Nystatin",
    "Sertraline",
  ]) {
    assert.deepEqual(findAllergyConflicts(drug, chart), [], drug);
  }
});

test("resolved allergies and blank allergens never match", () => {
  assert.deepEqual(
    findAllergyConflicts("Amoxicillin", [
      { allergen: "Amoxicillin", reaction: "", status: "resolved" },
      { allergen: "  ", reaction: "", status: "active" },
    ]),
    [],
  );
  assert.deepEqual(findAllergyConflicts("Amoxicillin", undefined), []);
  assert.deepEqual(findAllergyConflicts("", [active("Amoxicillin")]), []);
});

test("cross-class sensitivity is a stated limit, not silently implied", () => {
  // Penicillin -> cephalosporin cross-reactivity is NOT flagged by design;
  // this pins the documented limit so a change to it is deliberate.
  assert.deepEqual(findAllergyConflicts("Cephalexin", [active("Penicillin")]), []);
});

test("AllergyConflictError carries the conflicts and is recognisable by name", () => {
  const conflicts = findAllergyConflicts("Amoxicillin", [active("Amoxicillin")]);
  const err = new AllergyConflictError("activation", conflicts);
  assert.ok(isAllergyConflictError(err));
  assert.match(err.message, /cannot be activated without a recorded override reason/);
  const plain = Object.assign(new Error("x"), { name: "AllergyConflictError" });
  assert.ok(isAllergyConflictError(plain));
  assert.ok(!isAllergyConflictError(new Error("x")));
});

test("tokens drop filler words and expand aliases", () => {
  assert.deepEqual(allergyTokens("Allergic to ASA").sort(), ["asa", "aspirin"]);
});

test("the hosted migration's rules JSON is identical to ALLERGY_MATCH_RULES", () => {
  const dir = join(process.cwd(), "supabase", "migrations");
  const file = readdirSync(dir).find((name) => name.endsWith("_medication_order_allergy_gate.sql"));
  assert.ok(file, "allergy gate migration present");
  const sql = readFileSync(join(dir, file), "utf8");
  const match = /\$rules\$([\s\S]*?)\$rules\$/.exec(sql);
  assert.ok(match, "rules JSON block present in the migration");
  assert.deepEqual(JSON.parse(match[1]), JSON.parse(JSON.stringify(ALLERGY_MATCH_RULES)));
});
