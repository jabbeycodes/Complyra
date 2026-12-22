/**
 * T664: deactivate / reactivate, in a staff member's Access panel. Shown to
 * holders of members.deactivate. The database holds the rules and says why an
 * account cannot be changed; this shows its words.
 */
import { useEffect, useState } from "react";
import { confirmDialog } from "../components/ConfirmDialog";
import { useData } from "../data/DataProvider";
import { deactivationPoints, type StaffAccountView } from "../data/staffDeactivation";
import StaffStatusBadge from "./StaffStatusBadge";

const when = (iso: string) =>
  new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

export function StaffAccountPanel({
  name,
  view,
  onChange,
}: {
  name: string;
  view: StaffAccountView;
  /** Does the change; throws with words for the screen. */
  onChange: (reason: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const off = view.status === "deactivated";
  const action = off ? "Reactivate account" : "Deactivate account";

  async function submit() {
    const confirmed = await confirmDialog(off
      ? {
          title: `Reactivate ${name}'s account?`,
          points: [
            `${name} can sign in again with the same username and password.`,
            "Their role and houses are as they were.",
            "Shifts that were opened up are not given back. Schedule them again.",
          ],
          confirmLabel: action,
        }
      : {
          title: `Deactivate ${name}'s account?`,
          points: deactivationPoints(name, view.upcomingShifts),
          confirmLabel: action,
        });
    if (!confirmed) return;
    setBusy(true);
    setError("");
    try {
      await onChange(reason.trim());
      setOpen(false);
      setReason("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="staff-account">
      <p>
        <StaffStatusBadge status={view.status} />{" "}
        {off
          ? `Sign-in is off. ${name}'s records are kept.`
          : view.status === "active"
            ? `${name} can sign in.`
            : `${name} has not set up their sign-in yet.`}
      </p>
      {view.blocked ? (
        <p className="cell-sub">{view.blocked}</p>
      ) : open ? (
        <form onSubmit={(event) => { event.preventDefault(); void submit(); }}>
          <label className="form-label">
            Reason
            <textarea value={reason} onChange={(event) => setReason(event.target.value)}
              required maxLength={1000} disabled={busy} autoFocus
              placeholder={off ? "For example: rehired" : "For example: last day was Friday"} />
          </label>
          <p className="cell-sub">Only people who can deactivate accounts see the reason.</p>
          <div className="staff-account-actions">
            <button className="button" type="button" disabled={busy}
              onClick={() => { setOpen(false); setReason(""); setError(""); }}>Cancel</button>
            <button className="button primary" type="submit" disabled={busy || !reason.trim()}>
              {busy ? "Saving…" : "Continue"}
            </button>
          </div>
        </form>
      ) : (
        <button className="button" type="button" onClick={() => setOpen(true)}>{action}</button>
      )}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {view.history.length > 0 && (
        <>
          <h4>Account history</h4>
          <ul>
            {view.history.map((row) => (
              <li key={row.id}>
                Deactivated by {row.deactivatedBy}, <time dateTime={row.deactivatedAt}>{when(row.deactivatedAt)}</time>.
                {" "}Reason: {row.reason}
                {row.reactivatedAt && (
                  <>
                    <br />
                    Reactivated by {row.reactivatedBy}, <time dateTime={row.reactivatedAt}>{when(row.reactivatedAt)}</time>.
                    {" "}Reason: {row.reactivatedReason}
                  </>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

export default function StaffAccountControl({
  userId,
  name,
  onChanged,
}: {
  userId: string;
  name: string;
  onChanged: (message: string) => void;
}) {
  const { api, refresh } = useData();
  const [view, setView] = useState<StaffAccountView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let current = true;
    setLoadError("");
    api.getStaffAccountStatus(userId)
      .then((next) => { if (current) setView(next); })
      .catch((err: Error) => { if (current) setLoadError(err.message); });
    return () => { current = false; };
  }, [api, userId, version]);

  if (loadError) {
    return (
      <div role="alert">
        <p>{loadError}</p>
        <button className="button" type="button" onClick={() => setVersion((v) => v + 1)}>Try again</button>
      </div>
    );
  }
  if (!view) return <p className="cell-sub" role="status">Checking this account…</p>;

  return (
    <StaffAccountPanel
      name={name}
      view={view}
      onChange={async (reason) => {
        if (view.status === "deactivated") {
          const { accessEnded } = await api.reactivateStaff(userId, reason, true);
          onChanged(accessEnded
            ? `${name}'s account is reactivated, but their access end date has passed. Set a new one under Role and home so they can sign in.`
            : `${name}'s account is reactivated.`);
        } else {
          const { releasedShifts } = await api.deactivateStaff(userId, reason, true);
          onChanged(`${name}'s account is deactivated.` + (releasedShifts
            ? ` ${releasedShifts} upcoming ${releasedShifts === 1 ? "shift is" : "shifts are"} now open.`
            : ""));
        }
        await refresh();
        // The new status arrives before the form closes, so the panel never
        // shows the old reason inside the opposite form.
        try {
          setView(await api.getStaffAccountStatus(userId));
        } catch {
          setVersion((v) => v + 1);
        }
      }}
    />
  );
}
