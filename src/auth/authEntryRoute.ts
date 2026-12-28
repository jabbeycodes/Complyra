/**
 * The signed-out entry screens. Sign-in is the default; the agency setup
 * form has its own public address, linked from the sign-in screen
 * ("New to ComplyRer? Set up your agency") and from the marketing site.
 */
export const SETUP_HASH = "#/setup";

export type AuthMode = "signin" | "setup";

export function authModeFromHash(hash: string): AuthMode {
  return hash.replace(/\/+$/, "") === SETUP_HASH ? "setup" : "signin";
}
