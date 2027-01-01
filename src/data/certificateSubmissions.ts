/**
 * Staff-sent certificates (2026-12-24): the rules shared by the Employee Hub
 * upload form, HR's review queue and both APIs. The database holds the same
 * rules in 20261224150000_staff_certificate_submissions.sql.
 *
 * A submission changes no record. Approving one writes the existing
 * certificate record (staff_certificates), which every readiness, binder,
 * reminder and score surface already reads.
 *
 * Reading a file only suggests values for a person to check. It never saves.
 * Course hours printed on a certificate are not read, stored or shown (D55).
 */
import { isIdentityDocumentKey } from "./documentClasses";
import { evidenceNames } from "./evidenceMatch";
import type { HrReadinessRequirement } from "./hr";
import { binderKeyMatches, type DerivedBinder } from "./newHireBinder";
import type { StaffCertificate } from "./types";
import { validateCertificateFile } from "./certificates";

export type CertificateSubmissionStatus = "pending" | "approved" | "rejected";

export interface CertificateSubmission {
  id: string;
  agencyId: string;
  userId: string;
  staffName: string;
  status: CertificateSubmissionStatus;
  certName: string;
  requirementId: string | null;
  /** What the staff member picked it for, in the words they saw. */
  typeLabel: string | null;
  issuedOn: string;
  expiresOn: string | null;
  issuer: string | null;
  filePath: string;
  fileName: string;
  fileSha256: string;
  sameFileAsOther: boolean;
  submittedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionReason: string | null;
  certificateId: string | null;
}

export interface SubmitCertificateInput {
  file: File;
  certName: string;
  requirementId: string | null;
  typeLabel: string | null;
  issuedOn: string;
  /** Null when none is printed and the agency has no renewal rule: HR sets it. */
  expiresOn: string | null;
  issuer: string | null;
}

export type DecideCertificateInput =
  | { submissionId: string; approve: false; reason: string }
  | {
      submissionId: string;
      approve: true;
      certName: string;
      issuedOn: string;
      expiresOn: string;
      issuer: string | null;
      requirementId: string | null;
      /** The certificate on record this one renews; null adds a new record. */
      replaceCertificateId: string | null;
    };

export interface CertificateFile {
  bytes: Uint8Array;
  contentType: string;
  fileName: string;
}

export const CERTIFICATE_STATUS_LABELS: Record<CertificateSubmissionStatus, string> = {
  pending: "Waiting for HR",
  approved: "Approved",
  rejected: "Not approved",
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
function isDay(value: string | null | undefined): value is string {
  if (!value || !ISO_DAY.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function addDaysToDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/* ------------------------------ what it is for ---------------------------- */

export interface CertificateTypeOption {
  /** "requirement:<id>" or "binder:<key>"; the same ids readiness items use. */
  id: string;
  label: string;
  requirementId: string | null;
  /** Names a record may carry to count for this item. */
  matchKeys: string[];
  /** The agency's renewal rule, when it has one. */
  dueEveryDays: number | null;
}

/**
 * What a certificate can be sent for: the person's own certificate and
 * training requirements, then binder certificate items not already covered.
 * Driver's licenses and other identity documents are left out: those copies
 * belong in the New Hire Binder's protected file (DOC-LINK-1).
 */
export function certificateTypeOptions(
  requirements: HrReadinessRequirement[],
  binder: DerivedBinder | null,
): CertificateTypeOption[] {
  const identity = (text: string) => isIdentityDocumentKey(text.toLowerCase().replace(/['’]/g, "").replace(/[^a-z0-9]+/g, "-"));
  const options = requirements
    .filter((r) => (r.kind === "certificate" || r.kind === "training") && !identity(r.key) && !identity(r.label))
    .map((r) => ({
      id: `requirement:${r.id}`, label: r.label, requirementId: r.id, matchKeys: [r.key], dueEveryDays: r.dueEveryDays, kind: r.kind,
    }));
  const binderItems = (binder?.sections ?? []).flatMap((section) => section.items)
    .filter(({ item }) => item.kind === "certificate" && !identity(item.key) && !identity(item.label))
    .filter(({ item }) => !options.some((o) => o.kind === "certificate" && binderKeyMatches(item.matchKeys, o.matchKeys[0])))
    .map(({ item }) => ({
      id: `binder:${item.key}`, label: item.label, requirementId: null, matchKeys: item.matchKeys, dueEveryDays: null,
    }));
  return [...options.map(({ kind: _kind, ...option }) => option), ...binderItems];
}

/** The option a readiness row ("My Compliance") stands for. */
export function optionForReadinessItem(
  options: CertificateTypeOption[],
  item: { source: "requirement" | "binder"; requirement: { id: string } },
): CertificateTypeOption | null {
  const id = item.source === "binder" ? item.requirement.id : `requirement:${item.requirement.id}`;
  return options.find((o) => o.id === id) ?? null;
}

/** The first option whose own name the course title carries. */
export function suggestOption(options: CertificateTypeOption[], title: string): CertificateTypeOption | null {
  return options.find((o) => binderKeyMatches(o.matchKeys, title)) ?? null;
}

/**
 * The record's name. A course title that already names what it is for is kept
 * as printed; otherwise the item's own name goes first, so every reader that
 * matches by name finds it ("CPR & First Aid — Heartsaver Adult").
 */
export function certificateRecordName(option: CertificateTypeOption | null, title: string): string {
  const name = title.trim().replace(/\s+/g, " ");
  if (!option || !name || binderKeyMatches(option.matchKeys, name)) return name;
  const label = binderKeyMatches(option.matchKeys, option.label) ? option.label : option.matchKeys[0] ?? option.label;
  return `${label} — ${name}`.slice(0, 200);
}

/** Expiry from the agency's own rule; null when it has none. */
export function ruleExpiry(option: Pick<CertificateTypeOption, "dueEveryDays"> | null, issuedOn: string): string | null {
  return option?.dueEveryDays && isDay(issuedOn) ? addDaysToDay(issuedOn, option.dueEveryDays) : null;
}

export function renewalRuleText(days: number): string {
  if (days % 365 === 0 || days === 730 || days === 1095) {
    const years = Math.round(days / 365);
    return years === 1 ? "every year" : `every ${years} years`;
  }
  return `every ${days} days`;
}

/* ----------------------------- reading the file --------------------------- */

export interface CertificateReading {
  personName: string | null;
  title: string | null;
  issuedOn: string | null;
  expiresOn: string | null;
  issuer: string | null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DATE = String.raw`(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{4}|\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4})`;

/** US-style dates only: month first. Anything unclear reads as null. */
export function readCertificateDate(text: string): string | null {
  const raw = text.trim().toLowerCase();
  let y = 0, m = 0, d = 0;
  let hit = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(raw);
  if (hit) [m, d, y] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw))) [y, m, d] = [Number(hit[1]), Number(hit[2]), Number(hit[3])];
  else if ((hit = /^([a-z]{3})[a-z]*\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(raw))) {
    [y, m, d] = [Number(hit[3]), MONTHS.indexOf(hit[1]) + 1, Number(hit[2])];
  } else return null;
  const iso = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return isDay(iso) ? iso : null;
}

function firstMatch(text: string, patterns: RegExp[]): string | null {
  for (const pattern of patterns) {
    const value = pattern.exec(text)?.[1]?.trim().replace(/^[\s:,-]+|[\s:,-]+$/g, "");
    if (value && value.length <= 200) return value;
  }
  return null;
}

/** Suggested values from a certificate's own text. Unsure means null. */
export function readCertificateText(source: string): CertificateReading {
  const text = source.replace(/\s+/g, " ").trim();
  const date = (patterns: RegExp[]) => {
    const value = firstMatch(text, patterns);
    return value ? readCertificateDate(value) : null;
  };
  const re = (body: string) => new RegExp(body, "i");
  return {
    personName: firstMatch(text, [
      re(String.raw`(?:certif(?:y|ies) that|awarded to|presented to|issued to)\s*:?\s*(.{3,80}?)\s+(?:has|have|for|successfully|completed|on)\b`),
      re(String.raw`certificate of (?:completion|achievement|training)\s+(.{3,80}?)\s+(?:has|have)\s+(?:successfully\s+)?completed`),
    ]),
    title: firstMatch(text, [
      re(String.raw`(?:completed|completion of)\s+(?:the\s+)?(?:(?:following\s+)?(?:online\s+)?(?:course|training|class|program)\s*:?\s+)?(.{3,200}?)\s+(?:(?:was completed |completed )?on|dated)\s+${DATE}`),
      re(String.raw`(?:course|class|training)(?: name| title)?\s*:\s*(.{3,200}?)\s+(?:date|completed|completion|issued|expir|instructor|provider|on ${DATE})`),
    ]),
    issuedOn: date([
      re(String.raw`(?:completed on|completion date|date completed|date of completion|issue date|date issued|issued on|issued)\s*:?\s*(${DATE})`),
      re(String.raw`completed\b.{0,260}?\s(?:on|dated)\s+(${DATE})`),
    ]),
    expiresOn: date([
      re(String.raw`(?:expir(?:es|ation|y)(?: date)?(?: on)?|valid (?:through|until|thru)|renew(?:al)?(?: date| by)|recommended renewal(?: date)?)\s*:?\s*(${DATE})`),
    ]),
    issuer: firstMatch(text, [
      re(String.raw`(?:issued by|provided by|training provider|provider|training center)\s*:\s*(.{3,80}?)(?=\s+(?:date|instructor|course|expir|issue|certificate|signature|completed)\b|$)`),
    ]),
  };
}

/**
 * Does the name printed on the certificate look like someone else's? The first
 * and last name must both appear; middle names, order and case do not matter.
 * No printed name is not a mismatch.
 */
export function certificateNameDiffers(printed: string | null, staffName: string): boolean {
  if (!printed) return false;
  const words = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/['’]/g, "").split(/[^\p{L}]+/u).filter(Boolean);
  const have = new Set(words(printed));
  const want = words(staffName);
  if (want.length === 0) return false;
  return !have.has(want[0]) || !have.has(want[want.length - 1]);
}

/* ------------------------------- validation ------------------------------- */

export const ALREADY_SENT = "You already sent this certificate.";
export const ALREADY_ON_RECORD = "This certificate is already on your record.";
export const OWN_CERTIFICATE = "Someone else has to review your own certificate.";

/** The field a problem belongs to, so the form can point at it. */
export type CertificateField = "file" | "certName" | "issuedOn" | "expiresOn" | "reason";
export class CertificateFieldError extends Error {
  constructor(readonly field: CertificateField, message: string) {
    super(message);
    this.name = "CertificateFieldError";
  }
}

function checkDates(issuedOn: string, expiresOn: string | null, today: string) {
  if (!isDay(issuedOn)) throw new CertificateFieldError("issuedOn", "Enter the date it was completed.");
  if (issuedOn > today) throw new CertificateFieldError("issuedOn", "The completion date cannot be in the future.");
  if (expiresOn === null) return;
  if (!isDay(expiresOn)) throw new CertificateFieldError("expiresOn", "Enter a full expiry date, or leave it blank.");
  if (expiresOn < issuedOn) throw new CertificateFieldError("expiresOn", "The expiry date cannot be before the completion date.");
  if (expiresOn < today) throw new CertificateFieldError("expiresOn", "This certificate has already expired. Send the renewed one.");
}

export function validateSubmission(input: Omit<SubmitCertificateInput, "file"> & { file: File | null }, today: string): void {
  if (!input.file) throw new CertificateFieldError("file", "Choose your certificate file.");
  try {
    validateCertificateFile(input.file);
  } catch (error) {
    throw new CertificateFieldError("file", (error as Error).message);
  }
  if (input.file.size === 0) throw new CertificateFieldError("file", "That file is empty. Choose it again.");
  const name = input.certName.trim();
  if (!name || name.length > 200) throw new CertificateFieldError("certName", "Enter the name on the certificate.");
  checkDates(input.issuedOn, input.expiresOn, today);
}

export function validateDecision(input: DecideCertificateInput, today: string): void {
  if (!input.approve) {
    const reason = input.reason.trim();
    if (!reason || reason.length > 500) {
      throw new CertificateFieldError("reason", "Say why, so the staff member knows what to fix.");
    }
    return;
  }
  const name = input.certName.trim();
  if (!name || name.length > 200) throw new CertificateFieldError("certName", "Enter the certificate name.");
  if (!input.expiresOn) throw new CertificateFieldError("expiresOn", "Enter the date it expires or is due again.");
  checkDates(input.issuedOn, input.expiresOn, today);
}

export async function fileSha256(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Storage-safe name that keeps the extension the bucket serves by. */
export function submissionPath(agencyId: string, userId: string, id: string, fileName: string): string {
  const safe = fileName.replace(/[^\w.-]+/g, "_").slice(-100) || "certificate.pdf";
  return `agency/${agencyId}/submissions/${userId}/${id}/${safe}`;
}
export function isSubmissionPath(path: string | null): boolean {
  return /^agency\/[^/]+\/submissions\//.test(path ?? "");
}

/* --------------------------------- renewal -------------------------------- */

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The certificate on record this submission renews: the same requirement, the
 * same name, or a record that names the same thing. The latest one wins. HR
 * sees the suggestion and can add a separate record instead.
 */
export function certificateToRenew(
  records: StaffCertificate[],
  submission: Pick<CertificateSubmission, "certName" | "issuedOn">,
  requirement: Pick<HrReadinessRequirement, "id" | "key"> | null,
): StaffCertificate | null {
  const matches = records.filter((cert) => cert.issuedOn <= submission.issuedOn && (
    sameName(cert.certName, submission.certName)
    || (requirement !== null && (cert.requirementId === requirement.id
      || evidenceNames(requirement.key, cert.certName)))));
  return matches.sort((a, b) => b.expiresOn.localeCompare(a.expiresOn))[0] ?? null;
}
