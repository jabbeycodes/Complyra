/**
 * Punch entry outside the clock button (H-C1).
 *
 * - MissedPunchReportForm: staff tell their manager about a punch they
 *   missed (day, Clock in / Clock out, time, required reason). The report
 *   lands in the manager's time exception queue (Exceptions tab), where
 *   approving it writes the punch and denying it needs a note.
 * - ManagerPunchPanel: a timecard reviewer adds a punch for a staff member
 *   or edits one. Each change is stamped with who made it and when, and the
 *   original time stays in the correction ledger.
 */
import { punchLocationWords } from "../../data/geofence";
import { useEffect, useState } from "react";
import { Check, Clock, Pencil, Plus, Send, X } from "lucide-react";
import { AppSelect } from "../../components/AppSelect";
import type { HrMissedPunchReport, HrPunch, HrPunchCorrection } from "../../data/hr";
import type { HrStore, ManagerPunchKind } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";

/** D59: there are no breaks — a manager adds or sets clock in / clock out only. */
const KIND_OPTIONS: Array<{ value: ManagerPunchKind; label: string }> = [
  { value: "in", label: "Clock in" },
  { value: "out", label: "Clock out" },
];

/** Labels for every stored kind, including historical break punches. */
const KIND_LABELS: Record<HrPunch["kind"], string> = {
  in: "Clock in",
  out: "Clock out",
  break_in: "Break start",
  break_out: "Break end",
  transfer: "Transfer",
};

export function punchKindLabel(kind: HrPunch["kind"]): string {
  return KIND_LABELS[kind] ?? "Transfer";
}

/**
 * The kind picker for a form. Editing a historical break punch keeps its own
 * kind as an option (so only its time is corrected); no other path offers a
 * break kind — the database refuses a new one (hr_punches_0_no_new_break).
 */
export function managerKindOptions(
  editingKind: HrPunch["kind"] | null,
): Array<{ value: ManagerPunchKind; label: string }> {
  if (editingKind === "break_in" || editingKind === "break_out") {
    return [...KIND_OPTIONS, { value: editingKind, label: `${KIND_LABELS[editingKind]} (keep)` }];
  }
  return KIND_OPTIONS;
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

/**
 * Time exception system (2026-12-18): the employee report is one missed
 * punch — the day, Clock in OR Clock out (D59: there are no break punches,
 * so none is offered), the time, and a required reason. It lands in the
 * manager's exception queue as a critical exception and as an action item
 * (notification) until they approve it (the punch is added, attributed to
 * them) or deny it (with a note this employee sees here).
 */
export type MissedPunchKind = "in" | "out";

export const MISSED_PUNCH_KIND_OPTIONS: ReadonlyArray<{ value: MissedPunchKind; label: string }> = [
  { value: "in", label: "Clock in" },
  { value: "out", label: "Clock out" },
];

/** The report a filled-in form files (null claimed time for the other kind). */
export function missedPunchReportFromForm(input: {
  date: string;
  kind: MissedPunchKind;
  time: string;
  reason: string;
  nowIso: string;
}): { workDate: string; claimedInAt: string | null; claimedOutAt: string | null; reason: string; errors: string[] } {
  const errors: string[] = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) errors.push("Choose the day of the missed punch.");
  if (!/^\d{2}:\d{2}$/.test(input.time)) errors.push("Enter the time you clocked in or out.");
  if (!input.reason.trim()) errors.push("Tell your manager what happened — a reason is required.");
  const iso = errors.length === 0 ? localInputToIso(`${input.date}T${input.time}`) : null;
  if (errors.length === 0 && !iso) errors.push("Enter a real date and time.");
  if (iso && Date.parse(iso) > Date.parse(input.nowIso)) {
    errors.push("That time is still ahead. Report the time you actually worked.");
  }
  return {
    workDate: input.date,
    claimedInAt: input.kind === "in" ? iso : null,
    claimedOutAt: input.kind === "out" ? iso : null,
    reason: input.reason.trim(),
    errors,
  };
}

const DECISION_WORDS: Record<HrMissedPunchReport["status"], string> = {
  pending: "Waiting for your manager",
  approved: "Approved — on your timecard",
  denied: "Denied",
};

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
  const [date, setDate] = useState("");
  const [kind, setKind] = useState<MissedPunchKind>("out");
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [reports, setReports] = useState<HrMissedPunchReport[]>([]);

  const load = () => {
    store
      .listMissedPunchReports({ staffId: session.userId })
      .then(setReports)
      .catch(() => setReports([]));
  };
  useEffect(load, [store, session.userId]);

  const submit = async () => {
    const draft = missedPunchReportFromForm({ date, kind, time, reason, nowIso: new Date().toISOString() });
    if (draft.errors.length > 0) {
      setError(draft.errors.join(" "));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await store.reportMissedPunch({
        staffId: session.userId,
        siteId: session.siteId ?? null,
        workDate: draft.workDate,
        claimedInAt: draft.claimedInAt,
        claimedOutAt: draft.claimedOutAt,
        reason: draft.reason,
      });
      setOpen(false);
      setDate("");
      setTime("");
      setReason("");
      setSent(true);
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
      <p className="hub-sub">
        Tell your manager the day and time you clocked in or out, and why it was missed. They approve it and it
        goes on your timecard.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {sent && !open && (
        <p className="hub-sub" role="status">
          <Send size={14} aria-hidden="true" /> Sent. Your manager will see it in their exception queue.
        </p>
      )}
      {open ? (
        <>
          <div className="hub-form">
            <label>
              Day of the missed punch
              <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </label>
            <fieldset className="hub-punch-kind">
              <legend>Which punch did you miss?</legend>
              {MISSED_PUNCH_KIND_OPTIONS.map((o) => (
                <label key={o.value} className={kind === o.value ? "hub-chip selected" : "hub-chip"}>
                  <input
                    type="radio"
                    name="missed-punch-kind"
                    value={o.value}
                    checked={kind === o.value}
                    onChange={() => setKind(o.value)}
                  />{" "}
                  {o.label}
                </label>
              ))}
            </fieldset>
            <label>
              Time you clocked {kind === "in" ? "in" : "out"}
              <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </label>
            <label className="hub-form-wide">
              Reason (required)
              <textarea
                rows={2}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="The kiosk was down when I left"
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
        <button className="hub-btn" onClick={() => { setOpen(true); setSent(false); }}>
          <Plus size={16} /> Report a missed punch
        </button>
      )}
      {reports.length > 0 && (
        <ul className="hub-list" style={{ marginTop: 12 }} aria-label="My missed-punch reports">
          {reports.map((r) => (
            <li className="hub-list-item" key={r.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {[
                    r.claimedInAt ? `Clock in ${fmtDateTime(r.claimedInAt)}` : null,
                    r.claimedOutAt ? `Clock out ${fmtDateTime(r.claimedOutAt)}` : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <span className="hub-item-sub">Your reason: {r.reason}</span>
                {r.reviewNote && (
                  <span className="hub-item-sub">
                    <strong>{r.status === "denied" ? "Why it was denied: " : "Manager's note: "}</strong>
                    {r.reviewNote}
                  </span>
                )}
              </div>
              <span className={`hub-status ${r.status === "approved" ? "complete" : r.status === "denied" ? "overdue" : "submitted"} hub-exc-badge`}>
                {r.status === "approved" ? <Check size={16} aria-hidden="true" /> : r.status === "denied" ? <X size={16} aria-hidden="true" /> : <Clock size={16} aria-hidden="true" />}{" "}
                {DECISION_WORDS[r.status]}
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
  siteNameOf,
  punches,
  corrections,
  nameOf,
  readOnlyReason,
  onSaved,
}: {
  store: HrStore;
  staffId: string;
  staffLabel: string;
  /** Names the house a phone punch was checked against. */
  siteNameOf?: (siteId: string | null) => string | null;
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
  // The stored kind of the punch being edited (null for the add form).
  const [editingKind, setEditingKind] = useState<HrPunch["kind"] | null>(null);
  const [at, setAt] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setEditingId(null);
    setError("");
  }, [staffId]);

  const locationWords = (p: HrPunch) => punchLocationWords(p, siteNameOf?.(p.geofenceSiteId ?? null));

  const startAdd = () => {
    setEditingId("new");
    setEditingKind(null);
    setKind("in");
    setAt("");
    setReason("");
    setError("");
  };

  const startEdit = (p: HrPunch) => {
    setEditingId(p.id);
    setEditingKind(p.kind);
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
                {locationWords(p) && <span className="hub-item-sub">{locationWords(p)}</span>}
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
                options={managerKindOptions(editingId === "new" ? null : editingKind)}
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
