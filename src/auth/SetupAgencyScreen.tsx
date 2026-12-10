import { AgencyIdentityFields } from "../features/settings/AgencyIdentityFields";
import { normalizeAgencyIdentity } from "../data/agencyIdentity";
import { useLayoutEffect, useMemo, useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { Building2, CircleAlert } from "lucide-react";
import { useData } from "../data/DataProvider";
import { buildAgencyCode, suggestAgencySlug } from "../data/agencyCode";
import { US_STATES } from "../data/usStates";
import type { CreateAgencyResult } from "../data/types";
import PasswordField from "../components/PasswordField";
import OneTimeSecret from "../components/OneTimeSecret";

export type CreatedAgencyCredentials = CreateAgencyResult & {
  tempPassword: string;
};

/**
 * The post-submit confirmation. The password is a one-time
 * handover: it renders only through OneTimeSecret (masked by default,
 * explicit Show/Copy) and leaves the screen for good when the creator
 * continues to sign in — it is never echoed in plain text.
 */
export function AgencyCreatedView({
  created,
  onContinue,
}: {
  created: CreatedAgencyCredentials;
  onContinue: () => void;
}) {
  const pending = created.status === "pending";
  return (
    <div className="login-shell login-signin">
      <div className="login-card login-split login-solo">
        <div className="login-main">
          <div className="login-brand">
            <ComplyRerWordmark size={36} />
          </div>
          <h1>{pending ? "Submitted for review" : "Agency is ready"}</h1>
          <p className="login-intro">
            {pending
              ? "ComplyRer will review this agency before staff can open care records. Save these first-administrator credentials."
              : "Save these credentials. You’ll choose a new password at first sign-in."}
          </p>
          <dl className="ack-meta">
            <div>
              <dt>Provider code</dt>
              <dd>
                <strong>{created.agencyCode}</strong>
              </dd>
            </div>
            <div>
              <dt>Username</dt>
              <dd>
                <strong>{created.username}</strong>
              </dd>
            </div>
            <div>
              <dt>Password</dt>
              <dd>
                <OneTimeSecret value={created.tempPassword} />
              </dd>
            </div>
          </dl>
          <button
            className="button primary full login-submit"
            type="button"
            onClick={onContinue}
          >
            Continue to sign in
          </button>
        </div>
      </div>
    </div>
  );
}

export default function SetupAgencyScreen({
  onBack,
  onCreated,
}: {
  onBack: () => void;
  onCreated: (result: CreateAgencyResult) => void;
}) {
  const { api } = useData();
  const [name, setName] = useState("");
  const [agencyIdentity, setAgencyIdentity] = useState(normalizeAgencyIdentity());
  const [stateCode, setStateCode] = useState("MO");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [adminFullName, setAdminFullName] = useState("");
  const [adminUsername, setAdminUsername] = useState("");
  const [adminTempPassword, setAdminTempPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<
    (CreateAgencyResult & { tempPassword: string }) | null
  >(null);

  // The confirmation replaces the form in place: open it at its top, not
  // at the Submit button's scroll depth.
  useLayoutEffect(() => {
    if (created) window.scrollTo(0, 0);
  }, [created]);

  const agencyCode = useMemo(
    () => (slug && stateCode ? buildAgencyCode(slug, stateCode) : ""),
    [slug, stateCode],
  );

  if (created) {
    return (
      <AgencyCreatedView
        created={created}
        onContinue={() => onCreated(created)}
      />
    );
  }

  return (
    <div className="login-shell login-signin">
      <div className="login-card login-split login-solo">
        <div className="login-main">
          <div className="login-brand">
            <ComplyRerWordmark size={36} />
          </div>
          <h1>Set up an agency</h1>
          <p className="login-intro">
            Create the provider code and the first administrator. ComplyRer reviews
            self-serve setups before the workspace opens.
          </p>
          <form
            className="login-form"
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setError("");
              try {
                const result = await api.createAgency({
                  name,
                  agencyIdentity,
                  stateCode,
                  slug,
                  adminFullName,
                  adminUsername,
                  adminTempPassword,
                  provisionedBy: "self",
                });
                setCreated({ ...result, tempPassword: adminTempPassword });
                // The confirmation holds the only copy now; the form field
                // must not keep the password around after submit.
                setAdminTempPassword("");
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label className="form-label">
              Agency name
              <input
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  if (!slugTouched) setSlug(suggestAgencySlug(e.target.value));
                }}
                required
              />
            </label>
            <label className="form-label">
              Home state
              <select
                value={stateCode}
                onChange={(e) => setStateCode(e.target.value)}
              >
                {US_STATES.map((state) => (
                  <option key={state.code} value={state.code}>
                    {state.name} ({state.code})
                  </option>
                ))}
              </select>
            </label>
            <label className="form-label">
              Short name for the provider code
              <input
                value={slug}
                onChange={(e) => {
                  setSlugTouched(true);
                  setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ""));
                }}
                required
              />
            </label>
            <p className="form-help">
              Staff will sign in with{" "}
              <strong>{agencyCode || "SHORTNAME-ST"}</strong>. This cannot change
              later.
            </p>
            <details className="login-disclosure">
              <summary>Optional organization details</summary>
              <AgencyIdentityFields value={agencyIdentity} onChange={setAgencyIdentity} />
            </details>
            <label className="form-label">
              First administrator name
              <input
                value={adminFullName}
                onChange={(e) => {
                  setAdminFullName(e.target.value);
                  if (!adminUsername) {
                    setAdminUsername(
                      e.target.value
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, ".")
                        .replace(/^\.+|\.+$/g, ""),
                    );
                  }
                }}
                required
              />
            </label>
            <label className="form-label">
              Username
              <input
                value={adminUsername}
                onChange={(e) => setAdminUsername(e.target.value.toLowerCase())}
                required
              />
            </label>
            <PasswordField
              label="Password"
              value={adminTempPassword}
              onChange={setAdminTempPassword}
              minLength={8}
              required
            />
            <p className="form-help">Use at least 8 characters. You’ll choose a new password at first sign-in.</p>
            {error && (
              <p className="inline-error login-error" role="alert">
                <CircleAlert size={20} strokeWidth={2} aria-hidden="true" />
                <span>{error}</span>
              </p>
            )}
            <button className="button primary full login-submit" type="submit" disabled={busy}>
              <Building2 size={20} strokeWidth={2} aria-hidden="true" /> {busy ? "Submitting…" : "Submit agency"}
            </button>
          </form>
          <button className="button full login-outline login-back" type="button" onClick={onBack}>
            Back to sign in
          </button>
        </div>
      </div>
    </div>
  );
}
