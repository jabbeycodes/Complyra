import { useState } from "react";
import { LocalApi } from "../../data/localApi";
import PasswordField from "../../components/PasswordField";
import "./candidateIntake.css";

export default function PublicEmployeeActivation({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [activated, setActivated] = useState(false);

  return <main className="candidate-intake candidate-intake-public">
    <h1>Activate your employee account</h1>
    {activated ? <div role="status">
      <p>Your account is active. Sign in with the provider code and username from HR.</p>
      <a href={window.location.pathname}>Go to sign in</a>
    </div> : <form onSubmit={async (event) => {
      event.preventDefault();
      if (password !== confirmation) { setError("Passwords must match."); return; }
      setBusy(true);
      setError("");
      try {
        const url = import.meta.env.VITE_SUPABASE_URL;
        const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
        if (url && key) {
          const response = await fetch(`${url}/functions/v1/invite-member`, {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: key },
            referrerPolicy: "no-referrer",
            cache: "no-store",
            body: JSON.stringify({ action: "activate", token, password }),
          });
          const data = await response.json();
          if (!response.ok || !data.activated) throw new Error(data.error ?? "Account activation failed.");
        } else if (import.meta.env.VITE_DEMO_MODE === "1" || !import.meta.env.PROD) {
          await new LocalApi().activateDemoEmployee(token, password);
        } else {
          throw new Error("Account activation is unavailable.");
        }
        setPassword("");
        setConfirmation("");
        setActivated(true);
        window.history.replaceState(null, "", window.location.pathname + window.location.search);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : "Account activation failed.");
      } finally {
        setBusy(false);
      }
    }}>
      <PasswordField label="Choose a password" value={password} onChange={setPassword}
        minLength={12} autoComplete="new-password" required />
      <PasswordField label="Confirm password" value={confirmation} onChange={setConfirmation}
        minLength={12} autoComplete="new-password" required />
      {error && <p role="alert">{error}</p>}
      <button className="button primary" disabled={busy}>{busy ? "Activating…" : "Activate account"}</button>
    </form>}
  </main>;
}
