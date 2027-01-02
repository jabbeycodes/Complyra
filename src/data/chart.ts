import { ISP_FREQUENCY_LABELS } from "./ispConfiguration";
import { centralTodayIso } from "./menuRecords";
import { canViewTrainingRoster, canWaiveTrainingHours, type PermissionMap } from "./permissions";
import type { ObligationItem, ObligationView } from "./planStack";
import type { IspProgramView } from "./shiftNotes";

export type ChartFileKind = "renewal" | "discontinue" | "training" | "other" | "prescription";

export interface ChartFile {
  id: string;
  agencyId: string;
  individualId: string;
  kind: ChartFileKind;
  name: string;
  mime: string;
  storagePath: string;
  /** User id of the uploader (local backend); absent on legacy rows. */
  uploadedBy?: string | null;
  /**
   * The clinical renewal this file is attached to (Wave 4E), when it
   * was uploaded as renewal evidence. Null for other kinds and for
   * legacy renewal files saved before the link existed — those stay
   * reachable through the renewal's file pointer.
   */
  renewalId?: string | null;
  /** Evidence kind chosen at upload, for renewal files. */
  evidenceKind?: string | null;
  /**
   * The document title typed at upload, resolved by the uploader's
   * backend (typed title, else the filename). Null on rows saved before
   * per-file titles existed — displays fall back to `name`.
   */
  title?: string | null;
  /** Date the file was uploaded (YYYY-MM-DD); absent on legacy rows. */
  uploadedOn?: string | null;
}

export type MedicationKind = "scheduled" | "prn";

export interface Medication {
  id: string;
  agencyId: string;
  individualId: string;
  name: string;
  strength: string;
  kind: MedicationKind;
  controlled: boolean;
  /** When it was marked controlled; shift counts are owed from this moment. */
  controlledSince?: string | null;
  pillsPerDay: number;
  remainingPills: number;
  lastDeliveryOn: string | null;
  lastCountdownOn: string | null;
  /**
   * Set when staff mark the count unknown (markMedCountUnknown); the next
   * recorded count clears all three. On hosted the database does both.
   */
  countUnknownAt?: string | null;
  countUnknownBy?: string | null;
  countUnknownByName?: string | null;
  countUnknownReason?: string | null;
  /**
   * The prescriber order this MAR medication derives from, when it was created
   * by activating a medication order. Null for legacy / seed medications that
   * predate the orders layer.
   */
  sourceOrderId?: string | null;
  /**
   * D61: the prescription (script) of the order this medication derives
   * from, kept in step by the database. Caseload staff open it from the
   * med board and MAR. Null for medications with no script on file.
   */
  prescriptionFileId?: string | null;
  /**
   * T746: route and directions (the order's schedule as written), copied from
   * the source order by the database so every seat that passes medications can
   * read them; DSPs cannot read orders. Null when no order supplied them.
   */
  route?: string | null;
  directions?: string | null;
}

/** A ± correction needs a figure to correct. */
export const CORRECT_UNKNOWN_COUNT_MESSAGE =
  "This count is marked unknown. Count the bottle and record the count instead.";

export interface MedicationDelivery {
  id: string;
  medicationId: string;
  countedOn: string;
  /**
   * ISO timestamp of the moment the count was recorded — the countdown
   * baseline's effective moment (doses after it burn; see medcount.ts).
   * Hosted rows carry the table's created_at; local rows are stamped at
   * write time. Absent/null on rows written before count timestamps
   * existed (legacy rows — the countdown treats them as end-of-day).
   */
  countedAt?: string | null;
  remainingPills: number;
  pillsPerDay: number;
  recordedBy: string;
  /**
   * Display name of the recorder, resolved at read time from the agency's
   * profiles (the stored row carries only the user id). Null when the
   * profile cannot be resolved — history labels must fall back to a
   * generic "Staff member", never print the raw user id.
   */
  recordedByName?: string | null;
  /**
   * The on-hand figure the countdown expected at count time (baseline −
   * recorded administrations). Null when the med had never been counted —
   * a first count cannot disagree with an expectation that does not exist.
   */
  expectedPills?: number | null;
  /** Note explaining a count that differs from expectedPills; required then. */
  varianceReason?: string | null;
}

export interface TrainingLine {
  id: string;
  title: string;
  initialedAt: string | null;
}

export interface TrainingChecklist {
  id: string;
  agencyId: string;
  individualId: string;
  staffUserId: string;
  staffName: string;
  documentVersionId: string | null;
  items: TrainingLine[];
  staffSignedAt: string | null;
  staffSignatureName: string | null;
  hmSignedAt: string | null;
  hmSignatureName: string | null;
}

export interface MedicationView extends Medication {
  daysLeft: number | null;
  low: boolean;
}

export interface TrainingRowView {
  checklist: TrainingChecklist;
  status: "unsigned" | "staff_signed" | "complete";
}

export interface CarePlanView {
  title: string;
  versionLabel: string | null;
  documentVersionId: string | null;
  signedCount: number;
  assignedCount: number;
  /** T665: when the plan ends (its document's end date), when it has one. */
  expiresOn?: string | null;
}

/**
 * Today's calendar date on the AGENCY day (America/Chicago), as YYYY-MM-DD.
 *
 * This used to be the UTC date (`toISOString().slice(0, 10)`), which is
 * already tomorrow from 6 PM CST / 7 PM CDT — so every evening the MAR day,
 * med-count dates, the supply forecast, order expiry, membership expiry and
 * month keys all jumped a day early (PR #252 review; the class wave 7Q /
 * PR #233 closed for files it could touch). The product judges every
 * day-keyed rule on the agency's Central day, so the shared default does
 * too; this matches centralTodayIso() in menuRecords.
 */
export function todayIso(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const read = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

export function daysBetween(from: string, to: string) {
  const start = Date.parse(`${from.slice(0, 10)}T12:00:00Z`);
  const end = Date.parse(`${to.slice(0, 10)}T12:00:00Z`);
  return Math.round((end - start) / 86_400_000);
}

export function daysUntil(isoDate: string, today = todayIso()) {
  return daysBetween(today, isoDate);
}

export function countdownLabel(nextDueOn: string, today = todayIso()) {
  const days = daysUntil(nextDueOn, today);
  if (days < 0) return `${Math.abs(days)} days overdue`;
  if (days === 0) return "Expires today";
  return `${days} days left`;
}

export function canSeeChartWidgets(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
    "nurse",
    "auditor",
  ].includes(roleKey);
}

/**
 * Issue #81 — Individual chart Overview visibility. DSPs see the Overview for
 * Individuals on their caseload, HMs for their site, nurses for their clinical
 * scope; PM/admin see everything. Per-Individual scoping itself is enforced by
 * the API layer (canReadIndividual), which the Overview reads through.
 */
export function canSeeChartOverview(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
    "nurse",
    "dsp",
    "auditor",
  ].includes(roleKey);
}

/**
 * Issue #81 — who may add/edit personal contacts (family/guardian/other) and
 * provider contacts on the Overview.
 */
export function canEditIndividualContacts(roleKey: string) {
  return ["administrator", "house_manager", "program_manager"].includes(roleKey);
}

/** Issue #81 — who may edit diagnoses on the Overview. */
export function canEditDiagnoses(roleKey: string) {
  return ["administrator", "program_manager", "nurse"].includes(roleKey);
}

export interface PcspTaskSummary {
  /** Active plan-year PCSP tasks (not yet completed). */
  active: number;
  /** PCSP tasks already completed. */
  completed: number;
  /** Every PCSP task, active first, with completion state. */
  tasks: { id: string; title: string; frequency: string; completed: boolean }[];
}

/**
 * Issue #81 — Overview "PCSP / trackables" summary. Derives the active
 * plan-year task list and a completion rollup from the chart's obligations.
 * Only states what the data holds: tasks are "completed" when their obligation
 * row is checked off; anything else stays active.
 */
export function pcspTaskSummary(
  views: ObligationView[],
  /** T697: published plan tasks count too; the plan's data tasks live here, not in obligations. */
  programs: readonly IspProgramView[] = [],
  today = centralTodayIso(),
): PcspTaskSummary {
  const pcsp = views.filter((view) => view.item.kind === "pcsp");
  const planTasks = programs
    .filter((program) => program.status === "approved" && (!program.expiresOn || program.expiresOn >= today))
    .flatMap((program) => program.tasks);
  const tasks = [
    ...pcsp.map((view) => ({
      id: view.item.id,
      title: view.item.title,
      frequency: view.item.frequency,
      completed: view.item.mode === "checked",
    })),
    ...planTasks.map((task) => ({
      id: task.id,
      title: task.title,
      frequency: task.frequency ? ISP_FREQUENCY_LABELS[task.frequency] : "",
      completed: false,
    })),
  ];
  return {
    active: tasks.filter((task) => !task.completed).length,
    completed: tasks.filter((task) => task.completed).length,
    tasks: [
      ...tasks.filter((task) => !task.completed),
      ...tasks.filter((task) => task.completed),
    ],
  };
}

export function canSeeMeds(roleKey: string) {
  return canSeeChartWidgets(roleKey) || roleKey === "dsp";
}

export function canRecordDelivery(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
    "nurse",
  ].includes(roleKey);
}

export function canLogPrnDose(roleKey: string) {
  return canRecordDelivery(roleKey) || roleKey === "dsp";
}

/**
 * Who may log a refused / held / wasted dose exception. Matches the
 * med_dose_exceptions RLS insert policy: DSPs record exceptions during the
 * med pass, alongside administrators, house managers,
 * PMs, and nurses.
 */
export function canLogDoseException(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
    "nurse",
    "dsp",
  ].includes(roleKey);
}

/**
 * Who may change an existing MAR mark. DSPs correct their own entries at any
 * time; managers and nurses may correct anyone's. Mirrors the
 * med_dose_marks_update RLS policy (20260925140000).
 */
export function canCorrectDoseMark(
  roleKey: string,
  sessionUserId: string,
  mark: { markedBy: string | null },
) {
  if (!canLogDoseException(roleKey)) return false;
  if (roleKey !== "dsp") return true;
  return mark.markedBy === sessionUserId;
}

/**
 * Who may edit a completed (but unlocked) training signoff line. Mirrors the
 * training_signoffs RLS update policy; the app enforces it before the API
 * so staff get a clear message instead of a database error.
 */
export function canEditTrainingLine(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
  ].includes(roleKey);
}

/**
 * Who may void a locked training sheet via the correction flow (delete the
 * HM countersignature with a written reason). Matches the
 * training_countersignatures_delete RLS policy — house managers are
 * deliberately excluded; they ask an administrator or
 * PM instead.
 */
export function canRequestTrainingCorrection(roleKey: string) {
  return ["administrator", "program_manager"].includes(
    roleKey,
  );
}

export function canSignTrainingAsHm(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
  ].includes(roleKey);
}

/**
 * Roles that oversee OTHER staff's training: the same trio that can
 * countersign. Oversight implies readable training records — the
 * Training surface opens on the staff roster for these roles and the
 * training read gates accept them alongside hr.view_staff (batch 25:
 * a program manager, whose stored role template carries no
 * hr.view_staff, landed on her own uncleared record instead).
 */
export function canOverseeTraining(roleKey: string) {
  return canSignTrainingAsHm(roleKey);
}

/**
 * Who may read a colleague's training record: the roster readers, the roles
 * that oversee training, and whoever waives training hours (D41: an RN must
 * reach a shortfall to waive it). Everyone else, a DSP included, reads only
 * their own.
 */
export function canReadStaffTraining(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return canViewTrainingRoster(session) || canOverseeTraining(session.roleKey) || canWaiveTrainingHours(session);
}

/**
 * Who reviews a submitted in-home sheet: countersign it, or return it for
 * correction. Same roles as the countersignature (a reviewer never reviews
 * their own sheet — enforced where the action happens).
 */
export function canReviewTrainingSheet(roleKey: string) {
  return canSignTrainingAsHm(roleKey);
}

export function applyDailyMedDrop(med: Medication, today = todayIso()): Medication {
  if (med.kind === "prn") return med;
  if (med.pillsPerDay <= 0) return med;
  const start = med.lastCountdownOn || med.lastDeliveryOn || today;
  const elapsed = Math.max(0, daysBetween(start, today));
  if (elapsed === 0) {
    return { ...med, lastCountdownOn: today };
  }
  return {
    ...med,
    remainingPills: Math.max(0, med.remainingPills - elapsed * med.pillsPerDay),
    lastCountdownOn: today,
  };
}

export function medDaysLeft(med: Medication) {
  if (med.kind === "prn" || med.pillsPerDay <= 0) return null;
  return Math.floor(med.remainingPills / med.pillsPerDay);
}

export function medIsLow(med: Medication) {
  const days = medDaysLeft(med);
  if (days === null) return false;
  return days <= (med.controlled ? 10 : 7);
}

export function toMedicationView(med: Medication, today = todayIso()): MedicationView {
  const next = applyDailyMedDrop(med, today);
  return {
    ...next,
    daysLeft: medDaysLeft(next),
    low: medIsLow(next),
  };
}

export function allLinesInitialed(row: TrainingChecklist) {
  return row.items.length > 0 && row.items.every((line) => Boolean(line.initialedAt));
}

export function trainingStatus(row: TrainingChecklist): TrainingRowView["status"] {
  if (row.staffSignedAt && row.hmSignedAt) return "complete";
  if (row.staffSignedAt) return "staff_signed";
  return "unsigned";
}

export function trainingProgress(row: TrainingChecklist) {
  const done = row.items.filter((line) => line.initialedAt).length;
  return { done, total: row.items.length };
}

export function trainingLinesFromObligations(items: ObligationItem[]): TrainingLine[] {
  const fromPlan = items
    .filter(
      (item) =>
        item.mode === "required" &&
        (item.enabled || item.kind === "delegation") &&
        ["pcsp", "protocol"].includes(item.kind),
    )
    .map((item) => ({
      id: item.id,
      title: item.title,
      initialedAt: null as string | null,
    }));
  const extras = [
    "Medication administration / MAR location",
    "Diet, texture, and choking response",
    "Emergency contacts and 911",
    "Adaptive equipment in the home",
  ].map((title) => ({
    id: `line-${title.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`,
    title,
    initialedAt: null as string | null,
  }));
  const seen = new Set<string>();
  return [...fromPlan, ...extras].filter((line) => {
    if (seen.has(line.title)) return false;
    seen.add(line.title);
    return true;
  });
}

export function mergeTrainingLines(existing: TrainingLine[], nextTitles: TrainingLine[]) {
  const byTitle = new Map(existing.map((line) => [line.title, line]));
  return nextTitles.map((line) => byTitle.get(line.title) ?? line);
}

export function defaultEllisMedications(agencyId: string, individualId: string): Medication[] {
  return [
    {
      id: `${individualId}-med-keppra`,
      agencyId,
      individualId,
      name: "Levetiracetam",
      strength: "500 mg tablet",
      kind: "scheduled",
      controlled: false,
      pillsPerDay: 2,
      remainingPills: 28,
      lastDeliveryOn: "2026-09-01",
      lastCountdownOn: "2026-09-01",
    },
    {
      id: `${individualId}-med-lorazepam`,
      agencyId,
      individualId,
      name: "Lorazepam",
      strength: "0.5 mg tablet",
      kind: "prn",
      controlled: true,
      pillsPerDay: 0,
      remainingPills: 12,
      lastDeliveryOn: "2026-09-08",
      lastCountdownOn: "2026-09-08",
    },
    {
      id: `${individualId}-med-oxycodone`,
      agencyId,
      individualId,
      name: "Oxycodone",
      strength: "5 mg tablet",
      kind: "scheduled",
      controlled: true,
      pillsPerDay: 2,
      remainingPills: 16,
      lastDeliveryOn: "2026-09-05",
      lastCountdownOn: "2026-09-05",
    },
  ];
}
