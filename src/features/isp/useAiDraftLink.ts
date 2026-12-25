import { useEffect, useRef, useState } from "react";
import type { ComplyraApi } from "../../data/localApi";
import { findNames, type NameEntry, type NameRole } from "../../data/aiShiftNoteDraft";

/**
 * AI Phase 2 — keeps a note's AI text and its audit link together.
 *
 * The first time the DSP puts anything from an AI draft into the form, the
 * form as it was (note text + scores) is saved. From then on the note stays
 * linked to the draft (`aiDraftId` goes out with the save) for as long as
 * any AI text can be in it:
 *  - closing the panel keeps the link (the AI text is still in the form);
 *  - "Discard draft" puts the form back exactly as it was before the first
 *    insert and only then drops the link.
 *  - A note links to ONE draft. While text from one draft is in the form, a
 *    different draft cannot be used (`onDraftUsed` refuses it and the panel
 *    blocks drafting again); "take the AI text out and draft again" is the
 *    explicit way to replace it.
 * So AI text can never be signed without its draft link, and never linked to
 * the wrong draft.
 *
 * While linked, the note text and comments are checked for names — locally
 * against the names the form already knows, and on the server against the
 * drafting scrubber's FULL list (housemates, peers, goes-by names, staff,
 * family, contacts). Only role words come back, never names.
 */
export function useAiDraftLink<Score>({
  api,
  individualId,
  programId,
  summary,
  setSummary,
  scores,
  setScores,
  checkText,
  knownNames,
}: {
  api: ComplyraApi;
  individualId: string;
  programId: string;
  summary: string;
  setSummary(next: string): void;
  scores: Score[];
  setScores(next: Score[]): void;
  /** Everything the DSP will sign (note text + score comments). */
  checkText: string;
  /** Names the form already has (instant check while the server answers). */
  knownNames: NameEntry[];
}) {
  const [aiDraftId, setAiDraftId] = useState<string | null>(null);
  const before = useRef<{ summary: string; scores: Score[] } | null>(null);
  const [serverRoles, setServerRoles] = useState<NameRole[]>([]);

  /**
   * Call BEFORE putting draft content in the form (same event). Returns false
   * — and the caller must not insert anything — when the form already holds
   * text from a different draft.
   */
  const onDraftUsed = (draftId: string): boolean => {
    if (aiDraftId && aiDraftId !== draftId) return false;
    if (!before.current) before.current = { summary, scores };
    setAiDraftId(draftId);
    return true;
  };

  /** Take every piece of AI text back out, then drop the link. */
  const discardInserted = () => {
    if (before.current) {
      setSummary(before.current.summary);
      setScores(before.current.scores);
    }
    before.current = null;
    setAiDraftId(null);
    setServerRoles([]);
  };

  useEffect(() => {
    if (!aiDraftId || !checkText.trim()) {
      setServerRoles([]);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(() => {
      void Promise.resolve()
        .then(() => api.checkNoteNames({ individualId, programId, text: checkText }))
        .then((roles) => {
          if (!cancelled) setServerRoles(Array.isArray(roles) ? roles : []);
        })
        // A failed check keeps the local result; the reminder never blocks saving.
        .catch(() => undefined);
    }, 600);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, aiDraftId, individualId, programId, checkText]);

  const localRoles = aiDraftId ? findNames(checkText, knownNames) : [];
  const namesInNote = aiDraftId ? [...new Set([...localRoles, ...serverRoles])] : [];
  return { aiDraftId, onDraftUsed, discardInserted, namesInNote, hasInserted: aiDraftId !== null };
}
