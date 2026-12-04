import { useEffect, useId, useState } from "react";
import { useData } from "../../data/DataProvider";
import { agencyIdentityFields, normalizeAgencyIdentity, type AgencyIdentity } from "../../data/agencyIdentity";

export function AgencyIdentityFields({ value, onChange }: {
  value: AgencyIdentity;
  onChange: (value: AgencyIdentity) => void;
}) {
  const timezoneHelpId = useId();
  return (
    <div className="form-two">
      {agencyIdentityFields.map(({ key, label, type }) => (
        <label className="form-label" key={key}>
          {label}
          <input
            type={type}
            value={value[key]}
            maxLength={240}
            placeholder={key === "timezone" ? "e.g. America/Chicago" : undefined}
            aria-describedby={key === "timezone" ? timezoneHelpId : undefined}
            onChange={(event) => onChange({ ...value, [key]: event.target.value })}
          />
          {key === "timezone" && (
            <span className="form-help" id={timezoneHelpId}>
              Used on documents. Reminders still run on Central time.
            </span>
          )}
        </label>
      ))}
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
