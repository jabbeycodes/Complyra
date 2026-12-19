import { publicAppOrigin } from "../mobile/native";

export function canResetStaffPassword(roleKey: string, targetRoleKey?: string) {
  return roleKey === "administrator" || (roleKey === "hr" && targetRoleKey !== "administrator");
}

export function passwordResetLink(token: string) {
  const origin = typeof window === "undefined" ? "https://secure.complyrer.com" : publicAppOrigin();
  return new URL(`/#/set-password/${token}`, origin).href;
}

export const RECOVERY_TOKEN_LENGTH = 64;
const RECOVERY_TOKEN = /^[0-9a-f]{64}$/;
const SET_PASSWORD_ROUTE = /^#\/set-password(?:\/(.*))?$/;

/**
 * T495: any `#/set-password…` address, whole or not. A link that lost part
 * of its token (cut off when it was copied or displayed) still belongs to
 * the set-password page, which explains what went wrong. It used to need an
 * exact 64-hex token to match at all, so a cut-short link fell through to
 * the staff Sign in page with no word of explanation. Same rule as
 * familyActivationRoute().
 */
export function setPasswordRoute(hash: string): { token: string; complete: boolean } | undefined {
  const match = SET_PASSWORD_ROUTE.exec(hash);
  if (!match) return undefined;
  let token = match[1] ?? "";
  try {
    token = decodeURIComponent(token);
  } catch {
    // Keep the raw text; it fails the token check below.
  }
  token = token.trim().replace(/\/+$/, "").toLowerCase();
  return { token, complete: RECOVERY_TOKEN.test(token) };
}

export const RESET_LINK_INCOMPLETE =
  "This password link is not complete. Part of it is missing, so it may have been cut off when it was copied. Ask your administrator for a new link, or copy the whole link again.";
export const RESET_LINK_UNAVAILABLE =
  "This password link has expired, was already used, or was replaced by a newer one. Ask your administrator for a new link.";

export function validRecoveryPassword(password: string) {
  return [...password].length >= 8 && new TextEncoder().encode(password).length <= 72;
}
