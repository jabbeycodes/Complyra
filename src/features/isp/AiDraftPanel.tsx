import { useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Mic, Sparkles, Square, TriangleAlert } from "lucide-react";
import type { ComplyraApi } from "../../data/localApi";
import {
  CLAIM_FLAG_TEXT,
  MIN_DRAFT_INPUT_WORDS,
  wordCount,
  type DraftSentence,
  type DraftSource,
  type DraftTaskSuggestion,
} from "../../data/aiShiftNoteDraft";
import { confidenceLabel, type NoteDraftingStatus, type ShiftNoteDraft } from "../../data/aiShiftNote";
import { dictationSupport, startDictation, type DictationSession, type DictationSupport } from "./dictation";

/**
 * AI Phase 2 — "Draft this note from your words", inside the existing
 * shift-note form (desktop chart and phone). The DSP says or types what
 * happened; the AI's draft is shown after a WORD check against those words,
 * with where every sentence came from; nothing reaches the note until the
 * DSP taps to use it, and the note is still saved and signed by the DSP
 * through the form's own Save. Once anything is used, the note stays linked
 * to its draft until "Discard draft" takes the AI text back out
 * (useAiDraftLink). A note links to one draft: drafting again while AI text
 * is in the form is blocked unless the DSP takes that text out first.
 */

export interface AiDraftPanelProps {
  api: ComplyraApi;
  individualId: string;
  programId: string;
  tasks: Array<{ id: string; title: string }>;
  /** What is already in the Progress note box. */
  currentSummary: string;
  onUseSummary(text: string, mode: "replace" | "append"): void;
  onUseScore(taskId: string, levelId: string, comment: string): void;
  /**
   * About to put something from this draft in the form: the note is now
   * written from it. Returns false when the form already holds text from a
   * different draft — then nothing is inserted.
   */
  onDraftUsed(draftId: string): boolean;
  /** Take every piece of AI text back out of the form and drop the link. */
  onDiscardInserted(): void;
  /** The form holds text from an AI draft (and so stays linked to it). */
  inserted: boolean;
  variant?: "desktop" | "mobile";
}

function SourceList({ sources }: { sources: DraftSource[] }) {
  return (
    <ul className="ai-draft-sources">
      {sources.map((source) => (
        <li key={source.key}>
          <span className="ai-draft-source-key">You said</span> {source.text}
        </li>
      ))}
    </ul>
  );
}

/** A held-back sentence with the words that did not trace highlighted. */
function HighlightUntraced({ sentence }: { sentence: DraftSentence }) {
  if (!sentence.untraced.length) return <>{sentence.text}</>;
  const pattern = new RegExp(`\\b(${sentence.untraced.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "gi");
  const parts = sentence.text.split(pattern);
  return (
    <>
      {parts.map((part, i) =>
        sentence.untraced.some((w) => w.toLowerCase() === part.toLowerCase()) ? (
          <mark key={i} className="ai-draft-untraced">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function flagText(flags: string[]): string {
  return flags
    .map((f) => CLAIM_FLAG_TEXT[f])
    .filter(Boolean)
    .join(" · ");
}

export default function AiDraftPanel({
  api,
  individualId,
  programId,
  tasks,
  currentSummary,
  onUseSummary,
  onUseScore,
  onDraftUsed,
  onDiscardInserted,
  inserted,
  variant = "desktop",
}: AiDraftPanelProps) {
  const mobile = variant === "mobile";
  const btn = (kind: "primary" | "secondary") =>
    mobile ? `msh-button ${kind}` : kind === "primary" ? "button primary" : "button";
  const [status, setStatus] = useState<NoteDraftingStatus | null>(null);
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  const [inputMode, setInputMode] = useState<"voice" | "typed">("typed");
  const [support, setSupport] = useState<DictationSupport | null>(null);
  const [listening, setListening] = useState(false);
  const session = useRef<DictationSession | null>(null);
  /** What was in "Your words" when dictation started; the transcript is added after it. */
  const dictationBase = useRef("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<ShiftNoteDraft | null>(null);
  const [usedScores, setUsedScores] = useState<Set<string>>(new Set());
  const [addedChecks, setAddedChecks] = useState<Set<number>>(new Set());
  const [summaryUsed, setSummaryUsed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Promise.resolve().then: an API without drafting (older stubs) reads as off.
    void Promise.resolve()
      .then(() => api.getNoteDraftingStatus())
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {
        if (!cancelled) setStatus({ enabled: false, capReached: false });
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!open || support) return;
    let cancelled = false;
    void dictationSupport().then((next) => {
      if (!cancelled) setSupport(next);
    });
    return () => {
      cancelled = true;
    };
  }, [open, support]);

  useEffect(
    () => () => {
      void session.current?.cancel();
    },
    [],
  );

  if (!status?.enabled) return null;
  if (status.capReached) {
    return (
      <p className={mobile ? "msh-section-note" : "muted"} role="status">
        Your agency reached this month&apos;s AI drafting limit. Type the note as usual — the limit resets on the 1st.
      </p>
    );
  }

  if (!open) {
    return (
      <div className="ai-draft-launch">
        <button type="button" className={btn("secondary")} onClick={() => setOpen(true)}>
          <Sparkles size={16} aria-hidden="true" /> Draft with AI from your words
        </button>
        {inserted && (
          <p className="ai-draft-note">
            This note has text from an AI draft, so it is saved linked to that draft.{" "}
            <button type="button" className={btn("secondary")} onClick={onDiscardInserted}>
              Take the AI text out
            </button>
          </p>
        )}
      </div>
    );
  }

  const enoughWords = wordCount(words) >= MIN_DRAFT_INPUT_WORDS;
  const accepted = draft?.sentences.filter((s) => s.status === "accepted") ?? [];
  const held = draft?.sentences.filter((s) => s.status === "check") ?? [];
  const leftOut = draft?.sentences.filter((s) => s.status === "rejected" && !s.flags.includes("empty")).length ?? 0;
  const suggestions = draft?.taskSuggestions.filter((s) => s.status !== "rejected") ?? [];
  const notMentioned = (draft?.notMentionedTaskIds ?? [])
    .map((id) => tasks.find((t) => t.id === id)?.title)
    .filter((title): title is string => Boolean(title));

  const toggleDictation = async () => {
    setError("");
    if (listening) {
      const text = (await session.current?.stop()) ?? "";
      session.current = null;
      setListening(false);
      const base = dictationBase.current;
      if (text) setWords(base ? `${base}\n${text}` : text);
      return;
    }
    if (!support?.available) return;
    try {
      const base = words.trim();
      dictationBase.current = base;
      session.current = await startDictation(support.engine, {
        onText: (text) => setWords(base ? `${base}\n${text}` : text),
        onError: (message) => {
          setError(message);
          setListening(false);
        },
      });
      setInputMode("voice");
      setListening(true);
    } catch (e) {
      setError((e as Error).message);
      setListening(false);
    }
  };

  const makeDraft = async () => {
    // One draft per note: a second draft could otherwise be mixed into text from the first.
    if (inserted) return;
    if (listening) {
      await session.current?.stop();
      session.current = null;
      setListening(false);
    }
    setBusy(true);
    setError("");
    try {
      const next = await api.draftShiftNote({
        individualId,
        programId,
        inputText: words,
        inputMode,
      });
      setDraft(next);
      setUsedScores(new Set());
      setAddedChecks(new Set());
      setSummaryUsed(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const useSummary = (mode: "replace" | "append") => {
    if (!draft || !draft.summary || !onDraftUsed(draft.draftId)) return;
    onUseSummary(draft.summary, mode);
    setSummaryUsed(true);
  };

  const useScore = (s: DraftTaskSuggestion) => {
    if (!draft || !onDraftUsed(draft.draftId)) return;
    onUseScore(s.taskId, s.levelId, s.comment);
    setUsedScores((prev) => new Set(prev).add(s.taskId));
  };

  /** The explicit replace: take every piece of the earlier draft's text out, so a new draft can be made. */
  const takeOutToDraftAgain = () => {
    onDiscardInserted();
    setDraft(null);
    setSummaryUsed(false);
    setUsedScores(new Set());
    setAddedChecks(new Set());
  };

  /** Discard the draft — and, if any of it went into the note, take that text back out. */
  const discard = () => {
    if (inserted) onDiscardInserted();
    setDraft(null);
    setSummaryUsed(false);
    setUsedScores(new Set());
    setAddedChecks(new Set());
  };

  return (
    <section className={`ai-draft ${mobile ? "ai-draft-mobile" : ""}`} aria-labelledby="ai-draft-heading">
      <h4 id="ai-draft-heading" className="ai-draft-title">
        <Sparkles size={16} aria-hidden="true" /> Draft this note from your words
      </h4>
      <p className="ai-draft-help">
        Say or type what happened this shift. Each sentence is matched word for word against what you said — a word check
        can still miss a change in meaning, so read every line, fix it, and sign it yourself. Names are replaced before the
        AI reads anything{support?.available ? ", and speech is turned into text on this device" : ""}.
      </p>
      <label className="ai-draft-words">
        <span>Your words</span>
        <textarea
          aria-label="Your words"
          value={words}
          onChange={(e) => {
            setWords(e.target.value);
            if (!listening && inputMode === "voice" && !e.target.value.trim()) setInputMode("typed");
          }}
          rows={5}
          placeholder={"- Brushed her teeth with one reminder\n- Said no to her shower, she was tired"}
        />
      </label>
      {listening && (
        <p className="ai-draft-listening" aria-live="polite">
          Listening… speak naturally, then tap Stop.
        </p>
      )}
      <div className="ai-draft-actions">
        {support?.available && (
          <button type="button" className={btn("secondary")} onClick={() => void toggleDictation()} aria-pressed={listening}>
            {listening ? <Square size={16} aria-hidden="true" /> : <Mic size={16} aria-hidden="true" />}{" "}
            {listening ? "Stop" : "Dictate"}
          </button>
        )}
        <button type="button" className={btn("primary")} disabled={!enoughWords || busy || inserted} onClick={() => void makeDraft()}>
          {busy ? "Drafting…" : draft ? "Draft again" : "Draft note"}
        </button>
        <button
          type="button"
          className={btn("secondary")}
          onClick={() => {
            void session.current?.cancel();
            setListening(false);
            setOpen(false);
            // Closing keeps any AI text already in the note, and its link.
            setDraft(null);
          }}
        >
          Close
        </button>
      </div>
      {inserted && (
        <p className="ai-draft-note">
          This note already has text from an AI draft, and a note links to one draft. To draft again, take that text out
          first.{" "}
          <button type="button" className={btn("secondary")} onClick={takeOutToDraftAgain}>
            Take the AI text out to draft again
          </button>
        </p>
      )}
      {support && !support.available && <p className="ai-draft-note">{support.reason}</p>}
      {error && (
        <p className="ai-draft-error" role="alert">
          {error}
        </p>
      )}

      {draft && (
        <div className="ai-draft-result" aria-live="polite">
          <p className={`ai-draft-confidence ai-draft-confidence-${draft.confidence.level}`}>
            {draft.confidence.level === "high" ? (
              <CircleCheck size={16} aria-hidden="true" />
            ) : draft.confidence.level === "medium" ? (
              <TriangleAlert size={16} aria-hidden="true" />
            ) : (
              <CircleAlert size={16} aria-hidden="true" />
            )}
            <strong>{confidenceLabel(draft.confidence.level)}</strong>
          </p>
          {draft.confidence.reasons.length > 0 && (
            <ul className="ai-draft-reasons">
              {draft.confidence.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          )}

          {accepted.length > 0 && (
            <div className="ai-draft-block">
              <h5>Draft</h5>
              <ol className="ai-draft-sentences">
                {accepted.map((sentence, i) => (
                  <li key={i}>
                    <span>{sentence.text}</span>
                    <details>
                      <summary>Where this came from</summary>
                      <SourceList sources={sentence.sources} />
                    </details>
                  </li>
                ))}
              </ol>
              <div className="ai-draft-actions">
                {currentSummary.trim() ? (
                  <>
                    <button type="button" className={btn("primary")} onClick={() => useSummary("replace")}>
                      Replace the note text
                    </button>
                    <button type="button" className={btn("secondary")} onClick={() => useSummary("append")}>
                      Add to the note text
                    </button>
                  </>
                ) : (
                  <button type="button" className={btn("primary")} onClick={() => useSummary("replace")}>
                    Put draft in the note
                  </button>
                )}
              </div>
              {summaryUsed && <p className="ai-draft-note">In the note below. Read it and fix anything before you save.</p>}
            </div>
          )}

          {held.length > 0 && (
            <div className="ai-draft-block">
              <h5>Check before adding</h5>
              <p className="ai-draft-note">
                These do not fully match what you said (differences highlighted or noted). Add one only if it is true.
              </p>
              <ul className="ai-draft-sentences">
                {held.map((sentence) => {
                  const index = draft.sentences.indexOf(sentence);
                  return (
                    <li key={index}>
                      <span>
                        <HighlightUntraced sentence={sentence} />
                      </span>
                      {flagText(sentence.flags) && <span className="ai-draft-flag">{flagText(sentence.flags)}</span>}
                      <button
                        type="button"
                        className={btn("secondary")}
                        disabled={addedChecks.has(index)}
                        onClick={() => {
                          if (!onDraftUsed(draft.draftId)) return;
                          onUseSummary(sentence.text, "append");
                          setAddedChecks((prev) => new Set(prev).add(index));
                        }}
                      >
                        {addedChecks.has(index) ? "Added" : "Add to note"}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {leftOut > 0 && (
            <p className="ai-draft-note">
              {leftOut} sentence{leftOut === 1 ? " was" : "s were"} left out because {leftOut === 1 ? "it" : "they"} did not match what you said.
            </p>
          )}

          {suggestions.length > 0 && (
            <div className="ai-draft-block">
              <h5>ISP scores from what you said</h5>
              <ul className="ai-draft-scores">
                {suggestions.map((s) => (
                  <li key={s.taskId}>
                    <span>
                      <strong>{s.taskTitle}</strong> — {s.levelCaption}
                      {s.comment ? <span className="ai-draft-comment"> · {s.comment}</span> : null}
                    </span>
                    {s.status === "check" && <span className="ai-draft-flag">{flagText(s.flags as string[]) || "Check this score"}</span>}
                    <details>
                      <summary>Where this came from</summary>
                      <SourceList sources={s.sources} />
                    </details>
                    <button type="button" className={btn("secondary")} disabled={usedScores.has(s.taskId)} onClick={() => useScore(s)}>
                      {usedScores.has(s.taskId) ? "Used" : "Use this score"}
                    </button>
                  </li>
                ))}
              </ul>
              {suggestions.some((s) => s.status === "accepted" && !usedScores.has(s.taskId)) && (
                <button
                  type="button"
                  className={btn("secondary")}
                  onClick={() => suggestions.filter((s) => s.status === "accepted").forEach(useScore)}
                >
                  Use all matched scores
                </button>
              )}
            </div>
          )}

          {notMentioned.length > 0 && (
            <div className="ai-draft-block">
              <h5>Not in what you said</h5>
              <p className="ai-draft-note">Score these yourself, or leave them blank: {notMentioned.join(", ")}.</p>
            </div>
          )}

          {draft.followUps.length > 0 && (
            <div className="ai-draft-block">
              <h5>You may want to add</h5>
              <ul className="ai-draft-reasons">
                {draft.followUps.map((q) => (
                  <li key={q}>{q}</li>
                ))}
              </ul>
            </div>
          )}

          <p className="ai-draft-footnote">
            AI drafted this from your words and a word check matched it to them. You are the author: read it, fix it, then sign.
          </p>
          <div className="ai-draft-actions">
            <button type="button" className={btn("secondary")} onClick={discard}>
              {inserted ? "Discard draft and take its text out of the note" : "Discard draft"}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
