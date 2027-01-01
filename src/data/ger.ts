/**
 * Event reports (GER) — a structured record of something significant that
 * happened to or around an Individual: a fall, an injury, a hospital visit,
 * a behavior incident, and so on. Reports move draft -> submitted ->
 * approved (or returned for corrections), and every submitted report then
 * carries a follow-up lifecycle — unaddressed -> in progress -> resolved —
 * owned by a named manager with a due date, so nothing significant is filed
 * and forgotten.
 *
 * Pure domain module: types, validation, permission gates, lifecycle and
 * notification-target helpers, and DB row mappers. The API layers
 * (localApi / hostedApi) persist through these helpers so local and hosted
 * behavior cannot drift.
 *
 * Wording rules: "Individual/Individuals" only. Severity is always shown as
 * a text label, never by color alone.
 */

import { agencyClockTime } from "./agencyClock";
import { formatClock } from "./appointments";
import { canAccessSite } from "./dashboard";
import { gerKeptDetails, gerUnanswered, type GerTypeDetails } from "./gerTypeQuestions";
import { centralTodayIso } from "./menuRecords";
import type { EventDeadlineRules, EventSeverityKey } from "./rules";
import type { SessionUser } from "./types";

export const GER_EVENT_TYPES = [
  "Fall",
  "Injury",
  "Illness",
  "ER/Hospital visit",
  "Behavior incident",
  "Medication issue",
  "Elopement/Wandering",
  "Property damage",
  "Other",
] as const;
export type GerEventType = (typeof GER_EVENT_TYPES)[number];

export const GER_SEVERITIES = ["Low", "Moderate", "High", "Critical"] as const;
export type GerSeverity = (typeof GER_SEVERITIES)[number];

export type GerStatus = "draft" | "submitted" | "approved" | "returned";

/** Stored follow-up lifecycle. "Overdue" is derived from the due date. */
export type GerResolutionStatus = "unaddressed" | "in_progress" | "resolved";
export type GerResolutionDisplay =
  | GerResolutionStatus
  | "overdue";

export interface GerNotificationMade {
  /** Who was notified, e.g. "Guardian", "Physician", "Program manager". */
  party: string;
  /** Name of the person notified. */
  name: string;
  /** When they were notified (free text time or ISO). */
  atTime: string;
}

export interface GerReport {
  id: string;
  agencyId: string;
  siteId: string;
  individualId: string;
  /** Other Individuals involved in the same event, if any. */
  linkedIndividualIds: string[];
  eventDate: string;
  eventTime: string;
  location: string;
  eventType: GerEventType;
  severity: GerSeverity;
  description: string;
  immediateActions: string;
  notificationsMade: GerNotificationMade[];
  witnesses: string;
  /** T836: answers to the event type's own questions. */
  typeDetails?: GerTypeDetails;
  reporterName: string;
  reporterSignature: string;
  reporterDate: string;
  status: GerStatus;
  reviewNote: string;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  // Follow-up / resolution lifecycle.
  resolutionStatus: GerResolutionStatus;
  investigationRequired: boolean;
  investigationNotes: string;
  assignedManagerUserId: string | null;
  resolutionDueOn: string | null;
  closureNote: string;
  resolvedByUserId: string | null;
  resolvedAt: string | null;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  // Deadline clocks, stamped once at first submission from the agency's
  // settings. Reports submitted before the clocks existed have none.
  submittedAt?: string | null;
  approveDueAt?: string | null;
  followUpDueAt?: string | null;
  closeDueAt?: string | null;
  followUpStartedAt?: string | null;
}

export interface GerReportDraft {
  siteId: string;
  individualId: string;
  linkedIndividualIds?: string[];
  eventDate: string;
  eventTime: string;
  location: string;
  eventType: GerEventType;
  severity: GerSeverity;
  description: string;
  immediateActions: string;
  notificationsMade?: GerNotificationMade[];
  witnesses?: string;
  typeDetails?: GerTypeDetails;
  reporterName: string;
  reporterSignature: string;
  reporterDate: string;
}

export interface GerResolutionPatch {
  resolutionStatus?: GerResolutionStatus;
  investigationRequired?: boolean;
  investigationNotes?: string;
  assignedManagerUserId?: string | null;
  resolutionDueOn?: string | null;
  closureNote?: string;
}

// ───────────────────────────── Permission gates ─────────────────────────────

/** DSP/HM/PM/nurse (and admins) may file reports. Auditors and HR may not. */
export function canCreateGerReport(roleKey: string | null | undefined): boolean {
  return (
    roleKey === "dsp" ||
    roleKey === "house_manager" ||
    roleKey === "program_manager" ||
    roleKey === "nurse" ||
    roleKey === "administrator"
  );
}

/** HM/PM/nurse review submitted reports. DSPs and auditors do not. */
export function canReviewGerReport(roleKey: string | null | undefined): boolean {
  return (
    roleKey === "house_manager" ||
    roleKey === "program_manager" ||
    roleKey === "nurse" ||
    roleKey === "administrator"
  );
}

/** HM/PM/nurse work a report's follow-up to resolution. */
export function canResolveGerReport(roleKey: string | null | undefined): boolean {
  return canReviewGerReport(roleKey);
}

/**
 * Who may open the Reporting tab and read reports: anyone who can work with
 * Individuals at a site, plus auditors — auditors see everything, read-only
 * (Joshua, 2026-09-19). HR is excluded (HR holds no clinical permissions).
 * Opening the tab is not the same as reading everything in it — see
 * canReadGerReport for the per-report read scope.
 */
export function canViewGerReports(session: SessionUser | null): boolean {
  if (!session) return false;
  if (session.permissions["individuals.view"] !== true) return false;
  return session.roleKey !== "hr";
}

/**
 * Roles that read every event report in their scope — the house-wide list
 * and full records: house manager and above, nurses (they sit in the review
 * chain and cover the agency's homes clinically), and auditors (read
 * everything, read-only). This is the same set the Overview dashboard has
 * always limited its event-report rows to (canSeeGerDashboardRows).
 */
export function canReadAllGerReports(session: SessionUser | null): boolean {
  if (!session) return false;
  if (session.platformAdmin) return true;
  return (
    session.roleKey === "house_manager" ||
    session.roleKey === "program_manager" ||
    session.roleKey === "administrator" ||
    session.roleKey === "nurse" ||
    session.roleKey === "auditor" ||
    // An agency can grant review or follow-up to another role; nobody can
    // review a report they cannot open.
    (session.roleKey !== "hr" &&
      (session.permissions["ger.review"] === true || session.permissions["ger.resolve"] === true))
  );
}

/**
 * Whether listGerReports gives this session EVERY event report at a home.
 * That read answers with an empty or shortened list instead of failing: when
 * the reader may not view Individuals, when the home is outside their own
 * site (a house manager covering a second house), and for a reporter-only
 * seat. Ask this before printing "none"; when it is false, the list is unread.
 */
export function canReadWholeGerListAt(session: SessionUser | null, siteId: string): boolean {
  if (!session || !canViewGerReports(session) || !canReadAllGerReports(session)) return false;
  return canAccessSite(session, siteId) || session.roleKey === "nurse";
}

/**
 * Whether this session may read one report. Manager-level roles and
 * auditors read in scope; everyone else — a DSP — is REPORTER-ONLY: they
 * read the reports they authored (list and full record) and no one else's
 * (fix-lane decision, 2026-12-06). Both API layers and the ger_reports
 * SELECT policy enforce this same rule, so no surface — site Reporting
 * tab, mobile log, or a direct database query — can hand a DSP a
 * house-mate's report.
 */
export function canReadGerReport(
  report: Pick<GerReport, "createdByUserId">,
  session: SessionUser,
): boolean {
  return (
    canReadAllGerReports(session) || report.createdByUserId === session.userId
  );
}

// ───────────────────────────── Validation ─────────────────────────────

/**
 * Where the report's Individuals actually live, resolved by the API layer
 * (server-side in hosted mode). A report must be filed under the home its
 * Individual lives at — otherwise the chart, the dashboard, and the alert
 * fan-out disagree about which home's managers own the follow-up.
 */
export interface GerDraftSiteContext {
  /** The home the primary Individual lives at; null when not found. */
  individualSiteId: string | null;
  /** Home per linked Individual id; null when not found. */
  linkedSiteIds?: Record<string, string | null>;
}

export function validateGerDraft(
  draft: GerReportDraft,
  siteContext?: GerDraftSiteContext,
): string[] {
  const errors: string[] = [];
  if (!draft.individualId) errors.push("Choose the Individual this report is about.");
  if (siteContext) {
    if (draft.individualId && siteContext.individualSiteId === null) {
      errors.push("The Individual on this report could not be found.");
    } else if (
      draft.individualId &&
      siteContext.individualSiteId !== draft.siteId
    ) {
      errors.push(
        "This report must be filed under the home its Individual lives at.",
      );
    }
    for (const linkedId of draft.linkedIndividualIds ?? []) {
      const linkedSite = siteContext.linkedSiteIds?.[linkedId];
      if (linkedSite === null || linkedSite === undefined) {
        errors.push("A linked Individual on this report could not be found.");
      } else if (linkedSite !== draft.siteId) {
        errors.push(
          "A linked Individual must live at the same home as this report.",
        );
      }
    }
  }
  if (!draft.eventDate) errors.push("The event date is required.");
  if (!draft.eventType || !GER_EVENT_TYPES.includes(draft.eventType)) {
    errors.push("Choose an event type.");
  }
  if (!draft.severity || !GER_SEVERITIES.includes(draft.severity)) {
    errors.push("Choose a severity.");
  }
  if (!draft.description?.trim()) errors.push("Describe what happened.");
  if (!draft.reporterName?.trim()) errors.push("The reporting staff name is required.");
  if (!draft.reporterSignature?.trim()) {
    errors.push("The reporting staff member must sign the report.");
  }
  if (!draft.reporterDate) errors.push("The report date is required.");
  return errors;
}

/** What stops a report being submitted: the draft rules, then its type's questions. */
export function gerSubmitErrors(report: GerReportDraft): string[] {
  const errors = validateGerDraft(report);
  const blank = gerUnanswered(report.eventType, report.typeDetails);
  if (blank.length > 0) errors.push(`Answer before submitting: ${blank.map((ask) => ask.label).join(" ")}`);
  return errors;
}

/** A resolution may be closed only with a closure note. */
export function validateGerResolution(
  patch: GerResolutionPatch,
  current: Pick<GerReport, "resolutionStatus">,
): string[] {
  const errors: string[] = [];
  const next = patch.resolutionStatus ?? current.resolutionStatus;
  if (next === "resolved" && !(patch.closureNote ?? "").trim()) {
    errors.push("Add a closure note before marking this report resolved.");
  }
  if (
    patch.resolutionDueOn != null &&
    patch.resolutionDueOn !== "" &&
    !/^\d{4}-\d{2}-\d{2}$/.test(patch.resolutionDueOn)
  ) {
    errors.push("The follow-up due date must be a calendar date (YYYY-MM-DD).");
  }
  return errors;
}

// ───────────────────────────── Lifecycle ─────────────────────────────

/** Drafts and returned reports may be edited by their author or a reviewer. */
export function canEditGerReportBody(
  report: Pick<GerReport, "status" | "createdByUserId">,
  session: SessionUser,
): boolean {
  if (report.status === "approved") return false;
  if (report.status === "submitted") return false;
  return (
    report.createdByUserId === session.userId ||
    canReviewGerReport(session.roleKey)
  );
}

/** Only submitted reports can be decided, and only by a reviewer. */
export function canDecideGerReport(
  report: Pick<GerReport, "status">,
  session: SessionUser,
): boolean {
  return report.status === "submitted" && canReviewGerReport(session.roleKey);
}

/**
 * Whoever reported an event cannot approve or close it, whatever their role.
 * They can still take it back to correct it, and work the follow-up. The
 * database refuses the same (private.ger_reports_separation_guard).
 */
export function isGerReporter(
  report: Pick<GerReport, "createdByUserId">,
  session: Pick<SessionUser, "userId">,
): boolean {
  return report.createdByUserId === session.userId;
}

export const GER_OWN_REPORT = {
  approve: "You reported this event, so someone else has to approve it.",
  close: "You reported this event, so someone else has to close it.",
} as const;

/** What a Critical report must say before it is approved. "None" is an answer. */
export function gerMissingDetails(
  report: Pick<GerReport, "severity" | "immediateActions" | "witnesses">,
): string[] {
  if (report.severity !== "Critical") return [];
  return [
    ...(report.immediateActions.trim() ? [] : ["immediate actions"]),
    ...(report.witnesses.trim() ? [] : ["witnesses"]),
  ];
}

/** Why this decision is refused, or null. */
export function gerDecisionRefusal(
  report: Pick<GerReport, "createdByUserId" | "severity" | "immediateActions" | "witnesses">,
  session: Pick<SessionUser, "userId">,
  decision: "approved" | "returned",
  note: string,
): string | null {
  if (decision !== "approved") return null;
  if (isGerReporter(report, session)) return GER_OWN_REPORT.approve;
  const missing = gerMissingDetails(report);
  return missing.length > 0 && !note.trim()
    ? `This Critical report is incomplete: ${missing.join(" and ")} are missing. Return it, or say in the review note why it can be approved.`
    : null;
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const start = (iso: string) => Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
  return Math.round((start(toIso) - start(fromIso)) / 86400000);
}

// ───────────────────────────── Deadlines ─────────────────────────────

export type GerDeadlineKind = "approve" | "followUp" | "close";
export interface GerDeadlineView {
  kind: GerDeadlineKind;
  label: string;
  dueAt: string;
  /** met = done in time; late = done after; overdue = not done and past due. */
  state: "met" | "late" | "due" | "overdue";
}

type GerClockFields = Pick<
  GerReport,
  | "status" | "resolutionStatus" | "reviewedAt" | "resolvedAt"
  | "approveDueAt" | "followUpDueAt" | "closeDueAt" | "followUpStartedAt"
>;
type GerFollowUpFields = Pick<GerReport, "resolutionStatus" | "resolutionDueOn" | "status"> &
  Partial<GerClockFields>;

const GER_DEADLINE_LABELS: Record<GerDeadlineKind, string> = {
  approve: "Approval",
  followUp: "Follow-up",
  close: "Closing",
};

/** "Dec 4, 8:40 AM", on the agency's own clock; any zone but Central is named. */
export function formatGerDue(iso: string, agencyTimezone?: string | null): string {
  return agencyClockTime(iso, agencyTimezone);
}

/** "9:15 AM" for the stored "09:15", the way due times read. Anything else is shown as written. */
export function gerEventTime(eventTime: string): string {
  return /^\d{1,2}:\d{2}$/.test(eventTime) ? formatClock(eventTime) : eventTime;
}

/** The three clocks for a submitted report. Mirrors the database trigger. */
export function gerDeadlineStamps(
  severity: GerSeverity,
  submittedAt: string,
  rules: EventDeadlineRules,
): Pick<GerReport, "submittedAt" | "approveDueAt" | "followUpDueAt" | "closeDueAt"> {
  const rule = rules[severity.toLowerCase() as EventSeverityKey];
  const after = (hours: number) =>
    new Date(Date.parse(submittedAt) + hours * 3_600_000).toISOString();
  return {
    submittedAt,
    approveDueAt: after(rule.approveHours),
    followUpDueAt: after(rule.followUpHours),
    closeDueAt: after(rule.closeDays * 24),
  };
}

export function gerDeadlines(report: Partial<GerClockFields>, now: Date = new Date()): GerDeadlineView[] {
  const clocks: Array<[GerDeadlineKind, string | null | undefined, boolean, string | null | undefined]> = [
    ["approve", report.approveDueAt, report.status === "approved", report.reviewedAt],
    ["followUp", report.followUpDueAt, report.resolutionStatus !== "unaddressed", report.followUpStartedAt ?? report.resolvedAt],
    ["close", report.closeDueAt, report.resolutionStatus === "resolved", report.resolvedAt],
  ];
  return clocks.flatMap(([kind, dueAt, done, doneAt]) => {
    if (!dueAt) return [];
    const due = Date.parse(dueAt);
    const state = done
      ? doneAt && Date.parse(doneAt) > due ? "late" : "met"
      : now.getTime() > due ? "overdue" : "due";
    return [{ kind, label: GER_DEADLINE_LABELS[kind], dueAt, state } as GerDeadlineView];
  });
}

export const GER_DEADLINE_STATE: Record<GerDeadlineView["state"], string> = {
  met: "done on time",
  late: "done late",
  due: "not due yet",
  overdue: "overdue",
};

/** What is late: the clocks, or the follow-up date a manager picked. */
export function gerOverdueKinds(
  report: GerFollowUpFields,
  now: Date = new Date(),
): GerDeadlineKind[] {
  const late = new Set(gerDeadlines(report, now).filter((d) => d.state === "overdue").map((d) => d.kind));
  if (
    (report.status === "submitted" || report.status === "approved") &&
    report.resolutionStatus !== "resolved" &&
    report.resolutionDueOn &&
    report.resolutionDueOn < centralTodayIso(now)
  ) late.add("followUp");
  return (["approve", "followUp", "close"] as const).filter((kind) => late.has(kind));
}

/** "approval, closing" */
export function gerDeadlineNames(kinds: readonly GerDeadlineKind[]): string {
  return kinds.map((kind) => GER_DEADLINE_LABELS[kind]).join(", ").toLowerCase();
}

/** " · Overdue: approval, closing" for a list row, or nothing. */
export function gerOverdueText(
  report: GerFollowUpFields,
  now: Date = new Date(),
  kinds: GerDeadlineKind[] = ["approve", "followUp", "close"],
): string {
  const late = gerOverdueKinds(report, now).filter((kind) => kinds.includes(kind));
  return late.length === 0 ? "" : ` · Overdue: ${gerDeadlineNames(late)}`;
}

/** Display status for the follow-up lifecycle at `now`. */
export function deriveGerResolutionDisplay(
  report: GerFollowUpFields,
  now: Date = new Date(),
): GerResolutionDisplay {
  if (report.status === "draft" || report.status === "returned") return "unaddressed";
  if (report.resolutionStatus === "resolved") return "resolved";
  if (gerDeadlines(report, now).some((d) => d.kind !== "approve" && d.state === "overdue")) {
    return "overdue";
  }
  if (report.resolutionDueOn) {
    const today = centralTodayIso(now);
    if (daysBetweenIso(today, report.resolutionDueOn) < 0) return "overdue";
  }
  return report.resolutionStatus;
}

/** Follow-up still needs a manager's attention. */
export function gerNeedsFollowUp(
  report: GerFollowUpFields,
  now: Date = new Date(),
): boolean {
  if (report.status !== "submitted" && report.status !== "approved") return false;
  return deriveGerResolutionDisplay(report, now) !== "resolved";
}

/**
 * T849: the one work queue a report sits in, by what it needs next: a decision
 * while it is submitted, then its follow-up once approved. A submitted report
 * also needs follow-up, so lists and counts that asked both questions showed
 * it twice.
 */
export function gerQueue(report: GerFollowUpFields, now: Date = new Date()): "review" | "followUp" | null {
  if (report.status === "submitted") return "review";
  return gerNeedsFollowUp(report, now) ? "followUp" : null;
}

/** One home's reports, or (T690) only one Individual's, in a range of event dates. */
export interface GerReportFilter {
  siteId: string;
  /** Reports about this Individual, or that name them as also involved. */
  individualId?: string;
  /** YYYY-MM-DD, both ends included. */
  from?: string;
  to?: string;
}

/**
 * Every sent-in report about one Individual, wherever it was filed, or an
 * error. A report keeps the home it was filed at when the Individual moves, so
 * a list read at one home can miss some. `homesLeft` are the homes moved out of
 * since the first day asked for: the database hides a report there that only
 * names this Individual as also involved, so the move itself has to be asked
 * about. When any of these homes is outside the reader's own list, nothing is
 * handed over and nothing may be called "none".
 */
export function wholeGerListAbout(
  session: SessionUser,
  currentSiteId: string,
  homesLeft: readonly (string | null)[],
  rows: GerReport[],
): GerReport[] {
  const sentIn = rows.filter((row) => row.status === "submitted" || row.status === "approved");
  const homes = [currentSiteId, ...homesLeft, ...sentIn.map((row) => row.siteId)];
  // A home since deleted has no id; only agency-wide readers and nurses pass for it.
  if (!homes.every((siteId) => canReadWholeGerListAt(session, siteId ?? ""))) {
    throw new Error("Some event reports about this Individual are outside your access.");
  }
  return sortGerReports(sentIn);
}

/** Anything overdue first, then unaddressed, then in progress; newest events first. */
export function sortGerReports<T extends GerReport>(reports: T[], now: Date = new Date()): T[] {
  const rank: Record<GerResolutionDisplay, number> = {
    overdue: 0,
    unaddressed: 1,
    in_progress: 2,
    resolved: 3,
  };
  const rankOf = (report: T) =>
    gerOverdueKinds(report, now).length > 0 ? 0 : rank[deriveGerResolutionDisplay(report, now)];
  return [...reports].sort((a, b) => {
    const r = rankOf(a) - rankOf(b);
    if (r !== 0) return r;
    return a.eventDate < b.eventDate ? 1 : a.eventDate > b.eventDate ? -1 : 0;
  });
}

// ───────────────────────────── Notifications ─────────────────────────────

export interface GerSubmitNotificationTarget {
  /** Direct user id for the home's house manager; null for role broadcasts. */
  userId: string | null;
  roleKey: "program_manager" | "nurse" | null;
  dedupeKey: string;
}

/** Every submitted report alerts (all severities). */
export function gerEscalationSeverity(severity: GerSeverity): boolean {
  return severity === "High" || severity === "Critical";
}

/**
 * Notification targets when a report is submitted: the home's house manager
 * directly, plus program-manager and nurse role broadcasts. Deduped per
 * report + target so a resubmission never double-alerts the same target.
 */
export function gerSubmitNotificationTargets(input: {
  gerId: string;
  houseManagerUserIds: string[];
}): GerSubmitNotificationTarget[] {
  const targets: GerSubmitNotificationTarget[] = [];
  for (const userId of [...new Set(input.houseManagerUserIds)]) {
    targets.push({
      userId,
      roleKey: null,
      dedupeKey: `incident.followup:ger:${input.gerId}:hm:${userId}`,
    });
  }
  targets.push({
    userId: null,
    roleKey: "program_manager",
    dedupeKey: `incident.followup:ger:${input.gerId}:role:program_manager`,
  });
  targets.push({
    userId: null,
    roleKey: "nurse",
    dedupeKey: `incident.followup:ger:${input.gerId}:role:nurse`,
  });
  return targets;
}

// ───────────────────────────── DB row mapping ─────────────────────────────

export function buildGerReportRow(input: {
  agencyId: string;
  createdByUserId: string;
  draft: GerReportDraft;
  status: GerStatus;
}): Record<string, unknown> {
  const d = input.draft;
  const typeDetails = gerKeptDetails(d.eventType, d.typeDetails);
  return {
    // Named only when there is something to keep, so other types save as before.
    ...(Object.keys(typeDetails).length > 0 ? { type_details: typeDetails } : {}),
    agency_id: input.agencyId,
    site_id: d.siteId,
    individual_id: d.individualId,
    linked_individual_ids: d.linkedIndividualIds ?? [],
    event_date: d.eventDate,
    event_time: d.eventTime,
    location: d.location ?? "",
    event_type: d.eventType,
    severity: d.severity,
    description: d.description.trim(),
    immediate_actions: d.immediateActions ?? "",
    notifications_made: d.notificationsMade ?? [],
    witnesses: d.witnesses ?? "",
    reporter_name: d.reporterName.trim(),
    reporter_signature: d.reporterSignature.trim(),
    reporter_date: d.reporterDate,
    status: input.status,
    created_by_user_id: input.createdByUserId,
  };
}

export function gerReportFromRow(row: Record<string, unknown>): GerReport {
  const status = row.status as string;
  const resolution = row.resolution_status as string;
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    siteId: row.site_id as string,
    individualId: row.individual_id as string,
    linkedIndividualIds: (row.linked_individual_ids as string[] | null) ?? [],
    eventDate: row.event_date as string,
    eventTime: (row.event_time as string | null) ?? "",
    location: (row.location as string | null) ?? "",
    eventType: (row.event_type as GerEventType) ?? "Other",
    severity: (row.severity as GerSeverity) ?? "Moderate",
    description: (row.description as string | null) ?? "",
    immediateActions: (row.immediate_actions as string | null) ?? "",
    notificationsMade: (row.notifications_made as GerNotificationMade[] | null) ?? [],
    witnesses: (row.witnesses as string | null) ?? "",
    typeDetails: (row.type_details as GerTypeDetails | null | undefined) ?? {},
    reporterName: (row.reporter_name as string | null) ?? "",
    reporterSignature: (row.reporter_signature as string | null) ?? "",
    reporterDate: (row.reporter_date as string | null) ?? "",
    status:
      status === "submitted" || status === "approved" || status === "returned"
        ? status
        : "draft",
    reviewNote: (row.review_note as string | null) ?? "",
    reviewedByUserId: (row.reviewed_by_user_id as string | null) ?? null,
    reviewedAt: (row.reviewed_at as string | null) ?? null,
    resolutionStatus:
      resolution === "in_progress" || resolution === "resolved"
        ? resolution
        : "unaddressed",
    investigationRequired: row.investigation_required === true,
    investigationNotes: (row.investigation_notes as string | null) ?? "",
    assignedManagerUserId: (row.assigned_manager_user_id as string | null) ?? null,
    resolutionDueOn: (row.resolution_due_on as string | null) ?? null,
    closureNote: (row.closure_note as string | null) ?? "",
    resolvedByUserId: (row.resolved_by_user_id as string | null) ?? null,
    resolvedAt: (row.resolved_at as string | null) ?? null,
    createdByUserId: row.created_by_user_id as string,
    createdAt: row.created_at as string,
    updatedAt: (row.updated_at as string | null) ?? (row.created_at as string),
    submittedAt: (row.submitted_at as string | null) ?? null,
    approveDueAt: (row.approve_due_at as string | null) ?? null,
    followUpDueAt: (row.follow_up_due_at as string | null) ?? null,
    closeDueAt: (row.close_due_at as string | null) ?? null,
    followUpStartedAt: (row.follow_up_started_at as string | null) ?? null,
  };
}
