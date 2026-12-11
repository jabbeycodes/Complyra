/**
 * Rules for the hosted Complyrer operator login (COMPLYRER-MO / platform.owner).
 *
 * The operator can see every agency on the platform, so its password must
 * never be the public demo password that the website prints on its login
 * screen, and never live in the repo. The hosted seed leaves it alone and
 * `npm run seed:repair-operator` sets it from PLATFORM_OWNER_PASSWORD.
 *
 * The local, in-browser workspace (LocalApi) still signs the operator in
 * with the demo password; that data never leaves the browser.
 */
import { DEMO_PASSWORD } from "./types";

export const OPERATOR_PASSWORD_MIN = 16;

/** Why a proposed operator password can't be used, or null when it's fine. */
export function operatorPasswordProblem(password: string | undefined): string | null {
  if (!password) {
    return "Set PLATFORM_OWNER_PASSWORD to the new operator password (keep it in a password manager, not in the repo).";
  }
  if (password !== password.trim()) {
    return "The operator password starts or ends with a space. Remove it.";
  }
  if (password.length < OPERATOR_PASSWORD_MIN) {
    return `Use at least ${OPERATOR_PASSWORD_MIN} characters for the operator password.`;
  }
  if (password.toLowerCase().includes(DEMO_PASSWORD.toLowerCase())) {
    return "The operator password can't contain the public demo password.";
  }
  return null;
}

/**
 * Hosted seeding gives the shared demo password only to fictional demo
 * accounts. Anyone with platform-wide access keeps a private password.
 */
export function getsDemoPassword(profile: { platformAdmin?: boolean }) {
  return !profile.platformAdmin;
}
