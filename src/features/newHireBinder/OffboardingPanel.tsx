import { useEffect, useMemo, useState } from "react";
import { centralTodayIso } from "../../data/menuRecords";
import { createSupabaseBrowserClient } from "../../data";
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import BinderChecklist, { type BinderCheck } from "./BinderChecklist";

type OffboardingItem = BinderCheck & { completedAt?: string };
type Separation = {
  id: string;
  terminatedOn: string;
  reason: string;
  openedBy: string;
  openedAt: string;
  rehiredBy: string | null;
  rehiredAt: string | null;
  items: OffboardingItem[];
};
type Employment = {
  startDate: string | null;
  status: "active" | "terminated" | "inactive";
  history: Separation[];
};

export function canManageEmployment(session: SessionUser) {
  return ["administrator", "hr"].includes(session.roleKey) &&
    hasPermission(session, "members.manage_employment");
}

function displayTime(value: string) {
  return <time dateTime={value}>{new Date(value).toLocaleString()}</time>;
}

export default function OffboardingPanel({
  session, employeeId, canChangeAccess, onChanged,
}: {
  session: SessionUser;
  employeeId: string;
  canChangeAccess: boolean;
  onChanged: () => Promise<void>;
}) {
  const client = useMemo(createSupabaseBrowserClient, []);
  const [employment, setEmployment] = useState<Employment>();
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const agencyId = session.agencyId;

  useEffect(() => {
    let live = true;
    void client?.rpc("employee_offboarding", { p_agency: agencyId, p_employee: employeeId })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) setError(error.message);
        else setEmployment(data);
      });
    return () => { live = false; };
  }, [agencyId, client, employeeId]);

  async function change(action: "deactivate" | "reactivate" | "complete", fields = {}) {
    if (!client) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await client.rpc("employee_offboarding", {
        p_agency: agencyId, p_employee: employeeId, p_action: action, ...fields,
      });
      if (error) throw new Error(error.message);
      setEmployment(data);
      setShowForm(false);
      if (action !== "complete") await onChanged();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update employment.");
    } finally {
      setBusy(false);
    }
  }

  return <section>
    <h3>Employment and offboarding</h3>
    {error && <p role="alert">{error}</p>}
    {!employment && !error && <p role="status">Loading employment status…</p>}
    {employment && <>
      <p>Employment status <strong>{employment.status === "terminated" ? "Terminated" : employment.status === "active" ? "Active" : "Inactive"}</strong></p>
      <p>Start date {employment.startDate ?? "Unknown"}</p>
      {canChangeAccess && employment.status === "active" && !showForm &&
        <button type="button" className="button" disabled={busy} onClick={() => setShowForm(true)}>Deactivate account</button>}
      {canChangeAccess && employment.status === "active" && showForm && <form onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        void change("deactivate", { p_date: form.get("date"), p_reason: form.get("reason") });
      }}>
        <p>Confirming will immediately revoke sign-in and end active sessions.</p>
        <label>Termination date
          <input type="date" name="date" required min={employment.startDate ?? undefined} max={centralTodayIso()} defaultValue={centralTodayIso()} />
        </label>
        <label>Termination reason <textarea name="reason" required maxLength={2000} /></label>
        <button type="submit" className="button" disabled={busy}>Confirm deactivation</button>
        <button type="button" className="button" disabled={busy} onClick={() => setShowForm(false)}>Cancel</button>
      </form>}
      {canChangeAccess && employment.status === "terminated" &&
        <button type="button" className="button" disabled={busy} onClick={() => void change("reactivate")}>Reactivate account</button>}
      {employment.history.length > 0 && <h4>Employment history</h4>}
      {employment.history.map((entry) => <section key={entry.id}>
        <h5>Offboarding checklist</h5>
        <p>Termination date {entry.terminatedOn} · {entry.reason}</p>
        <p>Deactivated by {entry.openedBy} · {displayTime(entry.openedAt)}</p>
        {entry.rehiredAt && <p>Reactivated by {entry.rehiredBy} · {displayTime(entry.rehiredAt)}</p>}
        <BinderChecklist items={entry.items} renderStatus={(item) => item.satisfied
          ? <p>Completed {item.completedAt && displayTime(item.completedAt)}</p>
          : <p>{entry.rehiredAt ? "Outstanding at reactivation" :
            <button type="button" className="button" disabled={busy}
              aria-label={`Complete ${item.label}`}
              onClick={() => void change("complete", { p_key: item.key })}>Mark complete</button>}</p>} />
      </section>)}
    </>}
  </section>;
}
