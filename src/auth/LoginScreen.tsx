import { useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { CircleAlert, Clock, House, Mail, Play, ShieldCheck } from "lucide-react";
import PasswordField from "../components/PasswordField";
import { useData } from "../data/DataProvider";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";
import type { CreateAgencyResult } from "../data/types";
import { normalizeAgencyCode } from "../data/agencyCode";
import loginPanelPhoto from "../assets/login-panel.webp";
import { publicSiteUrl, showsDemoAccess } from "../mobile/native";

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
  // Website only: store builds must not print a shared demo password.
  const demoAccess = showsDemoAccess();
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
    <div className="login-shell login-signin">
      <div className="login-card login-split">
        <div className="login-panel">
          <div className="login-brand">
            <ComplyRerWordmark size={36} />
          </div>
          <div className="login-panel-photo" aria-hidden="true">
            <img src={loginPanelPhoto} alt="" />
          </div>
          <div className="login-panel-copy">
            <p className="login-panel-lede">
              ComplyRer keeps your care team's records, training and daily work in one place.
            </p>
            <ul className="login-trust">
              <li>
                <span className="login-trust-icon" aria-hidden="true">
                  <ShieldCheck size={20} strokeWidth={2} />
                </span>
                Your records stay private
              </li>
              <li>
                <span className="login-trust-icon" aria-hidden="true">
                  <Clock size={20} strokeWidth={2} />
                </span>
                Sign in and get straight to your shift
              </li>
              <li>
                <span className="login-trust-icon" aria-hidden="true">
                  <House size={20} strokeWidth={2} />
                </span>
                Built for care teams
              </li>
            </ul>
          </div>
        </div>
        <div className="login-main">
          <h1>{recovering ? "Forgot password" : "Sign in"}</h1>
          <form
            className="login-form"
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
              <p className="inline-error login-error" role="alert">
                <CircleAlert size={20} strokeWidth={2} aria-hidden="true" />
                <span>{error}</span>
              </p>
            )}
            <button className="button primary full login-submit" type="submit" disabled={busy || demoBusy}>
              {recovering ? (busy ? "Sending…" : "Send recovery link") : (
                <><ShieldCheck size={20} strokeWidth={2} aria-hidden="true" /> {busy ? "Signing in…" : "Sign in"}</>
              )}
            </button>
          </form>
          {requested && recovering && (
            <p className="login-status" role="status">
              <Mail size={20} strokeWidth={2} aria-hidden="true" />
              <span>If the account has a recovery email on file, a link will be sent there.</span>
            </p>
          )}
          <button className="button full setup-link login-quiet" type="button" disabled={busy || demoBusy} onClick={() => {
            setRecovering(!recovering);
            setPassword("");
            setError("");
            setRequested(false);
          }}>{recovering ? "Back to sign in" : "Forgot password?"}</button>
          {!recovering && (
            <div className="login-secondary">
              {onSetup && (
                <button className="button full setup-link login-quiet" type="button" onClick={onSetup}>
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
                  <Play size={20} strokeWidth={2} aria-hidden="true" />{" "}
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
          )}
        </div>
      </div>
    </div>
  );
}
