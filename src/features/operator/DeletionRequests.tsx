/**
 * Operator home: account deletion requests from the in-app
 * "Delete my account" button. The operator removes the login and personal
 * profile by hand (keeping the records the agency must retain), then marks the
 * request done here. Each one is due 30 days after it was made.
 */
import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";
import { useData } from "../../data/DataProvider";
import {
  deletionDaysLeft,
  deletionDueDate,
  formatDeletionDate,
  type AccountDeletionRequest,
} from "../../data/accountDeletion";

export function dueLabel(requestedAt: string, now = new Date()) {
  const days = deletionDaysLeft(requestedAt, now);
  const due = formatDeletionDate(deletionDueDate(requestedAt));
  if (days < 0) return `Overdue since ${due}`;
  if (days === 0) return `Due today`;
  return `Due ${due} (${days} ${days === 1 ? "day" : "days"})`;
}

export default function DeletionRequests({ onSaved }: { onSaved: (message: string) => void }) {
  const { api } = useData();
  const [rows, setRows] = useState<AccountDeletionRequest[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError("");
    try {
      setRows(await api.listAccountDeletionRequests());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load deletion requests.");
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load]);

  const pending = (rows ?? []).filter((row) => row.status === "pending");

  return (
    <section className="panel" aria-label="Account deletion requests">
      <h2>Account deletion requests</h2>
      {error && (
        <p className="inline-error" role="alert">
          {error}{" "}
          <button className="button" type="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {!rows && !error && <p className="muted" role="status">Loading requests…</p>}
      {rows && pending.length === 0 && <p className="muted">Nobody is waiting for account deletion.</p>}
      {pending.length > 0 && (
        <ul className="op-list">
          {pending.map((row) => (
            <li key={row.id} className="op-row">
              <span className="op-row-main">
                <strong>{row.fullName || row.email}</strong>
                <small>
                  {row.agencyName || "No agency"} · {row.email} · {dueLabel(row.requestedAt)}
                </small>
                {row.reason && <small>“{row.reason}”</small>}
              </span>
              <span className="op-row-actions">
                <button
                  className="button primary"
                  type="button"
                  disabled={busyId !== null}
                  onClick={async () => {
                    setBusyId(row.id);
                    setError("");
                    try {
                      await api.completeAccountDeletionRequest(row.id);
                      onSaved(`Marked deletion for ${row.fullName || row.email} as done.`);
                      await load();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : "Could not mark it done.");
                    } finally {
                      setBusyId(null);
                    }
                  }}
                >
                  <Check size={16} aria-hidden /> Mark deleted
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
