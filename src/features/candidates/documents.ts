import { renewalFromIssue } from "../../data/certificates";
import { i9ChoiceLabels, intakeFields, isUploadField, type FieldKey, type I9Choice } from "./intake";

/** Detail-view categories for a candidate's documents. */
export const documentCategories = [
  { id: "application", heading: "Application documents", keys: ["resume", "education_certificate"], sensitive: false },
  {
    id: "certifications", heading: "Certifications",
    keys: ["cpr_certificate", "l1ma_certificate", "cpi_certificate", "pbs_certificate"], sensitive: false,
  },
  {
    id: "identity", heading: "Identity & eligibility",
    keys: ["i9_list_a", "identity_document", "drivers_license", "social_security_document", "other_document"],
    sensitive: true,
  },
  { id: "additional", heading: "Additional documents", keys: ["additional_documents"], sensitive: false },
] as const satisfies readonly { id: string; heading: string; keys: readonly FieldKey[]; sensitive: boolean }[];

/** Documents only certificates.manage holders may see or download. */
export const sensitiveDocumentKeys: readonly FieldKey[] = documentCategories
  .filter((category) => category.sensitive).flatMap((category) => category.keys);

// Form I-9 alternatives: one List A document, or one List B identity
// document (government ID or driver's license) together with one List C
// document. Which documents is the employee's choice (8 U.S.C. 1324b).
const LIST_A = "i9_list_a";
const LIST_B = ["identity_document", "drivers_license"] as const;
const LIST_C = "social_security_document";
/** The request key for the I-9 step, and keys from before it that stand for the same requirement. */
const I9_REQUEST_KEYS = new Set(["i9_documents", LIST_A, "identity_document", LIST_C]);

export const IDENTITY_REQUIREMENT_KEY = "i9_documents";
export const IDENTITY_REQUIREMENT_LABEL = "Form I-9 documents (one List A, or one List B and one List C)";

export function identityEligibilitySatisfied(documents: Iterable<string>) {
  const have = new Set(documents);
  return have.has(LIST_A) || (LIST_B.some((key) => have.has(key)) && have.has(LIST_C));
}

export type RequestedModes = Partial<Record<string, string>>;
export interface MissingRequirement {
  key: string;
  label: string;
}

/**
 * Required documents with nothing stored, in form order.
 *
 * Requirements come from the application link's configuration and from every
 * document request HR has made since (requested_documents). A required
 * "i9_documents" step is met by List A alone, or by a List B document
 * (identity document or driver's license) together with a List C document,
 * and is reported as one item when unmet. A driver's license requested on its
 * own is a driving-role requirement, separate from the I-9 step, and is
 * reported by name.
 */
export function missingRequirements(input: {
  fields?: RequestedModes | null;
  requested?: RequestedModes | null;
  documents: readonly string[];
}): MissingRequirement[] {
  const have = new Set(input.documents);
  const required = new Set<string>();
  for (const modes of [input.fields, input.requested]) {
    for (const [key, mode] of Object.entries(modes ?? {})) {
      if (mode !== "required") continue;
      if (I9_REQUEST_KEYS.has(key)) required.add(IDENTITY_REQUIREMENT_KEY);
      else if (isUploadField(key)) required.add(key);
    }
  }
  const missing: MissingRequirement[] = [];
  for (const field of intakeFields) {
    if (!required.has(field.key)) continue;
    if (field.key === IDENTITY_REQUIREMENT_KEY) {
      if (!identityEligibilitySatisfied(have)) {
        missing.push({ key: IDENTITY_REQUIREMENT_KEY, label: IDENTITY_REQUIREMENT_LABEL });
      }
      continue;
    }
    if (!have.has(field.key)) missing.push({ key: field.key, label: field.label });
  }
  return missing;
}

/** How HR reads the employee's recorded I-9 choice. */
export function i9ChoiceSummary(choice: string | null | undefined) {
  return choice && choice in i9ChoiceLabels ? i9ChoiceLabels[choice as I9Choice] : choice ?? "";
}

// ── Carry-over into the employee record ──────────────────────────────────

/**
 * Renewal semantics for the four intake certifications, mapped to the
 * platform's certificate kinds (CERTIFICATE_KINDS in src/data/certificates):
 * CPR/First Aid renews every 2 years (DMH training catalog, biennial);
 * L1MA needs its update training every 2 years; PBS and CPI keep the expiry
 * printed on the candidate's certificate, with no assumed cycle.
 */
export type CertificateRenewal = { kind: "years"; years: number } | { kind: "printed" };

export type FilingTarget =
  | { kind: "binder"; itemKey: string }
  | { kind: "certificate"; certName: string; binderItemKey: string; renewal: CertificateRenewal }
  | { kind: "profile" };

/**
 * Where an activated employee's candidate document belongs. Résumé and
 * education go to their New Hire Binder items. Certificates need issue and
 * renewal dates the candidate never gave, so they are only filed when the
 * binder holds a plain document item for them. Identity & eligibility and
 * additional documents never leave the encrypted candidate profile.
 */
export function filingTarget(key: string): FilingTarget {
  switch (key) {
    case "resume": return { kind: "binder", itemKey: "resume" };
    case "education_certificate": return { kind: "binder", itemKey: "education-record" };
    case "cpr_certificate":
      return { kind: "certificate", certName: "CPR", binderItemKey: "cpr-first-aid", renewal: { kind: "years", years: 2 } };
    case "l1ma_certificate":
      return { kind: "certificate", certName: "L1MA", binderItemKey: "l1ma", renewal: { kind: "years", years: 2 } };
    case "cpi_certificate":
      return { kind: "certificate", certName: "CPI", binderItemKey: "cpi-pbs", renewal: { kind: "printed" } };
    case "pbs_certificate":
      return { kind: "certificate", certName: "PBS", binderItemKey: "cpi-pbs", renewal: { kind: "printed" } };
    default: return { kind: "profile" };
  }
}

/** Suggested renewal date (ISO) from an issue date, or null when the certificate's printed expiry governs. */
export function suggestedRenewalDate(issuedOn: string, renewal: CertificateRenewal): string | null {
  return renewal.kind === "years" ? renewalFromIssue(issuedOn, renewal.years) : null;
}

export type FilingStatus = "filed" | "profile" | "needs_details";
export const filingStatusLabels: Record<FilingStatus, string> = {
  filed: "Filed",
  profile: "In profile",
  needs_details: "Needs certificate details",
};

/** Filing status for one stored document, given what the employee record already holds. */
export function filingStatus(key: string, record: {
  binderItemsWithFiles: ReadonlySet<string>;
  certificateNames: readonly string[];
}): FilingStatus {
  const target = filingTarget(key);
  if (target.kind === "binder") return record.binderItemsWithFiles.has(target.itemKey) ? "filed" : "profile";
  if (target.kind === "certificate") {
    const onFile = record.binderItemsWithFiles.has(target.binderItemKey)
      || record.certificateNames.some((name) => new RegExp(`\\b${target.certName}\\b`, "i").test(name));
    return onFile ? "filed" : "needs_details";
  }
  return "profile";
}

/**
 * Binder items to fill automatically: a document item that exists in the
 * employee's binder, has no file yet, and has a matching stored upload.
 */
export function autoFilePlan(input: {
  documents: readonly string[];
  binderDocumentItems: ReadonlySet<string>;
  binderItemsWithFiles: ReadonlySet<string>;
}): { key: FieldKey; itemKey: string }[] {
  const plan: { key: FieldKey; itemKey: string }[] = [];
  const claimed = new Set<string>();
  for (const field of intakeFields) {
    if (!input.documents.includes(field.key)) continue;
    const target = filingTarget(field.key);
    const itemKey = target.kind === "binder" ? target.itemKey : target.kind === "certificate" ? target.binderItemKey : null;
    if (!itemKey || claimed.has(itemKey) || !input.binderDocumentItems.has(itemKey)
      || input.binderItemsWithFiles.has(itemKey)) continue;
    claimed.add(itemKey);
    plan.push({ key: field.key, itemKey });
  }
  return plan;
}

export function fileExtension(contentType: string | null | undefined) {
  return contentType === "image/jpeg" ? "jpg" : contentType === "image/png" ? "png"
    : contentType === "image/heic" ? "heic" : "pdf";
}

// ── Candidate records before submission ─────────────────────────────────

/**
 * Where a post-interview candidate record stands before its packet is in.
 * Mirrors the `pipeline` value candidate_intake_manage('list') derives; null
 * once submitted (the application status governs from there).
 */
export type PipelineState = "interview_passed" | "link_sent" | "packet_in_progress";
export const pipelineLabels: Record<PipelineState, string> = {
  interview_passed: "Interview passed",
  link_sent: "Link sent",
  packet_in_progress: "Packet in progress",
};

export interface PipelineFields {
  submitted_at: string | null;
  link_sent_at?: string | null;
  opened_at?: string | null;
}

export function candidatePipeline(row: PipelineFields): PipelineState | null {
  if (row.submitted_at) return null;
  if (!row.link_sent_at) return "interview_passed";
  return row.opened_at ? "packet_in_progress" : "link_sent";
}

/** What the record row's chip says: the pipeline stage, unless the issued link is dead. */
export type RecordState = PipelineState | "expired" | "revoked";
export const recordStateLabels: Record<RecordState, string> = {
  ...pipelineLabels,
  expired: "Application link expired",
  revoked: "Application link revoked",
};

export function candidateRecordState(row: PipelineFields & { revoked_at: string | null; expires_at: string }, now = Date.now()): RecordState | null {
  const pipeline = candidatePipeline(row);
  return pipeline && withLinkState(pipeline, row, now);
}

/** A sent link that was revoked or ran out says so instead of its stage. */
function withLinkState(
  pipeline: PipelineState, row: { revoked_at?: string | null; expires_at?: string | null }, now: number,
): RecordState {
  if (pipeline === "interview_passed") return pipeline;
  if (row.revoked_at) return "revoked";
  if (row.expires_at && Date.parse(row.expires_at) <= now) return "expired";
  return pipeline;
}

// ── One status per row (T676) ───────────────────────────────────────────

export const applicationStatusLabels = {
  submitted: "Application Submitted",
  review: "Under Review",
  additional_info: "Additional Information Required",
  hired: "Approved / Hired",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
export type ApplicationStatus = keyof typeof applicationStatusLabels;

/**
 * T676: the one status of a row in the candidate list. The summary, the
 * filter chips and the cards all read it through candidateStage, so a
 * revoked link can no longer be counted as "Link sent" beside a card that
 * says it was revoked. A document request is counted under Document requests,
 * and its card names its own link (T809), so no card carries the words of a
 * filter it is not counted in. Every row has exactly one stage, so the counts add
 * up to the number of records. How far a hired person's onboarding has got
 * is a separate fact, counted over the Employee onboarding list only.
 */
export type CandidateStage = RecordState | ApplicationStatus | "document_request";
export const candidateStageLabels: Record<CandidateStage, string> = {
  ...recordStateLabels,
  ...applicationStatusLabels,
  document_request: "Document requests",
};
export const candidateStages = Object.keys(candidateStageLabels) as CandidateStage[];

export interface StageFields {
  status: string | null;
  pipeline?: PipelineState | null;
  follow_up?: boolean;
  submitted_at?: string | null;
  opened_at?: string | null;
  revoked_at?: string | null;
  expires_at?: string | null;
}

export function candidateStage(row: StageFields, now = Date.now()): CandidateStage {
  if (row.follow_up) return "document_request";
  if (row.status && row.status in applicationStatusLabels) return row.status as ApplicationStatus;
  if (row.submitted_at) return "submitted";
  // Links from before candidate records carry no pipeline: they were sent when made.
  return withLinkState(row.pipeline ?? (row.opened_at ? "packet_in_progress" : "link_sent"), row, now);
}

export function candidateStageCounts(rows: readonly StageFields[], now = Date.now()): Record<CandidateStage, number> {
  const counts = Object.fromEntries(candidateStages.map((stage) => [stage, 0])) as Record<CandidateStage, number>;
  for (const row of rows) counts[candidateStage(row, now)] += 1;
  return counts;
}

// ── HR list search and filters ──────────────────────────────────────────

export interface SearchableRow extends StageFields {
  candidate_name: string | null;
  position: string | null;
  email?: string | null;
  invited_name?: string | null;
  invited_email?: string | null;
  invited_position?: string | null;
}

/**
 * Search (every typed word must match name, position or email, including the
 * invited identity of a record that has not submitted yet) and one filter: the
 * row's stage, the same one the counts and the cards show.
 */
export function filterCandidateRows<T extends SearchableRow>(
  rows: readonly T[], query: string, stage: CandidateStage | "all", now = Date.now(),
) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter((row) => {
    if (stage !== "all" && candidateStage(row, now) !== stage) return false;
    if (!words.length) return true;
    const haystack = [row.candidate_name, row.position, row.email, row.invited_name, row.invited_position, row.invited_email]
      .filter(Boolean).join(" ").toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}
