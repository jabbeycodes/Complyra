import { useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { Play, ShieldCheck } from "lucide-react";
import PasswordField from "../components/PasswordField";
import { useData } from "../data/DataProvider";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";
import type { CreateAgencyResult } from "../data/types";
import { normalizeAgencyCode } from "../data/agencyCode";

export default function LoginScreen({
  onSetup,
  prefill,
}: {
  onSetup?: () => void;
  prefill?: CreateAgencyResult | null;
}) {
  const { signIn, api } = useData();
  const [agencyCode, setAgencyCode] = useState(prefill?.agencyCode ?? "");
  const [username, setUsername] = useState(prefill?.username ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  const [recovering, setRecovering] = useState(false);
  const [requested, setRequested] = useState(false);

  async function enterDemo() {
    setDemoBusy(true);
    setError("");
    try {
      window.sessionStorage.setItem("complyrer-start-tour", "1");
      await signIn({
        agencyCode: DEMO_AGENCY_CODE,
        username: DEMO_ADMIN_USERNAME,
        password: DEMO_PASSWORD,
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDemoBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="login-brand">
          <ComplyRerWordmark size={36} />
        </div>
        <h1>{recovering ? "Forgot password" : "Sign in"}</h1>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              if (recovering) {
                await api.requestPasswordRecovery({ agencyCode, username }).catch(() => {});
                setRequested(true);
              } else {
                await signIn({ agencyCode, username, password });
              }
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label className="form-label">
            Provider code
            <input
              type="text"
              autoComplete="organization"
              value={agencyCode}
              onChange={(e) => setAgencyCode(normalizeAgencyCode(e.target.value))}
              placeholder="EVERGREEN-MO"
              required
            />
          </label>
          <label className="form-label">
            Username
            <input
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              required
            />
          </label>
          {!recovering && (
            <PasswordField
              id="login-password"
              label="Password"
              value={password}
              onChange={setPassword}
              autoComplete="current-password"
              required
            />
          )}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary full" type="submit" disabled={busy || demoBusy}>
            {recovering ? (busy ? "Sending…" : "Send recovery link") : (
              <><ShieldCheck size={17} /> {busy ? "Signing in…" : "Sign in"}</>
            )}
          </button>
        </form>
        {requested && recovering && (
          <p role="status">If the account has a recovery email on file, a link will be sent there.</p>
        )}
        <button className="button full setup-link" type="button" disabled={busy || demoBusy} onClick={() => {
          setRecovering(!recovering);
          setPassword("");
          setError("");
          setRequested(false);
        }}>{recovering ? "Back to sign in" : "Forgot password?"}</button>
        {!recovering && (
          <>
            {onSetup && (
              <button className="button full setup-link" type="button" onClick={onSetup}>
                Set up an agency
              </button>
            )}
            <div className="login-demo">
              <button
                type="button"
                className="button full"
                onClick={enterDemo}
                disabled={busy || demoBusy}
              >
                <Play size={17} aria-hidden="true" />{" "}
                {demoBusy ? "Loading demo…" : "Explore the interactive demo"}
              </button>
              <small>Fictional Evergreen Care data — no sign-up needed.</small>
            </div>
            <nav className="login-legal" aria-label="Legal">
              <a href="/privacy">Privacy</a>
              <a href="/terms">Terms</a>
              <a href="/security">Security</a>
              <a href="/site#contact">Book a demo</a>
            </nav>
            <div className="login-demo-cred">
              <strong>Demo access</strong>
              <p>
                Fictional demo data. Sign in manually with these, or use the
                interactive demo button above.
              </p>
              <dl>
                <div>
                  <dt>Provider code</dt>
                  <dd>{DEMO_AGENCY_CODE}</dd>
                </div>
                <div>
                  <dt>Username</dt>
                  <dd>{DEMO_ADMIN_USERNAME}</dd>
                </div>
                <div>
                  <dt>Password</dt>
                  <dd>{DEMO_PASSWORD}</dd>
                </div>
              </dl>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
