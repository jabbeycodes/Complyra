import { softBreaks } from "../../components/softBreaks";
import InviteMemberForm, { InviteCreatedView, type CreatedInvitation } from "../InviteMemberForm";
import { CertificateForm } from "../certificates/CertificateManager";
import EmployeeOnboardingPanel, { onboardingLabels, type OnboardingSummary } from "./EmployeeOnboardingPanel";
import DocumentPreviewDialog, { watermarkText, type LoadedDocument } from "./DocumentPreviewDialog";
import { activationUrl } from "./activation";
import { confirmCandidateDecision, confirmReplaceRequest, type CandidateDecision } from "./confirmCandidateDecision";
import { CandidateRecordSummary, DocumentRequestSummary, RecordStateChip, ShareLinkBox } from "./CandidateRecord";
import { confirmInvitationAction, confirmLinkAction, type InvitationAction, type LinkAction } from "./confirmLinkAction";
import { candidateLinkUrl, documentRequestLive, documentRequestState, requestsForApplication, requestTime } from "./documentRequests";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle, CheckCircle2, ClipboardSignature, Download, Eye, FileText, FolderCheck, Inbox, Lock,
  MinusCircle, Search, UserPlus, XCircle, type LucideIcon,
} from "lucide-react";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "../../data";
import { useData } from "../../data/DataProvider";
import { downloadBlob } from "../../data/openFile";
import { hasPermission } from "../../data/permissions";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";
import {
  base64ToBytes, fieldLabel, intakeFields, requestableDocuments, type Answers, type FieldMode, type FieldSettings, type FieldKey,
} from "./intake";
import {
  applicationStatusLabels, autoFilePlan, candidateStage, candidateStageCounts, candidateStageLabels, candidateStages,
  documentCategories, fileExtension, filingStatus, filingStatusLabels, filingTarget,
  filterCandidateRows, i9ChoiceSummary, missingRequirements, recordStateLabels, sensitiveDocumentKeys,
  type ApplicationStatus, type CandidateStage, type FilingStatus, type FilingTarget, type PipelineState, type RecordState,
} from "./documents";
import "./candidateIntake.css";

type Status = ApplicationStatus;
const statusIcons: Record<Status, LucideIcon> = {
  submitted: Inbox,
  review: Eye,
  hired: CheckCircle2,
  additional_info: AlertCircle,
  rejected: XCircle,
  withdrawn: MinusCircle,
};
const filingIcons: Record<FilingStatus, LucideIcon> = {
  filed: FolderCheck,
  profile: Lock,
  needs_details: AlertCircle,
};
type FileMeta = { name: string; contentType: string; size: number };
type UploadMeta = Partial<Record<string, { contentType?: string; fileName?: string | null; files?: FileMeta[] }>>;
type IntakeRow = {
  id: string;
  expires_at: string;
  submitted_at: string | null;
  follow_up: boolean;
  revoked_at: string | null;
  status: Status | null;
  candidate_name: string | null;
  position: string | null;
  email?: string | null;
  documents?: string[];
  fields?: Record<string, string> | null;
  requested_documents?: Record<string, string> | null;
  invited_name?: string | null;
  invited_email?: string | null;
  invited_position?: string | null;
  link_sent_at?: string | null;
  opened_at?: string | null;
  /** Pre-submission stage of a candidate record; null once submitted and for legacy links. */
  pipeline?: PipelineState | null;
  /** T569: a document request's application, what it asks for, and when it went out. */
  application_id?: string | null;
  request_fields?: Record<string, string> | null;
  issued_at?: string | null;
};
type Filter = CandidateStage | "all";
type Detail = {
  answers: Answers;
  consent_text: string | null;
  documents: FieldKey[];
  notes: { note: string; actor: string; at: string }[];
  status: Status;
  fields?: Record<string, string> | null;
  requested_documents?: Record<string, string> | null;
  upload_meta?: UploadMeta | null;
};
type FilingRecord = { binderItemsWithFiles: Set<string>; certificateNames: string[] };
type Preview = { rowId: string; key: FieldKey; index?: number; title: string; watermark: string };

export function canManageCandidateIntake(session: SessionUser) {
  return isSupabaseConfigured() && ["hr", "administrator"].includes(session.roleKey)
    && hasPermission(session, "members.invite");
}

type Employee = {
  employeeId: string;
  applicationId: string | null;
  name: string;
  username: string;
  roleKey: string;
  activatedAt: string | null;
  expiresAt: string;
  revoked: boolean;
  onboarding: OnboardingSummary;
};

const defaultFields: FieldSettings = {
  name: "required", email: "required", position: "required",
  phone: "optional", declaration: "required", signature: "required",
};

const openStatuses: Status[] = ["submitted", "review", "additional_info", "hired"];

function typeLabel(contentType: string | null | undefined) {
  return fileExtension(contentType).toUpperCase();
}

function StatusLine({ status }: { status: Status }) {
  const Icon = statusIcons[status];
  return <p className="candidate-status"><Icon size={18} aria-hidden="true" /> {applicationStatusLabels[status]}</p>;
}

const NO_ROWS: IntakeRow[] = [];

export default function CandidateIntakePanel({ session, store, onOpenBinder, onOpenCoverSheet }: {
  session: SessionUser;
  store: HrStore;
  onOpenBinder: (staffId: string) => void;
  /** T263: open (or start) the selected candidate's applicant cover sheet. */
  onOpenCoverSheet?: (candidateId: string) => void;
}) {
  const agencyId = session.agencyId;
  const { api } = useData();
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  // T812: null until the list is read, so an unread list is never "0 records".
  const [listed, setRows] = useState<IntakeRow[] | null>(null);
  const rows = listed ?? NO_ROWS;
  const [listFailed, setListFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [fields, setFields] = useState<FieldSettings>(defaultFields);
  // A freshly issued link, shown once beside the record it belongs to.
  const [shareLink, setShareLink] = useState<{ url: string; rowId: string; label: string; emailTo?: string | null } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<CreatedInvitation | null>(null);
  const [certificate, setCertificate] = useState<{
    employee: Employee; file: File; target: Extract<FilingTarget, { kind: "certificate" }>;
  } | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<Filter>("all");
  const [addOpen, setAddOpen] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [filing, setFiling] = useState<Record<string, FilingRecord>>({});
  const [autoFiled, setAutoFiled] = useState<Record<string, string[]>>({});
  const autoFileStarted = useRef(new Set<string>());
  const canManageFiles = hasPermission(session, "certificates.manage");

  const loadRecordedEmployees = useMemo(() => async () => {
    if (!client) return [];
    const { data, error } = await client.rpc("employee_activation_status", { p_agency: agencyId });
    if (error) throw new Error(error.message);
    return data as Employee[];
  }, [client, agencyId]);

  const request = useMemo(() => async (action: string, id?: string, payload?: object) => {
    if (!client) throw new Error("Candidate intake is unavailable.");
    const { data, error } = await client.rpc("candidate_intake_manage", {
      p_agency: agencyId, p_action: action, p_id: id, p_payload: payload,
    });
    if (error) throw new Error(error.message);
    return data;
  }, [client, agencyId]);

  useEffect(() => {
    let live = true;
    request("list").then(
      (data) => { if (live) setRows(data); },
      (failure: Error) => { if (live) { setError(failure.message); setListFailed(true); } },
    );
    loadRecordedEmployees().then(
      (data) => { if (live) setEmployees(data); },
      (failure: Error) => { if (live) setError(failure.message); },
    );
    return () => { live = false; };
  }, [request, loadRecordedEmployees, attempt]);

  /**
   * One stored document through the gated, audit-logged download action, or
   * the preview action (same gates, logged as candidate.preview).
   */
  async function loadDocument(rowId: string, key: FieldKey, index?: number, action: "download" | "preview" = "download"): Promise<LoadedDocument> {
    const data = await request(action, rowId, { key });
    if (key === "additional_documents") {
      const file = (data?.files as { name: string; contentType: string; base64: string }[] | undefined)?.[index ?? 0];
      if (!file) throw new Error("Candidate document unavailable.");
      return { bytes: base64ToBytes(file.base64), contentType: file.contentType, fileName: file.name };
    }
    const contentType: string = data.contentType ?? "application/pdf";
    return {
      bytes: base64ToBytes(data.base64), contentType,
      fileName: data.fileName || `${fieldLabel(key)}.${fileExtension(contentType)}`,
    };
  }

  async function readFilingRecord(employee: Employee) {
    const [documents, certificates] = await Promise.all([
      store.listBinderDocuments(employee.employeeId),
      api.listCertificates(employee.employeeId).catch(() => []),
    ]);
    return {
      binderItemsWithFiles: new Set(documents.map((document) => document.itemKey)),
      certificateNames: certificates.map((entry) => entry.certName),
    };
  }

  // Carry-over: file an activated employee's résumé and education record into
  // their issued New Hire Binder once, using the same existence checks as the
  // manual buttons. Certificates need dates the candidate never gave and
  // identity documents never leave the encrypted profile.
  useEffect(() => {
    if (!canManageFiles) return;
    for (const employee of employees) {
      const applicationId = employee.applicationId;
      if (!employee.activatedAt || !applicationId || autoFileStarted.current.has(employee.employeeId)) continue;
      autoFileStarted.current.add(employee.employeeId);
      void (async () => {
        try {
          const binder = await store.peekBinder(employee.employeeId, employee.roleKey);
          const record = await readFilingRecord(employee);
          const filedNow: string[] = [];
          if (binder.id) {
            const documentItems = new Set(binder.sections.flatMap((section) =>
              section.items.filter((item) => item.kind === "document").map((item) => item.key)));
            const fillable = ["resume", "education_certificate", "cpr_certificate", "l1ma_certificate", "cpi_certificate", "pbs_certificate"]
              .some((key) => {
                const target = filingTarget(key);
                const itemKey = target.kind === "binder" ? target.itemKey : target.kind === "certificate" ? target.binderItemKey : "";
                return documentItems.has(itemKey) && !record.binderItemsWithFiles.has(itemKey);
              });
            if (fillable) {
              const application: Detail = await request("detail", applicationId);
              const plan = autoFilePlan({
                documents: application.documents, binderDocumentItems: documentItems,
                binderItemsWithFiles: record.binderItemsWithFiles,
              });
              for (const step of plan) {
                const document = await loadDocument(applicationId, step.key);
                await store.uploadBinderDocument({
                  staffId: employee.employeeId, itemKey: step.itemKey, uploaderName: session.fullName,
                  file: new File([document.bytes as BlobPart], document.fileName, { type: document.contentType }),
                });
                record.binderItemsWithFiles.add(step.itemKey);
                filedNow.push(fieldLabel(step.key));
              }
            }
          }
          setFiling((current) => ({ ...current, [employee.employeeId]: record }));
          if (filedNow.length) setAutoFiled((current) => ({ ...current, [applicationId]: filedNow }));
        } catch {
          // Leave the documents in the candidate profile; the manual file buttons stay available.
          autoFileStarted.current.delete(employee.employeeId);
        }
      })();
    }
    // Runs when the employee list loads or changes; each employee is handled once per visit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees, canManageFiles]);

  /** Asks first, like the candidate links; Cancel leaves the invitation as it was. */
  async function manageInvitation(employee: Employee, action: InvitationAction) {
    if (!client || !(await confirmInvitationAction(action, employee))) return;
    setBusy(true);
    setError("");
    try {
      const { data, error } = await client.rpc("employee_activation_manage", {
        p_agency: agencyId, p_employee: employee.employeeId, p_action: action,
      });
      if (error) throw new Error(error.message);
      setInvitation(data.token ? {
        employeeId: employee.employeeId, username: employee.username,
        token: data.token, emailSent: false, emailRequested: false,
      } : null);
      setEmployees(await loadRecordedEmployees());
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the activation invitation.");
    } finally {
      setBusy(false);
    }
  }

  async function fileCandidateDocument(rowId: string, key: FieldKey, employee: Employee) {
    setBusy(true);
    setError("");
    try {
      const document = await loadDocument(rowId, key);
      const file = new File([document.bytes as BlobPart], document.fileName, { type: document.contentType });
      const target = filingTarget(key);
      if (target.kind === "certificate") {
        setCertificate({ employee, file, target });
        return;
      }
      if (target.kind !== "binder") throw new Error("This document stays in the candidate profile.");
      const itemKey = target.itemKey;
      const binder = await store.getBinder(employee.employeeId, employee.roleKey);
      const includesItem = binder.sections.some((section) => section.items.some((item) => item.key === itemKey && item.kind === "document"));
      if (!includesItem) throw new Error("This binder template has no matching document item.");
      const filed = await store.listBinderDocuments(employee.employeeId);
      if (filed.some((document) => document.itemKey === itemKey)) throw new Error("This binder item already has a file.");
      await store.uploadBinderDocument({ staffId: employee.employeeId, itemKey, file, uploaderName: session.fullName });
      setFiling((current) => ({ ...current, [employee.employeeId]: {
        binderItemsWithFiles: new Set([...(current[employee.employeeId]?.binderItemsWithFiles ?? []), itemKey]),
        certificateNames: current[employee.employeeId]?.certificateNames ?? [],
      } }));
      setNotice("Document filed in New Hire Binder for verification.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not file the candidate document.");
    } finally {
      setBusy(false);
    }
  }

  async function downloadDocument(rowId: string, key: FieldKey, index?: number) {
    setBusy(true);
    setError("");
    try {
      const document = await loadDocument(rowId, key, index);
      downloadBlob(document.fileName, new Blob([document.bytes as BlobPart], { type: document.contentType }));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not download the candidate document.");
    } finally {
      setBusy(false);
    }
  }

  async function showNewEmployee(result: CreatedInvitation, rowId: string) {
    setInvitation(result);
    setError("");
    try {
      const [nextRows, nextDetail, nextEmployees] = await Promise.all([
        request("list"), request("detail", rowId), loadRecordedEmployees(),
      ]);
      setRows(nextRows);
      setDetail(nextDetail);
      setEmployees(nextEmployees);
      const employee = nextEmployees.find((item) => item.employeeId === result.employeeId);
      if (employee) {
        await store.getBinder(employee.employeeId, employee.roleKey).catch(() => {
          setNotice("Initialize the new hire binder in Employee onboarding after account activation.");
        });
      }
    } catch {
      setError("Employee approved. Refresh Employee Hub to see the latest status.");
    }
  }

  async function act(action: string, id?: string, payload?: object) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await request(action, id, payload);
      if (action === "detail") {
        setSelected(id ?? null);
        setDetail(data);
        setNote("");
        setRequestOpen(false);
        return;
      }
      if ((action === "issue_link" || action === "request_documents" || action === "resend_request") && id && data?.token) {
        const row = rows.find((entry) => entry.id === id);
        const who = row?.invited_name ?? row?.candidate_name ?? detail?.answers.name ?? null;
        setShareLink({
          url: candidateLinkUrl(window.location.origin, window.location.pathname, data.token), rowId: id,
          label: action === "issue_link"
            ? `Application link for ${who ?? "this candidate"}`
            : `${action === "resend_request" ? "New document request link" : "Document request link"}${who ? ` for ${who}` : ""}`,
          emailTo: row?.invited_email ?? row?.email ?? detail?.answers.email ?? null,
        });
      }
      if (action === "revoke" && shareLink?.rowId === id) setShareLink(null);
      if (action === "resend_request") setNotice("A new link was made. The old link no longer works.");
      if (action === "create_candidate") {
        setAddOpen(false);
        setNotice("Candidate added. Send their application link from their record.");
      }
      if (action === "request_documents") setRequestOpen(false);
      if (action === "note") setNote("");
      setRows(await request("list"));
      if (id && id === selected) setDetail(await request("detail", id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update candidate intake.");
    } finally {
      setBusy(false);
    }
  }

  /** T850: every link button asks first; Cancel leaves the link as it was. */
  async function askThenAct(action: LinkAction, row: IntakeRow) {
    if (await confirmLinkAction(action, row)) await act(action, row.id);
  }

  /** Whether an application has a document request link that still works. */
  function requestLinkOut(row: IntakeRow) {
    return requestsForApplication(rows, row.id).some((entry) => documentRequestLive(documentRequestState(entry)));
  }

  /** Rejecting and withdrawing are final, so both ask first. */
  async function askThenDecide(decision: CandidateDecision, row: IntakeRow) {
    if (await confirmCandidateDecision(decision, { name: row.candidate_name, linkOut: requestLinkOut(row) })) {
      await act(decision, row.id);
    }
  }

  /** A new request turns off the one already out, so that case asks first. */
  async function requestDocuments(row: IntakeRow, fields: Record<string, FormDataEntryValue>) {
    if (requestLinkOut(row) && !(await confirmReplaceRequest(row.candidate_name))) return;
    await act("request_documents", row.id, { fields });
  }

  // T676: one clock and one status per row for the summary, filters and cards.
  const now = Date.now();
  const stageCounts = candidateStageCounts(rows, now);
  const visibleRows = filterCandidateRows(rows, query, statusFilter, now);

  async function copyShareLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setNotice("Link copied.");
    } catch {
      setNotice("Select the link and copy it manually.");
    }
  }

  function openPreview(row: IntakeRow, key: FieldKey, title: string, index?: number) {
    setPreview({
      rowId: row.id, key, index, title,
      watermark: watermarkText({
        candidateName: detail?.answers.name || row.candidate_name || "Candidate",
        viewerName: session.fullName, at: new Date(),
      }),
    });
  }
  const filtersActive = query.trim() !== "" || statusFilter !== "all";

  function documentRow(row: IntakeRow, key: FieldKey, employee: Employee | undefined) {
    const meta = detail?.upload_meta?.[key];
    const label = fieldLabel(key);
    const record = employee ? filing[employee.employeeId] : undefined;
    const status = employee?.activatedAt && record ? filingStatus(key, record) : null;
    const StatusIcon = status ? filingIcons[status] : null;
    const target = filingTarget(key);
    if (key === "additional_documents") {
      const files = meta?.files ?? [];
      return <li key={key} className="candidate-doc">
        <p className="candidate-doc-name"><FileText size={18} aria-hidden="true" /> {label}</p>
        {status && StatusIcon && <p className={`candidate-chip ${status}`}><StatusIcon size={16} aria-hidden="true" /> {filingStatusLabels[status]}</p>}
        {files.length ? <ul className="candidate-doc-files">
          {files.map((file, index) => <li key={`${file.name}-${index}`}>
            <span>{softBreaks(file.name)} <span className="candidate-doc-type">{typeLabel(file.contentType)}</span></span>
            <span className="candidate-actions">
              <button type="button" className="candidate-action" disabled={busy}
                onClick={() => openPreview(row, key, file.name, index)}>
                <Eye size={18} aria-hidden="true" /> Preview<span className="candidate-visually-hidden"> {file.name}</span>
              </button>
              <button type="button" className="candidate-action" disabled={busy} onClick={() => void downloadDocument(row.id, key, index)}>
                <Download size={18} aria-hidden="true" /> Download<span className="candidate-visually-hidden"> {file.name}</span>
              </button>
            </span>
          </li>)}
        </ul> : <span className="candidate-actions">
          <button type="button" className="candidate-action" disabled={busy}
            onClick={() => openPreview(row, key, label, 0)}>
            <Eye size={18} aria-hidden="true" /> Preview first file
          </button>
        </span>}
      </li>;
    }
    return <li key={key} className="candidate-doc">
      <p className="candidate-doc-name">
        <FileText size={18} aria-hidden="true" /> {label}
        {meta?.fileName && <span className="candidate-doc-file">{softBreaks(meta.fileName)}</span>}
        <span className="candidate-doc-type">{typeLabel(meta?.contentType)}</span>
      </p>
      {status && StatusIcon && <p className={`candidate-chip ${status}`}><StatusIcon size={16} aria-hidden="true" /> {filingStatusLabels[status]}</p>}
      <span className="candidate-actions">
        <button type="button" className="candidate-action" disabled={busy}
          onClick={() => openPreview(row, key, label)}>
          <Eye size={18} aria-hidden="true" /> Preview<span className="candidate-visually-hidden"> {label}</span>
        </button>
        <button type="button" className="candidate-action" disabled={busy} onClick={() => void downloadDocument(row.id, key)}>
          <Download size={18} aria-hidden="true" /> Download {label}
        </button>
        {employee?.activatedAt && canManageFiles && target.kind !== "profile" && status !== "filed" &&
          <button type="button" className="candidate-action" disabled={busy} onClick={() => void fileCandidateDocument(row.id, key, employee)}>
            <FolderCheck size={18} aria-hidden="true" /> {target.kind === "certificate" ? "File in Certificates" : "File in New Hire Binder"}
          </button>}
      </span>
    </li>;
  }

  return (
    <section className="candidate-intake">
      {invitation && <div>
        <InviteCreatedView link={activationUrl(invitation.token)} username={invitation.username} agencyCode={session.agencyCode}
          emailSent={invitation.emailSent} emailRequested={invitation.emailRequested} />
        <button type="button" onClick={() => setInvitation(null)}>Hide invitation</button>
      </div>}
      <h2>Candidate intake</h2>
      {error && <p role="alert">{error}</p>}
      <details className="candidate-add" open={addOpen} onToggle={(event) => setAddOpen(event.currentTarget.open)}>
        <summary><UserPlus size={18} aria-hidden="true" /> Add a candidate (interview passed)</summary>
        <p className="candidate-upload-hint">
          Add candidates once they pass their interview. Their application packet goes out from their record, by link.
        </p>
        <form onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void act("create_candidate", undefined, {
            name: form.get("name"), email: form.get("email"), position: form.get("position"),
            days: form.get("days"), retention_days: form.get("retention_days"), fields, consent_text: form.get("consent_text"),
          });
        }}>
          <label>Candidate name
            <input name="name" autoComplete="off" maxLength={200} required />
          </label>
          <label>Email
            <input name="email" type="email" autoComplete="off" maxLength={254} required />
          </label>
          <label>Position
            <input name="position" autoComplete="off" maxLength={200} />
          </label>
          <fieldset>
            <legend>Application packet fields</legend>
            {intakeFields.filter((field) => !("postHire" in field)).map(({ key, label }) => (
              <label key={key}>{label}
                <select value={fields[key] ?? "hidden"} onChange={(event) => {
                  setFields({ ...fields, [key]: event.target.value as FieldMode });
                }}>
                  <option value="required">Required</option>
                  <option value="optional">Optional</option>
                  <option value="hidden">Hidden</option>
                </select>
              </label>
            ))}
          </fieldset>
          {fields.consent && fields.consent !== "hidden" && <label>Consent text shown to the candidate
            <textarea name="consent_text" maxLength={4000} rows={5} required />
          </label>}
          <label>Link stays valid for (days)
            <input name="days" type="number" min={1} max={30} defaultValue={7} required />
          </label>
          <label>Retain candidate data for (days)
            <input name="retention_days" type="number" min={30} max={365} defaultValue={90} required />
          </label>
          <button disabled={busy}>Add candidate</button>
        </form>
      </details>
      {notice && <p role="status">{notice}</p>}
      <h3>Candidates and applications</h3>
      {!listed && !listFailed && <p role="status">Loading candidates…</p>}
      {!listed && listFailed && <button type="button" className="candidate-action" onClick={() => {
        setError("");
        setListFailed(false);
        setAttempt((n) => n + 1);
      }}>Try again</button>}
      {listed && <>
      <div className="candidate-summary">
        {candidateStages.filter((stage) => stageCounts[stage] > 0).map((stage) =>
          <span key={stage}>{stageCounts[stage]} {candidateStageLabels[stage]}</span>)}
      </div>
      <div className="candidate-filters" role="search">
        <label className="candidate-search">Search candidates
          <span className="candidate-search-field">
            <Search size={18} aria-hidden="true" />
            <input type="search" value={query} placeholder="Name, position, or email"
              onChange={(event) => setQuery(event.target.value)} />
          </span>
        </label>
        <div className="candidate-chips" role="group" aria-label="Filter by stage or status">
          {(["all", ...candidateStages] as Filter[]).map((status) => {
            const count = status === "all" ? rows.length : stageCounts[status];
            return <button key={status} type="button" className="candidate-filter-chip" aria-pressed={statusFilter === status}
              onClick={() => setStatusFilter(status)}>
              {statusFilter === status && <CheckCircle2 size={16} aria-hidden="true" />}
              {status === "all" ? "All" : candidateStageLabels[status]}
              {" "}<span className="candidate-chip-count">{count}</span>
            </button>;
          })}
        </div>
        <p className="candidate-filter-result" aria-live="polite">
          {filtersActive ? `Showing ${visibleRows.length} of ${rows.length}` : `${rows.length} ${rows.length === 1 ? "record" : "records"}`}
          {filtersActive && <button type="button" className="candidate-action" onClick={() => { setQuery(""); setStatusFilter("all"); }}>
            Clear search and filters
          </button>}
        </p>
      </div>
      {filtersActive && visibleRows.length === 0 && <p role="status">No candidates match. Clear the search to see every candidate.</p>}
      {visibleRows.map((row) => {
        const stage = candidateStage(row, now);
        const isOpen = stage === "link_sent" || stage === "packet_in_progress";
        const employee = employees.find((entry) => entry.applicationId === row.id);
        // Identity and Social Security documents are never requested by name: the
        // post-hire set is the I-9 choice step, the driving-role license and the
        // generic agency document.
        const documentOptions = requestableDocuments(detail?.status === "hired" && canManageFiles);
        const rowMissing = row.status && openStatuses.includes(row.status) && row.documents
          ? missingRequirements({ fields: row.fields, requested: row.requested_documents, documents: row.documents }).length : 0;
        const missing = selected === row.id && detail ? missingRequirements({
          fields: detail.fields, requested: detail.requested_documents, documents: detail.documents,
        }) : [];
        const linkBoxFor = (rowId: string) => shareLink?.rowId === rowId && <ShareLinkBox link={shareLink.url} label={shareLink.label}
          emailTo={shareLink.emailTo}
          onCopy={() => void copyShareLink(shareLink.url)} onHide={() => { setShareLink(null); setNotice(""); }} />;
        const linkBox = linkBoxFor(row.id);
        const requests = row.status ? requestsForApplication(rows, row.id) : [];
        // A post-interview record before its packet is in: invited identity,
        // stage chip and the link lifecycle. Issuing a link never unlocks the
        // post-hire I-9 step; that stays a hired-only document request.
        // T263: a selected (post-interview) candidate record carries its cover sheet.
        const coverSheetButton = onOpenCoverSheet && row.invited_name && !row.follow_up
          && row.status !== "rejected" && row.status !== "withdrawn"
          ? <button type="button" disabled={busy} onClick={() => onOpenCoverSheet(row.id)}>
              <ClipboardSignature size={18} aria-hidden="true" /> Cover sheet
            </button>
          : null;
        // T569: a document request link has its own card: who it is for,
        // what it asks for, where it stands, and send-again / revoke. Its
        // application's open view shows the same card, so the link box
        // shows there instead of twice.
        if (row.follow_up) {
          return <article key={row.id} className="candidate-record">
            <DocumentRequestSummary row={row} busy={busy} now={now}
              onResend={() => void askThenAct("resend_request", row)} onRevoke={() => void askThenAct("revoke", row)} />
            {row.application_id !== selected && linkBox}
          </article>;
        }
        if (row.pipeline) {
          return <article key={row.id} className="candidate-record">
            <CandidateRecordSummary row={row} busy={busy} now={now}
              onSendLink={() => void askThenAct("issue_link", row)} onRevokeLink={() => void askThenAct("revoke", row)} />
            {coverSheetButton && <span className="candidate-actions">{coverSheetButton}</span>}
            {linkBox}
          </article>;
        }
        return <article key={row.id}>
          <strong>{row.candidate_name || (row.status ? "Candidate" : "Application link")}</strong>
          {row.position && <p>{row.position}</p>}
          {row.email && <p className="candidate-email">{softBreaks(row.email)}</p>}
          {row.status ? <StatusLine status={row.status} />
            : stage in recordStateLabels ? <RecordStateChip state={stage as RecordState} />
            : <StatusLine status="submitted" />}
          {employee && <p className="candidate-record-meta">Onboarding: {onboardingLabels[employee.onboarding.status]}</p>}
          {rowMissing > 0 && <p className="candidate-chip needs_details">
            <AlertCircle size={16} aria-hidden="true" /> {rowMissing} missing
          </p>}
          {!row.status && <p>Link works until {requestTime(row.expires_at)}</p>}
          {isOpen && <button disabled={busy} onClick={() => void askThenAct("revoke", row)}>Revoke link</button>}
          {coverSheetButton}
          {linkBox}
          {row.status && <button disabled={busy} onClick={() => {
            if (selected === row.id) {
              setSelected(null);
              setDetail(null);
            } else {
              void act("detail", row.id);
            }
          }}>{selected === row.id ? "Close application" : "Open application"}</button>}
          {selected === row.id && detail && <>
            <dl>{intakeFields.filter(({ key }) => detail.answers[key]).map(({ key, label }) =>
              <div key={key}><dt>{label}</dt><dd>{
                key === "signature" && detail.answers[key]?.startsWith("data:image/png;base64,")
                  ? <img className="candidate-signature" src={detail.answers[key]} alt="Drawn declaration signature" />
                  : key === "i9_documents" ? i9ChoiceSummary(detail.answers[key])
                  : key === "email" ? softBreaks(detail.answers[key] ?? "")
                  : detail.answers[key]
              }</dd></div>)}</dl>
            {detail.answers.consent === "accepted" && detail.consent_text && <details>
              <summary>Accepted consent text</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{detail.consent_text}</p>
            </details>}
            <h4>Documents</h4>
            {missing.length > 0 ? <ul className="candidate-missing" aria-label="Missing documents">
              {missing.map((item) => <li key={item.key} className="candidate-chip needs_details">
                <AlertCircle size={16} aria-hidden="true" /> Missing: {item.label}
              </li>)}
            </ul> : (detail.fields || detail.requested_documents) && <p className="candidate-chip filed">
              <CheckCircle2 size={16} aria-hidden="true" /> Every required document is in
            </p>}
            {autoFiled[row.id]?.length ? <p role="status" className="candidate-chip filed">
              <FolderCheck size={16} aria-hidden="true" /> Filed automatically in the New Hire Binder: {autoFiled[row.id].join(", ")}
            </p> : null}
            {documentCategories.map((category) => {
              const keys = category.keys.filter((key) => detail.documents.includes(key));
              if (!keys.length || (category.sensitive && !canManageFiles)) return null;
              return <section key={category.id} className="candidate-doc-group" aria-label={category.heading}>
                <h5>{category.heading}</h5>
                <ul>{keys.map((key) => documentRow(row, key, employee))}</ul>
              </section>;
            })}
            {!canManageFiles && detail.documents.some((key) => sensitiveDocumentKeys.includes(key)) &&
              <p className="candidate-chip profile"><Lock size={16} aria-hidden="true" /> Identity documents are on file. Certificate managers can open them.</p>}
            <div className="candidate-actions candidate-quick-actions">
              {detail.status === "submitted" && <button disabled={busy} onClick={() => void act("review", row.id)}>Start review</button>}
              {openStatuses.includes(detail.status) && <button type="button" disabled={busy} aria-expanded={requestOpen}
                onClick={() => setRequestOpen(!requestOpen)}>
                {detail.status === "hired" ? "Request hiring documents" : "Request additional information"}
              </button>}
              {detail.status !== "hired" && openStatuses.includes(detail.status) && <>
                <button disabled={busy} onClick={() => void askThenDecide("reject", row)}>Reject application</button>
                <button disabled={busy} onClick={() => void askThenDecide("withdraw", row)}>Record withdrawal</button>
              </>}
            </div>
            {requests.length > 0 && <section className="candidate-doc-group" aria-label="Document requests">
              <h5>Document requests</h5>
              <ul className="candidate-requests">{requests.map((request) => <li key={request.id}>
                <DocumentRequestSummary row={request} busy={busy} showName={false}
                  onResend={() => void askThenAct("resend_request", request)} onRevoke={() => void askThenAct("revoke", request)} />
                {linkBoxFor(request.id)}
              </li>)}</ul>
            </section>}
            {requestOpen && openStatuses.includes(detail.status) && <form className="candidate-request" onSubmit={(event) => {
              event.preventDefault();
              const form = new FormData(event.currentTarget);
              const fields = Object.fromEntries([...form].filter(([, value]) => value !== "hidden"));
              void requestDocuments(row, fields);
            }}>
              <h5>{detail.status === "hired" ? "Request hiring documents" : "Request documents"}</h5>
              {documentOptions.map(({ key, label }) => <label key={key}>{label}
                {key === "i9_documents" && <span className="candidate-upload-hint">
                  The employee chooses one List A document, or one List B and one List C document.
                </span>}
                <select name={key} defaultValue="hidden">
                  <option value="hidden">Hidden</option>
                  <option value="optional">Optional</option>
                  <option value="required">Required</option>
                </select>
              </label>)}
              <button disabled={busy}>Create document request link</button>
            </form>}
            {detail.status !== "hired" && openStatuses.includes(detail.status) && <details>
              <summary>Approve and hire</summary>
              <InviteMemberForm key={row.id} candidate={{
                id: row.id, name: detail.answers.name, email: detail.answers.email, position: detail.answers.position,
              }} onCreated={(result) => void showNewEmployee(result, row.id)} />
            </details>}
            <h4>Internal notes</h4>
            {detail.notes.map((entry, index) => <p key={index}>
              <time dateTime={entry.at}>{new Date(entry.at).toLocaleString()}</time> · {entry.note}
            </p>)}
            <form onSubmit={(event) => { event.preventDefault(); void act("note", row.id, { note }); }}>
              <label>Add internal note <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={4000} required /></label>
              <button disabled={busy}>Save note</button>
            </form>
          </>}
        </article>;
      })}
      </>}
      <h3>Employee onboarding</h3>
      {employees.length > 0 && <div className="candidate-summary">
        {(Object.keys(onboardingLabels) as OnboardingSummary["status"][]).map((status) => {
          const count = employees.filter((employee) => employee.onboarding.status === status).length;
          return count > 0 && <span key={status}>{count} {onboardingLabels[status]}</span>;
        })}
      </div>}
      {employees.map((employee) => <article key={employee.employeeId}>
        <strong>{employee.name}</strong>
        <p>{onboardingLabels[employee.onboarding.status]}{employee.activatedAt && ` · ${employee.onboarding.remaining} outstanding`}</p>
        {employee.activatedAt ? <>
          <button type="button" onClick={() => setEmployeeId(employeeId === employee.employeeId ? null : employee.employeeId)}>
            {employeeId === employee.employeeId ? "Hide requirements" : "Review requirements"}
          </button>
          {employeeId === employee.employeeId && client && <EmployeeOnboardingPanel
            key={employee.employeeId} client={client} agencyId={agencyId} employeeId={employee.employeeId}
            roleKey={employee.roleKey} store={store} onOpenBinder={() => onOpenBinder(employee.employeeId)}
            onSummaryChanged={(onboarding) => setEmployees((current) => current.map((entry) =>
              entry.employeeId === employee.employeeId ? { ...entry, onboarding } : entry,
            ))} />}
        </> : <>
          <p>{employee.revoked ? "Invitation revoked" : Date.parse(employee.expiresAt) <= Date.now()
            ? "Invitation expired" : "Awaiting account activation"}</p>
          <button type="button" disabled={busy} onClick={() => void manageInvitation(employee, "renew")}>Generate fresh invitation</button>
          {!employee.revoked && <button type="button" disabled={busy}
            onClick={() => void manageInvitation(employee, "revoke")}>Revoke invitation</button>}
        </>}
      </article>)}
      {certificate && <CertificateForm staffName={certificate.employee.name} userId={certificate.employee.employeeId}
        editing={null} initialFile={certificate.file} initialKind={certificate.target.certName}
        renewalYears={certificate.target.renewal.kind === "years" ? certificate.target.renewal.years : undefined}
        onClose={() => setCertificate(null)}
        onSaved={async () => {
          const employee = certificate.employee;
          setCertificate(null);
          setNotice("Candidate certificate filed.");
          const record = await readFilingRecord(employee).catch(() => null);
          if (record) setFiling((current) => ({ ...current, [employee.employeeId]: record }));
        }} />}
      {preview && <DocumentPreviewDialog title={preview.title} watermark={preview.watermark} onClose={() => setPreview(null)}
        load={() => loadDocument(preview.rowId, preview.key, preview.index, "preview")} />}
    </section>
  );
}
