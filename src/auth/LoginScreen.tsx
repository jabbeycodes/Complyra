import { useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { CircleAlert, Clock, House, Mail, ShieldCheck } from "lucide-react";
import { rememberedProviderCode, rememberProviderCode } from "./rememberedProvider";
import PasswordField from "../components/PasswordField";
import { useData } from "../data/DataProvider";
import { DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "../data/seed";
import { DEMO_PASSWORD } from "../data/types";
import type { CreateAgencyResult } from "../data/types";
import { normalizeAgencyCode } from "../data/agencyCode";
import loginPanelTall from "../assets/login-panel-tall.webp";
import loginPanelWide from "../assets/login-panel-wide.webp";
import { handleExternalLinkClick } from "../mobile/externalLink";
import { loginFooterLinks } from "./loginLinks";
import LoginSetupEntry from "./LoginSetupEntry";
import { showsDemoAccess } from "../mobile/native";
import { SESSION_ENDED_NOTICE, takeSessionEnded } from "./sessionEndedNotice";

export default function LoginScreen({
  prefill,
}: {
  prefill?: CreateAgencyResult | null;
}) {
  const { signIn, api, error: sessionError } = useData();
  const [agencyCode, setAgencyCode] = useState(() => prefill?.agencyCode ?? rememberedProviderCode());
  const [username, setUsername] = useState(prefill?.username ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Website only: store builds must not print a shared demo password.
  const demoAccess = showsDemoAccess();
  const [recovering, setRecovering] = useState(false);
  const [requested, setRequested] = useState(false);
  // Read once: the session ended on its own (not a deliberate sign-out).
  const [sessionEnded] = useState(() => takeSessionEnded());

  return (
    <div className="login-shell login-signin">
      <div className="login-card login-split">
        <div className="login-panel">
          <div className="login-brand">
            <ComplyRerWordmark size={36} />
          </div>
          <div className="login-panel-photo" aria-hidden="true">
            <picture>
              <source media="(min-width: 900px)" srcSet={loginPanelTall} width={960} height={2880} />
              <img src={loginPanelWide} alt="" width={2160} height={1080} />
            </picture>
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
          {sessionEnded && !recovering && (
            <p className="inline-error login-error login-session-ended" role="status" data-testid="login-session-ended">
              <Clock size={20} strokeWidth={2} aria-hidden="true" />
              <span>{SESSION_ENDED_NOTICE}</span>
            </p>
          )}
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
                  rememberProviderCode(agencyCode);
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
                placeholder="Your agency’s code"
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
            {(error || sessionError) && (
              <p className="inline-error login-error" role="alert">
                <CircleAlert size={20} strokeWidth={2} aria-hidden="true" />
                <span>{error || sessionError}</span>
              </p>
            )}
            <button className="button primary full login-submit" type="submit" disabled={busy}>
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
          <button className="button full login-quiet" type="button" disabled={busy} onClick={() => {
            setRecovering(!recovering);
            setPassword("");
            setError("");
            setRequested(false);
          }}>{recovering ? "Back to sign in" : "Forgot password?"}</button>
          {!recovering && <LoginSetupEntry />}
          {!recovering && (
            <div className="login-secondary">
              <nav className="login-legal" aria-label="Legal">
                {loginFooterLinks().map(({ label, href }) => (
                  <a
                    key={label}
                    href={href}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(event) => handleExternalLinkClick(event, href)}
                  >
                    {label}
                  </a>
                ))}
              </nav>
              {demoAccess && (
              <div className="login-demo-cred">
                <strong>Demo access</strong>
                <p>
                  Fictional demo data. Sign in with these to look around.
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
