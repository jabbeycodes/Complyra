/**
 * T224: names and titles are stored as typed, and some were typed with
 * formatting tags ("<b>Bold</b>"). The app escapes them, which is safe, but
 * the tags then read as part of the name. This drops the tags for display.
 *
 * Only real HTML element names count as tags, so "Weight < 120 lb" and
 * "<name on file>" stay exactly as written. Display only: lookups, records
 * and printables keep the stored value.
 */
const TAG =
  /<\/?(?:a|b|br|code|div|em|font|h[1-6]|i|img|li|mark|ol|p|pre|s|script|small|span|strong|style|sub|sup|u|ul)(?:\s+[a-z-]+\s*=[^<>]*)?\s*\/?>/gi;

export function plainText(value: string): string {
  const text = value.replace(TAG, " ");
  return text === value ? value : text.replace(/\s+/g, " ").trim();
}

/**
 * The two letters an avatar shows: first and last name, one letter for a
 * single name, "?" for none. Tags and punctuation are never a letter, so
 * "Ellis <b>Hart</b>" is EH and three names still fit the circle.
 */
export function initials(name: string): string {
  const letters = plainText(name)
    .split(/\s+/)
    .map((word) => word.match(/[\p{L}\p{N}]/u)?.[0])
    .filter((letter): letter is string => Boolean(letter));
  if (letters.length === 0) return "?";
  return (letters.length === 1 ? letters[0] : letters[0] + letters[letters.length - 1]).toUpperCase();
}

/**
 * Fields that hold a name. Kept exactly as stored: a signature's name, and a
 * certificate's title or file, which a staff member's seal can cover.
 */
const NAME_FIELD = /^(?:name|person|owner|manager)$|(?:Name|Names)$/;
const AS_SIGNED = /^(?:legalName|printedName|signedByName|certName|fileName)$|signatureName$/i;

/**
 * A copy of what a read returned with every name made plain. Free text (a
 * note, a message) is left as written unless `everyField` says the read holds
 * only text the app composed. Unchanged parts keep their identity.
 */
export function plainNames<T>(value: T, everyField = false, isName = false): T {
  if (typeof value === "string") return (everyField || isName ? plainText(value) : value) as T;
  if (Array.isArray(value)) {
    let changed = false;
    const rows = value.map((row) => {
      const next: unknown = plainNames(row, everyField, isName);
      if (next !== row) changed = true;
      return next;
    });
    return (changed ? rows : value) as T;
  }
  // Plain records only: a file, date or map passes through.
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) return value;
  let copy: Record<string, unknown> | null = null;
  for (const [field, held] of Object.entries(value)) {
    if (AS_SIGNED.test(field)) continue;
    const next: unknown = plainNames(held, everyField, NAME_FIELD.test(field));
    if (next !== held) (copy ??= { ...(value as Record<string, unknown>) })[field] = next;
  }
  return (copy ?? value) as T;
}
