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
