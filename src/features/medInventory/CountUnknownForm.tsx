import { useState } from "react";
import { CircleHelp } from "lucide-react";

/**
 * "The count is unknown": for a bottle nobody can count right now. Sits beside
 * the count form on the chart, the Supply forecast and the phone MAR, so a
 * number never has to be guessed. Recording a count clears it.
 */
export function CountUnknownForm({
  onMark,
  phone = false,
}: {
  onMark: (reason: string) => void;
  /** Use the phone shell's form styles. */
  phone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const secondary = phone ? "msh-button secondary block" : "button";
  if (!open) {
    return (
      <button type="button" className={`${secondary} count-unknown`} onClick={() => setOpen(true)}>
        <CircleHelp size={15} aria-hidden="true" /> Count is unknown
      </button>
    );
  }
  return (
    <form
      className={`${phone ? "msh-form" : "renewal-upload"} count-unknown`}
      aria-label="Mark count unknown"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) onMark(reason.trim());
      }}
    >
      <label className={phone ? "msh-field" : undefined}>
        <span>Why is the count unknown? (required)</span>
        <input
          type="text"
          value={reason}
          placeholder="e.g. bottle is at the pharmacy"
          onChange={(event) => setReason(event.target.value)}
          autoFocus
        />
      </label>
      <button type="submit" className={secondary} disabled={!reason.trim()}>
        Mark count unknown
      </button>
    </form>
  );
}
