/**
 * The one-time "set your password" page an administrator's reset link (or
 * a self-service recovery email) opens. Signed out, outside the app shell.
 *
 * T495 (2026-12-18): the page answers every link on OPEN, the same
 * discipline as the family activation page —
 *   • a link whose token is cut short or malformed says so (it used to fall
 *     through to the staff Sign in page with no word of explanation);
 *   • an expired, used, or replaced link stops at a plain explanation — the
 *     server checks it without using it up;
 *   • only a link that can still be used shows the password form, whose
 *     submit the server checks again in full.
 */
import { useEffect, useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import PasswordField from "../components/PasswordField";
import { useData } from "../data/DataProvider";
import {
  RECOVERY_TOKEN_LENGTH,
  RESET_LINK_INCOMPLETE,
  RESET_LINK_UNAVAILABLE,
  validRecoveryPassword,
} from "../data/passwordRecovery";

type LinkState = "checking" | "ready" | "incomplete" | "unavailable";

export default function SetPasswordScreen({ token }: { token: string }) {
  const { api, session, signOut } = useData();
  const complete = new RegExp(`^[0-9a-f]{${RECOVERY_TOKEN_LENGTH}}$`).test(token);
  const [linkState, setLinkState] = useState<LinkState>(complete ? "checking" : "incomplete");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [requestedBy, setRequestedBy] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!complete) return;
    let live = true;
    // Only a definite "no" from the server dead-ends the page. Anything
    // uncertain (offline, an older server without the check) shows the form.
    const check = api.checkPasswordRecovery
      ? api.checkPasswordRecovery(token).catch(() => "ready" as const)
      : Promise.resolve("ready" as const);
    void check.then((state) => {
      if (live) setLinkState(state);
    });
    return () => {
      live = false;
    };
  }, [api, complete, token]);

  const deadEnd = linkState === "incomplete" || linkState === "unavailable";

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand"><ComplyRerWordmark size={36} /></div>
        <h1>{requestedBy ? "Password updated" : deadEnd ? "This link can’t be used" : "Set your password"}</h1>
        {requestedBy ? (
          <p role="status">{requestedBy} requested this password reset. Sign in with your new password.</p>
        ) : deadEnd ? (
          <div role="alert">
            <p className="inline-error">
              {linkState === "incomplete" ? RESET_LINK_INCOMPLETE : RESET_LINK_UNAVAILABLE}
            </p>
            <p>If you already set a new password with this link, sign in with it.</p>
          </div>
        ) : linkState === "checking" ? (
          <p role="status">Checking your link…</p>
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
        }}>{requestedBy ? "Go to sign in" : "Back to sign in"}</button>
      </div>
    </div>
  );
}
