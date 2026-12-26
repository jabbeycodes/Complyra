/**
 * Partner finding (payroll journey 2026-12-21): the app dropped to the
 * sign-in screen mid-task with no word of why. When a session ends on its
 * own (expired, revoked, signed out on the server), the sign-in screen now
 * says so once. A deliberate "Sign out" never shows it.
 *
 * Kept in sessionStorage: it survives the switch to the sign-in screen (and
 * a reload) in this tab only, and is read once.
 */
const KEY = "complyrer.sessionEnded";

export const SESSION_ENDED_NOTICE =
  "You were signed out because your session ended. Sign in again to carry on. Anything you hadn't saved may need to be entered again.";

function storage(): Storage | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function markSessionEnded(): void {
  try {
    storage()?.setItem(KEY, "1");
  } catch {
    // Private mode / storage full: the notice is a courtesy, never a blocker.
  }
}

/** True once after a session ended on its own; clears the mark. */
export function takeSessionEnded(): boolean {
  try {
    const s = storage();
    if (s?.getItem(KEY) !== "1") return false;
    s.removeItem(KEY);
    return true;
  } catch {
    return false;
  }
}

export function clearSessionEnded(): void {
  try {
    storage()?.removeItem(KEY);
  } catch {
    // ignore
  }
}
