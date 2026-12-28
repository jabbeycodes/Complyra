import { useState } from "react";
import { useIdlePolicy } from "../../security/IdleSession";
import {
  DEFAULT_IDLE_TIMEOUT_MINUTES,
  MAX_IDLE_TIMEOUT_MINUTES,
  MIN_IDLE_TIMEOUT_MINUTES,
  validIdleTimeout,
} from "../../security/inactivity";

export default function IdleTimeoutSettings({
  canEdit, onSaved,
}: {
  canEdit: boolean;
  onSaved: (message: string) => void;
}) {
  const policy = useIdlePolicy();
  const [draft, setDraft] = useState<{ minutes: string; disabled: boolean }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!policy?.ready) return <p role="status">Loading idle timeout…</p>;

  const { minutes: saved, save: savePolicy } = policy;
  const disabled = draft?.disabled ?? saved === null;
  const minutes = draft?.minutes ?? String(saved ?? DEFAULT_IDLE_TIMEOUT_MINUTES);

  async function save() {
    const value = disabled ? null : Number(minutes);
    if (!validIdleTimeout(value)) {
      setError(`Enter a whole number from ${MIN_IDLE_TIMEOUT_MINUTES} to ${MAX_IDLE_TIMEOUT_MINUTES} minutes.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      await savePolicy(value);
      setDraft(undefined);
      onSaved("Idle timeout saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the idle timeout.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="settings-row">
      <span>
        <strong>Idle session timeout</strong>
        <small>Signs out everyone in this agency after their session is idle for the selected time.</small>
        {!canEdit && <small>{saved === null ? "Disabled" : `${saved} minutes`}</small>}
        {!canEdit && saved === null && <small>Disabling automatic sign-out reduces kiosk safety.</small>}
      </span>
      {canEdit && (
        <form className="idle-timeout-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
          <label>
            Idle timeout (minutes)
            <input
              type="number"
              min={MIN_IDLE_TIMEOUT_MINUTES}
              max={MAX_IDLE_TIMEOUT_MINUTES}
              step={1}
              required
              value={minutes}
              onChange={(event) => setDraft({ disabled, minutes: event.target.value })}
              disabled={disabled || busy}
            />
          </label>
          <label>
            <input
              type="checkbox"
              checked={disabled}
              onChange={(event) => setDraft({ disabled: event.target.checked, minutes })}
              disabled={busy}
              aria-describedby="idle-timeout-safety"
            />
            Disable automatic sign-out
          </label>
          <small id="idle-timeout-safety">Disabling automatic sign-out reduces kiosk safety.</small>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button" disabled={busy || !draft}>Save idle timeout</button>
        </form>
      )}
    </div>
  );
}
