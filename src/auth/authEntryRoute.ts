/**
 * The signed-out entry screens. Sign-in is the default; the agency setup
 * form has its own public address so the marketing site can link to it
 * (it is no longer offered from the sign-in screen).
 */
export const SETUP_HASH = "#/setup";

export type AuthMode = "signin" | "setup";

export function authModeFromHash(hash: string): AuthMode {
  return hash.replace(/\/+$/, "") === SETUP_HASH ? "setup" : "signin";
}
