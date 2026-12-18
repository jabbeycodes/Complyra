/**
 * PAYROLL-INTEGRITY (T108/T109): a timecard's decision, attributed.
 *
 * Every decision note shown for a timecard comes from THAT timecard's stored
 * record (hr_timecard_approvals.note + decided_by + decided_at) and its
 * append-only history (hr_timecard_events) — never from a form field, a
 * placeholder, or another person's card. The format follows the Attendance
 * decisions ("note · person · date · time").
 *
 * T136: an approved timecard shows the hours its approval covers (frozen at
 * approval) and, when a punch changed after approval, a visible "changed
 * since approval" state with what changed. The changed hours count as
 * approved only after re-submission and re-approval.
 */
import type { HrTimecardApproval, HrTimecardEvent, TimecardSummary } from "../../data/hr";

const EVENT_LABEL: Record<HrTimecardEvent["event"], string> = {
  submitted: "Submitted",
  approved: "Approved",
  changes_requested: "Changes requested",
  amended: "Changed since approval",
  resubmitted: "Re-submitted with changes",
  reapproved: "Re-approved with changes",
  amendment_returned: "Changes returned",
};

export function fmtDecisionTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : `${d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} · ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

export function fmtApprovedHours(minutes: number): string {
  return `${(minutes / 60).toFixed(2)}h`;
}

/** "Approved by <name> · Dec 6, 2026 · 7:57 PM" — null when nothing was decided. */
export function decisionByline(
  approval: Pick<HrTimecardApproval, "status" | "decidedBy" | "decidedAt"> | null,
  nameOf: (userId: string | null) => string,
): string | null {
  if (!approval || !approval.decidedAt) return null;
  if (approval.status !== "approved" && approval.status !== "changes_requested") return null;
  const label = approval.status === "approved" ? "Approved" : "Changes requested";
  return `${label} by ${nameOf(approval.decidedBy)} · ${fmtDecisionTime(approval.decidedAt)}`;
}

/** "7.50h approved (6.00h regular · 1.50h OT)" for an approved summary. */
export function approvedHoursLine(summary: TimecardSummary): string {
  return `${fmtApprovedHours(summary.totalMinutes)} approved (${fmtApprovedHours(summary.regularMinutes)} regular · ${fmtApprovedHours(summary.overtimeMinutes)} OT)`;
}

/** The visible "changed since approval" notice, or null. */
export function amendmentNotice(
  approval: Pick<HrTimecardApproval, "status" | "amendmentStatus"> | null,
): string | null {
  if (approval?.status !== "approved") return null;
  if (approval.amendmentStatus === "open") {
    return "Changed since approval. The approved hours stay as approved until this timecard is re-submitted and re-approved.";
  }
  if (approval.amendmentStatus === "submitted") {
    return "Changed since approval and re-submitted. The changes count once someone else re-approves them.";
  }
  return null;
}

export function TimecardDecisionRecord({
  approval,
  events,
  nameOf,
  noteLabel = "Decision note",
  approvedSummary = null,
  currentSummary = null,
}: {
  approval: HrTimecardApproval | null;
  events: HrTimecardEvent[];
  nameOf: (userId: string | null) => string;
  noteLabel?: string;
  /** The frozen approved totals (approvedTimecardSummary). */
  approvedSummary?: TimecardSummary | null;
  /** The live totals, shown next to the approved ones while changed. */
  currentSummary?: TimecardSummary | null;
}) {
  const byline = decisionByline(approval, nameOf);
  const notice = amendmentNotice(approval);
  return (
    <div className="hub-decision-record" data-testid="timecard-decision-record">
      {byline && <p className="hub-sub">{byline}</p>}
      {byline && approvedSummary && (
        <p className="hub-sub" data-testid="timecard-approved-hours">
          {approvedHoursLine(approvedSummary)}
        </p>
      )}
      {byline && approval?.note && (
        <p className="hub-sub" data-testid="timecard-decision-note">
          {noteLabel}: {approval.note}
        </p>
      )}
      {byline && approval?.status === "approved" && approval.exceptionOverrideNote && (
        <p className="hub-sub" data-testid="timecard-override-note">
          Approved with critical time exceptions still waiting. Override note: {approval.exceptionOverrideNote}
        </p>
      )}
      {notice && (
        <div className="hub-amendment" role="status" data-testid="timecard-amendment">
          <span className="hub-status changed">Changed since approval</span>
          <p className="hub-sub">{notice}</p>
          {currentSummary && (
            <p className="hub-sub">Hours now: {fmtApprovedHours(currentSummary.totalMinutes)} (not yet approved)</p>
          )}
          {approval?.amendmentStatus === "open" && approval.amendmentNote && (
            <p className="hub-sub">Returned: {approval.amendmentNote}</p>
          )}
        </div>
      )}
      {events.length > 0 && (
        <details open>
          <summary>Timecard history ({events.length})</summary>
          <ul className="hub-list">
            {events.map((e) => (
              <li className="hub-list-item" key={e.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{EVENT_LABEL[e.event]}</span>
                  <span className="hub-item-sub">
                    {e.detail ? `${e.detail} · ` : ""}
                    {e.minutes != null ? `${fmtApprovedHours(e.minutes)} approved · ` : ""}
                    {e.note ? `${e.note} · ` : ""}
                    {e.actorId ? nameOf(e.actorId) : "System"} · {fmtDecisionTime(e.createdAt)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
