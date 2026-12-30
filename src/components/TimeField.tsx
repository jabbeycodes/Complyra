import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { formatClock } from "../data/appointments";
import { FieldError } from "./FormField";
import "./TimeField.css";

const MINUTES_PER_DAY = 24 * 60;
export const TIME_FIELD_HINT = "Enter a time like 2:45 PM or 14:45.";

/**
 * Reads a typed time of day and returns it as 24-hour "HH:MM", or null
 * when the text is not a time. Accepts what people actually type:
 * "2:45 PM", "2:45pm", "2:45 p", "2 PM", "245p", "14:45", "1445",
 * "14.45", "noon", "midnight". An hour of 1 to 12 with no AM/PM could be
 * either half of the day, so it is not a time yet: see meridiemChoices.
 */
export function parseTypedTime(text: string): string | null {
  const raw = text.trim().toLowerCase().replace(/\s+/g, " ");
  if (!raw) return null;
  if (raw === "noon") return "12:00";
  if (raw === "midnight") return "00:00";
  const match = raw.match(
    /^(\d{1,2})(?:(?:\s?[:.h]\s?)(\d{2})|(\d{2}))?\s?(a|p|am|pm|a\.m\.|p\.m\.)?$/,
  );
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2] ?? match[3] ?? "0");
  const meridiem = match[4]?.[0];
  if (minutes > 59) return null;
  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    hours = (hours % 12) + (meridiem === "p" ? 12 : 0);
  } else if (hours > 23 || (hours >= 1 && hours <= 12)) {
    return null;
  }
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/**
 * The two times "2:45" could mean, or null when the text is already clear
 * or is not a time. Nothing picks between them but the person: a guess
 * from the old value or the other field can book a visit 12 hours out.
 */
export function meridiemChoices(text: string): { am: string; pm: string } | null {
  if (parseTypedTime(text) !== null) return null;
  const am = parseTypedTime(`${text} am`);
  const pm = parseTypedTime(`${text} pm`);
  return am && pm ? { am, pm } : null;
}

function toMinutes(value: string): number | null {
  const match = value.match(/^(\d{2}):(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function fromMinutes(total: number) {
  const wrapped = ((total % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(wrapped / 60)).padStart(2, "0")}:${String(wrapped % 60).padStart(2, "0")}`;
}

function display(value: string) {
  return toMinutes(value) === null ? value : formatClock(value.slice(0, 5));
}

/**
 * A time-of-day field you can type an exact time into ("2:45 PM",
 * "14:45") or step with the spinner (ArrowUp/ArrowDown one minute,
 * PageUp/PageDown one hour, or the up/down buttons). The value in and
 * out is the same 24-hour "HH:MM" a native <input type="time"> uses, so
 * it drops into forms that held one. A native time field only offers
 * segment-by-segment spinbuttons; this keeps the spinbutton role and
 * keys and adds free typing. Text that is not a time keeps the form from
 * submitting and leaves the last good value; the field says so once it is
 * left or a save is tried, not in the middle of typing. A time with no AM
 * or PM is held the same way, with a button for each instead of an error.
 */
export function TimeField({
  value,
  onChange,
  required,
  ariaLabel,
  step = 1,
  name,
  id,
}: {
  value: string;
  onChange: (next: string) => void;
  required?: boolean;
  ariaLabel?: string;
  /** Minutes per ArrowUp/ArrowDown press (the native field's was 1). */
  step?: number;
  name?: string;
  id?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => display(value));
  const [left, setLeft] = useState(false);
  const errorId = useId();
  const choices = meridiemChoices(text);
  const minutes = toMinutes(value);

  // Follow value changes from outside (a reset, a new record) without
  // fighting the text someone is in the middle of typing.
  useEffect(() => {
    setText((current) => (parseTypedTime(current) === value ? current : display(value)));
  }, [value]);

  const problem = choices ? `Is ${formatClock(choices.am).replace(/ AM$/, "")} AM or PM?` : TIME_FIELD_HINT;
  const valid = text.trim() === "" || parseTypedTime(text) !== null;
  useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(valid ? "" : problem);
  }, [valid, problem]);
  const showError = left && !valid;

  function commit(next: string) {
    setText(display(next));
    if (next !== value) onChange(next);
  }

  function stepBy(delta: number) {
    if (choices) {
      setLeft(true);
      return;
    }
    // Step from what is typed when it reads as a time, else from the
    // last good value; an empty field starts at 9:00 AM.
    const current = toMinutes(parseTypedTime(text) ?? value);
    commit(current === null ? "09:00" : fromMinutes(current + delta));
  }
  // The steppers' names leave out the field's own label, so "Start"
  // names only the time box (a label lookup finds one control, not three).
  const stepWords = step === 1 ? "One minute" : `${step} minutes`;

  return (
    <span className="time-field">
      <input
        ref={inputRef}
        id={id}
        name={name}
        type="text"
        role="spinbutton"
        inputMode="text"
        autoComplete="off"
        spellCheck={false}
        aria-label={ariaLabel}
        aria-valuemin={0}
        aria-valuemax={MINUTES_PER_DAY - 1}
        aria-valuenow={choices ? undefined : (minutes ?? undefined)}
        aria-valuetext={minutes === null || choices ? undefined : formatClock(value.slice(0, 5))}
        data-not-read={!valid || undefined}
        aria-invalid={showError || undefined}
        aria-describedby={showError ? errorId : undefined}
        placeholder="e.g. 2:45 PM"
        required={required}
        value={text}
        onChange={(event) => {
          const nextText = event.target.value;
          setText(nextText);
          if (parseTypedTime(nextText) !== null) setLeft(false);
          if (nextText.trim() === "") {
            if (value !== "") onChange("");
            return;
          }
          const parsed = parseTypedTime(nextText);
          if (parsed !== null && parsed !== value) onChange(parsed);
        }}
        onInvalid={() => setLeft(true)}
        onBlur={() => {
          setLeft(true);
          const parsed = parseTypedTime(text);
          if (parsed !== null) setText(display(parsed));
        }}
        onKeyDown={(event) => {
          const deltas: Record<string, number> = {
            ArrowUp: step,
            ArrowDown: -step,
            PageUp: 60,
            PageDown: -60,
          };
          const delta = deltas[event.key];
          if (delta === undefined) return;
          event.preventDefault();
          stepBy(delta);
        }}
      />
      <button
        className="time-field-step"
        type="button"
        tabIndex={-1}
        aria-label={`${stepWords} earlier`}
        onClick={() => {
          stepBy(-step);
          inputRef.current?.focus();
        }}
      >
        <ChevronDown size={16} aria-hidden />
      </button>
      <button
        className="time-field-step"
        type="button"
        tabIndex={-1}
        aria-label={`${stepWords} later`}
        onClick={() => {
          stepBy(step);
          inputRef.current?.focus();
        }}
      >
        <ChevronUp size={16} aria-hidden />
      </button>
      {showError && <FieldError id={errorId}>{problem}</FieldError>}
      {showError && choices && (
        <span className="time-field-ask" role="group" aria-labelledby={errorId}>
          {[choices.am, choices.pm].map((choice) => (
            <button
              key={choice}
              type="button"
              onClick={() => {
                commit(choice);
                setLeft(false);
                inputRef.current?.focus();
              }}
            >
              {formatClock(choice)}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}
