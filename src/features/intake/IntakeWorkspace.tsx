/**
 * D62 (founder ruling 2026-12-17, closes T17) — the Intake page: the intake
 * form plus the Intake drafts list.
 *
 * A draft is an in-progress work-queue item, never a live Individual: it is
 * on no roster, in no count or score, and triggers no obligation. From the
 * list a draft can be resumed (the form reopens with what was entered) or
 * discarded (after a confirmation). Only activating a completed form creates
 * the Individual. Enforcement is the data layer (save_intake_draft /
 * list_intake_drafts / discard_intake_draft and the activation trigger in
 * 20261218180000); this is the surface.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowLeft, CheckCircle2, FilePen, Trash2, X } from "lucide-react";
import { useData } from "../../data/DataProvider";
import { canActivateIntake, canSaveIntakeDraft } from "../../data/permissions";
import {
  intakeDraftDuplicateState,
  intakeDraftMissing,
  intakeDraftTitle,
  type IntakeDraft,
} from "../../data/intakeDrafts";
import { findLikelyMatches, likelyReasonText } from "../../data/admission";
import { confirmDialog } from "../../components/ConfirmDialog";
import AddIndividualForm, { type IntakeFollowUp } from "../AddIndividualForm";
import type { ChartPerson } from "../../navigation/routes";
import "./intakeDrafts.css";

const WHEN = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Chicago",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

function when(iso: string) {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : WHEN.format(date);
}

export default function IntakeWorkspace({
  onCreated,
}: {
  onCreated: (created: ChartPerson, uploaded: boolean, siteName: string, followUp?: IntakeFollowUp) => void;
}) {
  const { api, session, workspace } = useData();
  const mayDraft = Boolean(session && canSaveIntakeDraft(session));
  const maySee = mayDraft || Boolean(session && canActivateIntake(session));
  const [drafts, setDrafts] = useState<IntakeDraft[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [resuming, setResuming] = useState<IntakeDraft | null>(null);
  // Remounts the form for a fresh intake or a different draft.
  const [formKey, setFormKey] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Something entered in the open draft that is not saved yet.
  const [unsaved, setUnsaved] = useState(false);
  // The draft just closed: said in words, and focus goes back to its row.
  const [closed, setClosed] = useState<IntakeDraft | null>(null);
  const listRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!closed) return;
    const row = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-draft-id]") ?? [])]
      .find((item) => item.dataset.draftId === closed.id);
    (row?.querySelector("button") ?? listRef.current)?.focus();
  }, [closed]);

  // T612: reloads can overlap (a save, then another save or a discard);
  // only the newest one may write the list.
  const latest = useRef(0);
  const load = useCallback(async () => {
    if (!maySee) return;
    const mine = ++latest.current;
    try {
      const next = await api.listIntakeDrafts();
      if (mine !== latest.current) return;
      setDrafts(next);
      setLoadError("");
    } catch (err) {
      if (mine !== latest.current) return;
      setLoadError((err as Error).message);
    }
  }, [api, maySee]);

  // T612: the save answer IS the saved draft, so the list shows it in the
  // same moment as "Draft saved" (site, "Still needed", last saved), then
  // re-reads in the background for anything else that changed.
  function showSaved(saved: IntakeDraft) {
    setDrafts((current) => {
      if (current === null) return current;
      const rest = current.filter((draft) => draft.id !== saved.id);
      return [saved, ...rest];
    });
  }

  useEffect(() => {
    void load();
  }, [load]);

  /** Every way out of an open draft asks first, but only when something would be lost. */
  async function leaveDraft(go: () => void) {
    if (resuming && unsaved) {
      const ok = await confirmDialog({
        title: "Discard your changes?",
        body: "The saved draft stays as it was. What you entered since the last save will not be kept.",
        confirmLabel: "Discard changes",
        cancelLabel: "Keep editing",
      });
      if (!ok) return;
    }
    go();
  }

  function closeDraft() {
    const draft = resuming;
    void leaveDraft(() => {
      startFresh();
      setClosed(draft);
    });
  }

  function resume(draft: IntakeDraft) {
    setActionError("");
    setClosed(null);
    setResuming(draft);
    setFormKey((k) => k + 1);
  }

  function startFresh() {
    setClosed(null);
    setResuming(null);
    setFormKey((k) => k + 1);
  }

  async function discard(draft: IntakeDraft) {
    const ok = await confirmDialog({
      title: "Discard this intake draft?",
      body: `“${intakeDraftTitle(draft)}” and everything entered in it will be removed. This cannot be undone. No Individual was created from it.`,
      confirmLabel: "Discard draft",
      cancelLabel: "Keep draft",
    });
    if (!ok) return;
    setBusyId(draft.id);
    setActionError("");
    setClosed(null);
    try {
      await api.discardIntakeDraft(draft.id);
      if (resuming?.id === draft.id) startFresh();
      await load();
    } catch (err) {
      setActionError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  const list = drafts ?? [];

  return (
    <div className="intake-workspace">
      {maySee && (
        <section className="panel intake-drafts" ref={listRef} tabIndex={-1} aria-labelledby="intake-drafts-heading">
          <h2 id="intake-drafts-heading">Intake drafts</h2>
          <p className="cell-sub">
            Unfinished intakes. A draft is not an Individual yet: it is not on any roster or score
            until it is activated.
          </p>
          {loadError && (
            <p className="inline-error" role="alert">
              {loadError}
            </p>
          )}
          {actionError && (
            <p className="inline-error" role="alert">
              {actionError}
            </p>
          )}
          {closed && (
            <p className="quiet-note intake-closed" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>Closed the draft for {intakeDraftTitle(closed)}. It is still saved here.</span>
            </p>
          )}
          {drafts === null && !loadError ? (
            <p className="cell-sub">Loading drafts…</p>
          ) : list.length === 0 && !loadError ? (
            <p className="cell-sub">No intake drafts.</p>
          ) : (
            <ul className="intake-draft-list" aria-label="Intake drafts">
              {list.map((draft) => {
                const missing = intakeDraftMissing(draft.fields);
                const open = resuming?.id === draft.id;
                const dup = intakeDraftDuplicateState(draft);
                // T665: the form's "Similar record" advice (T610) shows on the
                // draft too, so a similar person is never a plain "Ready".
                const likely = dup.state === "none"
                  ? findLikelyMatches(workspace?.individuals ?? [], draft.fields)
                  : [];
                return (
                  <li key={draft.id} data-draft-id={draft.id} className={`intake-draft-row${open ? " is-open" : ""}`}>
                    <div className="intake-draft-main">
                      <strong>{intakeDraftTitle(draft)}</strong>
                      <span className="cell-sub">
                        {draft.siteName || "No program site yet"}
                      </span>
                      <span className="cell-sub">
                        Started by {draft.startedByName || "a staff member"} · {when(draft.startedAt)}
                      </span>
                      {draft.updatedAt !== draft.startedAt && (
                        <span className="cell-sub">
                          Last saved by {draft.updatedByName || "a staff member"} · {when(draft.updatedAt)}
                        </span>
                      )}
                      {dup.state === "on_roster" || dup.state === "other_draft" ? (
                        <p className="intake-draft-flag" role="note">
                          <AlertTriangle size={18} aria-hidden="true" />
                          <span>
                            <strong>
                              {dup.state === "on_roster" ? "Possible duplicate: already on the roster" : "Possible duplicate: another draft"}
                            </strong>
                            {dup.matches.map((match, index) => (
                              <span key={match.individualId ?? match.draftId ?? `hidden-${index}`} className="intake-draft-flag-line">
                                {!match.visible
                                  ? "Someone you cannot see has the same details. Ask a program manager or administrator to check."
                                  : match.kind === "individual"
                                    ? `${match.name}${match.siteName ? ` · ${match.siteName}` : ""} · born ${match.dateOfBirth}`
                                    : `Draft for ${match.name || "the same person"} · started by ${match.startedByName || "a staff member"}${match.startedAt ? ` · ${when(match.startedAt)}` : ""}`}
                              </span>
                            ))}
                            <span className="intake-draft-flag-line">
                              {dup.state === "on_roster"
                                ? "If this is the same person, discard this draft. Resume it only if it is a different person."
                                : "Keep one draft for each person. Discard the extra one, or resume it to confirm it is a different person."}
                            </span>
                          </span>
                        </p>
                      ) : dup.state === "confirmed" ? (
                        <span className="cell-sub intake-draft-confirmed">
                          <CheckCircle2 size={16} aria-hidden="true" />
                          <span>
                            Possible duplicate, checked as a different person by{" "}
                            {dup.confirmation.confirmedByName || "a staff member"}: “{dup.confirmation.reason}”
                          </span>
                        </span>
                      ) : likely.length > 0 ? (
                        <p className="intake-draft-flag" role="note">
                          <AlertTriangle size={18} aria-hidden="true" />
                          <span>
                            <strong>Similar record on your roster</strong>
                            {likely.map((match) => (
                              <span key={match.individualId} className="intake-draft-flag-line">
                                {`${match.name}${match.siteName ? ` · ${match.siteName}` : ""} · born ${match.dateOfBirth} · ${likelyReasonText(match.reason)}`}
                              </span>
                            ))}
                          </span>
                        </p>
                      ) : null}
                      <span className="cell-sub">
                        {missing.length
                          ? `Still needed: ${missing.join(", ")}`
                          : dup.state === "on_roster" || dup.state === "other_draft"
                            ? "Details complete. Check the possible duplicate before activating."
                            : likely.length > 0
                              ? "Details complete. Check the similar record is not the same person before activating."
                              : "Ready to activate"}
                      </span>
                    </div>
                    <div className="intake-draft-actions">
                      <button
                        type="button"
                        className="button primary"
                        disabled={busyId === draft.id || open}
                        onClick={() => void leaveDraft(() => resume(draft))}
                      >
                        <FilePen size={16} aria-hidden="true" />
                        {open ? "Open below" : "Resume"}
                      </button>
                      {mayDraft && (
                        <button
                          type="button"
                          className="button danger"
                          disabled={busyId === draft.id}
                          onClick={() => void discard(draft)}
                        >
                          <Trash2 size={16} aria-hidden="true" />
                          Discard
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      <section className="panel intake-panel" aria-label={resuming ? "Resume intake draft" : "New intake"}>
        {resuming && (
          <div className="intake-resume-head">
            <p className="cell-sub">
              Resuming the draft for <strong>{intakeDraftTitle(resuming)}</strong>.
            </p>
            <div className="intake-resume-actions">
              <button type="button" className="button" onClick={closeDraft}>
                <X size={16} aria-hidden="true" />
                Close draft
              </button>
              <button type="button" className="button" onClick={() => void leaveDraft(startFresh)}>
                <ArrowLeft size={16} aria-hidden="true" />
                Start a new intake instead
              </button>
            </div>
          </div>
        )}
        <AddIndividualForm
          key={formKey}
          draft={resuming}
          onUnsaved={setUnsaved}
          onClose={resuming ? closeDraft : undefined}
          onDraftSaved={(saved) => {
            setResuming(saved);
            showSaved(saved);
            void load();
          }}
          onCreated={(created, uploaded, siteName, followUp) => {
            setResuming(null);
            void load();
            onCreated(created, uploaded, siteName, followUp);
          }}
        />
      </section>
    </div>
  );
}
