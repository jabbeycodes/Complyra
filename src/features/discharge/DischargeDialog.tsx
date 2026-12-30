/**
 * DischargeDialog — T456: discharge an Individual.
 *
 * Three plain steps:
 *   1. "Why is this person leaving?" — a short list of plain reasons, plus a
 *      note (required only for "Other reason").
 *   2. "Check what closes" — the house place that frees up, the MAR and daily
 *      records that stop, staff assignments and delegations that end, the
 *      open items by name, and what is kept (the whole chart, read-only).
 *   3. Done.
 *
 * No dates anywhere (D68): a discharge is on the moment it is saved. The
 * database (public.discharge_individual) checks permission again, does the
 * whole discharge in one transaction and writes the Activity entry; its
 * plain refusal is shown as written. Shares the Move dialog's house styles.
 */
import { useEffect, useId, useState } from "react";
import { AlertTriangle, ArrowRight, Archive, CheckCircle2, CircleDot, DoorOpen, ListChecks } from "lucide-react";
import { Modal } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  DISCHARGE_NOTE_MAX,
  DISCHARGE_REASONS,
  cleanDischargeNote,
  dischargeClosesLines,
  dischargeKeptLines,
  dischargeReasonLabel,
  dischargeReasonProblem,
  type DischargePreview,
  type DischargeResult,
} from "../../data/individualDischarge";

type Step = "reason" | "confirm" | "done";

export function DischargeDialog({
  individualId,
  personName,
  onClose,
  onDischarged,
}: {
  individualId: string;
  personName: string;
  onClose: () => void;
  /** Called once the discharge is saved, before the Done step shows. */
  onDischarged?: (result: DischargeResult) => void | Promise<void>;
}) {
  const { api } = useData();
  const noteId = useId();
  const noteHelpId = useId();
  const [preview, setPreview] = useState<DischargePreview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState<Step>("reason");
  const [reasonKey, setReasonKey] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DischargeResult | null>(null);

  useEffect(() => {
    let live = true;
    api.previewIndividualDischarge(individualId).then(
      (data) => { if (live) setPreview(data); },
      (err: unknown) => { if (live) setLoadError((err as Error).message || "Could not load what a discharge would close."); },
    );
    return () => { live = false; };
  }, [api, individualId]);

  function goToConfirm() {
    setError("");
    const problem = dischargeReasonProblem(reasonKey, note);
    if (problem) {
      setError(problem);
      return;
    }
    setStep("confirm");
  }

  async function discharge() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api.dischargeIndividual({ individualId, reasonKey, note });
      setResult(saved);
      setStep("done");
      await onDischarged?.(saved);
    } catch (err) {
      setError((err as Error).message || "Could not discharge this person.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Discharge ${personName}`} onClose={onClose} wide>
      <div className="move-house discharge">
        {error && (
          <p className="move-house-alert" role="alert">
            <AlertTriangle size={20} aria-hidden="true" /> {error}
          </p>
        )}
        {!preview && !loadError && <p className="move-house-lead" role="status">Loading…</p>}
        {loadError && (
          <p className="move-house-alert" role="alert">
            <AlertTriangle size={20} aria-hidden="true" /> {loadError}
          </p>
        )}

        {preview && step === "reason" && (
          <>
            <p className="move-house-lead">
              <DoorOpen size={20} aria-hidden="true" /> Use this when someone is leaving services. Their chart is kept,
              read-only. You can re-admit them later.
            </p>
            <fieldset className="move-house-sites">
              <legend>Why is this person leaving?</legend>
              {DISCHARGE_REASONS.map((reason) => (
                <label
                  key={reason.key}
                  className={`move-house-site discharge-reason${reason.key === reasonKey ? " is-selected" : ""}`}
                >
                  <input
                    type="radio"
                    name={`discharge-reason-${individualId}`}
                    value={reason.key}
                    checked={reason.key === reasonKey}
                    onChange={() => { setReasonKey(reason.key); setError(""); }}
                  />
                  <span className="move-house-site-main">
                    <strong>{reason.label}</strong>
                  </span>
                </label>
              ))}
            </fieldset>
            <label className="move-house-reason" htmlFor={noteId}>
              Note {reasonKey === "other" ? "(required)" : "(optional)"}
              <textarea
                id={noteId}
                aria-describedby={noteHelpId}
                rows={3}
                maxLength={DISCHARGE_NOTE_MAX}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <p id={noteHelpId} className="move-house-help">
              Kept with the discharge on this person's chart, which only archive readers can open. It is not shown in the Activity log.
            </p>
            <div className="move-house-actions">
              <button type="button" className="button" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="button primary" onClick={goToConfirm}>
                Next: check what closes <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          </>
        )}

        {preview && step === "confirm" && (
          <>
            <section className="move-house-section" aria-labelledby={`${noteId}-closes`}>
              <h3 id={`${noteId}-closes`}>What closes</h3>
              <ul className="move-house-list">
                {dischargeClosesLines(preview).map((line) => (
                  <li key={line}>
                    <CircleDot size={20} aria-hidden="true" /> {line}
                  </li>
                ))}
              </ul>
            </section>
            <section className="move-house-section" aria-labelledby={`${noteId}-open`}>
              <h3 id={`${noteId}-open`}>Open items</h3>
              {preview.openItems.length === 0 ? (
                <p className="move-house-note">
                  <CheckCircle2 size={18} aria-hidden="true" /> Nothing is left open.
                </p>
              ) : (
                <>
                  <p className="move-house-help">
                    These stay on the chart as they are. Event reports can still be reviewed and closed after the
                    discharge; anything else is best finished first.
                  </p>
                  <ul className="move-house-list discharge-open-list">
                    {preview.openItems.map((item, i) => (
                      <li key={`${item.kind}-${item.label}-${i}`}>
                        <ListChecks size={20} aria-hidden="true" />
                        <span>
                          <strong>{item.label}</strong> — {item.status}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            <section className="move-house-section" aria-labelledby={`${noteId}-kept`}>
              <h3 id={`${noteId}-kept`}>What is kept</h3>
              <ul className="move-house-list">
                {dischargeKeptLines(preview).map((line) => (
                  <li key={line}>
                    <Archive size={20} aria-hidden="true" /> {line}
                  </li>
                ))}
              </ul>
            </section>
            <p className="move-house-reason-echo">
              <strong>Reason:</strong> {dischargeReasonLabel(reasonKey)}
              {cleanDischargeNote(note) && (
                <>
                  <br />
                  <strong>Note:</strong> {cleanDischargeNote(note)}
                </>
              )}
            </p>
            <div className="move-house-actions">
              <button type="button" className="button" onClick={() => { setStep("reason"); setError(""); }} disabled={busy}>
                Back
              </button>
              <button type="button" className="button primary discharge-confirm" onClick={discharge} disabled={busy}>
                {busy ? "Discharging…" : `Discharge ${personName}`}
              </button>
            </div>
          </>
        )}

        {step === "done" && result && (
          <>
            <p className="move-house-done" role="status">
              <CheckCircle2 size={24} aria-hidden="true" />
              {/* T538: one text run, so the flex gap never lands before the period. */}
              <span>
                {personName} has been discharged from <strong>{result.siteName || "their house"}</strong>.
              </span>
            </p>
            <p className="move-house-help">
              Their chart is kept read-only. The discharge is saved in the Activity log with your name and the reason.
            </p>
            <div className="move-house-actions">
              <button type="button" className="button primary" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
