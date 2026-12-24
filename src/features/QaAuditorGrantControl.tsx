/**
 * QaAuditorGrantControl — the administrator's per-person QA-auditor
 * switch in Manage access (founder spec, 2026-12-07: the auditor role is
 * one "an administrator grants"). Additive: the person keeps their job
 * role and gains only qa.audit. Shows who granted it and when; revoking
 * keeps the history. See data/qaAuditorGrant.ts for the rules.
 */
import { everyStaff } from "../data/staffDeactivation";
import { useEffect, useState } from "react";
import { ClipboardCheck, ShieldOff } from "lucide-react";
import { useData } from "../data/DataProvider";
import {
  activeQaAuditorGrant,
  canManageQaAuditorGrants,
  qaAuditorGrantProblem,
  type QaAuditorGrant,
} from "../data/qaAuditorGrant";
import { formatDate } from "../components";

export default function QaAuditorGrantControl({
  userId,
  roleKey,
  onChanged,
}: {
  userId: string;
  roleKey: string;
  onChanged?: (message: string) => void;
}) {
  const { api, session, workspace } = useData();
  const [grants, setGrants] = useState<QaAuditorGrant[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const allowed = canManageQaAuditorGrants(session);

  useEffect(() => {
    if (!allowed) return;
    let current = true;
    api.listQaAuditorGrants().then(
      (rows) => { if (current) setGrants(rows); },
      () => { if (current) setError("QA auditor access could not be loaded."); },
    );
    return () => { current = false; };
  }, [api, allowed, userId]);

  if (!allowed) return null;
  const problem = qaAuditorGrantProblem(roleKey);
  const active = grants ? activeQaAuditorGrant(grants, userId) : null;
  const nameOf = (id: string | null) =>
    (id && everyStaff(workspace).find((s) => s.id === id)?.name) || "an administrator";
  const history = (grants ?? []).filter((g) => g.staffId === userId && g.revokedAt);

  async function change(grant: boolean) {
    setBusy(true);
    setError("");
    try {
      if (grant) await api.grantQaAuditor(userId);
      else await api.revokeQaAuditor(userId);
      setGrants(await api.listQaAuditorGrants());
      onChanged?.(grant ? "QA auditing granted." : "QA auditing revoked.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That change could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="qa-auditor-grant">
      <p className="cell-sub">
        A QA auditor visits every house, marks each QA item Available, Not available or Not applicable,
        submits the grade, and decides challenges. The person keeps their current role.
      </p>
      {grants === null && !error && <p role="status">Loading…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
      {grants !== null && (
        problem ? (
          <p className="cell-sub">{problem}</p>
        ) : active ? (
          <>
            <p className="qa-auditor-grant-status">
              <ClipboardCheck size={16} aria-hidden="true" />
              <span>
                QA auditor · granted by {nameOf(active.grantedBy)} on {formatDate(active.grantedAt.slice(0, 10))}
              </span>
            </p>
            <button type="button" className="button" disabled={busy} onClick={() => void change(false)}>
              <ShieldOff size={16} aria-hidden="true" /> Revoke QA auditing
            </button>
          </>
        ) : (
          <button type="button" className="button primary" disabled={busy} onClick={() => void change(true)}>
            <ClipboardCheck size={16} aria-hidden="true" /> Make QA auditor
          </button>
        )
      )}
      {history.length > 0 && (
        <ul className="cell-sub qa-auditor-grant-history" aria-label="QA auditor history">
          {history.map((g) => (
            <li key={g.id}>
              Granted {formatDate(g.grantedAt.slice(0, 10))} by {nameOf(g.grantedBy)} · revoked{" "}
              {formatDate((g.revokedAt ?? "").slice(0, 10))} by {nameOf(g.revokedBy)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
