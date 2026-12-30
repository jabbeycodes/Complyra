import { AgencyIdentityFields } from "../features/settings/AgencyIdentityFields";
import { normalizeAgencyIdentity } from "../data/agencyIdentity";
import { useLayoutEffect, useRef, useState } from "react";
import { ComplyRerWordmark } from "../brand/ComplyrerBrand";
import { Building2, CircleAlert } from "lucide-react";
import { useData } from "../data/DataProvider";
import { buildAgencyCode, suggestAgencySlug } from "../data/agencyCode";
import { US_STATES } from "../data/usStates";
import type { CreateAgencyResult } from "../data/types";
import PasswordField from "../components/PasswordField";
import OneTimeSecret from "../components/OneTimeSecret";
import {
  AGENCY_SETUP_FIELDS,
  agencySetupProblems,
  suggestUsername,
  type AgencySetupField,
} from "./agencySetupForm";
import FormField, { FieldTag } from "../components/FormField";
import { ReviewFacts, SetupRoadmap } from "./SetupRoadmap";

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
              ? "Write these down now. You need all three to sign in, and the password is not shown again."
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
          {pending && (
            <div className="setup-after">
              <SetupRoadmap current={2} />
              <ReviewFacts agencyCode={created.agencyCode} />
            </div>
          )}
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
  // T647: no state is assumed. It becomes part of the permanent code.
  const [stateCode, setStateCode] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [adminFullName, setAdminFullName] = useState("");
  const [adminUsername, setAdminUsername] = useState("");
  const [usernameTouched, setUsernameTouched] = useState(false);
  const [adminTempPassword, setAdminTempPassword] = useState("");
  const [error, setError] = useState("");
  const [codeTaken, setCodeTaken] = useState("");
  const [busy, setBusy] = useState(false);
  // A field shows its problem once it was filled in and left, or once the
  // form was sent; never while it is still untouched.
  const [left, setLeft] = useState<Partial<Record<AgencySetupField, boolean>>>({});
  const [tried, setTried] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const [created, setCreated] = useState<
    (CreateAgencyResult & { tempPassword: string }) | null
  >(null);

  // The confirmation replaces the form in place: open it at its top, not
  // at the Submit button's scroll depth.
  useLayoutEffect(() => {
    if (created) window.scrollTo(0, 0);
  }, [created]);

  // The code the server refused stays marked until it is changed.
  const agencyCode = slug && stateCode ? buildAgencyCode(slug, stateCode) : "";
  const values = {
    name,
    stateCode,
    slug,
    adminFullName,
    adminUsername,
    adminTempPassword,
    email: agencyIdentity.email,
  };
  const problems = agencySetupProblems(values);
  const shown = (field: AgencySetupField) => {
    if (tried || left[field]) {
      if (problems[field]) return problems[field];
    }
    return field === "slug" && codeTaken && codeTaken === agencyCode
      ? `${codeTaken} is already in use. Try a different short name.`
      : undefined;
  };
  const leave = (field: AgencySetupField) => () => {
    if (values[field]) setLeft((before) => ({ ...before, [field]: true }));
  };
  const focusField = (field: AgencySetupField) =>
    form.current?.querySelector<HTMLElement>(`[data-field="${field}"] :is(input, select)`)?.focus();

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
          <SetupRoadmap current={1} brief />
          <form
            ref={form}
            className="login-form"
            noValidate
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              setTried(true);
              setError("");
              const first = AGENCY_SETUP_FIELDS.find((field) => problems[field]);
              if (first) {
                focusField(first);
                return;
              }
              setBusy(true);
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
                if ((err as { code?: string }).code === "code_in_use") {
                  setCodeTaken(agencyCode);
                  focusField("slug");
                } else {
                  setError((err as Error).message);
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            <h2>Your agency</h2>
            <p className="form-help setup-needed">
              Fill in every field marked Required. You can leave the Optional ones blank.
            </p>
            <div data-field="name">
              <FormField label="Agency name" error={shown("name")}>
                {(control) => (
                  <input
                    {...control}
                    autoComplete="organization"
                    value={name}
                    onBlur={leave("name")}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (!slugTouched) setSlug(suggestAgencySlug(e.target.value));
                    }}
                    required
                  />
                )}
              </FormField>
            </div>
            <div data-field="stateCode">
              <FormField
                label="Home state"
                hint="The state your agency is based in. It becomes the end of your provider code and cannot be changed later."
                error={shown("stateCode")}
              >
                {(control) => (
                  <select
                    {...control}
                    value={stateCode}
                    onBlur={leave("stateCode")}
                    onChange={(e) => setStateCode(e.target.value)}
                    required
                  >
                    <option value="">Choose a state</option>
                    {US_STATES.map((state) => (
                      <option key={state.code} value={state.code}>
                        {state.name} ({state.code})
                      </option>
                    ))}
                  </select>
                )}
              </FormField>
            </div>
            <div data-field="slug">
              <FormField
                label="Short name for the provider code"
                hint={
                  <>
                    We suggest one from your agency name. You can change it now, but not later.
                    <ul>
                      <li>2 to 20 letters or numbers</li>
                      <li>No spaces, dashes or symbols. We take them out as you type.</li>
                      <li>Not already used by another agency in your state</li>
                    </ul>
                  </>
                }
                error={shown("slug")}
              >
                {(control) => (
                  <input
                    {...control}
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    maxLength={20}
                    value={slug}
                    onBlur={leave("slug")}
                    onChange={(e) => {
                      setSlugTouched(true);
                      setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]/g, ""));
                    }}
                    required
                  />
                )}
              </FormField>
            </div>
            <p className="setup-code">
              {agencyCode ? "Your provider code" : "Your provider code will look like this"}{" "}
              <strong>{agencyCode || `${slug.toUpperCase() || "SHORTNAME"}-${stateCode || "STATE"}`}</strong>
              Everyone at your agency types this to sign in. It cannot be changed later.
            </p>
            <div data-field="email">
              <FormField
                label="Agency email"
                optional
                hint="So we can reach you about the review. It also appears on your documents."
                error={shown("email")}
              >
                {(control) => (
                  <input
                    {...control}
                    type="email"
                    autoComplete="email"
                    maxLength={240}
                    value={agencyIdentity.email}
                    onBlur={leave("email")}
                    onChange={(e) => setAgencyIdentity({ ...agencyIdentity, email: e.target.value })}
                  />
                )}
              </FormField>
            </div>
            <FormField label="Agency phone" optional hint="Another way to reach you about the review.">
              {(control) => (
                <input
                  {...control}
                  type="tel"
                  autoComplete="tel"
                  maxLength={240}
                  value={agencyIdentity.phone}
                  onChange={(e) => setAgencyIdentity({ ...agencyIdentity, phone: e.target.value })}
                />
              )}
            </FormField>
            <details className="login-disclosure">
              <summary>Optional organization details</summary>
              <p className="form-help">
                These print on your documents. You can add or change them later in Settings.
              </p>
              <AgencyIdentityFields
                value={agencyIdentity}
                onChange={setAgencyIdentity}
                omit={["email", "phone"]}
              />
            </details>
            <h2>The first administrator</h2>
            <p className="form-help setup-needed">
              This person signs in first and adds everyone else.
            </p>
            <div data-field="adminFullName">
              <FormField label="First administrator name" error={shown("adminFullName")}>
                {(control) => (
                  <input
                    {...control}
                    autoComplete="name"
                    value={adminFullName}
                    onBlur={leave("adminFullName")}
                    onChange={(e) => {
                      setAdminFullName(e.target.value);
                      if (!usernameTouched) setAdminUsername(suggestUsername(e.target.value));
                    }}
                    required
                  />
                )}
              </FormField>
            </div>
            <div data-field="adminUsername">
              <FormField
                label="Username"
                hint="3 to 40 letters, numbers or dots. No spaces."
                error={shown("adminUsername")}
              >
                {(control) => (
                  <input
                    {...control}
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={adminUsername}
                    onBlur={leave("adminUsername")}
                    onChange={(e) => {
                      setUsernameTouched(true);
                      setAdminUsername(e.target.value.toLowerCase());
                    }}
                    required
                  />
                )}
              </FormField>
            </div>
            <div data-field="adminTempPassword" onBlur={leave("adminTempPassword")}>
              <PasswordField
                label="Password"
                tag={<FieldTag />}
                hint="At least 8 characters. You choose a new one the first time you sign in."
                error={shown("adminTempPassword")}
                value={adminTempPassword}
                onChange={setAdminTempPassword}
                minLength={8}
                required
              />
            </div>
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
          <div className="setup-after">
            <ReviewFacts />
          </div>
          <button className="button full login-outline login-back" type="button" onClick={onBack}>
            Back to sign in
          </button>
        </div>
      </div>
    </div>
  );
}
