import { useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient, isSupabaseConfigured } from "../../data";
import { downloadBlob } from "../../data/openFile";
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import { intakeFields, type Answers, type FieldMode, type FieldSettings, type FieldKey } from "./intake";
import "./candidateIntake.css";

const statusLabels = {
  submitted: "Application Submitted",
  review: "Under Review",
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
  documents: FieldKey[];
  notes: { note: string; actor: string; at: string }[];
  status: Status;
};

export function canManageCandidateIntake(session: SessionUser) {
  return isSupabaseConfigured() && ["hr", "administrator"].includes(session.roleKey)
    && hasPermission(session, "members.invite");
}

const defaultFields: FieldSettings = {
  name: "required", email: "required", position: "required",
  phone: "optional", declaration: "required", signature: "required",
};

export default function CandidateIntakePanel({ agencyId }: { agencyId: string }) {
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
    return () => { live = false; };
  }, [request]);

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
      <h2>Candidate intake</h2>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>Create an application link</summary>
        <form onSubmit={(event) => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          void act("create", undefined, {
            days: form.get("days"), retention_days: form.get("retention_days"), fields,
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
            {intakeFields.map(({ key, label }) => (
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
          <button disabled={busy}>Create link</button>
        </form>
      </details>
      {shareLink && <div>
        <label>Private application link <input value={shareLink} readOnly onFocus={(event) => event.target.select()} /></label>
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
      <p>{rows.filter((row) => row.status === "submitted").length} pending review</p>
      {rows.map((row) => {
        const isOpen = !row.revoked_at && !row.submitted_at && Date.parse(row.expires_at) > Date.now();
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
              <div key={key}><dt>{label}</dt><dd>{detail.answers[key]}</dd></div>)}</dl>
            {detail.documents.map((key) => <button key={key} disabled={busy} onClick={() => void act("download", row.id, { key })}>
              Download {intakeFields.find((field) => field.key === key)?.label}
            </button>)}
            {detail.status === "submitted" && <button disabled={busy} onClick={() => void act("review", row.id)}>Start review</button>}
            {["submitted", "review", "additional_info"].includes(detail.status) && <>
              <form onSubmit={(event) => {
                event.preventDefault();
                const requested = new FormData(event.currentTarget).getAll("document");
                void act("request_documents", row.id, {
                  fields: Object.fromEntries(requested.map((key) => [key, "required"])),
                });
              }}>
                <fieldset>
                  <legend>Request documents</legend>
                  {intakeFields.filter((field) => "upload" in field).map(({ key, label }) =>
                    <label key={key} className="candidate-intake-check">
                      <input type="checkbox" name="document" value={key} /> {label}
                    </label>)}
                </fieldset>
                <button disabled={busy}>Create 7-day document request link</button>
              </form>
              <button disabled={busy} onClick={() => void act("reject", row.id)}>Reject application</button>
              <button disabled={busy} onClick={() => void act("withdraw", row.id)}>Record withdrawal</button>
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
    </section>
  );
}
