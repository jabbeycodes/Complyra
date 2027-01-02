import { useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Info, Mic, RotateCw, Sparkles, Square, TriangleAlert } from "lucide-react";
import type { ComplyraApi } from "../../data/localApi";
import {
  CLAIM_FLAG_TEXT,
  MIN_DRAFT_INPUT_WORDS,
  wordCount,
  type DraftSentence,
  type DraftSource,
  type DraftTaskSuggestion,
} from "../../data/aiShiftNoteDraft";
import { confidenceLabel, noteDraftingNotice, type NoteDraftingCheck, type ShiftNoteDraft } from "../../data/aiShiftNote";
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
 *
 * When drafting cannot be used (off for the agency, cap reached, not checked
 * yet or the check failed) the panel says which, in the button's place. It
 * never renders nothing.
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
  /** "Your words" as they are typed or spoken; they go with the form. */
  onWords?(words: string): void;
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
  onWords,
  variant = "desktop",
}: AiDraftPanelProps) {
  const mobile = variant === "mobile";
  const btn = (kind: "primary" | "secondary") =>
    mobile ? `msh-button ${kind}` : kind === "primary" ? "button primary" : "button";
  const [status, setStatus] = useState<NoteDraftingCheck>("checking");
  /** Goes up with each "Check again". */
  const [checkRun, setCheckRun] = useState(0);
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState("");
  /** What is in "Your words" right now, for dictation that starts or ends between renders. */
  const wordsNow = useRef("");
  const changeWords = (next: string) => {
    wordsNow.current = next;
    setWords(next);
    onWords?.(next);
  };
  const inputMode = useRef<"voice" | "typed">("typed");
  const [support, setSupport] = useState<DictationSupport | null>(null);
  /** "starting" covers the permission question and a first-time language download. */
  const [dictation, setDictation] = useState<"off" | "starting" | "listening">("off");
  const listening = dictation === "listening";
  const session = useRef<DictationSession | null>(null);
  /** Goes up when dictation is given up, so one still starting turns itself off. */
  const dictationRun = useRef(0);
  /** What was in "Your words" when listening began; the transcript is added after it. */
  const dictationBase = useRef("");
  const [dictationPaused, setDictationPaused] = useState("");
  /** Real words have arrived, so the transcript is rewriting the box (this can start before `listening`). */
  const [hearing, setHearing] = useState(false);
  const [busy, setBusy] = useState(false);
  /** Goes up with each draft asked for, and when the panel is closed or left, so an older one sends and shows nothing. */
  const draftRun = useRef(0);
  const [error, setError] = useState("");
  const errorLine = useRef<HTMLParagraphElement>(null);
  // The tapped button can be at the edge of the screen, with the message past it.
  useEffect(() => {
    if (error) errorLine.current?.scrollIntoView?.({ block: "nearest" });
  }, [error]);
  const [draft, setDraft] = useState<ShiftNoteDraft | null>(null);
  const [usedScores, setUsedScores] = useState<Set<string>>(new Set());
  const [addedChecks, setAddedChecks] = useState<Set<number>>(new Set());
  const [summaryUsed, setSummaryUsed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Promise.resolve().then: anything thrown on the way in is a failed check too.
    void Promise.resolve()
      .then(() => api.getNoteDraftingStatus())
      .then((next) => {
        if (!cancelled) setStatus(next);
      })
      .catch(() => {
        if (!cancelled) setStatus("failed");
      });
    return () => {
      cancelled = true;
    };
  }, [api, checkRun]);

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
      dictationRun.current += 1;
      draftRun.current += 1;
      void session.current?.cancel();
    },
    [],
  );

  const notice = noteDraftingNotice(status);
  if (notice) {
    return (
      <div className="ai-draft-launch">
        <p className="ai-draft-off" role="status">
          {status === "failed" ? <CircleAlert size={20} aria-hidden="true" /> : <Info size={20} aria-hidden="true" />}
          <span>{notice}</span>
        </p>
        {status === "failed" && (
          <button
            type="button"
            className={btn("secondary")}
            onClick={() => {
              setStatus("checking");
              setCheckRun((n) => n + 1);
            }}
          >
            <RotateCw size={16} aria-hidden="true" /> Check again
          </button>
        )}
      </div>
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

  const withTranscript = (text: string) =>
    [dictationBase.current, text].filter(Boolean).join("\n");

  /** Stop listening and keep the last words, which can arrive after the tap. */
  const stopDictation = async () => {
    const current = session.current;
    session.current = null;
    const run = ++dictationRun.current;
    const text = (await current?.stop()) ?? "";
    // Closed meanwhile: what was heard so far is already in the box.
    if (dictationRun.current !== run) return;
    if (text) {
      inputMode.current = "voice";
      changeWords(withTranscript(text));
    }
    setDictation("off");
  };

  /** Turn the microphone off now, including when it is still starting. */
  const cancelDictation = () => {
    dictationRun.current += 1;
    void session.current?.cancel();
    session.current = null;
    setDictation("off");
  };

  const startListening = async () => {
    if (!support?.available) return;
    const run = ++dictationRun.current;
    const live = () => dictationRun.current === run;
    let base: string | null = null;
    // The box stays open for typing until listening begins, so read it then.
    const keepTyped = () => {
      if (base !== null) return;
      dictationBase.current = base = wordsNow.current.trim();
      setHearing(true);
    };
    let ended = false;
    setHearing(false);
    setDictation("starting");
    try {
      const started = await startDictation(support.engine, {
        onText: (text) => {
          if (!live() || !text) return;
          keepTyped();
          inputMode.current = "voice";
          changeWords(withTranscript(text));
        },
        onEnd: (message, kind) => {
          ended = true;
          if (!live()) return;
          session.current = null;
          setDictation("off");
          if (kind === "problem") setError(message);
          else setDictationPaused(message);
        },
      });
      if (!live()) {
        // Closed, drafted or left while it was starting: never leave the microphone on.
        void started.cancel();
        return;
      }
      if (ended) return;
      keepTyped();
      session.current = started;
      setDictation("listening");
    } catch (e) {
      if (!live()) return;
      setError((e as Error).message);
      setDictation("off");
    }
  };

  const toggleDictation = () => {
    if (session.current) return void stopDictation();
    // Still starting, or still waiting for the last words after Stop.
    if (dictation !== "off") return;
    setError("");
    setDictationPaused("");
    void startListening();
  };

  const makeDraft = async () => {
    // One draft per note: a second draft could otherwise be mixed into text from the first.
    if (inserted || busy) return;
    const run = ++draftRun.current;
    const live = () => draftRun.current === run;
    setBusy(true);
    setError("");
    setDictationPaused("");
    if (session.current) await stopDictation();
    else cancelDictation();
    // Closed or left while waiting for the last words: send nothing.
    if (!live()) return;
    try {
      const next = await api.draftShiftNote({
        individualId,
        programId,
        inputText: wordsNow.current,
        inputMode: inputMode.current,
      });
      // Closed or left while it was being written: it must not come back on its own.
      if (!live()) return;
      setDraft(next);
      setUsedScores(new Set());
      setAddedChecks(new Set());
      setSummaryUsed(false);
    } catch (e) {
      if (live()) setError((e as Error).message);
    } finally {
      if (live()) setBusy(false);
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
            changeWords(e.target.value);
            if (!e.target.value.trim()) inputMode.current = "typed";
          }}
          // The transcript rewrites this box as it grows; an edit made now would be lost.
          readOnly={dictation !== "off" && hearing}
          rows={5}
          placeholder={"- Brushed her teeth with one reminder\n- Said no to her shower, she was tired"}
        />
      </label>
      {/* Always in the page, so a screen reader hears each change. */}
      <div role="status">
        {dictation === "starting" && <p className="ai-draft-note">Getting the microphone ready…</p>}
        {listening && <p className="ai-draft-listening">Listening… speak naturally, then tap Stop.</p>}
        {dictationPaused && <p className="ai-draft-note">{dictationPaused}</p>}
      </div>
      {error && (
        <p ref={errorLine} className="ai-draft-error" role="alert">
          {error}
        </p>
      )}
      <div className="ai-draft-actions">
        {support?.available && (
          <button type="button" className={btn("secondary")} onClick={toggleDictation} aria-disabled={dictation === "starting"}>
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
            cancelDictation();
            draftRun.current += 1;
            setBusy(false);
            setDictationPaused("");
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
