import { useEffect, useId, useState } from "react";
import { useData } from "../../data/DataProvider";
import { AGENCY_TIMEZONES, agencyIdentityFields, normalizeAgencyIdentity, type AgencyIdentity } from "../../data/agencyIdentity";

/** T648: what each detail is for, so nobody has to guess what to type. */
const HELP: Partial<Record<keyof AgencyIdentity, string>> = {
  providerType: "For example: residential, day program or in-home support.",
  licenseNumber: "Leave this blank if you do not have it yet.",
  timezone: "Used on documents. Reminders still run on Central time.",
};

export function AgencyIdentityFields({ value, onChange, omit = [] }: {
  value: AgencyIdentity;
  onChange: (value: AgencyIdentity) => void;
  /** Fields the screen already asks for elsewhere. */
  omit?: readonly (keyof AgencyIdentity)[];
}) {
  const helpId = useId();
  return (
    <div className="form-two">
      {agencyIdentityFields.filter(({ key }) => !omit.includes(key)).map(({ key, label, type }) => {
        const describedBy = HELP[key] ? `${helpId}-${key}` : undefined;
        const change = (next: string) => onChange({ ...value, [key]: next });
        return (
          <label className="form-label" key={key}>
            {label}
            {key === "timezone" ? (
              <select value={value.timezone} aria-describedby={describedBy} onChange={(event) => change(event.target.value)}>
                <option value="">Choose a time zone</option>
                {/* A zone saved before this was a list stays as it was typed. */}
                {value.timezone && !AGENCY_TIMEZONES.some((zone) => zone.value === value.timezone) && (
                  <option value={value.timezone}>{value.timezone}</option>
                )}
                {AGENCY_TIMEZONES.map((zone) => (
                  <option key={zone.value} value={zone.value}>{zone.label}</option>
                ))}
              </select>
            ) : (
              <input
                type={type}
                value={value[key]}
                maxLength={240}
                aria-describedby={describedBy}
                onChange={(event) => change(event.target.value)}
              />
            )}
            {HELP[key] && <span className="form-help" id={describedBy}>{HELP[key]}</span>}
          </label>
        );
      })}
    </div>
  );
}

export default function AgencyIdentitySettings({ onSaved }: { onSaved: (message: string) => void }) {
  const { api, session, refresh } = useData();
  const [identity, setIdentity] = useState(() => normalizeAgencyIdentity(session?.agencyIdentity));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const agencyId = session?.agencyId;
  useEffect(() => {
    setIdentity(normalizeAgencyIdentity(session?.agencyIdentity));
  }, [agencyId, session?.agencyIdentity]);

  if (!session || (session.role !== "administrator" && session.roleKey !== "compliance_admin")) return null;
  return (
    <form className="setup-form" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      setBusy(true);
      setError("");
      try {
        await api.updateAgencyIdentity(identity);
        await refresh();
        onSaved("Organization details saved.");
      } catch (error) {
        setError((error as Error).message);
      } finally {
        setBusy(false);
      }
    }}>
      <label className="form-label">
        Legal agency name
        <input value={session.agencyName} readOnly />
      </label>
      <fieldset disabled={busy}>
        <legend>Optional organization details</legend>
        <AgencyIdentityFields value={identity} onChange={setIdentity} />
      </fieldset>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button className="button primary" type="submit" disabled={busy}>
        {busy ? "Saving…" : "Save organization details"}
      </button>
    </form>
  );
}
