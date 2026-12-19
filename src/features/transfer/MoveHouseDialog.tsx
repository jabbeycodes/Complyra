/**
 * MoveHouseDialog — T455: move an Individual to another house.
 *
 * Three plain steps an 80-year-old can follow:
 *   1. "Which house is this person moving to?" — every other house with how
 *      many places are taken; a full house says so in words and an icon and
 *      cannot be chosen. A short reason is required.
 *   2. "Check what moves" — what goes with the person (chart, medicines,
 *      consents, documents, life events, open items) and who will see them.
 *   3. Done — where they live now.
 *
 * No dates anywhere (D68): the move is on the moment it is saved. Nothing
 * here gates on training hours (D55) or consent gaps (D65). The database
 * (public.transfer_individual) checks permission and capacity again under a
 * lock and writes the Activity entry; its plain refusal is shown as written.
 */
import { useEffect, useId, useState } from "react";
import { AlertTriangle, ArrowRight, Ban, CheckCircle2, Home, Users } from "lucide-react";
import { Modal } from "../../components";
import { useData } from "../../data/DataProvider";
import {
  TRANSFER_REASON_MAX,
  housePlacesLabel,
  orderedTransferSites,
  transferAccessLines,
  transferMovesLines,
  transferReasonProblem,
  type TransferPreview,
  type TransferResult,
} from "../../data/individualTransfer";

type Step = "pick" | "confirm" | "done";

export function MoveHouseDialog({
  individualId,
  personName,
  onClose,
  onMoved,
}: {
  individualId: string;
  personName: string;
  /** Close without moving (or after the Done step). */
  onClose: () => void;
  /** Called once the move is saved, before the Done step shows. */
  onMoved?: (result: TransferResult) => void | Promise<void>;
}) {
  const { api } = useData();
  const reasonId = useId();
  const reasonHelpId = useId();
  const [preview, setPreview] = useState<TransferPreview | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState<Step>("pick");
  const [siteId, setSiteId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TransferResult | null>(null);

  useEffect(() => {
    let live = true;
    api.previewIndividualTransfer(individualId).then(
      (data) => { if (live) setPreview(data); },
      (err: unknown) => { if (live) setLoadError((err as Error).message || "Could not load the houses."); },
    );
    return () => { live = false; };
  }, [api, individualId]);

  const sites = preview ? orderedTransferSites(preview.sites) : [];
  const chosen = sites.find((site) => site.id === siteId) ?? null;
  const openCount = sites.filter((site) => !site.full).length;

  function goToConfirm() {
    setError("");
    if (!chosen) {
      setError("Choose the house this person is moving to.");
      return;
    }
    if (chosen.full) {
      setError(`${chosen.name} is full. Choose another house.`);
      return;
    }
    const problem = transferReasonProblem(reason);
    if (problem) {
      setError(problem);
      return;
    }
    setStep("confirm");
  }

  async function move() {
    if (!chosen || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await api.transferIndividual({ individualId, toSiteId: chosen.id, reason });
      setResult(saved);
      setStep("done");
      await onMoved?.(saved);
    } catch (err) {
      setError((err as Error).message || "Could not move this person.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Move ${personName} to another house`} onClose={onClose} wide>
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
              <Home size={20} aria-hidden="true" /> Lives at <strong>{preview.fromSiteName || "their house"}</strong> now.
            </p>
            {sites.length === 0 ? (
              <p className="move-house-note">There is no other house in your agency to move to.</p>
            ) : (
              <fieldset className="move-house-sites">
                <legend>Which house is this person moving to?</legend>
                {openCount === 0 && (
                  <p className="move-house-note">
                    Every other house is full. A place has to open up before this person can move.
                  </p>
                )}
                {sites.map((site) => (
                  <label
                    key={site.id}
                    className={`move-house-site${site.full ? " is-full" : ""}${site.id === siteId ? " is-selected" : ""}`}
                  >
                    <input
                      type="radio"
                      name={`move-house-site-${individualId}`}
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
            )}
            <label className="move-house-reason" htmlFor={reasonId}>
              Why is this person moving?
              <textarea
                id={reasonId}
                aria-describedby={reasonHelpId}
                rows={3}
                maxLength={TRANSFER_REASON_MAX}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <p id={reasonHelpId} className="move-house-help">
              Required. A few words are enough. This goes in the Activity log.
            </p>
            <div className="move-house-actions">
              <button type="button" className="button" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="button primary"
                onClick={goToConfirm}
                disabled={sites.length === 0 || openCount === 0}
              >
                Next: check what moves <ArrowRight size={18} aria-hidden="true" />
              </button>
            </div>
          </>
        )}

        {preview && chosen && step === "confirm" && (
          <>
            <p className="move-house-route">
              <span>{preview.fromSiteName || "Their house"}</span>
              <ArrowRight size={22} aria-hidden="true" />
              <span className="sr-only">moving to</span>
              <strong>{chosen.name}</strong>
            </p>
            <section className="move-house-section" aria-labelledby={`${reasonId}-moves`}>
              <h3 id={`${reasonId}-moves`}>Goes with this person</h3>
              <ul className="move-house-list">
                {transferMovesLines(preview).map((line) => (
                  <li key={line}>
                    <CheckCircle2 size={20} aria-hidden="true" /> {line}
                  </li>
                ))}
              </ul>
              <p className="move-house-help">Nothing is deleted. Past records stay in the chart.</p>
            </section>
            <section className="move-house-section" aria-labelledby={`${reasonId}-access`}>
              <h3 id={`${reasonId}-access`}>Who will see this person</h3>
              <ul className="move-house-list">
                {transferAccessLines(preview, chosen).map((line) => (
                  <li key={line}>
                    <Users size={20} aria-hidden="true" /> {line}
                  </li>
                ))}
              </ul>
            </section>
            <p className="move-house-reason-echo">
              <strong>Reason:</strong> {reason.replace(/\s+/g, " ").trim()}
            </p>
            <div className="move-house-actions">
              <button type="button" className="button" onClick={() => { setStep("pick"); setError(""); }} disabled={busy}>
                Back
              </button>
              <button type="button" className="button primary" onClick={move} disabled={busy}>
                {busy ? "Moving…" : `Move to ${chosen.name}`}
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
                {personName} now lives at <strong>{result.toSiteName}</strong>.
              </span>
            </p>
            <p className="move-house-help">The move is saved in the Activity log with your name and the reason.</p>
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
