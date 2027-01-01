import { useState } from "react";
import { Check, Lock, RotateCcw } from "lucide-react";
import { Empty, Modal, PageHeading } from "../components";
import { useData } from "../data/DataProvider";
import {
  PERMISSION_REGISTRY,
  ROLE_TEMPLATE_BY_KEY,
  defaultPermissions,
  isTemplatePermissionLocked,
  type PermissionKey,
  type PermissionMap,
  type RoleKey,
} from "../data/permissions";
import { PERMISSION_GROUPS, defaultEditorPermissions, permissionChanges, searchPermissionGroups } from "./roles/permissionGroups";
import { canResetStaffPassword } from "../data/passwordRecovery";
import "./roles/roles.css";

export default function RolesAccessPage({
  onSaved,
}: {
  onSaved: (message: string) => void;
}) {
  const { api, workspace, refresh } = useData();
  const [selected, setSelected] = useState<RoleKey>("house_manager");
  const [draft, setDraft] = useState<PermissionMap | null>(null);
  const [query, setQuery] = useState("");
  const [switchTo, setSwitchTo] = useState<RoleKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const role =
    workspace?.roles.find((row) => row.key === selected) ??
    ROLE_TEMPLATE_BY_KEY[selected];
  const permissions = draft ?? role.permissions;
  const resetEnabled = canResetStaffPassword(selected);
  const { added, removed } = permissionChanges(role.permissions, permissions);
  const dirty = added.length + removed.length > 0;
  const groups = searchPermissionGroups(query);

  function selectRole(key: RoleKey) {
    setSelected(key);
    setDraft(null);
    setSwitchTo(null);
    setError("");
  }

  function toggle(key: PermissionKey) {
    // Administrator-locked template permissions (canonical:
    // isTemplatePermissionLocked) can never be stripped.
    if (key === "members.reset_password" || isTemplatePermissionLocked(selected, key)) return;
    setDraft({ ...permissions, [key]: !permissions[key] });
  }

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api.updateAgencyRole(selected, permissions);
      await refresh();
      setDraft(null);
      onSaved(`${role.name} access levels saved.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeading title="Roles & access" description="What each role can do. A change applies to everyone who holds the role." />
      <div className="role-layout">
        <section className="panel role-list">
          {(workspace?.roles ?? []).length === 0 && (
            // T630: never a blank column while the roles load.
            <Empty loading title="Loading roles…" text="The agency's roles appear here." />
          )}
          {(workspace?.roles ?? []).map((row) => (
            <button
              key={row.key}
              type="button"
              className={row.key === selected ? "selected" : ""}
              aria-pressed={row.key === selected}
              disabled={busy}
              onClick={() => {
                if (row.key === selected) return;
                if (dirty) setSwitchTo(row.key);
                else selectRole(row.key);
              }}
            >
              <strong>
                {row.shortCode}
                <span>{row.name}</span>
              </strong>
              <small>{row.description}</small>
            </button>
          ))}
        </section>
        <section className="panel role-editor">
          <header>
            <div>
              <p className="eyebrow">{role.shortCode}</p>
              <h2>{role.name}</h2>
              <p>{role.key === "administrator" ? ROLE_TEMPLATE_BY_KEY.administrator.description : role.description}</p>
            </div>
            <button
              className="button"
              type="button"
              disabled={busy}
              onClick={() => setDraft(defaultEditorPermissions(role.permissions, defaultPermissions(selected)))}
            >
              <RotateCcw size={16} /> Use default access
            </button>
          </header>
          <label className="role-search">
            <span>Find a permission</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="For example, time off" />
          </label>
          {groups.length === 0 && (
            // T630: say what was searched and clear it in one tap.
            <Empty
              title={`No permissions match \u201c${query.trim()}\u201d`}
              text="Try one plain word, such as schedule, medication or time off. Every permission is listed when the search is clear."
              actions={
                <button type="button" className="button" onClick={() => setQuery("")}>
                  Clear search
                </button>
              }
            />
          )}
          {groups.map((group) => {
            const all = PERMISSION_GROUPS.find((g) => g.title === group.title)!.keys;
            return (
              <fieldset className="permission-group" key={group.title}>
                <legend>
                  {group.title} <span>{all.filter((k) => k === "members.reset_password" ? resetEnabled : permissions[k]).length} of {all.length} on</span>
                </legend>
                <ul className="permission-list">
                  {group.keys.map((key) => {
                    const reset = key === "members.reset_password";
                    const locked = isTemplatePermissionLocked(selected, key);
                    return (
                      <li key={key}>
                        <label>
                          <input
                            type="checkbox"
                            checked={reset ? resetEnabled : Boolean(permissions[key])}
                            disabled={reset || locked || busy}
                            onChange={() => toggle(key)}
                          />
                          <span>
                            <strong>{PERMISSION_REGISTRY[key].description}</strong>
                            {reset && <small><Lock size={14} aria-hidden /> Only administrators and HR can reset staff passwords.</small>}
                            {locked && <small><Lock size={14} aria-hidden /> Always on, so the agency keeps an administrator.</small>}
                            {!reset && Boolean(permissions[key]) !== Boolean(role.permissions[key]) && <small>Not saved yet</small>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            );
          })}
          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          <div className="role-save clear-of-nav">
            <span aria-live="polite">
              {dirty ? `${added.length} added, ${removed.length} removed. Not saved yet.` : "No unsaved changes."}
            </span>
            {dirty && <button className="button" type="button" disabled={busy} onClick={() => setDraft(null)}>Discard</button>}
            <button className="button primary" type="button" disabled={busy || !dirty} onClick={() => void save()}>
              <Check size={16} /> Save access levels
            </button>
          </div>
        </section>
      </div>
      {switchTo && (
        <Modal title="Discard changes?" onClose={() => setSwitchTo(null)}>
          <p>Your changes to {role.name} are not saved.</p>
          <div className="role-save">
            <button className="button" type="button" onClick={() => setSwitchTo(null)}>Keep editing</button>
            <button className="button primary" type="button" onClick={() => selectRole(switchTo)}>Discard changes</button>
          </div>
        </Modal>
      )}
    </>
  );
}
