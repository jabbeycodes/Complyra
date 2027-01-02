/**
 * T785: what a filed document is, and when it expires.
 *
 * "Add document" took any PDF but sent no title and no kind, so both stores
 * filed every one of them as "Name · PCSP 2026": a consent form opened under a
 * care plan's title. A document is now filed only as what the person says it
 * is. Both stores use these rules.
 */
import { isoDay } from "./planPlacement";
import type { DocumentKind, DocumentRecord, DocumentVersion, UploadDocumentInput } from "./types";

/** The kinds a person picks from in "Add document". */
export const FILED_DOCUMENT_KINDS: readonly { value: DocumentKind; label: string }[] = [
  { value: "pcsp", label: "Person-centered plan (PCSP)" },
  { value: "isp", label: "Individual support plan (ISP)" },
  { value: "policy", label: "Policy" },
  { value: "other", label: "Consent form or other document" },
];

const CARE_PLAN_TITLE = /\bPCSP\b|person[\s-]*cent(?:er|re)ed/i;

/** The title and kind a document is filed under, or an error saying what is missing. */
export function filedDocumentAs(
  input: Pick<UploadDocumentInput, "kind" | "title">,
  fullName: string,
): { title: string; kind: DocumentKind } {
  const title = input.title?.trim() ?? "";
  if (input.kind === "pcsp") return { title: title || `${fullName} · PCSP 2026`, kind: "pcsp" };
  if (!title) throw new Error("Name this document, so it is not mistaken for another one.");
  if (CARE_PLAN_TITLE.test(title)) {
    throw new Error("This name says it is a PCSP. Choose PCSP as the kind of document, or use another name.");
  }
  return { title, kind: input.kind };
}

/** A title is one document's history: a different kind of document cannot join it. */
export function assertSameKind(existing: Pick<DocumentRecord, "title" | "kind">, kind: string): void {
  if (existing.kind !== kind) {
    throw new Error(`Another kind of document is already named “${existing.title}”. Give this one its own name.`);
  }
}

export function assertExpiryAfterStart(effectiveOn: string, expiresOn: string | null | undefined): void {
  if (expiresOn && expiresOn < effectiveOn) throw new Error("The expiry date is before the effective date. Check both dates.");
}

/** The kinds public.document_kind has. The app's finer kinds are kept in the title. */
export function hostedDocumentKind(kind: DocumentKind): "pcsp" | "isp" | "policy" | "other" {
  return kind === "pcsp" || kind === "isp" || kind === "policy" ? kind : "other";
}

const PLAN_WORDS = /\bPCSP\b|person[\s-]*cent(?:er|re)ed|\b(?:individual(?:i[sz]ed)?|support|service|care)\s+(?:(?:support|service|care)\s+)?plan\b/i;
/** A form says what it is at the top. */
const HEADING_CHARS = 300;
/** Other names a plan's own title page uses. Forms mention these too, so they count only when they come first. */
const PLAN_TITLES = /\bISP\b|\bplan\s+of\s+(?:care|services?)\b|\bhabilitation\s+plan\b/i;
/** PDFs print the hyphen in "Person-Centered" as any of several dashes. */
const DASHES = /[\p{Pd}\u00ad]/gu;
const OTHER_HEADINGS: readonly [RegExp, string][] = [
  [/\bconsent\b|\bauthori[sz]ation\b|\brelease of information\b/i, "a consent form"],
  [/\bphysician(?:['’]?s)?\s+orders?\b/i, "physician orders"],
  [/\bpolicy\b/i, "a policy"],
];

/**
 * A plain warning when a document titled as a PCSP opens with another form's
 * heading and never mentions a plan. Null when it reads as a plan or cannot be
 * judged (a scan has no text), so a real plan is never questioned on a guess.
 */
export function planContentWarning(
  document: { kind?: DocumentKind; name: string },
  openingText: string,
): string | null {
  if (document.kind !== "pcsp" && !CARE_PLAN_TITLE.test(document.name)) return null;
  const text = openingText.replace(DASHES, "-");
  if (PLAN_WORDS.test(text)) return null;
  const heading = text.slice(0, HEADING_CHARS);
  const other = OTHER_HEADINGS.find(([words]) => words.test(heading));
  const planAt = heading.search(PLAN_TITLES);
  const looksLike = other && (planAt < 0 || heading.search(other[0]) < planAt) ? other[1] : null;
  return looksLike
    ? `Check this file: it reads like ${looksLike}, not a person-centered plan (PCSP).`
    : null;
}

export interface DocumentExpiry {
  expires: string | null;
  /** "chart": the version has no date of its own; this is the chart's plan end date. */
  expiresFrom?: "document" | "chart";
}

/**
 * When a document version expires: its own recorded date, or, for the current
 * PCSP only, the plan end date on the person's chart. Never a guess.
 */
export function planExpiry(
  version: Pick<DocumentVersion, "status" | "effectiveOn" | "expiresOn">,
  kind: DocumentKind,
  cover: { implementationEnd?: string } | null | undefined,
): DocumentExpiry {
  if (version.expiresOn) return { expires: version.expiresOn, expiresFrom: "document" };
  const end = kind === "pcsp" && version.status === "active" ? isoDay(cover?.implementationEnd) : "";
  return end && end >= version.effectiveOn ? { expires: end, expiresFrom: "chart" } : { expires: null };
}
