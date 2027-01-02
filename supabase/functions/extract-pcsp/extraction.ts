/**
 * What extract-pcsp asks the model for (response schema + prompt) and how
 * the model's answer becomes proposed trackable items. Kept PURE (no Deno
 * globals, no jsr imports) so node --test can import it directly.
 *
 * Every category the reviewer is meant to see must exist in THREE places:
 *   1. the response schema (Vertex constrains the answer to it, so a field
 *      missing here can never come back, however clearly the page states it);
 *   2. the prompt (what to list, and how);
 *   3. toTrackableItems (a parsed field with no mapping proposes nothing).
 * Diagnoses, allergies, medications and providers were missing from all
 * three, so they produced zero proposals on every document; behavioral
 * supports were one free-text object with no mapping. extraction.test.ts
 * pins all three layers for every category.
 */
import { IMAGE_PAGES_INSTRUCTION } from "./pages.ts";

// Pages the model reports it could not read (scanned page images only).
const UNREADABLE_PAGES_SCHEMA = {
  type: "array",
  items: { type: "integer" },
  nullable: true,
};

const nullableString = { type: "string", nullable: true };
const confidenceField = { type: "number", nullable: true };

// ---------------------------------------------------------------------------
// PCSP JSON schema (v1) — every field nullable; per-field `confidence` 0..1
// where the model can provide it. Sent to Vertex AI as responseSchema and
// re-checked after generation (looksValidExtraction).
// ---------------------------------------------------------------------------
export const PCSP_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    individual: {
      type: "object",
      properties: {
        full_name: nullableString,
        date_of_birth: nullableString,
        medicaid_id: nullableString,
        confidence: confidenceField,
      },
    },
    plan: {
      type: "object",
      properties: {
        effective_date: nullableString,
        expiry_date: nullableString,
        annual_review_due_date: nullableString,
        confidence: confidenceField,
      },
    },
    diagnoses: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: nullableString,
          icd_code: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    allergies: {
      type: "array",
      items: {
        type: "object",
        properties: {
          allergen: nullableString,
          allergy_type: {
            type: "string",
            nullable: true,
            format: "enum",
            enum: ["medication", "food", "environmental", "other"],
          },
          reaction: nullableString,
          severity: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    medications: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: nullableString,
          dose: nullableString,
          route: nullableString,
          frequency: nullableString,
          purpose: nullableString,
          prescriber: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    providers: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: nullableString,
          role: nullableString,
          organization: nullableString,
          phone: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    outcomes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: nullableString,
          description: nullableString,
          support_strategies: {
            type: "array",
            items: { type: "string" },
            nullable: true,
          },
          tracking_frequency: nullableString,
          measurement: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    protocols_referenced: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: nullableString,
          category: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    dietary: {
      type: "object",
      properties: {
        description: nullableString,
        confidence: confidenceField,
      },
      nullable: true,
    },
    // One entry per behavior / support (was a single free-text object, which
    // collapsed several supports into at most one).
    behavioral_supports: {
      type: "array",
      items: {
        type: "object",
        properties: {
          behavior: nullableString,
          description: nullableString,
          strategies: {
            type: "array",
            items: { type: "string" },
            nullable: true,
          },
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    staff_training_requirements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          topic: nullableString,
          due_date: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    physician_orders: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: nullableString,
          category: {
            type: "string",
            nullable: true,
            format: "enum",
            enum: ["supply", "equipment", "diet", "clinical", "other"],
          },
          quantity: nullableString,
          frequency: nullableString,
          date: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    signatures: {
      type: "array",
      items: {
        type: "object",
        properties: {
          role: nullableString,
          name: nullableString,
          signed: { type: "boolean", nullable: true },
          date: nullableString,
        },
      },
      nullable: true,
    },
    unreadable_pages: UNREADABLE_PAGES_SCHEMA,
  },
};

export const APO_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    individual: {
      type: "object",
      properties: {
        full_name: nullableString,
        date_of_birth: nullableString,
        medicaid_id: nullableString,
        confidence: confidenceField,
      },
      nullable: true,
    },
    order_date: nullableString,
    expiry_date: nullableString,
    orders: {
      type: "array",
      items: {
        type: "object",
        properties: {
          description: nullableString,
          category: {
            type: "string",
            nullable: true,
            format: "enum",
            enum: ["supply", "equipment", "diet", "clinical", "other"],
          },
          quantity: nullableString,
          frequency: nullableString,
          confidence: confidenceField,
        },
      },
      nullable: true,
    },
    physician: {
      type: "object",
      properties: {
        name: nullableString,
        signature_present: { type: "boolean", nullable: true },
        confidence: confidenceField,
      },
      nullable: true,
    },
    unreadable_pages: UNREADABLE_PAGES_SCHEMA,
  },
};

export function responseSchemaFor(documentType: string) {
  return documentType === "annual_physician_order" ? APO_RESPONSE_SCHEMA : PCSP_RESPONSE_SCHEMA;
}

export function extractionPrompt(documentType: string, hasImagePages: boolean): string {
  const base = baseExtractionPrompt(documentType);
  return hasImagePages ? `${base} ${IMAGE_PAGES_INSTRUCTION}` : base;
}

function baseExtractionPrompt(documentType: string): string {
  if (documentType === "annual_physician_order") {
    return [
      "You are a document extraction assistant for a disability-services compliance platform.",
      "Extract the annual physician order details from the document below.",
      "List every ordered item separately (supplies, durable equipment, diet or",
      "texture orders, clinical orders). Set category to supply, equipment, diet,",
      "clinical or other.",
      "Return ONLY the JSON matching the response schema. Every field is nullable:",
      "use null when the document does not state it. Include per-field confidence",
      "scores between 0 and 1 where you can estimate them. Do not invent values.",
      "Never include any text outside the JSON object.",
    ].join(" ");
  }
  return [
    "You are a document extraction assistant for a disability-services compliance platform.",
    "Extract the Person-Centered Support Plan (PCSP) details from the document below.",
    "List EVERY diagnosis the plan states as its own entry in diagnoses (primary",
    "and secondary, medical, psychiatric and developmental), with the ICD code",
    "(icd_code) when the plan gives one.",
    "List EVERY allergy as its own entry in allergies: medication, food,",
    "environmental (seasonal, latex, insect) and other, with allergy_type set to",
    "medication, food, environmental or other, plus the reaction and severity",
    "when stated. A statement that there are no known allergies of a kind (NKA,",
    "NKDA, 'no known food allergies') is not an allergy: do not list it.",
    "List EVERY medication as its own entry in medications, with dose, route,",
    "frequency, purpose and prescriber when stated, including as-needed (PRN)",
    "medications.",
    "List EVERY provider named on the individual's care team as its own entry",
    "in providers: physicians, nurses, therapists, psychiatrists, dentists,",
    "pharmacies, hospitals, day programs and the service coordinator, with their",
    "role, organization and phone when stated.",
    "List EVERY behavior support as its own entry in behavioral_supports: the",
    "behavior or need it addresses (behavior), what it involves (description)",
    "and the staff strategies (strategies).",
    "For each outcome, give how often staff must track or document it",
    "(tracking_frequency, e.g. 'each shift', 'daily', 'weekly') and how progress",
    "is measured (measurement), when the plan states them. List physician-ordered",
    "supplies, equipment, diet textures and clinical orders as physician_orders,",
    "each with a category of supply, equipment, diet, clinical or other.",
    "Return ONLY the JSON matching the response schema. Every field is nullable:",
    "use null when the document does not state it. Include per-field confidence",
    "scores between 0 and 1 where you can estimate them. Do not invent values.",
    "Never include any text outside the JSON object.",
  ].join(" ");
}

export function looksValidExtraction(documentType: string, data: unknown): boolean {
  if (typeof data !== "object" || data === null) return false;
  const d = data as Record<string, unknown>;
  if (documentType === "annual_physician_order") {
    return (
      "orders" in d &&
      (Array.isArray(d.orders) || d.orders === null || d.orders === undefined)
    );
  }
  return (
    ("outcomes" in d || "signatures" in d || "individual" in d) &&
    (Array.isArray(d.outcomes) || d.outcomes === null || d.outcomes === undefined)
  );
}

/** Diet/texture orders get their own item kind so activation can update
 * the profile diet field; everything else is a physician order line. */
export function orderItemType(o: Record<string, unknown> | null | undefined): string {
  return String(o?.category ?? "").toLowerCase() === "diet" ? "diet_order" : "physician_order";
}

/** Trimmed non-empty string, else null. */
function text(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t ? t : null;
}

function entries(v: unknown): Array<Record<string, unknown>> {
  return Array.isArray(v)
    ? v.filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)
    : [];
}

/** "No known allergies" and its variants are not allergies (belt and braces
 * behind the prompt rule). */
const NO_ALLERGY = /^(?:none|n\/a|nka|nkda|nkfa|no|denies)\b/i;

/** Behavioral supports: the array shape, or the single-object shape an
 * older deployment (or model) may still return. */
export function behavioralSupportEntries(v: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(v)) return entries(v);
  if (typeof v === "object" && v !== null) return [v as Record<string, unknown>];
  return [];
}

/**
 * Map the structured extraction onto the proposed trackable items the
 * reviewer sees: deadlines (annual review / plan expiry), staff training
 * requirements, protocols that need delegation, physician orders,
 * diagnoses, allergies, medications, providers, behavior supports, ISP
 * goals and missing signatures.
 */
export function toTrackableItems(
  documentType: string,
  data: Record<string, unknown>,
): unknown[] {
  const items: unknown[] = [];
  const push = (
    item_type: string,
    title: string,
    detail: Record<string, unknown>,
    due_date: string | null,
    confidence: unknown,
    alwaysCheck = false,
  ) => {
    const conf =
      typeof confidence === "number" && confidence >= 0 && confidence <= 1
        ? confidence
        : null;
    items.push({
      item_type,
      title,
      detail,
      due_date,
      confidence: conf,
      needs_human_check: alwaysCheck || conf === null || conf < 0.6,
    });
  };

  if (documentType === "annual_physician_order") {
    const orders = data.orders as Array<Record<string, unknown>> | null;
    for (const o of orders ?? []) {
      if (!o?.description) continue;
      push(orderItemType(o), String(o.description).slice(0, 160), o, null, o.confidence);
    }
    const phys = data.physician as Record<string, unknown> | null;
    if (phys && phys.signature_present === false) {
      push(
        "missing_signature",
        `Missing physician signature${phys.name ? ` — ${phys.name}` : ""}`,
        { role: "physician", name: phys.name ?? null, signed: false },
        null,
        phys.confidence,
      );
    }
    if (data.expiry_date) {
      push(
        "deadline",
        "Annual physician order expiry",
        { description: "Physician order expires — schedule renewal." },
        String(data.expiry_date).slice(0, 10),
        null,
      );
    }
    return items;
  }

  // PCSP
  const plan = data.plan as Record<string, unknown> | null;
  if (plan?.annual_review_due_date) {
    push(
      "deadline",
      "PCSP annual review due",
      { description: "Annual review date stated in the PCSP." },
      String(plan.annual_review_due_date).slice(0, 10),
      plan.confidence,
    );
  }
  if (plan?.expiry_date) {
    push(
      "deadline",
      "PCSP plan expiry",
      { description: "Plan expiry date stated in the PCSP." },
      String(plan.expiry_date).slice(0, 10),
      plan.confidence,
    );
  }
  const training = data.staff_training_requirements as
    | Array<Record<string, unknown>>
    | null;
  for (const t of training ?? []) {
    if (!t?.topic) continue;
    push(
      "training_requirement",
      `Staff training: ${String(t.topic).slice(0, 120)}`,
      { topic: t.topic },
      t.due_date ? String(t.due_date).slice(0, 10) : null,
      t.confidence,
    );
  }
  const protocols = data.protocols_referenced as
    | Array<Record<string, unknown>>
    | null;
  for (const p of protocols ?? []) {
    if (!p?.name) continue;
    push(
      "protocol_needs_delegation",
      `Protocol needs delegation: ${String(p.name).slice(0, 120)}`,
      {
        protocol_name: p.name,
        category: p.category ?? null,
        description: `Protocol referenced in the PCSP: ${p.name}.`,
      },
      null,
      p.confidence,
    );
  }
  const orders = data.physician_orders as Array<Record<string, unknown>> | null;
  for (const o of orders ?? []) {
    if (!o?.description) continue;
    push(orderItemType(o), String(o.description).slice(0, 160), o, null, o.confidence);
  }
  // A diet stated in the plan (not as a physician order) is still a diet
  // order the reviewer confirms before it reaches the profile.
  const dietary = data.dietary as Record<string, unknown> | null;
  const hasDietOrder = (orders ?? []).some((o) => orderItemType(o) === "diet_order");
  if (dietary?.description && !hasDietOrder) {
    push(
      "diet_order",
      `Diet: ${String(dietary.description).slice(0, 150)}`,
      { description: dietary.description, category: "diet" },
      null,
      dietary.confidence,
    );
  }

  // Diagnoses — one proposal each.
  for (const d of entries(data.diagnoses)) {
    const name = text(d.name);
    if (!name) continue;
    const code = text(d.icd_code);
    push(
      "diagnosis",
      `Diagnosis: ${name.slice(0, 140)}${code ? ` (${code.slice(0, 16)})` : ""}`,
      { diagnosis: name, icd_code: code, description: code ? `${name} (${code})` : name },
      null,
      d.confidence,
    );
  }
  // Allergies — safety-relevant: a person always confirms each one, whatever
  // the model's confidence.
  for (const a of entries(data.allergies)) {
    const allergen = text(a.allergen);
    if (!allergen || NO_ALLERGY.test(allergen)) continue;
    const reaction = text(a.reaction);
    push(
      "allergy",
      `Allergy: ${allergen.slice(0, 120)}${reaction ? ` — ${reaction.slice(0, 30)}` : ""}`,
      {
        allergen,
        allergy_type: text(a.allergy_type),
        reaction,
        severity: text(a.severity),
        description: reaction ? `${allergen} (${reaction})` : allergen,
      },
      null,
      a.confidence,
      true,
    );
  }
  // Medications — dose/frequency matter, so a person always confirms them.
  for (const m of entries(data.medications)) {
    const name = text(m.name);
    if (!name) continue;
    const dose = text(m.dose);
    const frequency = text(m.frequency);
    const summary = [name, dose, frequency].filter(Boolean).join(" ");
    push(
      "medication",
      `Medication: ${summary.slice(0, 148)}`,
      {
        medication: name,
        dose,
        route: text(m.route),
        frequency,
        purpose: text(m.purpose),
        prescriber: text(m.prescriber),
        description: summary,
      },
      null,
      m.confidence,
      true,
    );
  }
  // Providers on the care team.
  for (const p of entries(data.providers)) {
    const name = text(p.name);
    if (!name) continue;
    const role = text(p.role);
    push(
      "provider",
      `Provider: ${name.slice(0, 100)}${role ? ` — ${role.slice(0, 50)}` : ""}`,
      {
        name,
        role,
        organization: text(p.organization),
        phone: text(p.phone),
        description: [name, role].filter(Boolean).join(" — "),
      },
      null,
      p.confidence,
    );
  }
  // Behavior supports — one proposal each.
  for (const b of behavioralSupportEntries(data.behavioral_supports)) {
    const behavior = text(b.behavior);
    const description = text(b.description);
    const label = behavior ?? description;
    if (!label) continue;
    const strategies = Array.isArray(b.strategies)
      ? b.strategies.filter((s): s is string => typeof s === "string" && s.trim() !== "")
      : null;
    push(
      "behavior_support",
      `Behavior support: ${label.slice(0, 140)}`,
      { behavior, description, strategies },
      null,
      b.confidence,
    );
  }

  // Each outcome becomes a proposed ISP goal (a DRAFT program on activation).
  const outcomes = data.outcomes as Array<Record<string, unknown>> | null;
  for (const o of outcomes ?? []) {
    const title = String(o?.title ?? "").trim();
    if (!title) continue;
    push(
      "isp_goal",
      title.slice(0, 160),
      {
        description: o.description ?? null,
        support_strategies: o.support_strategies ?? null,
        tracking_frequency: o.tracking_frequency ?? null,
        measurement: o.measurement ?? null,
      },
      null,
      o.confidence,
    );
  }
  const sigs = data.signatures as Array<Record<string, unknown>> | null;
  for (const s of sigs ?? []) {
    if (s?.signed === false) {
      push(
        "missing_signature",
        `Missing signature — ${s.role ?? "unknown role"}`,
        { role: s.role ?? null, name: s.name ?? null, signed: false },
        null,
        null,
      );
    }
  }
  return items;
}
