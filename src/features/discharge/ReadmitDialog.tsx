/**
 * ReadmitDialog — T456: re-admit a discharged Individual to a house.
 *
 * Re-uses the admission / transfer machinery: the same house list (places
 * taken, staff, Has room / Full — no room) and the same capacity rule,
 * checked again by the database under a lock (public.readmit_individual).
 * The person keeps their whole chart; no new record is made. No dates (D68).
 */
import { useEffect, useId, useState } from "react";
import { AlertTriangle, Ban, CheckCircle2, Home, RotateCcw } from "lucide-react";
import { Modal } from "../../components";
import { useData } from "../../data/DataProvider";
import { DISCHARGE_NOTE_MAX, readmitNoteProblem, type ReadmitPreview, type ReadmitResult } from "../../data/individualDischarge";
import { housePlacesLabel, orderedTransferSites } from "../../data/individualTransfer";

type Step = "pick" | "done";

export function ReadmitDialog({
  individualId,
  personName,
  onClose,
  onReadmitted,
}: {
  individualId: string;
  personName: string;
  onClose: () => void;
  onReadmitted?: (result: ReadmitResult) => void | Promise<void>;
}) {
  const { api } = useData();
  const noteId = useId();
  const noteHelpId = useId();
  const [preview, setPreview] = useState<ReadmitPreview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState<Step>("pick");
  const [siteId, setSiteId] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReadmitResult | null>(null);

  useEffect(() => {
    let live = true;
    api.previewIndividualReadmission(individualId).then(
      (data) => {
        if (!live) return;
        setPreview(data);
        // Their last house is the likely choice when it has room.
        const last = data.sites.find((site) => site.id === data.lastSiteId && !site.full);
        if (last) setSiteId(last.id);
      },
      (err: unknown) => { if (live) setLoadError((err as Error).message || "Could not load the houses."); },
    );
    return () => { live = false; };
  }, [api, individualId]);

  const sites = preview ? orderedTransferSites(preview.sites) : [];
  const chosen = sites.find((site) => site.id === siteId) ?? null;
  const openCount = sites.filter((site) => !site.full).length;

  async function readmit() {
    setError("");
    if (!chosen) {
      setError("Choose the house this person is coming back to.");
      return;
    }
    if (chosen.full) {
      setError(`${chosen.name} is full. Choose another house.`);
      return;
    }
    const problem = readmitNoteProblem(note);
    if (problem) {
      setError(problem);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const saved = await api.readmitIndividual({ individualId, siteId: chosen.id, note });
      setResult(saved);
      setStep("done");
      await onReadmitted?.(saved);
    } catch (err) {
      setError((err as Error).message || "Could not re-admit this person.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Re-admit ${personName}`} onClose={onClose} wide>
      <div className="move-house">
        {error && (
          <p className="move-house-alert" role="alert">
            <AlertTriangle size={20} aria-hidden="true" /> {error}
          </p>
        )}
        {!preview && !loadError && <p className="move-house-lead" role="status">Loading the houses…</p>}
        {loadError && (
          <p className="move-house-alert" role="alert">
            <AlertTriangle size={20} aria-hidden="true" /> {loadError}
          </p>
        )}

        {preview && step === "pick" && (
          <>
            <p className="move-house-lead">
              <Home size={20} aria-hidden="true" /> Last lived at <strong>{preview.lastSiteName || "a house"}</strong>.
              Their chart comes back as it was.
            </p>
            <fieldset className="move-house-sites">
              <legend>Which house is this person coming back to?</legend>
              {openCount === 0 && (
                <p className="move-house-note">Every house is full. A place has to open up first.</p>
              )}
              {sites.map((site) => (
                <label
                  key={site.id}
                  className={`move-house-site${site.full ? " is-full" : ""}${site.id === siteId ? " is-selected" : ""}`}
                >
                  <input
                    type="radio"
                    name={`readmit-site-${individualId}`}
                    value={site.id}
                    checked={site.id === siteId}
                    disabled={site.full}
                    onChange={() => { setSiteId(site.id); setError(""); }}
                  />
                  <span className="move-house-site-main">
                    <strong>{site.name}</strong>
                    <span>{housePlacesLabel(site)}</span>
                    <span>{site.staff} staff work here</span>
                  </span>
                  {site.full ? (
                    <span className="move-house-status is-full">
                      <Ban size={18} aria-hidden="true" /> Full — no room
                    </span>
                  ) : (
                    <span className="move-house-status is-open">
                      <CheckCircle2 size={18} aria-hidden="true" /> Has room
                    </span>
                  )}
                </label>
              ))}
            </fieldset>
            <label className="move-house-reason" htmlFor={noteId}>
              Why is this person coming back?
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
              Required. A few words are enough. Kept with the re-admission on this person's chart; the Activity log records only who re-admitted them and the house. Staff assignments to this person are
              not turned back on; the house's staff see them again right away.
            </p>
            <div className="move-house-actions">
              <button type="button" className="button" onClick={onClose}>
                Cancel
              </button>
              <button type="button" className="button primary" onClick={readmit} disabled={busy || openCount === 0}>
                <RotateCcw size={18} aria-hidden="true" />{" "}
                {busy ? "Re-admitting…" : chosen ? `Re-admit to ${chosen.name}` : "Re-admit"}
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
                {personName} is active again at <strong>{result.siteName}</strong>.
              </span>
            </p>
            <p className="move-house-help">The re-admission is saved on this person's chart with your note. The Activity log shows your name and the house.</p>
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
