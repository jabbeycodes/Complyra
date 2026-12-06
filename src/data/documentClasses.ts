/**
 * Document sensitivity classes for private-file delivery (DOC-LINK-1,
 * simulation Phase 19 angle B).
 *
 * A Supabase signed URL is a bearer credential: anyone holding the link
 * has the file until it expires, signed in or not, from any tenant.
 * Binder wallet files used to be handed out on 3,600-second signed URLs.
 * That is the wrong shape for everything, and a different risk class for
 * identity documents:
 *
 *  - IDENTITY class (Social Security card, driver's license, I-9-class
 *    documents, and forms that bear those numbers when completed) is
 *    NEVER served on a signed URL. It is served only through the
 *    authenticated `binder-document-download` edge function, which
 *    verifies the caller's session and binder read access before
 *    streaming the bytes. A copied link is useless: there is no link.
 *  - Every other private document keeps a signed URL, but the lifetime
 *    is capped at DOCUMENT_SIGNED_URL_SECONDS, minted on click.
 *
 * Classification is by binder item key (the same key space the intake
 * field keys use, e.g. `social_security_document`, `drivers_license`).
 * Keys are normalized (lowercase, underscores → hyphens) before matching,
 * so agency-defined items minted from labels ("Social Security Card" →
 * `social-security-card`) classify the same as built-in ones.
 *
 * The edge function carries a copy of these patterns
 * (supabase/functions/binder-document-download/handler.ts). Both copies
 * are pinned by tests over the same fixture keys; keep them in sync.
 */

/** Maximum lifetime, in seconds, of any signed URL for a private document. */
export const DOCUMENT_SIGNED_URL_SECONDS = 300;

const IDENTITY_KEY_PATTERNS: readonly RegExp[] = [
  // Social Security card / number-bearing documents.
  /social-security/,
  /(^|-)ssn($|-)/,
  /social-security-number/,
  // Driver's license (built-in binder key, intake key, label-minted keys).
  /drivers?-licen[cs]e/,
  // Government / state / photo identification, incl. the intake
  // `identity_document` field.
  /identity/,
  /government-id/,
  /state-id/,
  /photo-id/,
  // I-9 and its acceptable-document family.
  /(^|-)i-?9($|-)/,
  /employment-eligibility/,
  /employment-authorization/,
  /passport/,
  /birth-certificate/,
  // Tax / payroll forms that carry the holder's SSN or full bank
  // account + routing numbers once completed (W-4, direct deposit).
  /(^|-)w-?4($|-)/,
  /direct-deposit/,
];

/**
 * True when a binder item key (or candidate-intake upload field key)
 * names an identity-class document. Deliberately errs toward inclusion:
 * the cost of over-classifying is one authenticated fetch; the cost of
 * under-classifying is a forwardable bearer link to an identity document.
 */
export function isIdentityDocumentKey(rawKey: string): boolean {
  const key = String(rawKey ?? "").toLowerCase().replace(/_/g, "-");
  if (!key) return false;
  return IDENTITY_KEY_PATTERNS.some((pattern) => pattern.test(key));
}
