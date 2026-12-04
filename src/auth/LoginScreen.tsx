import { useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { Play, ShieldCheck } from "lucide-react";
import PasswordField from "../components/PasswordField";
import { useData } from "../data/DataProvider";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";
import type { CreateAgencyResult } from "../data/types";
import { normalizeAgencyCode } from "../data/agencyCode";
import { publicSiteUrl, showsDemoAccess } from "../mobile/native";

export default function LoginScreen({
  onSetup,
  prefill,
}: {
  onSetup?: () => void;
  prefill?: CreateAgencyResult | null;
}) {
  const { signIn } = useData();
  const [agencyCode, setAgencyCode] = useState(prefill?.agencyCode ?? "");
  const [username, setUsername] = useState(prefill?.username ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [demoBusy, setDemoBusy] = useState(false);
  // Website only: store builds must not print a shared demo password.
  const demoAccess = showsDemoAccess();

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
        <h1>Sign in</h1>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              await signIn({ agencyCode, username, password });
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
          <PasswordField
            id="login-password"
            label="Password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            required
          />
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <button className="button primary full" type="submit" disabled={busy || demoBusy}>
            <ShieldCheck size={17} /> {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
        {onSetup && (
          <button className="button full setup-link" type="button" onClick={onSetup}>
            Set up an agency
          </button>
        )}
        {demoAccess && (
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
        )}
        <nav className="login-legal" aria-label="Legal">
          <a href={publicSiteUrl("/privacy")}>Privacy</a>
          <a href={publicSiteUrl("/terms")}>Terms</a>
          <a href={publicSiteUrl("/security")}>Security</a>
          <a href={publicSiteUrl("/site#contact")}>Book a demo</a>
        </nav>
        {demoAccess && (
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
        )}
      </div>
    </div>
  );
}
