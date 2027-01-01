/**
 * readinessSignal.ts — the in-session "readiness evidence changed" signal
 * (H-18, 2026-12-05).
 *
 * Every write that can move a staff member's readiness verdict — HR
 * verifying or returning a binder document, a wallet upload, an emergency
 * contact, a document acknowledgment, a readiness requirement edit, a
 * certificate add/edit/delete — calls `notifyReadinessChanged()` once it
 * has succeeded. The readiness engine's cache is keyed on the revision,
 * and every readiness surface subscribes to it, so a verification on the
 * Binder Board re-derives the verdict on the Staff list, Team Compliance,
 * My Compliance, the Overview and the scheduling flag in the same session
 * — no reload, no re-login.
 *
 * Plain module state (no React import) so the data stores can notify
 * without depending on the UI layer.
 */

let revision = 0;
const listeners = new Set<() => void>();

/** Monotonic counter; changes every time readiness evidence changes. */
export function readinessRevision(): number {
  return revision;
}

/** Signal that readiness evidence changed (call after a successful write). */
export function notifyReadinessChanged(): void {
  revision += 1;
  for (const listener of [...listeners]) listener();
}

/** Subscribe to readiness changes; returns the unsubscribe function. */
export function subscribeReadiness(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
