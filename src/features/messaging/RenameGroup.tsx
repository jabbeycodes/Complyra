import { useEffect, useId, useRef, useState } from "react";
import { Pencil } from "lucide-react";
import { THREAD_SUBJECT_MAX } from "../../data/messaging";
import "./messaging.css";

/**
 * T783 — rename a group from its conversation, on the desktop page and the
 * phone (each passes its own button and field classes). Opening puts the
 * cursor in the box; saving, Cancel and Escape put it back on the button.
 */
export default function RenameGroup({
  name,
  busy,
  onSave,
  buttonClass,
  primaryClass,
  fieldClass,
  noteClass,
}: {
  /** The stored name ("" while the group shows people's names). */
  name: string;
  busy: boolean;
  /** Resolves true when the name was saved. */
  onSave: (name: string) => Promise<boolean>;
  buttonClass: string;
  primaryClass: string;
  fieldClass?: string;
  noteClass: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const helpId = useId();
  const input = useRef<HTMLInputElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const wasEditing = useRef(false);
  const editing = draft !== null;
  useEffect(() => {
    if (editing) input.current?.focus();
    else if (wasEditing.current) opener.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  if (draft === null) {
    return (
      <button ref={opener} type="button" className={buttonClass} disabled={busy} onClick={() => setDraft(name)}>
        <Pencil size={16} aria-hidden="true" /> Rename group
      </button>
    );
  }
  return (
    <form
      className="message-rename"
      onSubmit={(event) => {
        event.preventDefault();
        void onSave(draft).then((saved) => {
          if (saved) setDraft(null);
        });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        setDraft(null);
      }}
    >
      <label className={fieldClass}>
        <span>Group name</span>
        <input
          ref={input}
          type="text"
          value={draft}
          maxLength={THREAD_SUBJECT_MAX}
          autoComplete="off"
          aria-describedby={helpId}
          onChange={(event) => setDraft(event.target.value)}
        />
      </label>
      <p id={helpId} className={noteClass}>
        Everyone in the group sees this name. Leave it blank to show people&rsquo;s names instead.
      </p>
      <div className="message-rename-actions">
        <button type="submit" className={primaryClass} disabled={busy}>
          Save name
        </button>
        <button type="button" className={buttonClass} disabled={busy} onClick={() => setDraft(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
