export const intakeFields = [
  { key: "name", label: "Full name" },
  { key: "email", label: "Email address", type: "email" },
  { key: "phone", label: "Phone number", type: "tel" },
  { key: "address", label: "Mailing address" },
  { key: "position", label: "Position applied for" },
  { key: "availability", label: "Employment preferences and availability", multiline: true },
  { key: "education", label: "Education history", multiline: true },
  { key: "employment_history", label: "Employment history", multiline: true },
  { key: "emergency_name", label: "Emergency contact name" },
  { key: "emergency_relationship", label: "Emergency contact relationship" },
  { key: "emergency_phone", label: "Emergency contact phone", type: "tel" },
  { key: "emergency_contacts", label: "Additional emergency contacts", multiline: true },
  { key: "references", label: "References", multiline: true },
  { key: "resume", label: "CV or résumé", upload: true },
  { key: "education_certificate", label: "High school or education certificate", upload: true },
  { key: "cpr_certificate", label: "CPR or First Aid certificate", upload: true },
  { key: "l1ma_certificate", label: "L1MA certificate", upload: true },
  { key: "cpi_certificate", label: "CPI certificate", upload: true },
  { key: "pbs_certificate", label: "PBS certificate", upload: true },
  { key: "additional_documents", label: "Additional supporting documents", upload: true, multi: true },
  { key: "i9_documents", label: "Form I-9 documents", postHire: true },
  { key: "identity_document", label: "List B document (photo identity)", upload: true, postHire: true },
  { key: "social_security_document", label: "List C document", upload: true, postHire: true },
  { key: "drivers_license", label: "Driver’s license (only for roles that drive)", upload: true, postHire: true },
  { key: "i9_list_a", label: "List A document", upload: true, postHire: true },
  { key: "other_document", label: "Other agency-required document", upload: true, postHire: true },
  { key: "consent", label: "Agency consent" },
  { key: "declaration", label: "I certify that the information I provided is accurate." },
  { key: "signature", label: "Declaration signature" },
] as const;

export type FieldKey = typeof intakeFields[number]["key"];
export type FieldMode = "required" | "optional" | "hidden";
export type FieldSettings = Partial<Record<FieldKey, FieldMode>>;
export type Answers = Partial<Record<FieldKey, string>>;

/**
 * The token of a candidate link (application packet or document request).
 * Tolerates what mail and chat apps do to a pasted link: upper-cased hex and
 * trailing punctuation or tracking text after the 64 characters. Anything
 * shorter (a truncated copy) is not a token.
 */
export function candidateIntakeToken(hash: string) {
  return /^#\/candidate-intake\/([0-9a-fA-F]{64})(?![0-9a-fA-F])/.exec(hash)?.[1].toLowerCase();
}

/**
 * True for every candidate-link address, valid or not. A truncated or
 * mangled link still belongs to the public candidate page, which explains
 * the dead link, instead of falling through to the staff sign-in page.
 */
export function isCandidateIntakeHash(hash: string) {
  return /^#\/candidate-intake(\/|$)/.test(hash);
}

/** The one dead-end message every candidate link shows when it cannot open. */
export const DEAD_LINK_MESSAGE = "This link has expired, was revoked, or has already been used.";
export const DEAD_LINK_HELP = "Ask the agency that sent it for a new link.";

export interface PublicIntake {
  agency: string;
  followUp: boolean;
  consentText: string | null;
  fields: FieldSettings;
  /** Present on a post-interview candidate's own link: the identity HR recorded. */
  invitedName?: string;
  invitedEmail?: string;
  invitedPosition?: string;
  /** Present on a document-request link: who the documents are for (display only). */
  candidateName?: string;
}

/** The page heading, so both link types name their candidate the same way. */
export function intakeHeading(intake: PublicIntake | null) {
  if (!intake) return "Candidate application";
  if (intake.followUp) return intake.candidateName ? `Documents for ${intake.candidateName}` : `Send documents to ${intake.agency}`;
  return intake.invitedName ? `Application packet for ${intake.invitedName}` : `Apply to ${intake.agency}`;
}

/** Identity fields an invited candidate cannot change, with the value HR recorded. */
export function invitedValues(intake: Pick<PublicIntake, "invitedName" | "invitedEmail" | "invitedPosition">): Partial<Record<FieldKey, string>> {
  if (!intake.invitedName) return {};
  return Object.fromEntries(([["name", intake.invitedName], ["email", intake.invitedEmail], ["position", intake.invitedPosition]] as const)
    .filter(([, value]) => typeof value === "string" && value !== "")) as Partial<Record<FieldKey, string>>;
}

export const INVITED_NOTE = "Your interviewer entered these. Tell the agency if anything is wrong.";

export function fieldLabel(key: string) {
  return intakeFields.find((field) => field.key === key)?.label ?? "Candidate document";
}

export function isUploadField(key: string) {
  return intakeFields.some((field) => field.key === key && "upload" in field);
}

/**
 * Form I-9 is one employee-choice step (8 U.S.C. 1324b: an employer may not
 * say which acceptable documents a person presents). The employee picks one
 * List A document, or one List B plus one List C document; these keys are the
 * upload slots for that choice and are never requested one by one.
 */
export const I9_UPLOAD_KEYS = ["i9_list_a", "identity_document", "social_security_document"] as const satisfies readonly FieldKey[];
export type I9Choice = "list_a" | "list_b_c";
export const i9ChoiceLabels: Record<I9Choice, string> = {
  list_a: "One List A document",
  list_b_c: "One List B document and one List C document",
};
export const I9_CHOICE_COPY = "Federal law lets you choose which acceptable documents to present. Choose one: (a) one List A document (for example, a U.S. Passport or Permanent Resident Card), or (b) one List B document (photo identity, for example a driver’s license or state ID) AND one List C document (for example, a Social Security card or birth certificate). We cannot ask for specific documents.";
export const I9_MISSING_MESSAGE = "Provide either one List A document, or one List B and one List C document.";

/** Documents HR may request after the application: application uploads always, plus the post-hire set once hired. */
export const POST_HIRE_REQUESTABLE = ["i9_documents", "drivers_license", "other_document"] as const satisfies readonly FieldKey[];
export function requestableDocuments(hiredWithCertificates: boolean) {
  return intakeFields.filter((field) => "postHire" in field
    ? hiredWithCertificates && (POST_HIRE_REQUESTABLE as readonly string[]).includes(field.key)
    : "upload" in field);
}

/** Upload headings shared by the public form and the HR review panel. */
export const uploadGroups = [
  { id: "application", heading: "Application documents", keys: ["resume", "education_certificate"] },
  { id: "certificates", heading: "Certificates", keys: ["cpr_certificate", "l1ma_certificate", "cpi_certificate", "pbs_certificate"] },
  { id: "additional", heading: "Additional documents", keys: ["additional_documents"] },
  {
    id: "identity", heading: "Identity & eligibility",
    keys: ["i9_list_a", "identity_document", "drivers_license", "social_security_document", "other_document"],
  },
] as const satisfies readonly { id: string; heading: string; keys: readonly FieldKey[] }[];

// Upload rules. The server (candidate_intake_public) enforces the same limits
// and returns the same messages; these checks only save the applicant a trip.
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_SUBMISSION_BYTES = 30 * 1024 * 1024;
export const MAX_ADDITIONAL_FILES = 10;
export const UPLOAD_ACCEPT = "application/pdf,image/jpeg,image/png,image/heic,.pdf,.jpg,.jpeg,.png,.heic";
export const UPLOAD_RULES = "Upload PDF, JPG, PNG, or HEIC files, up to 10 MB each, 30 MB in total.";
export const uploadMessages = {
  fileSize: "Keep each file at 10 MB or less.",
  totalSize: "Uploads total 30 MB or less.",
  fileType: UPLOAD_RULES,
  fileCount: "Attach between 1 and 10 additional documents.",
} as const;

export type UploadType = "application/pdf" | "image/jpeg" | "image/png" | "image/heic";

const HEIC_BRANDS = ["heic", "heix", "hevc", "mif1", "msf1"];
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** Content type from the file's first bytes, or null when it is not a PDF, JPEG, PNG or HEIC. */
export function detectUploadType(bytes: Uint8Array): UploadType | null {
  const starts = (signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  if (starts([0x25, 0x50, 0x44, 0x46, 0x2d])) return "application/pdf";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  // HEIC: an ISO BMFF "ftyp" box at bytes 4-8 with a HEIF brand at bytes 8-12.
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === "ftyp" && HEIC_BRANDS.includes(ascii(bytes, 8, 12))) return "image/heic";
  return null;
}

export function bytesToBase64(bytes: Uint8Array) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string) {
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

/** The parts of a File the upload helpers read; a browser File satisfies it. */
export interface UploadFile {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** Size checks that need no file contents: 10 MB per file, 30 MB per submission. */
export function checkUploadSizes(files: readonly { size: number }[]) {
  let total = 0;
  for (const file of files) {
    if (file.size > MAX_FILE_BYTES) throw new Error(uploadMessages.fileSize);
    total += file.size;
  }
  if (total > MAX_SUBMISSION_BYTES) throw new Error(uploadMessages.totalSize);
}

/** Reads a file, confirms it is a PDF, JPEG, PNG or HEIC by its bytes, and base64-encodes it. */
export async function readUpload(file: UploadFile) {
  if (file.size > MAX_FILE_BYTES) throw new Error(uploadMessages.fileSize);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectUploadType(bytes);
  if (!type) throw new Error(uploadMessages.fileType);
  return { type, base64: bytesToBase64(bytes) };
}

function isFile(value: unknown): value is UploadFile {
  return typeof value === "object" && value !== null && "arrayBuffer" in value && "size" in value;
}

/**
 * Turns form entries (new FormData(form)) into the answers the public RPC
 * takes. Text fields pass through. Each chosen file is checked and sent as
 * base64 with its original name under `<key>__name`. Files chosen for
 * Additional supporting documents travel together as a base64 JSON manifest
 * of {name, type, data} entries.
 */
export async function collectUploads(entries: Iterable<[string, FormDataEntryValue | UploadFile]>) {
  const answers: Record<string, string> = {};
  const files: [string, UploadFile][] = [];
  for (const [key, value] of entries) {
    if (typeof value === "string") answers[key] = value;
    else if (isFile(value) && value.name && value.size > 0) files.push([key, value]);
  }
  checkUploadSizes(files.map(([, file]) => file));
  const additional = files.filter(([key]) => key === "additional_documents").map(([, file]) => file);
  if (additional.length > MAX_ADDITIONAL_FILES) throw new Error(uploadMessages.fileCount);
  for (const [key, file] of files) {
    if (key === "additional_documents") continue;
    const upload = await readUpload(file);
    answers[key] = upload.base64;
    answers[`${key}__name`] = file.name.slice(0, 200);
  }
  if (additional.length) {
    const manifest = [];
    for (const file of additional) {
      const upload = await readUpload(file);
      manifest.push({ name: file.name.slice(0, 200), type: upload.type, data: upload.base64 });
    }
    answers.additional_documents = bytesToBase64(new TextEncoder().encode(JSON.stringify(manifest)));
  }
  return answers as Answers & Record<string, string>;
}
