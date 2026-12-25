import { agencyDay } from "../../data/agencyDay";
import { useEffect, useRef } from "react";
import { Download, X } from "lucide-react";
import type { HmWeeklyChecklist } from "../../data/types";
import {
  SERVICE_LOG_KIND_LABELS,
  checklistAnswerText,
  checklistAnsweredLabel,
  checklistDueState,
  formatShortDate,
  weekRangeLabel,
} from "../../data/hmChecklist";

/**
 * T553: read-only, in-app view of one week's checklist answers — every
 * item with its answer and note, answered/total, the due state, and who
 * signed. Before this, a PM could only download the PDF (and on some
 * devices the download showed nothing). The PDF stays available here as
 * a secondary action; the record itself is readable on screen.
 */
export default function ChecklistAnswersView({
  checklist,
  siteName,
  hmName,
  onClose,
  onDownloadPdf,
}: {
  checklist: HmWeeklyChecklist;
  siteName: string;
  hmName: string;
  onClose: () => void;
  onDownloadPdf?: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // Move focus to the viewer so keyboard and screen-reader users land
    // on what just opened (it renders below the table).
    headingRef.current?.focus();
    headingRef.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }, [checklist.id]);

  const due = checklistDueState(checklist);
  const headingId = `checklist-answers-${checklist.id}`;
  return (
    <section className="panel checklist-answers" aria-labelledby={headingId}>
      <div className="panel-heading">
        <div>
          <h2 id={headingId} ref={headingRef} tabIndex={-1}>
            Answers · {siteName} · week of {weekRangeLabel(checklist.weekOf)}
          </h2>
          <p className="checklist-answers-summary">
            <strong>{checklistAnsweredLabel(checklist.items)}</strong>
            {" · "}
            {due.stateText}
            {" · "}Due {due.dueLabel}
          </p>
          <p className="hm-muted">
            House manager: {hmName}
            {checklist.submittedAt
              ? ` · Signed by ${checklist.attestation?.signedBy ?? hmName} on ${formatShortDate(
                  agencyDay(checklist.submittedAt),
                )}`
              : " · Not signed yet"}
          </p>
        </div>
        <div className="checklist-answers-actions">
          {onDownloadPdf && (
            <button type="button" className="button secondary small" onClick={onDownloadPdf}>
              <Download size={14} /> PDF
            </button>
          )}
          <button type="button" className="button secondary small" onClick={onClose}>
            <X size={14} /> Close
          </button>
        </div>
      </div>
      <ol className="checklist-answers-list">
        {checklist.items.map((item) => (
          <li key={item.key} className={item.answer == null ? "is-blank" : undefined}>
            <span className="checklist-answers-prompt">{item.prompt}</span>
            <span className="checklist-answers-answer">{checklistAnswerText(item.answer)}</span>
            {item.note && <span className="checklist-answers-note">Note: {item.note}</span>}
          </li>
        ))}
      </ol>
      <h3>Service log</h3>
      {checklist.serviceLogs.length === 0 ? (
        <p className="hm-muted">No service log entries this week.</p>
      ) : (
        <ul className="service-log-list">
          {checklist.serviceLogs.map((entry) => (
            <li key={entry.id}>
              <strong>{SERVICE_LOG_KIND_LABELS[entry.kind]}</strong>
              <span>{entry.detail}</span>
              {(entry.staffName || entry.dateTime) && (
                <span className="cell-sub">
                  {[entry.staffName, entry.dateTime].filter(Boolean).join(" · ")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
