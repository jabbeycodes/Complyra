export const DEFAULT_IDLE_TIMEOUT_MINUTES = 30;
export const MIN_IDLE_TIMEOUT_MINUTES = 5;
export const MAX_IDLE_TIMEOUT_MINUTES = 1440;
export const INACTIVITY_TIMEOUT_MS = DEFAULT_IDLE_TIMEOUT_MINUTES * 60_000;
export const INACTIVITY_WARNING_MS = 60_000;

export function validIdleTimeout(minutes: number | null): boolean {
  return minutes === null || (
    Number.isInteger(minutes) &&
    minutes >= MIN_IDLE_TIMEOUT_MINUTES &&
    minutes <= MAX_IDLE_TIMEOUT_MINUTES
  );
}

export type InactivityPhase = "active" | "warning" | "expired";

export function idleMs(lastActivityMs: number, nowMs: number): number {
  return Math.max(0, nowMs - lastActivityMs);
}

export function inactivityPhase(
  lastActivityMs: number, nowMs: number, timeoutMs = INACTIVITY_TIMEOUT_MS,
): InactivityPhase {
  const remaining = timeUntilLogoffMs(lastActivityMs, nowMs, timeoutMs);
  if (remaining === 0) return "expired";
  if (remaining <= INACTIVITY_WARNING_MS) return "warning";
  return "active";
}

export function timeUntilLogoffMs(
  lastActivityMs: number, nowMs: number, timeoutMs = INACTIVITY_TIMEOUT_MS,
): number {
  return Math.max(0, timeoutMs - idleMs(lastActivityMs, nowMs));
}

export function logoffCountdownSeconds(
  lastActivityMs: number, nowMs: number, timeoutMs = INACTIVITY_TIMEOUT_MS,
): number {
  return Math.ceil(timeUntilLogoffMs(lastActivityMs, nowMs, timeoutMs) / 1000);
}
