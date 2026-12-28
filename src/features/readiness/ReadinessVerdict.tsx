/**
 * ReadinessVerdict — the one rendering of the readiness verdict (HR P0,
 * H-17, 2026-12-05). Every readiness surface renders the verdict and its
 * reasons through these components, so the wording ("READY" / "NOT
 * READY", "<requirement> — <why>") is identical everywhere. Status is
 * always text, never color alone.
 */
import { useContext } from "react";
import { DataContext } from "../../data/DataProvider";
import {
  READINESS_VERDICT_LABELS,
  canReadStaffReadiness,
  readinessReasonText,
  type ReadinessApi,
  type ReadinessStore,
  type StaffReadiness,
} from "../../data/staffReadiness";
import type { SessionUser } from "../../data/types";
import { useStaffReadiness, type StaffReadinessState } from "./useStaffReadiness";

export function ReadinessVerdictBadge({ readiness }: { readiness: StaffReadiness }) {
  const ready = readiness.verdict === "ready";
  return (
    <span
      className={`badge readiness-verdict ${ready ? "on-track is-ready" : "overdue is-not-ready"}`}
      data-verdict={readiness.verdict}
    >
      {READINESS_VERDICT_LABELS[readiness.verdict]}
    </span>
  );
}

/** The unmet requirements, by name. `limit` trims with a "+N more" line. */
export function ReadinessReasons({
  readiness,
  limit,
}: {
  readiness: StaffReadiness;
  limit?: number;
}) {
  if (readiness.verdict === "ready" || readiness.reasons.length === 0) return null;
  const shown = limit ? readiness.reasons.slice(0, limit) : readiness.reasons;
  const hidden = readiness.reasons.length - shown.length;
  return (
    <ul className="readiness-reasons" aria-label="Unmet readiness requirements">
      {shown.map((reason) => (
        <li key={reason.id} data-reason-id={reason.id}>
          {readinessReasonText(reason)}
        </li>
      ))}
      {hidden > 0 && <li className="readiness-reasons-more">+{hidden} more</li>}
    </ul>
  );
}

/**
 * Dense tables (the Staff list): the unmet requirements by NAME on one
 * wrapping line — the first one plus "+N more" — with each reason's full
 * "<requirement> — <why>" text in the tooltip. Same reasons, same order as
 * every other surface; only the detail text is folded.
 */
export function ReadinessReasonsInline({ readiness }: { readiness: StaffReadiness }) {
  if (readiness.verdict === "ready" || readiness.reasons.length === 0) return null;
  const [first, ...rest] = readiness.reasons;
  return (
    <span
      className="readiness-reasons-inline"
      title={readiness.reasons.map(readinessReasonText).join("\n")}
    >
      {first.label}
      {rest.length > 0 ? ` · +${rest.length} more` : ""}
    </span>
  );
}

/** Badge + reasons, with honest loading / error text. */
export function ReadinessVerdictBlock({
  readiness,
  loading,
  error,
  limit,
  compact,
}: {
  readiness: StaffReadiness | null | undefined;
  loading?: boolean;
  error?: string;
  limit?: number;
  /** One-line reasons (first reason + count) for dense tables. */
  compact?: boolean;
}) {
  if (error) {
    return (
      <span className="readiness-verdict-note" role="alert">
        {`Readiness could not be checked: ${error}`}
      </span>
    );
  }
  if (!readiness) {
    return (
      <span className="readiness-verdict-note">
        {loading ? "Checking readiness…" : "Readiness not checked"}
      </span>
    );
  }
  return (
    <span className={`readiness-verdict-block${compact ? " is-compact" : ""}`}>
      <ReadinessVerdictBadge readiness={readiness} />
      {compact ? (
        <ReadinessReasonsInline readiness={readiness} />
      ) : (
        <ReadinessReasons readiness={readiness} limit={limit} />
      )}
    </span>
  );
}

/** Table cell for list surfaces (Staff list, Team Compliance). */
export function StaffReadinessCell({
  state,
  staffId,
  limit = 3,
  compact,
}: {
  state: StaffReadinessState;
  staffId: string;
  limit?: number;
  compact?: boolean;
}) {
  return (
    <ReadinessVerdictBlock
      readiness={state.byStaff.get(staffId)}
      loading={state.loading}
      error={state.error}
      limit={limit}
      compact={compact}
    />
  );
}

export const ASSIGNEE_NOT_READY_LEAD =
  "NOT READY — this staff member has unmet readiness requirements. You can still save the shift, but check these first:";

/**
 * The scheduling gate's flag (H-17 acceptance 2): shown beside every
 * "assign to" picker when the chosen staff member is NOT READY, naming
 * the unmet requirements. Like the training-clearance warning it flags,
 * never blocks — HR decides.
 */
export function AssigneeReadinessFlag({
  staffId,
  roleKey,
  className = "readiness-flag",
  session: sessionOverride,
  deps,
}: {
  staffId: string | null | undefined;
  roleKey: string | null | undefined;
  className?: string;
  /** The viewer; defaults to the DataProvider session. */
  session?: SessionUser | null;
  deps?: { store?: ReadinessStore; api?: ReadinessApi | null };
}) {
  const data = useContext(DataContext);
  const session = sessionOverride !== undefined ? sessionOverride : (data?.session ?? null);
  const readable = Boolean(session && staffId && canReadStaffReadiness(session, staffId));
  const subjects = readable && staffId && roleKey != null ? [{ userId: staffId, roleKey }] : [];
  const state = useStaffReadiness(readable ? session : null, subjects, deps);
  const readiness = staffId ? state.byStaff.get(staffId) : undefined;
  if (!readiness || readiness.verdict === "ready") return null;
  return (
    <div className={className} role="alert" data-verdict="not_ready">
      <p>
        <strong>{READINESS_VERDICT_LABELS.not_ready}</strong>
        {ASSIGNEE_NOT_READY_LEAD.slice(READINESS_VERDICT_LABELS.not_ready.length)}
      </p>
      <ReadinessReasons readiness={readiness} />
    </div>
  );
}

/**
 * Self-loading cell for one staff member (the Staff list renders one per
 * row; the engine cache shares the agency-wide reads across rows).
 */
export function StaffReadinessLoaderCell({
  staffId,
  roleKey,
  session: sessionOverride,
  limit = 3,
  compact,
  deps,
}: {
  staffId: string;
  roleKey: string;
  session?: SessionUser | null;
  limit?: number;
  compact?: boolean;
  deps?: { store?: ReadinessStore; api?: ReadinessApi | null };
}) {
  const data = useContext(DataContext);
  const session = sessionOverride !== undefined ? sessionOverride : (data?.session ?? null);
  const readable = Boolean(session && canReadStaffReadiness(session, staffId));
  const state = useStaffReadiness(readable ? session : null, [{ userId: staffId, roleKey }], deps);
  if (session && !readable) {
    // Never a fabricated verdict from records this viewer cannot read.
    return <span className="readiness-verdict-note">Not in your access</span>;
  }
  return <StaffReadinessCell state={state} staffId={staffId} limit={limit} compact={compact} />;
}
