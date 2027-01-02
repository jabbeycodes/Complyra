/**
 * readinessExclusions.ts — D63 Not-applicable records for the Individual
 * readiness score (see individualReadiness.ts). Kept dependency-free so the
 * profile model (planStack.ts) can normalize them without an import cycle.
 *
 * An N/A exists only with a recorded reason: refused on save
 * (validateReadinessExclusion) and dropped on read
 * (normalizeReadinessExclusions).
 */

/** A required item marked Not applicable for one Individual, with its reason. */
export interface ReadinessExclusion {
  itemKey: string;
  reason: string;
  recordedBy: string;
  recordedByName: string;
  recordedAt: string;
}

/** Shortest reason accepted for an N/A — a reason must say something. */
export const EXCLUSION_REASON_MIN = 5;

/**
 * Refuse an N/A without a real reason. Used by both backends before any
 * write, so a reasonless N/A can never be stored.
 */
export function validateReadinessExclusion(input: { itemKey: string; reason: string }) {
  if (!input.itemKey.trim()) throw new Error("Choose the required item to mark not applicable.");
  if (input.reason.trim().length < EXCLUSION_REASON_MIN) {
    throw new Error(`Give a reason for marking this not applicable (at least ${EXCLUSION_REASON_MIN} characters).`);
  }
}

/** Parse stored exclusions; anything without an item key or a reason is dropped. */
export function normalizeReadinessExclusions(value: unknown): ReadinessExclusion[] {
  if (!Array.isArray(value)) return [];
  const out: ReadinessExclusion[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Record<string, unknown>;
    const itemKey = typeof row.itemKey === "string" ? row.itemKey.trim() : "";
    const reason = typeof row.reason === "string" ? row.reason.trim() : "";
    if (!itemKey || reason.length < EXCLUSION_REASON_MIN || seen.has(itemKey)) continue;
    seen.add(itemKey);
    out.push({
      itemKey,
      reason,
      recordedBy: typeof row.recordedBy === "string" ? row.recordedBy : "",
      recordedByName: typeof row.recordedByName === "string" ? row.recordedByName : "",
      recordedAt: typeof row.recordedAt === "string" ? row.recordedAt : "",
    });
  }
  return out;
}

/** Add or replace one exclusion (validated); returns the new list. */
export function withReadinessExclusion(
  list: readonly ReadinessExclusion[],
  input: { itemKey: string; reason: string },
  by: { userId: string; name: string },
  at: string = new Date().toISOString(),
): ReadinessExclusion[] {
  validateReadinessExclusion(input);
  const itemKey = input.itemKey.trim();
  return [
    ...list.filter((row) => row.itemKey !== itemKey),
    { itemKey, reason: input.reason.trim(), recordedBy: by.userId, recordedByName: by.name, recordedAt: at },
  ];
}

/** Remove one exclusion; the item counts again. */
export function withoutReadinessExclusion(list: readonly ReadinessExclusion[], itemKey: string): ReadinessExclusion[] {
  return list.filter((row) => row.itemKey !== itemKey);
}
