import { useEffect, useId, useRef } from "react";
import { CircleAlert } from "lucide-react";
import type { GerEventType } from "../../data/ger";
import { gerAsksFor, gerFollowUps, gerUnanswered, type GerAsk, type GerTypeDetails } from "../../data/gerTypeQuestions";
import "./gerTypeQuestions.css";

/** T836: the chosen event type's own questions, on the desktop and phone forms. */
export default function GerTypeQuestions({ type, details = {}, onChange, checked }: {
  type: GerEventType;
  details?: GerTypeDetails;
  onChange: (next: GerTypeDetails) => void;
  /** How many times submitting was tried with blanks. Marks them, and moves to the first. */
  checked: number;
}) {
  const id = useId();
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    if (checked > 0) box.current?.querySelector<HTMLElement>(".ger-ask-missing :is(input, textarea)")?.focus();
  }, [checked]);

  const asks = gerAsksFor(type);
  if (asks.length === 0) return null;
  const blank = new Set(checked > 0 ? gerUnanswered(type, details).map((ask) => ask.key) : []);

  const question = (ask: GerAsk) => {
    const missing = blank.has(ask.key);
    const name = `${id}-${ask.key}`;
    const hints = [ask.hint && `${name}-hint`, missing && `${name}-missing`].filter(Boolean).join(" ") || undefined;
    const notes = (
      <>
        {ask.hint && <p className="ger-ask-hint" id={`${name}-hint`}>{ask.hint}</p>}
        {missing && (
          <p className="ger-ask-note" id={`${name}-missing`}>
            <CircleAlert size={16} aria-hidden /> Needs an answer
          </p>
        )}
      </>
    );
    const className = `ger-ask${missing ? " ger-ask-missing" : ""}`;
    if (!ask.options) {
      return (
        <div key={ask.key} className={className}>
          <label className="ger-ask-text" htmlFor={name}>{ask.label}</label>
          {notes}
          <textarea
            rows={1}
            id={name}
            name={name}
            aria-describedby={hints}
            aria-invalid={missing || undefined}
            value={details[ask.key] ?? ""}
            onChange={(event) => onChange({ ...details, [ask.key]: event.target.value })}
          />
        </div>
      );
    }
    const next = gerFollowUps(ask, details);
    return (
      <div key={ask.key} className={className}>
        <fieldset aria-describedby={hints}>
          <legend>{ask.label}</legend>
          {notes}
          <div className="ger-ask-options">
            {ask.options.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name={name}
                  value={option}
                  checked={details[ask.key] === option}
                  onChange={() => onChange({ ...details, [ask.key]: option })}
                />
                <span>{option}</span>
              </label>
            ))}
          </div>
        </fieldset>
        {next.length > 0 && <div className="ger-ask-next">{next.map(question)}</div>}
      </div>
    );
  };

  return (
    <section className="ger-asks" ref={box} aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>{type} questions</h4>
      <p className="ger-ask-hint">Answer every question before you submit. You can save a draft first.</p>
      {asks.map(question)}
    </section>
  );
}

/** Said beside the buttons, where the person who pressed one is looking. */
export function GerBlankCount({ type, details, checked }: { type: GerEventType; details?: GerTypeDetails; checked: number }) {
  const count = checked > 0 ? gerUnanswered(type, details).length : 0;
  if (count === 0) return null;
  return (
    <p className="ger-ask-note" role="alert">
      <CircleAlert size={16} aria-hidden /> {count === 1 ? "1 question still needs an answer." : `${count} questions still need an answer.`}
    </p>
  );
}
