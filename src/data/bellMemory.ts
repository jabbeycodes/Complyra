/**
 * T622: the last unread count the bell settled on, shown until the next
 * page's first read lands, so the badge never goes blank while the
 * workspace or a conversation loads. A bare number per agency + person; no
 * notice text. It is kept on the device (it was per tab, so a link opened
 * in a fresh tab still started blank) and cleared when the session ends.
 * PR #523 review: keyed by agency as well as person, so the same person in
 * a second agency never sees the first agency's count.
 */
const BELL_COUNT_KEY = "complyrer.bellUnread:";

function bellKey(agencyId: string | undefined, userId: string | undefined): string | null {
  if (!agencyId || !userId) return null;
  return `${BELL_COUNT_KEY}${encodeURIComponent(agencyId)}:${encodeURIComponent(userId)}`;
}

export function rememberedUnread(
  agencyId: string | undefined,
  userId: string | undefined,
): number | null {
  const key = bellKey(agencyId, userId);
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
  } catch {
    return null;
  }
}

export function rememberUnread(
  agencyId: string | undefined,
  userId: string | undefined,
  count: number,
): void {
  const key = bellKey(agencyId, userId);
  if (!key) return;
  try {
    window.localStorage.setItem(key, String(Math.max(0, Math.floor(count))));
  } catch {
    // Storage unavailable: the badge simply waits for the read, as before.
  }
}

/** Forgets the remembered count (a first read that failed). */
export function forgetUnread(agencyId: string | undefined, userId: string | undefined): void {
  const key = bellKey(agencyId, userId);
  if (!key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Nothing stored, nothing to forget.
  }
}

/** Forgets every remembered count on this device (the session ended). */
export function clearRememberedUnread(): void {
  try {
    const keys = Array.from({ length: window.localStorage.length }, (_, i) => window.localStorage.key(i));
    for (const key of keys) if (key?.startsWith(BELL_COUNT_KEY)) window.localStorage.removeItem(key);
  } catch {
    // Nothing stored, nothing to forget.
  }
}
