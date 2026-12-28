/**
 * T495 — staff sign-in lockout (the client-facing half; the sign-in edge
 * function and public.sign_in_* SQL enforce it on the server).
 *
 * Standard: the house kiosk's lockout (20261213200000 / T262) — 5 failed
 * tries lock that account for 15 minutes, and even the right password is
 * refused while it is locked. The repo had a looser account limit for staff
 * sign-in (10 per 15 minutes, 20261201100000); the kiosk standard is the
 * stronger one, so staff sign-in now matches it. The per-network limit
 * (30 per 15 minutes) is unchanged.
 *
 * An administrator (or anyone whose role holds members.unlock_sign_in) can
 * clear a lockout early from the person's Access panel; each unlock is
 * Activity-logged with the actor.
 *
 * KEEP IN STEP with supabase/functions/sign-in/handler.ts (the edge function
 * cannot import app source; handler.test.ts asserts the two agree) and with
 * the SQL constants in 20261218200000_t495_sign_in_lockout.sql.
 */
import { LOGIN_FAILED_MESSAGE } from "./types";

export const SIGN_IN_FAILURE_LIMIT = 5;
export const SIGN_IN_LOCK_MINUTES = 15;
/** Warn once this many tries (or fewer) remain before the lock. */
export const SIGN_IN_WARN_REMAINING = 2;

export const SIGN_IN_LOCKED_MESSAGE =
  "Too many sign-in attempts. Sign-in is paused for 15 minutes. Wait and try again, or ask your administrator to unlock your sign-in or reset your password.";

/** The wrong-password answer, with a plain warning when the lock is close. */
export function signInFailedMessage(remaining: number | null | undefined): string {
  if (typeof remaining !== "number" || remaining > SIGN_IN_WARN_REMAINING || remaining < 1) {
    return LOGIN_FAILED_MESSAGE;
  }
  return `${LOGIN_FAILED_MESSAGE} ${remaining} more ${remaining === 1 ? "try" : "tries"} before sign-in is paused for 15 minutes.`;
}

export interface SignInLockStatus {
  locked: boolean;
  /** When the lock lifts on its own (ISO), or null when not locked. */
  lockedUntil: string | null;
  /** Failed tries inside the current 15-minute window. */
  recentFailures: number;
}

export function canUnlockSignIn(permissions: Record<string, boolean> | undefined) {
  return permissions?.["members.unlock_sign_in"] === true;
}
