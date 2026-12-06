/**
 * Punch entry outside the clock button (H-C1).
 *
 * - MissedPunchReportForm: staff tell their manager about a punch they
 *   missed. The report lands in the manager's Missed-punch review queue
 *   (Attendance tab), where approving it writes the punch.
 * - ManagerPunchPanel: a timecard reviewer adds a punch for a staff member
 *   or edits one. Each change is stamped with who made it and when, and the
 *   original time stays in the correction ledger.
 */
import { useEffect, useState } from "react";
import { Pencil, Plus, Send } from "lucide-react";
import { AppSelect } from "../../components/AppSelect";
import type { HrMissedPunchReport, HrPunch, HrPunchCorrection } from "../../data/hr";
import type { HrStore, ManagerPunchKind } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";

const KIND_OPTIONS: Array<{ value: ManagerPunchKind; label: string }> = [
  { value: "in", label: "Clock in" },
  { value: "out", label: "Clock out" },
  { value: "break_in", label: "Break start" },
  { value: "break_out", label: "Break end" },
];

export function punchKindLabel(kind: HrPunch["kind"]): string {
  return KIND_OPTIONS.find((o) => o.value === kind)?.label ?? "Transfer";
}

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function fmtDateTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} · ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

/** "2026-12-04T08:05" (datetime-local, the device's zone) → ISO instant. */
function localInputToIso(value: string): string | null {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isoToLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/* --------------------------- staff: missed punch -------------------------- */

export function MissedPunchReportForm({
  session,
  store,
  onChanged,
}: {
  session: SessionUser;
  store: HrStore;
  onChanged?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [inAt, setInAt] = useState("");
  const [outAt, setOutAt] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reports, setReports] = useState<HrMissedPunchReport[]>([]);

  const load = () => {
    store
      .listMissedPunchReports({ staffId: session.userId })
      .then(setReports)
      .catch(() => setReports([]));
  };
  useEffect(load, [store, session.userId]);

  const submit = async () => {
    const claimedInAt = localInputToIso(inAt);
    const claimedOutAt = localInputToIso(outAt);
    if (!claimedInAt && !claimedOutAt) {
      setError("Pick the time you clocked in, clocked out, or both.");
      return;
    }
    if (!reason.trim()) {
      setError("Add a reason.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      // The work date is the day the first claimed punch falls on.
      const workDate = (inAt || outAt).slice(0, 10);
      await store.reportMissedPunch({
        staffId: session.userId,
        siteId: session.siteId ?? null,
        workDate,
        claimedInAt,
        claimedOutAt,
        reason: reason.trim(),
      });
      setOpen(false);
      setInAt("");
      setOutAt("");
      setReason("");
      load();
      onChanged?.();
    } catch (err) {
      setError(errMessage(err, "Could not send the missed-punch report."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="hub-inline-form" style={{ marginTop: 20 }} aria-label="Missed punch">
      <h3>Missed a punch?</h3>
      <p className="hub-sub">Tell your manager the time you worked. They approve it and it goes on your timecard.</p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {open ? (
        <>
          <div className="hub-form">
            <label>
              Clocked in at
              <input type="datetime-local" value={inAt} onChange={(e) => setInAt(e.target.value)} />
            </label>
            <label>
              Clocked out at
              <input type="datetime-local" value={outAt} onChange={(e) => setOutAt(e.target.value)} />
            </label>
            <label className="hub-form-wide">
              Reason
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="The kiosk was down when I arrived"
              />
            </label>
          </div>
          <div className="hub-form-actions">
            <button className="hub-btn primary" disabled={busy} onClick={submit}>
              <Send size={16} /> {busy ? "Sending…" : "Send to my manager"}
            </button>
            <button className="hub-btn" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button className="hub-btn" onClick={() => setOpen(true)}>
          <Plus size={16} /> Report a missed punch
        </button>
      )}
      {reports.length > 0 && (
        <ul className="hub-list" style={{ marginTop: 12 }}>
          {reports.map((r) => (
            <li className="hub-list-item" key={r.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {[
                    r.claimedInAt ? `In ${fmtDateTime(r.claimedInAt)}` : null,
                    r.claimedOutAt ? `Out ${fmtDateTime(r.claimedOutAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="hub-item-sub">
                  {r.reason}
                  {r.reviewNote ? ` · Manager: ${r.reviewNote}` : ""}
                </span>
              </div>
              <span className={`hub-status ${r.status === "approved" ? "complete" : r.status === "denied" ? "overdue" : "submitted"}`}>
                {r.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------- manager: add / edit punch ----------------------- */

/**
 * The most recent approved correction-ledger entry for a punch — the record
 * of the last manager add/edit: who did it (reviewedBy), when (reviewedAt)
 * and why (reason). Manager adds/edits always write one (H-C1).
 */
export function latestPunchCorrection(
  corrections: HrPunchCorrection[] | undefined,
  punchId: string,
): HrPunchCorrection | null {
  if (!corrections?.length) return null;
  let best: HrPunchCorrection | null = null;
  for (const c of corrections) {
    if (c.punchId !== punchId || c.status !== "approved") continue;
    if (!best || (c.reviewedAt ?? "") >= (best.reviewedAt ?? "")) best = c;
  }
  return best;
}

export function ManagerPunchPanel({
  store,
  staffId,
  staffLabel,
  punches,
  corrections,
  nameOf,
  readOnlyReason,
  onSaved,
}: {
  store: HrStore;
  staffId: string;
  staffLabel: string;
  punches: HrPunch[];
  /** Correction-ledger rows for this staff member (attribution + reasons). */
  corrections?: HrPunchCorrection[];
  /** Resolve a user id to a display name via the hub staff list. */
  nameOf?: (userId: string | null | undefined) => string | null;
  /** Set when this reviewer cannot change the time (own card, exported, ...). */
  readOnlyReason?: string | null;
  onSaved: () => void;
}) {
  // editingId: a punch id, "new" for the add form, or null.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<ManagerPunchKind>("in");
  const [at, setAt] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setEditingId(null);
    setError("");
  }, [staffId]);

  const startAdd = () => {
    setEditingId("new");
    setKind("in");
    setAt("");
    setReason("");
    setError("");
  };

  const startEdit = (p: HrPunch) => {
    setEditingId(p.id);
    setKind(p.kind === "transfer" ? "in" : p.kind);
    setAt(isoToLocalInput(p.punchedAt));
    // Prefill with the reason stored on the last change to this punch, so
    // the reviewer edits the record instead of re-typing it from scratch.
    setReason(latestPunchCorrection(corrections, p.id)?.reason ?? "");
    setError("");
  };

  /** Who last edited a punch: the stamp first, the ledger as fallback. */
  const editorName = (p: HrPunch): string | null =>
    nameOf?.(p.editedBy) ??
    nameOf?.(latestPunchCorrection(corrections, p.id)?.reviewedBy) ??
    null;

  /** Provenance line: how the punch got here AND who last changed it. */
  const provenance = (p: HrPunch): string | null => {
    const parts: string[] = [];
    if (p.source === "manager") {
      parts.push(`Added by ${nameOf?.(p.createdBy) ?? "a manager"}`);
    }
    if (p.editedAt) {
      const by = editorName(p);
      parts.push(`Edited ${fmtDateTime(p.editedAt)}${by ? ` by ${by}` : ""}`);
    }
    return parts.length ? parts.join(" · ") : null;
  };

  const editingPunch = editingId && editingId !== "new"
    ? punches.find((p) => p.id === editingId) ?? null
    : null;
  const editingCorrection = editingPunch
    ? latestPunchCorrection(corrections, editingPunch.id)
    : null;

  const save = async () => {
    const punchedAt = localInputToIso(at);
    if (!punchedAt) {
      setError("Pick the punch time.");
      return;
    }
    if (!reason.trim()) {
      setError("Add a reason.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (editingId === "new") {
        await store.addPunchForStaff({ staffId, kind, punchedAt, reason: reason.trim() });
      } else if (editingId) {
        await store.editPunch(editingId, { kind, punchedAt, reason: reason.trim() });
      }
      setEditingId(null);
      onSaved();
    } catch (err) {
      setError(errMessage(err, editingId === "new" ? "Could not add the punch." : "Could not edit the punch."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="hub-inline-form" style={{ marginBottom: 16 }} aria-label="Punches">
      <h3>Punches</h3>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {punches.length === 0 ? (
        <p className="hub-sub">No punches in this period.</p>
      ) : (
        <ul className="hub-list">
          {punches.map((p) => (
            <li className="hub-list-item" key={p.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {punchKindLabel(p.kind)} · {fmtDateTime(p.punchedAt)}
                </span>
                {provenance(p) ? (
                  <span className="hub-item-sub">{provenance(p)}</span>
                ) : null}
              </div>
              {!readOnlyReason && p.kind !== "transfer" && (
                <button className="hub-btn" disabled={busy} onClick={() => startEdit(p)}>
                  <Pencil size={14} /> Edit
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {readOnlyReason ? (
        <p className="hub-sub">{readOnlyReason}</p>
      ) : editingId ? (
        <>
          <h3 style={{ marginTop: 12 }}>
            {editingId === "new" ? `Add a punch for ${staffLabel}` : "Edit punch"}
          </h3>
          {editingPunch && (editingPunch.editedAt || editingCorrection) && (
            <p className="hub-sub">
              {editingPunch.editedAt
                ? `Last edited ${fmtDateTime(editingPunch.editedAt)}${editorName(editingPunch) ? ` by ${editorName(editingPunch)}` : ""}`
                : `Added by ${nameOf?.(editingPunch.createdBy) ?? "a manager"}`}
              {editingCorrection?.reason ? ` — ${editingCorrection.reason}` : ""}
            </p>
          )}
          <div className="hub-form">
            <label>
              Punch
              <AppSelect
                value={kind}
                onChange={(next) => setKind(next as ManagerPunchKind)}
                options={KIND_OPTIONS}
              />
            </label>
            <label>
              Time
              <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
            </label>
            <label className="hub-form-wide">
              Reason
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Forgot to clock out; confirmed with the shift log"
              />
            </label>
          </div>
          <div className="hub-form-actions">
            <button className="hub-btn primary" disabled={busy} onClick={save}>
              {busy ? "Saving…" : editingId === "new" ? "Add punch" : "Save change"}
            </button>
            <button className="hub-btn" disabled={busy} onClick={() => setEditingId(null)}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <button className="hub-btn" style={{ marginTop: 8 }} onClick={startAdd}>
          <Plus size={16} /> Add punch
        </button>
      )}
    </div>
  );
}
