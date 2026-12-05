import { useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import PasswordField from "../components/PasswordField";
import { useData } from "../data/DataProvider";
import { validRecoveryPassword } from "../data/passwordRecovery";

export default function SetPasswordScreen({ token }: { token: string }) {
  const { api, session, signOut } = useData();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [requestedBy, setRequestedBy] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand"><ComplyRerWordmark size={36} /></div>
        <h1>{requestedBy ? "Password updated" : "Set your password"}</h1>
        {requestedBy ? (
          <p role="status">{requestedBy} requested this password reset. Sign in with your new password.</p>
        ) : (
          <form onSubmit={async (event) => {
            event.preventDefault();
            if (!validRecoveryPassword(password)) {
              setError("Choose a password between 8 characters and 72 bytes.");
              return;
            }
            if (password !== confirm) {
              setError("Passwords must match.");
              return;
            }
            setBusy(true);
            setError("");
            try {
              setRequestedBy(await api.redeemPasswordRecovery(token, password));
              setPassword("");
              setConfirm("");
              window.history.replaceState(null, "", window.location.pathname);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}>
            <PasswordField id="recovery-password" label="New password" value={password}
              onChange={setPassword} autoComplete="new-password" required />
            <PasswordField id="recovery-confirm" label="Confirm new password" value={confirm}
              onChange={setConfirm} autoComplete="new-password" required />
            {error && <p className="inline-error" role="alert">{error}</p>}
            <button className="button primary full" disabled={busy}>
              {busy ? "Saving…" : "Set password"}
            </button>
          </form>
        )}
        <button className="button full setup-link" type="button" disabled={busy} onClick={async () => {
          if (session) await signOut().catch(() => {});
          if (window.location.hash) window.location.hash = "";
          else window.dispatchEvent(new HashChangeEvent("hashchange"));
        }}>Back to sign in</button>
      </div>
    </div>
  );
}
