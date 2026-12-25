/**
 * AI shift-note drafting — the shapes the API and the note form share.
 * The drafting rules themselves live in aiShiftNoteDraft.ts.
 */
import { AI_DRAFT_MESSAGES, type VerifiedDraft } from "./aiShiftNoteDraft";

/** A checked draft as the note form receives it. */
export interface ShiftNoteDraft extends VerifiedDraft {
  /** The audit-log row; sent back with the save so the signed note links to it. */
  draftId: string;
  /** The model that drafted it ("local-demo" in the demo workspace). */
  model: string;
}

export interface DraftShiftNoteInput {
  individualId: string;
  programId: string;
  /** The on-device transcript or the typed bullets. Never audio. */
  inputText: string;
  inputMode: "voice" | "typed";
}

/** Text the DSP is about to sign from an AI draft: which kinds of people it names (never the names). */
export interface NoteNameCheckInput {
  individualId: string;
  programId: string;
  text: string;
}

export interface NoteDraftingStatus {
  enabled: boolean;
  capReached: boolean;
  /** Set when it is this person's role, not the agency's switch, that keeps drafting off. */
  reason?: "role";
}

/**
 * What the note form knows about drafting. A failed check is its own state:
 * it must never read as "your agency has this off".
 */
export type NoteDraftingCheck = NoteDraftingStatus | "checking" | "failed";

/**
 * Why there is no "Draft with AI" button, in plain words — or null when there
 * is one. Every state but "ready" has a sentence, so the button is never just
 * missing.
 */
export function noteDraftingNotice(check: NoteDraftingCheck): string | null {
  if (check === "checking") return "Checking AI drafting…";
  if (check === "failed") return "We could not check whether AI drafting is on. Type the note as usual, or check again.";
  if (check.reason === "role") return AI_DRAFT_MESSAGES.notAllowed;
  if (!check.enabled) {
    return "AI drafting is not turned on for your agency. Type the note as usual. An administrator can ask Complyrer to turn it on.";
  }
  if (check.capReached) return AI_DRAFT_MESSAGES.cap;
  return null;
}

export const LOCAL_DEMO_MODEL = "local-demo";

/**
 * Plain words for the confidence chip. It reports the WORD check (how much of
 * the draft uses only the DSP's words), not whether the meaning is right.
 */
export function confidenceLabel(level: "high" | "medium" | "low"): string {
  return level === "high"
    ? "Word check: all matched"
    : level === "medium"
      ? "Word check: some held back"
      : "Word check: little matched";
}

/** Replace or append a draft into what the DSP already typed. */
export function mergeDraftIntoSummary(current: string, draft: string, mode: "replace" | "append"): string {
  const now = current.trim();
  if (!now || mode === "replace") return draft.trim();
  return `${now} ${draft.trim()}`.slice(0, 4000);
}
