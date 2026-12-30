/**
 * ACTIVITY-LOG CORRECTNESS (T147 / T148 / T149): the ONE read rule for the
 * Activity log, shared by the hosted and local APIs and by every surface that
 * reads it (the Activity page's latest list and search, and the Manage access
 * dialog's permission history). There is no second store: every reader asks
 * the same audit source through this query shape.
 *
 * T147 root cause: the page showed an entry's action as words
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

import { activityLabelPatterns } from "./activityLabels";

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

/**
 * Every term appears in the action, the title the action is shown under
 * (T810), or the detail (case-insensitive).
 */
export function activityMatchesTerms(
  row: { action: string; detail: string },
  terms: readonly string[],
): boolean {
  const action = row.action.toLowerCase();
  const detail = row.detail.toLowerCase();
  return terms.every(
    (term) =>
      action.includes(term) ||
      detail.includes(term) ||
      activityLabelPatterns(term).some((pattern) =>
        pattern.endsWith("%") ? action.startsWith(pattern.slice(0, -1)) : action === pattern,
      ),
  );
}

/**
 * T535: the Activity entries that never name the Individual they are about.
 * Their detail says "a person" / "one person at house …" on purpose (a
 * discharge, re-admission or move; a person-level staff assignment). Mirrors
 * private.activity_entry_withholds_person (20261220100000).
 */
export const PERSON_WITHHELD_ACTIONS = [
  "individual.discharged",
  "individual.readmitted",
  "individual.transferred",
] as const;

export function activityWithholdsPerson(row: {
  action: string;
  metadata?: Record<string, unknown> | null;
}): boolean {
  if ((PERSON_WITHHELD_ACTIONS as readonly string[]).includes(row.action)) return true;
  const individualId = row.metadata?.individual_id;
  return row.action.startsWith("staff_assignment.") && typeof individualId === "string" && individualId !== "";
}

/**
 * T535: do the search words name a person? True when every word appears in
 * one person's full name (the same word rule as the search). A search that
 * names a person leaves out the entries that withhold a person, so the
 * result list never reads "this name → this discharge" by coincidence of the
 * entry's other words (house, reason, the action itself). Mirrors
 * public.activity_search_names_person (20261220100000).
 */
export function activitySearchNamesPerson(terms: readonly string[], fullNames: Iterable<string>): boolean {
  if (terms.length === 0) return false;
  for (const name of fullNames) {
    const lower = name.toLowerCase();
    if (terms.every((term) => lower.includes(term))) return true;
  }
  return false;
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
