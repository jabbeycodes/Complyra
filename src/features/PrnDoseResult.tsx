/**
 * Issue #100: what staff saw after one as-needed (PRN) dose. Shown on every
 * screen that lists a dose: the result with who recorded it, or "Result not
 * recorded" and, for someone who may record doses, the form to add it.
 */
import { useId, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useData } from "../data/DataProvider";
import type { PrnDoseLog } from "../data/types";
import { centralTodayIso, formatCentralTime, formatIsoDay } from "./mobile/mar";
import "./prnDoseResult.css";

export default function PrnDoseResult({
  log,
  medicationName,
  canRecord,
  onSaved,
}: {
  log: PrnDoseLog;
  medicationName: string;
  canRecord: boolean;
  onSaved: () => unknown;
}) {
  const { api } = useData();
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    try {
      await api.recordPrnFollowup(log.id, { result: result.trim() });
      setOpen(false);
      setResult("");
      await onSaved();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="prn-result">
      {log.followUp && <p className="prn-result-line">Follow-up note: {log.followUp}</p>}
      {log.result ? (
        <p className="prn-result-line is-done">
          <CircleCheck size={16} aria-hidden="true" />
          <span>
            Result: {log.result}
            <small>
              {" "}
              · {log.resultByName || "staff"}
              {log.resultAt
                ? `, ${formatIsoDay(centralTodayIso(new Date(log.resultAt)))} ${formatCentralTime(log.resultAt)} Central`
                : ""}
            </small>
          </span>
        </p>
      ) : (
        <p className="prn-result-line is-open">
          <CircleAlert size={16} aria-hidden="true" />
          <span>Result not recorded</span>
        </p>
      )}
      {!log.result && canRecord && !open && (
        <button
          type="button"
          className="button prn-result-button"
          aria-label={`Record result for ${medicationName} given ${formatIsoDay(log.givenOn)} ${formatCentralTime(log.givenAt)}`}
          onClick={() => setOpen(true)}
        >
          Record result
        </button>
      )}
      {!log.result && canRecord && open && (
        <form
          className="prn-result-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (result.trim() && !busy) void save();
          }}
        >
          <label htmlFor={fieldId}>What you saw after {medicationName} (required)</label>
          <textarea
            id={fieldId}
            rows={2}
            maxLength={500}
            value={result}
            onChange={(event) => setResult(event.target.value)}
          />
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <div className="prn-result-actions">
            <button type="submit" className="button primary" disabled={busy || !result.trim()}>
              {busy ? "Saving…" : "Save result"}
            </button>
            <button type="button" className="button" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
