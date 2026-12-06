import InviteMemberForm, { InviteCreatedView, type CreatedInvitation } from "../InviteMemberForm";
import { CertificateForm } from "../certificates/CertificateManager";
import EmployeeOnboardingPanel, { onboardingLabels, type OnboardingSummary } from "./EmployeeOnboardingPanel";
import { activationUrl } from "./activation";
import OneTimeLink from "../../components/OneTimeLink";
import { useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "../../data";
import { downloadBlob } from "../../data/openFile";
import { hasPermission } from "../../data/permissions";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";
import { intakeFields, type Answers, type FieldMode, type FieldSettings, type FieldKey } from "./intake";
import "./candidateIntake.css";

const statusLabels = {
  submitted: "Application Submitted",
  review: "Under Review",
  hired: "Approved / Hired",
  additional_info: "Additional Information Required",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};
type Status = keyof typeof statusLabels;
type IntakeRow = {
  id: string;
  expires_at: string;
  submitted_at: string | null;
  follow_up: boolean;
  revoked_at: string | null;
  status: Status | null;
  candidate_name: string | null;
  position: string | null;
};
type Detail = {
  answers: Answers;
  consent_text: string | null;
  documents: FieldKey[];
  notes: { note: string; actor: string; at: string }[];
  status: Status;
};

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

export default function CandidateIntakePanel({ session, store, onOpenBinder }: {
  session: SessionUser;
  store: HrStore;
  onOpenBinder: (staffId: string) => void;
}) {
  const agencyId = session.agencyId;
  const client = useMemo(() => createSupabaseBrowserClient(), []);
  const [rows, setRows] = useState<IntakeRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [fields, setFields] = useState<FieldSettings>(defaultFields);
  const [shareLink, setShareLink] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeId, setEmployeeId] = useState<string | null>(null);
  const [invitation, setInvitation] = useState<CreatedInvitation | null>(null);
  const [certificate, setCertificate] = useState<{ employee: Employee; file: File } | null>(null);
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
      (failure: Error) => { if (live) setError(failure.message); },
    );
    loadRecordedEmployees().then(
      (data) => { if (live) setEmployees(data); },
      (failure: Error) => { if (live) setError(failure.message); },
    );
    return () => { live = false; };
  }, [request, loadRecordedEmployees]);

  async function manageInvitation(employee: Employee, action: "renew" | "revoke") {
    if (!client) return;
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
      const data = await request("download", rowId, { key });
      const label = intakeFields.find((field) => field.key === key)?.label ?? "Candidate document";
      const bytes = Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0));
      const file = new File([bytes], `${label}.pdf`, { type: "application/pdf" });
      if (key === "cpr_certificate") {
        setCertificate({ employee, file });
        return;
      }
      const itemKey = key === "resume" ? "resume" : "education-record";
      const binder = await store.getBinder(employee.employeeId, employee.roleKey);
      const includesItem = binder.sections.some((section) => section.items.some((item) => item.key === itemKey && item.kind === "document"));
      if (!includesItem) throw new Error("This binder template has no matching document item.");
      const filed = await store.listBinderDocuments(employee.employeeId);
      if (filed.some((document) => document.itemKey === itemKey)) throw new Error("This binder item already has a file.");
      await store.uploadBinderDocument({ staffId: employee.employeeId, itemKey, file, uploaderName: session.fullName });
      setNotice("Document filed in New Hire Binder for verification.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not file the candidate document.");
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
        return;
      }
      if (action === "download") {
        const key = (payload as { key: FieldKey }).key;
        const label = intakeFields.find((field) => field.key === key)?.label ?? "Candidate document";
        const bytes = Uint8Array.from(atob(data.base64), (character) => character.charCodeAt(0));
        downloadBlob(`${label}.pdf`, new Blob([bytes], { type: "application/pdf" }));
        return;
      }
      if (action === "create" || action === "request_documents") {
        setShareLink(`${window.location.origin}${window.location.pathname}#/candidate-intake/${data.token}`);
      }
      if (action === "note") setNote("");
      setRows(await request("list"));
      if (id && id === selected) setDetail(await request("detail", id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update candidate intake.");
    } finally {
      setBusy(false);
    }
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
      <details>
        <summary>Create an application link</summary>
        <form onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void act("create", undefined, {
            days: form.get("days"), retention_days: form.get("retention_days"), fields, consent_text: form.get("consent_text"),
          });
        }}>
          <label>Link expires after (days)
            <input name="days" type="number" min={1} max={30} defaultValue={7} required />
          </label>
          <label>Retain candidate data for (days)
            <input name="retention_days" type="number" min={30} max={365} defaultValue={90} required />
          </label>
          <fieldset>
            <legend>Application fields</legend>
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
          {fields.consent && fields.consent !== "hidden" && <label>Consent text shown to applicants
            <textarea name="consent_text" maxLength={4000} rows={5} required />
          </label>}
          <button disabled={busy}>Create link</button>
        </form>
      </details>
      {shareLink && <div>
        <div className="onetime-link-field"><span>Private application link</span> <OneTimeLink href={shareLink} label="Private application link" /></div>
        <button onClick={async () => {
          try {
            await navigator.clipboard.writeText(shareLink);
            setNotice("Link copied.");
          } catch {
            setNotice("Select the link and copy it manually.");
          }
        }}>Copy link</button>
        <button onClick={() => { setShareLink(""); setNotice(""); }}>Hide link</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
      <h3>Applications and links</h3>
      <div className="candidate-summary">
        <span>{rows.filter((row) => row.status === "submitted" || row.status === "review").length} pending review</span>
        <span>{rows.filter((row) => row.status === "additional_info").length} awaiting information</span>
        {(["hired", "partial", "complete"] as const).map((status) =>
          <span key={status}>{employees.filter((employee) => employee.onboarding.status === status).length} {onboardingLabels[status]}</span>)}
      </div>
      {rows.map((row) => {
        const isOpen = !row.revoked_at && !row.submitted_at && Date.parse(row.expires_at) > Date.now();
        const employee = employees.find((entry) => entry.applicationId === row.id);
        const documentOptions = intakeFields.filter((field) =>
          "upload" in field && (!("postHire" in field) || (detail?.status === "hired" && canManageFiles)));
        return <article key={row.id}>
          <strong>{row.candidate_name || (row.status ? "Candidate" : row.follow_up ? "Document request link" : "Application link")}</strong>
          {row.position && <p>{row.position}</p>}
          <p>{row.status ? statusLabels[row.status] : row.submitted_at ? "Documents received" : row.revoked_at ? "Revoked" : isOpen ? "Awaiting submission" : "Expired"}</p>
          {!row.status && <p>Expires {new Date(row.expires_at).toLocaleString()}</p>}
          {isOpen && <button disabled={busy} onClick={() => void act("revoke", row.id)}>Revoke link</button>}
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
                  : detail.answers[key]
              }</dd></div>)}</dl>
            {detail.answers.consent === "accepted" && detail.consent_text && <details>
              <summary>Accepted consent text</summary>
              <p style={{ whiteSpace: "pre-wrap" }}>{detail.consent_text}</p>
            </details>}
            {detail.documents.map((key) => {
              const field = intakeFields.find((item) => item.key === key);
              if (!field || ("postHire" in field && !canManageFiles)) return null;
              return <div key={key}>
                <button disabled={busy} onClick={() => void act("download", row.id, { key })}>Download {field.label}</button>
                {employee?.activatedAt && canManageFiles && !("postHire" in field) &&
                  <button disabled={busy} onClick={() => void fileCandidateDocument(row.id, key, employee)}>
                    {key === "cpr_certificate" ? "File in Certificates" : "File in New Hire Binder"}
                  </button>}
              </div>;
            })}
            {detail.status === "submitted" && <button disabled={busy} onClick={() => void act("review", row.id)}>Start review</button>}
            {["submitted", "review", "additional_info", "hired"].includes(detail.status) && <>
              <details>
                <summary>{detail.status === "hired" ? "Request hiring documents" : "Request documents"}</summary>
                <form onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  const fields = Object.fromEntries([...form].filter(([, value]) => value !== "hidden"));
                  void act("request_documents", row.id, { fields });
                }}>
                  {documentOptions.map(({ key, label }) => <label key={key}>{label}
                    <select name={key} defaultValue="hidden">
                      <option value="hidden">Hidden</option>
                      <option value="optional">Optional</option>
                      <option value="required">Required</option>
                    </select>
                  </label>)}
                  <button disabled={busy}>Create document request link</button>
                </form>
              </details>
              {detail.status !== "hired" && <>
                <details>
                  <summary>Approve and hire</summary>
                  <InviteMemberForm key={row.id} candidate={{
                    id: row.id, name: detail.answers.name, email: detail.answers.email, position: detail.answers.position,
                  }} onCreated={(result) => void showNewEmployee(result, row.id)} />
                </details>
                <button disabled={busy} onClick={() => void act("reject", row.id)}>Reject application</button>
                <button disabled={busy} onClick={() => void act("withdraw", row.id)}>Record withdrawal</button>
              </>}
            </>}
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
      <h3>Employee onboarding</h3>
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
        editing={null} initialFile={certificate.file} onClose={() => setCertificate(null)}
        onSaved={async () => { setCertificate(null); setNotice("Candidate certificate filed."); }} />}
    </section>
  );
}
