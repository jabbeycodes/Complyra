import { softBreaks } from "../../components/softBreaks";
import {
  Ban, CheckCircle2, Copy, Eye, EyeOff, FileClock, Mail, Send, TimerOff, UserCheck, type LucideIcon,
} from "lucide-react";
import { candidateRecordState, recordStateLabels, type PipelineFields, type RecordState } from "./documents";
import {
  documentRequestLive, documentRequestResendable, documentRequestState, documentRequestStateLabels,
  requestedDocumentNames, requestTime, requestTimeline, type DocumentRequestRow, type DocumentRequestState,
} from "./documentRequests";

const recordStateIcons: Record<RecordState, LucideIcon> = {
  interview_passed: UserCheck,
  link_sent: Send,
  packet_in_progress: FileClock,
  expired: TimerOff,
  revoked: Ban,
};

export function RecordStateChip({ state }: { state: RecordState }) {
  const Icon = recordStateIcons[state];
  return <p className={`candidate-chip candidate-stage ${state}`}>
    <Icon size={16} aria-hidden="true" /> {recordStateLabels[state]}
  </p>;
}

export type CandidateRecordFields = PipelineFields & {
  revoked_at: string | null;
  expires_at: string;
  invited_name?: string | null;
  invited_email?: string | null;
  invited_position?: string | null;
};

/**
 * A post-interview candidate record before its packet is in: the invited
 * identity, where the record stands, and the link actions. Sending issues a
 * new link; a live link can be revoked; a dead one (revoked or expired) is
 * reissued, which replaces the old token.
 */
export function CandidateRecordSummary({ row, busy, now = Date.now(), onSendLink, onRevokeLink }: {
  row: CandidateRecordFields;
  busy: boolean;
  now?: number;
  onSendLink: () => void;
  onRevokeLink: () => void;
}) {
  const state = candidateRecordState(row, now);
  if (!state) return null;
  const live = state === "link_sent" || state === "packet_in_progress";
  return <>
    <strong>{row.invited_name}</strong>
    {row.invited_position && <p>{row.invited_position}</p>}
    {row.invited_email && <p className="candidate-email">{softBreaks(row.invited_email)}</p>}
    <RecordStateChip state={state} />
    {live && <p className="candidate-record-meta">Link works until {requestTime(row.expires_at)}</p>}
    <span className="candidate-actions">
      {state === "interview_passed" && <button type="button" disabled={busy} onClick={onSendLink}>
        <Send size={18} aria-hidden="true" /> Send application link
      </button>}
      {live && <button type="button" disabled={busy} onClick={onRevokeLink}>Revoke link</button>}
      {(state === "expired" || state === "revoked") && <button type="button" disabled={busy} onClick={onSendLink}>
        <Send size={18} aria-hidden="true" /> Reissue link
      </button>}
    </span>
  </>;
}

/**
 * The one-time view of a freshly issued link; the token cannot be shown
 * again. T569: the whole address is shown as wrapping text (a one-line
 * field showed only its start, so a copy of the visible text was a dead
 * link). It is deliberately not a clickable link: HR opening it would
 * mark the request as opened.
 */
export function ShareLinkBox({ link, label, onCopy, onHide, emailTo, emailSubject }: {
  link: string;
  label: string;
  onCopy: () => void;
  onHide: () => void;
  /** Optional address for "Open email" (the person the link is for). */
  emailTo?: string | null;
  emailSubject?: string;
}) {
  const subject = emailSubject ?? "Your private document link";
  const body = `Use this private link to send your documents. It works for you only and expires in 7 days or less:\n\n${link}`;
  return <div className="candidate-share-link" role="status">
    <p className="candidate-share-label"><strong>{label}</strong></p>
    <code className="candidate-share-url">{link}</code>
    <p className="candidate-upload-hint">Copy it now. For security it is shown only once. If it is lost, send a new link.</p>
    <span className="candidate-actions">
      <button type="button" onClick={onCopy}><Copy size={18} aria-hidden="true" /> Copy link</button>
      <a className="candidate-action-link" href={`mailto:${emailTo ?? ""}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`}>
        <Mail size={18} aria-hidden="true" /> Open email
      </a>
      <button type="button" onClick={onHide}><EyeOff size={18} aria-hidden="true" /> Hide link</button>
    </span>
  </div>;
}

const requestStateIcons: Record<DocumentRequestState, LucideIcon> = {
  waiting: Send,
  opened: Eye,
  received: CheckCircle2,
  expired: TimerOff,
  revoked: Ban,
};

/** A request's state as icon + text (never color alone). */
export function DocumentRequestChip({ state }: { state: DocumentRequestState }) {
  const Icon = requestStateIcons[state];
  return <p className={`candidate-chip candidate-request-state ${state}`}>
    <Icon size={16} aria-hidden="true" /> {documentRequestStateLabels[state]}
  </p>;
}

/**
 * T569: one document request link, where HR can see it again — who it was
 * for, what it asks for, where it stands — and send a new link or revoke it.
 */
export function DocumentRequestSummary({ row, busy, now = Date.now(), showName = true, onResend, onRevoke }: {
  row: DocumentRequestRow;
  busy: boolean;
  now?: number;
  /** The application view already names the person; the list does not. */
  showName?: boolean;
  onResend: () => void;
  onRevoke: () => void;
}) {
  const state = documentRequestState(row, now);
  const names = requestedDocumentNames(row.request_fields);
  const who = row.candidate_name?.trim();
  return <div className="candidate-request-summary">
    <p className="candidate-request-title">
      <strong>{showName && who ? `Document request for ${who}` : "Document request"}</strong>
    </p>
    {names.length > 0 && <p className="candidate-record-meta">Asks for: {names.join(", ")}</p>}
    <DocumentRequestChip state={state} />
    <p className="candidate-record-meta">{requestTimeline(row, now)}</p>
    <span className="candidate-actions">
      {documentRequestResendable(state) && <button type="button" disabled={busy} onClick={onResend}>
        <Send size={18} aria-hidden="true" /> Send a new link
        {showName && who ? <span className="candidate-visually-hidden"> to {who}</span> : null}
      </button>}
      {documentRequestLive(state) && <button type="button" disabled={busy} onClick={onRevoke}>
        Revoke link{showName && who ? <span className="candidate-visually-hidden"> for {who}</span> : null}
      </button>}
    </span>
  </div>;
}
