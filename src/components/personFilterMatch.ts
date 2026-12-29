/**
 * Matching and ordering rules for the person filter (PersonFilter.tsx).
 * Pure functions, so the rules are pinned by unit tests and any surface
 * that filters by person ranks names the same way.
 *
 * The matching rule is forgiving on purpose — a manager typing on a
 * phone between tasks should find the person on the first try:
 *   0  the full name starts with the query          "ale"   → Alex Morgan
 *   1  any word starts with the query               "mor"   → Alex Morgan
 *   2  the query appears anywhere in the name       "organ" → Alex Morgan
 *   3  the query is the person's initials           "am"    → Alex Morgan
 *   4  the query's letters appear in order, from
 *      the start of a word                          "axmrg" → Alex Morgan
 *   5  a near-miss of a word's start (one typo, two
 *      for queries of seven letters or more)        "mrogan", "jordna"
 * Case, accents and extra spaces never matter. A lower score ranks first;
 * null means no match. Initials and subsequence matches need at least two
 * letters and typo matches four, so a short query never floods the list.
 */

export type FilterPerson = {
  id: string;
  name: string;
  /** Secondary line under the name (home, role). */
  detail?: string | null;
};

export function normalizeName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSubsequence(needle: string, haystack: string): boolean {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (haystack[j] === needle[i]) i += 1;
  }
  return i === needle.length;
}

/** In-order letters, anchored at the start of one of the name's words. */
function isAnchoredSubsequence(needle: string, words: string[]): boolean {
  return words.some(
    (word, at) =>
      word[0] === needle[0] && isSubsequence(needle, words.slice(at).join("")),
  );
}

/** Optimal-string-alignment distance (Levenshtein plus adjacent swaps). */
export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[rows - 1][cols - 1];
}

export function matchScore(name: string, query: string): number | null {
  const q = normalizeName(query);
  if (!q) return 0;
  const n = normalizeName(name);
  if (n.startsWith(q)) return 0;
  const words = n.split(" ");
  if (words.some((w) => w.startsWith(q))) return 1;
  if (n.includes(q)) return 2;
  const compactQuery = q.replace(/ /g, "");
  if (compactQuery.length >= 2 && words.map((w) => w[0]).join("").startsWith(compactQuery)) {
    return 3;
  }
  if (compactQuery.length >= 2 && isAnchoredSubsequence(compactQuery, words)) return 4;
  if (compactQuery.length >= 4) {
    const allowed = compactQuery.length >= 7 ? 2 : 1;
    const near = words.some((w) =>
      [-1, 0, 1].some((delta) => {
        const len = compactQuery.length + delta;
        return len > 0 && len <= w.length && editDistance(compactQuery, w.slice(0, len)) <= allowed;
      }),
    );
    if (near) return 5;
  }
  return null;
}

const byName = (a: FilterPerson, b: FilterPerson) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

/** People matching the query, best match first, then A–Z. */
export function searchPeople(people: FilterPerson[], query: string): FilterPerson[] {
  return people
    .map((person) => ({ person, score: matchScore(person.name, query) }))
    .filter((row): row is { person: FilterPerson; score: number } => row.score !== null)
    .sort((a, b) => a.score - b.score || byName(a.person, b.person))
    .map((row) => row.person);
}

export function alphabetical(people: FilterPerson[]): FilterPerson[] {
  return [...people].sort(byName);
}

/**
 * The people to pin above the A–Z list: the ones with the most rows in
 * the data the surface is showing (for the schedule, shifts this week),
 * ties broken by the earliest row, then by name. People with no rows
 * are never pinned.
 */
export function frequentPeople(
  rows: { personId: string | null | undefined; at: string }[],
  limit = 3,
): string[] {
  const tally = new Map<string, { count: number; first: string }>();
  for (const row of rows) {
    if (!row.personId) continue;
    const seen = tally.get(row.personId);
    if (seen) {
      seen.count += 1;
      if (row.at < seen.first) seen.first = row.at;
    } else {
      tally.set(row.personId, { count: 1, first: row.at });
    }
  }
  return [...tally.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].first.localeCompare(b[1].first) || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([id]) => id);
}
