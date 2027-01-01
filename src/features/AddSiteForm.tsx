import { useState } from "react";
import { useData } from "../data/DataProvider";
import "./addSite.css";
import { personLabel } from "../components/personLabel";

const DEFAULT_PROGRAMS = ["Residential services", "Supported living"];

/**
 * Adds a program site. `embedded` renders it as a group inside another form
 * (the Add Individual form), so it has no <form> of its own: forms cannot
 * nest, and Enter in its fields must not submit the outer form.
 */
export default function AddSiteForm({
  onCreated,
  embedded = false,
  onCancel,
}: {
  onCreated?: (name: string, id: string) => void;
  embedded?: boolean;
  onCancel?: () => void;
}) {
  const { api, workspace, refresh } = useData();
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [programName, setProgramName] = useState(DEFAULT_PROGRAMS[0]);
  const [managerUserId, setManagerUserId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const programs = Array.from(
    new Set([
      ...DEFAULT_PROGRAMS,
      ...(workspace?.sites.map((site) => site.program).filter(Boolean) ?? []),
    ]),
  );
  const managers =
    workspace?.staff.filter((member) =>
      ["house_manager", "administrator", "program_manager"].includes(
        member.roleKey,
      ),
    ) ?? [];

  async function create() {
    setBusy(true);
    setError("");
    try {
      const created = await api.createSite({
        name,
        address,
        programName,
        managerUserId: managerUserId || null,
      });
      await refresh();
      onCreated?.(name.trim(), created.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const fields = (
    <>
      <p className="form-help">
        {embedded
          ? "The new site is added to your agency and chosen for this Individual."
          : "Add a home or program site first. Individuals and PCSPs attach to a site."}
      </p>
      <label className="form-label">
        Site name
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Willow House"
          required={!embedded}
        />
      </label>
      <label className="form-label">
        Address
        <input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="Street, city, state"
          required={!embedded}
        />
      </label>
      {/* Two short selects belong side-by-side (#110 Cut A density). */}
      <div className="form-two">
        <label className="form-label">
          Program
          <select
            value={programName}
            onChange={(e) => setProgramName(e.target.value)}
          >
            {programs.map((program) => (
              <option key={program}>{program}</option>
            ))}
          </select>
        </label>
        <label className="form-label">
          House manager (optional)
          <select
            value={managerUserId}
            onChange={(e) => setManagerUserId(e.target.value)}
          >
            <option value="">Assign later</option>
            {managers.map((member) => (
              <option key={member.id} value={member.id}>
                {personLabel(member, managers)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </>
  );

  if (embedded) {
    return (
      <fieldset
        className="inline-new-site"
        aria-label="New program site"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") {
            e.preventDefault();
            void create();
          }
        }}
      >
        <legend className="form-label">New program site</legend>
        {fields}
        <div className="inline-new-site-actions">
          <button className="button" type="button" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button className="button primary" type="button" onClick={() => void create()} disabled={busy}>
            Create site
          </button>
        </div>
      </fieldset>
    );
  }

  return (
    <form
      className="setup-form"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      {fields}
      <button className="button primary full" type="submit" disabled={busy}>
        Create site
      </button>
    </form>
  );
}
