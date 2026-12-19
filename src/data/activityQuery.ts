/**
 * ACTIVITY-LOG CORRECTNESS (T147 / T148 / T149): the ONE read rule for the
 * Activity log, shared by the hosted and local APIs and by every surface that
 * reads it (the Activity page's latest list and search, and the Manage access
 * dialog's permission history). There is no second store: every reader asks
 * the same audit source through this query shape.
 *
 * T147 root cause: the page shows an entry's action as words
 * ("isp.configuration_edited" -> "isp configuration_edited"), but search ran
 * ONE substring match of the whole typed phrase against the raw dotted action
 * and the detail. "isp configuration" never occurs verbatim in
 * "isp.configuration_edited" (a dot sits between the words) nor in the detail
 * ("...the draft configuration of the ISP data..."), so it returned 0 matches.
 * Search now matches by WORDS: the text is split into words, and every word
 * must appear (as a substring, case-insensitive) in the entry's action or
 * detail. Punctuation in the typed text (dots, underscores, quotes, dashes)
 * only separates words, so the words a reader sees on an entry find it.
 */

/** The unfiltered page shows the newest entries. */
export const ACTIVITY_LATEST_LIMIT = 40;
/** Search returns at most this many matches (newest first). */
export const ACTIVITY_SEARCH_LIMIT = 100;
/** Words beyond this many are ignored (keeps the hosted filter bounded). */
export const ACTIVITY_SEARCH_MAX_TERMS = 8;

/** The audit actions a per-person permission grant / revoke writes. */
export const PERMISSION_CHANGE_ACTIONS = [
  "access.permission_granted",
  "access.permission_revoked",
] as const;

export interface ActivityQuery {
  /** Free text; matched by words (see activitySearchTerms). */
  text?: string;
  /** Only these actions. */
  actions?: readonly string[];
  /** Only entries about this target (audit target_type / target_id). */
  targetType?: string;
  targetId?: string;
  /** Newest first; defaults to ACTIVITY_LATEST_LIMIT. */
  limit?: number;
}

/**
 * The words of a search: lower-cased letter/digit runs, de-duplicated,
 * capped. Every other character separates words, so a term never carries
 * PostgREST filter syntax or LIKE wildcards.
 */
export function activitySearchTerms(text: string): string[] {
  const words = text
    .slice(0, 100)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
  return [...new Set(words)].slice(0, ACTIVITY_SEARCH_MAX_TERMS);
}

/** Every term appears in the action or the detail (case-insensitive). */
export function activityMatchesTerms(
  row: { action: string; detail: string },
  terms: readonly string[],
): boolean {
  const action = row.action.toLowerCase();
  const detail = row.detail.toLowerCase();
  return terms.every((term) => action.includes(term) || detail.includes(term));
}

/** The structural filters (actions / target) of a query. */
export function activityMatchesQuery(
  row: { action: string; detail: string; targetType?: string | null; targetId?: string | null },
  query: ActivityQuery,
  terms: readonly string[],
): boolean {
  if (query.actions && !query.actions.includes(row.action)) return false;
  if (query.targetType !== undefined && row.targetType !== query.targetType) return false;
  if (query.targetId !== undefined && row.targetId !== query.targetId) return false;
  return activityMatchesTerms(row, terms);
}
