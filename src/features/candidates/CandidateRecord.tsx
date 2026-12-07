import { Ban, Copy, EyeOff, FileClock, Send, TimerOff, UserCheck, type LucideIcon } from "lucide-react";
import { candidateRecordState, recordStateLabels, type PipelineFields, type RecordState } from "./documents";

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
    {row.invited_email && <p className="candidate-email">{row.invited_email}</p>}
    <RecordStateChip state={state} />
    {live && <p className="candidate-record-meta">Link expires {new Date(row.expires_at).toLocaleString()}</p>}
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
 * The one-time view of a freshly issued link; the token cannot be shown again.
 * The whole URL is visible and wraps: a single-line field showed only its
 * first characters, and a copy of that visible text was a dead link that
 * opened the staff sign-in page (T13).
 */
export function ShareLinkBox({ link, label, onCopy, onHide }: {
  link: string;
  label: string;
  onCopy: () => void;
  onHide: () => void;
}) {
  return <div className="candidate-share-link" role="group" aria-label={label}>
    <p className="candidate-share-link-label">{label}</p>
    {/* Text, not an anchor: HR opening the link would mark the packet as started. */}
    <code className="candidate-share-link-url">{link}</code>
    <p className="candidate-upload-hint">Copy it now. For security it is shown only once.</p>
    <span className="candidate-actions">
      <button type="button" onClick={onCopy}><Copy size={18} aria-hidden="true" /> Copy link</button>
      <button type="button" onClick={onHide}><EyeOff size={18} aria-hidden="true" /> Hide link</button>
    </span>
  </div>;
}
