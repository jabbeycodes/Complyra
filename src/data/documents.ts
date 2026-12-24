/**
 * PCSP document-extraction pipeline — shared types + pure validation.
 *
 * When an administrator or PM uploads a PCSP (or annual physician order),
 * the `extract-pcsp` edge function calls Gemini with a strict response
 * schema, records the structured result in `document_extractions`, and
 * proposes one `document_trackable_items` row per deadline / training
 * requirement / protocol / order / missing signature. A PM/RN then
 * reviews, edits, approves (nothing becomes tracked before approval), and
 * activates each item. Activating a `protocol_needs_delegation` item hands
 * off into the delegation system: a delegation template is ensured,
 * activated for the site, assigned to the individual, and a training draft
 * enters the draft -> review -> approve -> publish loop.
 *
 * validateExtraction() is the shared shape gate: used by tests and the
 * client before anything is trusted. It never throws — it returns
 * { ok: true, value } or { ok: false, errors }.
 */
import { DIGITAL_RECORD_MARK } from "../delegation/delegation";

export const DOCUMENT_DIGITAL_MARK = DIGITAL_RECORD_MARK;

/**
 * One page of a document as the browser read it (see
 * src/features/documents/extractText.ts): a typed page's text, a scanned
 * page's bounded JPEG image, or a blank / unreadable marker.
 */
export type ExtractionPage =
  | { page: number; kind: "text"; text: string }
  | {
      page: number;
      kind: "image";
      mimeType: "image/jpeg";
      dataBase64: string;
      byteLength: number;
      width: number;
      height: number;
    }
  /** Rendered, but nothing on it (a blank separator page). */
  | { page: number; kind: "blank" }
  /** No text layer, and it could not be rendered as an image. */
  | { page: number; kind: "unreadable" };

/** extract-pcsp's `document_pages` wire shape, in page order. */
export function toDocumentPagesPayload(pages: ExtractionPage[]): Array<Record<string, unknown>> {
  return pages.map((p) => {
    switch (p.kind) {
      case "text":
        return { page: p.page, kind: "text", text: p.text };
      case "image":
        return { page: p.page, kind: "image", mime_type: p.mimeType, data: p.dataBase64 };
      default:
        return { page: p.page, kind: p.kind };
    }
  });
}

export const DOCUMENT_TYPES = ["pcsp", "annual_physician_order"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const DOCUMENT_STATUSES = [
  "uploaded",
  "extracting",
  "extracted",
  "in_review",
  "approved",
  "activated",
  "rejected",
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const TRACKABLE_ITEM_TYPES = [
  "deadline",
  "training_requirement",
  "protocol_needs_delegation",
  "physician_order",
  "missing_signature",
  "other",
  "isp_goal",
  "diet_order",
  "diagnosis",
  "allergy",
  "medication",
  "provider",
  "behavior_support",
] as const;
export type TrackableItemType = (typeof TRACKABLE_ITEM_TYPES)[number];

export const TRACKABLE_ITEM_STATUSES = [
  "proposed",
  "edited",
  "approved",
  "activated",
  "removed",
] as const;
export type TrackableItemStatus = (typeof TRACKABLE_ITEM_STATUSES)[number];

/** PCSP extraction schema v1 — mirrors the Gemini responseSchema in
 * supabase/functions/extract-pcsp/index.ts. Every field is nullable. */
export interface PcspIndividual {
  full_name: string | null;
  date_of_birth: string | null;
  medicaid_id: string | null;
  confidence?: number | null;
}

export interface PcspPlan {
  effective_date: string | null;
  expiry_date: string | null;
  annual_review_due_date: string | null;
  confidence?: number | null;
}

export interface PcspOutcome {
  title: string | null;
  description: string | null;
  support_strategies?: string[] | null;
  /** How often staff track it ("each shift", "daily", "weekly"). */
  tracking_frequency?: string | null;
  /** How progress is measured. */
  measurement?: string | null;
  confidence?: number | null;
}

export interface PcspProtocol {
  name: string | null;
  category: string | null;
  confidence?: number | null;
}

export interface PcspTrainingRequirement {
  topic: string | null;
  due_date: string | null;
  confidence?: number | null;
}

export interface PcspPhysicianOrder {
  description: string | null;
  category?: PhysicianOrderCategory | null;
  frequency?: string | null;
  quantity?: string | null;
  date: string | null;
  confidence?: number | null;
}

export interface PcspDiagnosis {
  name: string | null;
  icd_code?: string | null;
  confidence?: number | null;
}

export interface PcspAllergy {
  allergen: string | null;
  allergy_type?: "medication" | "food" | "environmental" | "other" | null;
  reaction?: string | null;
  severity?: string | null;
  confidence?: number | null;
}

export interface PcspMedication {
  name: string | null;
  dose?: string | null;
  route?: string | null;
  frequency?: string | null;
  purpose?: string | null;
  prescriber?: string | null;
  confidence?: number | null;
}

export interface PcspProvider {
  name: string | null;
  role?: string | null;
  organization?: string | null;
  phone?: string | null;
  confidence?: number | null;
}

export interface PcspBehavioralSupport {
  behavior?: string | null;
  description: string | null;
  strategies?: string[] | null;
  confidence?: number | null;
}

export interface PcspSignature {
  role: string | null;
  name: string | null;
  signed: boolean | null;
  date: string | null;
}

export interface PcspExtraction {
  individual?: PcspIndividual | null;
  plan?: PcspPlan | null;
  outcomes?: PcspOutcome[] | null;
  protocols_referenced?: PcspProtocol[] | null;
  diagnoses?: PcspDiagnosis[] | null;
  allergies?: PcspAllergy[] | null;
  medications?: PcspMedication[] | null;
  providers?: PcspProvider[] | null;
  dietary?: { description: string | null; confidence?: number | null } | null;
  /** One entry per support. Extractions recorded before the array shape
   *  hold a single `{ description }` object. */
  behavioral_supports?:
    | PcspBehavioralSupport[]
    | { description: string | null; confidence?: number | null }
    | null;
  staff_training_requirements?: PcspTrainingRequirement[] | null;
  physician_orders?: PcspPhysicianOrder[] | null;
  signatures?: PcspSignature[] | null;
}

/** Annual physician order schema (minimal) — mirrors the edge function. */
export interface AnnualPhysicianOrderExtraction {
  individual?: PcspIndividual | null;
  order_date?: string | null;
  expiry_date?: string | null;
  orders?: {
    description: string | null;
    category?: PhysicianOrderCategory | null;
    quantity?: string | null;
    frequency: string | null;
    confidence?: number | null;
  }[] | null;
  physician?: { name: string | null; signature_present: boolean | null; confidence?: number | null } | null;
}

export interface DocumentUpload {
  id: string;
  agencyId: string;
  individualId: string;
  siteId: string;
  documentType: DocumentType;
  originalFilename: string;
  mimeType: string;
  storagePath: string;
  uploadedBy: string | null;
  uploadedAt: string;
  status: DocumentStatus;
}

export interface TrackableItem {
  id: string;
  agencyId: string;
  extractionId: string;
  itemType: TrackableItemType;
  title: string;
  detail: Record<string, unknown>;
  dueDate: string | null;
  confidence: number | null;
  needsHumanCheck: boolean;
  status: TrackableItemStatus;
}

/** The status machine for trackable items. Anything outside "approved" is
 * NOT tracked — this is the client-side mirror of the SQL gate in
 * approve_extraction() / activate_trackable_item(). */
const TRACKABLE_TRANSITIONS: Record<TrackableItemStatus, TrackableItemStatus[]> = {
  proposed: ["edited", "approved", "removed"],
  edited: ["edited", "approved", "removed"],
  approved: ["activated", "removed"],
  activated: ["removed"],
  removed: [],
};

export function canTransitionTrackableItem(
  from: TrackableItemStatus,
  to: TrackableItemStatus,
): boolean {
  return TRACKABLE_TRANSITIONS[from]?.includes(to) ?? false;
}

/** Upload lifecycle transitions (client-side mirror of the SQL RPCs). */
const UPLOAD_TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  uploaded: ["extracting", "rejected"],
  extracting: ["extracted", "rejected"],
  extracted: ["in_review", "approved", "rejected"],
  in_review: ["approved", "rejected"],
  approved: ["activated"],
  activated: [],
  rejected: [],
};

export function canTransitionUpload(from: DocumentStatus, to: DocumentStatus): boolean {
  return UPLOAD_TRANSITIONS[from]?.includes(to) ?? false;
}

/** True once the item counts as "tracked" (visible to line staff). */
export function isTracked(status: TrackableItemStatus): boolean {
  return status === "activated";
}

// ---------------------------------------------------------------------------
// validateExtraction — pure structural gate for AI output
// ---------------------------------------------------------------------------

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  value: PcspExtraction | AnnualPhysicianOrderExtraction | null;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function checkConfidence(v: unknown, path: string, errors: string[]): void {
  if (v === null || v === undefined) return;
  if (typeof v !== "number" || Number.isNaN(v) || v < 0 || v > 1) {
    errors.push(`${path}.confidence must be a number between 0 and 1 when present`);
  }
}

function checkNullableString(v: unknown, path: string, errors: string[]): void {
  if (v === null || v === undefined) return;
  if (typeof v !== "string") errors.push(`${path} must be a string or null`);
}

function validatePcsp(data: Record<string, unknown>, errors: string[]): PcspExtraction {
  if (data.individual !== undefined && data.individual !== null) {
    if (!isObject(data.individual)) {
      errors.push("individual must be an object or null");
    } else {
      const i = data.individual;
      checkNullableString(i.full_name, "individual.full_name", errors);
      checkNullableString(i.date_of_birth, "individual.date_of_birth", errors);
      checkNullableString(i.medicaid_id, "individual.medicaid_id", errors);
      checkConfidence(i.confidence, "individual", errors);
    }
  }
  if (data.plan !== undefined && data.plan !== null) {
    if (!isObject(data.plan)) {
      errors.push("plan must be an object or null");
    } else {
      const p = data.plan;
      checkNullableString(p.effective_date, "plan.effective_date", errors);
      checkNullableString(p.expiry_date, "plan.expiry_date", errors);
      checkNullableString(p.annual_review_due_date, "plan.annual_review_due_date", errors);
      checkConfidence(p.confidence, "plan", errors);
    }
  }
  const arrayKeys = [
    "outcomes",
    "protocols_referenced",
    "staff_training_requirements",
    "physician_orders",
    "signatures",
    "diagnoses",
    "allergies",
    "medications",
    "providers",
  ];
  // Behavioral supports: one entry per support (current schema), or the
  // single object older extractions recorded.
  if (Array.isArray(data.behavioral_supports)) arrayKeys.push("behavioral_supports");
  for (const key of arrayKeys) {
    const v = data[key];
    if (v === undefined || v === null) continue;
    if (!Array.isArray(v)) {
      errors.push(`${key} must be an array or null`);
      continue;
    }
    v.forEach((entry, idx) => {
      if (!isObject(entry)) {
        errors.push(`${key}[${idx}] must be an object`);
        return;
      }
      for (const [k, val] of Object.entries(entry)) {
        if (k === "confidence") {
          checkConfidence(val, `${key}[${idx}]`, errors);
        } else if (k === "signed" || k === "signature_present") {
          if (val !== null && val !== undefined && typeof val !== "boolean") {
            errors.push(`${key}[${idx}].${k} must be a boolean or null`);
          }
        } else if (k === "support_strategies" || k === "strategies") {
          if (val !== null && val !== undefined) {
            if (!Array.isArray(val) || val.some((s) => typeof s !== "string")) {
              errors.push(`${key}[${idx}].${k} must be an array of strings or null`);
            }
          }
        } else {
          checkNullableString(val, `${key}[${idx}].${k}`, errors);
        }
      }
    });
  }
  for (const key of ["dietary", "behavioral_supports"]) {
    const v = data[key];
    if (v === undefined || v === null || (key === "behavioral_supports" && Array.isArray(v))) continue;
    if (!isObject(v)) {
      errors.push(`${key} must be an object or null`);
      continue;
    }
    checkNullableString(v.description, `${key}.description`, errors);
    checkConfidence(v.confidence, key, errors);
  }
  // Ignore unknown top-level keys (forward-compat with schema v2+).
  return data as PcspExtraction;
}

function validateApo(
  data: Record<string, unknown>,
  errors: string[],
): AnnualPhysicianOrderExtraction {
  if (data.individual !== undefined && data.individual !== null) {
    if (!isObject(data.individual)) {
      errors.push("individual must be an object or null");
    } else {
      checkNullableString(data.individual.full_name, "individual.full_name", errors);
      checkConfidence(data.individual.confidence, "individual", errors);
    }
  }
  checkNullableString(data.order_date, "order_date", errors);
  checkNullableString(data.expiry_date, "expiry_date", errors);
  if (data.orders !== undefined && data.orders !== null) {
    if (!Array.isArray(data.orders)) {
      errors.push("orders must be an array or null");
    } else {
      data.orders.forEach((o, idx) => {
        if (!isObject(o)) {
          errors.push(`orders[${idx}] must be an object`);
          return;
        }
        checkNullableString(o.description, `orders[${idx}].description`, errors);
        checkNullableString(o.frequency, `orders[${idx}].frequency`, errors);
        checkConfidence(o.confidence, `orders[${idx}]`, errors);
      });
    }
  }
  if (data.physician !== undefined && data.physician !== null) {
    if (!isObject(data.physician)) {
      errors.push("physician must be an object or null");
    } else {
      checkNullableString(data.physician.name, "physician.name", errors);
      const sp = data.physician.signature_present;
      if (sp !== null && sp !== undefined && typeof sp !== "boolean") {
        errors.push("physician.signature_present must be a boolean or null");
      }
      checkConfidence(data.physician.confidence, "physician", errors);
    }
  }
  return data as AnnualPhysicianOrderExtraction;
}

/**
 * Validate raw AI output against the v1 schema. Returns errors (not
 * exceptions) so a malformed model response fails safely: the caller can
 * route to the fallback extraction with needs_human_check instead of
 * crashing.
 */
export function validateExtraction(
  documentType: DocumentType | string,
  input: unknown,
): ValidationResult {
  const errors: string[] = [];
  if (documentType !== "pcsp" && documentType !== "annual_physician_order") {
    return { ok: false, errors: [`unknown document type: ${String(documentType)}`], value: null };
  }
  if (!isObject(input)) {
    return { ok: false, errors: ["extraction must be a JSON object"], value: null };
  }
  const value =
    documentType === "pcsp"
      ? validatePcsp(input, errors)
      : validateApo(input, errors);
  if (errors.length > 0) {
    return { ok: false, errors, value: null };
  }
  return { ok: true, errors: [], value };
}

// ---------------------------------------------------------------------------
// Standing physician order list (individual_physician_orders)
// ---------------------------------------------------------------------------

export const PHYSICIAN_ORDER_CATEGORIES = [
  "supply",
  "equipment",
  "diet",
  "clinical",
  "other",
] as const;
export type PhysicianOrderCategory = (typeof PHYSICIAN_ORDER_CATEGORIES)[number];

export const PHYSICIAN_ORDER_CATEGORY_LABELS: Record<PhysicianOrderCategory, string> = {
  supply: "Supplies",
  equipment: "Equipment",
  diet: "Diet",
  clinical: "Clinical",
  other: "Other",
};

/** Lenient read of a category the AI or a reviewer wrote. */
export function normalizeOrderCategory(value: unknown): PhysicianOrderCategory {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "supplies") return "supply";
  if (v === "dme") return "equipment";
  return (PHYSICIAN_ORDER_CATEGORIES as readonly string[]).includes(v)
    ? (v as PhysicianOrderCategory)
    : "other";
}

export interface PhysicianOrderLine {
  id: string;
  agencyId: string;
  individualId: string;
  category: PhysicianOrderCategory;
  description: string;
  frequency: string | null;
  quantity: string | null;
  source: "pcsp" | "annual_order" | "manual";
  sourceItemId: string | null;
  adaptiveEquipmentId: string | null;
  status: "active" | "discontinued";
  lastSignedOn: string | null;
  discontinuedOn: string | null;
  discontinuedReason: string | null;
  createdAt: string;
}

export interface AddPhysicianOrderInput {
  individualId: string;
  category: PhysicianOrderCategory;
  description: string;
  frequency?: string | null;
  quantity?: string | null;
}
