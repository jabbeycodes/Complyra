/**
 * Audit readiness — evaluates the DMH_REQUIREMENTS checklist against an
 * evidence bundle and answers "Are we ready for DMH review/recertification?"
 * with a readiness % plus per-item status.
 *
 * Each requirement names a checkRule; CHECK_RULES maps rule names to pure
 * checker functions. Unknown rule names evaluate to "unknown" — never
 * "met". "unknown" items (shown as "Not evaluated") are left out of the
 * readiness %, so the % only shows once enough checks were evaluated
 * (readinessSummary): one healthy record must never read as 100%.
 */

import {
  DMH_REQUIREMENTS,
  dmhRequirementsByCategory,
  type DmhRequirement,
} from "./dmhRequirements";
import type { CorrectiveAction } from "./correctiveActions";
import { deriveCorrectiveActionStatus } from "./correctiveActions";
import { centralTodayIso } from "./menuRecords";

import {
  DEFAULT_READINESS_SETTINGS,
  evaluateStaffCheck,
  sourceStateDetail,
  type ReadinessItemStatus,
  type ReadinessSettings,
  type ReadinessSources,
} from "./readinessEvidence";

export type { ReadinessItemStatus };

export const READINESS_STATUS_META: Record<
  ReadinessItemStatus,
  { label: string; icon: string; description: string }
> = {
  met: { label: "Met", icon: "✓", description: "Evidence shows the requirement is met." },
  "at-risk": {
    label: "At risk",
    icon: "!",
    description: "Evidence exists but a deadline is approaching or a gap is forming.",
  },
  unmet: { label: "Unmet", icon: "✕", description: "Evidence shows the requirement is not met." },
  unknown: {
    label: "Not evaluated",
    icon: "?",
    description: "The evidence needed is missing — not counted in the readiness %.",
  },
};

/* ------------------------------------------------------------------ */
/* Evidence bundle                                                     */
/* ------------------------------------------------------------------ */

export interface BackgroundCheckEvidence {
  userId: string;
  name: string;
  hireDate: string;
  fcsrAppliedOn: string | null;
}

export interface PersonnelRecordEvidence {
  userId: string;
  name: string;
  eligibilityOnFile: boolean | null;
  trainingDocsComplete: boolean | null;
}

export interface MedAideScopeEvidence {
  userId: string;
  name: string;
  /**
   * True when the aide administers insulin or tube-feeding medications; null
   * when nobody recorded it. The verified rule (9 CSR 45-3.070(1)) does not
   * permit this for medication aides; no RN-delegation exception is tracked
   * because it was not verified against a published source.
   */
  administersInsulinOrTubeFeeds: boolean | null;
}

export interface IncidentEvidence {
  id: string;
  severity: "critical" | "standard";
  occurredOn: string;
  reportedOn: string | null;
  parentGuardianNotifiedOn: string | null;
  followupOn: string | null;
}

/** null means the input is not connected: its checks are not evaluated. */
export interface ReadinessEvidence {
  providerCertificate: {
    issuedOn: string | null;
    expiresOn: string | null;
    recertificationSubmittedOn: string | null;
  } | null;
  administrator: {
    degreeOnFile: boolean;
    ddSupervisoryYears: number;
    qmrpBackupNamed: boolean;
  } | null;
  staffSources: ReadinessSources | null;
  backgroundChecks: BackgroundCheckEvidence[] | null;
  personnelRecords: PersonnelRecordEvidence[] | null;
  medAideScope: MedAideScopeEvidence[] | null;
  incidents: IncidentEvidence[] | null;
  correctiveActions: CorrectiveAction[];
  /** Survey exit date when a plan of correction is in flight (else null). */
  pocSurveyExitOn: string | null;
  pocSubmittedOn: string | null;
  pocFinalCorrectionOn: string | null;
}

/** Inputs the app stores no records for yet. */
export const UNCONNECTED_EVIDENCE = {
  providerCertificate: null,
  administrator: null,
  backgroundChecks: null,
  personnelRecords: null,
  medAideScope: null,
  incidents: null,
  pocSurveyExitOn: null,
  pocSubmittedOn: null,
  pocFinalCorrectionOn: null,
} satisfies Partial<ReadinessEvidence>;

/* ------------------------------------------------------------------ */
/* Date helpers                                                        */
/* ------------------------------------------------------------------ */

const MS_PER_DAY = 86400000;

function daysBetween(fromIso: string, toIso: string): number {
  const start = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00`);
  return Math.round((start(toIso) - start(fromIso)) / MS_PER_DAY);
}

function daysUntil(dateIso: string | null, now: Date): number | null {
  if (!dateIso) return null;
  return daysBetween(centralTodayIso(now), dateIso);
}

/**
 * The ISO date of the next business day after the given date.
 * Friday -> Monday (+3), Saturday -> Monday (+2), otherwise the next day.
 * Weekends are skipped; state holidays are not tracked.
 */
function nextBusinessDayIso(dateIso: string): string {
  const day = new Date(`${dateIso.slice(0, 10)}T12:00:00`);
  const dow = day.getDay(); // 0 = Sunday ... 6 = Saturday
  const add = dow === 5 ? 3 : dow === 6 ? 2 : 1;
  day.setDate(day.getDate() + add);
  return day.toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ */
/* Check rules                                                         */
/* ------------------------------------------------------------------ */

export type CheckRule = (
  evidence: ReadinessEvidence,
  now: Date,
  settings: ReadinessSettings,
) => { status: ReadinessItemStatus; detail: string };

const notConnected = {
  status: "unknown" as ReadinessItemStatus,
  detail: sourceStateDetail("not_connected"),
};

function staffCheck(requirementId: string): CheckRule {
  return (evidence, now, settings) =>
    evaluateStaffCheck(requirementId, evidence.staffSources, settings, centralTodayIso(now));
}

export const CHECK_RULES: Record<string, CheckRule> = {
  providerCertificateCurrent(evidence, now) {
    const cert = evidence.providerCertificate;
    if (!cert || !cert.expiresOn)
      return { status: "unknown", detail: "No provider certificate on file." };
    const remaining = daysUntil(cert.expiresOn, now) ?? -1;
    if (remaining < 0)
      return { status: "unmet", detail: `Provider certificate expired ${Math.abs(remaining)}d ago.` };
    if (remaining <= 90)
      return { status: "at-risk", detail: `Provider certificate expires in ${remaining}d — recertification should already be filed.` };
    return { status: "met", detail: `Provider certificate current through ${cert.expiresOn}.` };
  },

  recertificationFiledOnTime(evidence, now) {
    const cert = evidence.providerCertificate;
    if (!cert || !cert.expiresOn)
      return { status: "unknown", detail: "No provider certificate on file." };
    const remaining = daysUntil(cert.expiresOn, now) ?? -1;
    if (!cert.recertificationSubmittedOn) {
      if (remaining <= 60)
        return {
          status: "unmet",
          detail: `Recertification is due within ${Math.max(remaining, 0)}d and no application is on file — the 60-day filing rule is at risk.`,
        };
      return { status: "met", detail: "Recertification window not yet open." };
    }
    const filedBeforeExpiry = daysBetween(cert.recertificationSubmittedOn, cert.expiresOn);
    if (filedBeforeExpiry >= 60)
      return { status: "met", detail: `Recertification filed ${filedBeforeExpiry}d before expiry.` };
    return {
      status: "unmet",
      detail: `Recertification filed only ${filedBeforeExpiry}d before expiry — the 60-day rule was missed.`,
    };
  },

  certificationPeriodTwoYears(evidence) {
    const cert = evidence.providerCertificate;
    if (!cert?.issuedOn || !cert.expiresOn)
      return { status: "unknown", detail: "Certificate issue and expiry dates are not both on file." };
    const days = daysBetween(cert.issuedOn, cert.expiresOn);
    // Two calendar years, whether the last day is counted or not.
    if (days >= 729 && days <= 731)
      return { status: "met", detail: "The certificate spans 2 years." };
    return { status: "unmet", detail: `The certificate spans ${days} days, not 2 years.` };
  },

  abuseNeglectTrainingCurrent: staffCheck("abuse-neglect-training-annual"),

  firstAidCprCurrent: staffCheck("first-aid-cpr-biennial"),

  fcsrCheckComplete(evidence) {
    const cutoff = "2009-01-01";
    if (!evidence.backgroundChecks) return notConnected;
    const inScope = evidence.backgroundChecks.filter((row) => row.hireDate >= cutoff);
    if (inScope.length === 0)
      return { status: "unknown", detail: "No staff hired on/after 2009-01-01 on file." };
    const late = inScope.filter(
      (row) => row.fcsrAppliedOn && daysBetween(row.hireDate, row.fcsrAppliedOn) > 15,
    );
    if (late.length === 0 && inScope.some((row) => !row.fcsrAppliedOn))
      return { status: "unknown", detail: "FCSR application dates are not on file for all staff." };
    if (late.length === 0)
      return { status: "met", detail: `FCSR registration on file for all ${inScope.length} staff in scope.` };
    return {
      status: "unmet",
      detail: `${late.length} staff with late FCSR registration: ${late.map((r) => r.name).join(", ")}.`,
    };
  },

  medAideTrainingCurrent: staffCheck("med-aide-16-hour-course"),

  medAideScopeRespected(evidence) {
    // Verified rule (9 CSR 45-3.070(1)): medication aides do NOT administer
    // insulin or tube-feeding medications. Any aide who does is a violation —
    // RN delegation was NOT verified as an exception and is not considered.
    const aides = evidence.medAideScope;
    if (!aides) return notConnected;
    if (aides.length === 0)
      return { status: "unknown", detail: "No medication aide records available yet." };
    const violations = aides.filter((row) => row.administersInsulinOrTubeFeeds === true);
    if (violations.length === 0 && aides.some((row) => row.administersInsulinOrTubeFeeds === null))
      return { status: "unknown", detail: "Who administers insulin and tube feeds is not recorded for all aides." };
    if (violations.length === 0)
      return { status: "met", detail: "No medication aide administers insulin or tube-feeding medications." };
    return {
      status: "unmet",
      detail: `${violations.length} medication aide(s) administer insulin/tube feeds, which the verified rule does not permit: ${violations.map((r) => r.name).join(", ")}.`,
    };
  },

  eventReportingTimely(evidence) {
    if (!evidence.incidents) {
      const reports = evidence.staffSources?.eventReports;
      if (!reports) return notConnected;
      if (reports.state !== "ok") return { status: "unknown", detail: sourceStateDetail(reports.state) };
      return {
        status: "unknown",
        detail: `${reports.count} event report${reports.count === 1 ? "" : "s"} on file; state filing time is not recorded.`,
      };
    }
    if (evidence.incidents.length === 0)
      return { status: "unknown", detail: "No incidents on file to evaluate." };
    const late = evidence.incidents.filter((row) => {
      if (!row.reportedOn) return true;
      if (row.severity === "critical") {
        // Immediate: reported the same calendar day.
        return daysBetween(row.occurredOn, row.reportedOn) > 0;
      }
      // Next business day, computed for real: an event on Friday is due
      // Monday; a Saturday/Sunday event is due Monday. (State holidays are
      // not tracked here — confirm against the published rule when one falls
      // on a deadline.)
      return row.reportedOn > nextBusinessDayIso(row.occurredOn);
    });
    // Critical events need parent/guardian verbal notice within 24 hours —
    // a missing notice is a miss, not just a late one.
    const missingGuardianNotice = evidence.incidents.filter(
      (row) =>
        row.severity === "critical" &&
        (row.parentGuardianNotifiedOn == null ||
          daysBetween(row.occurredOn, row.parentGuardianNotifiedOn) > 1),
    );
    if (late.length === 0 && missingGuardianNotice.length === 0)
      return { status: "met", detail: `All ${evidence.incidents.length} incidents meet the reporting timelines.` };
    const parts: string[] = [];
    if (late.length > 0) parts.push(`${late.length} incident(s) filed late`);
    if (missingGuardianNotice.length > 0)
      parts.push(`${missingGuardianNotice.length} missing 24-hour guardian notice`);
    return { status: "unmet", detail: `${parts.join("; ")}.` };
  },

  planOfCorrectionOnTrack(evidence, now) {
    if (!evidence.pocSurveyExitOn)
      return { status: "unknown", detail: "No survey exit on file — no plan of correction in flight." };
    const sinceExit = daysBetween(evidence.pocSurveyExitOn, centralTodayIso(now));
    if (evidence.pocFinalCorrectionOn)
      return { status: "met", detail: `Final correction recorded ${evidence.pocFinalCorrectionOn}.` };
    if (sinceExit > 180)
      return { status: "unmet", detail: `Final correction is ${sinceExit - 180}d past the 180-day window.` };
    if (!evidence.pocSubmittedOn && sinceExit > 60)
      return { status: "unmet", detail: "No acceptable plan of correction within 60 days of notice." };
    if (sinceExit > 150)
      return { status: "at-risk", detail: `Final correction due within ${180 - sinceExit}d of the 180-day window.` };
    return { status: "met", detail: `Plan of correction on track (${sinceExit}d since exit).` };
  },

  hipaaTrainingCurrent: staffCheck("hipaa-training-annual"),

  eventReportingTrainingCurrent: staffCheck("event-reporting-training"),

  administratorQualified(evidence) {
    const admin = evidence.administrator;
    if (!admin) return { status: "unknown", detail: "No administrator record on file." };
    const problems: string[] = [];
    if (!admin.degreeOnFile) problems.push("bachelor's degree not on file");
    if (admin.ddSupervisoryYears < 1) problems.push("1 year DD supervisory experience not documented");
    if (!admin.qmrpBackupNamed) problems.push("no QMRP backup designated");
    if (problems.length === 0)
      return { status: "met", detail: "Administrator credentials and QMRP backup on file." };
    return { status: "unmet", detail: `Administrator qualifications incomplete: ${problems.join("; ")}.` };
  },

  personnelRecordsComplete(evidence) {
    const rows = evidence.personnelRecords;
    if (!rows) return notConnected;
    if (rows.length === 0) return { status: "unknown", detail: "No personnel records available yet." };
    const bad = rows.filter((row) => row.eligibilityOnFile === false || row.trainingDocsComplete === false);
    if (bad.length > 0)
      return { status: "unmet", detail: `Personnel records incomplete for ${bad.map((row) => row.name).join(", ")}.` };
    if (rows.some((row) => row.eligibilityOnFile === null || row.trainingDocsComplete === null))
      return { status: "unknown", detail: "Personnel records are not recorded for all staff." };
    return { status: "met", detail: `All ${rows.length} personnel records complete.` };
  },

  correctiveActionsOnTrack(evidence, now) {
    const open = evidence.correctiveActions.filter(
      (action) => deriveCorrectiveActionStatus(action, now) !== "resolved",
    );
    if (evidence.correctiveActions.length === 0) {
      // Conservative: an empty store means no tracking data was ever
      // recorded — unverified, not compliant.
      return { status: "unknown", detail: "No corrective actions recorded yet." };
    }
    if (open.length === 0)
      return { status: "met", detail: "No open corrective actions. Monitoring plans are not checked." };
    const overdue = open.filter(
      (action) => deriveCorrectiveActionStatus(action, now) === "overdue",
    );
    const unowned = open.filter((action) => !action.assignedToUserId);
    const undated = open.filter((action) => !action.dueOn);
    if (overdue.length === 0 && unowned.length === 0 && undated.length === 0)
      return { status: "met", detail: `All ${open.length} corrective actions owned and on schedule. Monitoring plans are not checked.` };
    const parts: string[] = [];
    if (overdue.length > 0) parts.push(`${overdue.length} overdue`);
    if (unowned.length > 0) parts.push(`${unowned.length} with no owner`);
    if (undated.length > 0) parts.push(`${undated.length} with no due date`);
    return { status: "unmet", detail: `${open.length} open corrective actions: ${parts.join(", ")}.` };
  },

  incidentReportsTimely(evidence, now, settings) {
    // Same timelines as eventReportingTimely, scoped to the filing log.
    return CHECK_RULES.eventReportingTimely(evidence, now, settings);
  },
};

/* ------------------------------------------------------------------ */
/* Evaluation                                                          */
/* ------------------------------------------------------------------ */

export interface ReadinessItemResult {
  requirement: DmhRequirement;
  status: ReadinessItemStatus;
  detail: string;
}

export function evaluateReadiness(
  evidence: ReadinessEvidence,
  requirements: DmhRequirement[] = DMH_REQUIREMENTS,
  now: Date = new Date(),
  settings: ReadinessSettings = DEFAULT_READINESS_SETTINGS,
): ReadinessItemResult[] {
  return requirements.map((requirement) => {
    const rule = CHECK_RULES[requirement.checkRule];
    if (!rule) {
      return {
        requirement,
        status: "unknown" as ReadinessItemStatus,
        detail: `No check rule "${requirement.checkRule}" is implemented yet.`,
      };
    }
    try {
      const { status, detail } = rule(evidence, now, settings);
      return { requirement, status, detail };
    } catch {
      return {
        requirement,
        status: "unknown" as ReadinessItemStatus,
        detail: "Evidence could not be evaluated.",
      };
    }
  });
}

export interface ReadinessSummary {
  /** Met / evaluated, or null while coverage is below the agency's threshold. */
  percent: number | null;
  evaluated: number;
  total: number;
  coveragePercent: number;
}

/** Score plus how much of the checklist the evidence could answer. */
export function readinessSummary(
  results: ReadinessItemResult[],
  coverageThresholdPercent: number,
): ReadinessSummary {
  const counts = readinessCounts(results);
  const total = results.length;
  const evaluated = total - counts.unknown;
  const enough = evaluated > 0 && (evaluated / total) * 100 >= coverageThresholdPercent;
  return {
    percent: enough ? Math.round((100 * counts.met) / evaluated) : null,
    evaluated,
    total,
    coveragePercent: total === 0 ? 0 : Math.round((100 * evaluated) / total),
  };
}

export function readinessCounts(
  results: ReadinessItemResult[],
): Record<ReadinessItemStatus, number> {
  const counts: Record<ReadinessItemStatus, number> = {
    met: 0,
    "at-risk": 0,
    unmet: 0,
    unknown: 0,
  };
  for (const row of results) counts[row.status] += 1;
  return counts;
}

/** Grouped results for the checklist UI, in category order. */
export function readinessByCategory(
  results: ReadinessItemResult[],
): Array<{ key: string; label: string; items: ReadinessItemResult[] }> {
  return dmhRequirementsByCategory().map((group) => ({
    key: group.key,
    label: group.label,
    items: results.filter((row) => row.requirement.category === group.key),
  }));
}
