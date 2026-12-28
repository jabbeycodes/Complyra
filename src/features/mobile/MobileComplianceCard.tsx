/**
 * Mobile home "My compliance" card — the personal clock, kept separate
 * from the "Today's tracking" operations donut above it (founder design,
 * 2026-10-29). Compact by design: percent current, how much needs
 * attention, and the single next item due. Tapping the card opens the
 * Employee Hub with the My Compliance tab selected — the same door the
 * desktop card uses.
 *
 * Data is the same assigned-requirements population as everywhere else
 * (usePersonalCompliance → readiness.items: readiness requirements +
 * required New Hire Binder items, T172).
 */
import { ShieldCheck } from "lucide-react";
import type { SessionUser } from "../../data/types";
import {
  NO_ITEMS_ASSIGNED_TEXT,
  formatDueDate,
  readinessStatusLabel,
} from "../personalCompliance/personalCompliance";
import {
  usePersonalCompliance,
  type PersonalComplianceState,
} from "../personalCompliance/usePersonalCompliance";
import {
  READINESS_VERDICT_LABELS,
  readinessReasonText,
} from "../../data/staffReadiness";

export function MobileComplianceCardView({
  state,
  onOpen,
}: {
  state: PersonalComplianceState;
  onOpen: () => void;
}) {
  const { loading, error, summary } = state;
  const next = summary.attention[0];
  return (
    <button
      type="button"
      className="msh-compliance-card"
      onClick={onOpen}
      aria-label="My compliance. Open my compliance in the Employee Hub"
    >
      <span className="msh-compliance-head">
        <ShieldCheck size={18} aria-hidden="true" />
        <strong>My compliance</strong>
        {summary.total > 0 && !loading && !error && (
          <span className="msh-compliance-percent">
            {summary.percentCurrent}%
          </span>
        )}
        <span className="msh-chevron" aria-hidden="true">
          ›
        </span>
      </span>
      {state.readiness && !error && (
        // The one readiness verdict (HR P0) — plain text inside the button.
        <small className="msh-readiness" data-verdict={state.readiness.verdict}>
          Ready to work: {READINESS_VERDICT_LABELS[state.readiness.verdict]}
          {state.readiness.reasons[0]
            ? ` — ${readinessReasonText(state.readiness.reasons[0])}${
                state.readiness.reasons.length > 1
                  ? ` · +${state.readiness.reasons.length - 1} more`
                  : ""
              }`
            : ""}
        </small>
      )}
      {error ? (
        <small role="alert">{error}</small>
      ) : loading ? (
        <small>Loading your compliance…</small>
      ) : summary.total === 0 ? (
        <small>{NO_ITEMS_ASSIGNED_TEXT}</small>
      ) : (
        <>
          <small>
            {summary.percentCurrent}% current · {summary.current} of{" "}
            {summary.total} complete
            {summary.attentionCount > 0
              ? ` · ${summary.attentionCount} need${summary.attentionCount === 1 ? "s" : ""} attention`
              : " · nothing needs attention"}
          </small>
          {next ? (
            <small className="msh-compliance-next">
              Next: {next.requirement.label} ·{" "}
              {readinessStatusLabel(next.status)}
              {next.dueOn ? ` · due ${formatDueDate(next.dueOn)}` : ""}
            </small>
          ) : (
            <small className="msh-compliance-next">Everything is current.</small>
          )}
        </>
      )}
    </button>
  );
}

export default function MobileComplianceCard({
  session,
  onOpen,
}: {
  session: SessionUser;
  onOpen: () => void;
}) {
  const state = usePersonalCompliance(session);
  return <MobileComplianceCardView state={state} onOpen={onOpen} />;
}
