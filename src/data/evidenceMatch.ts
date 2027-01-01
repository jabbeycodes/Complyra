/**
 * Does a piece of evidence name a requirement?
 *
 * Whole words only, one direction: the evidence must carry every word the
 * requirement asks for. A combined requirement ("CPR & First Aid") is met by
 * a record naming both parts, and "med" is never met by "Medical waste".
 * Names are typed by people, so this reads common spellings of the same
 * credential alike; it does not guess beyond that.
 */
const SAME_CREDENTIAL: [RegExp, string][] = [
  [/\blevel (?:1|i|one) med(?:ication)? aide\b/g, "l1ma"],
  [/\bcrisis prevention(?: institute| intervention)?\b/g, "cpi"],
  [/\bpositive behaviou?r(?:al)? supports?\b/g, "pbs"],
  [/\bcardiopulmonary resuscitation\b/g, "cpr"],
  [/\bdrivers? licen[sc]e\b/g, "driverslicense"],
  [/\backnowledgement\b/g, "acknowledgment"],
];

/** Words that say what kind of record it is, not which requirement. */
const RECORD_WORDS = new Set([
  "and", "or", "the", "of", "certification", "certificate", "certified", "training", "course", "card", "current",
]);

function words(text: string): string[] {
  let plain = text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  for (const [pattern, name] of SAME_CREDENTIAL) plain = plain.replace(pattern, name);
  return plain.split(" ").filter(Boolean);
}

export function evidenceNames(requirement: string, evidence: string): boolean {
  const all = words(requirement);
  const specific = all.filter((word) => !RECORD_WORDS.has(word));
  const want = specific.length > 0 ? specific : all;
  const have = new Set(words(evidence));
  return want.length > 0 && want.every((word) => have.has(word));
}

/** The old contains-match. Only used to point a person at a near miss. */
export function looselyNames(requirement: string, evidence: string): boolean {
  const want = requirement.toLowerCase().trim();
  const have = evidence.toLowerCase().trim();
  return want.length > 0 && have.length > 0 && (have.includes(want) || want.includes(have));
}
