/**
 * Message drafts that survive a reload (T596 follow-up, 2026-12-21).
 *
 * Drafts used to live in memory only, so a reload dropped half-written
 * replies. They now live in sessionStorage, the narrowest store that
 * outlives a reload:
 *   - it belongs to this one browser tab: closing the tab (or the app)
 *     forgets every draft, and other tabs never see them;
 *   - a draft is keyed by the signed-in person AND the conversation, so a
 *     second person signing in on a shared device reads nothing of the
 *     first person's;
 *   - sending clears that conversation's draft, and signing out (or the
 *     session ending, incl. the idle sign-out) clears every draft at once
 *     (DataProvider calls clearAllMessageDrafts);
 *   - a draft older than DRAFT_MAX_AGE_MS is ignored and dropped, so a tab
 *     left open on a shared phone does not keep text for days.
 * Message text can carry health information, so nothing goes to
 * localStorage, IndexedDB or the server. When sessionStorage is not
 * available (private modes, tests) drafts fall back to memory, exactly as
 * before.
 */

/** Every draft key starts with this, so sign-out can find them all. */
export const DRAFT_KEY_PREFIX = "complyrer.messageDraft:";
/** A draft is kept for at most 12 hours. */
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

type StoredDraft = { text: string; savedAt: number };

const memory = new Map<string, StoredDraft>();

function storage(): Storage | null {
  try {
    const store = typeof window !== "undefined" ? window.sessionStorage : undefined;
    if (!store) return null;
    // Some private modes expose the object but refuse writes.
    const probe = `${DRAFT_KEY_PREFIX}probe`;
    store.setItem(probe, "1");
    store.removeItem(probe);
    return store;
  } catch {
    return null;
  }
}

const draftKey = (userId: string, slot: string) =>
  `${DRAFT_KEY_PREFIX}${encodeURIComponent(userId)}:${encodeURIComponent(slot)}`;

function parse(raw: string | null): StoredDraft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<StoredDraft>;
    return typeof value.text === "string" && typeof value.savedAt === "number"
      ? { text: value.text, savedAt: value.savedAt }
      : null;
  } catch {
    return null;
  }
}

/** The saved draft for this person and slot (a thread id, or "new"). */
export function readMessageDraft(userId: string, slot: string, now = Date.now()): string {
  if (!userId) return "";
  const key = draftKey(userId, slot);
  const store = storage();
  const draft = store ? parse(store.getItem(key)) : memory.get(key) ?? null;
  if (!draft) return "";
  if (now - draft.savedAt > DRAFT_MAX_AGE_MS) {
    if (store) store.removeItem(key);
    else memory.delete(key);
    return "";
  }
  return draft.text;
}

/** Saves (or, when blank, forgets) the draft for this person and slot. */
export function writeMessageDraft(userId: string, slot: string, text: string, now = Date.now()): void {
  if (!userId) return;
  const key = draftKey(userId, slot);
  const store = storage();
  if (!text) {
    if (store) store.removeItem(key);
    memory.delete(key);
    return;
  }
  const value: StoredDraft = { text, savedAt: now };
  if (store) {
    try {
      store.setItem(key, JSON.stringify(value));
      return;
    } catch {
      // Quota full — keep it in memory for this page instead.
    }
  }
  memory.set(key, value);
}

/** Forgets every draft on this device tab (sign-out, session end, tests). */
export function clearAllMessageDrafts(): void {
  memory.clear();
  const store = storage();
  if (!store) return;
  const keys: string[] = [];
  for (let index = 0; index < store.length; index++) {
    const key = store.key(index);
    if (key?.startsWith(DRAFT_KEY_PREFIX)) keys.push(key);
  }
  for (const key of keys) store.removeItem(key);
}
