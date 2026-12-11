/**
 * In-home training sheet for one staff member at one program site: progress,
 * hours against the agency minimums, site readiness, the Individuals the
 * sheet covers (with links to their chart material), logged training
 * sessions, the acknowledgment statement, and the House Manager's review
 * (verify hours, return for correction, approve).
 *
 * The lines themselves, their e-initials, and the two signatures stay in the
 * profile's existing tables and SignatureFields; this panel is the sheet-level
 * frame around them.
 */
import { useEffect, useState } from "react";
import "./inHomeSheet.css";
import { Modal, formatDate } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import { downloadBlob } from "../../data/openFile";
import { routeHash } from "../../navigation/routes";
import { buildInHomeTrainingPdf, inHomeTrainingFileName } from "../../pdf/inHomeTrainingPdf";
import type {
  StaffTrainingProfile,
  TrainingSessionType,
  TrainingTemplateSettings,
} from "../../data/types";
import {
  activeSessions,
  buildSheetSnapshot,
  sheetItemProgress,
  SESSION_MAX_HOURS,
  validateSessionInput,
  type InHomeSheetSummary,
} from "./inHomeSheet";
import {
  DEFAULT_ACKNOWLEDGMENT_TEXT,
  formatHours,
  hourRuleText,
  individualResources,
} from "./inHomeTemplate";
import ChartChecklistList from "./ChartChecklistList";

const SESSION_TYPES: { value: TrainingSessionType; label: string }[] = [
  { value: "orientation", label: "Orientation" },
  { value: "shadowing", label: "Shadowing" },
  { value: "hands-on", label: "Hands-on" },
  { value: "classroom", label: "Classroom" },
  { value: "video", label: "Video" },
  { value: "reading", label: "Reading" },
];

function sheetBadge(sheet: InHomeSheetSummary) {
  switch (sheet.status) {
    case "approved":
      return <StatusBadge status="compliant" label={sheet.statusLabel} />;
    case "submitted":
      return <StatusBadge status="pending" label={sheet.statusLabel} />;
    case "returned":
      return <StatusBadge status="attention" label={sheet.statusLabel} />;
    case "ready_to_sign":
      return <StatusBadge status="pending" label={sheet.statusLabel} />;
    default:
      return sheet.overdue ? (
        <StatusBadge status="late" label={`${sheet.statusLabel} · overdue`} />
      ) : (
        <StatusBadge status="attention" label={sheet.statusLabel} />
      );
  }
}

export default function InHomeSheetPanel({
  profile,
  sheet,
  isOwner,
  isReviewer,
  canLogSessions,
  busy,
  hoursVerified,
  onHoursVerified,
  run,
}: {
  profile: StaffTrainingProfile;
  sheet: InHomeSheetSummary;
  isOwner: boolean;
  /** House Manager / PM / admin reviewing someone else's sheet. */
  isReviewer: boolean;
  canLogSessions: boolean;
  busy: boolean;
  hoursVerified: boolean;
  onHoursVerified: (value: boolean) => void;
  run: (action: () => Promise<unknown>, message: string) => void;
}) {
  const { api, session, workspace } = useData();
  const [template, setTemplate] = useState<TrainingTemplateSettings | null>(null);
  const [modal, setModal] = useState<null | "session" | "return" | { voidId: string }>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getTrainingTemplate()
      .then((loaded) => !cancelled && setTemplate(loaded))
      .catch(() => !cancelled && setTemplate(null));
    return () => {
      cancelled = true;
    };
  }, [api]);

  const counter = sheet.countersignature;
  const ackText =
    counter?.acknowledgmentText ?? template?.acknowledgmentText ?? DEFAULT_ACKNOWLEDGMENT_TEXT;
  const sessions = [...sheet.sessions].sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
  const locked = Boolean(sheet.hmSignedAt);
  // Items = the sheet's engine lines plus the chart checklist items here.
  const items = sheetItemProgress(sheet);

  function printSheet() {
    const record = sheet.latestRecord;
    const snapshot =
      record && sheet.hmSignedAt
        ? record.snapshot
        : buildSheetSnapshot({
            sheet,
            agencyName: session?.agencyName ?? "Agency",
            templateVersion: counter?.templateVersion ?? template?.version ?? 0,
            acknowledgmentText: ackText,
          });
    const doc = buildInHomeTrainingPdf({
      snapshot,
      brand: {
        agencyName: session?.agencyName ?? "Agency",
        logoDataUrl: workspace?.branding.logoUrl ?? null,
      },
      statusLine:
        record && sheet.hmSignedAt
          ? `Approved record, version ${record.version} · frozen ${formatDate(record.approvedAt.slice(0, 10))}`
          : `${sheet.statusLabel} — working copy, not an approved record`,
      documentId: record && sheet.hmSignedAt ? `training-record:${record.id}` : `training-sheet:${profile.userId}:${sheet.siteId}`,
    });
    downloadBlob(inHomeTrainingFileName(profile.fullName, sheet.siteName), doc.output("blob") as Blob);
  }

  return (
    <section className="inhome-sheet" aria-label={`In-home training sheet — ${sheet.siteName}`}>
      <div className="inhome-sheet-head">
        <div>
          <h3>In-home training · {sheet.siteName}</h3>
          <p className="muted">
            {hourRuleText(sheet.hourRules)}
            {sheet.dueOn && !locked ? ` Due ${formatDate(sheet.dueOn)}.` : ""}
          </p>
        </div>
        <div className="inhome-sheet-actions">
          {sheetBadge(sheet)}
          <button type="button" className="button" onClick={printSheet}>
            Print PDF
          </button>
        </div>
      </div>

      <div
        className="inhome-progress"
        role="progressbar"
        aria-label="Checklist progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={items.percent}
      >
        <span style={{ width: `${items.percent}%` }} />
      </div>
      <dl className="stat-row">
        <div>
          <dt>Items</dt>
          <dd>
            {items.done} / {items.total}
          </dd>
        </div>
        <div>
          <dt>Training hours</dt>
          <dd>
            {formatHours(sheet.hoursTotal)} / {formatHours(sheet.hourRules.minHours)}
          </dd>
        </div>
        <div>
          <dt>With House Manager</dt>
          <dd>
            {formatHours(sheet.hoursWithHm)} / {formatHours(sheet.hourRules.minHmHours)}
          </dd>
        </div>
        <div>
          <dt>Trained</dt>
          <dd>
            {sheet.firstTrainingDate
              ? `${formatDate(sheet.firstTrainingDate)}${
                  sheet.lastTrainingDate && sheet.lastTrainingDate !== sheet.firstTrainingDate
                    ? ` – ${formatDate(sheet.lastTrainingDate)}`
                    : ""
                }`
              : "—"}
          </dd>
        </div>
      </dl>

      <div className={sheet.ready ? "readiness-banner" : "inhome-not-ready"} role="status">
        <strong>
          {sheet.ready
            ? `Ready to work in-ratio at ${sheet.siteName}`
            : `Not ready to work in-ratio at ${sheet.siteName}`}
        </strong>
        {!sheet.ready && (
          <ul className="gate-reasons">
            {sheet.readinessReasons.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )}
        {/* D41: a waived hours shortfall is shown with its reason, never silently passed. */}
        {sheet.waivedNotes.length > 0 && (
          <ul className="gate-reasons" aria-label="Waived">
            {sheet.waivedNotes.map((note) => (
              <li key={note} className="gate-waived">
                {note}
              </li>
            ))}
          </ul>
        )}
      </div>

      {sheet.openReturn && (
        <div className="inhome-return" role="alert">
          <strong>Returned for correction by {sheet.openReturn.returnedByName}</strong>
          <p>{sheet.openReturn.reason}</p>
          {sheet.openReturn.requirementIds.length > 0 && (
            <p className="muted">
              {sheet.openReturn.requirementIds.length} item
              {sheet.openReturn.requirementIds.length === 1 ? "" : "s"} cleared to redo. Fix them,
              then sign again.
            </p>
          )}
        </div>
      )}

      {sheet.individuals.length > 0 && (
        <div className="inhome-individuals">
          <h4>Individualized trainings</h4>
          <ul>
            {sheet.individuals.map((person) => (
              <li key={person.id}>
                <span>
                  <strong>{person.fullName}</strong>{" "}
                  <span className="muted">
                    {person.resolved} / {person.total} acknowledged
                  </span>
                </span>
                <span className="inhome-resource-links">
                  {uniqueResources().map((link) => (
                    <a
                      key={link.anchor}
                      href={routeHash({ page: "Individual chart", individualId: person.id, anchor: link.anchor })}
                    >
                      {link.label}
                    </a>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ChartChecklistList checklists={sheet.chartChecklists} />

      <div className="inhome-sessions">
        <div className="inhome-sheet-head">
          <h4>Training sessions</h4>
          {canLogSessions && !locked && (
            <button type="button" className="button touch" disabled={busy} onClick={() => setModal("session")}>
              Log session
            </button>
          )}
        </div>
        {sessions.length === 0 ? (
          <p className="muted">No sessions logged yet.</p>
        ) : (
          <ul className="inhome-session-list">
            {sessions.map((row) => (
              <li key={row.id} className={row.voidedAt ? "voided" : undefined}>
                <span>
                  <strong>{formatDate(row.sessionDate)}</strong> · {formatHours(row.hours)}h
                  {row.hoursWithHm > 0 ? ` (${formatHours(row.hoursWithHm)}h with HM)` : ""} ·{" "}
                  {SESSION_TYPES.find((t) => t.value === row.sessionType)?.label ?? row.sessionType} ·{" "}
                  {row.trainerName}
                  {row.notes ? <small className="muted"> — {row.notes}</small> : null}
                  {row.voidedAt ? <small className="muted"> — voided: {row.voidReason}</small> : null}
                </span>
                {!row.voidedAt && canLogSessions && !locked && (
                  <button
                    type="button"
                    className="button"
                    disabled={busy}
                    onClick={() => setModal({ voidId: row.id })}
                  >
                    Void
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="inhome-ack">
        <h4>Acknowledgment</h4>
        <p>{ackText}</p>
        {isOwner && !sheet.staffSignedAt && (
          <p className="muted">
            {sheet.status === "ready_to_sign" || sheet.status === "returned"
              ? "Read the statement, then sign below. Your House Manager is notified to review."
              : "Acknowledge or mark N/A every item first — nothing may be left blank."}
          </p>
        )}
      </div>

      {isReviewer && sheet.staffSignedAt && !sheet.hmSignedAt && (
        <div className="inhome-review">
          <h4>House Manager review</h4>
          {sheet.naAwaitingReview > 0 && (
            <p className="muted">
              {sheet.naAwaitingReview} N/A entr{sheet.naAwaitingReview === 1 ? "y" : "ies"} proposed by the
              employee — review each reason in the list below. Countersigning approves them.
            </p>
          )}
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={hoursVerified}
              onChange={(e) => onHoursVerified(e.target.checked)}
            />
            I verified the training hours ({formatHours(sheet.hoursTotal)}h, {formatHours(sheet.hoursWithHm)}h
            with the House Manager) and the dates above.
          </label>
          <button type="button" className="button" disabled={busy} onClick={() => setModal("return")}>
            Return for correction
          </button>
        </div>
      )}

      {sheet.records.length > 0 && (
        <p className="muted">
          Approved record{sheet.records.length === 1 ? "" : "s"}:{" "}
          {sheet.records
            .map((row) => `v${row.version} (${formatDate(row.approvedAt.slice(0, 10))})`)
            .join(", ")}{" "}
          — frozen copies kept for audits.
        </p>
      )}

      {modal === "session" && (
        <SessionModal
          roster={workspace?.staff ?? []}
          defaultTrainer={session?.userId ?? ""}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(input) =>
            run(async () => {
              await api.recordTrainingSession({ ...input, userId: profile.userId, siteId: sheet.siteId });
              setModal(null);
            }, "Training session logged.")
          }
        />
      )}
      {modal && typeof modal === "object" && (
        <ReasonModal
          title="Void training session"
          intro="The session stays in the history but no longer counts toward hours."
          label="Why is this session being voided?"
          action="Void session"
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(reason) =>
            run(async () => {
              await api.voidTrainingSession(modal.voidId, reason);
              setModal(null);
            }, "Session voided.")
          }
        />
      )}
      {modal === "return" && (
        <ReturnModal
          sheet={sheet}
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(reason, requirementIds) =>
            run(async () => {
              await api.returnTrainingSheet({
                userId: profile.userId,
                siteId: sheet.siteId,
                reason,
                requirementIds,
              });
              setModal(null);
            }, "Sheet returned. The employee was notified.")
          }
        />
      )}
    </section>
  );

  function uniqueResources() {
    const seen = new Map<string, { label: string; anchor: string }>();
    for (const line of sheet.lines.filter((row) => row.section === 6)) {
      for (const link of individualResources(line.topicId)) seen.set(link.anchor, link);
    }
    return [...seen.values()];
  }
}

function SessionModal({
  roster,
  defaultTrainer,
  busy,
  onClose,
  onSubmit,
}: {
  roster: { id: string; name: string }[];
  defaultTrainer: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (input: {
    sessionDate: string;
    hours: number;
    hoursWithHm: number;
    trainerUserId: string;
    sessionType: TrainingSessionType;
    notes?: string;
  }) => void;
}) {
  const today = centralTodayIso();
  const [sessionDate, setSessionDate] = useState(today);
  const [hours, setHours] = useState(2);
  const [hoursWithHm, setHoursWithHm] = useState(0);
  const [trainerUserId, setTrainerUserId] = useState(
    roster.some((row) => row.id === defaultTrainer) ? defaultTrainer : "",
  );
  const [sessionType, setSessionType] = useState<TrainingSessionType>("hands-on");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  return (
    <Modal title="Log training session" onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          try {
            validateSessionInput({ sessionDate, hours, hoursWithHm, trainerUserId }, today);
          } catch (err) {
            setError((err as Error).message);
            return;
          }
          onSubmit({ sessionDate, hours, hoursWithHm, trainerUserId, sessionType, notes: notes.trim() || undefined });
        }}
      >
        {error && <p className="form-error">{error}</p>}
        <label>
          Date
          <input type="date" value={sessionDate} max={today} onChange={(e) => setSessionDate(e.target.value)} required />
        </label>
        <label>
          Duration (hours)
          <input
            type="number"
            min={0.5}
            max={SESSION_MAX_HOURS}
            step={0.5}
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
            required
          />
        </label>
        <label>
          Of those, hours with the House Manager
          <input
            type="number"
            min={0}
            max={hours}
            step={0.5}
            value={hoursWithHm}
            onChange={(e) => setHoursWithHm(Number(e.target.value))}
          />
        </label>
        <label>
          Trainer
          <select value={trainerUserId} onChange={(e) => setTrainerUserId(e.target.value)} required>
            <option value="">Select a trainer…</option>
            {roster.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Type
          <select value={sessionType} onChange={(e) => setSessionType(e.target.value as TrainingSessionType)}>
            {SESSION_TYPES.map((row) => (
              <option key={row.value} value={row.value}>
                {row.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Notes (optional)
          <textarea value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <button className="button primary touch" type="submit" disabled={busy}>
          Save session
        </button>
      </form>
    </Modal>
  );
}

function ReasonModal({
  title,
  intro,
  label,
  action,
  busy,
  onClose,
  onSubmit,
}: {
  title: string;
  intro: string;
  label: string;
  action: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <Modal title={title} onClose={onClose}>
      <p className="muted">{intro}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) onSubmit(reason.trim());
        }}
      >
        <label>
          {label}
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} required />
        </label>
        <button className="button touch" type="submit" disabled={busy || !reason.trim()}>
          {action}
        </button>
      </form>
    </Modal>
  );
}

function ReturnModal({
  sheet,
  busy,
  onClose,
  onSubmit,
}: {
  sheet: InHomeSheetSummary;
  busy: boolean;
  onClose: () => void;
  onSubmit: (reason: string, requirementIds: string[]) => void;
}) {
  const [reason, setReason] = useState("");
  const [flagged, setFlagged] = useState<Set<string>>(new Set());
  const resolved = sheet.lines.filter((row) => row.signoff);
  return (
    <Modal title="Return sheet for correction" onClose={onClose} wide>
      <p className="muted">
        The employee's signature is cleared and they are notified. Tick any items they must redo — those
        acknowledgments are cleared too. Everything else stays as it is.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) onSubmit(reason.trim(), [...flagged]);
        }}
      >
        <label>
          What needs correcting?
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} required />
        </label>
        <fieldset className="inhome-flag-list">
          <legend>Items to redo (optional)</legend>
          {resolved.map((line) => (
            <label key={line.id} className="checkbox-row">
              <input
                type="checkbox"
                checked={flagged.has(line.id)}
                onChange={(e) => {
                  const next = new Set(flagged);
                  if (e.target.checked) next.add(line.id);
                  else next.delete(line.id);
                  setFlagged(next);
                }}
              />
              {line.topicTitle}
              {line.signoff?.na ? ` — N/A: ${line.signoff.naReason ?? ""}` : ""}
            </label>
          ))}
        </fieldset>
        <button className="button touch" type="submit" disabled={busy || !reason.trim()}>
          Return to employee
        </button>
      </form>
    </Modal>
  );
}

/** Active (non-voided) session count — used by callers that list sheets. */
export function loggedSessionCount(sheet: InHomeSheetSummary): number {
  return activeSessions(sheet.sessions).length;
}
