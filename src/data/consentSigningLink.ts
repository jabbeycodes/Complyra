// T499: the consent secure-signing link, machine-exact end to end.
//
// The server issues a 256-bit capability as 64 lowercase hex characters
// (send_consent_packet: encode(gen_random_bytes(32),'hex')) and stores only
// its SHA-256. The link carries it in the URL fragment, so it never reaches a
// server log, and the signing page sends no Referer.
//
// The signing page used to need an exact `#/consent-sign/<64 lowercase hex>`
// address to open at all. Anything else — a link cut short when it was copied
// or displayed, a trailing slash added by a mail or chat app, hex shown in
// capitals — fell through to the staff Sign in page with no explanation, and
// the signer had no way to know what went wrong. Same family as T495's
// set-password link (setPasswordRoute in passwordRecovery.ts).

export const CONSENT_TOKEN_LENGTH = 64;
const CONSENT_TOKEN = /^[0-9a-f]{64}$/;
const CONSENT_SIGN_ROUTE = /^#\/consent-sign(?:\/(.*))?$/;

/**
 * Any `#/consent-sign…` address, whole or not. Every one belongs to the
 * signing page, which opens the packet or explains in plain words why it
 * cannot. Harmless copy damage (surrounding spaces, a trailing slash,
 * percent-encoding, capital hex) is undone here; a token that is still not
 * 64 hex characters is reported as incomplete without asking the server.
 */
export function consentSigningRoute(hash: string): { token: string; complete: boolean } | undefined {
  const match = CONSENT_SIGN_ROUTE.exec(hash);
  if (!match) return undefined;
  let token = match[1] ?? "";
  try {
    token = decodeURIComponent(token);
  } catch {
    // Keep the raw text; it fails the token check below.
  }
  token = token.trim().replace(/\/+$/, "").toLowerCase();
  return { token, complete: CONSENT_TOKEN.test(token) };
}

/**
 * The link staff share. Refuses to build one from anything but a whole
 * token, so a broken link is never shown as if it were a working one.
 */
export function consentSigningLink(origin: string, pathname: string, token: string): string {
  if (typeof token !== "string" || !CONSENT_TOKEN.test(token)) {
    throw new Error("Could not create a complete signing link. Try issuing the link again.");
  }
  return `${origin}${pathname}#/consent-sign/${token}`;
}

export const SIGNING_LINK_INCOMPLETE =
  "This signing link is not complete. Part of it is missing, so it may have been cut off when it was copied. Ask the person who sent it to send the whole link again.";
export const SIGNING_LINK_UNAVAILABLE =
  "This signing link is no longer available. It has expired, was already used, or was replaced by a newer link. Ask the person who sent it for a new link.";
export const SIGNING_LINK_OFFLINE =
  "Could not reach ComplyRer to open this packet. Check your internet connection and try again.";
