/**
 * In-home training sheets — one per staff member per program site.
 *
 * The training engine already stores every line (training_requirements),
 * its sign-off (training_signoffs) and the sheet's staff + House Manager
 * signatures (training_countersignatures). This module is the ONE place that
 * turns those records (plus logged sessions, returns and frozen records) into:
 *
 *   - the staff training profile (shared by LocalApi and HostedApi, so the
 *     two can never disagree on hours or clearance),
 *   - a per-site sheet summary (status, progress, hours, individualized
 *     columns, site-specific readiness) used by every surface — the staff
 *     checklist, the site's Training & Readiness tab, the Employee Hub, HR,
 *     the Smart Action Center and Audit Me,
 *   - the frozen snapshot written when the House Manager approves a sheet.
 *
 * Chart checklists: the in-home checklist an Individual's chart shows in
 * "Assigned staff" lives in training_checklists (one per staff member per
 * Individual). The profile READS those same rows (chartChecklists) so a
 * checklist signed on the chart shows on the staff member's profile and
 * opens that home's sheet — one source of truth, no copy that can drift.
 * They are display evidence only: the in-ratio clearance gate below stays
 * on the engine records, exactly as private.med_admin_cleared evaluates it.
 *
 * Pure: no I/O, no clock except an injectable `today`.
 */
import { centralTodayIso } from "../../data/menuRecords";
import type { TrainingChecklist } from "../../data/chart";
import type {
  ChartTrainingChecklistView,
  StaffTrainingProfile,
  TrainingCountersignature,
  TrainingCourseCompletion,
  TrainingHourRules,
  TrainingHoursWaiver,
  TrainingRequirementView,
  TrainingSectionNumber,
  TrainingSession,
  TrainingSheetRecord,
  TrainingSheetReturn,
  TrainingSheetSnapshot,
  TrainingSignoff,
} from "../../data/types";
import {
  DEFAULT_TRAINING_HOUR_RULES,
  activeHoursWaiver,
  evaluateInRatioGate,
  hourShortfallReasons,
  hoursWaiverSuffix,
  sumHours,
} from "./gate";
import { IN_HOME_SECTIONS, hourRuleText } from "./inHomeTemplate";
import { TRAINING_TOPIC_BY_ID } from "./topics";
import { completionHours } from "./courseCatalog";

/* ------------------------------------------------------------------ */
/* Shared profile computation                                          */
/* ------------------------------------------------------------------ */

export interface ProfileInputs {
  userId: string;
  fullName: string;
  requirements: TrainingRequirementView[];
  countersignatures: TrainingCountersignature[];
  siteNameById: Map<string, string>;
  individualNames: { id: string; fullName: string }[];
  sessions?: TrainingSession[];
  returns?: TrainingSheetReturn[];
  records?: TrainingSheetRecord[];
  hourRules?: TrainingHourRules;
  /** The staff member's chart checklists (see chartChecklistViews). */
  chartChecklists?: ChartTrainingChecklistView[];
  /** D41: every hours waiver recorded for this staff member. */
  hoursWaivers?: TrainingHoursWaiver[];
  /** T269: catalog course completions (voided ones are kept, not counted). */
  courseCompletions?: TrainingCourseCompletion[];
  /** The Central day the gate is judged on (injectable for tests). */
  today?: string;
}

/**
 * Map chart checklist rows (training_checklists) to the profile's view. The
 * Individual lookup supplies the name and home; a row whose Individual the
 * reader cannot see keeps a null site (it still counts on the profile).
 */
export function chartChecklistViews(
  checklists: readonly TrainingChecklist[],
  individuals: ReadonlyMap<string, { fullName: string; siteId: string | null }>,
): ChartTrainingChecklistView[] {
  return checklists.map((row) => {
    const person = individuals.get(row.individualId);
    return {
      id: row.id,
      individualId: row.individualId,
      individualName: person?.fullName ?? "Individual",
      siteId: person?.siteId ?? null,
      lines: (row.items ?? []).map((line) => ({
        id: line.id,
        title: line.title,
        initialedAt: line.initialedAt ?? null,
      })),
      staffSignedAt: row.staffSignedAt ?? null,
      staffSignatureName: row.staffSignatureName ?? null,
      hmSignedAt: row.hmSignedAt ?? null,
      hmSignatureName: row.hmSignatureName ?? null,
    };
  });
}

/** Checked-off items across chart checklists. */
export function chartChecklistProgress(checklists: readonly ChartTrainingChecklistView[] | undefined): {
  total: number;
  done: number;
} {
  let total = 0;
  let done = 0;
  for (const row of checklists ?? []) {
    total += row.lines.length;
    done += row.lines.filter((line) => line.initialedAt).length;
  }
  return { total, done };
}

/** Every site a profile touches: engine lines first, then chart checklist homes. */
function profileSiteIds(
  requirements: readonly TrainingRequirementView[],
  chartChecklists: readonly ChartTrainingChecklistView[] | undefined,
): string[] {
  return [
    ...new Set([
      ...(requirements.map((row) => row.siteId).filter(Boolean) as string[]),
      ...((chartChecklists ?? []).map((row) => row.siteId).filter(Boolean) as string[]),
    ]),
  ];
}

/** Agency (Central) calendar day of an ISO timestamp. */
function centralDayOf(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso.slice(0, 10) : centralTodayIso(parsed);
}

/** Sessions that still count (voided ones stay for audit only). */
export function activeSessions(sessions: readonly TrainingSession[] | undefined): TrainingSession[] {
  return (sessions ?? []).filter((row) => !row.voidedAt);
}

export function sessionHours(sessions: readonly TrainingSession[] | undefined): {
  hoursTotal: number;
  hoursWithHm: number;
} {
  let hoursTotal = 0;
  let hoursWithHm = 0;
  for (const row of activeSessions(sessions)) {
    hoursTotal += Math.max(0, row.hours);
    hoursWithHm += Math.max(0, Math.min(row.hoursWithHm, row.hours));
  }
  return { hoursTotal, hoursWithHm };
}

export function buildTrainingProfile(input: ProfileInputs): StaffTrainingProfile {
  const rules = input.hourRules ?? DEFAULT_TRAINING_HOUR_RULES;
  const { requirements, countersignatures } = input;
  const chartChecklists = input.chartChecklists ?? [];
  const hoursWaivers = input.hoursWaivers ?? [];
  const waiverToday = activeHoursWaiver(hoursWaivers, input.today ?? centralTodayIso());
  const courseCompletions = input.courseCompletions ?? [];
  const courseHours = completionHours(courseCompletions);
  // The gate's countersignature rule is per ENGINE site (unchanged); the
  // site list shown on the profile also names chart checklist homes.
  const siteIds = [...new Set(requirements.map((row) => row.siteId).filter(Boolean))] as string[];
  const siteNames = profileSiteIds(requirements, chartChecklists).map(
    (id) => input.siteNameById.get(id) ?? "Unknown site",
  );
  const individualNames = [...input.individualNames];
  for (const row of chartChecklists) {
    if (!individualNames.some((person) => person.id === row.individualId)) {
      individualNames.push({ id: row.individualId, fullName: row.individualName });
    }
  }
  const signoffs = requirements
    .map((row) => row.signoff)
    .filter((row): row is TrainingSignoff => Boolean(row));
  let complete = 0;
  let pending = 0;
  let overdue = 0;
  let waived = 0;
  for (const row of requirements) {
    if (row.resolvedStatus === "complete") complete += 1;
    else if (row.resolvedStatus === "waived_na") waived += 1;
    else if (row.resolvedStatus === "overdue") overdue += 1;
    else pending += 1;
  }
  const required = complete + pending + overdue;
  // Countersignature is per site: the gate needs every assigned site countersigned.
  let staffCountersigned = siteIds.length > 0;
  let hmCountersigned = siteIds.length > 0;
  for (const siteId of siteIds) {
    const counter = countersignatures.find((row) => row.siteId === siteId);
    if (!counter?.staffSignedAt) staffCountersigned = false;
    if (!counter?.hmSignedAt) hmCountersigned = false;
  }
  const gate = evaluateInRatioGate(
    {
      signoffs: signoffs.map((row) => ({
        hoursTotal: row.hoursTotal,
        hoursWithHm: row.hoursWithHm,
        na: row.na,
      })),
      requiredTotal: required,
      completeCount: complete,
      pendingCount: pending,
      overdueCount: overdue,
      staffCountersigned,
      hmCountersigned,
      sessionHours: sessionHours(input.sessions),
      courseHours,
      hoursWaiver: waiverToday,
    },
    rules,
  );
  const reasons = [...gate.reasons];
  if (requirements.length === 0) {
    // The gate reason stays exactly as before (rosters and tests key on it);
    // chart checklists only add an explanatory note after it.
    reasons.unshift("No training assigned yet");
    if (chartChecklists.length > 0) {
      reasons.splice(1, 0, "Chart checklists alone do not clear in-ratio work");
    }
  }
  return {
    userId: input.userId,
    fullName: input.fullName,
    siteNames,
    individualNames,
    requirements,
    countersignatures,
    hoursTotal: gate.hoursTotal,
    hoursWithHm: gate.hoursWithHm,
    counts: { required, complete, pending, overdue, waived },
    clearedForInRatio: gate.cleared && requirements.length > 0,
    gateReasons: reasons,
    certificates: [],
    sessions: input.sessions ?? [],
    returns: input.returns ?? [],
    records: input.records ?? [],
    hourRules: rules,
    chartChecklists,
    hoursWaivers,
    courseCompletions,
    courseHours,
    // Only a waiver that is actually carrying a shortfall is "the" waiver.
    hoursWaiver: gate.hoursWaived ? waiverToday : null,
    hoursShort: gate.hoursShort,
    gateWaivedNotes: gate.waivedNotes,
  };
}

/* ------------------------------------------------------------------ */
/* Sheet summary                                                       */
/* ------------------------------------------------------------------ */

export type InHomeSheetStatus =
  | "not_started"
  | "in_progress"
  | "ready_to_sign"
  | "submitted"
  | "returned"
  | "approved";

export const SHEET_STATUS_LABEL: Record<InHomeSheetStatus, string> = {
  not_started: "Not started",
  in_progress: "In progress",
  ready_to_sign: "Ready to sign",
  submitted: "Awaiting House Manager",
  returned: "Returned for correction",
  approved: "Approved",
};

export interface SheetSectionProgress {
  section: TrainingSectionNumber;
  label: string;
  total: number;
  resolved: number;
}

export interface SheetIndividualProgress {
  id: string;
  fullName: string;
  total: number;
  resolved: number;
}

export interface InHomeSheetSummary {
  userId: string;
  staffName: string;
  siteId: string;
  siteName: string;
  status: InHomeSheetStatus;
  statusLabel: string;
  /** Lines on this site's sheet (checklist items plus any extra site training). */
  lines: TrainingRequirementView[];
  totalLines: number;
  resolvedLines: number;
  percent: number;
  sections: SheetSectionProgress[];
  individuals: SheetIndividualProgress[];
  /** Individualized items not yet acknowledged, across every Individual. */
  missingIndividualAcks: number;
  /** N/A entries the staff member proposed that the House Manager has not approved yet. */
  naAwaitingReview: number;
  /** This site's line + session hours (what the sheet's frozen record shows). */
  hoursTotal: number;
  hoursWithHm: number;
  /** T269: the staff member's catalog course hours, also counted toward readiness. */
  courseHours: { hoursTotal: number; hoursWithHm: number };
  hourRules: TrainingHourRules;
  sessions: TrainingSession[];
  firstTrainingDate: string | null;
  lastTrainingDate: string | null;
  staffSignedAt: string | null;
  hmSignedAt: string | null;
  countersignature: TrainingCountersignature | null;
  openReturn: TrainingSheetReturn | null;
  records: TrainingSheetRecord[];
  latestRecord: TrainingSheetRecord | null;
  dueOn: string | null;
  overdue: boolean;
  /** Site-specific work readiness: may this person work in-ratio HERE. */
  ready: boolean;
  readinessReasons: string[];
  /** D41: the waiver meeting this sheet's hours shortfall (null when none / not short). */
  hoursWaiver: TrainingHoursWaiver | null;
  /** D41: the waived shortfall lines, shown with the reason (never silently passed). */
  waivedNotes: string[];
  /**
   * Chart in-home checklists at this site (training_checklists, read — not
   * copied). Shown on the sheet; they never change status gates above.
   */
  chartChecklists: ChartTrainingChecklistView[];
  /** Items across those chart checklists, and how many are checked off. */
  chartItems: { total: number; done: number };
}

/** Everything the sheet shows as items: engine lines plus chart checklist items. */
export function sheetItemProgress(sheet: InHomeSheetSummary): {
  done: number;
  total: number;
  percent: number;
} {
  const total = sheet.totalLines + sheet.chartItems.total;
  const done = sheet.resolvedLines + sheet.chartItems.done;
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

function isResolved(line: TrainingRequirementView): boolean {
  return line.resolvedStatus === "complete" || line.resolvedStatus === "waived_na";
}

/** True for lines that come from the in-home checklist itself (not extra sets). */
export function isChecklistLine(line: TrainingRequirementView): boolean {
  return TRAINING_TOPIC_BY_ID[line.topicId]?.source === "checklist";
}

/** A staff member's own N/A (they proposed it; the HM reviews it). */
export function naProposedByStaff(line: TrainingRequirementView): boolean {
  const signoff = line.signoff;
  return Boolean(signoff?.na && signoff.signedByUserId && signoff.signedByUserId === line.userId);
}

export function summarizeSheet(
  profile: StaffTrainingProfile,
  siteId: string,
  siteName: string,
  today: string,
): InHomeSheetSummary {
  const rules = profile.hourRules ?? DEFAULT_TRAINING_HOUR_RULES;
  const lines = profile.requirements.filter((row) => row.siteId === siteId);
  const sessions = (profile.sessions ?? []).filter((row) => row.siteId === siteId);
  const chartChecklists = (profile.chartChecklists ?? []).filter((row) => row.siteId === siteId);
  const chartItems = chartChecklistProgress(chartChecklists);
  const counter = profile.countersignatures.find((row) => row.siteId === siteId) ?? null;
  const returns = (profile.returns ?? []).filter((row) => row.siteId === siteId);
  const openReturn =
    returns
      .filter((row) => !row.resolvedAt)
      .sort((a, b) => b.returnedAt.localeCompare(a.returnedAt))[0] ?? null;
  const records = (profile.records ?? [])
    .filter((row) => row.siteId === siteId)
    .sort((a, b) => b.version - a.version);
  const resolvedLines = lines.filter(isResolved).length;
  const sections: SheetSectionProgress[] = IN_HOME_SECTIONS.map(({ section, label }) => {
    const inSection = lines.filter((row) => row.section === section);
    return { section, label, total: inSection.length, resolved: inSection.filter(isResolved).length };
  }).filter((row) => row.total > 0);
  const individualIds = [
    ...new Set(lines.filter((row) => row.section === 6 && row.individualId).map((row) => row.individualId as string)),
  ];
  const individuals: SheetIndividualProgress[] = individualIds.map((id) => {
    const theirs = lines.filter((row) => row.section === 6 && row.individualId === id);
    return {
      id,
      fullName: theirs[0]?.individualName ?? "Individual",
      total: theirs.length,
      resolved: theirs.filter(isResolved).length,
    };
  });
  const missingIndividualAcks = individuals.reduce((sum, row) => sum + (row.total - row.resolved), 0);
  const staffSignedAt = counter?.staffSignedAt ?? null;
  const hmSignedAt = counter?.hmSignedAt ?? null;
  const naAwaitingReview = hmSignedAt ? 0 : lines.filter(naProposedByStaff).length;
  const lineHours = sumHours(
    lines
      .map((row) => row.signoff)
      .filter((row): row is TrainingSignoff => Boolean(row))
      .map((row) => ({ hoursTotal: row.hoursTotal, hoursWithHm: row.hoursWithHm, na: row.na })),
  );
  const sHours = sessionHours(sessions);
  const hoursTotal = lineHours.hoursTotal + sHours.hoursTotal;
  const hoursWithHm = lineHours.hoursWithHm + sHours.hoursWithHm;
  const dates = [
    ...activeSessions(sessions).map((row) => row.sessionDate),
    ...lines.map((row) => row.signoff?.signedOn).filter((d): d is string => Boolean(d)),
    ...chartChecklists.flatMap((row) =>
      row.lines.map((line) => line.initialedAt).filter((d): d is string => Boolean(d)).map(centralDayOf),
    ),
  ].sort();
  const dueDates = lines
    .filter((row) => !isResolved(row) && row.dueOn)
    .map((row) => row.dueOn as string)
    .sort();
  const dueOn = dueDates[0] ?? null;
  const overdue = lines.some((row) => row.resolvedStatus === "overdue") || (dueOn !== null && dueOn < today && !hmSignedAt);
  let status: InHomeSheetStatus;
  if (hmSignedAt) status = "approved";
  else if (staffSignedAt) status = "submitted";
  else if (openReturn) status = "returned";
  else if (lines.length > 0 && resolvedLines === lines.length) status = "ready_to_sign";
  else if (resolvedLines > 0 || activeSessions(sessions).length > 0 || chartItems.done > 0) {
    status = "in_progress";
  }
  else status = "not_started";

  const reasons: string[] = [];
  if (lines.length === 0) reasons.push("No in-home checklist assigned at this site");
  const open = lines.length - resolvedLines;
  if (open > 0) reasons.push(`${open} of ${lines.length} items not acknowledged yet`);
  if (missingIndividualAcks > 0) {
    reasons.push(
      `${missingIndividualAcks} individualized acknowledgment${missingIndividualAcks === 1 ? "" : "s"} missing`,
    );
  }
  // D41: a waiver in force today meets the hours requirement on every sheet
  // of this staff member — the shortfall moves to waivedNotes, with its reason.
  // T269: catalog course hours are the staff member's, not one site's —
  // they count toward the minimums on every sheet, as they do in the
  // profile gate and private.training_hours_of().
  const courseHours = profile.courseHours ?? { hoursTotal: 0, hoursWithHm: 0 };
  const shortfall = hourShortfallReasons(
    {
      hoursTotal: hoursTotal + courseHours.hoursTotal,
      hoursWithHm: hoursWithHm + courseHours.hoursWithHm,
    },
    rules,
    "House Manager",
  );
  const sheetWaiver = shortfall.length > 0 ? activeHoursWaiver(profile.hoursWaivers, today) : null;
  const waivedNotes = sheetWaiver
    ? shortfall.map((line) => `${line} — ${hoursWaiverSuffix(sheetWaiver)}`)
    : [];
  if (!sheetWaiver) reasons.push(...shortfall);
  if (!staffSignedAt) reasons.push("Employee signature missing");
  if (!hmSignedAt) reasons.push("House Manager signature missing");
  return {
    userId: profile.userId,
    staffName: profile.fullName,
    siteId,
    siteName,
    status,
    statusLabel: SHEET_STATUS_LABEL[status],
    lines,
    totalLines: lines.length,
    resolvedLines,
    percent: lines.length === 0 ? 0 : Math.round((resolvedLines / lines.length) * 100),
    sections,
    individuals,
    missingIndividualAcks,
    naAwaitingReview,
    hoursTotal,
    hoursWithHm,
    courseHours,
    hourRules: rules,
    sessions,
    firstTrainingDate: dates[0] ?? null,
    lastTrainingDate: dates[dates.length - 1] ?? null,
    staffSignedAt,
    hmSignedAt,
    countersignature: counter,
    openReturn,
    records,
    latestRecord: records[0] ?? null,
    dueOn,
    overdue,
    ready: reasons.length === 0,
    readinessReasons: reasons,
    hoursWaiver: sheetWaiver,
    waivedNotes,
    chartChecklists,
    chartItems,
  };
}

/** Every site sheet on a profile (sites with lines, signatures or sessions). */
export function summarizeSheets(
  profile: StaffTrainingProfile,
  siteNameOf: (siteId: string) => string,
  today: string,
): InHomeSheetSummary[] {
  const siteIds = new Set<string>();
  for (const row of profile.requirements) if (row.siteId && isChecklistLine(row)) siteIds.add(row.siteId);
  for (const row of profile.countersignatures) siteIds.add(row.siteId);
  for (const row of profile.sessions ?? []) siteIds.add(row.siteId);
  // A checklist signed on an Individual's chart opens that home's sheet too.
  for (const row of profile.chartChecklists ?? []) if (row.siteId) siteIds.add(row.siteId);
  return [...siteIds].map((siteId) => summarizeSheet(profile, siteId, siteNameOf(siteId), today));
}

/** The site name a profile already knows (falls back to the id). */
export function profileSiteNameOf(profile: StaffTrainingProfile): (siteId: string) => string {
  // Same order buildTrainingProfile named the sites in.
  const ids = profileSiteIds(profile.requirements, profile.chartChecklists);
  const names = new Map(ids.map((id, i) => [id, profile.siteNames[i] ?? "Program site"]));
  return (siteId) => names.get(siteId) ?? "Program site";
}

/* ------------------------------------------------------------------ */
/* HR / manager pipeline                                               */
/* ------------------------------------------------------------------ */

export type PipelineBucket =
  | "awaiting_training"
  | "in_progress"
  | "hours_short"
  | "missing_individual"
  | "awaiting_hm"
  | "returned"
  | "approved";

export const PIPELINE_LABEL: Record<PipelineBucket, string> = {
  awaiting_training: "Awaiting in-home training",
  in_progress: "Training in progress",
  hours_short: "Outstanding training hours",
  missing_individual: "Missing individualized acknowledgments",
  awaiting_hm: "Awaiting House Manager approval",
  returned: "Returned for correction",
  approved: "Completed & signed",
};

/** Buckets a sheet belongs in (a sheet can be in several, e.g. in progress AND hours short). */
export function pipelineBuckets(sheet: InHomeSheetSummary): PipelineBucket[] {
  const out: PipelineBucket[] = [];
  if (sheet.status === "approved") out.push("approved");
  if (sheet.status === "not_started") out.push("awaiting_training");
  if (sheet.status === "in_progress" || sheet.status === "ready_to_sign") out.push("in_progress");
  if (sheet.status === "returned") out.push("returned");
  if (sheet.status === "submitted") out.push("awaiting_hm");
  // A waived shortfall is not outstanding (the sheet shows it as waived).
  if (sheet.status !== "approved" && sheet.hoursTotal < sheet.hourRules.minHours && !sheet.hoursWaiver) {
    out.push("hours_short");
  }
  if (sheet.missingIndividualAcks > 0) out.push("missing_individual");
  return out;
}

export function pipelineCounts(sheets: readonly InHomeSheetSummary[]): Record<PipelineBucket, number> {
  const counts = Object.fromEntries(
    (Object.keys(PIPELINE_LABEL) as PipelineBucket[]).map((key) => [key, 0]),
  ) as Record<PipelineBucket, number>;
  for (const sheet of sheets) for (const bucket of pipelineBuckets(sheet)) counts[bucket] += 1;
  return counts;
}

/* ------------------------------------------------------------------ */
/* Frozen record                                                       */
/* ------------------------------------------------------------------ */

export function buildSheetSnapshot(input: {
  sheet: InHomeSheetSummary;
  agencyName: string;
  templateVersion: number;
  acknowledgmentText: string;
  /** requirementId -> when the line's current e-initials were stamped. */
  acknowledgedAt?: Record<string, string>;
}): TrainingSheetSnapshot {
  const { sheet } = input;
  const counter = sheet.countersignature;
  const individuals = sheet.individuals.map((row) => ({ id: row.id, fullName: row.fullName }));
  return {
    agencyName: input.agencyName,
    staffName: sheet.staffName,
    siteName: sheet.siteName,
    individuals,
    templateVersion: input.templateVersion,
    acknowledgmentText: input.acknowledgmentText,
    hourRuleText: hourRuleText(sheet.hourRules),
    firstTrainingDate: sheet.firstTrainingDate,
    lastTrainingDate: sheet.lastTrainingDate,
    hoursTotal: round1(sheet.hoursTotal),
    hoursWithHm: round1(sheet.hoursWithHm),
    lines: sheet.lines.map((line) => ({
      requirementId: line.id,
      topicId: line.topicId,
      section: line.section,
      title: line.topicTitle,
      individualId: line.individualId,
      individualName: line.individualName,
      initials: line.signoff ? (line.signoff.na ? "N/A" : line.signoff.initials) : null,
      acknowledgedAt: input.acknowledgedAt?.[line.id] ?? null,
      signedOn: line.signoff?.signedOn ?? null,
      na: line.signoff?.na ?? false,
      naReason: line.signoff?.naReason ?? null,
      naByStaff: naProposedByStaff(line),
      trainerName: line.signoff?.trainerName ?? null,
      hours: line.signoff && !line.signoff.na ? line.signoff.hoursTotal : 0,
    })),
    sessions: activeSessions(sheet.sessions)
      .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate))
      .map((row) => ({
        sessionDate: row.sessionDate,
        hours: row.hours,
        hoursWithHm: row.hoursWithHm,
        trainerName: row.trainerName,
        sessionType: row.sessionType,
        notes: row.notes,
      })),
    staffSignatureName: counter?.staffSignatureName ?? null,
    staffSignedAt: counter?.staffSignedAt ?? null,
    hmSignatureName: counter?.hmSignatureName ?? null,
    hmSignedAt: counter?.hmSignedAt ?? null,
    ...(sheet.chartChecklists.length > 0 ? { chartChecklists: sheet.chartChecklists } : {}),
  };
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Stable JSON (sorted keys) so the same snapshot always hashes the same. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export async function snapshotHash(snapshot: TrainingSheetSnapshot): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(snapshot));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function recordIsIntact(record: TrainingSheetRecord): Promise<boolean> {
  return (await snapshotHash(record.snapshot)) === record.contentHash;
}

/* ------------------------------------------------------------------ */
/* Session validation                                                  */
/* ------------------------------------------------------------------ */

export const SESSION_MAX_HOURS = 12;

export function validateSessionInput(
  input: { sessionDate: string; hours: number; hoursWithHm: number; trainerUserId: string },
  today: string,
): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.sessionDate ?? "")) throw new Error("Choose the session date.");
  if (input.sessionDate > today) throw new Error("A training session cannot be dated in the future.");
  if (!input.trainerUserId) throw new Error("Choose the trainer from the staff roster.");
  if (!Number.isFinite(input.hours) || input.hours <= 0) throw new Error("Enter how long the session lasted.");
  if (input.hours > SESSION_MAX_HOURS) {
    throw new Error(`One session is at most ${SESSION_MAX_HOURS} hours — log longer training as separate days.`);
  }
  if (!Number.isFinite(input.hoursWithHm) || input.hoursWithHm < 0) {
    throw new Error("Hours with the House Manager cannot be negative.");
  }
  if (input.hoursWithHm > input.hours) {
    throw new Error("Hours with the House Manager cannot exceed the session length.");
  }
}
