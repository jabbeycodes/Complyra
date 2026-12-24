/**
 * Message drafts that survive a reload (T596 follow-up, 2026-12-21).
 *
 * Drafts used to live in memory only, so a reload dropped half-written
 * replies. They now live in sessionStorage, the narrowest store that
 * outlives a reload:
 *   - it belongs to this browser tab: closing the tab (or the app)
 *     forgets every draft. Two caveats, which is why the rules below do
 *     not lean on the store alone: duplicating a tab copies its
 *     sessionStorage into the copy, and a browser's "reopen closed tab" /
 *     session restore can bring it back;
 *   - a draft is keyed by the AGENCY, the signed-in person AND the
 *     conversation (PR #523 review). A second person on a shared device
 *     reads nothing of the first person's, and the same person working in
 *     two agencies never sees one agency's half-written new conversation
 *     in front of the other agency's recipient picker;
 *   - sending clears that conversation's draft, and signing out (or the
 *     session ending, incl. the idle sign-out) clears every draft at once
 *     (DataProvider calls clearAllMessageDrafts);
 *   - a draft older than DRAFT_MAX_AGE_MS is ignored and dropped, so a tab
 *     left open (or restored) on a shared phone does not keep text for days.
 * Message text can carry health information, so nothing goes to
 * localStorage, IndexedDB or the server. When sessionStorage is not
 * available (private modes, tests) drafts fall back to memory, exactly as
 * before.
 */

/** Whose drafts: the signed-in person in one agency (a SessionUser fits). */
export type DraftOwner = { agencyId: string; userId: string };

/** Every draft key starts with this, so sign-out can find them all. */
export const DRAFT_KEY_PREFIX = "complyrer.messageDraft:";
/** A draft is kept for at most 12 hours. */
export const DRAFT_MAX_AGE_MS = 12 * 60 * 60 * 1000;

type StoredDraft = { text: string; savedAt: number };

const memory = new Map<string, StoredDraft>();

// The writability probe runs once per Storage object, not on every
// keystroke (PR #523 review). A different object (tests swapping the
// global) is probed afresh.
let probed: { store: Storage; ok: boolean } | null = null;

function storage(): Storage | null {
  try {
    const store = typeof window !== "undefined" ? window.sessionStorage : undefined;
    if (!store) return null;
    if (probed?.store === store) return probed.ok ? store : null;
    // Some private modes expose the object but refuse writes.
    let ok = true;
    try {
      const probe = `${DRAFT_KEY_PREFIX}probe`;
      store.setItem(probe, "1");
      store.removeItem(probe);
    } catch {
      ok = false;
    }
    probed = { store, ok };
    return ok ? store : null;
  } catch {
    return null;
  }
}

function draftKey(owner: DraftOwner | null | undefined, slot: string): string | null {
  if (!owner?.agencyId || !owner.userId) return null;
  return `${DRAFT_KEY_PREFIX}${encodeURIComponent(owner.agencyId)}:${encodeURIComponent(owner.userId)}:${encodeURIComponent(slot)}`;
}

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

/** The saved draft for this agency + person and slot (a thread id, or "new"). */
export function readMessageDraft(
  owner: DraftOwner | null | undefined,
  slot: string,
  now = Date.now(),
): string {
  const key = draftKey(owner, slot);
  if (!key) return "";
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

/** Saves (or, when blank, forgets) the draft for this agency + person and slot. */
export function writeMessageDraft(
  owner: DraftOwner | null | undefined,
  slot: string,
  text: string,
  now = Date.now(),
): void {
  const key = draftKey(owner, slot);
  if (!key) return;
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
