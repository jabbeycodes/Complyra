import { useEffect, useId, useMemo, useState } from "react";
import { AlertTriangle, FileText, Info, UserPlus, X } from "lucide-react";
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
  admissionDetailsOf,
  intakeDraftHasContent,
  intakeDraftMissing,
  sameIntakeDraftFields,
  type IntakeDraft,
  type IntakeDraftFields,
} from "../data/intakeDrafts";
import {
  DUPLICATE_REASON_MIN,
  duplicateReasonText,
  findLikelyMatches,
  likelyReasonText,
  emptyAdmissionDetails,
  intakeDuplicateCheckable,
  intakeDuplicateKey,
  MEDICAID_OPTIONS,
  PossibleDuplicateError,
  SEX_OPTIONS,
  type AdmissionDetails,
  type DuplicateMatch,
} from "../data/admission";
import { siteAtCapacityMessage, siteIndividualCap } from "../data/siteCapacity";
import { confirmDialog } from "../components/ConfirmDialog";
import { withoutAsking } from "../navigation/leaveGuard";
import { routeHash } from "../navigation/routes";
import { canUploadDocuments, getDocumentsApi } from "./documents/documents";
import { runAiDocumentUpload, type AiUploadPhase } from "./documents/aiUpload";
import { personLabel } from "../components/personLabel";
import { isNoReadableTextError } from "./documents/extractText";
import { useLeaveCheck, type LeaveCheck } from "./healthTrack/leaveCheck";
import { addIndividualNeeds } from "./intake/addIndividualNeeds";
import type { ChartPerson } from "../navigation/routes";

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
  leaveRef,
  onClose,
}: {
  initialSiteId?: string | null;
  onCreated?: (created: ChartPerson, uploaded: boolean, siteName: string, followUp?: IntakeFollowUp) => void;
  /**
   * D62: resume this Intake draft. Remount the form (React key) to resume a
   * different one. A draft is not an Individual; only activating creates one.
   */
  draft?: IntakeDraft | null;
  /** D62: a draft was saved (first save or saved changes). */
  onDraftSaved?: (draft: IntakeDraft) => void;
  /** The page the form stands on borrows its leave check. Left out by a dialog. */
  leaveRef?: { current: LeaveCheck | null };
  /** Shows "Close draft" under the form; the owner asks first when something is unsaved. */
  onClose?: () => void;
}) {
  const { api, session, workspace, refresh } = useData();
  const docs = useMemo(() => getDocumentsApi(api), [api]);
  const canExtract = canUploadDocuments(session);
  // null while loading; false when the agency's AI gate (BAA) is off.
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  // T665: off until the person chooses it. The PCSP goes to the model only
  // when someone asks for that.
  const [extractWithAi, setExtractWithAi] = useState(false);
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
  // Admission upgrade: the details captured once at intake.
  const [details, setDetails] = useState<AdmissionDetails>(() =>
    draft ? admissionDetailsOf({ ...draft.fields }) : emptyAdmissionDetails(),
  );
  const setDetail = (key: keyof AdmissionDetails) => (value: string) =>
    setDetails((current) => ({ ...current, [key]: value }));
  // Possible duplicates found for the current name / date of birth / DMH ID
  // (null = not checked yet), and the "different person" confirmation.
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [differentPerson, setDifferentPerson] = useState(false);
  const [duplicateReason, setDuplicateReason] = useState("");
  // T522: this draft was already saved as a confirmed different person, for
  // the identity in `key` (name, date of birth, DMH ID). Saving it again
  // with the same identity is not asked twice; activation still is.
  const [draftConfirmation, setDraftConfirmation] = useState<
    (NonNullable<IntakeDraft["duplicateConfirmation"]> & { key: string }) | null
  >(() =>
    draft?.duplicateConfirmation
      ? { ...draft.duplicateConfirmation, key: intakeDuplicateKey(draft.fields) }
      : null,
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
  const needsId = useId();

  const selectedSite = useMemo(
    () => sites.find((site) => site.id === siteId),
    [sites, siteId],
  );
  // T503: the count comes from the server for exactly the selected site
  // (every Individual living there, not only the ones this seat reads).
  // A result is shown only while it still belongs to the selected site, so
  // a slow answer for the previous site can never label the new one.
  const [siteCount, setSiteCount] = useState<{ siteId: string; count: number | null; error: string }>({
    siteId: "",
    count: null,
    error: "",
  });
  useEffect(() => {
    if (!selectedSite) return;
    let live = true;
    setSiteCount({ siteId: selectedSite.id, count: null, error: "" });
    api.siteIndividualCount(selectedSite.id).then(
      (count) => live && setSiteCount({ siteId: selectedSite.id, count, error: "" }),
      (err: Error) => live && setSiteCount({ siteId: selectedSite.id, count: null, error: err.message }),
    );
    return () => {
      live = false;
    };
    // Re-count when the roster changes (someone admitted or moved meanwhile).
  }, [api, selectedSite, workspace?.individuals]);
  const countForSite = selectedSite && siteCount.siteId === selectedSite.id ? siteCount : null;
  const occupancy = countForSite?.count ?? null;
  const cap = siteIndividualCap(session?.agencyCode ?? "");
  const atCap = occupancy !== null && occupancy >= cap;
  const siteStaff = (workspace?.staff ?? []).filter((member) => selectedSite && member.siteId === selectedSite.id);

  // A changed name, date of birth or DMH ID needs a fresh duplicate check.
  useEffect(() => {
    setDuplicates(null);
    setDifferentPerson(false);
    setDuplicateReason("");
  }, [fullName, dateOfBirth, dmhId]);

  // T522: check as soon as the form names someone (a legal name and a full
  // date of birth, or a DMH ID), so the possible-duplicate panel shows while
  // typing, not only on submit. Save draft and activation check again
  // anyway, and the data layer refuses an unconfirmed duplicate on both.
  const mayCheckDuplicates = mayDraft || mayActivate;
  useEffect(() => {
    if (mode === "existing" || !mayCheckDuplicates) return;
    const identity = { fullName, dateOfBirth, dmhId };
    if (!intakeDuplicateCheckable(identity)) return;
    let live = true;
    const timer = window.setTimeout(() => {
      api.checkIndividualDuplicates({ ...identity, excludeDraftId: draftId }).then(
        (found) => live && setDuplicates(found),
        // A failed early check is not shown: the save / activate check reports it.
        () => undefined,
      );
    }, 400);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [api, mode, mayCheckDuplicates, fullName, dateOfBirth, dmhId, draftId]);

  // T610: probable-but-not-certain matches on the roster this seat already
  // reads (a middle name or a typo apart). Advice only: never blocks.
  const likely = useMemo(
    () =>
      mode === "existing"
        ? []
        : findLikelyMatches(workspace?.individuals ?? [], { fullName, dateOfBirth }),
    [mode, workspace?.individuals, fullName, dateOfBirth],
  );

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
    ...details,
  };
  // What the form held when it opened, then at each save. The form's own
  // starting values, not the draft's: a house manager's home is filled in.
  const [savedFields, setSavedFields] = useState(draftFields);
  const unsaved =
    !sameIntakeDraftFields(draftFields, savedFields) ||
    addingSite ||
    photo !== null ||
    file !== null ||
    pageCount !== "" ||
    planEffectiveOn !== "" ||
    (duplicateReason.trim() !== "" && duplicateReason.trim() !== draftConfirmation?.reason);
  const { onFocus } = useLeaveCheck({
    question: !unsaved
      ? null
      : draftId
        ? {
            title: "Discard your changes?",
            body: "The saved draft stays as it was. What you entered since the last save will not be kept.",
            confirmLabel: "Discard changes",
          }
        : {
            title: "Discard this intake?",
            body: "It is not saved. What you entered here will not be kept.",
            confirmLabel: "Discard intake",
          },
    busy,
    leaveRef,
    onPage: leaveRef !== undefined,
  });
  const missingForActivation = intakeDraftMissing(draftFields);
  const draftConfirmationApplies = Boolean(
    draftConfirmation && draftConfirmation.key === intakeDuplicateKey({ fullName, dateOfBirth, dmhId }),
  );
  // T665: the main button works only when nothing is left to fill in, and the
  // sentence above it names what is left. The checks in onSubmit stay as the
  // second line of defence.
  const needs = addIndividualNeeds({
    mode,
    missingDetails: missingForActivation,
    addingSite,
    hasFile: Boolean(file),
    pageCount,
    effectiveOn,
    existingId: selectedPerson ? existingId : "",
    duplicateOpen: Boolean(
      duplicates && duplicates.length > 0 && !(differentPerson && duplicateReason.trim().length >= DUPLICATE_REASON_MIN),
    ),
  });
  const showSubmit = existing || mayActivate;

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
      // T522: the same duplicate check as activation, before anything is saved.
      let confirmation = "";
      if (intakeDuplicateCheckable(draftFields)) {
        let found = duplicates;
        if (found === null) {
          found = await api.checkIndividualDuplicates({ fullName, dateOfBirth, dmhId, excludeDraftId: draftId });
          setDuplicates(found);
        }
        if (found.length > 0) {
          if (differentPerson && duplicateReason.trim().length >= DUPLICATE_REASON_MIN) {
            confirmation = duplicateReason.trim();
          } else if (!draftConfirmationApplies) {
            setError("Check the possible duplicate above before saving this draft.");
            return;
          }
        }
      }
      const saved = await api.saveIntakeDraft({
        id: draftId,
        fields: draftFields,
        expectedUpdatedAt: draftVersion,
        ...(confirmation ? { duplicateConfirmation: confirmation } : {}),
      });
      setDraftId(saved.id);
      setDraftVersion(saved.updatedAt);
      setSavedFields(draftFields);
      setDraftConfirmation(
        saved.duplicateConfirmation
          ? { ...saved.duplicateConfirmation, key: intakeDuplicateKey(saved.fields) }
          : null,
      );
      setDraftNote(
        "Draft saved. It is not on any roster yet. A photo or PCSP file is not kept in a draft; add it when you activate.",
      );
      onDraftSaved?.(saved);
    } catch (err) {
      if (err instanceof PossibleDuplicateError) {
        setDuplicates(err.matches);
        setDifferentPerson(false);
      }
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      className="setup-form"
      onFocus={onFocus}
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
        if (!existing && atCap && occupancy !== null) {
          setError(siteAtCapacityMessage(occupancy, cap));
          return;
        }
        if (!existing && missingForActivation.length > 0) {
          setError(`Still needed to activate: ${missingForActivation.join(", ")}.`);
          return;
        }
        let confirmation = "";
        if (!existing) {
          // Duplicate check before anything is created.
          let found = duplicates;
          if (found === null) {
            setBusy(true);
            try {
              found = await api.checkIndividualDuplicates({ fullName, dateOfBirth, dmhId, excludeDraftId: draftId });
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
              return;
            }
            setBusy(false);
            setDuplicates(found);
          }
          if (found.length > 0) {
            if (!differentPerson || duplicateReason.trim().length < DUPLICATE_REASON_MIN) {
              setError("Check the possible duplicate above before adding this Individual.");
              return;
            }
            confirmation = duplicateReason.trim();
          }
          // Preview what activation does, then ask once.
          const siteName = selectedSite?.name ?? "this site";
          const staffNames = siteStaff.slice(0, 3).map((member) => member.name);
          const ok = await confirmDialog({
            title: `Admit ${fullName.trim()} to ${siteName}?`,
            body: "This creates a live Individual. Here is what happens next:",
            points: [
              occupancy !== null
                ? `${siteName} will have ${occupancy + 1} of ${cap} Individuals.`
                : `${siteName} is limited to ${cap} Individuals.`,
              siteStaff.length > 0
                ? `Staff whose home is ${siteName} will see ${fullName.trim()} (${staffNames.join(", ")}${siteStaff.length > 3 ? ` and ${siteStaff.length - 3} more` : ""}), plus program managers and administrators.`
                : `No staff have ${siteName} as their home yet. Program managers and administrators will see ${fullName.trim()}; add staff to the home or to this person from the chart.`,
              "Nurses and direct support staff from other homes see this person only after you add them on the chart.",
              "The chart's readiness card then lists every remaining admission item with who owns it and when it is due.",
              ...(confirmation
                ? ["You confirmed this is a different person from a possible duplicate. Your name and reason are recorded."]
                : []),
            ],
            confirmLabel: "Admit",
            cancelLabel: "Go back",
          });
          if (!ok) return;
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
            admission: details,
            ...(confirmation ? { duplicateConfirmation: confirmation } : {}),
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
          withoutAsking(() =>
            onCreated?.(
              { individualId: created.id },
              mode !== "manual",
              (existing ? selectedPerson?.site : selectedSite?.name) ?? "this site",
              followUp,
            ),
          );
        } catch (err) {
          if (err instanceof PossibleDuplicateError) {
            setDuplicates(err.matches);
            setDifferentPerson(false);
          }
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
              <option key={person.id} value={person.id}>{personLabel(person, people, ["site"])} · {person.site}</option>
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
          <fieldset className="intake-section in-threes">
            <legend>Who is being admitted</legend>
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
                Sex
                <select value={details.sex} onChange={(e) => setDetail("sex")(e.target.value)} disabled={busy}>
                  <option value="">Select…</option>
                  {SEX_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="form-label">
                DMH ID (optional)
                <input
                  value={dmhId}
                  onChange={(e) => setDmhId(e.target.value)}
                  placeholder="If known"
                />
              </label>
            </div>
            <div className="form-two">
              <label className="form-label">
                Medicaid
                <select value={details.medicaidStatus} onChange={(e) => setDetail("medicaidStatus")(e.target.value)} disabled={busy}>
                  <option value="">Not known yet</option>
                  {MEDICAID_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
              <label className="form-label">
                Medicaid number (optional)
                <input value={details.medicaidNumber} onChange={(e) => setDetail("medicaidNumber")(e.target.value)} />
              </label>
            </div>
            <label className="form-label intake-payer">
              Who pays for services (optional)
              <input
                value={details.fundingSource}
                onChange={(e) => setDetail("fundingSource")(e.target.value)}
                placeholder="e.g. DD waiver, county funds, private pay"
              />
            </label>
          </fieldset>

          <fieldset className="intake-section">
            <legend>Where they will live</legend>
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
            {selectedSite && (
              <p className="quiet-note" role="status" aria-live="polite" data-site-count={selectedSite.id}>
                {selectedSite.name} · {selectedSite.program || "Program site"} ·{" "}
                {countForSite?.error
                  ? "Could not check how many Individuals live here. The limit is still checked when you activate."
                  : occupancy === null
                    ? "Checking how many Individuals live here…"
                    : `${occupancy} of ${cap} Individuals`}
              </p>
            )}
            {atCap && occupancy !== null && selectedSite && (
              <p className="inline-error" role="alert">
                {selectedSite.name}: {siteAtCapacityMessage(occupancy, cap)}
              </p>
            )}
            <label className="form-label">
              Address (optional)
              <textarea
                value={details.address}
                onChange={(e) => setDetail("address")(e.target.value)}
                rows={2}
                placeholder="Leave blank to use the home's address"
              />
            </label>
            <div className="form-two">
              <label className="form-label">
                Phone (optional)
                <input type="tel" value={details.phone} onChange={(e) => setDetail("phone")(e.target.value)} />
              </label>
              <label className="form-label">
                Main language (optional)
                <input value={details.language} onChange={(e) => setDetail("language")(e.target.value)} placeholder="e.g. English" />
              </label>
            </div>
          </fieldset>

          <fieldset className="intake-section in-threes">
            <legend>Guardian and emergency contact</legend>
            <p className="form-help">At least one of these, with a phone number, is needed to activate.</p>
            <div className="form-two">
              <label className="form-label">
                Guardian name
                <input value={details.guardianName} onChange={(e) => setDetail("guardianName")(e.target.value)} />
              </label>
              <label className="form-label">
                Guardian phone
                <input type="tel" value={details.guardianPhone} onChange={(e) => setDetail("guardianPhone")(e.target.value)} />
              </label>
            </div>
            <label className="form-label">
              Guardian relationship (optional)
              <input
                value={details.guardianRelationship}
                onChange={(e) => setDetail("guardianRelationship")(e.target.value)}
                placeholder="e.g. Mother, public guardian"
              />
            </label>
            <div className="form-two">
              <label className="form-label">
                Emergency contact name
                <input value={details.emergencyName} onChange={(e) => setDetail("emergencyName")(e.target.value)} />
              </label>
              <label className="form-label">
                Emergency contact phone
                <input type="tel" value={details.emergencyPhone} onChange={(e) => setDetail("emergencyPhone")(e.target.value)} />
              </label>
            </div>
            <label className="form-label">
              Emergency contact relationship (optional)
              <input
                value={details.emergencyRelationship}
                onChange={(e) => setDetail("emergencyRelationship")(e.target.value)}
                placeholder="e.g. Brother, neighbor"
              />
            </label>
          </fieldset>

          <fieldset className="intake-section">
            <legend>Doctor and pharmacy (optional)</legend>
            <div className="form-two">
              <label className="form-label">
                Primary care physician
                <input value={details.physicianName} onChange={(e) => setDetail("physicianName")(e.target.value)} />
              </label>
              <label className="form-label">
                Physician phone
                <input type="tel" value={details.physicianPhone} onChange={(e) => setDetail("physicianPhone")(e.target.value)} />
              </label>
            </div>
            <div className="form-two">
              <label className="form-label">
                Pharmacy
                <input value={details.pharmacyName} onChange={(e) => setDetail("pharmacyName")(e.target.value)} />
              </label>
              <label className="form-label">
                Pharmacy phone
                <input type="tel" value={details.pharmacyPhone} onChange={(e) => setDetail("pharmacyPhone")(e.target.value)} />
              </label>
            </div>
          </fieldset>

          <fieldset className="intake-section in-twos">
            <legend>What staff must know on day one (optional)</legend>
            <label className="form-label">
              Diet
              <textarea value={details.diet} onChange={(e) => setDetail("diet")(e.target.value)} rows={2} placeholder="e.g. Mechanical soft, no added salt" />
            </label>
            <label className="form-label">
              Getting around
              <textarea value={details.mobility} onChange={(e) => setDetail("mobility")(e.target.value)} rows={2} placeholder="e.g. Walker, needs one person to help with stairs" />
            </label>
            <label className="form-label">
              How they communicate
              <textarea value={details.communication} onChange={(e) => setDetail("communication")(e.target.value)} rows={2} placeholder="e.g. Short spoken sentences, uses picture cards" />
            </label>
            <label className="form-label">
              Known risks
              <textarea value={details.risks} onChange={(e) => setDetail("risks")(e.target.value)} rows={2} placeholder="e.g. Choking risk, fall risk, leaves the home without telling staff" />
            </label>
          </fieldset>

          {likely.length > 0 && !(duplicates && duplicates.length > 0) && (
            <section className="intake-likely" aria-labelledby="intake-likely-heading">
              <h3 id="intake-likely-heading">
                <Info size={18} aria-hidden="true" /> Similar record on your roster
              </h3>
              <p>Check this is not the same person before you go on. You can still save or add if it is someone else.</p>
              <ul className="intake-duplicate-list">
                {likely.map((match) => (
                  <li key={match.individualId}>
                    <strong>{match.name}</strong>
                    <span>
                      {match.siteName || "No site"} · born {match.dateOfBirth} · {likelyReasonText(match.reason)}
                    </span>
                    <a className="button" href={routeHash({ page: "Individual chart", individualId: match.individualId })}>
                      Open chart
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {duplicates && duplicates.length > 0 && (
            <section className="intake-duplicates" role="alert" aria-labelledby="intake-duplicates-heading">
              <h3 id="intake-duplicates-heading">
                <AlertTriangle size={18} aria-hidden="true" /> Possible duplicate: check before saving or adding
              </h3>
              <p>
                {duplicates.every((match) => match.kind === "draft")
                  ? "Another open intake draft has the same details. If it is the same person, finish that draft instead of starting a second one."
                  : `${duplicates.length === 1 ? "This person" : "These people"} may already be in your agency. Open the chart to compare. If this is the same person, do not add them again.`}
              </p>
              {draftConfirmationApplies && draftConfirmation && (
                <p className="quiet-note">
                  This draft was saved as a different person by {draftConfirmation.confirmedByName || "a staff member"}:{" "}
                  “{draftConfirmation.reason}”.
                  {mayActivate ? " To add them, confirm it below in your own name." : ""}
                </p>
              )}
              <ul className="intake-duplicate-list">
                {duplicates.map((match, index) => (
                  <li key={match.individualId ?? match.draftId ?? `hidden-${index}`}>
                    {match.kind === "draft" ? (
                      match.visible ? (
                        <>
                          <strong>Open intake draft: {match.name || "same person"}</strong>
                          <span>
                            {match.siteName || "No program site yet"} · started by {match.startedByName || "a staff member"}
                            {match.dateOfBirth ? ` · born ${match.dateOfBirth}` : ""} · {duplicateReasonText(match.reason)}
                          </span>
                        </>
                      ) : (
                        <>
                          <strong>An intake draft you cannot see</strong>
                          <span>
                            {duplicateReasonText(match.reason)}. It is for a home outside your access; ask a program
                            manager or administrator to check.
                          </span>
                        </>
                      )
                    ) : match.visible && match.individualId ? (
                      <>
                        <strong>{match.name}</strong>
                        <span>
                          {match.siteName || "No site"} · born {match.dateOfBirth} · {duplicateReasonText(match.reason)}
                        </span>
                        <a className="button" href={routeHash({ page: "Individual chart", individualId: match.individualId })}>
                          Open chart
                        </a>
                      </>
                    ) : (
                      <>
                        <strong>Someone you cannot see</strong>
                        <span>
                          {duplicateReasonText(match.reason)}. They live at a home outside your access; ask a program
                          manager or administrator to check.
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
              <label className="form-check">
                <input
                  type="checkbox"
                  checked={differentPerson}
                  onChange={(e) => setDifferentPerson(e.target.checked)}
                />
                <span>
                  <strong>I checked. This is a different person.</strong>
                </span>
              </label>
              {differentPerson && (
                <label className="form-label">
                  How do you know? (required, recorded with your name)
                  <textarea
                    value={duplicateReason}
                    onChange={(e) => setDuplicateReason(e.target.value)}
                    rows={2}
                    minLength={DUPLICATE_REASON_MIN}
                    required
                    placeholder="e.g. Different parents and Social Security number on the referral"
                  />
                </label>
              )}
            </section>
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
      {!showSubmit && missingForActivation.length > 0 && (draftId || fullName.trim()) && (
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
      {showSubmit && (
        <p id={needsId} className={needs.length > 0 ? "quiet-note intake-needs" : "sr-only"} role="status">
          {needs.length > 0
            ? `${existing ? "Still needed to file the PCSP" : "Still needed to activate"}: ${needs.join(", ")}.`
            : ""}
        </p>
      )}
      {showSubmit && (
      <button
        className="button primary full"
        type="submit"
        aria-describedby={needs.length > 0 ? needsId : undefined}
        disabled={busy || needs.length > 0 || (!existing && atCap)}
      >
        {busy && phase === "creating"
          ? existing ? "Filing…" : "Adding…"
          : busy
            ? "Extracting…"
            : existing
              ? "File PCSP for review"
              : duplicates && duplicates.length > 0
              ? "Confirm different person and continue"
              : runAi
              ? "Add Individual and extract requirements"
              : mode === "pcsp"
                ? "Add Individual and send plan for review"
                : draftId
                  ? "Activate Individual"
                  : "Add Individual"}
      </button>
      )}
      {onClose && (
        <button className="button full intake-close" type="button" onClick={onClose} disabled={busy}>
          <X size={16} aria-hidden="true" />
          Close draft
        </button>
      )}
    </form>
  );
}
