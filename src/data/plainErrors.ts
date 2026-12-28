/**
 * Plain-language errors for staff-facing surfaces.
 *
 * The hosted API used to pass PostgREST messages through verbatim, so staff
 * saw text like `new row violates row-level security policy for table
 * "message_threads"` (T2, partner QA 2026-12-06; also HM checklist,
 * simulation pass 16). A message carrying any of these fragments is an
 * internal fault the person cannot act on: show the surface's own wording
 * instead. Deliberate app sentences (validation messages, and RPC refusals
 * we raise ourselves as plain sentences) contain none of these and pass
 * through untouched.
 *
 * First written for the HM weekly checklist (HmWeeklyChecklistPage); shared
 * here so every surface filters the same list.
 */
export const RAW_ERROR_FRAGMENTS = [
  "row-level security",
  "permission denied",
  "violates row-level",
  "violates foreign key",
  "violates check constraint",
  "violates not-null",
  "violates unique constraint",
  "duplicate key",
  "null value in column",
  "pgrst",
  "jwt",
  "relation \"",
  "column \"",
  "function public.",
  "schema cache",
  "syntax error",
  "invalid input syntax",
  "failed to fetch",
  "networkerror",
  "cannot read properties",
  "is not a function",
  "undefined is not",
] as const;

export function isRawErrorText(message: string): boolean {
  const lower = message.toLowerCase();
  return RAW_ERROR_FRAGMENTS.some((fragment) => lower.includes(fragment));
}

/** Human wording for a failure — never raw database or runtime text. */
export function plainErrorMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : "";
  if (!message || isRawErrorText(message)) return fallback;
  return message;
}
