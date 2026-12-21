/**
 * AI shift-note drafting — the shapes the API and the note form share.
 * The drafting rules themselves live in aiShiftNoteDraft.ts.
 */
import type { VerifiedDraft } from "./aiShiftNoteDraft";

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
  noteDate?: string;
  beginTime?: string;
  endTime?: string;
}

export interface NoteDraftingStatus {
  enabled: boolean;
  capReached: boolean;
}

export const LOCAL_DEMO_MODEL = "local-demo";

/** Plain words for the confidence chip. */
export function confidenceLabel(level: "high" | "medium" | "low"): string {
  return level === "high" ? "High confidence" : level === "medium" ? "Medium confidence" : "Low confidence";
}

/** Replace or append a draft into what the DSP already typed. */
export function mergeDraftIntoSummary(current: string, draft: string, mode: "replace" | "append"): string {
  const now = current.trim();
  if (!now || mode === "replace") return draft.trim();
  return `${now} ${draft.trim()}`.slice(0, 4000);
}
