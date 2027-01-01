import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "../../data";
import { TRAINING_TOPICS } from "../training/topics";
import type { HrDocument } from "../../data/hr";
import type { HrStore } from "../../data/hrStore";
import { notifyReadinessChanged } from "../../data/readinessSignal";
import { confirmRevokeException } from "./confirmCandidateDecision";

export const onboardingLabels = {
  // T676: "Approved / Hired" is the application's status; this is the next step.
  hired: "Hired, account not activated yet",
  partial: "Partially Onboarded",
  complete: "Fully Onboarded",
};

export type OnboardingStatus = keyof typeof onboardingLabels;
type OnboardingItem = {
  key: string;
  label: string;
  satisfied: boolean;
  reason: string | null;
  exceptionAt: string | null;
};

export type OnboardingSummary = {
  status: OnboardingStatus;
  remaining: number;
  total: number;
};

type OnboardingDetails = OnboardingSummary & { items: OnboardingItem[] };

export default function EmployeeOnboardingPanel({
  client, agencyId, employeeId, roleKey, store, onOpenBinder, onSummaryChanged,
}: {
  client: SupabaseClient;
  agencyId: string;
  employeeId: string;
  roleKey: string;
  store: HrStore;
  onOpenBinder: () => void;
  onSummaryChanged: (summary: OnboardingSummary) => void;
}) {
  const [details, setDetails] = useState<OnboardingDetails | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [exceptionKey, setExceptionKey] = useState<string | null>(null);
  const [documents, setDocuments] = useState<HrDocument[]>([]);
  const [assignmentKind, setAssignmentKind] = useState("training");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let live = true;
    store.listDocuments().then(
      (items) => { if (live) setDocuments(items.filter((d) => d.active && (d.body?.trim() || d.fileUrl))); },
      () => { if (live) setError("Could not load the HR document library."); },
    );
    return () => { live = false; };
  }, [store]);

  useEffect(() => {
    let live = true;
    client.rpc("employee_onboarding", { p_agency: agencyId, p_employee: employeeId }).then(({ data, error }) => {
      if (!live) return;
      if (error) setError(error.message);
      else setDetails(data);
    });
    return () => { live = false; };
  }, [client, agencyId, employeeId]);

  async function change(action: string, key?: string, reason?: string) {
    setBusy(true);
    setError("");
    try {
      if (action === "setup") await store.getBinder(employeeId, roleKey);
      const { data, error } = await client.rpc("employee_onboarding", {
        p_agency: agencyId, p_employee: employeeId, p_action: action === "setup" ? "view" : action,
        p_key: key, p_reason: reason,
      });
      if (error) throw new Error(error.message);
      setDetails(data);
      onSummaryChanged(data);
      setExceptionKey(null);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update onboarding.");
    } finally {
      setBusy(false);
    }
  }

  async function revokeException(item: OnboardingItem) {
    if (await confirmRevokeException(item)) await change("revoke_exception", item.key);
  }

  return <section>
    <h4>Employee onboarding</h4>
    {error && <p role="alert">{error}</p>}
    {details && <>
      <p><strong>{onboardingLabels[details.status]}</strong> · {details.remaining} outstanding</p>
      <button type="button" disabled={busy} onClick={() => void change("view")}>Refresh requirements</button>
      {details.items.some((item) => item.key === "binder:setup")
        ? <button type="button" disabled={busy} onClick={() => void change("setup")}>Initialize new hire binder</button>
        : <button type="button" onClick={onOpenBinder}>Open New Hire Binder</button>}
      {details.status !== "hired" && <details>
        <summary>Assign training or a document</summary>
        <form onSubmit={async (event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          setBusy(true);
          setError("");
          setNotice("");
          try {
            const { data, error } = await client.rpc("employee_onboarding_assign", {
              p_agency: agencyId, p_employee: employeeId, p_kind: assignmentKind,
              p_key: form.get("requirement"), p_due: form.get("due") || null,
            });
            if (error) throw new Error(error.message);
            if (assignmentKind === "training") notifyReadinessChanged();
            setDetails(data);
            onSummaryChanged(data);
            setNotice("Requirement is assigned.");
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : "Could not assign the requirement.");
          } finally {
            setBusy(false);
          }
        }}>
          <label>Requirement type
            <select value={assignmentKind} onChange={(event) => setAssignmentKind(event.target.value)}>
              <option value="training">Training topic</option><option value="document">HR document</option>
            </select>
          </label>
          <label>Requirement
            <select key={assignmentKind} name="requirement" defaultValue="" required>
              <option value="">Choose a requirement</option>
              {assignmentKind === "training"
                ? TRAINING_TOPICS.filter((topic) => topic.source === "checklist" && !topic.perIndividual)
                  .map((topic) => <option key={topic.id} value={topic.id}>{topic.title}</option>)
                : documents.map((doc) => <option key={doc.id} value={doc.id}>{doc.title}</option>)}
            </select>
          </label>
          {assignmentKind === "training" && <label>Due date <input type="date" name="due" /></label>}
          <button disabled={busy}>Assign requirement</button>
          {notice && <p role="status">{notice}</p>}
        </form>
      </details>}
      <ul>
        {details.items.filter((item) => !item.satisfied || item.reason).map((item) => <li key={item.key}>
          <strong>{item.label}</strong>
          {item.reason ? <>
            <p>Authorized exception · {item.reason}</p>
            {item.exceptionAt && <time dateTime={item.exceptionAt}>{new Date(item.exceptionAt).toLocaleDateString()}</time>}
            <button type="button" disabled={busy} onClick={() => void revokeException(item)}>Revoke exception</button>
          </> : item.key !== "binder:setup" && <>
            {exceptionKey === item.key
              ? <form onSubmit={(event) => {
                event.preventDefault();
                const reason = String(new FormData(event.currentTarget).get("reason"));
                void change("exception", item.key, reason);
              }}>
                <label>Reason for the authorized exception <textarea name="reason" maxLength={2000} required /></label>
                <button disabled={busy}>Record exception</button>
                <button type="button" onClick={() => setExceptionKey(null)}>Cancel</button>
              </form>
              : <button type="button" onClick={() => setExceptionKey(item.key)}>Document exception</button>}
          </>}
        </li>)}
      </ul>
    </>}
  </section>;
}

export function MyEmployeeOnboarding({ agencyId, onOpenBinder }: { agencyId: string; onOpenBinder: () => void }) {
  const [summary, setSummary] = useState<(OnboardingSummary & { pending: { key: string; label: string }[] }) | null>(null);
  useEffect(() => {
    if (!isSupabaseConfigured()) return;
    const client = createSupabaseBrowserClient();
    let live = true;
    void client?.rpc("my_employee_onboarding", { p_agency: agencyId }).then(({ data, error }) => {
      if (live && !error) setSummary(data);
    });
    return () => { live = false; };
  }, [agencyId]);
  if (!summary) return null;
  return <section className="hub-panel">
    <p><strong>{onboardingLabels[summary.status]}</strong> · {summary.remaining} outstanding onboarding requirements</p>
    <button type="button" className="button" onClick={onOpenBinder}>Open New Hire Binder</button>
    {summary.pending?.length > 0 && <details>
      <summary>Outstanding requirements</summary>
      <ul>{summary.pending.map((item) => <li key={item.key}>{item.label}</li>)}</ul>
    </details>}
  </section>;
}
