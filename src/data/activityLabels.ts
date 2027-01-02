/**
 * T810: the plain words an Activity log entry is titled with.
 *
 * audit_events stores a code ("medication_order.script_missing_flagged") and
 * the log used to show it with only the dot removed. Every reader now goes
 * through activityLabel(). Most codes already say what happened, so they are
 * written out as a sentence; the few that do not (an area named by an
 * abbreviation, a command such as "create_candidate") are named below. A code
 * added later still reads as words without a line here.
 *
 * Search follows the titles: activityLabelPatterns() names the codes whose
 * title holds a searched word their code does not, so the words a reader sees
 * always find the entry (T147).
 */

/** Areas whose stored name is not the name on screen. */
const AREA_LABELS: Readonly<Record<string, string>> = {
  ger: "Event report",
  timeclock: "Time clock",
  med_dose_mark: "Medication dose",
};

/** Codes that do not read as an event when written out. */
const ACTION_LABELS: Readonly<Record<string, string>> = {
  "access.permission_granted": "Permission granted",
  "access.permission_revoked": "Permission revoked",
  "candidate.create": "Candidate application link created",
  "candidate.create_candidate": "Candidate added",
  "candidate.detail": "Candidate application opened",
  "candidate.download": "Candidate document downloaded",
  "candidate.issue_link": "Candidate link sent",
  "candidate.note": "Candidate note added",
  "candidate.preview": "Candidate document previewed",
  "candidate.reject": "Candidate application rejected",
  "candidate.request_documents": "Candidate documents requested",
  "candidate.resend_request": "Candidate document request sent again",
  "candidate.review": "Candidate application under review",
  "candidate.revoke": "Candidate link revoked",
  "candidate.withdraw": "Candidate application withdrawn",
  "checklist.rollover": "Weekly checklists rolled over",
  "employee.activation_renew": "Employee activation link renewed",
  "employee.onboarding_status": "Employee onboarding status changed",
  "ger.overdue_notified": "Event report overdue notice sent",
  "medication.controlled_changed": "Medication controlled status changed",
  "medication.delivery": "Medication delivery recorded",
  "medication.dose_exception": "Medication dose exception recorded",
  "medication.prn": "PRN medication given",
  "medication.prn_effectiveness": "PRN medication effectiveness recorded",
  "medication.prn_followup": "PRN medication follow-up recorded",
  "medication.refusal_review": "Medication refusal reviewed",
  "medication_order.script_missing_flagged": "Medication order missing its prescription",
  "payroll.period_reexported": "Payroll period exported again",
  "payroll.period_status": "Payroll period status changed",
  "recognition.award": "Recognition awarded",
  "safety.recorded": "Safety check recorded",
  "shift_note_report.reopened": "Monthly shift note summary re-opened",
  "shift_note_report.signed": "Monthly shift note summary signed",
  "site.facts_updated": "Site details updated",
  "timeclock.clock_in": "Clocked in",
  "timeclock.clock_out": "Clocked out",
};

/** Words that are written in capitals. */
const CAPITALS = new Set(["ai", "gps", "hr", "id", "isp", "pcsp", "pdf", "pin", "prn", "qa", "rn", "ssn"]);

const words = (code: string) =>
  code
    .replace(/([a-z])(\d)/g, "$1 $2")
    .split(/[._\s]+/)
    .filter(Boolean)
    .map((word) => (CAPITALS.has(word) ? word.toUpperCase() : word))
    .join(" ");

export function activityLabel(action: string): string {
  const named = ACTION_LABELS[action];
  if (named) return named;
  const dot = action.indexOf(".");
  const area = dot > 0 ? AREA_LABELS[action.slice(0, dot)] : undefined;
  const text = area ? `${area} ${words(action.slice(dot + 1))}` : words(action);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The code patterns ("ger.%", "candidate.revoke") whose title holds this
 * search word when the code itself does not. Built from the fixed lists
 * above, so a pattern never carries anything the searcher typed.
 */
export function activityLabelPatterns(term: string): string[] {
  const holds = (text: string) => text.toLowerCase().includes(term);
  return [
    ...Object.keys(AREA_LABELS).filter((area) => holds(AREA_LABELS[area])).map((area) => `${area}.%`),
    ...Object.keys(ACTION_LABELS).filter((action) => holds(ACTION_LABELS[action]) && !holds(action)),
  ];
}
