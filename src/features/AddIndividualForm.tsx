import { useEffect, useMemo, useState } from "react";
import { FileText, UserPlus } from "lucide-react";
import { Tabs, TabsList, TabsTab } from "@ui-sdk/react/tabs";
import { useData } from "../data/DataProvider";
import { assertChartPdf, CHART_DOCUMENT_MAX_LABEL } from "../data/documentLimits";
import { centralTodayIso } from "../data/menuRecords";
import { canEditIndividualPhoto, photoConsentGate } from "../data/individualPhotos";
import { useOperatingRules } from "./employeeHub/useOvertimeLines";
import PhotoEditor from "./photos/PhotoEditor";
import AddSiteForm from "./AddSiteForm";
import { can } from "../data/status";
import { canActivateIntake, canSaveIntakeDraft } from "../data/permissions";
import {
  intakeDraftHasContent,
  intakeDraftMissing,
  type IntakeDraft,
  type IntakeDraftFields,
} from "../data/intakeDrafts";
import { countIndividualsAtSite, siteAtCapacityMessage, siteIndividualCap } from "../data/siteCapacity";
import { canUploadDocuments, getDocumentsApi } from "./documents/documents";
import { runAiDocumentUpload, type AiUploadPhase } from "./documents/aiUpload";
import { isNoReadableTextError } from "./documents/extractText";

type Mode = "pcsp" | "manual" | "existing";

/** What happened to the PCSP after the Individual was created. */
export interface IntakeFollowUp {
  filedForExisting?: boolean;
  /** AI extraction finished: open Extraction review on this upload. */
  uploadId?: string;
  /** The Individual exists, but AI extraction did not finish. */
  aiError?: string;
  /**
   * The PCSP is filed on the chart, but it is a scan with no readable text,
   * so AI processing was skipped (nothing was sent to the model).
   */
  aiSkippedNoText?: boolean;
  /** Why AI processing was skipped (plain language, from the reader). */
  aiSkippedReason?: string;
  /** The Individual exists, but the chosen photo was not saved. */
  photoError?: string;
}

const PHASE_LABELS: Record<AiUploadPhase, string> = {
  reading: "Reading the PCSP…",
  uploading: "Uploading the PCSP…",
  extracting: "Extracting requirements for your review…",
  done: "Extraction ready for review",
};

/** The Program site choice that opens the new-site fields. */
const NEW_SITE_VALUE = "__new_site__";

export default function AddIndividualForm({
  initialSiteId,
  onCreated,
  draft,
  onDraftSaved,
}: {
  initialSiteId?: string | null;
  onCreated?: (name: string, uploaded: boolean, siteName: string, followUp?: IntakeFollowUp) => void;
  /**
   * D62: resume this Intake draft. Remount the form (React key) to resume a
   * different one. A draft is not an Individual; only activating creates one.
   */
  draft?: IntakeDraft | null;
  /** D62: a draft was saved (first save or saved changes). */
  onDraftSaved?: (draft: IntakeDraft) => void;
}) {
  const { api, session, workspace, refresh } = useData();
  const docs = useMemo(() => getDocumentsApi(api), [api]);
  const canExtract = canUploadDocuments(session);
  // null while loading; false when the agency's AI gate (BAA) is off.
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [extractWithAi, setExtractWithAi] = useState(true);
  const [phase, setPhase] = useState<AiUploadPhase | "creating" | null>(null);
  const lockedSiteId =
    session?.roleKey === "house_manager" ? session.siteId : null;
  const sites = workspace?.sites ?? [];
  const [mode, setMode] = useState<Mode>(draft ? "manual" : "pcsp");
  const [existingId, setExistingId] = useState("");
  const [fullName, setFullName] = useState(draft?.fields.fullName ?? "");
  const [goesBy, setGoesBy] = useState(draft?.fields.goesBy ?? "");
  const [dateOfBirth, setDateOfBirth] = useState(draft?.fields.dateOfBirth ?? "");
  const [dmhId, setDmhId] = useState(draft?.fields.dmhId ?? "");
  const [siteId, setSiteId] = useState(
    lockedSiteId ?? (draft ? draft.fields.siteId : initialSiteId ?? ""),
  );
  // D62: the draft this form is editing (set after the first Save draft).
  const [draftId, setDraftId] = useState<string | null>(draft?.id ?? null);
  // The draft version this form is showing (exact server string). Saves and
  // activation send it back so a stale copy never overwrites or scrubs a
  // newer save.
  const [draftVersion, setDraftVersion] = useState<string | null>(draft?.updatedAt ?? null);
  const [draftNote, setDraftNote] = useState("");
  const mayDraft = Boolean(session && canSaveIntakeDraft(session));
  const mayActivate = Boolean(session && canActivateIntake(session));
  // A house manager is locked to their own home, so never adds one here.
  const canAddSite = !lockedSiteId && Boolean(session && can(session, "sites.create"));
  const [addingSite, setAddingSite] = useState(false);
  const [enrolledOn, setEnrolledOn] = useState(
    draft ? draft.fields.enrolledOn : centralTodayIso(),
  );
  const [file, setFile] = useState<File | null>(null);
  const [pageCount, setPageCount] = useState("");
  const [planEffectiveOn, setEffectiveOn] = useState("");
  const effectiveOn = planEffectiveOn || enrolledOn || centralTodayIso();
  const rules = useOperatingRules(session);
  const canAddPhoto = Boolean(session && canEditIndividualPhoto(session.roleKey, rules.photoEditors));
  // A new Individual has no consent recorded yet.
  const photoGate = photoConsentGate(rules.photoConsent, "missing");
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [photoTakenOn, setPhotoTakenOn] = useState(centralTodayIso());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedSite = useMemo(
    () => sites.find((site) => site.id === siteId),
    [sites, siteId],
  );
  const occupancy = selectedSite
    ? countIndividualsAtSite(workspace?.individuals ?? [], selectedSite.id)
    : 0;
  const cap = siteIndividualCap(session?.agencyCode ?? "");
  const atCap = Boolean(selectedSite) && occupancy >= cap;

  useEffect(() => {
    const next = lockedSiteId ?? (draft ? "" : initialSiteId ?? "");
    if (next) setSiteId(next);
  }, [lockedSiteId, initialSiteId, draft]);

  useEffect(() => {
    if (!canExtract) return;
    let cancelled = false;
    docs
      .getAiSettings()
      .then((settings) => !cancelled && setAiAvailable(settings.aiProcessingEnabled))
      .catch(() => !cancelled && setAiAvailable(false));
    return () => {
      cancelled = true;
    };
  }, [docs, canExtract]);

  const existing = mode === "existing";
  const people = (workspace?.individuals ?? []).filter(
    (person) => !lockedSiteId || person.siteId === lockedSiteId,
  );
  const selectedPerson = people.find((person) => person.id === existingId);
  const runAi = mode !== "manual" && canExtract && aiAvailable === true && extractWithAi;
  const draftFields: IntakeDraftFields = {
    fullName,
    goesBy,
    dateOfBirth,
    dmhId,
    siteId: addingSite ? "" : siteId,
    enrolledOn,
  };
  const missingForActivation = intakeDraftMissing(draftFields);

  async function saveDraft() {
    if (busy) return;
    if (!intakeDraftHasContent(draftFields)) {
      setError("Enter at least one detail before saving a draft.");
      return;
    }
    setBusy(true);
    setError("");
    setDraftNote("");
    try {
      const saved = await api.saveIntakeDraft({
        id: draftId,
        fields: draftFields,
        expectedUpdatedAt: draftVersion,
      });
      setDraftId(saved.id);
      setDraftVersion(saved.updatedAt);
      setDraftNote(
        "Draft saved. It is not on any roster yet. A photo or PCSP file is not kept in a draft; add it when you activate.",
      );
      onDraftSaved?.(saved);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="setup-form"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (!existing && !mayActivate) {
          setError("You can save this as a draft. Someone who can activate Individuals will finish it.");
          return;
        }
        if (mode !== "manual" && !file) {
          setError("Choose a valid PCSP PDF before continuing.");
          return;
        }
        if (existing && !selectedPerson) {
          setError("Choose the Individual whose chart should receive the PCSP.");
          return;
        }
        if (!existing && addingSite) {
          setError("Create the new program site or cancel it first.");
          return;
        }
        if (!existing && atCap) {
          setError(siteAtCapacityMessage(occupancy, cap));
          return;
        }
        setBusy(true);
        setError("");
        setPhase("creating");
        try {
          const created = selectedPerson && existing && file
            ? { id: selectedPerson.id, name: selectedPerson.name }
            : await api.createIndividual({
            fullName,
            dateOfBirth,
            siteId,
            goesBy,
            dmhId,
            enrolledOn,
            file: mode === "pcsp" ? file ?? undefined : undefined,
            pageCount: Number(pageCount) || 1,
            effectiveOn,
            intakeDraftId: draftId ?? undefined,
            intakeDraftUpdatedAt: draftId ? draftVersion ?? undefined : undefined,
          });
          if (existing && file) {
            await api.uploadDocument({
              individualId: created.id,
              file,
              title: `${created.name} · PCSP`,
              kind: "pcsp",
              pageCount: Number(pageCount),
              effectiveOn,
              requirementTitle: `Acknowledge PCSP for ${created.name}`,
              category: "PCSP acknowledgments",
              dueOn: effectiveOn,
              frequency: "On plan update",
              sourcePage: 1,
            });
          }
          // The Individual now exists, so a photo or AI failure must not send
          // the manager back to a form whose resubmit would add them twice.
          let followUp: IntakeFollowUp | undefined = existing ? { filedForExisting: true } : undefined;
          if (!existing && photo && canAddPhoto && photoGate.allowed) {
            try {
              await api.addIndividualPhoto(created.id, photo, photoTakenOn);
            } catch (err) {
              followUp = { photoError: (err as Error).message };
            }
          }
          await refresh();
          if (runAi && file) {
            try {
              const { uploadId } = await runAiDocumentUpload(
                docs,
                { individualId: created.id, documentType: "pcsp", file },
                setPhase,
              );
              followUp = { ...followUp, uploadId };
            } catch (err) {
              followUp = isNoReadableTextError(err)
                ? { ...followUp, aiSkippedNoText: true, aiSkippedReason: err.message }
                : {
                    ...followUp,
                    aiError:
                      (err as Error).message ||
                      "AI extraction did not finish. Upload the PCSP again from Document upload.",
                  };
            }
          }
          onCreated?.(
            created.name,
            mode !== "manual",
            (existing ? selectedPerson?.site : selectedSite?.name) ?? "this site",
            followUp,
          );
        } catch (err) {
          setError((err as Error).message);
          if (mode === "pcsp") await refresh().catch(() => undefined);
          setBusy(false);
          setPhase(null);
        }
      }}
    >
      <p className="form-help">
        Start from a PCSP when you have one. Or add the Individual now and
        attach the plan later.
      </p>
      <Tabs value={mode} onValueChange={(value) => {
        setMode(value as Mode);
        setError("");
      }}>
        <TabsList className="choice-row" aria-label="How to add this Individual">
          <TabsTab
            value="pcsp"
            disabled={busy}
            className={({ selected }) => `choice-card${selected ? " active" : ""}`}
          >
            <FileText size={20} />
            <strong>Upload a PCSP</strong>
            <span>Creates the Individual and a plan draft for review.</span>
          </TabsTab>
          <TabsTab
            value="manual"
            disabled={busy}
            className={({ selected }) => `choice-card${selected ? " active" : ""}`}
          >
            <UserPlus size={20} />
            <strong>Add by hand</strong>
            <span>Name, date of birth, and site. No file required.</span>
          </TabsTab>
          {session && can(session, "documents.upload") && !draftId && (
            <TabsTab
              value="existing"
              disabled={busy}
              className={({ selected }) => `choice-card${selected ? " active" : ""}`}
            >
              <FileText size={20} />
              <strong>File for an existing Individual</strong>
              <span>Add a PCSP draft to an existing chart.</span>
            </TabsTab>
          )}
        </TabsList>
      </Tabs>
      {existing ? (
        <label className="form-label">
          Individual
          <select value={existingId} onChange={(e) => setExistingId(e.target.value)} required disabled={busy}>
            <option value="">Select an Individual…</option>
            {people.map((person) => (
              <option key={person.id} value={person.id}>{person.name} · {person.site}</option>
            ))}
          </select>
        </label>
      ) : (
        <>
          {canAddPhoto && (
            <fieldset className="intake-photo">
              <legend className="form-label">Photo (optional)</legend>
              {photoGate.message && (
                <p className="quiet-note">
                  {photoGate.allowed
                    ? "Record photograph consent in Rights & consents after adding the Individual."
                    : "Your agency asks for photograph consent first. Add the photo from the chart once it is recorded."}
                </p>
              )}
              {photoGate.allowed && <PhotoEditor onChange={setPhoto} disabled={busy} />}
              {photo && (
                <label className="form-label">
                  Photo taken on
                  <input
                    type="date"
                    value={photoTakenOn}
                    max={centralTodayIso()}
                    onChange={(e) => setPhotoTakenOn(e.target.value)}
                    required
                  />
                </label>
              )}
            </fieldset>
          )}
          <label className="form-label">
            Legal name
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="e.g. Ellis Hart"
              required
            />
          </label>
          <div className="form-two">
            <label className="form-label">
              Goes by
              <input
                value={goesBy}
                onChange={(e) => setGoesBy(e.target.value)}
                placeholder="Preferred name"
              />
            </label>
            <label className="form-label">
              Date of birth
              <input
                type="date"
                value={dateOfBirth}
                onChange={(e) => setDateOfBirth(e.target.value)}
                required
              />
            </label>
          </div>
          <div className="form-two">
            <label className="form-label">
              Program site
              <select
                value={addingSite ? NEW_SITE_VALUE : siteId}
                onChange={(e) => {
                  if (e.target.value === NEW_SITE_VALUE) {
                    setAddingSite(true);
                    setSiteId("");
                    return;
                  }
                  setAddingSite(false);
                  setSiteId(e.target.value);
                }}
                disabled={Boolean(lockedSiteId) || busy}
                required
              >
                {!lockedSiteId && <option value="">Select a program site…</option>}
                {sites.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
                {canAddSite && <option value={NEW_SITE_VALUE}>+ Add a new program site…</option>}
              </select>
            </label>
            <label className="form-label">
              Enrollment date (optional)
              <input
                type="date"
                value={enrolledOn}
                onChange={(e) => setEnrolledOn(e.target.value)}
              />
            </label>
          </div>
          {addingSite && (
            <AddSiteForm
              embedded
              onCancel={() => setAddingSite(false)}
              onCreated={(_name, id) => {
                setAddingSite(false);
                setSiteId(id);
              }}
            />
          )}
          <label className="form-label">
            DMH ID (optional)
            <input
              value={dmhId}
              onChange={(e) => setDmhId(e.target.value)}
              placeholder="If known"
            />
          </label>
          {selectedSite && (
            <p className="quiet-note">
              {selectedSite.name} · {selectedSite.program || "Program site"} · {occupancy} of {cap}{" "}
              Individuals
            </p>
          )}
          {atCap && (
            <p className="inline-error" role="alert">
              {siteAtCapacityMessage(occupancy, cap)}
            </p>
          )}
        </>
      )}
      {mode !== "manual" && (
        <>
          <label className="upload-zone">
            <FileText size={22} />
            <strong>{file ? file.name : "Choose the PCSP PDF"}</strong>
            <span>PDF up to {CHART_DOCUMENT_MAX_LABEL} · fictional files only in this preview</span>
            <input
              aria-label="Choose PCSP PDF"
              type="file"
              accept="application/pdf,.pdf"
              disabled={busy}
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                setFile(null);
                if (!chosen) return;
                try {
                  assertChartPdf(chosen);
                  setFile(chosen);
                  setError("");
                } catch (err) {
                  setError((err as Error).message);
                  e.target.value = "";
                }
              }}
            />
          </label>
          <div className="form-two">
            <label className="form-label">
              Plan effective date
              <input
                type="date"
                value={effectiveOn}
                onChange={(e) => setEffectiveOn(e.target.value)}
                required
              />
            </label>
            <label className="form-label">
              Page count
              <input
                type="number"
                min="1"
                max="9999"
                value={pageCount}
                onChange={(e) => setPageCount(e.target.value)}
                required
              />
            </label>
          </div>
          {canExtract && aiAvailable === true && (
            <label className="form-check">
              <input
                type="checkbox"
                checked={extractWithAi}
                onChange={(e) => setExtractWithAi(e.target.checked)}
              />
              <span>
                <strong>Extract requirements with AI for my review</strong>
                <span className="form-help">
                  Goals and tracking frequencies, protocols, physician orders, diet,
                  training and deadlines are proposed for you to correct, add to, and
                  approve. Nothing is tracked until you approve it.
                </span>
              </span>
            </label>
          )}
          {canExtract && aiAvailable === false && (
            <p className="quiet-note">
              AI extraction is off for your agency (a signed BAA is required). The PCSP
              is filed on the chart; add physician orders and ISP goals by hand from the
              chart.
            </p>
          )}
        </>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {busy && phase && phase !== "creating" && (
        <p className="quiet-note" role="status" aria-live="polite">
          {PHASE_LABELS[phase]}
        </p>
      )}
      {draftNote && (
        <p className="quiet-note" role="status" aria-live="polite">
          {draftNote}
        </p>
      )}
      {!existing && draftId && missingForActivation.length > 0 && (
        <p className="quiet-note">
          Still needed to activate: {missingForActivation.join(", ")}.
        </p>
      )}
      {!existing && !mayActivate && mayDraft && (
        <p className="quiet-note">
          You can save this intake as a draft. Someone who can activate Individuals will finish it.
        </p>
      )}
      {!existing && mayDraft && (
        <button
          className="button full"
          type="button"
          onClick={() => void saveDraft()}
          disabled={busy}
        >
          {draftId ? "Save draft changes" : "Save draft"}
        </button>
      )}
      {(existing || mayActivate) && (
      <button className="button primary full" type="submit" disabled={busy || (!existing && atCap)}>
        {busy && phase === "creating"
          ? existing ? "Filing…" : "Adding…"
          : busy
            ? "Extracting…"
            : existing
              ? "File PCSP for review"
              : runAi
              ? "Add Individual and extract requirements"
              : mode === "pcsp"
                ? "Add Individual and send plan for review"
                : draftId
                  ? "Activate Individual"
                  : "Add Individual"}
      </button>
      )}
    </form>
  );
}
