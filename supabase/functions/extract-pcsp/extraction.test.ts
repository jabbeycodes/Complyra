/**
 * extract-pcsp: every reviewable category is (1) in the response schema,
 * (2) asked for in the prompt, and (3) mapped to proposed items.
 *
 * Regression for the 2026-12-07 proof: diagnoses, allergies, medications and
 * providers produced ZERO proposals on every document — including a typed
 * control whose outcomes and protocol extracted perfectly — because none of
 * the three layers knew about them. Behavioral supports were one free-text
 * object that was never proposed.
 *
 * Run: node --import tsx --test supabase/functions/extract-pcsp/extraction.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  APO_RESPONSE_SCHEMA,
  behavioralSupportEntries,
  extractionPrompt,
  looksValidExtraction,
  PCSP_RESPONSE_SCHEMA,
  responseSchemaFor,
  toTrackableItems,
} from "./extraction.ts";

/** The typed control: plain typed text, every category stated once. */
const TYPED_PLAN = [
  "PERSON-CENTERED SERVICE PLAN (typed test document)",
  "Individual: Test Person A",
  "Diagnoses: Hypertension; Type 2 Diabetes Mellitus; Generalized Anxiety Disorder.",
  "Allergies: Penicillin (rash). No known food allergies.",
  "Medications: Lisinopril 10 mg daily for hypertension; Metformin 500 mg twice daily.",
  "Providers: Primary care physician — Clinic A, (555) 010-0100; Psychiatrist — Clinic B.",
  "Behavior supports: Anxiety — offer a quiet space and deep breathing; Transitions — give a 5-minute warning.",
  "Outcome 1: Individual will check blood pressure at least 3 times per week.",
  "Outcome 2: Individual will walk 20 minutes at least 4 days per week.",
  "Protocol: Seizure protocol on file - staff follow the seizure response steps.",
].join("\n");

/** What a schema-following model returns for TYPED_PLAN (fixture). */
const MODEL_RESPONSE = {
  individual: { full_name: "Test Person A", date_of_birth: null, medicaid_id: null, confidence: 0.95 },
  plan: { effective_date: null, expiry_date: null, annual_review_due_date: null, confidence: null },
  diagnoses: [
    { name: "Hypertension", icd_code: null, confidence: 0.95 },
    { name: "Type 2 Diabetes Mellitus", icd_code: null, confidence: 0.95 },
    { name: "Generalized Anxiety Disorder", icd_code: null, confidence: 0.95 },
  ],
  allergies: [
    { allergen: "Penicillin", allergy_type: "medication", reaction: "rash", severity: null, confidence: 0.95 },
  ],
  medications: [
    { name: "Lisinopril", dose: "10 mg", route: null, frequency: "daily", purpose: "hypertension", prescriber: null, confidence: 0.95 },
    { name: "Metformin", dose: "500 mg", route: null, frequency: "twice daily", purpose: null, prescriber: null, confidence: 0.95 },
  ],
  providers: [
    { name: "Clinic A", role: "Primary care physician", organization: null, phone: "(555) 010-0100", confidence: 0.9 },
    { name: "Clinic B", role: "Psychiatrist", organization: null, phone: null, confidence: 0.9 },
  ],
  behavioral_supports: [
    { behavior: "Anxiety", description: null, strategies: ["Offer a quiet space", "Deep breathing"], confidence: 0.85 },
    { behavior: "Transitions", description: null, strategies: ["Give a 5-minute warning"], confidence: 0.85 },
  ],
  outcomes: [
    { title: "Check blood pressure", description: "At least 3 times per week.", support_strategies: null, tracking_frequency: "weekly", measurement: "times per week", confidence: 0.9 },
    { title: "Walk 20 minutes", description: "At least 4 days per week.", support_strategies: null, tracking_frequency: "weekly", measurement: "days per week", confidence: 0.9 },
  ],
  protocols_referenced: [{ name: "Seizure protocol", category: "Health", confidence: 0.9 }],
  dietary: null,
  staff_training_requirements: null,
  physician_orders: null,
  signatures: null,
  unreadable_pages: null,
};

type SchemaNode = { type: string; properties?: Record<string, SchemaNode>; items?: SchemaNode };

/** Every key the fixture carries must exist in the schema: Vertex constrains
 *  the answer to the schema, so a field missing there can never come back. */
function assertConformsToSchema(value: unknown, schema: SchemaNode, path: string) {
  if (value === null || value === undefined) return;
  if (schema.type === "object") {
    assert.equal(typeof value, "object", `${path} is an object`);
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const child = schema.properties?.[k];
      assert.ok(child, `${path}.${k} is in the response schema`);
      assertConformsToSchema(v, child!, `${path}.${k}`);
    }
  } else if (schema.type === "array") {
    assert.ok(Array.isArray(value), `${path} is an array`);
    (value as unknown[]).forEach((v, i) => assertConformsToSchema(v, schema.items!, `${path}[${i}]`));
  }
}

type Item = { item_type: string; title: string; detail: Record<string, unknown>; needs_human_check: boolean };
const itemsOf = (type: string, items: unknown[]) => (items as Item[]).filter((i) => i.item_type === type);

test("layer 1 — the PCSP response schema requests every category", () => {
  const props = PCSP_RESPONSE_SCHEMA.properties as Record<string, SchemaNode>;
  for (const key of ["diagnoses", "allergies", "medications", "providers", "behavioral_supports"]) {
    assert.equal(props[key]?.type, "array", `${key} is an array in the schema`);
    assert.equal(props[key]?.items?.type, "object", `${key} items are objects`);
  }
  assert.ok(props.diagnoses.items!.properties!.name);
  assert.ok(props.allergies.items!.properties!.allergen);
  assert.ok(props.medications.items!.properties!.name);
  assert.ok(props.providers.items!.properties!.name);
  assert.ok(props.behavioral_supports.items!.properties!.behavior);
  assert.equal(responseSchemaFor("pcsp"), PCSP_RESPONSE_SCHEMA);
  assert.equal(responseSchemaFor("annual_physician_order"), APO_RESPONSE_SCHEMA);
});

test("layer 2 — the PCSP prompt asks for every category, one entry each", () => {
  const prompt = extractionPrompt("pcsp", false);
  for (const field of ["diagnoses", "allergies", "medications", "providers", "behavioral_supports"]) {
    assert.match(prompt, new RegExp(`\\b${field}\\b`), `prompt names ${field}`);
  }
  assert.match(prompt, /EVERY allergy/);
  assert.match(prompt, /no known allergies/i, "prompt says NKA statements are not allergies");
  // The scanned-page instruction still rides along when pages are images.
  assert.ok(extractionPrompt("pcsp", true).length > prompt.length);
});

test("typed control: the model-response fixture conforms to the schema", () => {
  assert.ok(TYPED_PLAN.includes("Diagnoses:"));
  assertConformsToSchema(MODEL_RESPONSE, PCSP_RESPONSE_SCHEMA as SchemaNode, "$");
  assert.equal(looksValidExtraction("pcsp", MODEL_RESPONSE), true);
});

test("layer 3 — typed control proposes 3 diagnoses, 1 allergy, 2 medications, providers and supports", () => {
  const items = toTrackableItems("pcsp", MODEL_RESPONSE as unknown as Record<string, unknown>);

  const diagnoses = itemsOf("diagnosis", items);
  assert.deepEqual(
    diagnoses.map((i) => i.detail.diagnosis),
    ["Hypertension", "Type 2 Diabetes Mellitus", "Generalized Anxiety Disorder"],
  );
  assert.equal(diagnoses[0].title, "Diagnosis: Hypertension");

  const allergies = itemsOf("allergy", items);
  assert.equal(allergies.length, 1);
  assert.equal(allergies[0].title, "Allergy: Penicillin — rash");
  assert.equal(allergies[0].detail.allergy_type, "medication");
  assert.equal(allergies[0].needs_human_check, true, "an allergy always needs a person's check");

  const meds = itemsOf("medication", items);
  assert.deepEqual(meds.map((i) => i.title), [
    "Medication: Lisinopril 10 mg daily",
    "Medication: Metformin 500 mg twice daily",
  ]);
  assert.ok(meds.every((i) => i.needs_human_check), "medications always need a person's check");
  assert.equal(meds[0].detail.purpose, "hypertension");

  const providers = itemsOf("provider", items);
  assert.deepEqual(providers.map((i) => i.title), [
    "Provider: Clinic A — Primary care physician",
    "Provider: Clinic B — Psychiatrist",
  ]);
  assert.equal(providers[0].detail.phone, "(555) 010-0100");

  const supports = itemsOf("behavior_support", items);
  assert.equal(supports.length, 2, "one proposal per behavior support");
  assert.deepEqual(supports[0].detail.strategies, ["Offer a quiet space", "Deep breathing"]);

  // The categories that already worked are unchanged.
  assert.equal(itemsOf("isp_goal", items).length, 2);
  assert.equal(itemsOf("protocol_needs_delegation", items).length, 1);
});

test("no-known-allergy statements and empty entries are never proposed", () => {
  const items = toTrackableItems("pcsp", {
    allergies: [
      { allergen: "NKDA" },
      { allergen: "No known food allergies" },
      { allergen: "None" },
      { allergen: "N/A" },
      { allergen: "  " },
      { allergen: null },
      { allergen: "Naproxen", reaction: null },
      { allergen: "Nonsteroidal anti-inflammatories" },
    ],
    diagnoses: [{ name: "" }, null, { name: "Epilepsy", icd_code: "G40.909" }],
    medications: [{ name: null, dose: "5 mg" }],
    providers: [{ name: "   " }],
  });
  assert.deepEqual(itemsOf("allergy", items).map((i) => i.title), [
    "Allergy: Naproxen",
    "Allergy: Nonsteroidal anti-inflammatories",
  ]);
  assert.deepEqual(itemsOf("diagnosis", items).map((i) => i.title), ["Diagnosis: Epilepsy (G40.909)"]);
  assert.equal(itemsOf("medication", items).length, 0);
  assert.equal(itemsOf("provider", items).length, 0);
});

test("behavioral supports: the older single-object shape still proposes one item", () => {
  assert.equal(behavioralSupportEntries(null).length, 0);
  assert.equal(behavioralSupportEntries([{ behavior: "A" }, { behavior: "B" }, null]).length, 2);
  const items = toTrackableItems("pcsp", {
    behavioral_supports: { description: "Redirect during escalation", confidence: 0.8 },
  });
  assert.deepEqual(itemsOf("behavior_support", items).map((i) => i.title), [
    "Behavior support: Redirect during escalation",
  ]);
  assert.equal(itemsOf("behavior_support", toTrackableItems("pcsp", {
    behavioral_supports: { description: null, confidence: null },
  })).length, 0);
});

test("annual physician orders are unchanged (no PCSP-only categories)", () => {
  const items = toTrackableItems("annual_physician_order", {
    orders: [{ description: "Wheelchair", category: "equipment", confidence: 0.9 }],
    diagnoses: [{ name: "ignored on an order" }],
  });
  assert.deepEqual((items as Item[]).map((i) => i.item_type), ["physician_order"]);
});

test("parity — every kind the extractor proposes is a client kind and allowed by the latest DB constraint", async () => {
  const { readdirSync, readFileSync } = await import("node:fs");
  const { TRACKABLE_ITEM_TYPES } = await import("../../../src/data/documents.ts");
  const emitted = new Set(
    (toTrackableItems("pcsp", MODEL_RESPONSE as unknown as Record<string, unknown>) as Item[]).map((i) => i.item_type),
  );
  for (const kind of ["diagnosis", "allergy", "medication", "provider", "behavior_support"]) {
    assert.ok(emitted.has(kind), `extractor emits ${kind}`);
  }
  // The newest migration that (re)defines the item_type check is the live one.
  const dir = "supabase/migrations";
  const latest = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .map((f) => readFileSync(`${dir}/${f}`, "utf8"))
    .filter((sql) => sql.includes("document_trackable_items_item_type_check"))
    .pop()!;
  const allowed = latest
    .slice(latest.indexOf("document_trackable_items_item_type_check"))
    .split(");")[0]
    .match(/'([a-z_]+)'/g)!
    .map((q) => q.slice(1, -1));
  for (const kind of emitted) {
    assert.ok((TRACKABLE_ITEM_TYPES as readonly string[]).includes(kind), `${kind} is a client TrackableItemType`);
    assert.ok(allowed.includes(kind), `${kind} is allowed by the item_type check constraint`);
  }
});
