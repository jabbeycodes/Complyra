/**
 * PHASE 8 — a family member opens the one-time link staff gave them and
 * chooses their own password. Same discipline as employee activation: the
 * link is single-use and expires; no password is ever chosen by staff or
 * sent in plain text.
 */
import { useState } from "react";
import { LocalApi } from "../../data/localApi";
import PasswordField from "../../components/PasswordField";
import "./family.css";

export default function PublicFamilyActivation({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ agencyCode: string; username: string } | null>(null);

  return (
    <main className="family-view family-activate">
      <div className="family-sections">
        <section className="family-card" aria-labelledby="family-activate-heading">
          <h1 id="family-activate-heading" className="family-activate-title">Set up your family access</h1>
          {done ? (
            <div role="status">
              <p>Your account is ready. To sign in, use:</p>
              <dl className="family-facts">
                <div className="family-fact"><dt>Provider code</dt><dd>{done.agencyCode}</dd></div>
                <div className="family-fact"><dt>Username</dt><dd>{done.username}</dd></div>
                <div className="family-fact"><dt>Password</dt><dd>The one you just chose</dd></div>
              </dl>
              <a className="button primary family-activate-go" href={window.location.pathname}>Go to sign in</a>
            </div>
          ) : (
            <form
              className="family-activate-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (password !== confirmation) {
                  setError("The two passwords do not match.");
                  return;
                }
                setBusy(true);
                setError("");
                try {
                  const url = import.meta.env.VITE_SUPABASE_URL;
                  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
                  let result: { agencyCode: string; username: string };
                  if (url && key) {
                    const response = await fetch(`${url}/functions/v1/viewer-access`, {
                      method: "POST",
                      headers: { "Content-Type": "application/json", apikey: key },
                      referrerPolicy: "no-referrer",
                      cache: "no-store",
                      body: JSON.stringify({ action: "activate", token, password }),
                    });
                    const data = await response.json();
                    if (!response.ok || !data.activated) throw new Error(data.error ?? "We could not set up your account.");
                    result = { agencyCode: data.agencyCode, username: data.username };
                  } else if (import.meta.env.VITE_DEMO_MODE === "1" || !import.meta.env.PROD) {
                    result = await new LocalApi().activateDemoViewer(token, password);
                  } else {
                    throw new Error("Account setup is unavailable.");
                  }
                  setPassword("");
                  setConfirmation("");
                  setDone(result);
                  window.history.replaceState(null, "", window.location.pathname + window.location.search);
                } catch (failure) {
                  setError(failure instanceof Error ? failure.message : "We could not set up your account.");
                } finally {
                  setBusy(false);
                }
              }}
            >
              <p>
                Choose a password to see the record you were given access to. Use at least 12
                characters. You will be able to read the record; you will not be able to change it.
              </p>
              <PasswordField label="Choose a password" value={password} onChange={setPassword}
                minLength={12} autoComplete="new-password" required />
              <PasswordField label="Type the password again" value={confirmation} onChange={setConfirmation}
                minLength={12} autoComplete="new-password" required />
              {error && <p role="alert" className="family-error">{error}</p>}
              <button className="button primary family-activate-go" disabled={busy}>
                {busy ? "Setting up…" : "Set up my access"}
              </button>
            </form>
          )}
        </section>
      </div>
    </main>
  );
}
