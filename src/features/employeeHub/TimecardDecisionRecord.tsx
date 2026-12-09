/**
 * PAYROLL-INTEGRITY (T108/T109): a timecard's decision, attributed.
 *
 * Every decision note shown for a timecard comes from THAT timecard's stored
 * record (hr_timecard_approvals.note + decided_by + decided_at) and its
 * append-only history (hr_timecard_events) — never from a form field, a
 * placeholder, or another person's card. The format follows the Attendance
 * decisions ("note · person · date · time").
 */
import type { HrTimecardApproval, HrTimecardEvent } from "../../data/hr";

const EVENT_LABEL: Record<HrTimecardEvent["event"], string> = {
  submitted: "Submitted",
  approved: "Approved",
  changes_requested: "Changes requested",
};

export function fmtDecisionTime(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : `${d.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })} · ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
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

export function TimecardDecisionRecord({
  approval,
  events,
  nameOf,
  noteLabel = "Decision note",
}: {
  approval: HrTimecardApproval | null;
  events: HrTimecardEvent[];
  nameOf: (userId: string | null) => string;
  noteLabel?: string;
}) {
  const byline = decisionByline(approval, nameOf);
  return (
    <div className="hub-decision-record" data-testid="timecard-decision-record">
      {byline && <p className="hub-sub">{byline}</p>}
      {byline && approval?.note && (
        <p className="hub-sub">
          {noteLabel}: {approval.note}
        </p>
      )}
      {events.length > 0 && (
        <details>
          <summary>Timecard history ({events.length})</summary>
          <ul className="hub-list">
            {events.map((e) => (
              <li className="hub-list-item" key={e.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">{EVENT_LABEL[e.event]}</span>
                  <span className="hub-item-sub">
                    {e.note ? `${e.note} · ` : ""}
                    {nameOf(e.actorId)} · {fmtDecisionTime(e.createdAt)}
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
