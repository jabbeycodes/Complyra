import { useId, useState } from "react";
import "./settings.css";

/**
 * Settings → Your account → Delete my account (Apple App Store guideline
 * 5.1.1(v)). One row; opening it explains what is removed and what is kept,
 * and the person types DELETE to confirm. onDelete signs them out on success.
 */
export function DeleteAccountSection({
  onDelete,
  initialOpen = false,
  initialTyped = "",
}: {
  onDelete: () => Promise<void>;
  /** Test/SSR seeds. */
  initialOpen?: boolean;
  initialTyped?: string;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [typed, setTyped] = useState(initialTyped);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputId = useId();
  const confirmed = typed.trim() === "DELETE";

  async function remove() {
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      await onDelete();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="settings-row delete-account">
      <span>
        <strong>Delete my account</strong>
        <small>Remove your sign-in and personal details from Complyrer.</small>
      </span>
      {!open ? (
        <button className="button" type="button" onClick={() => setOpen(true)}>
          Delete my account
        </button>
      ) : (
        <div className="delete-account-confirm">
          <ul>
            <li>You will be signed out on every device and can't sign in again.</li>
            <li>Your email, username and saved signature are removed, and you leave your agency.</li>
            <li>
              Records you already signed (medication records, notes, timecards)
              stay with your agency under your name, as Medicaid and DMH rules
              require.
            </li>
            <li>Your agency's administrators are told.</li>
          </ul>
          <label htmlFor={inputId}>Type DELETE to confirm</label>
          <input
            id={inputId}
            value={typed}
            autoComplete="off"
            autoCapitalize="characters"
            onChange={(e) => setTyped(e.target.value)}
            disabled={busy}
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="delete-account-actions">
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                setTyped("");
                setError("");
              }}
            >
              Cancel
            </button>
            <button
              className="button danger"
              type="button"
              disabled={!confirmed || busy}
              onClick={() => void remove()}
            >
              {busy ? "Deleting…" : "Delete my account"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
