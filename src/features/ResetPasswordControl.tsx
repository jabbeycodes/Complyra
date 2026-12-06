import { useEffect, useState } from "react";
import { useData } from "../data/DataProvider";
import { canResetStaffPassword } from "../data/passwordRecovery";
import OneTimeSecret from "../components/OneTimeSecret";

export default function ResetPasswordControl({
  userId,
  name,
  roleKey,
  onReset,
}: {
  userId: string;
  name: string;
  roleKey: string;
  onReset: (message: string) => void;
}) {
  const { api, session } = useData();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [history, setHistory] = useState<{ detail: string; createdAt: string }[]>([]);
  const canView = Boolean(session && canResetStaffPassword(session.roleKey));
  const canReset = session && session.userId !== userId && canResetStaffPassword(session.roleKey, roleKey);

  useEffect(() => {
    if (!canView) return;
    let current = true;
    setHistoryError("");
    api.listStaffPasswordResets(userId)
      .then((rows) => { if (current) setHistory(rows); })
      .catch(() => { if (current) setHistoryError("Could not load password reset history."); });
    return () => { current = false; };
  }, [api, canView, userId, link]);

  if (!canView) return null;
  return (
    <div>
      {link ? (
        <div className="form-help">
          Share this one-time link with {name}. It expires in one hour.
          <OneTimeSecret value={link} hiddenLabel="Link hidden" kind="link" onDone={() => setLink("")} />
        </div>
      ) : canReset && (confirming ? (
        <div>
          <p>This will sign {name} out and disable their current password immediately.</p>
          <label className="form-label">
            Reason for reset
            <textarea value={reason} onChange={(event) => setReason(event.target.value)}
              required maxLength={1000} disabled={busy} />
          </label>
          <button className="button primary" type="button" disabled={busy || !reason.trim()}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const result = await api.resetMemberPassword(userId, reason.trim(), true);
                setLink(result.link);
                setReason("");
                setConfirming(false);
                onReset(`Password reset link issued for ${name}.`);
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}>
            {busy ? "Resetting…" : "Confirm password reset"}
          </button>
          <button className="button" type="button" disabled={busy} onClick={() => {
            setConfirming(false);
            setReason("");
            setError("");
          }}>Cancel</button>
        </div>
      ) : (
        <button className="text-button" type="button" onClick={() => setConfirming(true)}>
          Reset password
        </button>
      ))}
      {error && <p className="inline-error" role="alert">{error}</p>}
      <h4>Password reset history</h4>
      {historyError ? <p role="alert">{historyError}</p> : history.length ? (
        <ul>
          {history.map((entry, index) => (
            <li key={`${entry.createdAt}-${index}`}>
              <time dateTime={entry.createdAt}>{new Date(entry.createdAt).toLocaleString()}</time>
              {" · "}{entry.detail}
            </li>
          ))}
        </ul>
      ) : <p className="cell-sub">No password resets recorded.</p>}
    </div>
  );
}
