/**
 * T596 — the reply and first-message boxes never lose what was typed.
 *
 * Two ways text went missing:
 *   1. The boxes used maxLength, so a long paste was cut at 4,000
 *      characters without a word. Now nothing is cut: a counter appears as
 *      the limit nears, and over the limit Send waits with "Too long by N
 *      characters" until the text is shortened.
 *   2. Leaving a conversation (‹ Conversations on a phone, another thread
 *      on desktop, a tap on the bell) dropped the reply draft, and on
 *      desktop the draft followed you into the next thread. Drafts are now
 *      kept per person and per conversation for this app session.
 *
 * Drafts live in memory only (never localStorage/sessionStorage): message
 * text can carry health information, so nothing is written to the
 * device, and a reload or sign-out clears it.
 */
import { MESSAGE_BODY_MAX } from "../../data/messaging";

/** The counter shows once this few characters remain. */
export const COMPOSER_COUNTER_FROM = 200;

export type ComposerLength = {
  /** Plain words for the line under the box, or null when nothing to say. */
  label: string | null;
  /** True when the text is over the limit (Send waits). */
  over: boolean;
};

export function composerLength(text: string, max = MESSAGE_BODY_MAX): ComposerLength {
  const length = (text ?? "").length;
  if (length > max) {
    const extra = length - max;
    return {
      label: `Too long by ${extra.toLocaleString("en-US")} character${extra === 1 ? "" : "s"}. Shorten it to send. Nothing has been cut.`,
      over: true,
    };
  }
  const left = max - length;
  if (left <= COMPOSER_COUNTER_FROM) {
    return { label: `${left.toLocaleString("en-US")} character${left === 1 ? "" : "s"} left`, over: false };
  }
  return { label: null, over: false };
}

/** Non-blank and within the limit. */
export function canSendText(text: string, max = MESSAGE_BODY_MAX): boolean {
  const value = text ?? "";
  return value.trim().length > 0 && value.length <= max;
}

const drafts = new Map<string, string>();
const draftKey = (userId: string, slot: string) => `${userId}\u0000${slot}`;

/** The saved draft for this person and slot (a thread id, or "new"). */
export function readDraft(userId: string, slot: string): string {
  return drafts.get(draftKey(userId, slot)) ?? "";
}

/** Saves (or, when blank, forgets) the draft for this person and slot. */
export function writeDraft(userId: string, slot: string, text: string): void {
  const key = draftKey(userId, slot);
  if (text) drafts.set(key, text);
  else drafts.delete(key);
}

/** Test seam: forget every draft. */
export function clearAllDrafts(): void {
  drafts.clear();
}
