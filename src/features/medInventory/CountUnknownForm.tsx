import { useEffect, useRef, useState } from "react";
import { CircleHelp } from "lucide-react";

/**
 * "The count is unknown": for a bottle nobody can count right now. Sits beside
 * the count form on the chart, the Supply forecast and the phone MAR, so a
 * number never has to be guessed. Recording a count clears it. Cancel drops
 * the reason and goes back to the count (T833).
 */
export function CountUnknownForm({
  onMark,
  phone = false,
}: {
  onMark: (reason: string) => unknown;
  /** Use the phone shell's form styles. */
  phone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (!open && wasOpen.current) opener.current?.focus();
    wasOpen.current = open;
  }, [open]);
  const secondary = phone ? "msh-button secondary block" : "button";
  if (!open) {
    return (
      <button ref={opener} type="button" className={`${secondary} count-unknown`} onClick={() => setOpen(true)}>
        <CircleHelp size={15} aria-hidden="true" /> Count is unknown
      </button>
    );
  }
  const cancel = (
    <button
      type="button"
      className={phone ? secondary : "button ghost"}
      disabled={saving}
      onClick={() => {
        setReason("");
        setOpen(false);
      }}
    >
      Cancel
    </button>
  );
  return (
    <form
      className={`${phone ? "msh-form" : "renewal-upload"} count-unknown`}
      aria-label="Mark count unknown"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!reason.trim() || saving) return;
        setSaving(true);
        try {
          await onMark(reason.trim());
        } finally {
          setSaving(false);
        }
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
      <div className={phone ? "msh-form-actions" : "chart-actions count-actions"}>
        {/* The way back stands first on the phone, as on its other forms. */}
        {phone && cancel}
        <button type="submit" className={secondary} disabled={!reason.trim() || saving}>
          Mark count unknown
        </button>
        {!phone && cancel}
      </div>
    </form>
  );
}
