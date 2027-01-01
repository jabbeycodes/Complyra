/**
 * ISP workflow P1 — per-person grants of the PCSP pipeline permissions,
 * inside Manage access (Joshua, 2026-12-07: "permissions are GRANTABLE,
 * never role-locked"). An administrator can give ANY staff member — HM,
 * nurse, even a DSP — upload / review / configure, whatever their role.
 * The role default still applies on top (a PM holds all three by default).
 * Each grant and revoke is logged with actor + time by the backend; the
 * database honors the grants in private.has_permission().
 *
 * T149: the section says "Every change is logged", so it shows that log —
 * this person's grant / revoke entries, read from the Activity log itself
 * (api.listActivity, the same reader as the Activity page; no second store).
 */
import { agencyDay } from "../../data/agencyDay";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { PERMISSION_CHANGE_ACTIONS } from "../../data/activityQuery";
import type { Activity } from "../../domain";
import {
  PCSP_PIPELINE_KEYS,
  PIPELINE_GRANT_LABELS,
  type PipelineGrantableKey,
  type StaffPermissionGrant,
} from "../../data/ispConfiguration";
import { ROLE_TEMPLATES } from "../../data/permissions";

export default function PipelineGrantsControl({
  userId,
  name,
  roleKey,
  onChanged,
  keys = PCSP_PIPELINE_KEYS,
  showHistory = true,
}: {
  userId: string;
  name: string;
  roleKey: string;
  onChanged: (message: string) => void;
  /** Which grantable keys this section offers (T425: the protected-values section reuses the control). */
  keys?: readonly PipelineGrantableKey[];
  /** The per-person change history; shown once per person (the first section). */
  showHistory?: boolean;
}) {
  const { api, session, workspace } = useData();
  const [grants, setGrants] = useState<StaffPermissionGrant[] | null>(null);
  const [history, setHistory] = useState<Activity[] | null>(null);
  const [historyError, setHistoryError] = useState("");
  const [busyKey, setBusyKey] = useState<PipelineGrantableKey | null>(null);
  const [error, setError] = useState("");
  // T534: "Included with this role" reads the agency's own role settings
  // (Roles & Access, what private.has_permission() reads), falling back to
  // the template only before they load. Reading the template alone showed a
  // key the agency had switched off for the role as included, and locked
  // the per-person grant.
  const rolePermissions =
    workspace?.roles?.find((r) => r.key === roleKey)?.permissions ??
    ROLE_TEMPLATES.find((t) => t.key === roleKey)?.permissions;
  const canReadHistory = showHistory && Boolean(api.listActivity && session);

  const loadHistory = useCallback(async () => {
    if (!showHistory || !api.listActivity || !session) return;
    try {
      setHistory(
        await api.listActivity(session, {
          actions: PERMISSION_CHANGE_ACTIONS,
          targetType: "profile",
          targetId: userId,
          limit: 20,
        }),
      );
      setHistoryError("");
    } catch (err) {
      setHistoryError((err as Error).message || "Could not load the change history.");
    }
  }, [api, session, userId, showHistory]);

  const load = useCallback(async () => {
    try {
      setGrants(await api.listPipelinePermissionGrants());
    } catch (err) {
      setError((err as Error).message ?? "Could not load access grants.");
    }
    await loadHistory();
  }, [api, loadHistory]);

  useEffect(() => {
    void load();
  }, [load]);

  const active = (key: PipelineGrantableKey) =>
    (grants ?? []).find((g) => g.staffId === userId && g.permissionKey === key && g.revokedAt === null);

  async function toggle(key: PipelineGrantableKey, granted: boolean) {
    setBusyKey(key);
    setError("");
    try {
      await api.setPipelinePermissionGrant(userId, key, granted);
      await load();
      onChanged(
        granted
          ? `${name} can now: ${PIPELINE_GRANT_LABELS[key].title}.`
          : `${name} no longer has: ${PIPELINE_GRANT_LABELS[key].title}.`,
      );
    } catch (err) {
      setError((err as Error).message ?? "Could not change access.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="pipeline-grants">
      {error && (
        <p className="cell-sub" role="alert">
          {error}
        </p>
      )}
      <ul className="pipeline-grants-list">
        {keys.map((key) => {
          const grant = active(key);
          const byRole = Boolean(rolePermissions?.[key]);
          const on = Boolean(grant) || byRole;
          return (
            <li key={key}>
              <label className="pipeline-grant">
                <input
                  type="checkbox"
                  checked={on}
                  disabled={byRole || busyKey !== null || grants === null}
                  onChange={(e) => void toggle(key, e.target.checked)}
                  aria-describedby={`grant-help-${key}`}
                />
                <span>
                  <strong>{PIPELINE_GRANT_LABELS[key].title}</strong>
                  <span className="cell-sub" id={`grant-help-${key}`}>
                    {PIPELINE_GRANT_LABELS[key].help}{" "}
                    {byRole ? (
                      <>
                        <CheckCircle2 size={12} aria-hidden /> Included with this role.
                      </>
                    ) : grant ? (
                      <>
                        <CheckCircle2 size={12} aria-hidden /> Granted
                        {grant.grantedByName ? ` by ${grant.grantedByName}` : ""} on{" "}
                        {agencyDay(grant.grantedAt)}.
                      </>
                    ) : (
                      <>
                        <Circle size={12} aria-hidden /> Not granted.
                      </>
                    )}
                  </span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {canReadHistory && (
        <div className="pipeline-grant-history">
          <h4 id={`grant-history-${userId}`}>Change history</h4>
          {historyError ? (
            <p className="cell-sub" role="alert">
              {historyError}
            </p>
          ) : history === null ? (
            <p className="cell-sub">Loading the change history…</p>
          ) : history.length === 0 ? (
            <p className="cell-sub">No permission changes for {name} yet.</p>
          ) : (
            <ul aria-labelledby={`grant-history-${userId}`}>
              {history.map((entry) => (
                <li key={entry.id}>
                  <span>{entry.detail}</span>{" "}
                  <time className="cell-sub" dateTime={entry.time}>
                    {new Date(entry.time).toLocaleString("en-US", {
                      month: "short",
                      day: "numeric",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </time>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
