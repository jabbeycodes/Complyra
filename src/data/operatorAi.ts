/**
 * Operator AI setup: the platform's AI connection and each agency's AI
 * extraction switch and model. Credentials never pass through here: the
 * Vertex AI service account, project and region are server secrets.
 */
import { MAX_EXTRACT_CHARS, MAX_IMAGE_PAGES, MAX_UPLOAD_BYTES } from "../features/documents/extractText";
import { DEFAULT_DRAFTING_MODEL, DEFAULT_MONTHLY_AI_CAP_CENTS } from "./aiShiftNoteDraft";

export { DEFAULT_DRAFTING_MODEL, DEFAULT_MONTHLY_AI_CAP_CENTS };

export const DEFAULT_AI_MODEL = "gemini-2.5-flash";

/** Suggested models; any valid Vertex AI model name can be typed. */
export const SUGGESTED_AI_MODELS = ["gemini-2.5-flash", "gemini-2.5-pro"] as const;

/** What the AI reads today. */
export const AI_USES = [
  { name: "PCSP extraction", detail: "Goals, protocols, orders, diet, training and deadlines, proposed for review when a PCSP is added" },
  { name: "Annual physician order extraction", detail: "Medication and treatment lines from an annual physician order, proposed for review" },
  { name: "Shift-note drafting", detail: "A draft progress note and ISP score suggestions from what the DSP said (transcribed on the phone) or typed. Names are replaced before the AI sees the words or the plan; every sentence gets a word check against what was said (same words, numbers, negation, who and when — not a full meaning check); the DSP reads, edits and signs" },
] as const;

/** Limits the app enforces before anything reaches the AI. */
export const AI_LIMITS = {
  maxUploadBytes: MAX_UPLOAD_BYTES,
  maxCharacters: MAX_EXTRACT_CHARS,
  fileTypes: `PDF or Word (.docx). Scanned PDF pages are read as page images, up to ${MAX_IMAGE_PAGES} per document.`,
  textOnly: "Typed text is read in the browser and only that text is sent. Scanned pages are sent as page images under the BAA. The file itself is never sent to the AI.",
} as const;

export interface OperatorPlatformAi {
  defaultModel: string;
  lastCheckAt: string | null;
  lastCheckOk: boolean | null;
  lastCheckModel: string | null;
  lastCheckError: string | null;
  vertexProjectId: string | null;
  vertexLocation: string | null;
  /** Shift-note drafting model (Flash-Lite class). */
  draftingModel: string;
}

export interface OperatorAgencyAi {
  agencyId: string;
  name: string;
  agencyCode: string;
  enabled: boolean;
  /** The agency's own model; null = the platform default. */
  model: string | null;
  effectiveModel: string;
  authorizationConfirmedAt: string | null;
  authorizationConfirmedByName: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
  /** Shift-note drafting (needs `enabled` too). */
  noteDraftingEnabled: boolean;
  monthlyAiCapCents: number;
  /** Metered AI drafting spend this calendar month, micro-dollars. */
  monthSpendMicroUsd: number;
  monthDrafts: number;
  monthDraftsSigned: number;
}

export interface OperatorNoteDraftingInput {
  agencyId: string;
  enabled: boolean;
  monthlyCapCents: number;
}

/** Whole dollars typed by the operator → cents. Throws when out of range. */
export function capCentsFromDollars(text: string): number {
  const value = Number(text.trim().replace(/^\$/, ""));
  if (!Number.isFinite(value) || value < 0 || value > 10000) {
    throw new Error("Enter a monthly cap between $0 and $10,000.");
  }
  return Math.round(value * 100);
}

export interface OperatorAiSetup {
  platform: OperatorPlatformAi;
  agencies: OperatorAgencyAi[];
}

export interface OperatorAgencyAiInput {
  agencyId: string;
  enabled: boolean;
  model: string | null;
  /** Required when AI is being turned on. */
  authorizationConfirmed: boolean;
}

export interface AiConnectionCheck {
  ok: boolean;
  error?: string;
  projectId?: string;
  location?: string;
  model?: string;
}

const MODEL_PATTERN = /^[A-Za-z0-9._@/:-]+$/;

/** A trimmed model name, or null for "use the default". Throws when invalid. */
export function validateAiModel(model: string | null | undefined): string | null {
  const trimmed = (model ?? "").trim();
  if (!trimmed) return null;
  if (trimmed.length > 120 || !MODEL_PATTERN.test(trimmed)) {
    throw new Error("Enter a model name of at most 120 letters, numbers, dots, dashes or slashes.");
  }
  return trimmed;
}

export const AI_CONFIRM_REQUIRED =
  "Confirm the Google Cloud BAA and the agency's authorization before turning AI on.";

type Row = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v : null);

/** Maps the operator_ai_setup() RPC result. */
export function mapOperatorAiSetup(data: unknown): OperatorAiSetup {
  const raw = (data ?? {}) as { platform?: Row; agencies?: Row[] };
  const p = raw.platform ?? {};
  return {
    platform: {
      defaultModel: str(p.default_model) ?? DEFAULT_AI_MODEL,
      lastCheckAt: str(p.last_check_at),
      lastCheckOk: typeof p.last_check_ok === "boolean" ? p.last_check_ok : null,
      lastCheckModel: str(p.last_check_model),
      lastCheckError: str(p.last_check_error),
      vertexProjectId: str(p.vertex_project_id),
      vertexLocation: str(p.vertex_location),
      draftingModel: str(p.drafting_model) ?? DEFAULT_DRAFTING_MODEL,
    },
    agencies: (raw.agencies ?? []).map((a) => ({
      agencyId: String(a.agency_id),
      name: String(a.name ?? ""),
      agencyCode: String(a.agency_code ?? ""),
      enabled: a.enabled === true,
      model: str(a.model),
      effectiveModel: str(a.effective_model) ?? DEFAULT_AI_MODEL,
      authorizationConfirmedAt: str(a.authorization_confirmed_at),
      authorizationConfirmedByName: str(a.authorization_confirmed_by_name),
      updatedAt: str(a.updated_at),
      updatedByName: str(a.updated_by_name),
      noteDraftingEnabled: a.note_drafting_enabled === true,
      monthlyAiCapCents: typeof a.monthly_ai_cap_cents === "number" ? a.monthly_ai_cap_cents : DEFAULT_MONTHLY_AI_CAP_CENTS,
      monthSpendMicroUsd: Number(a.month_spend_microusd ?? 0) || 0,
      monthDrafts: Number(a.month_drafts ?? 0) || 0,
      monthDraftsSigned: Number(a.month_drafts_signed ?? 0) || 0,
    })),
  };
}
