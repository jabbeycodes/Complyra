/**
 * T665: what the Add Individual form still needs before its main button
 * works, in plain words and in screen order. One list drives both the
 * disabled button and the sentence beside it, so they cannot disagree.
 */
export interface AddIndividualState {
  mode: "pcsp" | "manual" | "existing";
  /** intakeDraftMissing() for the entered details. */
  missingDetails: readonly string[];
  /** The "add a new program site" fields are open and not finished. */
  addingSite: boolean;
  hasFile: boolean;
  pageCount: string;
  effectiveOn: string;
  existingId: string;
  /** A possible duplicate is on screen and not confirmed with a reason. */
  duplicateOpen: boolean;
}

export function addIndividualNeeds(state: AddIndividualState): string[] {
  const needs: string[] = [];
  if (state.mode === "existing") {
    if (!state.existingId) needs.push("the Individual");
  } else {
    for (const label of state.missingDetails) {
      needs.push(state.addingSite && label === "program site" ? "the new program site (create it or cancel it)" : label);
    }
    if (state.duplicateOpen) needs.push("your answer to the possible duplicate, with how you know");
  }
  if (state.mode !== "manual") {
    if (!state.hasFile) needs.push("the PCSP file");
    if (!state.effectiveOn) needs.push("the plan effective date");
    const pages = Number(state.pageCount);
    if (!Number.isInteger(pages) || pages < 1 || pages > 9999) needs.push("the page count");
  }
  return needs;
}
