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
 *      kept per agency, per person and per conversation.
 *
 * Drafts survive a reload of this tab and nothing more (T596 follow-up):
 * see ../../data/messageDrafts.ts for why sessionStorage, the 12-hour cap,
 * and the clear-on-send / clear-on-sign-out rules.
 */
import { MESSAGE_BODY_MAX } from "../../data/messaging";
import {
  clearAllMessageDrafts,
  readMessageDraft,
  writeMessageDraft,
  type DraftOwner,
} from "../../data/messageDrafts";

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

/** The saved draft for this agency + person and slot (a thread id, or "new"). */
export function readDraft(owner: DraftOwner | null | undefined, slot: string): string {
  return readMessageDraft(owner, slot);
}

/** Saves (or, when blank, forgets) the draft for this agency + person and slot. */
export function writeDraft(owner: DraftOwner | null | undefined, slot: string, text: string): void {
  writeMessageDraft(owner, slot, text);
}

/** Forget every draft (sign-out, tests). */
export function clearAllDrafts(): void {
  clearAllMessageDrafts();
}
