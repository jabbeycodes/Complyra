import { plainText } from "../../data/plainText";
/**
 * HR / Employee Hub.
 *
 * Everyone with hub.access gets the employee tabs (schedule, time clock,
 * timecard, compliance, documents, time off requests). Manager tabs are
 * gated by hub.* permissions. This page shows staff data only — never
 * individual health data (no PHI).
 *
 * Action-needed badges are computed in-app (exceptions, pending corrections,
 * pending time-off, unacked required docs, submitted timecards). There is no
 * push-notification API for these, so the counts live on the tabs themselves.
 */
import { downloadBlob } from "../../data/openFile";
import { useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import InHomeTrainingHubTab from "../training/InHomeTrainingHubTab";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowLeftRight,
  CalendarCheck,
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  Clock,
  Download,
  FileText,
  FolderCheck,
  FolderOpen,
  GraduationCap,
  Info,
  Lock,
  MonitorSmartphone,
  Pencil,
  Plus,
  Send,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  ClipboardSignature,
  Wallet,
  X,
} from "lucide-react";
import { Empty, PageHeading } from "../../components";
import HowScoredLink from "../scoresGuide/HowScoredLink";
import { AppSelect } from "../../components/AppSelect";
import SectionPicker, { usePhoneLayout } from "../../components/SectionPicker";
import { PersonFilter } from "../../components/PersonFilter";
import { frequentPeople } from "../../components/personFilterMatch";
import { ROLE_TEMPLATES } from "../../data/permissions";
import { STAFF_RECORD_CHECKS } from "../../data/readinessEvidence";
import {
  draftFromRequirement,
  emptyRequirementDraft,
  requirementInputFromDraft,
  type RequirementDraft,
} from "./readinessRequirementDraft";
import { DataContext, useData } from "../../data/DataProvider";
import { addDaysIso, centralTodayIso } from "../../data/menuRecords";
import {
  agencyDaysRange,
  agencyInputToIso,
  formatAgencyDate,
  formatAgencyTime,
  isoToAgencyInput,
} from "../../data/agencyTime";
import { createSupabaseBrowserClient } from "../../data/index";
import {
  hasHubTeamPermission,
  hasPermission,
  type PermissionKey,
} from "../../data/permissions";
import { staffVisibleTo } from "../../data/dashboard";
import { everyStaff } from "../../data/staffDeactivation";
import { useAssigneeClearanceWarning } from "../training/clearanceWarning";
import { PAYROLL_OVERTIME_OWNERSHIP } from "../ruleOwnership";
import type { SessionUser } from "../../data/types";
import type { HrStaffingPattern } from "../../data/hr";
import { emitHrEvent } from "../notifications/useNotifications";
import {
  dedupeKeyFor,
  swapDecidedPayload,
  swapRequestedPayload,
  timeOffCancelledPayload,
  timeOffDecidedPayload,
  timeOffRequestedPayload,
  type NotificationPayload,
} from "../notifications/notify";
import {
  approvedTimeOffHours,
  buildRequestDays,
  currentLeaveBalance,
  DEFAULT_OVERTIME_RULES,
  LEAVE_TYPES,
  ledgerHistory,
  leaveTypeDebitsBalance,
  overBalanceWarning,
  timeOffNeedingDecision,
  pendingTimeOffHours,
  TIME_OFF_NOTE_MAX,
  timeOffBalanceView,
  validateAccrualPolicy,
  validateShiftSwap,
  type AccrualPolicyInput,
  type AccrualTenureBand,
  type HrAccrualLedgerEntry,
  type HrAccrualPolicy,
  type LedgerHistoryRow,
  type HrOvertimeRules,
  type HrShiftSwap,
  type HrTimeOffEvent,
  type LeaveType,
  type OvertimeRulesInput,
  type ShiftSwapInput,
} from "../../data/hr";
import {
  releaseShiftsForApprovedTimeOff,
  restoreShiftsForCancelledTimeOff,
  shiftsForTimeOffRequest,
  timeOffShiftWindow,
  type TimeOffCoverageOutcome,
} from "../../data/timeOffCoverage";
import {
  DUE_SOON_DAYS,
  buildPayrollCsvExport,
  resolvePayrollEmployeeNumbers,
  normalizeEmployeeNumber,
  type HrStaffEmployeeNumber,
  detectExceptions,
  formatPayRate,
  normalizePayRate,
  hrShiftSpanProblem,
  rollupCompliance,
  timecardLines,
  type TimecardLine,
  timecardDecisionActions,
  dateKeyOf,
  timecardState,
  TIMECARD_STATE_LABEL,
} from "../../data/hr";
import {
  approvedTimecardSummary,
  timecardReview,
  timecardReviewPunches,
} from "../../data/timecardApproval";
import { agencyFileSlug } from "../../domain";
import {
  agencyToday,
  describePayPeriod,
  hasPaidLeaveInPeriod,
  overlappingPayPeriod,
  payPeriodOverlapMessage,
  payrollDate,
  payrollDateRange,
  payrollIntro,
  timecardGate,
  type HrTimecardDoubleApproval,
} from "../../data/payrollIntegrity";
import {
  PAY_PERIOD_CHANGED_WHILE_LOOKING,
  defaultPayPeriodId,
  overlappingPeriodPairs,
  payDateProblem,
  payPeriodFrequencyLabel,
  payPeriodGaps,
  suggestNextPayPeriod,
  weekStartLabel,
  workWeekAlignmentNote,
  type PayrollBlocker,
  type PayrollCloseStage,
  type PayrollLabels,
} from "../../data/payrollCloseCheck";
import { PayPeriodClosePanel, type PayrollExportPreview } from "./PayPeriodClosePanel";
import { useOperatingRules, useOvertimeLines } from "./useOvertimeLines";
import { shiftFormFromSpan, shiftSpanFromForm } from "../../data/shiftForm";
import { addIsoDays, coverageQueryWindow, currentWeekStart, dayHeading, shiftTimeOnDate, shiftTouchesDate, weekDates } from "../coverage/coverageWeek";
import { useWeekOffset, weeksFromNow } from "../coverage/useWeekOffset";
import { useEntryState } from "../../navigation/entryState";
import OrderForm, { useReturnFocus } from "../medicationOrders/OrderForm";
import { shiftNotesForDisplay } from "../coverage/scheduleChecks";
import { refreshScheduleActivity } from "../coverage/scheduleActivityLog";
import { publishWeekNotice } from "../coverage/publishWeek";
import { openWeek } from "../mobile/scheduling";
import { normalizeSiteFacts, type SiteFacts } from "../../data/siteReview";
import {
  TimecardDecisionRecord,
  amendmentNotice,
  approvedHoursLine,
  decisionByline,
} from "./TimecardDecisionRecord";
import {
  approvedSiteSplit,
  approvedSnapshotPunches,
  payrollRowsForStaff,
  splitPayPeriodBySite,
  weightedRatePreview,
  wholeWorkWeeks,
  type StaffPayrollInput,
  type WeightedRateWeek,
} from "../../data/payrollSites";
import {
  firstApprovedAt,
  payOnceAcrossPeriods,
  periodsOverlap,
  weeksPaidHere,
  type ApprovedCard,
  type PaidElsewhere,
} from "../../data/payrollOverlap";
import {
  paidLeaveHours,
  payPeriodPunchWindow,
  punchesInPayPeriod,
  summarizePayPeriod,
  type PayPeriodOptions,
} from "../../data/payPeriod";
import {
  DOCUMENT_NOT_READABLE_NOTE,
  documentHasReadableContent,
} from "../../data/starterDocuments";
import type {
  ComplianceEvidence,
  HrDocument,
  HrDocumentAck,
  HrPayPeriod,
  HrPayPeriodCloseOverride,
  HrPunch,
  HrPunchCorrection,
  HrReadinessRequirement,
  HrShift,
  HrTimecardApproval,
  HrTimecardEvent,
  HrStaffSitePayRate,
  HrTimeOffRequest,
  PayrollRow,
  TimecardSummary,
} from "../../data/hr";
import {
  createHrStore,
  kioskStartLabel,
  punchDayRange,
  punchStateWindow,
  selfClockView,
  type HrDocumentInput,
  type HrReadinessRequirementInput,
  type HrShiftInput,
  type HrStaffingPatternInput,
  type HrStore,
  type HrTimeOffRequestInput,
} from "../../data/hrStore";
import {
  RecurringCoverageStrip,
  StaffingBoard,
  StaffingConfigForm,
  StaffingPatternRow,
} from "./StaffingBoard";
import { LeaveCarryoverCard } from "./LeaveCarryoverCard";
import { BinderTab } from "../newHireBinder/BinderPanel";
import { useMyCertificates } from "../certificates/MyCertificateUploads";
import ReadinessDonut from "../personalCompliance/ReadinessDonut";
import {
  NO_ITEMS_ASSIGNED_TEXT,
  personalComplianceSegments,
  summarizePersonalCompliance,
} from "../personalCompliance/personalCompliance";
import {
  useOwnReadiness,
  useReadinessRevision,
  useStaffReadiness,
} from "../readiness/useStaffReadiness";
import { teamAttention, teamAttentionText } from "../personalCompliance/personalCompliance";
import { teamReadinessPopulation } from "../overview/teamCompliance";
import {
  AssigneeReadinessFlag,
  ReadinessVerdictBlock,
  StaffReadinessCell,
} from "../readiness/ReadinessVerdict";
import { READINESS_VERDICT_LABELS, readinessItems, readinessReasonText } from "../../data/staffReadiness";
import { roleLabel } from "../../data/status";
import {
  SAFE_DEFAULT_STATUS,
  SHIFT_FOCUS_EVENT,
  PastShiftError,
  ShiftOverlapError,
  TimeOffConflictError,
  approvedTimeOffDuring,
  findShiftOverlaps,
  notesWithPublishOverride,
  overlapMessage,
  publishGate,
  publishReadiness,
  safeShiftDefaultDate,
  shiftIdFromLink,
  shiftHasEnded,
  shiftIsPast,
  takeShiftFocus,
  shiftWhen,
  timeOffForShift,
  weekPublishState,
  type OverlapShift,
  type PublishHoldKind,
  type TimeOffSpan,
} from "../../data/shiftSafeguards";
import { outsideHouseNote, shiftCandidates, type CandidateGroup } from "../../data/shiftEligibility";
import {
  ConfirmShiftRemoval,
  NextShiftCard,
  PublishReviewDialog,
  ShiftAckLine,
  WeekPublishBanner,
} from "../scheduling/ShiftSafeguards";
import type { ReadinessApi, ReadinessItem, ReadinessStore } from "../../data/staffReadiness";
import { PerformanceTab } from "./PerformanceTab";
import { PointsPanel } from "./PointsPanel";
import { MyEmployeeOnboarding } from "../candidates/EmployeeOnboardingPanel";
import CandidateIntakePanel, { canManageCandidateIntake } from "../candidates/CandidateIntakePanel";
import CoverSheetsPanel, { canCompleteCoverSheets, canRunCoverSheets } from "../coverSheet/CoverSheetsPanel";
import { BinderBoardTab } from "../newHireBinder/BinderBoardPanel";
import { WhosHereNow } from "./WhosHereNow";
import { PunchExceptions } from "./PunchExceptions";
import {
  ExceptionApprovalWarning,
  TimecardScoreBadge,
  TimeExceptionQueue,
  TimeExceptionTiles,
} from "./TimeExceptionQueue";
import {
  timeExceptionOverrideProblem,
  recentExceptionRange,
  timeExceptionTileCounts,
  TIMECARD_OVERRIDE_NOTE_REQUIRED,
  type TimeException,
  type TimeExceptionTileCounts,
} from "../../data/timeExceptions";
import { ManagerPunchPanel, MissedPunchReportForm } from "./PunchEntry";
import { isKioskStoreAvailable } from "./kioskContracts";
import { PunchRulesConfig } from "./PunchRulesConfig";
import { KioskAdmin } from "./KioskAdmin";
import { OpenShiftsTab } from "./OpenShiftsTab";
import { loadSwapsWithShifts, swapClaimBlocker, swapExpiredReason, swapOffer, swapOfferNote, swapStillPending } from "../../data/swapEligibility";
import { createOpenShiftStore, type OpenShiftStore } from "../../data/openShiftStore";
import type { HrOpenShift } from "../../data/openShifts";
import { scheduledVsActual } from "./punchInsights";
import {
  adaptRemotePunchStore,
  isRemotePunchAvailable,
  punchWaitReason,
  resolvePunchAccess,
} from "./kioskContracts";
import { EmployeeNumberRoster, hubStaffLabel } from "./staffRoster";
import { PHONE_CLOCK_OFF_MESSAGE } from "../../data/housePhoneClock";
import { punchLocationWords, type ClockLocationRequirement } from "../../data/geofence";
import {
  CLOCK_LOCATION_EXPLAINER,
  missingLocationNote,
  preparePunchLocation,
  type PositionReader,
} from "../../data/punchLocationCapture";
import { useClockLocationNeeded } from "./useClockLocationNeeded";
import "./employeeHub.css";

export interface HubStaffEntry {
  userId: string;
  fullName: string;
  email: string;
  roleKey: string;
  siteId: string | null;
  /** The member's membership-home site name, when the workspace could
   *  resolve it — the Binder Board labels homes from this, never from
   *  the viewer's own site list alone. */
  siteName?: string | null;
  /** Houses they are assigned to besides their home house. */
  assignedSiteIds?: string[];
  /** Last day of their membership. */
  expiresOn?: string | null;
  /** T664: account deactivated. Kept here for their timecards, pay and names;
   *  never offered for new work or counted in readiness (workingStaff). */
  deactivated?: boolean;
}

export interface HubSite {
  id: string;
  name: string;
  /** The house's usual shift hours, to say which are not covered (T808). */
  facts?: SiteFacts;
}

interface EmployeeHubShellProps {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  /** Batch 47: staffVisibleTo-scoped coworkers for the swap target picker. */
  swapPickerStaffList?: HubStaffEntry[];
  /** Batch 59: training-profile reads for the scheduling clearance warning. */
  api?: ReturnType<typeof useData>["api"];
  /** Agency logo (data URL) for printout headers, from the page's workspace branding. */
  logoDataUrl?: string | null;
  initialTab?: string;
  /** Deep-link subview inside initialTab, from the Settings discovery
   * links: "templates" opens the Binder Board on its Templates view
   * (the binder template editor) instead of the board. Consumed as the
   * BinderBoardTab's initial view on mount; absent on every ordinary
   * navigation, which keeps landing on the board exactly as before. */
  focusSubview?: string;
  /** T571: open the binder on this staff member (Staff page "View assignments"). */
  focusStaffId?: string;
  /** The viewer's active staff-assignment site ids (WorkspaceView). Used to
   * scope the scheduling forms' staff/site options for site-scoped roles. */
  assignmentSiteIds?: string[];
  /** Injected in tests; defaults to the hosted/local open-shift store. */
  openShiftStore?: OpenShiftStore;
  /**
   * T171 tab leg: told whenever the selected tab changes (including the
   * first one), with null for the default tab, so the page can keep the
   * tab in the address and a reload comes back to it.
   */
  onTabChange?: (tab: string | null) => void;
  /** Records a lateness point when a hub clock-in is past the saved minutes. */
  onLateClockIn?: (input: {
    staffId: string;
    scheduledStart: string;
    punchedAt: string;
    sourceKey: string;
  }) => Promise<void>;
}

/* --------------------------------- utils --------------------------------- */

/** The agency calendar day of an instant (never the device-local day). */
function dayStamp(d: Date): string {
  return agencyToday(d);
}

function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

/** Punch / shift times read on the agency clock, whoever is looking. */
function fmtTime(iso: string): string {
  return formatAgencyTime(iso);
}

function fmtDate(iso: string): string {
  return formatAgencyDate(iso);
}

function fmtDateTime(iso: string): string {
  return `${fmtDate(iso)} · ${fmtTime(iso)}`;
}

function fmtHours(minutes: number): string {
  return `${(minutes / 60).toFixed(2)}h`;
}

/**
 * T278: what one timecard line shows. "Missing" is reserved for a shift that
 * is genuinely still open; a repeat clock-in and a stray clock-out are their
 * own lines with no hours, in plain words.
 */
function timecardLineCells(line: TimecardLine): {
  key: string;
  clockIn: ReactNode;
  clockOut: ReactNode;
  hours: string;
  punch: HrPunch;
} {
  if (line.type === "shift") {
    return {
      key: line.in.id,
      clockIn: fmtDateTime(line.in.punchedAt),
      clockOut: line.out ? fmtDateTime(line.out.punchedAt) : <em>Missing</em>,
      hours: fmtHours(line.minutes),
      punch: line.in,
    };
  }
  if (line.type === "repeat_in") {
    return {
      key: line.punch.id,
      clockIn: fmtDateTime(line.punch.punchedAt),
      clockOut: (
        <em>Extra clock-in — already clocked in since {fmtTime(line.openSince.punchedAt)}. No hours counted.</em>
      ),
      hours: fmtHours(0),
      punch: line.punch,
    };
  }
  return {
    key: line.punch.id,
    clockIn: <em>No clock-in recorded. No hours counted.</em>,
    clockOut: fmtDateTime(line.punch.punchedAt),
    hours: fmtHours(0),
    punch: line.punch,
  };
}

/** A fresh duplicate-submission key for one filled-in ledger form (H-04). */
function newSubmissionKey(): string {
  const id =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `adjustment:${id}`;
}

function errMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

function downloadText(filename: string, text: string, mime: string): void {
  downloadBlob(filename, new Blob([text], { type: mime }));
}

function statusClass(status: string): string {
  return `hub-status ${status}`;
}

function staffName(staffList: HubStaffEntry[], userId: string | null): string {
  if (!userId) return "Open shift";
  return staffList.find((s) => s.userId === userId)?.fullName ?? "Unknown staff";
}

/** Who acted on a record; never "Open shift" (that fallback is for shifts). */
function reviewerName(staffList: HubStaffEntry[], userId: string | null): string {
  if (!userId) return "System";
  return staffList.find((s) => s.userId === userId)?.fullName ?? "A reviewer";
}

function siteName(sites: HubSite[], siteId: string | null): string {
  if (!siteId) return "All sites";
  return sites.find((s) => s.id === siteId)?.name ?? "Unknown site";
}

/** One-line shift description for swap lists and notifications. */
function describeShift(shift: HrShift | undefined): string {
  if (!shift) return "Unknown shift";
  return `${shift.title} · ${fmtDateTime(shift.startsAt)} – ${fmtTime(shift.endsAt)}`;
}

/* ------------------- accrual / overtime / swap UI helpers ------------------ */

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  vacation: "Vacation",
  pto: "Earned Time Off",
  sick: "Sick",
  bereavement: "Bereavement",
  unpaid: "Unpaid",
};

const TIME_OFF_STATUS_LABELS: Record<HrTimeOffRequest["status"], string> = {
  pending: "Pending",
  approved: "Approved",
  denied: "Denied",
  cancelled: "Cancelled",
};

/**
 * Plain-English summary of the active overtime rules, e.g.
 * "Overtime after 40 hours per week. Daily overtime after 10 hours in a day.
 * Seventh consecutive day: overtime after 8 hours."
 */
export function describeOvertimeRules(
  rules: Pick<
    HrOvertimeRules,
    | "weeklyThresholdHours"
    | "dailyThresholdHours"
    | "seventhConsecutiveDay"
    | "seventhDayThresholdHours"
  >,
): string {
  const parts: string[] = [
    `Overtime after ${rules.weeklyThresholdHours} hours per week.`,
  ];
  if (rules.dailyThresholdHours != null) {
    parts.push(
      `Daily overtime after ${rules.dailyThresholdHours} hours in a day.`,
    );
  }
  if (rules.seventhConsecutiveDay) {
    parts.push(
      `Seventh consecutive day: overtime after ${rules.seventhDayThresholdHours} hours.`,
    );
  }
  return parts.join(" ");
}

/**
 * Whether `userId` may claim this swap: pending, not their own posting, and
 * open to everyone or targeted at them. (A claimed swap stays "pending"
 * until a manager decides it.)
 */
export function swapClaimable(
  swap: { status: string; requesterId: string; targetStaffId: string | null; acceptedAt?: string | null },
  userId: string,
): boolean {
  if (swap.status !== "pending" || swap.acceptedAt) return false;
  if (swap.requesterId === userId) return false;
  return swap.targetStaffId === null || swap.targetStaffId === userId;
}

/** "0–2 yrs → 3.08h/period" */
export function formatTenureBand(band: AccrualTenureBand): string {
  const range =
    band.maxYears == null
      ? `${band.minYears}+ yrs`
      : `${band.minYears}–${band.maxYears} yrs`;
  return `${range} → ${band.hoursPerPeriod}h/period`;
}

/** Browser client for client-side notification emits; null in tests/local. */
function useNotifyClient() {
  return useMemo(() => createSupabaseBrowserClient(), []);
}

/** Load the agency overtime rules. */
function useOvertimeRules(store: HrStore): HrOvertimeRules | null {
  const [rules, setRules] = useState<HrOvertimeRules | null>(null);
  useEffect(() => {
    let cancelled = false;
    store
      .getOvertimeRules()
      .then((r) => {
        if (!cancelled) setRules(r);
      })
      .catch(() => {
        if (!cancelled) setRules(null);
      });
    return () => {
      cancelled = true;
    };
  }, [store]);
  return rules;
}

/** Pay-period options with the agency overtime rules when present. */
function timecardOptions(
  overtimeRules: HrOvertimeRules | null,
  weekStartsOn: "sunday" | "monday",
): PayPeriodOptions {
  return { weekStartsOn, ...(overtimeRules ? { overtimeRules } : {}) };
}

/** datetime-local value on the agency clock (pairs with agencyInputToIso). */
function toLocalInputValue(iso: string): string {
  return isoToAgencyInput(iso);
}

/* ------------------------------- tab registry ----------------------------- */

interface TabDef {
  id: string;
  label: string;
  icon: typeof Clock;
  /** Permission that gates the tab; undefined = everyone with hub.access. */
  perm?: PermissionKey;
  /** Any-of permissions that also open the tab (union with perm). */
  permAny?: PermissionKey[];
  /** Roles that also open the tab (union with perm) — e.g. the binder
   *  board follows the Binder tab's HR/admin/auditor visibility rule. */
  roleAny?: string[];
  badge?: number;
}

const EMPLOYEE_TABS: TabDef[] = [
  { id: "schedule", label: "My Schedule", icon: CalendarDays },
  { id: "staffing", label: "Staffing", icon: CalendarRange },
  { id: "open-shifts", label: "Open Shifts", icon: CalendarPlus },
  { id: "timeclock", label: "Time Clock", icon: Clock },
  { id: "timecard", label: "My Timecard", icon: FileText },
  { id: "compliance", label: "My Compliance", icon: ShieldCheck },
  { id: "in-home-training", label: "In-Home Training", icon: GraduationCap },
  { id: "binder", label: "New Hire Binder", icon: FolderCheck },
  { id: "points", label: "Points", icon: ClipboardList },
  { id: "performance", label: "Performance", icon: Star },
  { id: "documents", label: "Documents", icon: FolderOpen },
  { id: "timeoff", label: "Time Off", icon: CalendarCheck },
];

const MANAGER_TABS: TabDef[] = [
  { id: "team-schedule", label: "Team Schedule", icon: Users, perm: "hub.manage_schedule" },
  // HR HUB OWNERSHIP (founder decision 2026-10-31): HR owns Payroll,
  // Timecards and Attendance (Paycor model), so the HR role opens those
  // three tabs even when the agency's stored template has not granted
  // the keys yet. Same gate change as PR #213 item 9 — wave 7S carries
  // it so the phone hub's HR doors land on tabs that actually open
  // (batch 103); the two waves converge on the same lines.
  { id: "attendance", label: "Attendance", icon: ClipboardList, perm: "hub.view_team", roleAny: ["hr"] },
  { id: "timecards", label: "Timecards", icon: FileText, perm: "hub.review_timecards", roleAny: ["hr"] },
  // Time exception system (2026-12-18): the exception queue opens on the
  // permission alone — a role default or a per-person grant, never a role.
  { id: "exceptions", label: "Exceptions", icon: AlertOctagon, perm: "timeclock.manage_exceptions" },
  { id: "team-compliance", label: "Team Compliance", icon: ShieldCheck, perm: "hub.view_team" },
  { id: "binder-board", label: "Binder Board", icon: ClipboardCheck, perm: "hub.view_team", roleAny: ["hr", "administrator", "auditor"] },
  { id: "payroll", label: "Payroll", icon: Wallet, perm: "hub.approve_payroll", roleAny: ["hr"] },
  { id: "kiosk", label: "Kiosk", icon: MonitorSmartphone, permAny: ["timeclock.manage_kiosk_credentials", "hub.manage_pay_settings"] },
];

/* --------------------------------- shell ---------------------------------- */

interface BadgeCounts {
  attendance: number;
  timecards: number;
  timeoff: number;
  documents: number;
  /** Critical time exceptions waiting (last 14 days, the viewer's scope). */
  exceptions: number;
}

/**
 * WAVE-7T item 5 (simulation batch 161) — scheduling-form scope.
 *
 * The Team Schedule and Staffing create/edit forms must not offer a
 * site-scoped viewer another house's staff or sites: a Juniper house
 * manager could pick Maple staff in "Assign to" next to an enabled
 * Add shift button, because the hub built its lists from the entire
 * workspace. For house_manager / dsp viewers this returns the form
 * options scoped to their visible homes — membership home + own
 * staff-row home + active assignment sites (mirroring the
 * sitesVisibleTo derivation in src/data/dashboard.ts and the
 * staffVisibleTo model in src/data/dashboard.ts; the site set is
 * hubRowActionScope's, so the form options and the row actions can
 * never disagree) —
 * plus the viewer themselves. Agency-wide roles (administrator,
 * program_manager, hr, nurse, auditor) return null: their forms keep
 * the full lists. Display lists are never scoped —
 * name resolution on existing shifts/patterns is unaffected.
 */
export function hubSchedulingFormScope(
  session: SessionUser,
  staffList: HubStaffEntry[],
  sites: HubSite[],
  assignmentSiteIds: string[] = [],
): { staffList: HubStaffEntry[]; sites: HubSite[] } | null {
  const ids = hubRowActionScope(session, staffList, assignmentSiteIds);
  if (ids === null) return null;
  return {
    staffList: staffList.filter(
      (s) =>
        s.userId === session.userId ||
        (s.siteId != null && ids.has(s.siteId)),
    ),
    sites: sites.filter((s) => ids.has(s.id)),
  };
}

/**
 * WAVE-7T-3 (simulation batches 174/187) — row-action scope for the
 * scheduling surfaces.
 *
 * The Team Schedule list renders Edit/Delete on EVERY dated shift and
 * the Staffing board renders Edit/Deactivate on every pattern, but a
 * site-scoped manager (Juniper HM) could open or delete another house's
 * records from the "All sites" view: the rows were visible agency-wide
 * (display scoping is PR #213's separate concern — rows stay visible)
 * and their actions were ungated. For house_manager / dsp viewers this
 * returns the site ids their row actions may touch — membership home +
 * own staff-row home + active assignment sites, the same derivation
 * hubSchedulingFormScope (PR #237) applies to the create/edit FORM
 * options — that function reads its site set from here, so the two
 * cannot drift. Agency-wide roles (administrator, program_manager, hr,
 * nurse, auditor) return null: their row actions are unchanged.
 */
export function hubRowActionScope(
  session: SessionUser,
  staffList: HubStaffEntry[],
  assignmentSiteIds: string[] = [],
): Set<string> | null {
  if (session.roleKey !== "house_manager" && session.roleKey !== "dsp") {
    return null;
  }
  const ids = new Set<string>();
  if (session.siteId) ids.add(session.siteId);
  const own = staffList.find((s) => s.userId === session.userId);
  if (own?.siteId) ids.add(own.siteId);
  for (const id of assignmentSiteIds) if (id) ids.add(id);
  return ids;
}

/**
 * Whether a viewer with the given row-action scope may act on a row
 * anchored at `siteId`. An unscoped (agency-wide) viewer may act on any
 * row; a scoped viewer only on rows inside their scope — unassigned /
 * agency rows (siteId null) stay agency-wide-only.
 */
export function rowActionAllowed(
  scope: Set<string> | null,
  siteId: string | null,
): boolean {
  if (scope === null) return true;
  return siteId != null && scope.has(siteId);
}

/**
 * WAVE-7T-3 (simulation batch 187) — Timecards staff-picker default.
 *
 * The picker used to initialize on staffList[0] — silently the first
 * roster row (the agency admin in the sim) — so a house manager or HR
 * opening Timecards landed on someone else's timecard and their
 * approvals with it. The review is per-person by design (the picker
 * offers no "All staff" option), so the honest default is the viewer
 * themselves; a viewer who is not on the roster gets no preselection
 * rather than a stranger's timecard. The tab's other picker, Pay
 * period, defaults to the first row too — but periods come back
 * newest-first, so that is a current-period default, not a person trap.
 */
export function defaultTimecardStaffId(
  session: SessionUser,
  staffList: HubStaffEntry[],
): string {
  return staffList.some((s) => s.userId === session.userId)
    ? session.userId
    : "";
}

export function EmployeeHubShell({
  session,
  store,
  staffList,
  sites,
  swapPickerStaffList,
  api,
  logoDataUrl,
  initialTab,
  focusSubview,
  focusStaffId,
  assignmentSiteIds,
  openShiftStore,
  onLateClockIn,
  onTabChange,
}: EmployeeHubShellProps) {
  const can = (key: PermissionKey) => hasPermission(session, key);
  // T664: a leaver stays in staffList (their last timecard still has to be
  // approved and paid, and old rows need their name). Anything that offers
  // people new work, or counts readiness, reads workingStaff.
  const workingStaff = useMemo(() => staffList.filter((s) => !s.deactivated), [staffList]);
  const phoneClockCheck = useMemo(
    () => (api ? () => api.phoneClockAllowed() : undefined),
    [api],
  );
  // D71: does the next punch need a location (every house pinned + locked)?
  const clockLocationCheck = useMemo(
    () => (api ? () => api.clockLocationRequirement() : undefined),
    [api],
  );
  // HR owns Attendance / Timecards / Payroll by role (founder decision
  // 2026-10-31), independent of stored template keys — the render and
  // badge gates below use the same helper as the tab registry's roleAny.
  const canViewTeamHub = hasHubTeamPermission(session, "hub.view_team");
  const canReviewTimecards = hasHubTeamPermission(session, "hub.review_timecards");
  const canApprovePayroll = hasHubTeamPermission(session, "hub.approve_payroll");
  const operating = useOperatingRules(session);
  // Wave 7T-3: scope Team Schedule / Staffing ROW actions for
  // site-scoped viewers (see hubRowActionScope). Display lists and
  // every other tab keep the full lists.
  const rowActionScope = useMemo(
    () => hubRowActionScope(session, staffList, assignmentSiteIds ?? []),
    [session, staffList, assignmentSiteIds],
  );
  // HMs/PMs post for their sites on hub.manage_schedule; agency-wide posting
  // is the administrator's, on the same key. HR holds the key too (founder
  // decision 2026-12-02, replacing WAVE-7T batch 157) and posts by site.
  const canPostAgencyWide =
    can("hub.manage_schedule") && session.roleKey === "administrator";
  // Wave 7T item 5: scope the scheduling forms' staff/site options for
  // site-scoped viewers (see hubSchedulingFormScope). Display lists and
  // every other tab keep the full lists.
  const formScope = useMemo(
    () => hubSchedulingFormScope(session, workingStaff, sites, assignmentSiteIds ?? []),
    [session, workingStaff, sites, assignmentSiteIds],
  );
  const formStaffList = formScope?.staffList ?? workingStaff;
  const formSites = formScope?.sites ?? sites;
  const shiftStore = useMemo(
    () =>
      openShiftStore ??
      createOpenShiftStore({
        agencyId: session.agencyId,
        userId: session.userId,
        fullName: session.fullName,
        canManageSchedule: can("hub.manage_schedule"),
        readOnly: session.roleKey === "auditor",
        canPostAgencyWide,
      }),
    [openShiftStore, session],
  );
  const tabs = useMemo(
    () => [
      // Auditors are excluded from Time Off entirely: it is employment
      // data, not an Individual's compliance record (same principle as
      // Internal Messaging). RLS confines them as defense in depth.
      ...(session.roleKey === "auditor"
        ? EMPLOYEE_TABS.filter((t) => t.id !== "timeoff")
        : EMPLOYEE_TABS),
      ...(canManageCandidateIntake(session)
        ? [{ id: "candidates", label: "Candidates", icon: Users }]
        : []),
      // T263: HR runs the applicant cover sheet; hiring managers complete
      // their section of sheets assigned to them. The RPCs enforce both.
      ...(canRunCoverSheets(session) || canCompleteCoverSheets(session)
        ? [{ id: "cover-sheets", label: "Cover sheets", icon: ClipboardSignature }]
        : []),
      ...MANAGER_TABS.filter(
        (t) =>
          // A manager tab opens when at least one of its SPECIFIED gates
          // matches (union semantics per TabDef). An unspecified gate is
          // not a pass: the old leading "!t.perm ||" clause leaked the
          // employee-tab rule in here and offered the permAny-only Kiosk
          // tab to every role.
          (t.perm !== undefined && can(t.perm)) ||
          (t.permAny?.some((p) => can(p)) ?? false) ||
          (t.roleAny?.includes(session.roleKey) ?? false),
      ),
    ],
    [session],
  );
  const [tab, setTab] = useState(initialTab && tabs.some((t) => t.id === initialTab) ? initialTab : tabs[0]?.id ?? "schedule");
  // T171 tab leg: a tab named while the hub is already open (Back/Forward
  // or a typed #/hub/<tab>, a Settings link to a hub tab) switches to it.
  useEffect(() => {
    if (initialTab && initialTab !== tab && tabs.some((t) => t.id === initialTab)) setTab(initialTab);
    // Only a new intent counts; the user's own tab changes stand.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialTab]);
  // T171 tab leg: report the open tab (null = the default) so the page
  // keeps it in the address.
  const defaultTab = tabs[0]?.id;
  useEffect(() => {
    onTabChange?.(tab === defaultTab ? null : tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, defaultTab]);
  // Sections fade in only after someone taps a tab, never on first paint.
  const [tabTouched, setTabTouched] = useState(false);
  const pickTab = (next: string) => {
    setTab(next);
    setTabTouched(true);
  };
  // T754: twenty tabs in one sideways row were always cut by a phone's edge.
  const phone = usePhoneLayout();
  /** The board's "Open binder" jump: which staff member's binder to open. */
  const [binderFocusId, setBinderFocusId] = useState<string | null>(focusStaffId ?? null);
  /** A candidate record's "Cover sheet" jump: whose sheet to open. */
  const [coverSheetFocus, setCoverSheetFocus] = useState<string | null>(null);
  /** The binder's Performance-section jump: whose file to open. */
  const [performanceFocusId, setPerformanceFocusId] = useState<string | null>(null);
  const [badges, setBadges] = useState<BadgeCounts>({ attendance: 0, timecards: 0, timeoff: 0, documents: 0, exceptions: 0 });
  /** "Fix on the timecard" from the exception queue: whose card to open. */
  const [timecardFocus, setTimecardFocus] = useState<{ staffId: string; workDate: string } | null>(null);
  // For that one visit: Timecards opened by itself later starts on today's period.
  useEffect(() => {
    if (tab !== "timecards") setTimecardFocus(null);
  }, [tab]);
  const [refreshKey, setRefreshKey] = useState(0);
  const refresh = () => setRefreshKey((k) => k + 1);

  // Action-needed counts, computed in-app (there is no push-notification API
  // for these — the badges on the tabs are the notification surface).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const counts: BadgeCounts = { attendance: 0, timecards: 0, timeoff: 0, documents: 0, exceptions: 0 };
      try {
        if (canViewTeamHub) {
          const stamp = centralTodayIso();
          const [shiftsToday, perStaff] = await Promise.all([
            store
              .listShifts(agencyDaysRange(stamp).from, agencyDaysRange(stamp).to)
              .catch(() => [] as HrShift[]),
            Promise.all(
              staffList.map((s) =>
                store
                  .listPunches(s.userId, agencyDaysRange(stamp).from, agencyDaysRange(stamp).to)
                  .catch(() => [] as HrPunch[]),
              ),
            ),
          ]);
          // Punch/shift exception kinds only; timecard_unapproved_at_lock is
          // surfaced on the Timecards tab where approvals are reviewed.
          counts.attendance = detectExceptions({
            punches: perStaff.flat(),
            shifts: shiftsToday,
            timecardApprovals: [],
            payPeriods: [],
            nowIso: new Date().toISOString(),
            lateClockInMinutes: operating.lateClockInMinutes,
          }).length;
        }
        if (canReviewTimecards) {
          const corrections = await store.listPunchCorrections({}).catch(() => []);
          counts.timecards += corrections.filter((c) => c.status === "pending").length;
          const periods = await store.listPayPeriods().catch(() => []);
          // T639: the badge counts the same period the Timecards screen opens
          // on (the current one), never the newest-starting future period.
          const latest = periods.find((p) => p.id === defaultPayPeriodId(periods, agencyToday()));
          if (latest) {
            const approvals = await Promise.all(
              staffList.map((s) =>
                store.getTimecardApproval(latest.id, s.userId).catch(() => null),
              ),
            );
            counts.timecards += approvals.filter((a) => a?.status === "submitted").length;
          }
        }
        if (can("timeclock.manage_exceptions") && store.listTimeExceptions) {
          const rows = await store
            .listTimeExceptions(recentExceptionRange(centralTodayIso()))
            .catch(() => [] as TimeException[]);
          counts.exceptions = timeExceptionTileCounts(rows).critical;
        }
        if (can("hub.approve_time_off")) {
          const reqs = await store.listTimeOffRequests({}).catch(() => []);
          counts.timeoff = timeOffNeedingDecision(reqs, session.userId).length;
        }
        const [docs, acks] = await Promise.all([
          store.listDocuments().catch(() => [] as HrDocument[]),
          store.listDocumentAcks().catch(() => []),
        ]);
        const myAcked = new Set(
          acks.filter((a) => a.staffId === session.userId).map((a) => a.docId),
        );
        counts.documents = docs.filter(
          (d) => d.requiresAck && d.active && !myAcked.has(d.id),
        ).length;
      } catch {
        // Badges are best effort; tabs still render.
      }
      if (!cancelled) setBadges(counts);
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshKey, session.userId, operating.lateClockInMinutes]);

  const tabBadges: Record<string, number> = {
    attendance: badges.attendance,
    timecards: badges.timecards,
    timeoff: badges.timeoff,
    documents: badges.documents,
    exceptions: badges.exceptions,
  };

  return (
    <div className="hub-page">
      <div className="hub-head-band">
        <PageHeading
          eyebrow="HR"
          title="Employee Hub"
          description="Schedules, time clock, timecards, compliance, and HR documents — one place."
        >
          {/* Scores guide entry point (2026-12-10): header level only —
              the tab bodies are untouched. */}
          <HowScoredLink label="Scores & what they mean" className="hub-scores-guide-link" />
        </PageHeading>
      </div>
      <MyEmployeeOnboarding key={session.userId} agencyId={session.agencyId} onOpenBinder={() => {
        setBinderFocusId(null);
        setTab("binder");
      }} />
      <Tabs value={tab} onValueChange={(value) => { if (value !== null) pickTab(value); }}>
      {phone ? (
        <SectionPicker
          className="hub-section-nav"
          label="Employee Hub sections"
          sections={tabs.map((t) => ({ key: t.id, label: t.label, icon: t.icon, badge: tabBadges[t.id] }))}
          currentKey={tab}
          onPick={pickTab}
        />
      ) : (
      <TabsList className="hub-tabs-wrap" aria-label="Employee Hub sections">
        {tabs.map((t) => {
          const Icon = t.icon;
          const badge = tabBadges[t.id] ?? 0;
          return (
            <TabsTab
              key={t.id}
              value={t.id}
              className={({ selected }) => `hub-tab${selected ? " selected" : ""}`}
            >
              <Icon size={20} strokeWidth={2} aria-hidden="true" />
              {t.label}
              {badge > 0 && (
                <span className="hub-badge" aria-label={`${badge} need attention`}>
                  {badge}
                </span>
              )}
            </TabsTab>
          );
        })}
      </TabsList>
      )}

      <div
        className={tabTouched ? "hub-panel is-switching" : "hub-panel"}
        role={phone ? "group" : undefined}
        aria-label={phone ? tabs.find((t) => t.id === tab)?.label : undefined}
      >
        <TabsPanel value="schedule"><MyScheduleTab session={session} store={store} sites={sites} staffList={staffList} swapPickerStaffList={swapPickerStaffList} /></TabsPanel>
        <TabsPanel value="staffing">
          <StaffingTab session={session} store={store} staffList={staffList} sites={sites} formStaffList={formStaffList} formSites={formSites} api={api} rowActionScope={rowActionScope} />
        </TabsPanel>
        <TabsPanel value="open-shifts">
          <OpenShiftsTab
            session={session}
            store={shiftStore}
            sites={sites}
            canPostSite={can("hub.manage_schedule")}
            canPostAgency={canPostAgencyWide}
          />
        </TabsPanel>
        <TabsPanel value="timeclock">
          <TimeClockTab
            session={session}
            store={store}
            onChanged={refresh}
            phoneClockAllowed={phoneClockCheck}
            clockLocation={clockLocationCheck}
            onLateClockIn={onLateClockIn}
          />
        </TabsPanel>
        <TabsPanel value="timecard">
          <MyTimecardTab session={session} store={store} staffList={staffList} onChanged={refresh} />
        </TabsPanel>
        <TabsPanel value="compliance"><MyComplianceTab session={session} store={store} /></TabsPanel>
        <TabsPanel value="in-home-training">
          {tab === "in-home-training" && (
            <InHomeTrainingHubTab
              staff={workingStaff}
              showTeam={can("hub.view_team") || session.roleKey === "hr"}
            />
          )}
        </TabsPanel>
        <TabsPanel value="binder">
          <BinderTab
            key={binderFocusId ?? "self"}
            session={session}
            store={store}
            staffList={staffList}
            onJumpToTab={(id) => setTab(id)}
            initialSubjectId={binderFocusId ?? undefined}
            onOpenPerformance={(staffId) => {
              setPerformanceFocusId(staffId);
              setTab("performance");
            }}
          />
        </TabsPanel>
        <TabsPanel value="points">
          {api && (
            <PointsPanel
              api={api}
              session={session}
              staffNames={new Map(staffList.map((s) => [s.userId, s.fullName]))}
            />
          )}
        </TabsPanel>
        <TabsPanel value="performance">
          <PerformanceTab
            key={performanceFocusId ?? "self"}
            session={session}
            store={store}
            staffList={staffList}
            initialSubjectId={performanceFocusId ?? undefined}
            logoDataUrl={logoDataUrl}
          />
        </TabsPanel>
        <TabsPanel value="binder-board">{(can("hub.view_team") ||
            ["hr", "administrator", "auditor"].includes(session.roleKey)) && 
            <BinderBoardTab
              session={session}
              store={store}
              staffList={workingStaff}
              sites={sites}
              initialView={focusSubview === "templates" ? "templates" : undefined}
              onOpenBinder={(staffId) => {
                setBinderFocusId(staffId);
                setTab("binder");
              }}
            />
          
        }</TabsPanel>
        <TabsPanel value="candidates">
          {canManageCandidateIntake(session) && <CandidateIntakePanel key={session.agencyId} session={session} store={store}
            onOpenBinder={(staffId) => { setBinderFocusId(staffId); setTab("binder"); }}
            onOpenCoverSheet={canRunCoverSheets(session)
              ? (candidateId) => { setCoverSheetFocus(candidateId); setTab("cover-sheets"); }
              : undefined} />}
        </TabsPanel>
        <TabsPanel value="cover-sheets">
          {(canRunCoverSheets(session) || canCompleteCoverSheets(session)) && (
            <CoverSheetsPanel key={session.agencyId} session={session} siteNames={sites.map((site) => site.name)}
              focusCandidateId={coverSheetFocus} onFocusHandled={() => setCoverSheetFocus(null)} />
          )}
        </TabsPanel>
        <TabsPanel value="documents">
          <DocumentsTab
            session={session}
            store={store}
            canManage={can("hub.manage_documents")}
            onChanged={refresh}
          />
        </TabsPanel>
        <TabsPanel value="timeoff">
          <TimeOffTab
            session={session}
            store={store}
            shiftStore={shiftStore}
            staffList={staffList}
            canApprove={can("hub.approve_time_off")}
            canViewTeam={can("hub.view_team") || session.roleKey === "hr"}
            canAdjust={can("hub.manage_pay_settings")}
            onChanged={refresh}
          />
        </TabsPanel>
        <TabsPanel value="team-schedule">{can("hub.manage_schedule") && 
          <TeamScheduleTab session={session} store={store} shiftStore={shiftStore} staffList={staffList} sites={sites} formStaffList={formStaffList} formSites={formSites} api={api} rowActionScope={rowActionScope} />
        
        }</TabsPanel>
        <TabsPanel value="attendance">{canViewTeamHub && 
          <AttendanceTab session={session} store={store} staffList={staffList} sites={sites} canSeeExceptions={can("timeclock.manage_exceptions")} />
        
        }</TabsPanel>
        <TabsPanel value="timecards">{canReviewTimecards && 
          <TimecardsTab
            session={session}
            store={store}
            staffList={staffList}
            sites={sites}
            onChanged={refresh}
            focus={timecardFocus}
          />
        
        }</TabsPanel>
        <TabsPanel value="exceptions">{can("timeclock.manage_exceptions") && (
          <TimeExceptionQueue
            session={session}
            store={store}
            staffList={staffList}
            sites={sites}
            onChanged={refresh}
            onOpenTimecard={
              canReviewTimecards
                ? (staffId, workDate) => {
                    setTimecardFocus({ staffId, workDate });
                    setTab("timecards");
                  }
                : undefined
            }
          />
        )}</TabsPanel>
        <TabsPanel value="team-compliance">{can("hub.view_team") && 
          <TeamComplianceTab
            session={session}
            store={store}
            staffList={workingStaff}
            canManage={can("hub.manage_documents")}
          />
        
        }</TabsPanel>
        <TabsPanel value="payroll">{canApprovePayroll && 
          <PayrollTab session={session} store={store} staffList={staffList} sites={sites} />
        
        }</TabsPanel>
        <TabsPanel value="kiosk">{(can("timeclock.manage_kiosk_credentials") || can("hub.manage_pay_settings")) && 
          <KioskAdmin session={session} store={store} sites={sites} staffList={workingStaff} />
        
        }</TabsPanel>
      </div>
      </Tabs>
    </div>
  );
}

/* ------------------------------ My Schedule ------------------------------- */

function MyScheduleTab({
  session,
  store,
  sites,
  staffList,
  swapPickerStaffList,
}: {
  session: SessionUser;
  store: HrStore;
  sites: HubSite[];
  staffList: HubStaffEntry[];
  /** Batch 47: staffVisibleTo-scoped coworkers for the swap target picker. */
  swapPickerStaffList?: HubStaffEntry[];
}) {
  const [weekOffset, setWeekOffset] = useWeekOffset("mySchedule");
  const [shifts, setShifts] = useState<HrShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // D72: my upcoming published shifts (next 60 days) for the next-shift card
  // and for a notification's deep link to a shift outside this week.
  const [upcoming, setUpcoming] = useState<HrShift[]>([]);
  // T604: house names for my shifts at a house I cannot otherwise read.
  const [extraSiteNames, setExtraSiteNames] = useState<Map<string, string>>(new Map());
  const [reloadKey, setReloadKey] = useState(0);
  // A notification link (#/hub/schedule#shift-<id>) names one shift.
  // A new object per link, so following the same one again goes there again.
  const [focus, setFocus] = useState(() => ({ id: takeShiftFocus() }));
  const focusId = focus.id;
  useEffect(() => {
    const onHash = () => {
      const id = shiftIdFromLink(window.location.hash);
      if (id) setFocus({ id });
    };
    const onFocus = (event: Event) => {
      const id = (event as CustomEvent<string>).detail;
      if (typeof id === "string" && id) setFocus({ id });
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener(SHIFT_FOCUS_EVENT, onFocus);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(SHIFT_FOCUS_EVENT, onFocus);
    };
  }, []);

  const weekStart = addIsoDays(currentWeekStart(), weekOffset * 7);
  const days = useMemo(() => weekDates(weekStart), [weekStart]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const { fromIso, toIso } = coverageQueryWindow(weekStart);
    store
      .listShifts(fromIso, toIso)
      .then((all) => {
        if (cancelled) return;
        // My shifts plus open shifts I could pick up.
        setShifts(
          all.filter(
            (s) => s.status === "published" &&
              (s.staffId === session.userId || s.staffId === null) &&
              days.some((date) => shiftTouchesDate(s.startsAt, s.endsAt, date)),
          ),
        );
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load your schedule."));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, weekStart, days, session.userId, reloadKey]);

  useEffect(() => {
    let cancelled = false;
    const now = Date.now();
    store
      .listShifts(new Date(now - 16 * 3_600_000).toISOString(), new Date(now + 60 * 86_400_000).toISOString())
      .then((all) => {
        if (cancelled) return;
        const mine = all
          .filter((s) => s.status === "published" && s.staffId === session.userId && Date.parse(s.endsAt) > now)
          .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
        setUpcoming(mine);
      })
      .catch(() => {
        if (!cancelled) setUpcoming([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, session.userId, reloadKey]);

  // T604: resolve any of my shifts' houses the workspace list does not name.
  useEffect(() => {
    const missing = [...new Set([...shifts, ...upcoming].map((s) => s.siteId).filter(
      (id): id is string => Boolean(id) && !sites.some((site) => site.id === id) && !extraSiteNames.has(id as string),
    ))];
    if (!missing.length || !store.shiftSiteNames) return;
    let cancelled = false;
    store
      .shiftSiteNames(missing)
      .then((names) => {
        if (!cancelled && names.size) setExtraSiteNames((prev) => new Map([...prev, ...names]));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [shifts, upcoming, sites, store, extraSiteNames]);

  // A deep-linked shift outside this week: jump to its week, once. Jumping
  // again on every change of week left the week buttons doing nothing.
  const jumpedFor = useRef<typeof focus | null>(null);
  useEffect(() => {
    if (!focus.id || jumpedFor.current === focus) return;
    const target = upcoming.find((s) => s.id === focus.id) ?? shifts.find((s) => s.id === focus.id);
    if (!target) return;
    jumpedFor.current = focus;
    setWeekOffset(weeksFromNow(currentWeekStart(new Date(target.startsAt))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, upcoming, shifts]);
  useEffect(() => {
    if (!focusId || loading) return;
    const el = document.getElementById(`shift-${focusId}`);
    if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ block: "center" });
  }, [focusId, loading, shifts]);

  const shiftSite = (siteId: string | null) =>
    siteId
      ? sites.find((site) => site.id === siteId)?.name ?? extraSiteNames.get(siteId) ?? "House not available"
      : "House not set";

  const acknowledge = async (shift: HrShift) => {
    if (!store.acknowledgeShift) return;
    setBusyId(shift.id);
    setError("");
    try {
      await store.acknowledgeShift(shift.id);
      setNotice(`Thanks. Your manager can see you have seen ${shiftWhen(shift.startsAt, shift.endsAt)}.`);
      setReloadKey((key) => key + 1);
    } catch (err) {
      setError(errMessage(err, "Could not confirm the shift."));
    } finally {
      setBusyId(null);
    }
  };

  const next = upcoming[0] ?? null;

  // Read-only recurring patterns for this staff member.
  const [patterns, setPatterns] = useState<HrStaffingPattern[]>([]);
  useEffect(() => {
    let cancelled = false;
    store
      .listStaffingPatterns({ staffId: session.userId })
      .then((p) => {
        if (!cancelled) setPatterns(p);
      })
      .catch(() => {
        if (!cancelled) setPatterns([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, session.userId]);

  return (
    <section className="hub-card" aria-label="My schedule">
      <NextShiftCard
        shift={next}
        siteName={next ? shiftSite(next.siteId) : null}
        busy={busyId === next?.id}
        onAcknowledge={next && store.acknowledgeShift ? () => void acknowledge(next) : undefined}
      />
      <div className="hub-row">
        <div>
          <h2>My Schedule</h2>
          <p className="hub-sub">
            Week of {fmtDate(weekStart)} — your shifts and open shifts. You get a notification the moment you are scheduled, and reminders the day before and an hour before.
          </p>
        </div>
        <div className="hub-week-nav">
          <button className="hub-btn" onClick={() => setWeekOffset((o) => o - 1)} aria-label="Previous week">
            <ChevronLeft size={18} />
          </button>
          <button className="hub-btn" onClick={() => setWeekOffset(0)}>This week</button>
          <button className="hub-btn" onClick={() => setWeekOffset((o) => o + 1)} aria-label="Next week">
            <ChevronRight size={18} />
          </button>
        </div>
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {notice && <p className="sched-saved" role="status"><Check size={18} aria-hidden="true" /> {notice}</p>}
      {loading ? (
        <p>Loading schedule…</p>
      ) : shifts.length === 0 ? (
        <Empty title="No shifts this week" text="Nothing scheduled for you this week." mark="quiet" />
      ) : (
        days.map((stamp) => {
          const dayShifts = shifts.filter((s) => shiftTouchesDate(s.startsAt, s.endsAt, stamp));
          if (!dayShifts.length) return null;
          return (
            <div className="hub-day-group" key={stamp}>
              <h3>{dayHeading(stamp)}</h3>
              <ul className="hub-list">
                {dayShifts.map((s) => (
                  <li
                    className={`hub-list-item${s.id === focusId ? " is-focused" : ""}`}
                    key={s.id}
                    id={`shift-${s.id}`}
                  >
                    <div className="hub-item-main">
                      <span className="hub-item-title">
                        {shiftTimeOnDate(s.startsAt, s.endsAt, stamp)} · {s.title}
                      </span>
                      <span className="hub-item-sub">
                        {shiftSite(s.siteId)}
                        {s.staffId !== null
                    ? ""
                    : Date.parse(s.startsAt) > Date.now()
                      ? " · Open shift, not offered for pick up yet. Ask your manager."
                      : " · Open shift"}
                        {s.notes ? ` · ${shiftNotesForDisplay(s.notes)}` : ""}
                      </span>
                      {s.staffId === session.userId && <ShiftAckLine shift={s} />}
                    </div>
                    {s.staffId === null && <span className={statusClass("open")}>Open</span>}
                    {s.staffId === session.userId && !s.acknowledgedAt && store.acknowledgeShift && Date.parse(s.endsAt) > Date.now() && (
                      <button
                        type="button"
                        className="hub-btn primary sched-tap"
                        disabled={busyId === s.id}
                        onClick={() => void acknowledge(s)}
                      >
                        <Check size={16} aria-hidden="true" /> Got it
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })
      )}
      <h3 style={{ margin: "20px 0 8px" }}>My recurring schedule</h3>
      {patterns.length === 0 ? (
        <p className="hub-sub">No recurring pattern assigned to you yet.</p>
      ) : (
        <ul className="hub-list">
          {patterns.map((p) => (
            <StaffingPatternRow
              key={p.id}
              pattern={p}
              staffList={[]}
              sites={sites}
              editable={false}
              onEdit={() => {}}
              onToggleActive={() => {}}
            />
          ))}
        </ul>
      )}
      <SwapBoard session={session} store={store} staffList={staffList} pickerStaffList={swapPickerStaffList} />
    </section>
  );
}

/* --------------------------- shift swap board ----------------------------- */

/**
 * Employee shift-swap board. Post one of my upcoming shifts for swap (open
 * claim, targeted at one coworker, or a direct two-shift exchange), claim
 * coworkers' open/targeted swaps, and cancel my own pending requests.
 * Renders a "being set up" note until the phase-2 store surface exists.
 */
function SwapBoard({
  session,
  store,
  staffList,
  pickerStaffList,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  /**
   * Batch 47: coworkers this viewer may target with a swap — the
   * staffVisibleTo-scoped subset of staffList. Name lookups for existing
   * swap rows keep the full staffList; only the target pickers scope.
   */
  pickerStaffList?: HubStaffEntry[];
}) {
  const targetChoices = pickerStaffList ?? staffList;
  const notifyClient = useNotifyClient();
  // Wave 6 item 3: auditors are read-only everywhere (founder rule:
  // auditors see everything, change nothing) — the board stays visible
  // but offers them no post / claim / cancel actions, and the HrStore
  // refuses the same writes if called directly.
  const readOnlyAuditor = session.roleKey === "auditor";
  const [swaps, setSwaps] = useState<HrShiftSwap[]>([]);
  const [shifts, setShifts] = useState<HrShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [offeredId, setOfferedId] = useState("");
  const [onBehalfId, setOnBehalfId] = useState("");
  const [notice, setNotice] = useState("");
  const [requestedId, setRequestedId] = useState("");
  const [targetId, setTargetId] = useState("");
  const [targetShifts, setTargetShifts] = useState<HrShift[]>([]);

  const load = () => {
    setLoading(true);
    setError("");
    loadSwapsWithShifts(store, (s) => s.status === "pending" || s.requesterId === session.userId)
      .then((read) => {
        setSwaps(read.swaps);
        setShifts(read.shifts);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load shift swaps."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  // The exchange shift in a direct two-shift swap belongs to the target
  // coworker (the store validates ownership), so load their upcoming
  // published shifts when a target is chosen.
  useEffect(() => {
    if (targetId === "") {
      setTargetShifts([]);
      setRequestedId("");
      return;
    }
    let cancelled = false;
    const now = Date.now();
    store
      .listShifts(
        new Date(now).toISOString(),
        new Date(now + 60 * 86_400_000).toISOString(),
      )
      .then((all) => {
        if (cancelled) return;
        const nowIso = new Date(now).toISOString();
        setTargetShifts(
          all.filter(
            (s) =>
              s.staffId === targetId &&
              s.status === "published" &&
              s.startsAt > nowIso,
          ),
        );
      })
      .catch(() => {
        if (!cancelled) setTargetShifts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store, targetId]);

  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  // T651: a schedule manager can post for someone they schedule.
  const canPostForStaff = !readOnlyAuditor && hasPermission(session, "hub.manage_schedule");
  const posterId = canPostForStaff && onBehalfId ? onBehalfId : session.userId;
  const forStaff = posterId !== session.userId;
  const offer = swapOffer({ shifts, swaps, staffId: posterId });
  const offerNote = swapOfferNote(offer, forStaff ? staffName(staffList, posterId) : null);
  const expiredReason = (s: HrShiftSwap) => swapExpiredReason({ swap: s, shifts });
  const openSwaps = swaps.filter(
    (s) =>
      (s.targetStaffId === null || s.targetStaffId === session.userId) &&
      swapStillPending({ swap: s, shifts }),
  );
  // T807: whoever was asked keeps the record of it. One left open to everyone
  // stays with its owner, below, and with the manager.
  const expiredForMe = swaps.filter((s) => s.targetStaffId === session.userId && expiredReason(s));
  const myRequests = swaps.filter((s) => s.requesterId === session.userId);

  const notifyManagers = (swapId: string, offered: HrShift | undefined) => {
    if (!notifyClient) return;
    const title = "Shift swap requested";
    const body = `${staffName(staffList, session.userId)} offered ${describeShift(offered)} for swap.`;
    for (const roleKey of ["house_manager", "program_manager"]) {
      void emitHrEvent(
        notifyClient,
        swapRequestedPayload({
          agencyId: session.agencyId,
          roleKey,
          swapId,
          title,
          body,
        }),
      );
    }
  };

  const postSwap = async () => {
    const input: ShiftSwapInput = {
      offeredShiftId: offeredId,
      requestedShiftId: requestedId || null,
      targetStaffId: targetId || null,
      ...(forStaff ? { onBehalfOfStaffId: posterId } : {}),
    };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      // The store validates the swap (past shifts, overlaps, self-target)
      // and throws user-facing errors, shown inline below.
      const created = await store.createShiftSwap(input);
      // For someone else, the server tells that person and the target.
      if (!forStaff) {
        const offered = shiftById.get(created.offeredShiftId);
        notifyManagers(created.id, offered);
        if (notifyClient && created.targetStaffId) {
          void emitHrEvent(
            notifyClient,
            swapRequestedPayload({
              agencyId: session.agencyId,
              userId: created.targetStaffId,
              swapId: created.id,
              title: "You were asked to take a shift",
              body: `${staffName(staffList, session.userId)} asked you to take ${describeShift(offered)}. Accept it on the swap board in My Schedule. It is not yours until a manager approves.`,
            }),
          );
        }
      }
      setNotice(
        forStaff
          ? `Posted for ${staffName(staffList, posterId)}. They still work the shift until the swap is approved in Team Schedule.`
          : "Posted. You still work the shift until a manager approves the swap.",
      );
      setOfferedId("");
      setRequestedId("");
      setTargetId("");
      load();
    } catch (err) {
      setError(errMessage(err, "Could not post the swap."));
    } finally {
      setBusy(false);
    }
  };

  const claim = async (swap: HrShiftSwap) => {
    // Client-side pre-check with the real validator (catches started shifts
    // and self-claims early); the store re-validates authoritatively,
    // including overlap windows, and throws user-facing errors.
    const offered = shiftById.get(swap.offeredShiftId);
    const problems = offered
      ? validateShiftSwap({
          offeredShift: offered,
          requesterId: swap.requesterId,
          requesterShifts: [],
          claimerId: session.userId,
          claimerShifts: [],
          claimedShift: swap.requestedShiftId
            ? (shiftById.get(swap.requestedShiftId) ?? null)
            : null,
          nowIso: new Date().toISOString(),
        })
      : ["Shift details are unavailable."];
    if (problems.length > 0) {
      setError(problems.join(" "));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await store.claimShiftSwap(swap.id, session.userId);
      if (notifyClient) {
        void emitHrEvent(
          notifyClient,
          // Not an approval, and not under its key: that would swallow the real one.
          {
            ...swapRequestedPayload({
              agencyId: session.agencyId,
              userId: swap.requesterId,
              swapId: updated.id,
              title: "Your shift swap was accepted",
              body: `${staffName(staffList, session.userId)} said yes to ${describeShift(shiftById.get(updated.offeredShiftId))}. You still work it until a manager approves.`,
            }),
            dedupeKey: dedupeKeyFor("hr.swap_requested", updated.id, "accepted", updated.acceptedAt ?? ""),
          },
        );
      }
      load();
    } catch (err) {
      // What refused it may have changed the board too, so show it as it is now.
      load();
      setError(errMessage(err, "Could not claim the swap."));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (id: string) => {
    setBusy(true);
    setError("");
    try {
      await store.cancelShiftSwap(id);
      load();
    } catch (err) {
      setError(errMessage(err, "Could not cancel the swap."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Shift swaps">
      <h3 style={{ margin: "20px 0 8px" }}>Shift swap board</h3>
      <p className="hub-sub">
        Offer one of your upcoming shifts for swap — leave it open for anyone,
        target a coworker, or propose a direct two-shift exchange.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {readOnlyAuditor && (
        <p className="hub-sub">
          Auditors can view the swap board but cannot post, claim, or cancel swaps.
        </p>
      )}
      {notice && <p className="sched-saved" role="status"><Check size={18} aria-hidden="true" /> {notice}</p>}
      {!readOnlyAuditor && (
      <div className="hub-inline-form" style={{ marginBottom: 20 }}>
        <h3>Post a shift for swap</h3>
        <p className="hub-sub">
          A shift can be offered when it is published and has not started. A manager approves before anyone&rsquo;s schedule changes.
        </p>
        <div className="hub-form">
          {canPostForStaff && (
            <label>
              Whose shift
              <AppSelect
                value={onBehalfId}
                onChange={(next) => {
                  setOnBehalfId(next);
                  setOfferedId("");
                  setRequestedId("");
                  setTargetId("");
                }}
                options={[
                  { value: "", label: "My own shift" },
                  ...targetChoices
                    .filter((s) => s.userId !== session.userId)
                    .map((s) => ({ value: s.userId, label: hubStaffLabel(s, targetChoices) })),
                ]}
              />
            </label>
          )}
          <label>
            {forStaff ? "Their shift to offer" : "My shift to offer"}
            <AppSelect
              value={offeredId}
              onChange={setOfferedId}
              options={[
                { value: "", label: "Pick a shift…" },
                ...offer.eligible.map((s) => ({ value: s.id, label: describeShift(s) })),
              ]}
            />
          </label>
          <label>
            Request in exchange (optional)
            <AppSelect
              value={requestedId}
              onChange={setRequestedId}
              disabled={targetId === ""}
              options={[
                { value: "", label: "Open claim — no specific shift" },
                ...targetShifts
                  .filter((s) => s.id !== offeredId)
                  .map((s) => ({ value: s.id, label: describeShift(s) })),
              ]}
            />
          </label>
          <label>
            Target coworker (optional)
            <AppSelect
              value={targetId}
              onChange={setTargetId}
              options={[
                { value: "", label: "Open to everyone" },
                ...targetChoices
                  .filter((s) => s.userId !== posterId)
                  .map((s) => ({ value: s.userId, label: hubStaffLabel(s, targetChoices) })),
              ]}
            />
          </label>
          {!loading && offerNote && <p className="hub-form-wide hub-sub" role="status">{offerNote}</p>}
          <p className="hub-form-wide hub-sub">
            {targetId === ""
              ? "Choose a target coworker above to request a direct two-shift exchange."
              : "Direct swap: the coworker above gives up the selected shift in exchange. Leave it blank for a one-sided claim."}
          </p>
        </div>
        <div className="hub-form-actions">
          <button className="hub-btn primary" disabled={busy || !offeredId} onClick={postSwap}>
            <ArrowLeftRight size={16} /> Post swap
          </button>
        </div>
      </div>
      )}
      <h3>Open swaps</h3>
      {loading ? (
        <p>Loading swaps…</p>
      ) : openSwaps.length === 0 ? (
        <Empty title="No open swaps" text="Nothing posted for swap right now." mark="quiet" />
      ) : (
        <ul className="hub-list">
          {openSwaps.map((s) => {
            const accepted = Boolean(s.acceptedAt) && s.targetStaffId === session.userId;
            const blocker = readOnlyAuditor || accepted ? null : swapClaimBlocker({ swap: s, shifts, userId: session.userId });
            return (
            <li className="hub-list-item" key={s.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {staffName(staffList, s.requesterId)} offers {describeShift(shiftById.get(s.offeredShiftId))}
                </span>
                <span className="hub-item-sub">
                  {s.requestedShiftId
                    ? `Wants in exchange: ${describeShift(shiftById.get(s.requestedShiftId))}`
                    : "Open claim — pick up this shift"}
                  {s.targetStaffId ? ` · Targeted at you` : ""}
                  {s.postedBy && s.postedBy !== s.requesterId ? " · Posted by a manager" : ""}
                </span>
                {blocker && (
                  <span className="open-shift-why"><Info size={18} aria-hidden="true" /> {blocker}</span>
                )}
                {accepted && (
                  <span className="open-shift-why"><Check size={18} aria-hidden="true" /> You accepted. It is not your shift until a manager approves the swap.</span>
                )}
              </div>
              <div className="hub-row">
                <span className={statusClass(s.status)}>{s.status}</span>
                {!readOnlyAuditor && !blocker && swapClaimable(s, session.userId) && (
                  <button className="hub-btn primary" disabled={busy} onClick={() => claim(s)}>
                    <Check size={16} /> {s.targetStaffId ? "Accept" : "Claim"}
                  </button>
                )}
              </div>
            </li>
            );
          })}
        </ul>
      )}
      {!loading && <ExpiredSwaps heading="Expired swaps offered to you" swaps={expiredForMe} shifts={shifts} staffList={staffList} />}
      <h3 style={{ marginTop: 20 }}>My swap requests</h3>
      {loading ? (
        <p>Loading…</p>
      ) : myRequests.length === 0 ? (
        <p className="hub-sub">You haven't posted any swaps.</p>
      ) : (
        <ul className="hub-list">
          {myRequests.map((s) => {
            const expired = expiredReason(s);
            return (
            <li className="hub-list-item" key={s.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  Offering {describeShift(shiftById.get(s.offeredShiftId))}
                </span>
                <span className="hub-item-sub">
                  {s.requestedShiftId
                    ? `For: ${describeShift(shiftById.get(s.requestedShiftId))}`
                    : s.targetStaffId
                      ? `Targeted at ${staffName(staffList, s.targetStaffId)}`
                      : "Open claim"}
                  {s.decisionNote ? ` · Manager: ${s.decisionNote}` : ""}
                </span>
                {expired && <ExpiredWhy reason={expired} />}
              </div>
              <div className="hub-row">
                <span className={statusClass(expired ? "expired" : s.status)}>{expired ? "Expired" : s.status}</span>
                {!readOnlyAuditor && !expired && s.status === "pending" && s.requesterId === session.userId && (
                  <button className="hub-btn" disabled={busy} onClick={() => cancel(s.id)}>
                    <X size={16} /> Cancel
                  </button>
                )}
              </div>
            </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** T807: said beside every swap that can no longer go ahead. Icon and words. */
function ExpiredWhy({ reason }: { reason: string }) {
  return <span className="open-shift-why"><Clock size={18} aria-hidden="true" /> {reason}</span>;
}

/** Swaps whose shift passed with no decision: kept to read, nothing left to press. */
function ExpiredSwaps({
  heading,
  swaps,
  shifts,
  staffList,
}: {
  heading: string;
  swaps: HrShiftSwap[];
  shifts: HrShift[];
  staffList: HubStaffEntry[];
}) {
  const [all, setAll] = useState(false);
  if (swaps.length === 0) return null;
  const shiftOf = (id: string) => shifts.find((shift) => shift.id === id);
  return (
    <>
      <h3 style={{ marginTop: 20 }}>{heading} ({swaps.length})</h3>
      <ul className="hub-list">
        {(all ? swaps : swaps.slice(0, EXPIRED_SWAPS_SHOWN)).map((s) => (
          <li className="hub-list-item" key={s.id}>
            <div className="hub-item-main">
              <span className="hub-item-title">
                {staffName(staffList, s.requesterId)} offered {describeShift(shiftOf(s.offeredShiftId))}
              </span>
              <span className="hub-item-sub">
                {s.requestedShiftId ? `Asked for in exchange: ${describeShift(shiftOf(s.requestedShiftId))}` : "No exchange requested"}
                {s.targetStaffId
                  ? ` · ${staffName(staffList, s.targetStaffId)} ${s.acceptedAt ? "accepted" : "was asked"}`
                  : " · Nobody claimed it"}
              </span>
              <ExpiredWhy reason={swapExpiredReason({ swap: s, shifts }) ?? ""} />
            </div>
            <span className={statusClass("expired")}>Expired</span>
          </li>
        ))}
      </ul>
      {!all && swaps.length > EXPIRED_SWAPS_SHOWN && (
        <button className="hub-btn" onClick={() => setAll(true)}>Show all {swaps.length} expired swaps</button>
      )}
    </>
  );
}
const EXPIRED_SWAPS_SHOWN = 5;

/* --------------------------------- Staffing --------------------------------- */

/**
 * Staffing tab: the recurring weekly schedule board. Everyone with hub.access
 * can read it; only hub.manage_staffing holders get the config form and the
 * edit/deactivate controls (editing is gated in-app).
 */
function StaffingTab({
  session,
  store,
  staffList,
  sites,
  formStaffList,
  formSites,
  api,
  rowActionScope,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  /** Wave 7T item 5: options for the pattern config form, scoped to the
   * viewer's visible homes for site-scoped roles. The board's display
   * lists stay unscoped. */
  formStaffList?: HubStaffEntry[];
  formSites?: HubSite[];
  api?: ReturnType<typeof useData>["api"];
  /** Wave 7T-3: site ids a site-scoped viewer may act on; null = agency-wide. */
  rowActionScope?: Set<string> | null;
}) {
  const canManage = hasPermission(session, "hub.manage_staffing");
  const [patterns, setPatterns] = useState<HrStaffingPattern[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<HrStaffingPattern | null>(null);
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");

  const load = () => {
    setLoading(true);
    setError("");
    store
      .listStaffingPatterns({})
      .then((p) => {
        setPatterns(p);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load staffing patterns."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const handleSave = async (input: HrStaffingPatternInput) => {
    setBusy(true);
    setFormError("");
    try {
      if (editing) await store.updateStaffingPattern(editing.id, input);
      else await store.createStaffingPattern(input);
      setFormOpen(false);
      setEditing(null);
      load();
    } catch (err) {
      setFormError(errMessage(err, "Could not save the staffing pattern."));
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (pattern: HrStaffingPattern) => {
    setBusy(true);
    try {
      await store.setStaffingPatternActive(pattern.id, !pattern.active);
      load();
    } catch (err) {
      setError(errMessage(err, "Could not update the staffing pattern."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="Staffing">
      <div className="hub-row">
        <div>
          <h2>Staffing</h2>
          <p className="hub-sub">
            Recurring weekly assignments — who works where, every week. Dated
            shifts remain the source of truth for actual coverage.
          </p>
        </div>
        {canManage && (
          <button
            className="hub-btn primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus size={18} /> Add pattern
          </button>
        )}
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {formError && <div className="hub-error" role="alert">{formError}</div>}
      {formOpen && canManage && (
        <div className="hub-inline-form" style={{ marginBottom: 16 }}>
          <h3>{editing ? "Edit staffing pattern" : "New staffing pattern"}</h3>
          <StaffingConfigForm
            staffList={formStaffList ?? staffList}
            sites={formSites ?? sites}
            initial={editing}
            busy={busy}
            api={api}
            onSave={handleSave}
            onCancel={() => {
              setFormOpen(false);
              setEditing(null);
            }}
          />
        </div>
      )}
      {!canManage && (
        <p className="hub-sub">
          Read-only view — your manager configures these patterns.
        </p>
      )}
      <StaffingBoard
        patterns={patterns}
        staffList={staffList}
        sites={sites}
        editable={canManage}
        canActOnPattern={(p) => rowActionAllowed(rowActionScope ?? null, p.siteId)}
        loading={loading}
        error=""
        onEdit={(p) => {
          setEditing(p);
          setFormOpen(true);
        }}
        onToggleActive={toggleActive}
      />
    </section>
  );
}

/* ------------------------------- Time Clock -------------------------------- */

export function TimeClockTab({
  session,
  store,
  onChanged,
  initialGrant,
  phoneClockAllowed,
  clockLocation,
  readLocation,
  onLateClockIn,
}: {
  session: SessionUser;
  store: HrStore;
  onChanged: () => void;
  /** Test/SSR seed for the remote-punch grant check. */
  initialGrant?: "allowed" | "denied" | "house_off";
  /** House phone clock: false when the person's home has it turned off. */
  phoneClockAllowed?: () => Promise<boolean>;
  /** D71 GPS clock-in: does the punch need a location? */
  clockLocation?: () => Promise<ClockLocationRequirement>;
  /** Test seam: how the phone's position is read (default: the device). */
  readLocation?: PositionReader;
  onLateClockIn?: (input: {
    staffId: string;
    scheduledStart: string;
    punchedAt: string;
    sourceKey: string;
  }) => Promise<void>;
}) {
  const [punches, setPunches] = useState<HrPunch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The punch just saved: once the reloaded list shows it, its row gets
  // one soft confirm ring, then the mark clears. Keyed on the punch id so
  // a slow reload never rings the previous punch.
  const [ringPunchId, setRingPunchId] = useState<string | null>(null);
  const ringShown = ringPunchId != null && punches.some((p) => p.id === ringPunchId);
  useEffect(() => {
    if (!ringShown) return;
    const timer = window.setTimeout(() => setRingPunchId(null), 1200);
    return () => window.clearTimeout(timer);
  }, [ringShown]);
  /**
   * Remote-punch grant state for this staff member. "unknown" while the
   * grant is being checked; "allowed" when they hold a hub.remote_punch
   * grant (or the store predates the grant surface — legacy behavior keeps
   * punching available); "denied" replaces the punch buttons with the
   * kiosk message. "house_off" means the home turned phone clock-in off.
   */
  const [grant, setGrant] = useState<"unknown" | "allowed" | "denied" | "house_off">(
    () =>
      initialGrant ??
      (phoneClockAllowed || isRemotePunchAvailable(store) ? "unknown" : "allowed"),
  );

  const stamp = centralTodayIso();

  useEffect(() => {
    let cancelled = false;
    if (initialGrant) return;
    resolvePunchAccess(store, session.userId, phoneClockAllowed).then((next) => {
      if (!cancelled) setGrant(next);
    });
    return () => {
      cancelled = true;
    };
  }, [store, session.userId, initialGrant, phoneClockAllowed]);

  const load = () => {
    setLoading(true);
    setError("");
    // T544: real Central-day instants plus the kiosk lookback, so an
    // evening (or last night's) open clock-in is found and can be closed.
    const window = punchStateWindow();
    store
      .listPunches(session.userId, window.from, window.to)
      .then((p) => {
        setPunches(p);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load today's punches."));
        setLoading(false);
      });
  };

  useEffect(load, [store, session.userId, stamp]);

  const view = selfClockView(punches);
  const clockedIn = view.clockedIn;

  const [locating, setLocating] = useState(false);
  // D71: said after a punch that saved without a location.
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const asksLocation = useClockLocationNeeded(clockLocation);
  const waitReason = punchWaitReason({ loading, access: grant, clockedIn });

  const act = async (kind: "in" | "out") => {
    setBusy(true);
    setError("");
    setLocationNote(null);
    try {
      // D71: read the location at the punch moment, only when a house asks
      // for it. No location never stops the punch; the database decides.
      setLocating(Boolean(clockLocation));
      const prepared = await preparePunchLocation({ requirement: clockLocation, read: readLocation });
      setLocating(false);
      if (kind === "in") {
        const punch = await store.clockIn(undefined, prepared.location);
        setRingPunchId(punch.id);
        setLocationNote(missingLocationNote("in", prepared.status, punch));
        if (onLateClockIn) {
          try {
            const day = punchDayRange();
            const shifts = await store.listShifts(day.from, day.to);
            const scheduled = shifts
              .filter((shift) => shift.staffId === session.userId && shift.status !== "cancelled")
              .sort(
                (a, b) =>
                  Math.abs(Date.parse(a.startsAt) - Date.parse(punch.punchedAt)) -
                  Math.abs(Date.parse(b.startsAt) - Date.parse(punch.punchedAt)),
              )[0];
            if (scheduled) {
              await onLateClockIn({
                staffId: session.userId,
                scheduledStart: scheduled.startsAt,
                punchedAt: punch.punchedAt,
                sourceKey: `late_clock_in:${punch.id}`,
              });
            }
          } catch {
            // The punch is already saved. A missing schedule must not undo it.
          }
        }
      } else {
        const punch = await store.clockOut(undefined, prepared.location);
        setRingPunchId(punch.id);
        setLocationNote(missingLocationNote("out", prepared.status, punch));
      }
      onChanged();
      load();
    } catch (err) {
      setError(errMessage(err, kind === "in" ? "Could not clock in." : "Could not clock out."));
    } finally {
      setLocating(false);
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="Time clock">
      <h2>Time Clock</h2>
      <p className="hub-sub">
        {clockedIn
          ? `Clocked in since ${view.sinceIso ? kioskStartLabel(view.sinceIso) : "earlier"}.`
          : loading
            ? "Loading today's punches…"
            : "You are clocked out."}{" "}
        Today: {fmtDate(stamp)}
      </p>
      {!loading && view.openFromEarlierDay && (
        <p className="hub-sub" role="note">
          This clock-in started on an earlier day. Clock out to close it, then
          ask your manager to correct the time if it is wrong.
        </p>
      )}
      {error && <div className="hub-error" role="alert">{error}</div>}
      {grant === "house_off" ? (
        <div className="hub-inline-form" role="note">
          <p className="hub-sub" style={{ margin: 0 }}>
            {PHONE_CLOCK_OFF_MESSAGE}
          </p>
        </div>
      ) : grant === "denied" ? (
        <div className="hub-inline-form" role="note">
          <p className="hub-sub" style={{ margin: 0 }}>
            Clock in on the house kiosk laptop
          </p>
          <p className="hub-sub">
            Remote punching from a personal device isn't enabled for your
            account. Use the kiosk at your work site instead.
          </p>
        </div>
      ) : (
        <>
          <button
            className={`hub-clock-btn${clockedIn ? " clock-out" : ""}`}
            disabled={busy || waitReason !== null}
            aria-describedby={waitReason ? "clock-wait-reason" : undefined}
            onClick={() => act(clockedIn ? "out" : "in")}
          >
            <Clock size={28} aria-hidden="true" />
            {locating ? "Checking your location…" : busy ? "Saving…" : clockedIn ? "Clock Out" : "Clock In"}
          </button>
          {waitReason && !busy && <p id="clock-wait-reason" className="hub-clock-note" role="status">{waitReason}</p>}
        </>
      )}
      {locationNote ? (
        <p className="hub-clock-note" role="status">{locationNote}</p>
      ) : (
        asksLocation &&
        (grant === "allowed" || grant === "unknown") && <p className="hub-sub">{CLOCK_LOCATION_EXPLAINER}</p>
      )}
      <h3 style={{ margin: "20px 0 8px" }}>Today's punches</h3>
      {loading ? (
        <p>Loading…</p>
      ) : view.punches.length === 0 ? (
        <Empty title="No punches today" text="Clock in to start your shift." mark="quiet" />
      ) : (
        <ul className="hub-list">
          {[...view.punches].reverse().map((p) => (
            <li
              className={p.id === ringPunchId ? "hub-list-item cr-confirmed" : "hub-list-item"}
              key={p.id}
            >
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {p.kind === "in" ? "Clock in" : "Clock out"} ·{" "}
                  {view.openFromEarlierDay ? kioskStartLabel(p.punchedAt) : fmtTime(p.punchedAt)}
                </span>
                {p.note && <span className="hub-item-sub">{p.note}</span>}
              </div>
              <span className={statusClass(p.kind === "in" ? "submitted" : "complete")}>
                {p.kind === "in" ? "In" : "Out"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------- My Timecard ------------------------------- */

/** T459: punches whose agency day falls in the period (the server's set). */
function periodPunchCount(punches: readonly HrPunch[], period: Pick<HrPayPeriod, "startsOn" | "endsOn">): number {
  return punches.filter((p) => {
    const day = dateKeyOf(p.punchedAt, "America/Chicago");
    return day >= period.startsOn && day <= period.endsOn;
  }).length;
}

/**
 * T531: who sets up pay periods, in words that match the viewer's own
 * permissions (D64: HR and administrators by default, grantable).
 */
const coversDay = (p: Pick<HrPayPeriod, "startsOn" | "endsOn">, day: string) => p.startsOn <= day && day <= p.endsOn;

function noPayPeriodsText(session: SessionUser): string {
  return hasPermission(session, "payroll.create_period")
    ? "Create the first one under Payroll."
    : "Pay periods appear here once HR or an administrator sets one up.";
}

/**
 * The agency's pay periods, and whether they have been read yet (T812): an
 * empty list is only "No pay periods yet" once the store has said so.
 * `onRead` runs with each answer, in the same update.
 */
function usePayPeriods(store: HrStore, onRead: (periods: HrPayPeriod[]) => void) {
  const [periods, setPeriods] = useState<HrPayPeriod[]>([]);
  const [read, setRead] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    store.listPayPeriods().then(
      (rows) => {
        if (cancelled) return;
        setPeriods(rows);
        setRead("ready");
        onRead(rows);
      },
      () => {
        if (cancelled) return;
        setPeriods([]);
        setRead("failed");
      },
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, attempt]);
  const retry = () => {
    setRead("loading");
    setAttempt((n) => n + 1);
  };
  return { periods, read, retry };
}

/** What stands in for a timecard until its pay periods are read. */
function PayPeriodsPending({ read, onRetry }: { read: "loading" | "failed"; onRetry: () => void }) {
  if (read === "loading") return <p role="status">Loading pay periods…</p>;
  return (
    <>
      <p role="alert">Pay periods could not be loaded.</p>
      <button type="button" className="hub-btn" onClick={onRetry}>Try again</button>
    </>
  );
}

export function MyTimecardTab({
  session,
  store,
  staffList = [],
  onChanged,
}: {
  session: SessionUser;
  store: HrStore;
  /** For naming the manager who added/edited a punch (attribution). */
  staffList?: HubStaffEntry[];
  onChanged: () => void;
}) {
  const nameOf = (userId: string | null | undefined): string | null =>
    userId ? (staffList.find((s) => s.userId === userId)?.fullName ?? null) : null;
  const [periodId, setPeriodId] = useState("");
  const [windowPunches, setWindowPunches] = useState<HrPunch[]>([]);
  const [approval, setApproval] = useState<HrTimecardApproval | null>(null);
  const [timecardEvents, setTimecardEvents] = useState<HrTimecardEvent[]>([]);
  const [corrections, setCorrections] = useState<HrPunchCorrection[]>([]);
  const [timeOff, setTimeOff] = useState<HrTimeOffRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [corrKind, setCorrKind] = useState<"in" | "out">("in");
  const [corrAt, setCorrAt] = useState("");
  const [corrReason, setCorrReason] = useState("");
  const overtimeRules = useOvertimeRules(store);
  const { weekStartsOn } = useOvertimeLines(session);

  // The period the figures below were read for (T812); a failed read has none.
  const [cardRead, setCardRead] = useState<{ key: string; failed: boolean } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const { periods, read: periodsRead, retry: retryPeriods } = usePayPeriods(store, (p) => {
    // T639: open on the current pay period, never a future one.
    if (p.length && !periodId) setPeriodId(defaultPayPeriodId(p, agencyToday()));
  });

  const period = periods.find((p) => p.id === periodId);

  useEffect(() => {
    if (!period) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    const punchWindow = payPeriodPunchWindow(period, { weekStartsOn });
    Promise.all([
      store.listPunches(session.userId, punchWindow.from, punchWindow.to),
      store.getTimecardApproval(period.id, session.userId),
      store.listPunchCorrections({ staffId: session.userId }),
      store.listTimecardEvents(period.id, session.userId).catch(() => [] as HrTimecardEvent[]),
      // T459: approved paid leave counts as hours on the timecard. Additive:
      // the database decides if this list cannot load.
      store.listTimeOffRequests({ staffId: session.userId }).catch(() => [] as HrTimeOffRequest[]),
    ])
      .then(([p, a, c, ev, off]) => {
        if (cancelled) return;
        setWindowPunches(p);
        setApproval(a);
        setCorrections(c);
        setTimecardEvents(ev);
        setTimeOff(off);
        setCardRead({ key: period.id, failed: false });
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load your timecard."));
        setCardRead({ key: period.id, failed: true });
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, period, session.userId, weekStartsOn, reloadKey]);

  const punches = useMemo(
    () => (period ? punchesInPayPeriod(windowPunches, period, { weekStartsOn }) : []),
    [windowPunches, period, weekStartsOn],
  );
  const summary = useMemo(
    () =>
      summarizePayPeriod(
        period ? windowPunches : [],
        period ?? { startsOn: "", endsOn: "" },
        timecardOptions(overtimeRules, weekStartsOn),
      ),
    [windowPunches, period, overtimeRules, weekStartsOn],
  );
  // T278: lines follow the clock session (the state the kiosk reads), so a
  // closed shift never shows "Missing" and a repeat clock-in is its own line.
  const lines = useMemo(() => timecardLines(punches), [punches]);
  // T136: an approved timecard shows the hours its approval covers — never
  // hours recorded after it. Changes since approval are shown as such.
  const approvedSummary = useMemo(
    () =>
      period
        ? approvedTimecardSummary(approval, period, timecardOptions(overtimeRules, weekStartsOn))
        : null,
    [approval, period, overtimeRules, weekStartsOn],
  );
  const cardState = timecardState(approval);
  // T459: Submit only when the period has started and there are hours.
  const gate = period
    ? timecardGate({
        approval,
        period,
        today: agencyToday(),
        punchCount: periodPunchCount(windowPunches, period),
        workedMinutes: summary.totalMinutes,
        hasPaidLeave: hasPaidLeaveInPeriod(timeOff, session.userId, period),
      })
    : null;

  const submit = async () => {
    if (!period) return;
    setBusy(true);
    setError("");
    try {
      const a = await store.submitTimecard(period.id);
      setApproval(a);
      setTimecardEvents(
        await store.listTimecardEvents(period.id, session.userId).catch(() => timecardEvents),
      );
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not submit your timecard."));
    } finally {
      setBusy(false);
    }
  };

  const requestCorrection = async (punchId: string) => {
    if (!corrAt || !corrReason.trim()) {
      setError("Pick the correct time and add a reason.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const c = await store.requestPunchCorrection(punchId, {
        requestedKind: corrKind,
        requestedAt: agencyInputToIso(corrAt) ?? new Date(corrAt).toISOString(),
        reason: corrReason.trim(),
      });
      setCorrections((prev) => [c, ...prev]);
      setCorrectingId(null);
      setCorrReason("");
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not request the correction."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="My timecard">
      <h2>My Timecard</h2>
      <p className="hub-sub">Review your hours, then submit for approval.</p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      <div className="hub-form hub-timecard-filters" style={{ marginBottom: 16 }}>
        <label>
          Pay period
          <AppSelect
            value={periodId}
            onChange={setPeriodId}
            options={periods.map((p) => ({
              value: p.id,
              label: describePayPeriod(p),
            }))}
          />
        </label>
      </div>
      {periodsRead !== "ready" ? (
        <PayPeriodsPending read={periodsRead} onRetry={retryPeriods} />
      ) : !period ? (
        <Empty title="No pay periods yet" text={noPayPeriodsText(session)} mark="quiet" />
      ) : loading || cardRead?.key !== period.id ? (
        <p role="status">Loading timecard…</p>
      ) : cardRead.failed ? (
        <button type="button" className="hub-btn" onClick={() => setReloadKey((n) => n + 1)}>Try again</button>
      ) : (
        <>
          <div className="hub-row" style={{ marginBottom: 12 }}>
            {approvedSummary ? (
              <div>
                <strong>{fmtHours(approvedSummary.totalMinutes)}</strong> approved ·{" "}
                {fmtHours(approvedSummary.regularMinutes)} regular · {fmtHours(approvedSummary.overtimeMinutes)} OT
              </div>
            ) : (
              <div>
                <strong>{fmtHours(summary.totalMinutes)}</strong> total ·{" "}
                {fmtHours(summary.regularMinutes)} regular · {fmtHours(summary.overtimeMinutes)} OT
              </div>
            )}
            {approval && <span className={statusClass(cardState)}>{TIMECARD_STATE_LABEL[cardState]}</span>}
          </div>
          {lines.length === 0 ? (
            <Empty title="No punches in this period" text="Clock in from the Time Clock tab." mark="quiet" />
          ) : (
            <div className="hub-table-scroll">
              <table className="hub-table">
                <thead>
                  <tr>
                    <th>Clock in</th>
                    <th>Clock out</th>
                    <th>Hours</th>
                    <th><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const { key, clockIn, clockOut, hours, punch } = timecardLineCells(line);
                    return (
                      <tr key={key}>
                        <td>
                          {clockIn}
                          {punch.editedAt && (
                            <span className="hub-item-sub hub-punch-edit">
                              Edited {fmtDateTime(punch.editedAt)}
                              {nameOf(punch.editedBy) ? ` by ${nameOf(punch.editedBy)}` : ""}
                            </span>
                          )}
                        </td>
                        <td>{clockOut}</td>
                        <td>{hours}</td>
                        <td>
                          {/* Wrapped, so a stacked phone row gives it its own line. */}
                          <div className="hub-row">
                            <button
                              className="hub-btn"
                              onClick={() => {
                                setCorrectingId(punch.id);
                                // Corrections target in/out punches only: a
                                // shift or repeat line's punch is its clock-in,
                                // a stray line's punch is its clock-out.
                                setCorrKind(punch.kind === "out" ? "out" : "in");
                                setCorrAt(toLocalInputValue(punch.punchedAt));
                              }}
                            >
                              Request correction
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {correctingId && (
            <div className="hub-inline-form" style={{ marginTop: 16 }}>
              <h3>Request a punch correction</h3>
              <div className="hub-form">
                <label>
                  Correct punch type
                  <AppSelect
                    value={corrKind}
                    onChange={(next) => setCorrKind(next as "in" | "out")}
                    options={[
                      { value: "in", label: "Clock in" },
                      { value: "out", label: "Clock out" },
                    ]}
                  />
                </label>
                <label>
                  Correct time
                  <input type="datetime-local" value={corrAt} onChange={(e) => setCorrAt(e.target.value)} />
                </label>
                <label className="hub-form-wide">
                  Reason
                  <textarea
                    rows={2}
                    value={corrReason}
                    onChange={(e) => setCorrReason(e.target.value)}
                    placeholder="Forgot to clock out at end of shift"
                  />
                </label>
              </div>
              <div className="hub-form-actions">
                <button className="hub-btn primary" disabled={busy} onClick={() => requestCorrection(correctingId)}>
                  <Send size={16} /> Send request
                </button>
                <button className="hub-btn" onClick={() => setCorrectingId(null)}>Cancel</button>
              </div>
            </div>
          )}
          {corrections.length > 0 && (
            <>
              <h3 style={{ margin: "20px 0 8px" }}>My correction requests</h3>
              <ul className="hub-list">
                {corrections.map((c) => {
                  // Manager adds/edits land here as approved ledger entries:
                  // name the manager who made the change, not just the reason.
                  const actor = c.reviewedBy ? (nameOf(c.reviewedBy) ?? "a manager") : null;
                  const attribution = actor
                    ? c.reviewNote?.startsWith("Edited by")
                      ? `Edited by ${actor}`
                      : c.reviewNote?.startsWith("Punch added by")
                        ? `Added by ${actor}`
                        : c.status === "approved"
                          ? `Approved by ${actor}`
                          : c.status === "denied"
                            ? `Denied by ${actor}`
                            : null
                    : null;
                  return (
                    <li className="hub-list-item" key={c.id}>
                      <div className="hub-item-main">
                        <span className="hub-item-title">
                          {c.requestedKind === "in" ? "Clock in" : c.requestedKind === "out" ? "Clock out" : "Punch"} → {c.requestedAt ? fmtDateTime(c.requestedAt) : "pending review"}
                        </span>
                        <span className="hub-item-sub">
                          {c.reason}
                          {attribution ? ` · ${attribution}` : ""}
                        </span>
                      </div>
                      <span className={statusClass(c.status)}>{c.status}</span>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          <div className="hub-form-actions" style={{ marginTop: 20 }}>
            <button
              className="hub-btn primary"
              disabled={busy || !gate?.canSubmit}
              aria-describedby={gate?.submitBlockedReason ? "timecard-submit-blocked" : undefined}
              onClick={submit}
            >
              <Check size={18} />
              {cardState === "changed"
                ? "Re-submit for approval"
                : cardState === "resubmitted"
                  ? "Re-submitted"
                  : cardState === "approved"
                    ? "Approved"
                    : cardState === "submitted"
                      ? "Submitted"
                      : "Submit for approval"}
            </button>
            {gate?.submitBlockedReason && (
              <p className="hub-sub" id="timecard-submit-blocked">
                {gate.submitBlockedReason}
              </p>
            )}
          </div>
          <TimecardDecisionRecord
            approval={approval}
            events={timecardEvents}
            nameOf={(id) => (id === session.userId ? "You" : reviewerName(staffList, id))}
            noteLabel="Reviewer's note"
            approvedSummary={approvedSummary}
            currentSummary={amendmentNotice(approval) ? summary : null}
          />
        </>
      )}
      {isKioskStoreAvailable(store) && (
        <MissedPunchReportForm session={session} store={store} onChanged={onChanged} />
      )}
    </section>
  );
}

/* ------------------------------ My Compliance ----------------------------- */

export function MyComplianceTab({
  session,
  store,
  readinessDeps,
}: {
  session: SessionUser;
  store: HrStore;
  /** Test seam: inject the readiness store/API. */
  readinessDeps?: { store?: ReadinessStore; api?: ReadinessApi | null };
}) {
  // HR P0 (H-17/H-19): the self-view reads the ONE readiness engine — the
  // same records, the same verdict HR sees on the Staff list and Team
  // Compliance — instead of its own roll-up.
  const own = useOwnReadiness(session, readinessDeps ?? { store });
  const loading = own.loading && !own.readiness;
  const error = own.error;
  // T172/T185/T189/T193: the donut, the list, the attention count and
  // the empty state all count the ONE assigned-requirements population
  // the verdict judges (readiness requirements + required New Hire Binder
  // items) — before this the donut and the empty state counted the
  // requirement roll-up alone (1 item / "No requirements assigned") while
  // the verdict beside them listed 33 unmet items.
  const items: ReadinessItem[] = readinessItems(own.readiness);
  const evidence = own.readiness;
  const attention = items.filter(
    (i) => i.status === "missing_or_expired" || i.status === "due_soon",
  );
  // The same roll-up of the same population that the Dashboard's My
  // compliance card and the phone band draw their donut from — no second
  // scoring path, no extra fetch.
  const summary = summarizePersonalCompliance(items);
  const certificates = useMyCertificates(session, own.readiness);
  // The donut renders wherever this tab renders its population: an empty
  // ring (not assessed) when the population is genuinely empty — never
  // silently absent beside a list.
  const showDonut = !loading && !!evidence;

  return (
    <section className="hub-card" aria-label="My compliance">
      <h2>My Compliance</h2>
      <p className="hub-sub">
        Readiness requirements and New Hire Binder items: certifications,
        trainings, documents, and acknowledgments. Items due within{" "}
        {DUE_SOON_DAYS} days are flagged.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {!loading && evidence && certificates.panel}
      <div className={`hub-compliance-layout${showDonut ? " has-donut" : ""}`}>
        {!loading && evidence && (
          <div className="readiness-self hub-compliance-verdict" aria-label="My readiness">
            <span className="readiness-self-label">Ready to work:</span>{" "}
            {/* The unmet items are listed in full below, from the same
                population — the verdict line names the first one only, so
                the donut is not pushed below a duplicate list (F-PLA-1). */}
            <ReadinessVerdictBlock readiness={evidence} compact />
          </div>
        )}
        {showDonut && (
          <div className="hub-compliance-donut">
            <ReadinessDonut
              segments={personalComplianceSegments(summary)}
              total={summary.total}
              label="Ready to work requirements"
              center={
                summary.total
                  ? { value: `${summary.percentCurrent}%`, label: "current" }
                  : { value: "0", label: "items" }
              }
            />
          </div>
        )}
        <div className="hub-compliance-body">
          {loading || !evidence ? (
            error ? null : <p>Loading…</p>
          ) : items.length === 0 ? (
            <Empty title="No requirements assigned" text={NO_ITEMS_ASSIGNED_TEXT} mark="quiet" />
          ) : (
            <>
              <p>
                <strong>{summary.current}</strong> of <strong>{summary.total}</strong> complete
                {attention.length > 0
                  ? ` · ${attention.length} item${attention.length === 1 ? "" : "s"} need${attention.length === 1 ? "s" : ""} your attention.`
                  : " · nothing needs your attention."}
              </p>
              <ul className="hub-list" aria-label="My readiness items">
                {items.map((item) => (
                  <li className="hub-list-item" key={item.requirement.id} data-item-source={item.source}>
                    <div className="hub-item-main">
                      <span className="hub-item-title">{item.requirement.label}</span>
                      <span className="hub-item-sub">
                        {item.source === "binder" ? "New Hire Binder" : item.requirement.kind}
                        {item.evidenceNote ? ` · ${item.evidenceNote}` : ""}
                        {item.dueOn ? ` · due ${fmtDate(item.dueOn)}` : ""}
                      </span>
                      {certificates.rowAction(item)}
                    </div>
                    <span className={statusClass(item.status)}>{item.status.replace(/_/g, " ")}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------- Documents ------------------------------- */

function DocumentsTab({
  session,
  store,
  canManage,
  onChanged,
}: {
  session: SessionUser;
  store: HrStore;
  canManage: boolean;
  onChanged: () => void;
}) {
  const [docs, setDocs] = useState<HrDocument[]>([]);
  const [acks, setAcks] = useState<HrDocumentAck[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [ackingId, setAckingId] = useState<string | null>(null);
  const [signature, setSignature] = useState("");
  /** null = editor closed, "new" = creating, HrDocument = editing existing. */
  const [editing, setEditing] = useState<HrDocument | "new" | null>(null);
  const [formTitle, setFormTitle] = useState("");
  const [formBody, setFormBody] = useState("");
  const [formCategory, setFormCategory] = useState<HrDocument["category"]>("notice");
  const [formRequiresAck, setFormRequiresAck] = useState(true);

  const load = () => {
    setLoading(true);
    setError("");
    Promise.all([store.listDocuments(), store.listDocumentAcks()])
      .then(([d, a]) => {
        setDocs(d);
        setAcks(a);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load documents."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const myAckFor = (docId: string) => acks.find((a) => a.docId === docId && a.staffId === session.userId);

  const acknowledge = async (docId: string) => {
    setBusy(true);
    setError("");
    try {
      await store.acknowledgeDocument(docId, signature);
      setAckingId(null);
      setSignature("");
      onChanged();
      load();
    } catch (err) {
      setError(errMessage(err, "Could not record the acknowledgment."));
    } finally {
      setBusy(false);
    }
  };

  const openEditor = (doc: HrDocument | null) => {
    setEditing(doc ?? "new");
    setFormTitle(doc?.title ?? "");
    setFormBody(doc?.body ?? "");
    setFormCategory(doc?.category ?? "notice");
    setFormRequiresAck(doc?.requiresAck ?? true);
  };

  const saveDoc = async () => {
    if (!formTitle.trim()) {
      setError("Title is required.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const input: HrDocumentInput = {
        title: formTitle.trim(),
        category: formCategory,
        body: formBody.trim() ? formBody.trim() : null,
        fileUrl: null,
        requiresAck: formRequiresAck,
        active: true,
      };
      if (editing && editing !== "new") {
        await store.updateDocument(editing.id, input);
      } else {
        await store.createDocument(input);
      }
      setEditing(null);
      onChanged();
      load();
    } catch (err) {
      setError(errMessage(err, "Could not save the document."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="HR documents">
      <div className="hub-row">
        <div>
          <h2>Documents</h2>
          <p className="hub-sub">HR library — handbooks, policies, and notices.</p>
        </div>
        {canManage && (
          <button className="hub-btn primary" onClick={() => openEditor(null)}>
            <Plus size={18} /> New document
          </button>
        )}
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {loading ? (
        <p>Loading…</p>
      ) : docs.length === 0 ? (
        <Empty title="No HR documents yet" text="Documents added by your agency will appear here." mark="quiet" />
      ) : (
        <ul className="hub-list">
          {docs.map((doc) => {
            const ack = myAckFor(doc.id);
            return (
              <li className="hub-list-item" key={doc.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">
                    {doc.title} {doc.requiresAck && <span className={statusClass("due_soon")}>Requires acknowledgment</span>}
                  </span>
                  <span className="hub-item-sub">
                    {doc.category}
                    {doc.fileUrl ? (
                      <> · <a href={doc.fileUrl} target="_blank" rel="noreferrer">Open file</a></>
                    ) : null}
                  </span>
                  {doc.body && <p style={{ margin: "8px 0", whiteSpace: "pre-wrap" }}>{doc.body}</p>}
                  {ack ? (
                    <span className="hub-item-sub">
                      Acknowledged by {plainText(ack.signatureName)} on {fmtDateTime(ack.ackedAt)}.
                      <br />
                      <em>Digital record generated by Complyrer.</em>
                    </span>
                  ) : doc.requiresAck && !documentHasReadableContent(doc) ? (
                    <span className="hub-item-sub">
                      {DOCUMENT_NOT_READABLE_NOTE}
                    </span>
                  ) : ackingId === doc.id ? (
                    <div className="hub-inline-form">
                      <label>
                        Type your full name to acknowledge
                        <input
                          value={signature}
                          onChange={(e) => setSignature(e.target.value)}
                          placeholder="Jordan Avery"
                          autoComplete="name"
                        />
                      </label>
                      <p className="hub-sub" style={{ margin: 0 }}>
                        <em>Digital record generated by Complyrer.</em>
                      </p>
                      <div className="hub-form-actions">
                        <button className="hub-btn primary" disabled={busy || !signature.trim()} onClick={() => acknowledge(doc.id)}>
                          <Check size={16} /> Acknowledge
                        </button>
                        <button className="hub-btn" onClick={() => setAckingId(null)}>Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <div>
                      <button className="hub-btn" onClick={() => setAckingId(doc.id)}>
                        Acknowledge
                      </button>
                    </div>
                  )}
                </div>
                <div className="hub-row">
                  {ack && <span className={statusClass("complete")}>Acknowledged</span>}
                  {canManage && (
                    <button className="hub-btn" aria-label={`Edit ${doc.title}`} onClick={() => openEditor(doc)}>
                      <Pencil size={16} />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canManage && editing !== null && (
        <EditorDialog
          editing={editing === "new" ? null : editing}
          formTitle={formTitle}
          setFormTitle={setFormTitle}
          formBody={formBody}
          setFormBody={setFormBody}
          formCategory={formCategory}
          setFormCategory={setFormCategory}
          formRequiresAck={formRequiresAck}
          setFormRequiresAck={setFormRequiresAck}
          busy={busy}
          onSave={saveDoc}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function EditorDialog(props: {
  editing: HrDocument | null;
  formTitle: string;
  setFormTitle: (v: string) => void;
  formBody: string;
  setFormBody: (v: string) => void;
  formCategory: HrDocument["category"];
  setFormCategory: (v: HrDocument["category"]) => void;
  formRequiresAck: boolean;
  setFormRequiresAck: (v: boolean) => void;
  busy: boolean;
  onSave: () => void;
  onClose: () => void;
}) {
  const { editing } = props;
  return (
    <div className="hub-inline-form" style={{ marginTop: 16 }}>
      <h3>{editing ? "Edit document" : "New document"}</h3>
      <div className="hub-form">
        <label className="hub-form-wide">
          Title
          <input value={props.formTitle} onChange={(e) => props.setFormTitle(e.target.value)} />
        </label>
        <label className="hub-form-wide">
          Body
          <textarea rows={6} value={props.formBody} onChange={(e) => props.setFormBody(e.target.value)} />
        </label>
        <label>
          Category
          <AppSelect
            value={props.formCategory}
            onChange={(next) => props.setFormCategory(next as HrDocument["category"])}
            options={[
              { value: "handbook", label: "Handbook" },
              { value: "policy", label: "Policy" },
              { value: "form", label: "Form" },
              { value: "notice", label: "Notice" },
            ]}
          />
        </label>
        <label>
          Requires acknowledgment
          <AppSelect
            value={props.formRequiresAck ? "yes" : "no"}
            onChange={(next) => props.setFormRequiresAck(next === "yes")}
            options={[
              { value: "yes", label: "Yes — every staff member must acknowledge" },
              { value: "no", label: "No" },
            ]}
          />
        </label>
      </div>
      <div className="hub-form-actions">
        <button className="hub-btn primary" disabled={props.busy} onClick={props.onSave}>
          <Check size={16} /> Save document
        </button>
        <button className="hub-btn" onClick={props.onClose}>Cancel</button>
      </div>
    </div>
  );
}

/* -------------------------------- Time Off -------------------------------- */

/**
 * H-04: one employee's leave ledger as history, newest first. Every entry
 * stays visible — a reversed entry shows the reversal that undid it (actor,
 * time, reason), a reversal shows the original it undoes, and only an
 * entry that is neither offers "Reverse".
 */
export function LeaveLedgerHistory({
  rows,
  staffList,
  reverseId,
  reverseReason,
  busy,
  onStartReverse,
  onReasonChange,
  onConfirmReverse,
  onCancelReverse,
}: {
  rows: LedgerHistoryRow[];
  staffList: HubStaffEntry[];
  reverseId: string | null;
  reverseReason: string;
  busy: boolean;
  onStartReverse: (entryId: string) => void;
  onReasonChange: (reason: string) => void;
  onConfirmReverse: (entry: HrAccrualLedgerEntry) => void;
  onCancelReverse: () => void;
}) {
  if (rows.length === 0) return <p className="hub-sub">No ledger entries yet.</p>;
  const actorName = (id: string | null | undefined) => (id ? staffName(staffList, id) : "System");
  return (
    <ul className="hub-list" aria-label="Ledger history">
      {rows.map((row) => {
        const e = row.entry;
        const signed = `${row.net > 0 ? "+" : ""}${row.net}h`;
        return (
          <li className="hub-list-item" key={e.id}>
            <div className="hub-item-main">
              <span className="hub-item-title">
                {LEAVE_TYPE_LABELS[e.leaveType]} · {signed}
                {row.reverses ? " · Reversal" : ""}
                {row.reversedBy ? " · Reversed" : ""}
              </span>
              <span className="hub-item-sub">
                {fmtDate(e.periodStart)} · posted {fmtDateTime(e.createdAt)} by {actorName(e.createdBy)}
                {e.note ? ` · ${e.note}` : ""}
              </span>
              {row.reverses && (
                <span className="hub-item-sub">
                  Reverses the entry posted {fmtDateTime(row.reverses.createdAt)}
                  {row.reverses.note ? ` (${row.reverses.note})` : ""}
                </span>
              )}
              {row.reversedBy && (
                <span className="hub-item-sub">
                  Reversed {fmtDateTime(row.reversedBy.createdAt)} by{" "}
                  {actorName(row.reversedBy.createdBy)}
                  {row.reversedBy.note ? ` · ${row.reversedBy.note}` : ""}
                </span>
              )}
              <span className="hub-item-sub">Balance after: {row.runningBalance}h</span>
              {reverseId === e.id && (
                <div className="hub-inline-form" style={{ marginTop: 8 }}>
                  <label>
                    Why is this entry being reversed? (required)
                    <input
                      value={reverseReason}
                      onChange={(ev) => onReasonChange(ev.target.value)}
                      placeholder="e.g. Test adjustment posted by mistake"
                    />
                  </label>
                  <div className="hub-form-actions">
                    <button
                      className="hub-btn primary"
                      disabled={busy}
                      onClick={() => onConfirmReverse(e)}
                    >
                      Post reversal
                    </button>
                    <button className="hub-btn" onClick={onCancelReverse}>
                      Keep entry
                    </button>
                  </div>
                </div>
              )}
            </div>
            {!row.reverses && !row.reversedBy && reverseId !== e.id && (
              <button className="hub-btn" onClick={() => onStartReverse(e.id)}>
                Reverse
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function TimeOffTab({
  session,
  store,
  shiftStore,
  staffList,
  canApprove,
  canViewTeam,
  canAdjust,
  onChanged,
}: {
  session: SessionUser;
  store: HrStore;
  shiftStore: OpenShiftStore;
  staffList: HubStaffEntry[];
  canApprove: boolean;
  /** HR / team viewers: see the queue and who's out, without deciding. */
  canViewTeam: boolean;
  /** hub.manage_pay_settings: may post balance adjustments. */
  canAdjust: boolean;
  onChanged: () => void;
}) {
  const notifyClient = useNotifyClient();
  const notify = (payload: NotificationPayload) => {
    if (notifyClient) void emitHrEvent(notifyClient, payload);
  };
  const [mine, setMine] = useState<HrTimeOffRequest[]>([]);
  // Null until the team's requests are read, so a failed read is never "none".
  const [team, setTeam] = useState<HrTimeOffRequest[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  // Request form.
  const [kind, setKind] = useState<LeaveType>("pto");
  const [startsOn, setStartsOn] = useState(centralTodayIso());
  const [endsOn, setEndsOn] = useState(centralTodayIso());
  const [dayHours, setDayHours] = useState<Record<string, number>>({});
  const [reason, setReason] = useState("");
  // Decide / cancel / history.
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decisionNote, setDecisionNote] = useState("");
  const [impact, setImpact] = useState<Record<string, HrShift[]>>({});
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [events, setEvents] = useState<Record<string, HrTimeOffEvent[]>>({});
  // Balances.
  const [policies, setPolicies] = useState<HrAccrualPolicy[]>([]);
  // Null = not read. An unread balance is not a 0 hour balance (T813).
  const [ledger, setLedger] = useState<HrAccrualLedgerEntry[] | null>(null);
  // Balance adjustment form (HR / pay settings).
  const [adjStaffId, setAdjStaffId] = useState("");
  const [adjType, setAdjType] = useState<LeaveType>("pto");
  const [adjHours, setAdjHours] = useState("");
  const [adjReason, setAdjReason] = useState("");
  // H-04: one key per filled-in adjustment form — a retried or repeated
  // submission reuses it and is refused as a duplicate; a fresh key is
  // minted only after a successful post.
  const [adjSubmissionKey, setAdjSubmissionKey] = useState(newSubmissionKey);
  // The chosen employee's ledger (history + reversals).
  const [adjLedger, setAdjLedger] = useState<HrAccrualLedgerEntry[]>([]);
  const [reverseId, setReverseId] = useState<string | null>(null);
  const [reverseReason, setReverseReason] = useState("");

  const canSeeTeam = canApprove || canViewTeam;
  const today = centralTodayIso();

  const load = () => {
    setLoading(true);
    setError("");
    Promise.all([
      store.listTimeOffRequests({ staffId: session.userId }),
      canSeeTeam ? store.listTimeOffRequests({}) : Promise.resolve([] as HrTimeOffRequest[]),
      store.listAccrualPolicies().catch(() => [] as HrAccrualPolicy[]),
      store.listLedgerEntries(session.userId).catch(() => null),
    ])
      .then(([m, t, pol, entries]) => {
        setMine(m);
        setTeam(t);
        setPolicies(pol);
        setLedger(entries);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load time-off requests."));
        setLoading(false);
      });
  };

  useEffect(load, [store, session.userId, canSeeTeam]);

  const loadAdjLedger = (staffId: string) => {
    if (!canAdjust || !staffId) {
      setAdjLedger([]);
      return;
    }
    store
      .listLedgerEntries(staffId)
      .then(setAdjLedger)
      .catch(() => setAdjLedger([]));
  };

  useEffect(() => {
    setReverseId(null);
    setReverseReason("");
    loadAdjLedger(adjStaffId);
  }, [store, adjStaffId, canAdjust]);

  /* ------------------------------ form math ------------------------------ */
  const datesValid = startsOn !== "" && endsOn !== "" && endsOn >= startsOn;
  const formDays = datesValid ? buildRequestDays(startsOn, endsOn, 8, dayHours) : [];
  const chosenDays = formDays.filter((d) => d.hours > 0);
  const chosenHours = chosenDays.reduce((sum, d) => sum + d.hours, 0);
  const debits = leaveTypeDebitsBalance(kind);
  const preview = debits && ledger
    ? timeOffBalanceView(ledger, mine, session.userId, kind, chosenHours)
    : null;
  const overBalance = overBalanceWarning(preview, LEAVE_TYPE_LABELS[kind]);
  const readingBalance = debits && !ledger && loading;
  const overBalanceId = useId();
  const myUsed = approvedTimeOffHours(mine, session.userId, kind);
  const myPending = pendingTimeOffHours(mine, session.userId, kind);

  const balanceCards = !ledger ? [] : LEAVE_TYPES.filter((type) => {
    const hasPolicy = policies.some((p) => p.leaveType === type && p.active);
    const hasActivity =
      ledger.some((e) => e.leaveType === type) || mine.some((r) => r.kind === type);
    return hasPolicy || hasActivity;
  }).map((type) => {
    const view = timeOffBalanceView(ledger, mine, session.userId, type);
    return { type, view, used: approvedTimeOffHours(mine, session.userId, type) };
  });

  /* ------------------------------- actions ------------------------------- */
  const submitRequest = async () => {
    if (overBalance) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const created = await store.createTimeOffRequest({
        kind,
        startsOn,
        endsOn,
        reason: reason.trim(),
        days: chosenDays,
        siteId: session.siteId,
      });
      for (const roleKey of ["house_manager", "program_manager"]) {
        notify(
          timeOffRequestedPayload({
            agencyId: session.agencyId,
            roleKey,
            requestId: created.id,
            title: "Time off requested",
            body: `${session.fullName} requested ${LEAVE_TYPE_LABELS[kind]} from ${fmtDate(created.startsOn)} to ${fmtDate(created.endsOn)} (${created.totalHours}h).`,
          }),
        );
      }
      setReason("");
      setDayHours({});
      setNotice("Request submitted — your manager has been notified.");
      load();
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not submit the request."));
    } finally {
      setBusy(false);
    }
  };

  const openDecide = async (request: HrTimeOffRequest) => {
    setDecidingId(request.id);
    setDecisionNote("");
    if (!impact[request.id]) {
      try {
        const { from, to } = timeOffShiftWindow(request);
        const shifts = await store.listShifts(from, to);
        setImpact((prev) => ({
          ...prev,
          [request.id]: shiftsForTimeOffRequest(shifts, request),
        }));
      } catch {
        setImpact((prev) => ({ ...prev, [request.id]: [] }));
      }
    }
  };

  const coverageSummary = (outcome: TimeOffCoverageOutcome): string => {
    const parts: string[] = [];
    if (outcome.released > 0) {
      parts.push(`${outcome.released} shift${outcome.released === 1 ? "" : "s"} released to the open-shift board`);
    }
    if (outcome.restored > 0) parts.push(`${outcome.restored} shift${outcome.restored === 1 ? "" : "s"} restored`);
    if (outcome.postingsCancelled > 0) {
      parts.push(`${outcome.postingsCancelled} coverage posting${outcome.postingsCancelled === 1 ? "" : "s"} cancelled`);
    }
    if (outcome.flagged > 0) {
      parts.push(`${outcome.flagged} shift${outcome.flagged === 1 ? "" : "s"} flagged in the schedule notes — arrange coverage`);
    }
    if (outcome.postingsFilled > 0) {
      parts.push(`${outcome.postingsFilled} coverage posting${outcome.postingsFilled === 1 ? " was" : "s were"} already picked up — check the schedule before reassigning`);
    }
    if (outcome.failures.length > 0) parts.push(outcome.failures.join(" "));
    return parts.join(". ");
  };

  const decide = async (request: HrTimeOffRequest, approve: boolean) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const updated = await store.decideTimeOffRequest(request.id, approve, decisionNote);
      notify(
        timeOffDecidedPayload({
          agencyId: session.agencyId,
          userId: updated.staffId,
          requestId: updated.id,
          approved: approve,
          title: approve ? "Time off approved" : "Time off denied",
          body: `Your ${LEAVE_TYPE_LABELS[updated.kind]} request for ${fmtDate(updated.startsOn)} – ${fmtDate(updated.endsOn)} was ${approve ? "approved" : "denied"}.${updated.decisionNote ? ` Note: ${updated.decisionNote}` : ""}`,
        }),
      );
      let note = approve ? "Request approved." : "Request denied.";
      if (approve) {
        const outcome = await releaseShiftsForApprovedTimeOff({
          hrStore: store,
          openShiftStore: shiftStore,
          request: updated,
          staffName: staffName(staffList, updated.staffId),
        });
        const summary = coverageSummary(outcome);
        if (summary) note = `Request approved. ${summary}.`;
      }
      setNotice(note);
      setDecidingId(null);
      setDecisionNote("");
      load();
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not decide the request."));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (request: HrTimeOffRequest) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const wasApproved = request.status === "approved";
      const updated = await store.cancelTimeOffRequest(request.id, {
        reason: cancelReason,
      });
      const name = staffName(staffList, updated.staffId);
      if (updated.staffId === session.userId) {
        for (const roleKey of ["house_manager", "program_manager"]) {
          notify(
            timeOffCancelledPayload({
              agencyId: session.agencyId,
              roleKey,
              requestId: updated.id,
              title: "Time off cancelled",
              body: `${name} cancelled their ${LEAVE_TYPE_LABELS[updated.kind]} request for ${fmtDate(updated.startsOn)} – ${fmtDate(updated.endsOn)}.`,
            }),
          );
        }
      } else {
        notify(
          timeOffCancelledPayload({
            agencyId: session.agencyId,
            userId: updated.staffId,
            requestId: updated.id,
            title: "Time off cancelled",
            body: `Your ${LEAVE_TYPE_LABELS[updated.kind]} for ${fmtDate(updated.startsOn)} – ${fmtDate(updated.endsOn)} was cancelled.${updated.cancelReason ? ` Reason: ${updated.cancelReason}` : ""}`,
          }),
        );
      }
      let note = "Request cancelled.";
      if (wasApproved) {
        const outcome = await restoreShiftsForCancelledTimeOff({
          hrStore: store,
          openShiftStore: shiftStore,
          request: updated,
        });
        const summary = coverageSummary(outcome);
        if (summary) note = `Request cancelled. ${summary}.`;
      }
      setNotice(note);
      setCancelId(null);
      setCancelReason("");
      load();
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not cancel the request."));
    } finally {
      setBusy(false);
    }
  };

  const toggleHistory = async (request: HrTimeOffRequest) => {
    if (historyId === request.id) {
      setHistoryId(null);
      return;
    }
    setHistoryId(request.id);
    if (!events[request.id]) {
      try {
        const rows = await store.listTimeOffEvents(request.id);
        setEvents((prev) => ({ ...prev, [request.id]: rows }));
      } catch {
        setEvents((prev) => ({ ...prev, [request.id]: [] }));
      }
    }
  };

  const postAdjustment = async () => {
    const hours = Number(adjHours);
    if (!adjStaffId) {
      setError("Choose the employee whose balance you're adjusting.");
      return;
    }
    if (!Number.isFinite(hours) || hours === 0) {
      setError("Enter the adjustment in hours (use a negative number to take hours away).");
      return;
    }
    if (!adjReason.trim()) {
      setError("Adjustments always need a reason — it's recorded on the ledger entry.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await store.postLedgerEntry({
        staffId: adjStaffId,
        leaveType: adjType,
        adjustment: hours,
        note: adjReason.trim(),
        submissionKey: adjSubmissionKey,
      });
      setNotice(
        `Adjustment posted: ${hours > 0 ? "+" : ""}${hours}h of ${LEAVE_TYPE_LABELS[adjType]} for ${staffName(staffList, adjStaffId)}.`,
      );
      setAdjHours("");
      setAdjReason("");
      setAdjSubmissionKey(newSubmissionKey());
      load();
      loadAdjLedger(adjStaffId);
    } catch (err) {
      setError(errMessage(err, "Could not post the adjustment."));
    } finally {
      setBusy(false);
    }
  };

  const reverseEntry = async (entry: HrAccrualLedgerEntry) => {
    if (!reverseReason.trim()) {
      setError("Say why this entry is being reversed — the reason is recorded on the ledger.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await store.reverseLedgerEntry(entry.id, reverseReason.trim());
      setNotice(
        `Entry reversed for ${staffName(staffList, entry.staffId)}. The original stays in the history, linked to its reversal.`,
      );
      setReverseId(null);
      setReverseReason("");
      load();
      loadAdjLedger(entry.staffId);
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not reverse the entry."));
    } finally {
      setBusy(false);
    }
  };

  const adjHistory = ledgerHistory(adjLedger).slice().reverse();

  /* ------------------------------ who's out ------------------------------ */
  const horizon = addDaysIso(centralTodayIso(), 30);
  const whosOut = new Map<string, { name: string; type: string }[]>();
  if (canSeeTeam) {
    for (const r of team ?? []) {
      if (r.status !== "approved") continue;
      if (r.endsOn < today || r.startsOn > horizon) continue;
      if (session.roleKey === "house_manager" && session.siteId && r.siteId !== session.siteId) {
        continue;
      }
      for (const d of r.days) {
        if (d.date < today || d.date > horizon) continue;
        const list = whosOut.get(d.date) ?? [];
        list.push({ name: staffName(staffList, r.staffId), type: LEAVE_TYPE_LABELS[r.kind] });
        whosOut.set(d.date, list);
      }
    }
  }
  const whosOutDays = [...whosOut.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));

  // T805: only requests this viewer can decide stand under that heading.
  const toDecide = canApprove ? timeOffNeedingDecision(team ?? [], session.userId) : [];
  const otherTeam = (team ?? [])
    .filter((r) => !toDecide.includes(r))
    .sort((a, b) =>
      a.status === "pending" || b.status === "pending"
        ? Number(b.status === "pending") - Number(a.status === "pending")
        : a.startsOn < b.startsOn ? 1 : -1,
    );

  const renderHistory = (request: HrTimeOffRequest) =>
    historyId === request.id ? (
      <div className="hub-inline-form" style={{ marginTop: 8 }}>
        <h4>History</h4>
        {(events[request.id] ?? []).length === 0 ? (
          <p className="hub-sub">No history entries yet.</p>
        ) : (
          <ul className="hub-list">
            {(events[request.id] ?? []).map((e) => (
              <li className="hub-list-item" key={e.id}>
                <div className="hub-item-main">
                  <span className="hub-item-title">
                    {e.event === "submitted"
                      ? "Submitted"
                      : e.event === "approved"
                        ? "Approved"
                        : e.event === "denied"
                          ? "Denied"
                          : "Cancelled"}{" "}
                    by {staffName(staffList, e.actorId)}
                  </span>
                  <span className="hub-item-sub">
                    {fmtDateTime(e.createdAt)}
                    {e.note ? ` · ${e.note}` : ""}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    ) : null;

  const renderCancelForm = (request: HrTimeOffRequest) =>
    cancelId === request.id ? (
      <div className="hub-inline-form" style={{ marginTop: 8 }}>
        <label>
          Reason {request.status === "approved" ? "(required)" : "(optional)"}
          <input
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Why is this time off being cancelled?"
          />
        </label>
        <div className="hub-form-actions">
          <button className="hub-btn danger" disabled={busy} onClick={() => cancel(request)}>
            <X size={16} /> Confirm cancellation
          </button>
          <button className="hub-btn" onClick={() => setCancelId(null)}>
            Keep request
          </button>
        </div>
      </div>
    ) : null;

  const renderTeamRequest = (r: HrTimeOffRequest) => (
    <li className="hub-list-item" key={r.id}>
      <div className="hub-item-main">
        <span className="hub-item-title">
          {staffName(staffList, r.staffId)} · {LEAVE_TYPE_LABELS[r.kind]} ·{" "}
          {fmtDate(r.startsOn)} – {fmtDate(r.endsOn)} · {r.totalHours}h
        </span>
        <span className="hub-item-sub">
          {r.reason ? r.reason : "No note"}
          {r.decisionNote ? ` · Decision note: ${r.decisionNote}` : ""}
          {r.status === "cancelled" && r.cancelReason
            ? ` · Cancelled: ${r.cancelReason}`
            : ""}
        </span>
        {canApprove && r.status === "pending" && decidingId === r.id && (
          <div className="hub-inline-form" style={{ marginTop: 8 }}>
            <p className="hub-sub">
              {(impact[r.id] ?? []).length === 0
                ? "No scheduled shifts fall on these days — approving uncovers nothing."
                : `Approving releases ${(impact[r.id] ?? []).length} scheduled shift${(impact[r.id] ?? []).length === 1 ? "" : "s"} to the open-shift board:`}
            </p>
            {(impact[r.id] ?? []).length > 0 && (
              <ul className="hub-list">
                {(impact[r.id] ?? []).map((s) => (
                  <li className="hub-list-item" key={s.id}>
                    <div className="hub-item-main">
                      <span className="hub-item-title">
                        {s.title} · {fmtDateTime(s.startsAt)} – {fmtDateTime(s.endsAt)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <label>
              Note (optional)
              <input
                value={decisionNote}
                onChange={(e) => setDecisionNote(e.target.value)}
                placeholder="Coverage arranged"
              />
            </label>
            <div className="hub-form-actions">
              <button className="hub-btn primary" disabled={busy} onClick={() => decide(r, true)}>
                <Check size={16} /> Approve
              </button>
              <button className="hub-btn danger" disabled={busy} onClick={() => decide(r, false)}>
                <X size={16} /> Deny
              </button>
              <button className="hub-btn" onClick={() => setDecidingId(null)}>
                Back
              </button>
            </div>
          </div>
        )}
        <div className="hub-form-actions">
          {canApprove && r.staffId !== session.userId && r.status === "pending" && decidingId !== r.id && (
            <button className="hub-btn" onClick={() => openDecide(r)}>
              Decide
            </button>
          )}
          {canApprove &&
            (r.status === "pending" ||
              (r.status === "approved" && r.startsOn > today)) &&
            cancelId !== r.id && (
              <button className="hub-btn" onClick={() => setCancelId(r.id)}>
                Cancel {r.status === "approved" ? "approved time off" : "request"}
              </button>
            )}
          <button className="hub-btn" onClick={() => toggleHistory(r)}>
            {historyId === r.id ? "Hide history" : "History"}
          </button>
        </div>
        {renderCancelForm(r)}
        {renderHistory(r)}
      </div>
      <span className={statusClass(r.status)}>{TIME_OFF_STATUS_LABELS[r.status]}</span>
    </li>
  );

  return (
    <section className="hub-card" aria-label="Time off">
      <h2>Time Off</h2>
      <p className="hub-sub">
        Request time off, see exactly what it does to your balance, and track every decision.
      </p>
      {error && (
        <div className="hub-error" role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className="hub-success" role="status">
          {notice}
        </div>
      )}

      {balanceCards.length > 0 && (
        <div className="hub-balance-cards" aria-label="Leave balances">
          {balanceCards.map(({ type, view, used }) => (
            <div className="hub-balance-card" key={type}>
              <span className="hub-balance-label">
                {LEAVE_TYPE_LABELS[type]}
                {leaveTypeDebitsBalance(type) ? " available" : ""}
              </span>
              <span className="hub-balance-value">
                {leaveTypeDebitsBalance(type) ? `${view.availableHours}h` : `${used}h used`}
              </span>
              <span className="hub-item-sub">
                {leaveTypeDebitsBalance(type)
                  ? `Balance ${view.balance}h · Pending ${view.pendingHours}h`
                  : `Pending ${view.pendingHours}h`}
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="hub-inline-form" style={{ marginBottom: 20 }}>
        <h3>New request</h3>
        <div className="hub-form">
          <label>
            Type
            <AppSelect
              value={kind}
              onChange={(next) => setKind(next as LeaveType)}
              options={LEAVE_TYPES.map((type) => ({ value: type, label: LEAVE_TYPE_LABELS[type] }))}
            />
          </label>
          <label>
            Start date
            <input type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} />
          </label>
          <label>
            End date
            <input type="date" value={endsOn} onChange={(e) => setEndsOn(e.target.value)} />
          </label>
          <label className="hub-form-wide">
            Note to your supervisor (optional, {TIME_OFF_NOTE_MAX} characters max)
            <textarea
              rows={2}
              value={reason}
              maxLength={TIME_OFF_NOTE_MAX}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
        </div>
        {datesValid && formDays.length > 0 && (
          <div className="hub-form" style={{ marginTop: 8 }}>
            {formDays.map((d) => (
              <label key={d.date}>
                {fmtDate(d.date)} hours
                <input
                  type="number"
                  min={0}
                  max={24}
                  step={0.5}
                  value={dayHours[d.date] ?? 8}
                  onChange={(e) =>
                    setDayHours((prev) => ({ ...prev, [d.date]: Number(e.target.value) }))
                  }
                />
              </label>
            ))}
          </div>
        )}
        {datesValid && (
          <p className="hub-balance-line" style={{ marginTop: 8 }}>
            {preview ? (
              <>
                This request uses <strong>{chosenHours}h</strong> of {LEAVE_TYPE_LABELS[kind]}. You
                have <strong>{preview.availableHours}h</strong> available ({preview.balance}h
                balance − {preview.pendingHours}h already pending), leaving{" "}
                <strong>{preview.projectedHours}h</strong> if approved.
              </>
            ) : readingBalance ? (
              "Reading your balance…"
            ) : debits ? (
              <>
                This request uses <strong>{chosenHours}h</strong> of {LEAVE_TYPE_LABELS[kind]}. We
                could not read your balance, so it is checked when you submit.
              </>
            ) : (
              <>
                This request uses <strong>{chosenHours}h</strong> of unpaid time. Unpaid time
                doesn&apos;t draw on a balance — you have {myUsed}h approved and {myPending}h
                pending so far.
              </>
            )}
          </p>
        )}
        {overBalance && (
          <p className="hub-balance-line">
            <span id={overBalanceId} className="hub-balance-warn">
              <AlertTriangle size={18} aria-hidden="true" /> {overBalance}
            </span>
          </p>
        )}
        <div className="hub-form-actions">
          <button
            className="hub-btn primary"
            disabled={busy || readingBalance || !datesValid || chosenDays.length === 0 || overBalance !== null}
            aria-describedby={overBalance ? overBalanceId : undefined}
            onClick={submitRequest}
          >
            <Send size={16} /> Submit request
          </button>
        </div>
      </div>

      <h3>My requests</h3>
      {loading ? (
        <p>Loading…</p>
      ) : mine.length === 0 ? (
        <Empty title="No requests yet" text="Your time-off requests will appear here." mark="quiet" />
      ) : (
        <ul className="hub-list">
          {mine.map((r) => (
            <li className="hub-list-item" key={r.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {LEAVE_TYPE_LABELS[r.kind]} · {fmtDate(r.startsOn)} – {fmtDate(r.endsOn)} ·{" "}
                  {r.totalHours}h
                </span>
                <span className="hub-item-sub">
                  {r.reason ? r.reason : "No note"}
                  {r.decisionNote ? ` · Manager: ${r.decisionNote}` : ""}
                  {r.status === "cancelled" && r.cancelReason
                    ? ` · Cancelled: ${r.cancelReason}`
                    : ""}
                </span>
                <div className="hub-form-actions">
                  {r.status === "pending" && cancelId !== r.id && (
                    <button className="hub-btn" onClick={() => setCancelId(r.id)}>
                      Cancel request
                    </button>
                  )}
                  <button className="hub-btn" onClick={() => toggleHistory(r)}>
                    {historyId === r.id ? "Hide history" : "History"}
                  </button>
                </div>
                {renderCancelForm(r)}
                {renderHistory(r)}
              </div>
              <span className={statusClass(r.status)}>{TIME_OFF_STATUS_LABELS[r.status]}</span>
            </li>
          ))}
        </ul>
      )}

      {canAdjust && (
        <div className="hub-inline-form" style={{ marginTop: 24 }}>
          <h3>Balance adjustment</h3>
          <p className="hub-sub">
            Adjustments are ledger entries with a reason — balances are never edited silently.
          </p>
          <div className="hub-form">
            <label>
              Employee
              <AppSelect
                value={adjStaffId}
                onChange={setAdjStaffId}
                options={[
                  { value: "", label: "Choose an employee…" },
                  ...staffList.map((s) => ({ value: s.userId, label: hubStaffLabel(s, staffList) })),
                ]}
              />
            </label>
            <label>
              Type
              <AppSelect
                value={adjType}
                onChange={(next) => setAdjType(next as LeaveType)}
                options={LEAVE_TYPES.filter((t) => leaveTypeDebitsBalance(t)).map((type) => ({
                  value: type,
                  label: LEAVE_TYPE_LABELS[type],
                }))}
              />
            </label>
            <label>
              Hours (+ adds, − removes)
              <input
                type="number"
                step={0.5}
                value={adjHours}
                onChange={(e) => setAdjHours(e.target.value)}
                placeholder="e.g. 16 or -8"
              />
            </label>
            <label className="hub-form-wide">
              Reason (required, recorded on the ledger)
              <input
                value={adjReason}
                onChange={(e) => setAdjReason(e.target.value)}
                placeholder="e.g. Annual allowance correction"
              />
            </label>
          </div>
          <div className="hub-form-actions">
            <button className="hub-btn primary" disabled={busy} onClick={postAdjustment}>
              <Check size={16} /> Post adjustment
            </button>
          </div>
          {adjStaffId && (
            <>
              <h4 style={{ marginTop: 16 }}>
                Ledger history — {staffName(staffList, adjStaffId)}
              </h4>
              <p className="hub-sub">
                Entries are never edited or deleted. To correct a mistake, reverse the entry —
                the reversal is linked to it and the balance is recomputed from every entry.
              </p>
              <LeaveLedgerHistory
                rows={adjHistory}
                staffList={staffList}
                reverseId={reverseId}
                reverseReason={reverseReason}
                busy={busy}
                onStartReverse={(id) => {
                  setReverseId(id);
                  setReverseReason("");
                }}
                onReasonChange={setReverseReason}
                onConfirmReverse={reverseEntry}
                onCancelReverse={() => {
                  setReverseId(null);
                  setReverseReason("");
                }}
              />
            </>
          )}
        </div>
      )}

      {canSeeTeam && (
        <>
          <h3 style={{ marginTop: 24 }}>Who&apos;s out — next 30 days</h3>
          {whosOutDays.length === 0 ? (
            <Empty
              title="Nobody out"
              text="No approved time off in the next 30 days."
              mark="check"
            />
          ) : (
            <ul className="hub-list">
              {whosOutDays.map(([date, people]) => (
                <li className="hub-list-item" key={date}>
                  <div className="hub-item-main">
                    <span className="hub-item-title">{fmtDate(date)}</span>
                    <span className="hub-item-sub">
                      {people.map((p) => `${p.name} (${p.type})`).join(" · ")}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <h3 style={{ marginTop: 24 }}>
            {toDecide.length > 0 ? `Team requests needing a decision (${toDecide.length})` : "Team requests"}
          </h3>
          {team === null ? (
            <p>{loading ? "Loading…" : "Team requests could not be loaded."}</p>
          ) : (
            <>
              {toDecide.length > 0 ? (
                <ul className="hub-list">{toDecide.map(renderTeamRequest)}</ul>
              ) : canApprove ? (
                <Empty title="No requests need a decision" text="New team requests will appear here." mark="check" />
              ) : otherTeam.length === 0 ? (
                <Empty title="No team requests" text="Team time-off requests will appear here." mark="quiet" />
              ) : null}
              {canApprove && otherTeam.length > 0 && <h3 style={{ marginTop: 24 }}>Other team requests</h3>}
              {otherTeam.length > 0 && <ul className="hub-list">{otherTeam.map(renderTeamRequest)}</ul>}
            </>
          )}
        </>
      )}
    </section>
  );
}

/* ------------------------------ Team Schedule ----------------------------- */

const CANDIDATE_GROUPS: Array<{ group: CandidateGroup; label: string }> = [
  { group: "here", label: "Staff at this house" },
  { group: "outside", label: "Not assigned to this house: needs a reason" },
  { group: "unavailable", label: "Cannot work this shift" },
];

/** Focus returns here once the shift form saves. */
const ADD_SHIFT_ID = "team-schedule-add-shift";

function TeamScheduleTab({
  session,
  store,
  shiftStore,
  staffList,
  sites,
  formStaffList,
  formSites,
  api,
  rowActionScope,
}: {
  session: SessionUser;
  store: HrStore;
  shiftStore: OpenShiftStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  /** Wave 7T item 5: options for the site filter and the Add/Edit shift
   * form, scoped to the viewer's visible homes for site-scoped roles.
   * Display name resolution keeps the full staffList/sites. */
  formStaffList?: HubStaffEntry[];
  formSites?: HubSite[];
  api?: ReturnType<typeof useData>["api"];
  /** Wave 7T-3: site ids a site-scoped viewer may act on; null = agency-wide. */
  rowActionScope?: Set<string> | null;
}) {
  const assignableStaff = formStaffList ?? staffList;
  const formSiteOptions = formSites ?? sites;
  // X7 (d): the database (or local store) writes each change's Activity
  // entry with the save; reload the workspace so the log shows it. Absent
  // outside the DataProvider (tests).
  const refreshWorkspace = useContext(DataContext)?.refresh ?? null;
  const [weekOffset, setWeekOffset] = useWeekOffset("teamSchedule");
  const [keptSite, setSiteFilter] = useEntryState("teamSchedule.site", "");
  const siteFilter = formSiteOptions.some((s) => s.id === keptSite) ? keptSite : "";
  // Design sample (2026-12-06): filter the week by person — multi-select,
  // applied live, no Apply step (see components/PersonFilter.tsx).
  const [keptStaff, setStaffFilter] = useEntryState<string[]>("teamSchedule.staff", []);
  const staffFilter = keptStaff.filter((id) => assignableStaff.some((s) => s.userId === id));
  const [shifts, setShifts] = useState<HrShift[]>([]);
  // T585: every house's shifts around this week, for the overlap check.
  // Null = could not be read; the database still refuses an overlap.
  const [agencyShifts, setAgencyShifts] = useState<HrShift[] | null>(null);
  // T808: hours already offered to staff are not "not covered". Undefined =
  // not read yet, null = could not be read.
  const [postings, setPostings] = useState<HrOpenShift[] | null | undefined>(undefined);
  // The week's read failed: the page shows that error, not a publish state.
  const [weekUnread, setWeekUnread] = useState(false);
  // Approved time off, plus any the database refused a save for because
  // this person may not read it (another house's request).
  const [timeOff, setTimeOff] = useState<TimeOffSpan[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // T589-style save feedback: what just happened, in words. A publish that was
  // refused keeps its reasons here, not in `error`, which every reload clears.
  const [{ saved, refused }, setOutcome] = useState({ saved: "", refused: "" });
  const setSaved = (text: string, reasons = "") => setOutcome({ saved: text, refused: reasons });
  const [busy, setBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<HrShift | null>(null);
  const [patterns, setPatterns] = useState<HrStaffingPattern[]>([]);
  // T587: a new shift starts as a draft, today unless a later week is open.
  const [form, setForm] = useState({ title: "Shift", siteId: "", staffId: "", date: centralTodayIso(), start: "08:00", end: "16:00", notes: "", status: SAFE_DEFAULT_STATUS });
  /** What the form opened with, so Escape asks only when something was entered. */
  const [formStart, setFormStart] = useState(form);
  // T586: the written reason for a held publish, or for correcting a past shift.
  const [publishReason, setPublishReason] = useState("");
  // T588: the shift waiting on "Yes, cancel the shift".
  const [removing, setRemoving] = useState<HrShift | null>(null);
  // T586: the week publish review.
  const [reviewOpen, setReviewOpen] = useState(false);
  // Batch 59: warn (never block) when the chosen assignee is a DSP who is
  // not training-cleared yet.
  const assignee = staffList.find((s) => s.userId === form.staffId);
  const clearanceWarning = useAssigneeClearanceWarning(api, assignee?.userId ?? null, assignee?.roleKey ?? null);
  // HR P0 (H-17) + T586: every assignable staff member's ONE readiness
  // verdict. The picker flags NOT READY; publishing a NOT READY person
  // needs a written reason. Loaded while the form or the review is open.
  const assigneeReadiness = useStaffReadiness(
    showForm || reviewOpen ? session : null,
    assignableStaff.map((s) => ({ userId: s.userId, roleKey: s.roleKey })),
    { store },
  );

  const weekStart = addIsoDays(currentWeekStart(), weekOffset * 7);
  const days = useMemo(() => weekDates(weekStart), [weekStart]);
  const recurringWeekStart = useMemo(() => new Date(`${weekStart}T12:00:00`), [weekStart]);

  // T168: only the newest read may land. Loads restart whenever the store,
  // week or site filter changes (a reload rebuilds the store as the
  // workspace arrives); without this guard an older read that resolved
  // late could overwrite the current week with stale or empty rows.
  const loadSeq = useRef(0);
  const load = () => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setError("");
    const { fromIso, toIso } = coverageQueryWindow(weekStart);
    const wideFrom = coverageQueryWindow(addIsoDays(weekStart, -7)).fromIso;
    const wideTo = coverageQueryWindow(addIsoDays(weekStart, 7)).toIso;
    store
      .listShifts(wideFrom, wideTo)
      .then((rows) => {
        if (seq === loadSeq.current) setAgencyShifts(rows.filter((row) => row.status !== "cancelled"));
      })
      .catch(() => {
        if (seq === loadSeq.current) setAgencyShifts(null);
      });
    shiftStore
      .listOpenShifts()
      .then((rows) => {
        if (seq === loadSeq.current) setPostings(rows);
      })
      .catch(() => {
        if (seq === loadSeq.current) setPostings(null);
      });
    store
      .listShifts(fromIso, toIso, siteFilter || undefined)
      .then((rows) => {
        if (seq !== loadSeq.current) return;
        setShifts(rows.filter((shift) =>
          shift.status !== "cancelled" && days.some((date) => shiftTouchesDate(shift.startsAt, shift.endsAt, date)),
        ));
        setWeekUnread(false);
        setLoading(false);
      })
      .catch((err) => {
        if (seq !== loadSeq.current) return;
        setWeekUnread(true);
        setError(errMessage(err, "Could not load shifts."));
        setLoading(false);
      });
  };

  useEffect(() => {
    load();
    // An unmounted tab ignores whatever is still in flight.
    return () => {
      loadSeq.current += 1;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, shiftStore, weekStart, days, siteFilter]);

  // A notice speaks about the week and site it was given on.
  useEffect(() => setSaved(""), [weekStart, siteFilter]);

  // The person filter: everyone this viewer can schedule, with their home
  // as the second line; the most-scheduled people this week are pinned.
  const filterPeople = useMemo(
    () =>
      assignableStaff.map((s) => ({
        id: s.userId,
        name: s.fullName,
        detail: s.siteName ?? (s.siteId ? siteName(sites, s.siteId) : null),
      })),
    [assignableStaff, sites],
  );
  const frequentStaff = useMemo(
    () => frequentPeople(shifts.map((s) => ({ personId: s.staffId, at: s.startsAt }))),
    [shifts],
  );
  const shiftsFor = (ids: string[]) => {
    if (!ids.length) return shifts;
    const wanted = new Set(ids);
    return shifts.filter((s) => s.staffId !== null && wanted.has(s.staffId));
  };
  const visibleShifts = shiftsFor(staffFilter);
  const staffResultLabel = (ids: string[]) => {
    const n = shiftsFor(ids).length;
    const shiftsText = `${n} shift${n === 1 ? "" : "s"}`;
    if (!ids.length) return `Show all ${shiftsText}`;
    return `Show ${shiftsText} for ${ids.length} ${ids.length === 1 ? "person" : "people"}`;
  };

  // Recurring coverage comes from staffing patterns, shown alongside the
  // dated one-off shifts.
  useEffect(() => {
    let cancelled = false;
    store
      .listStaffingPatterns({})
      .then((p) => {
        if (!cancelled) setPatterns(p);
      })
      .catch(() => {
        if (!cancelled) setPatterns([]);
      });
    return () => {
      cancelled = true;
    };
  }, [store]);

  // Approved time off takes a person off the list of who can be assigned.
  useEffect(() => {
    let current = true;
    store
      .listTimeOffRequests({})
      .then((rows) => current && setTimeOff(rows))
      .catch(() => current && setTimeOff([]));
    return () => {
      current = false;
    };
  }, [store]);

  const withSiteNames = (rows: readonly HrShift[]): OverlapShift[] =>
    rows.map((row) => ({ ...row, siteName: row.siteId ? siteName(sites, row.siteId) : null }));
  const overlapPool: OverlapShift[] = withSiteNames(agencyShifts ?? shifts);
  /** Who and where, for a picker line: "Name — DSP · Maple House". */
  const pickerLabel = (s: HubStaffEntry) => {
    const role = s.roleKey ? roleLabel(s.roleKey) : "Staff";
    const home = s.siteName ?? (s.siteId ? siteName(sites, s.siteId) : "Agency-wide");
    const ready = assigneeReadiness.byStaff.get(s.userId)?.verdict === "not_ready" ? ` — ${READINESS_VERDICT_LABELS.not_ready}` : "";
    return `${s.fullName} — ${role} · ${home}${ready}`;
  };
  // T586 fails closed: null = no verdict yet (loading, failed or never
  // read), which holds a publish back exactly like NOT READY.
  const notReadyReasons = (staffId: string | null | undefined): string[] | null =>
    staffId ? publishReadiness(assigneeReadiness.byStaff, staffId, readinessReasonText) : [];
  const describeShift = (s: HrShift) =>
    `${shiftWhen(s.startsAt, s.endsAt)} · ${staffName(staffList, s.staffId)} · ${siteName(sites, s.siteId)}`;

  // Live checks on the open form (T585 overlap, T586 NOT READY, T587 past).
  const formSpan = showForm ? shiftSpanFromForm(form.date, form.start, form.end) : null;
  // A shift that is over is corrected on the record, with a reason.
  const correcting = Boolean(editing && shiftHasEnded(editing.endsAt));
  // T806: a new shift whose hours are over goes on the record the same way.
  const addsPast = Boolean(!editing && formSpan && shiftHasEnded(formSpan.endsAt));
  const onRecord = correcting || addsPast;
  const formOverlaps =
    formSpan && form.staffId && form.status !== "cancelled"
      ? findShiftOverlaps({ id: editing?.id ?? null, staffId: form.staffId, ...formSpan }, overlapPool)
      : [];
  const formReadiness = form.status === "published" ? notReadyReasons(form.staffId) : [];
  const formNotReady = formReadiness ?? [];
  const formUnchecked = formReadiness === null;
  // Under way, or an edit moved into the past: neither publishable nor a record yet.
  const formIsPast = Boolean(
    !onRecord && formSpan && shiftIsPast(formSpan.startsAt) &&
      (!editing || editing.startsAt !== formSpan.startsAt || editing.status !== form.status),
  );
  const startedRefusal = formSpan
    ? `${shiftWhen(formSpan.startsAt, formSpan.endsAt)} has already started. ${
        editing ? "Choose today or a later day." : "Choose a later start, or add it once it has ended."
      }`
    : "";
  const assigneeName = assignee?.fullName ?? "This person";
  // A past shift's title and notes can be edited without one: the record of who worked when stays the same.
  const correctsRecord = Boolean(
    correcting && editing && (
      !formSpan ||
      form.staffId !== (editing.staffId ?? "") ||
      form.siteId !== (editing.siteId ?? "") ||
      form.status !== editing.status ||
      Date.parse(formSpan.startsAt) !== Date.parse(editing.startsAt) ||
      Date.parse(formSpan.endsAt) !== Date.parse(editing.endsAt)
    ),
  );
  const candidateOf = (s: HubStaffEntry) => ({ ...s, id: s.userId, name: s.fullName });
  const candidates = formSpan
    ? shiftCandidates({
        staff: assignableStaff.map(candidateOf),
        shift: { id: editing?.id ?? "", siteId: form.siteId || null, ...formSpan },
        todayIso: centralTodayIso(),
        timeOff,
        shifts: overlapPool,
        correction: onRecord,
      })
    : [];
  const outsideNoteFor = (staffId: string | null, siteId: string | null) => {
    const person = staffId ? staffList.find((s) => s.userId === staffId) : undefined;
    return person ? outsideHouseNote(candidateOf(person), siteId) : null;
  };
  const formOutsideNote =
    form.status === "published" &&
    (form.staffId !== editing?.staffId || form.siteId !== (editing?.siteId ?? "") || editing?.status !== "published")
      ? outsideNoteFor(form.staffId || null, form.siteId || null)
      : null;

  // Approved time off: asked for a draft too, as the database does. A reason
  // already written for the same person and time still stands.
  const formSameTime = Boolean(
    editing && formSpan &&
      Date.parse(formSpan.startsAt) === Date.parse(editing.startsAt) &&
      Date.parse(formSpan.endsAt) === Date.parse(editing.endsAt),
  );
  const formSamePerson = editing?.staffId === form.staffId;
  const formTimeOff = Boolean(
    !onRecord && formSpan && form.staffId && form.status !== "cancelled" &&
      !(formSamePerson && formSameTime &&
        (editing?.timeOffReason || (form.siteId === (editing?.siteId ?? "") && form.status === editing?.status))) &&
      approvedTimeOffDuring(timeOff, form.staffId, formSpan),
  );

  const formPublishHold: PublishHoldKind[] = [
    ...(formTimeOff ? (["time_off"] as const) : []),
    ...(formOutsideNote ? (["outside"] as const) : []),
    ...(formUnchecked ? (["unchecked"] as const) : formNotReady.length > 0 ? (["not_ready"] as const) : []),
  ];

  /** A reason answers for one kind of save, so it does not follow a new shift into or out of the past. */
  const changeTimes = (next: Partial<Pick<typeof form, "date" | "start" | "end">>) => {
    const times = { ...form, ...next };
    const span = shiftSpanFromForm(times.date, times.start, times.end);
    if (!editing && addsPast !== Boolean(span && shiftHasEnded(span.endsAt))) setPublishReason("");
    setForm(times);
  };

  const formOpener = useRef(ADD_SHIFT_ID);
  const openForm = (shift: HrShift | null, start: typeof form, openedBy: string) => {
    formOpener.current = openedBy;
    setEditing(shift);
    setForm(start);
    setFormStart(start);
    setPublishReason("");
    setSaved("");
    setError("");
    setShowForm(true);
  };
  // Cancel goes back to the button that opened the form; a save goes to Add
  // shift, with what was saved said beside it.
  const returnFocus = useReturnFocus(busy);
  const closeForm = () => {
    returnFocus(formOpener.current, ADD_SHIFT_ID);
    setShowForm(false);
    setError("");
  };

  const openCreate = () => {
    openForm(null, {
      title: "Shift",
      siteId: siteFilter,
      staffId: "",
      date: safeShiftDefaultDate(weekStart, centralTodayIso()),
      start: "08:00",
      end: "16:00",
      notes: "",
      status: SAFE_DEFAULT_STATUS,
    }, ADD_SHIFT_ID);
  };

  const openEdit = (s: HrShift, openedBy: string) => {
    openForm(s, {
      title: s.title,
      siteId: s.siteId ?? "",
      staffId: s.staffId ?? "",
      ...shiftFormFromSpan(s.startsAt, s.endsAt),
      notes: shiftNotesForDisplay(s.notes) ?? "",
      status: s.status,
    }, openedBy);
  };

  const save = async () => {
    if (!form.title.trim()) {
      setError("Give the shift a title.");
      return;
    }
    const span = shiftSpanFromForm(form.date, form.start, form.end);
    if (!span) {
      setError("Choose a date and two different times.");
      return;
    }
    const { startsAt: startsAtIso, endsAt: endsAtIso } = span;
    const spanProblem = hrShiftSpanProblem(startsAtIso, endsAtIso);
    if (spanProblem) {
      // The usual cause is a 12-hour time input left on AM for an evening
      // shift (3:00 PM entered as 3:00 AM makes a 20-hour shift) — name
      // the span so the slip is obvious instead of silently saving it.
      const hours = Math.round(
        (new Date(endsAtIso).getTime() - new Date(startsAtIso).getTime()) / 3_600_000,
      );
      setError(
        `${spanProblem} This one runs ${hours} hours (${form.start}–${form.end}) — check the AM and PM on both times.`,
      );
      return;
    }
    if (formOverlaps.length > 0) {
      setError(`${overlapMessage(assigneeName, formOverlaps[0])} One person cannot work two shifts at once. Change the time or the person.`);
      return;
    }
    if (correcting) {
      if (correctsRecord && !publishReason.trim()) {
        setError(new PastShiftError().message);
        return;
      }
    } else if (addsPast) {
      if (!form.staffId) {
        setError("Choose who worked this shift.");
        return;
      }
      if (!publishReason.trim()) {
        setError("Write the reason for adding a past shift.");
        return;
      }
    } else if (formIsPast && form.status !== "cancelled") {
      setError(startedRefusal);
      return;
    }
    if (formTimeOff && !publishReason.trim()) {
      setError(`${assigneeName} has approved time off then. Write the reason they are working it, or choose someone else.`);
      return;
    }
    if (!onRecord && formOutsideNote && !publishReason.trim()) {
      setError(`${assigneeName}: ${formOutsideNote} Save it as a draft, or write the reason.`);
      return;
    }
    if (!onRecord && formUnchecked && !publishReason.trim()) {
      setError(
        assigneeReadiness.loading
          ? `Still checking ${assigneeName}'s readiness. Try again in a moment, or save it as a draft.`
          : `${assigneeName}'s readiness could not be checked. Save it as a draft, or write why they should be published anyway.`,
      );
      return;
    }
    if (!onRecord && formNotReady.length > 0 && !publishReason.trim()) {
      setError(`${assigneeName} is NOT READY. Save it as a draft, or write why they should be published anyway.`);
      return;
    }
    setBusy(true);
    setError("");
    setSaved("");
    try {
      const baseNotes = form.notes.trim() ? form.notes.trim() : null;
      const notes =
        !onRecord && formPublishHold.length > 0 && publishReason.trim()
          ? notesWithPublishOverride(baseNotes, formPublishHold, publishReason)
          : baseNotes;
      const input: HrShiftInput = {
        siteId: form.siteId || null,
        staffId: form.staffId || null,
        title: form.title.trim(),
        startsAt: startsAtIso,
        endsAt: endsAtIso,
        // Already worked: there is no draft left to publish.
        status: addsPast ? "published" : form.status,
        notes,
        ...(correctsRecord || addsPast ? { correctionReason: publishReason.trim() } : {}),
        ...(formTimeOff ? { timeOffReason: publishReason.trim() } : {}),
      };
      if (editing) await store.updateShift(editing.id, input);
      else await store.createShift(input);
      const who = form.staffId ? assigneeName : "Nobody";
      setSaved(
        correcting
          ? correctsRecord
            ? "Past shift corrected. The reason is in the activity log."
            : "Saved. Who worked and when did not change."
          : addsPast
          ? `Past shift added: ${shiftWhen(startsAtIso, endsAtIso)}, ${who}. The reason is in the activity log.`
          : form.status === "published"
          ? form.staffId
            ? `Saved and published. ${who} was notified just now and will get reminders before the shift.`
            : "Saved and published as an open shift."
          : form.status === "scheduled"
            ? "Saved as a draft. Staff cannot see it until you publish it."
            : "Saved. The shift is cancelled.",
      );
      returnFocus(ADD_SHIFT_ID);
      setShowForm(false);
      setEditing(null);
      load();
      void refreshScheduleActivity(refreshWorkspace);
    } catch (err) {
      if (err instanceof TimeOffConflictError && !onRecord) {
        setTimeOff((rows) => [...rows, timeOffForShift(form.staffId, span)]);
      }
      setError(
        err instanceof ShiftOverlapError || err instanceof TimeOffConflictError
          ? err.message.replace(/^This person/, assigneeName)
          : errMessage(err, "Could not save the shift."),
      );
    } finally {
      setBusy(false);
    }
  };

  // T588: cancel (never a silent hard delete): kept for the audit trail,
  // and the person on it is told.
  const confirmRemove = async () => {
    if (!removing) return;
    setBusy(true);
    setError("");
    setSaved("");
    try {
      await store.updateShift(removing.id, { status: "cancelled" });
      setSaved(
        removing.status === "published" && removing.staffId
          ? `Shift cancelled. ${staffName(staffList, removing.staffId)} was notified.`
          : "Shift cancelled.",
      );
      setRemoving(null);
      load();
      void refreshScheduleActivity(refreshWorkspace);
    } catch (err) {
      setError(errMessage(err, "Could not cancel the shift."));
    } finally {
      setBusy(false);
    }
  };

  // T586/T590: publish the week's drafts through the gate.
  const weekState = weekPublishState(shifts);
  // T808: the same count the phone's Scheduling shows for one house. Across all
  // sites, one not staffed round the clock (a day program) owes no such hours.
  const uncoveredByHouse = formSiteOptions
    .filter((site) => (siteFilter ? site.id === siteFilter : site.facts?.staffed24h))
    .map((site) =>
      openWeek({
        dates: days,
        shifts: shifts.filter((s) => s.siteId === site.id),
        postings: (postings ?? []).filter((row) => row.siteId === site.id),
        hours: site.facts ?? null,
        now: new Date(),
      }).notCovered.length,
    )
    .filter((count) => count > 0);
  const uncovered = postings && {
    count: uncoveredByHouse.reduce((sum, count) => sum + count, 0),
    houses: uncoveredByHouse.length,
  };
  const drafts = shifts.filter(
    (s) => s.status === "scheduled" && rowActionAllowed(rowActionScope ?? null, s.siteId),
  );
  const notReadyMap = new Map(
    drafts.flatMap((s) => (s.staffId ? [[s.staffId, notReadyReasons(s.staffId)] as const] : [])),
  );
  const gate = publishGate({
    drafts,
    allShifts: overlapPool,
    notReady: notReadyMap,
    nameOf: (id) => staffName(staffList, id),
    outsideNote: (shift) => outsideNoteFor(shift.staffId, shift.siteId),
    timeOff,
  });
  const publishDrafts = async ({ overrideIds, reason }: { overrideIds: string[]; reason: string }) => {
    setBusy(true);
    setError("");
    setSaved("");
    let published = 0;
    const notified = new Set<string>();
    const failures: string[] = [];
    const run = async (shift: HrShift, patch: Partial<HrShiftInput>) => {
      try {
        await store.updateShift(shift.id, patch);
        published += 1;
        if (shift.staffId) notified.add(shift.staffId);
      } catch (err) {
        if (err instanceof TimeOffConflictError && shift.staffId) {
          const row = timeOffForShift(shift.staffId, shift);
          setTimeOff((rows) => [...rows, row]);
        }
        failures.push(`${describeShift(shift)}: ${errMessage(err, "could not publish")}`);
      }
    };
    for (const shift of gate.clear) await run(shift, { status: "published" });
    for (const row of gate.held) {
      if (!overrideIds.includes(row.shift.id)) continue;
      const kinds = row.holds.map((hold) => hold.kind);
      await run(row.shift, {
        status: "published",
        notes: notesWithPublishOverride(row.shift.notes, kinds, reason),
        ...(kinds.includes("time_off") ? { timeOffReason: reason } : {}),
      });
    }
    setBusy(false);
    setReviewOpen(false);
    const held = drafts.length - published - failures.length;
    const result = { published, held, failed: failures.length, notified: notified.size, weekHasShifts: true };
    const why = failures.join(" ");
    // Nothing published is not a success, so it is only ever said as a refusal.
    if (published === 0 && why) setSaved("", `${publishWeekNotice({ ...result, reasonsFollow: true })} ${why}`);
    else setSaved(publishWeekNotice(result), why);
    load();
    if (published > 0) void refreshScheduleActivity(refreshWorkspace);
  };

  const statusWords = (status: HrShift["status"]) =>
    status === "published" ? "Published" : status === "scheduled" ? "Draft · staff cannot see it" : "Cancelled";

  return (
    <section className="hub-card" aria-label="Team schedule">
      <div className="hub-row">
        <div>
          <h2>Team Schedule</h2>
          <p className="hub-sub">Week of {fmtDate(weekStart)}. Add shifts as drafts, then publish: staff are notified the moment a shift is published to them, and reminded before it starts.</p>
        </div>
        <button id={ADD_SHIFT_ID} className="hub-btn primary" onClick={openCreate}>
          <Plus size={18} /> Add shift
        </button>
      </div>
      {error && !showForm && <div className="hub-error" role="alert">{error}</div>}
      {refused && <div className="hub-error" role="alert">{refused}</div>}
      {saved && (
        <p className="sched-saved" role="status">
          <Check size={18} aria-hidden="true" /> {saved}
        </p>
      )}
      {/* Under the button that opens it. Below the recurring plan it opened several
          phone screens down, so Add shift looked like it did nothing. */}
      {showForm && (
        <OrderForm
          key={editing?.id ?? "new"}
          as="div"
          className="hub-inline-form hub-shift-form"
          label={correcting ? "Correct a past shift" : editing ? "Edit shift" : "Add shift"}
          busy={busy}
          unsaved={publishReason.trim() !== "" || JSON.stringify(form) !== JSON.stringify(formStart)}
          onClose={closeForm}
        >
          <h3>{correcting ? "Correct a past shift" : editing ? "Edit shift" : "Add shift"}</h3>
          <div className="hub-form">
            <label>
              Title
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="DSP day shift" />
            </label>
            <label>
              Assign to
              <AppSelect
                value={form.staffId}
                onChange={(next) => setForm({ ...form, staffId: next })}
                options={[
                  { value: "", label: "Open shift (unassigned)" },
                  ...CANDIDATE_GROUPS.flatMap(({ group, label }) => {
                    const rows = candidates.filter((row) => row.group === group);
                    return rows.length === 0
                      ? []
                      : [{
                          label,
                          options: rows.map((row) => ({
                            value: row.id,
                            label: `${pickerLabel(assignableStaff.find((s) => s.userId === row.id)!)}${row.note ? `. ${row.note}` : ""}`,
                            disabled: group === "unavailable",
                          })),
                        }];
                  }),
                  // Whoever is on it now stays named, even when they could not be picked today.
                  ...(form.staffId && !candidates.some((row) => row.id === form.staffId)
                    ? [{ value: form.staffId, label: staffName(staffList, form.staffId) }]
                    : []),
                ]}
              />
            </label>
            {!onRecord && clearanceWarning && (
              <p className="hub-clearance-warning" role="alert">
                {clearanceWarning}
              </p>
            )}
            <AssigneeReadinessFlag
              staffId={onRecord ? null : (assignee?.userId ?? null)}
              roleKey={assignee?.roleKey ?? null}
              className="hub-clearance-warning readiness-flag"
              session={session}
              deps={{ store }}
            />
            <label>
              Site
              <AppSelect
                value={form.siteId}
                onChange={(next) => setForm({ ...form, siteId: next })}
                options={[
                  { value: "", label: "All sites" },
                  ...formSiteOptions.map((s) => ({ value: s.id, label: s.name })),
                ]}
              />
            </label>
            <label>
              Date
              <input type="date" value={form.date} onChange={(e) => changeTimes({ date: e.target.value })} />
            </label>
            <label>
              Start
              <input type="time" value={form.start} onChange={(e) => changeTimes({ start: e.target.value })} />
            </label>
            <label>
              End
              <input type="time" value={form.end} onChange={(e) => changeTimes({ end: e.target.value })} />
            </label>
            {!addsPast && (
              <label>
                Status
                <AppSelect
                  value={form.status}
                  onChange={(next) => setForm({ ...form, status: next as HrShift["status"] })}
                  options={[
                    { value: "scheduled", label: "Draft — staff cannot see it yet" },
                    { value: "published", label: "Published — staff are notified now" },
                    ...(editing ? [{ value: "cancelled", label: "Cancelled — staff are told" }] : []),
                  ]}
                />
              </label>
            )}
            <label className="hub-form-wide">
              Notes
              <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="Bring keys" />
            </label>
          </div>
          {formIsPast && form.status !== "cancelled" && (
            <div className="sched-overlap" role="alert">
              <p><AlertOctagon size={18} aria-hidden="true" /> {startedRefusal}</p>
            </div>
          )}
          {formOverlaps.length > 0 && (
            <div className="sched-overlap" role="alert" data-testid="shift-overlap-warning">
              {formOverlaps.slice(0, 3).map((clash) => (
                <p key={clash.id}><AlertOctagon size={18} aria-hidden="true" /> {overlapMessage(assigneeName, clash)} One person cannot work two shifts at once. Change the time or the person.</p>
              ))}
            </div>
          )}
          {correctsRecord && (
            <div className="sched-overlap" role="status" data-testid="shift-correction">
              <p><AlertOctagon size={18} aria-hidden="true" /> This shift has already ended, so this is a correction to the record.</p>
              <label className="sched-reason">
                Reason for the correction (kept with the shift and in the activity log)
                <textarea rows={2} value={publishReason} onChange={(e) => setPublishReason(e.target.value)} />
              </label>
            </div>
          )}
          {addsPast && (
            <div className="sched-overlap" role="status" data-testid="shift-adds-past">
              <p><AlertOctagon size={18} aria-hidden="true" /> This shift has already ended, so it goes straight on the record. Nobody is notified.</p>
              <label className="sched-reason">
                Reason for adding a past shift (kept with the shift and in the activity log)
                <textarea rows={2} value={publishReason} onChange={(e) => setPublishReason(e.target.value)} />
              </label>
            </div>
          )}
          {formTimeOff && (
            <div className="sched-overlap" role="alert" data-testid="shift-time-off">
              <p><AlertOctagon size={18} aria-hidden="true" /> {assigneeName} has approved time off then.</p>
              {!formUnchecked && formNotReady.length === 0 && (
                <label className="sched-reason">
                  {formOutsideNote
                    ? "Reason for putting them on this shift (kept with the shift and in the activity log)"
                    : "Reason they are working it (kept with the shift and in the activity log)"}
                  <textarea rows={2} value={publishReason} onChange={(e) => setPublishReason(e.target.value)} />
                </label>
              )}
            </div>
          )}
          {!onRecord && formOutsideNote && (
            <div className="sched-overlap" role="alert" data-testid="shift-outside-house">
              <p><AlertOctagon size={18} aria-hidden="true" /> {assigneeName}: {formOutsideNote}</p>
              {formPublishHold.length === 1 && (
                <label className="sched-reason">
                  Reason for covering from outside this house (kept with the shift)
                  <textarea rows={2} value={publishReason} onChange={(e) => setPublishReason(e.target.value)} />
                </label>
              )}
            </div>
          )}
          {!onRecord && formUnchecked && assigneeReadiness.loading && (
            <p className="sched-muted" role="status" data-testid="shift-readiness-checking">
              Checking {assigneeName}&rsquo;s readiness before this can publish…
            </p>
          )}
          {!onRecord && formUnchecked && !assigneeReadiness.loading && (
            <div className="sched-overlap" role="alert" data-testid="shift-readiness-unchecked">
              <p><AlertOctagon size={18} aria-hidden="true" /> Publishing is held: {assigneeName}&rsquo;s readiness could not be checked.</p>
              <p>Save it as a draft and try again, or write why they should be published anyway.</p>
              <label className="sched-reason">
                Reason for publishing before readiness is checked (kept with the shift)
                <textarea rows={2} value={publishReason} onChange={(e) => setPublishReason(e.target.value)} />
              </label>
            </div>
          )}
          {!onRecord && formNotReady.length > 0 && (
            <div className="sched-overlap" role="alert" data-testid="shift-not-ready-gate">
              <p><AlertOctagon size={18} aria-hidden="true" /> Publishing is held: {assigneeName} is NOT READY — {formNotReady.slice(0, 3).join("; ")}{formNotReady.length > 3 ? `; and ${formNotReady.length - 3} more` : ""}.</p>
              <p>Save it as a draft until they are ready, or write why they should be published anyway.</p>
              <label className="sched-reason">
                Reason for publishing while NOT READY (kept with the shift)
                <textarea rows={2} value={publishReason} onChange={(e) => setPublishReason(e.target.value)} />
              </label>
            </div>
          )}
          {error && <div className="hub-error" role="alert">{error}</div>}
          <div className="hub-form-actions">
            <button className="hub-btn primary" disabled={busy || formOverlaps.length > 0} onClick={save}>
              <Check size={16} /> {addsPast ? "Save past shift" : correcting ? "Save correction" : form.status === "published" ? "Save and notify" : "Save shift"}
            </button>
            <button className="hub-btn" onClick={closeForm}>Cancel</button>
          </div>
        </OrderForm>
      )}
      <div className="hub-form" style={{ marginBottom: 16 }}>
        <div className="hub-week-nav">
          <button className="hub-btn" onClick={() => setWeekOffset((o) => o - 1)} aria-label="Previous week">
            <ChevronLeft size={18} />
          </button>
          <button className="hub-btn" onClick={() => setWeekOffset(0)}>This week</button>
          <button className="hub-btn" onClick={() => setWeekOffset((o) => o + 1)} aria-label="Next week">
            <ChevronRight size={18} />
          </button>
        </div>
        <label>
          Site
          <AppSelect
            value={siteFilter}
            onChange={setSiteFilter}
            options={[
              { value: "", label: "All sites" },
              ...formSiteOptions.map((s) => ({ value: s.id, label: s.name })),
            ]}
          />
        </label>
      </div>
      {!loading && !weekUnread && (
        <WeekPublishBanner
          state={weekState}
          uncovered={uncovered}
          busy={busy}
          onPublish={() => {
            setError("");
            if (drafts.length > 0) {
              setSaved("");
              setReviewOpen(true);
            } else {
              // X7 (a): nothing to publish is said, never a dead button.
              setSaved(publishWeekNotice({ published: 0, weekHasShifts: weekState.total > 0, uncovered: uncovered?.count }));
            }
          }}
        />
      )}
      <h3 style={{ margin: "20px 0 8px" }}>Recurring coverage this week</h3>
      <p className="hub-sub">
        The recurring plan (from staffing patterns) next to the one-off shifts
        below. Dated shifts remain the source of truth for actual coverage.
      </p>
      <RecurringCoverageStrip patterns={patterns} staffList={staffList} weekStart={recurringWeekStart} />
      {/* The person filter sits directly above the dated shifts it filters
          (the recurring strip above is the plan, not filtered). */}
      <h3 style={{ margin: "20px 0 8px" }}>Shifts this week</h3>
      <div className="hub-person-filter">
        <PersonFilter
          label="Staff"
          people={filterPeople}
          frequentIds={frequentStaff}
          frequentLabel="Most scheduled this week"
          selected={staffFilter}
          onChange={setStaffFilter}
          resultLabel={staffResultLabel}
        />
      </div>
      {loading ? (
        <p>Loading shifts…</p>
      ) : shifts.length === 0 ? (
        <Empty title="No shifts this week" text="Add the first shift to get the week scheduled." mark="quiet" />
      ) : visibleShifts.length === 0 ? (
        <Empty title="No shifts for the people you picked" text="Nobody you picked works this week. Remove a name or use Clear all." mark="quiet" />
      ) : (
        days.map((stamp) => {
          const dayShifts = visibleShifts.filter((s) => shiftTouchesDate(s.startsAt, s.endsAt, stamp));
          if (!dayShifts.length) return null;
          return (
            <div className="hub-day-group" key={stamp}>
              <h3>{dayHeading(stamp)}</h3>
              <ul className="hub-list">
                {dayShifts.map((s) => {
                  const clash = s.staffId ? findShiftOverlaps(s, overlapPool)[0] : undefined;
                  return (
                  <li className="hub-list-item" key={s.id}>
                    <div className="hub-item-main">
                      <span className="hub-item-title">
                        {shiftTimeOnDate(s.startsAt, s.endsAt, stamp)} · {s.title}
                      </span>
                      <span className="hub-item-sub">
                        {staffName(staffList, s.staffId)} · {siteName(sites, s.siteId)}
                        {s.notes ? ` · ${shiftNotesForDisplay(s.notes)}` : ""}
                      </span>
                      {clash && (
                        <span className="hub-item-sub sched-ack is-unseen">
                          <AlertOctagon size={16} aria-hidden="true" /> Overlaps: {overlapMessage(staffName(staffList, s.staffId), clash)}
                        </span>
                      )}
                      <ShiftAckLine shift={s} />
                    </div>
                    <div className="hub-row">
                      <span className={statusClass(s.status)}>{statusWords(s.status)}</span>
                      {/* Wave 7T-3: rows stay visible agency-wide, but a
                          site-scoped viewer only gets Edit/Cancel on rows
                          inside their houses (see hubRowActionScope). */}
                      {rowActionAllowed(rowActionScope ?? null, s.siteId) && (
                        <>
                          <button id={`team-schedule-edit-${stamp}-${s.id}`} className="hub-btn" aria-label={`${shiftHasEnded(s.endsAt) ? "Correct past" : "Edit"} shift ${s.title}`} onClick={(event) => openEdit(s, event.currentTarget.id)}>
                            <Pencil size={16} />
                          </button>
                          {!shiftHasEnded(s.endsAt) && (
                            <button className="hub-btn danger" aria-label={`Cancel shift ${s.title}`} disabled={busy} onClick={() => setRemoving(s)}>
                              <Trash2 size={16} />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </li>
                  );
                })}
              </ul>
            </div>
          );
        })
      )}
      {removing && (
        <ConfirmShiftRemoval
          description={`${shiftWhen(removing.startsAt, removing.endsAt)} at ${siteName(sites, removing.siteId)}`}
          staffName={removing.staffId ? staffName(staffList, removing.staffId) : null}
          published={removing.status === "published"}
          busy={busy}
          onConfirm={() => void confirmRemove()}
          onClose={() => setRemoving(null)}
        />
      )}
      {reviewOpen && (
        <PublishReviewDialog
          clear={gate.clear}
          held={gate.held}
          uncovered={uncovered}
          describe={describeShift}
          checking={assigneeReadiness.loading}
          busy={busy}
          onPublish={(input) => void publishDrafts(input)}
          onClose={() => setReviewOpen(false)}
        />
      )}
      <SwapApprovalList session={session} store={store} staffList={staffList} />
    </section>
  );
}

/* -------------------------- swap approvals (manager) ---------------------- */

/**
 * Manager view of pending shift swaps (gated on hub.manage_schedule by the
 * tab itself). Approve or deny with an optional note; the requester is
 * notified of the decision.
 */
function SwapApprovalList({
  session,
  store,
  staffList,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
}) {
  const notifyClient = useNotifyClient();
  const refreshWorkspace = useContext(DataContext)?.refresh ?? null;
  const [swaps, setSwaps] = useState<HrShiftSwap[]>([]);
  const [shifts, setShifts] = useState<HrShift[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [decidingId, setDecidingId] = useState<string | null>(null);
  const [decisionNote, setDecisionNote] = useState("");

  const load = () => {
    setLoading(true);
    setError("");
    loadSwapsWithShifts(store, (s) => s.status === "pending")
      .then((read) => {
        setSwaps(read.swaps);
        setShifts(read.shifts);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load shift swaps."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const shiftById = new Map(shifts.map((s) => [s.id, s]));
  // T807: past its shift a swap is no longer pending, though nobody decided it.
  const expired = swaps.filter((s) => swapExpiredReason({ swap: s, shifts }));
  const pending = swaps.filter((s) => swapStillPending({ swap: s, shifts }));

  /** T832: every note starts blank, so one written for another swap is never sent. */
  const openDecision = (id: string | null) => {
    setDecidingId(id);
    setDecisionNote("");
  };

  const decide = async (swap: HrShiftSwap, approve: boolean) => {
    setBusy(true);
    setError("");
    try {
      const updated = await store.decideShiftSwap(
        swap.id,
        approve,
        session.userId,
        decisionNote.trim() ? decisionNote.trim() : undefined,
      );
      if (notifyClient) {
        void emitHrEvent(
          notifyClient,
          swapDecidedPayload({
            agencyId: session.agencyId,
            userId: swap.requesterId,
            swapId: updated.id,
            approved: updated.status === "approved",
            title: approve ? "Your shift swap was approved" : "Your shift swap was denied",
            body: approve
              ? `Your swap offer (${describeShift(shiftById.get(updated.offeredShiftId))}) was approved.`
              : `Your swap offer (${describeShift(shiftById.get(updated.offeredShiftId))}) was denied.${decisionNote.trim() ? ` Note: ${decisionNote.trim()}` : ""}`,
          }),
        );
      }
      openDecision(null);
      load();
      // X7 (d): an approved swap is a schedule change, so its entries show at once.
      if (approve) void refreshScheduleActivity(refreshWorkspace);
    } catch (err) {
      setError(errMessage(err, "Could not decide the swap."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-label="Shift swap approvals" style={{ marginTop: 24 }}>
      <h3>Shift swap approvals</h3>
      <p className="hub-sub">Pending swap requests — approve or deny with a note.</p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {loading ? (
        <p>Loading swaps…</p>
      ) : pending.length === 0 ? (
        <Empty title="No pending swaps" text={expired.length ? "Nothing is waiting for your decision." : "All swap requests have been decided."} mark="check" />
      ) : (
        <ul className="hub-list">
          {pending.map((s) => (
            <li className="hub-list-item" key={s.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {staffName(staffList, s.requesterId)} offers {describeShift(shiftById.get(s.offeredShiftId))}
                </span>
                <span className="hub-item-sub">
                  {s.requestedShiftId
                    ? `Wants in exchange: ${describeShift(shiftById.get(s.requestedShiftId))}`
                    : "Open claim — no exchange requested"}
                  {s.targetStaffId && s.status === "pending"
                    ? ` · With ${staffName(staffList, s.targetStaffId)}`
                    : s.status === "pending"
                      ? " · Open to everyone"
                      : ""}
                  {s.postedBy && s.postedBy !== s.requesterId ? ` · Posted by ${reviewerName(staffList, s.postedBy)}` : ""}
                </span>
                {s.status === "pending" && !s.targetStaffId && (
                  <span className="open-shift-why"><Info size={18} aria-hidden="true" /> Waiting for someone to claim it. You can approve after that.</span>
                )}
                {s.targetStaffId && (
                  <span className="open-shift-why">
                    {s.acceptedAt ? <Check size={18} aria-hidden="true" /> : <Info size={18} aria-hidden="true" />}{" "}
                    {s.acceptedAt
                      ? `${staffName(staffList, s.targetStaffId)} accepted.`
                      : `No yes on record from ${staffName(staffList, s.targetStaffId)}. Check with them before you approve.`}
                  </span>
                )}
                {decidingId === s.id ? (
                  <div className="hub-inline-form" style={{ marginTop: 8 }}>
                    <label>
                      Note (optional)
                      <input
                        value={decisionNote}
                        onChange={(e) => setDecisionNote(e.target.value)}
                      />
                    </label>
                    <div className="hub-form-actions">
                      <button className="hub-btn primary" disabled={busy || !s.targetStaffId} onClick={() => decide(s, true)}>
                        <Check size={16} /> Approve
                      </button>
                      <button className="hub-btn danger" disabled={busy} onClick={() => decide(s, false)}>
                        <X size={16} /> Deny
                      </button>
                      <button className="hub-btn" onClick={() => openDecision(null)}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <button className="hub-btn" onClick={() => openDecision(s.id)}>
                      Decide
                    </button>
                  </div>
                )}
              </div>
              <span className={statusClass(s.status)}>{s.status}</span>
            </li>
          ))}
        </ul>
      )}
      {!loading && <ExpiredSwaps heading="Expired swaps, never decided" swaps={expired} shifts={shifts} staffList={staffList} />}
    </section>
  );
}

/* -------------------------------- Attendance ------------------------------ */

function AttendanceTab({
  session,
  store,
  staffList,
  sites,
  canSeeExceptions = false,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  /** Holds timeclock.manage_exceptions: show the exception tiles. */
  canSeeExceptions?: boolean;
}) {
  const [date, setDate] = useState(dayStamp(new Date()));
  // Time exception system: the "right now" tiles (critical / non-critical /
  // missed-punch requests waiting), each deep-linking to the filtered queue.
  const [tileCounts, setTileCounts] = useState<TimeExceptionTileCounts | null>(null);
  const [approachingOvertime, setApproachingOvertime] = useState<number | null>(null);
  useEffect(() => {
    if (!canSeeExceptions || !store.listTimeExceptions) return;
    let cancelled = false;
    store
      .listTimeExceptions(recentExceptionRange(centralTodayIso()))
      .then((rows) => {
        if (!cancelled) setTileCounts(timeExceptionTileCounts(rows));
      })
      .catch(() => {
        if (!cancelled) setTileCounts(null);
      });
    return () => {
      cancelled = true;
    };
  }, [store, canSeeExceptions]);
  const [siteFilter, setSiteFilter] = useState("");
  const [punchesByStaff, setPunchesByStaff] = useState<Record<string, HrPunch[]>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const visibleStaff = useMemo(
    () => staffList.filter((s) => !siteFilter || s.siteId === siteFilter),
    [staffList, siteFilter],
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    Promise.all(
      visibleStaff.map((s) =>
        store
          .listPunches(s.userId, agencyDaysRange(date).from, agencyDaysRange(date).to)
          .catch(() => [] as HrPunch[]),
      ),
    )
      .then((lists) => {
        if (cancelled) return;
        const map: Record<string, HrPunch[]> = {};
        visibleStaff.forEach((s, i) => {
          map[s.userId] = lists[i];
        });
        setPunchesByStaff(map);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load attendance."));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, date, visibleStaff]);

  return (
    <>
      <WhosHereNow session={session} store={store} staffList={staffList} sites={sites} />
      {canSeeExceptions && (
        <section className="hub-card" aria-label="Time exceptions at a glance" style={{ marginTop: 16 }}>
          <h2>Time exceptions</h2>
          <p className="hub-sub">
            The last 14 days for your houses. Tap a number to open those exceptions — missed-punch requests
            are approved or denied there.
          </p>
          <TimeExceptionTiles counts={tileCounts} approachingOvertime={approachingOvertime} overtimeHref="#weekly-hours" />
        </section>
      )}
      <PunchExceptions
        session={session}
        store={store}
        staffList={staffList}
        sites={sites}
        onApproachingOvertimeCount={setApproachingOvertime}
      />
      <section className="hub-card" aria-label="Attendance">
        <h2>Attendance</h2>
        <p className="hub-sub">Who clocked in on the selected day.</p>
        {error && <div className="hub-error" role="alert">{error}</div>}
        <div className="hub-form" style={{ marginBottom: 16 }}>
          <label>
            Date
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label>
            Site
            <AppSelect
              value={siteFilter}
              onChange={setSiteFilter}
              options={[
                { value: "", label: "All sites" },
                ...sites.map((s) => ({ value: s.id, label: s.name })),
              ]}
            />
          </label>
        </div>
        {loading ? (
          <p>Loading attendance…</p>
        ) : (
          <ul className="hub-list">
            {visibleStaff.map((s) => {
              const punches = punchesByStaff[s.userId] ?? [];
              const last = punches[punches.length - 1];
              return (
                <li className="hub-list-item" key={s.userId}>
                  <div className="hub-item-main">
                    <span className="hub-item-title">{s.fullName}</span>
                    <span className="hub-item-sub">
                      {punches.length === 0
                        ? "No punches"
                        : punches
                            .map((p) => `${p.kind === "in" ? "In" : "Out"} ${fmtTime(p.punchedAt)}`)
                            .join(" · ")}
                    </span>
                    {punches.map((p) => {
                      const where = punchLocationWords(p, sites.find((x) => x.id === p.geofenceSiteId)?.name);
                      return where ? (
                        <span className="hub-item-sub" key={p.id}>
                          {p.kind === "in" ? "In" : p.kind === "out" ? "Out" : "Transfer"} {fmtTime(p.punchedAt)}: {where}
                        </span>
                      ) : null;
                    })}
                  </div>
                  {last && (
                    <span className={statusClass(last.kind === "in" ? "submitted" : "complete")}>
                      {last.kind === "in" ? "Clocked in" : "Clocked out"}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

/* -------------------------------- Timecards -------------------------------- */

function TimecardsTab({
  session,
  store,
  staffList,
  sites,
  onChanged,
  focus = null,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
  onChanged: () => void;
  /** The exception queue's "Fix on the timecard": this person's card for the period holding that day. */
  focus?: { staffId: string; workDate: string } | null;
}) {
  const [periodId, setPeriodId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [windowPunches, setWindowPunches] = useState<HrPunch[]>([]);
  const [shifts, setShifts] = useState<HrShift[]>([]);
  const [approval, setApproval] = useState<HrTimecardApproval | null>(null);
  const [timecardEvents, setTimecardEvents] = useState<HrTimecardEvent[]>([]);
  const [corrections, setCorrections] = useState<HrPunchCorrection[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // T108: the decision note draft belongs to ONE timecard (pay period +
  // person). It used to be a single component-wide value: whatever was typed
  // for one person rode along to the next person or period picked, and into
  // punch-correction decisions. Keyed by card, a draft can never be read
  // for — or saved onto — any other timecard.
  const cardKey = `${periodId}:${staffId}`;
  const [noteDraft, setNoteDraft] = useState<{ key: string; text: string }>({ key: "", text: "" });
  const note = noteDraft.key === cardKey ? noteDraft.text : "";
  const setNote = (text: string) => setNoteDraft({ key: cardKey, text });
  // Time exception system: this card's exceptions (null = not readable for
  // this viewer — the database gate still applies) and the override note,
  // keyed to the card like the decision note.
  const [cardExceptions, setCardExceptions] = useState<TimeException[] | null>(null);
  // T459: approved paid leave counts as hours on the card.
  const [cardTimeOff, setCardTimeOff] = useState<HrTimeOffRequest[]>([]);
  const [overrideDraft, setOverrideDraft] = useState<{ key: string; text: string }>({ key: "", text: "" });
  const overrideNote = overrideDraft.key === cardKey ? overrideDraft.text : "";
  const setOverrideNote = (text: string) => setOverrideDraft({ key: cardKey, text });
  /** The server asked for an override note we could not foresee. */
  const [serverAskedOverride, setServerAskedOverride] = useState<string>("");
  // Bumped after a manager adds or edits a punch, to reload the card.
  const [reloadKey, setReloadKey] = useState(0);
  const overtimeRules = useOvertimeRules(store);
  const { weekStartsOn } = useOvertimeLines(session);

  // The card the figures below were read for (T812): a card still loading, or
  // one that could not be read, never shows the last person's hours.
  const [cardRead, setCardRead] = useState<{ key: string; failed: boolean } | null>(null);
  const { periods, read: periodsRead, retry: retryPeriods } = usePayPeriods(store, (p) => {
    // T639: open on the current pay period, never a future one.
    // A day no period includes is on no timecard: opening another
    // period's card would show it as if nothing were wrong.
    if (focus && !p.some((x) => coversDay(x, focus.workDate))) return;
    if (p.length && !periodId) setPeriodId(defaultPayPeriodId(p, focus?.workDate ?? agencyToday()));
  });

  // Wave 7T-3 (batch 187): default to the viewer's OWN timecard, never
  // silently to the first roster row — see defaultTimecardStaffId. An
  // existing selection that is still on the roster is left alone.
  useEffect(() => {
    if (!staffList.length) return;
    if (focus && staffList.some((s) => s.userId === focus.staffId)) return;
    if (staffId && staffList.some((s) => s.userId === staffId)) return;
    setStaffId(defaultTimecardStaffId(session, staffList));
  }, [staffList]);
  // "Fix on the timecard" from the exception queue.
  useEffect(() => {
    if (focus) setStaffId(focus.staffId);
  }, [focus]);

  const period = periods.find((p) => p.id === periodId);

  useEffect(() => {
    if (!period || !staffId) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    const punchWindow = payPeriodPunchWindow(period, { weekStartsOn });
    Promise.all([
      store.listPunches(staffId, punchWindow.from, punchWindow.to),
      store.listShifts(agencyDaysRange(period.startsOn, period.endsOn).from, agencyDaysRange(period.startsOn, period.endsOn).to),
      store.getTimecardApproval(period.id, staffId),
      store.listPunchCorrections({ staffId }),
      // History is additive: a missing history never blocks the card.
      store.listTimecardEvents(period.id, staffId).catch(() => [] as HrTimecardEvent[]),
      // Exceptions are additive too: a viewer who cannot read the queue
      // still gets the database's approval gate.
      store.listTimeExceptions
        ? store
            .listTimeExceptions({ from: period.startsOn, to: period.endsOn })
            .then((rows) => rows.filter((r) => r.staffId === staffId))
            .catch(() => null)
        : Promise.resolve(null),
      store.listTimeOffRequests({ staffId }).catch(() => [] as HrTimeOffRequest[]),
    ])
      .then(([p, sh, a, c, ev, ex, off]) => {
        if (cancelled) return;
        setCardExceptions(ex);
        setCardTimeOff(off);
        setServerAskedOverride("");
        setWindowPunches(p);
        setShifts(sh);
        setApproval(a);
        setCorrections(c);
        setTimecardEvents(ev);
        setCardRead({ key: `${period.id}:${staffId}`, failed: false });
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load the timecard."));
        setCardRead({ key: `${period.id}:${staffId}`, failed: true });
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, period, staffId, weekStartsOn, reloadKey]);

  const punches = useMemo(
    () => (period ? punchesInPayPeriod(windowPunches, period, { weekStartsOn }) : []),
    [windowPunches, period, weekStartsOn],
  );
  const summary = useMemo(
    () =>
      summarizePayPeriod(
        period ? windowPunches : [],
        period ?? { startsOn: "", endsOn: "" },
        timecardOptions(overtimeRules, weekStartsOn),
      ),
    [windowPunches, period, overtimeRules, weekStartsOn],
  );
  const pendingCorrections = corrections.filter((c) => c.status === "pending");
  const isOwn = staffId === session.userId;
  const exported = period?.status === "exported";
  const isApproved = approval?.status === "approved";
  // T459: decisions only on a submitted card, in a period that has started,
  // with hours to approve. The database refuses anything else.
  const decisionActions = period
    ? timecardGate({
        approval,
        period,
        today: agencyToday(),
        punchCount: periodPunchCount(windowPunches, period),
        workedMinutes: summary.totalMinutes,
        hasPaidLeave: hasPaidLeaveInPeriod(cardTimeOff, staffId, period),
      })
    : { ...timecardDecisionActions(approval), decisionBlockedReason: null };
  const canReopenPeriods = hasPermission(session, "payroll.reopen_period");
  // T136: the approved figures are the frozen record, never the live punches.
  const approvedSummary = useMemo(
    () =>
      period
        ? approvedTimecardSummary(approval, period, timecardOptions(overtimeRules, weekStartsOn))
        : null,
    [approval, period, overtimeRules, weekStartsOn],
  );
  const cardState = timecardState(approval);
  const resubmitted = cardState === "resubmitted";

  // Scheduled vs actual hours per day, with variance flags at ±15 minutes.
  const variance = useMemo(
    () =>
      scheduledVsActual({
        staffId,
        punches,
        shifts: period
          ? shifts.filter((s) => s.staffId === staffId)
          : [],
      }),
    [period, staffId, punches, shifts],
  );

  const decideCorrection = async (id: string, approve: boolean) => {
    setBusy(true);
    setError("");
    try {
      // T108: a correction decision is its own record — it never borrows
      // the timecard's decision note.
      const updated = await store.decidePunchCorrection(id, approve);
      setCorrections((prev) => prev.map((c) => (c.id === id ? updated : c)));
      onChanged();
    } catch (err) {
      setError(errMessage(err, "Could not decide the correction."));
    } finally {
      setBusy(false);
    }
  };

  const pendingCritical = (cardExceptions ?? []).filter((r) => r.status === "pending" && r.severity === "critical");
  const needsOverride = pendingCritical.length > 0 || serverAskedOverride !== "";

  const decideTimecard = async (status: "approved" | "changes_requested") => {
    if (!period) return;
    // Never approve silently over pending critical exceptions.
    if (status === "approved" && needsOverride) {
      const problem = timeExceptionOverrideProblem(Math.max(1, pendingCritical.length), overrideNote);
      if (problem) {
        setError(problem);
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      // What the reviewer saw: the server refuses the approval if the
      // punches changed underneath it.
      const review = timecardReview(timecardReviewPunches(windowPunches, period, { weekStartsOn }), summary);
      const updated = await store.decideTimecard(
        period.id,
        staffId,
        status,
        note,
        review,
        status === "approved" && needsOverride ? { exceptionOverrideNote: overrideNote } : undefined,
      );
      setApproval(updated);
      setNoteDraft({ key: "", text: "" });
      setOverrideDraft({ key: "", text: "" });
      setTimecardEvents(
        await store.listTimecardEvents(period.id, staffId).catch(() => timecardEvents),
      );
      onChanged();
    } catch (err) {
      const message = errMessage(err, "Could not decide the timecard.");
      // The database saw critical exceptions this view could not read.
      if (message === TIMECARD_OVERRIDE_NOTE_REQUIRED) setServerAskedOverride(message);
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="Timecard review">
      <h2>Timecards</h2>
      <p className="hub-sub">Review hours, decide punch corrections, and approve timecards.</p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      <div className="hub-form hub-timecard-filters" style={{ marginBottom: 16 }}>
        <label>
          Pay period
          <AppSelect
            value={periodId}
            onChange={setPeriodId}
            options={periods.map((p) => ({
              value: p.id,
              label: describePayPeriod(p),
            }))}
          />
        </label>
        <label>
          Staff
          <AppSelect
            value={staffId}
            onChange={setStaffId}
            options={staffList.map((s) => ({
              value: s.userId,
              label: hubStaffLabel(s, staffList),
            }))}
          />
        </label>
      </div>
      {periodsRead !== "ready" ? (
        <PayPeriodsPending read={periodsRead} onRetry={retryPeriods} />
      ) : !period && focus && periods.length > 0 ? (
        <Empty
          title={`No pay period includes ${fmtDate(focus.workDate)}`}
          text={`Time worked that day is on no timecard, so it cannot be fixed or paid yet. ${
            hasPermission(session, "payroll.create_period")
              ? "Add a pay period that includes it under Payroll, then come back to fix it."
              : "HR or an administrator can add a pay period that includes it."
          }`}
          mark="quiet"
        />
      ) : !period ? (
        <Empty title="No pay periods yet" text={noPayPeriodsText(session)} mark="quiet" />
      ) : !staffId ? (
        <p>Choose a staff member to see their timecard.</p>
      ) : loading || cardRead?.key !== cardKey ? (
        <p role="status">Loading timecard…</p>
      ) : cardRead.failed ? (
        <button type="button" className="hub-btn" onClick={() => setReloadKey((n) => n + 1)}>Try again</button>
      ) : (
        <>
          <div className="hub-row" style={{ marginBottom: 12 }}>
            {approvedSummary ? (
              <div>
                <strong>{staffName(staffList, staffId)}</strong> · {fmtHours(approvedSummary.totalMinutes)} approved ·{" "}
                {fmtHours(approvedSummary.regularMinutes)} regular · {fmtHours(approvedSummary.overtimeMinutes)} OT
              </div>
            ) : (
              <div>
                <strong>{staffName(staffList, staffId)}</strong> · {fmtHours(summary.totalMinutes)} total ·{" "}
                {fmtHours(summary.regularMinutes)} regular · {fmtHours(summary.overtimeMinutes)} OT
              </div>
            )}
            {approval ? (
              <span className={statusClass(cardState)}>{TIMECARD_STATE_LABEL[cardState]}</span>
            ) : (
              <span className={statusClass("pending")}>Not submitted</span>
            )}
            {cardExceptions && <TimecardScoreBadge rows={cardExceptions} />}
          </div>
          {variance.length > 0 && (
            <>
              <h3>Scheduled vs actual</h3>
              <p className="hub-sub">
                Scheduled hours from published shifts next to clocked hours.
                Days off by 15 minutes or more are flagged.
              </p>
              <div className="hub-table-scroll" style={{ marginBottom: 16 }}>
                <table className="hub-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Scheduled</th>
                      <th>Actual</th>
                      <th>Variance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {variance.map((r) => {
                      const flagged = Math.abs(r.varianceMinutes) >= 15;
                      return (
                        <tr key={r.date}>
                          <td>
                            {fmtDate(r.date)}
                            {r.shiftLabels.length > 0 && (
                              <span className="hub-item-sub"> · {r.shiftLabels.join(", ")}</span>
                            )}
                          </td>
                          <td>{fmtHours(r.scheduledMinutes)}</td>
                          <td>{fmtHours(r.actualMinutes)}</td>
                          <td>
                            <span className={flagged ? (r.varianceMinutes > 0 ? "hub-variance-over" : "hub-variance-under") : ""}>
                              {r.varianceMinutes === 0 ? "—" : `${r.varianceMinutes > 0 ? "+" : "−"}${fmtHours(Math.abs(r.varianceMinutes))}`}
                            </span>{" "}
                            {flagged && (
                              <span className={`hub-status ${r.varianceMinutes > 0 ? "due_soon" : "overdue"}`}>
                                {r.varianceMinutes > 0 ? "Over" : "Under"}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {staffId && isApproved && !isOwn && period.status === "open" && (
            <p className="hub-sub">
              This timecard is approved. Adding or changing a punch here opens an amendment: the
              approved hours stay as approved until the timecard is re-submitted and re-approved.
            </p>
          )}
          {staffId && (
            <ManagerPunchPanel
              store={store}
              staffId={staffId}
              staffLabel={staffName(staffList, staffId)}
              siteNameOf={(id) => sites.find((x) => x.id === id)?.name ?? null}
              punches={punches}
              corrections={corrections}
              nameOf={(userId) =>
                userId
                  ? (staffList.find((s) => s.userId === userId)?.fullName ?? null)
                  : null
              }
              readOnlyReason={
                isOwn
                  ? "Someone else must change your own time."
                  : period.status !== "open"
                    ? canReopenPeriods
                      ? "This pay period is closed. Reopen it under Payroll to change punches."
                      : "This pay period is closed. HR or an administrator can reopen it if punches need to change."
                    : null
              }
              onSaved={() => {
                setReloadKey((k) => k + 1);
                onChanged();
              }}
            />
          )}
          {pendingCorrections.length > 0 && (
            <>
              <h3>Pending punch corrections ({pendingCorrections.length})</h3>
              <ul className="hub-list" style={{ marginBottom: 16 }}>
                {pendingCorrections.map((c) => (
                  <li className="hub-list-item" key={c.id}>
                    <div className="hub-item-main">
                      <span className="hub-item-title">
                        {c.requestedKind === "in" ? "Clock in" : c.requestedKind === "out" ? "Clock out" : "Punch"} → {c.requestedAt ? fmtDateTime(c.requestedAt) : "pending review"}
                      </span>
                      <span className="hub-item-sub">{c.reason}</span>
                    </div>
                    {!isOwn && (
                      <div className="hub-row">
                        <button className="hub-btn primary" disabled={busy} onClick={() => decideCorrection(c.id, true)}>
                          <Check size={16} /> Approve
                        </button>
                        <button className="hub-btn danger" disabled={busy} onClick={() => decideCorrection(c.id, false)}>
                          <X size={16} /> Deny
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          <div className="hub-inline-form">
            <h3>Decision</h3>
            {isOwn ? (
              <p className="hub-sub">Someone else must decide your own timecard.</p>
            ) : exported ? (
              <p className="hub-sub">
                {canReopenPeriods
                  ? "This pay period was already sent to payroll. Reopen it under Payroll first."
                  : "This pay period was already sent to payroll. HR or an administrator can reopen it if this timecard needs a decision."}
              </p>
            ) : cardState === "changed" ? (
              <p className="hub-sub">
                This timecard changed since it was approved. It can be approved again once{" "}
                {staffName(staffList, staffId)} re-submits it.
              </p>
            ) : isApproved && !resubmitted ? (
              <p className="hub-sub">This timecard is approved. Approved timecards are not decided again.</p>
            ) : !decisionActions.canApprove && !decisionActions.canRequestChanges ? (
              <p className="hub-sub" data-testid="timecard-decision-blocked">
                {decisionActions.decisionBlockedReason ?? "There is nothing to decide on this timecard yet."}
              </p>
            ) : (
              <>
                {resubmitted && (
                  <p className="hub-sub">
                    Re-submitted with changes since approval. Re-approving records the hours shown
                    above; returning the changes keeps the approved hours as they were.
                  </p>
                )}
                <div className="hub-form">
                  <label className="hub-form-wide">
                    Note for {staffName(staffList, staffId)} ({resubmitted ? "required to return the changes" : "optional"})
                    <input
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      aria-describedby="timecard-note-help"
                    />
                  </label>
                  <p className="hub-sub" id="timecard-note-help">
                    Saved on this timecard only, with your name and the time.
                  </p>
                </div>
                {decisionActions.canApprove && needsOverride && (
                  <ExceptionApprovalWarning
                    pending={pendingCritical}
                    overrideNote={overrideNote}
                    onOverrideNoteChange={setOverrideNote}
                  />
                )}
                {!decisionActions.canApprove && decisionActions.decisionBlockedReason && (
                  <p className="hub-sub" data-testid="timecard-decision-blocked">
                    {decisionActions.decisionBlockedReason}
                  </p>
                )}
                <div className="hub-form-actions">
                  {decisionActions.canApprove && (
                    <button className="hub-btn primary" disabled={busy} onClick={() => decideTimecard("approved")}>
                      <Check size={16} />{" "}
                      {needsOverride
                        ? "Approve anyway with override note"
                        : resubmitted
                          ? "Re-approve with changes"
                          : "Approve timecard"}
                    </button>
                  )}
                  {decisionActions.canRequestChanges && (
                    <button
                      className="hub-btn danger"
                      disabled={busy}
                      onClick={() => decideTimecard("changes_requested")}
                    >
                      {resubmitted ? "Return changes" : "Request changes"}
                    </button>
                  )}
                </div>
              </>
            )}
            <TimecardDecisionRecord
              approval={approval}
              events={timecardEvents}
              nameOf={(id) => reviewerName(staffList, id)}
              approvedSummary={approvedSummary}
              currentSummary={amendmentNotice(approval) ? summary : null}
            />
          </div>
        </>
      )}
    </section>
  );
}

/* ----------------------------- Team Compliance ---------------------------- */

export function TeamComplianceTab({
  session,
  store,
  staffList,
  canManage,
  readinessDeps,
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  canManage: boolean;
  /** Test seam: inject the readiness store/API. */
  readinessDeps?: { store?: ReadinessStore; api?: ReadinessApi | null };
}) {
  const [requirements, setRequirements] = useState<HrReadinessRequirement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showReqForm, setShowReqForm] = useState(false);
  const [draft, setDraft] = useState<RequirementDraft>(emptyRequirementDraft);
  const patchDraft = (patch: Partial<RequirementDraft>) => setDraft((prev) => ({ ...prev, ...patch }));
  const [busy, setBusy] = useState(false);
  const revision = useReadinessRevision();

  // The requirement columns (and the editor's picker).
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    store
      .listReadinessRequirements()
      .then((reqs) => {
        if (cancelled) return;
        setRequirements(reqs);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errMessage(err, "Could not load team compliance."));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [store, revision]);

  // HR P0 (H-17/H-18): every cell and the verdict column come from the
  // ONE readiness engine, so this matrix, the Staff list, My Compliance
  // and the Overview can never disagree — and an HR verification
  // re-derives the row in place.
  const readiness = useStaffReadiness(
    session,
    staffList.map((s) => ({ userId: s.userId, roleKey: s.roleKey })),
    readinessDeps ?? { store },
  );

  const rows = useMemo(
    () =>
      staffList.map((s) => ({
        staff: s,
        items: readiness.byStaff.get(s.userId)?.requirements ?? [],
      })),
    [staffList, readiness.byStaff],
  );

  // T169: "need attention" and NOT READY come from the same verdicts over
  // the same staff (teamAttention), so the header can never show a count
  // with no visible basis.
  const attention = useMemo(
    () => teamAttention(staffList.map((s) => s.userId), readiness.byStaff),
    [staffList, readiness.byStaff],
  );

  const saveRequirement = async () => {
    const { input, error: problem } = requirementInputFromDraft(draft);
    if (!input) {
      setError(problem ?? "Could not save the requirement.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await store.saveReadinessRequirement(input);
      setRequirements((prev) =>
        [...prev.filter((r) => r.id !== saved.id), saved].sort((a, b) => a.label.localeCompare(b.label)),
      );
      setShowReqForm(false);
      setDraft(emptyRequirementDraft());
    } catch (err) {
      setError(errMessage(err, "Could not save the requirement."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="Team compliance">
      <div className="hub-row">
        <div>
          <h2>Team Compliance</h2>
          <p className="hub-sub">
            Readiness matrix — certifications, trainings, delegations, and document
            acknowledgments per staff member.
            {readiness.byStaff.size > 0 && (
              <> <span className="hub-attention-line">{teamAttentionText(attention)}</span></>
            )}
          </p>
        </div>
        {canManage && (
          <button className="hub-btn primary" onClick={() => setShowReqForm((v) => !v)}>
            <Plus size={18} /> Requirement
          </button>
        )}
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {showReqForm && canManage && (
        <div className="hub-inline-form" style={{ marginBottom: 16 }}>
          <h3>{draft.id ? "Edit readiness requirement" : "Add readiness requirement"}</h3>
          <div className="hub-form hub-requirement-form">
            <label>
              Requirement
              <AppSelect
                value={draft.id}
                onChange={(id) => {
                  const row = requirements.find((r) => r.id === id);
                  setDraft(row ? draftFromRequirement(row) : emptyRequirementDraft());
                }}
                options={[
                  { value: "", label: "New requirement" },
                  ...requirements.map((r) => ({ value: r.id, label: r.label })),
                ]}
              />
            </label>
            <label>
              Key (matches the evidence, e.g. cert name)
              <input value={draft.key} onChange={(e) => patchDraft({ key: e.target.value })} placeholder="CPR" />
            </label>
            <label>
              Label
              <input value={draft.label} onChange={(e) => patchDraft({ label: e.target.value })} placeholder="CPR certification" />
            </label>
            <label>
              Kind
              <AppSelect
                value={draft.kind}
                onChange={(next) => patchDraft({ kind: next as HrReadinessRequirement["kind"] })}
                options={[
                  { value: "certificate", label: "Certificate" },
                  { value: "training", label: "Training" },
                  { value: "document", label: "Document" },
                  { value: "acknowledgment", label: "Acknowledgment" },
                ]}
              />
            </label>
            <label>
              Renews every (days)
              <input inputMode="numeric" value={draft.dueEveryDays} onChange={(e) => patchDraft({ dueEveryDays: e.target.value })} placeholder="365" />
            </label>
            <label>
              Counts toward DMH check in Audit Me
              <AppSelect
                value={draft.dmhRequirementId}
                onChange={(next) => patchDraft({ dmhRequirementId: next })}
                options={[
                  { value: "", label: "None" },
                  ...Object.entries(STAFF_RECORD_CHECKS).map(([value, check]) => ({ value, label: check.label })),
                ]}
              />
            </label>
            {draft.dmhRequirementId && (
              <label>
                Exact certificate names or training topic IDs (comma separated)
                <input value={draft.recordKeys} onChange={(e) => patchDraft({ recordKeys: e.target.value })} placeholder={draft.key || "CPR"} />
              </label>
            )}
          </div>
            <fieldset className="hub-fieldset">
              <legend>Required for (none selected means all staff)</legend>
              <div className="hub-tag-picker">
              {ROLE_TEMPLATES.filter((role) => role.key !== "auditor").map((role) => (
                <label key={role.key} className="hub-check">
                  <input
                    type="checkbox"
                    checked={draft.roleKeys.includes(role.key)}
                    onChange={(e) =>
                      patchDraft({
                        roleKeys: e.target.checked
                          ? [...draft.roleKeys, role.key]
                          : draft.roleKeys.filter((key) => key !== role.key),
                      })
                    }
                  />
                  {role.name}
                </label>
              ))}
              </div>
            </fieldset>
          <div className="hub-form-actions">
            <button className="hub-btn primary" disabled={busy} onClick={saveRequirement}>
              <Check size={16} /> Save requirement
            </button>
            <button className="hub-btn" onClick={() => setShowReqForm(false)}>Cancel</button>
          </div>
        </div>
      )}
      {loading ? (
        <p>Loading team compliance…</p>
      ) : requirements.length === 0 && staffList.length === 0 ? (
        <Empty title="No readiness requirements" text="Add the first requirement to start tracking the team." mark="quiet" />
      ) : (
        <div className="hub-table-scroll is-matrix" tabIndex={0} role="region" aria-label="Team readiness by requirement">
          <table className="hub-table">
            <thead>
              <tr>
                <th>Staff</th>
                <th>Readiness</th>
                {requirements.map((r) => (
                  <th key={r.id} title={r.label}>
                    {r.label.length > 18 ? `${r.label.slice(0, 18)}…` : r.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ staff, items }) => (
                <tr key={staff.userId} data-staff-id={staff.userId}>
                  <td><strong>{staff.fullName}</strong></td>
                  <td className="readiness-cell">
                    <StaffReadinessCell state={readiness} staffId={staff.userId} />
                  </td>
                  {requirements.map((r) => {
                    const item = items.find((i) => i.requirement.id === r.id);
                    return (
                      <td key={r.id} title={item ? `${item.requirement.label} — ${item.status.replace(/_/g, " ")}${item.evidenceNote ? ` (${item.evidenceNote})` : ""}` : r.label}>
                        {item ? (
                          <span className={`hub-dot ${item.status}`} aria-label={item.status.replace(/_/g, " ")} />
                        ) : (
                          <span className="hub-dot missing" aria-label="not applicable" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* --------------------------------- Payroll -------------------------------- */

/** One person's export inputs (T638: read once for the preview and the file). */
interface ExportInput {
  input: Omit<StaffPayrollInput, "employeeNumber">;
  approval: HrTimecardApproval | null;
  weightedWeeks: WeightedRateWeek[];
  /** Time on days an overlapping period already pays, left out of this file. */
  paidElsewhere: PaidElsewhere | null;
}

/** T638: what the lock / export step read, and the picture it showed. */
interface CloseCheck {
  blockers: PayrollBlocker[];
  /** Export only. */
  inputs: ExportInput[] | null;
  preview: PayrollExportPreview | null;
  /** Everything that reaches the file or the list; compared again at confirm. */
  picture: string;
}

interface ClosingStep {
  periodId: string;
  stage: PayrollCloseStage;
  /** Null while it loads, and when it failed. */
  check: CloseCheck | null;
  failed: boolean;
  problem: string;
}

function closePicture(blockers: readonly PayrollBlocker[], inputs: readonly ExportInput[] | null): string {
  return JSON.stringify([
    blockers.map((b) => b.message),
    inputs?.map((r) => [
      r.approval?.status ?? null,
      payrollRowsForStaff({ ...r.input, employeeNumber: 0 }),
      r.weightedWeeks,
      r.paidElsewhere?.periods.map((p) => p.id) ?? null,
    ]),
  ]);
}

const LEFT_OUT_STATE: Record<string, string> = {
  not_submitted: "not submitted",
  pending: "not submitted",
  submitted: "submitted, waiting for approval",
  changes_requested: "sent back for changes",
};

/**
 * T638: what the export file will hold, before anything is written. Only
 * approved timecards are in the file (the export's rule); everyone else with
 * a timecard or hours is listed as left out.
 */
export function buildExportPreview(inputs: readonly ExportInput[]): PayrollExportPreview {
  const preview: PayrollExportPreview = {
    people: [],
    rowCount: 0,
    blankRateRows: 0,
    totals: { regular: 0, overtime: 0, leave: 0, total: 0 },
    leftOut: [],
    paidElsewhere: [],
  };
  for (const r of inputs) {
    if (r.approval?.status !== "approved") {
      if (r.approval || r.input.summary.totalMinutes > 0) {
        const state = LEFT_OUT_STATE[timecardState(r.approval)] ?? "not approved";
        preview.leftOut.push({
          name: r.input.employeeName,
          state: `${state} (${(r.input.summary.totalMinutes / 60).toFixed(2)} h recorded)`,
        });
      }
      continue;
    }
    const rows = payrollRowsForStaff({ ...r.input, employeeNumber: 0 });
    const sum = (f: (row: PayrollRow) => number) => rows.reduce((a, row) => a + f(row), 0);
    const leave = sum((row) => row.ptoHours + row.sickHours + row.vacationHours + row.bereavementHours);
    const person = {
      staffId: r.input.employeeId,
      name: r.input.employeeName,
      regularHours: sum((row) => row.regularHours),
      overtimeHours: sum((row) => row.overtimeHours),
      leaveHours: leave,
      totalHours: sum((row) => row.totalHours),
      lines: rows
        .filter((row) => row.regularHours + row.overtimeHours > 0)
        .map((row) => ({
          siteName: row.siteName ?? null,
          payRate: row.payRate ?? null,
          hours: row.regularHours + row.overtimeHours,
        })),
      weightedWeeks: r.weightedWeeks,
    };
    preview.people.push(person);
    if (r.paidElsewhere) {
      preview.paidElsewhere.push({
        staffId: person.staffId,
        name: person.name,
        workedHours: r.paidElsewhere.workedMinutes / 60,
        leaveHours: r.paidElsewhere.leaveHours,
        periods: r.paidElsewhere.periods.map(describePayPeriod),
      });
    }
    preview.rowCount += rows.length;
    preview.blankRateRows += rows.filter((row) => !row.payRate && row.regularHours + row.overtimeHours > 0).length;
    preview.totals.regular += person.regularHours;
    preview.totals.overtime += person.overtimeHours;
    preview.totals.leave += leave;
    preview.totals.total += person.totalHours;
  }
  preview.people.sort((a, b) => a.name.localeCompare(b.name));
  preview.leftOut.sort((a, b) => a.name.localeCompare(b.name));
  preview.paidElsewhere.sort((a, b) => a.name.localeCompare(b.name));
  return preview;
}


function PayrollTab({
  session,
  store,
  staffList,
  sites = [],
}: {
  session: SessionUser;
  store: HrStore;
  staffList: HubStaffEntry[];
  sites?: HubSite[];
}) {
  const canManagePaySettings = hasPermission(session, "hub.manage_pay_settings");
  // D64: each pay-period power is its own permission (HR + administrator by
  // default, grantable per person). A seat without one simply does not get
  // that control; the database refuses the write either way.
  const canCreatePeriod = hasPermission(session, "payroll.create_period");
  const canLockPeriod = hasPermission(session, "payroll.lock_period");
  const canReopenPeriod = hasPermission(session, "payroll.reopen_period");
  const canExportPayroll = hasPermission(session, "payroll.export");
  const [reopeningId, setReopeningId] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState("");
  const [periods, setPeriods] = useState<HrPayPeriod[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [startsOn, setStartsOn] = useState(dayStamp(addDays(new Date(), -14)));
  const [endsOn, setEndsOn] = useState(dayStamp(addDays(new Date(), -1)));
  // T639: the new-period form starts on the day after the last period, with
  // the same length, until someone edits the dates.
  const [datesTouched, setDatesTouched] = useState(false);
  const [payDate, setPayDate] = useState("");
  const { weekStartsOn } = useOvertimeLines(session);
  // T638: the lock / export step: what is unfinished, and (export) the file preview.
  // One value, so a check can never be shown or used under another period.
  const [closing, setClosing] = useState<ClosingStep | null>(null);
  // Raised whenever the step opens, reloads or closes; an answer that comes
  // back under an older number is dropped.
  const closeRequest = useRef(0);
  const [closeOverrides, setCloseOverrides] = useState<HrPayPeriodCloseOverride[]>([]);
  const [closeOverridesFailed, setCloseOverridesFailed] = useState(false);
  const labels: PayrollLabels = useMemo(
    () => ({
      staffName: (id: string) => staffName(staffList, id),
      siteName: (id: string) =>
        sites.find((x) => x.id === id)?.name ?? staffList.find((x) => x.siteId === id && x.siteName)?.siteName ?? "a house",
    }),
    [staffList, sites],
  );
  const [overtimeRules, setOvertimeRules] = useState<HrOvertimeRules | null>(null);
  // T457: time approved in two overlapping pay periods before the guard
  // existed. Reported, never rewritten.
  const [doubleApprovals, setDoubleApprovals] = useState<HrTimecardDoubleApproval[]>([]);

  const load = () => {
    setLoading(true);
    setError("");
    store
      .listPayPeriods()
      .then((p) => {
        setPeriods(p);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load pay periods."));
        setLoading(false);
      });
    store
      .getOvertimeRules()
      .then(setOvertimeRules)
      .catch(() => setOvertimeRules(null));
    (store.listTimecardDoubleApprovals?.() ?? Promise.resolve([]))
      .then(setDoubleApprovals)
      .catch(() => setDoubleApprovals([]));
  };

  useEffect(load, [store]);

  const loadCloseOverrides = () => {
    (store.listPayPeriodCloseOverrides?.() ?? Promise.resolve([]))
      .then((rows) => {
        setCloseOverrides(rows);
        setCloseOverridesFailed(false);
      })
      .catch(() => setCloseOverridesFailed(true));
  };
  useEffect(loadCloseOverrides, [store]);

  useEffect(() => {
    if (datesTouched || loading) return;
    const next = suggestNextPayPeriod(periods, weekStartsOn, agencyToday());
    setStartsOn(next.startsOn);
    setEndsOn(next.endsOn);
  }, [periods, weekStartsOn, datesTouched, loading]);

  const newPeriodClash = endsOn >= startsOn ? overlappingPayPeriod(periods, startsOn, endsOn) : null;
  const newPayDateProblem = endsOn >= startsOn ? payDateProblem(endsOn, payDate) : null;
  const existingOverlaps = overlappingPeriodPairs(periods);
  const gaps = payPeriodGaps(periods);

  const create = async () => {
    if (endsOn < startsOn) {
      setError("The end date can't be before the start date.");
      return;
    }
    if (newPayDateProblem) {
      setError(newPayDateProblem);
      return;
    }
    // T457: the database refuses an overlapping period; say so before asking.
    const clash = overlappingPayPeriod(periods, startsOn, endsOn);
    if (clash) {
      setError(payPeriodOverlapMessage(clash));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const p = await store.createPayPeriod(startsOn, endsOn, payDate || null);
      setPeriods((prev) =>
        [p, ...prev].sort((a, b) => (a.startsOn < b.startsOn ? 1 : a.startsOn > b.startsOn ? -1 : 0)),
      );
      setDatesTouched(false);
      setPayDate("");
    } catch (err) {
      setError(errMessage(err, "Could not create the pay period."));
    } finally {
      setBusy(false);
    }
  };

  const reopen = async (id: string) => {
    const why = reopenReason.trim();
    if (!why) {
      setError("Say why this pay period is being reopened.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const updated = await store.reopenPayPeriod(id, why);
      setPeriods((prev) => prev.map((p) => (p.id === id ? updated : p)));
      setReopeningId(null);
      setReopenReason("");
      loadCloseOverrides();
    } catch (err) {
      setError(errMessage(err, "Could not reopen the period."));
    } finally {
      setBusy(false);
    }
  };

  /**
   * What the export reads for each person. A leave list or pay-rate list
   * that fails to load stops the export: a file without it would leave
   * approved paid time off unpaid, or send multi-site weeks at the default
   * rate (D53).
   */
  const collectExportInputs = async (period: HrPayPeriod): Promise<ExportInput[]> => {
    const [timeOff, payRates, rules] = await Promise.all([
      store.listTimeOffRequests({}),
      store.listSitePayRates(),
      store.getOvertimeRules(),
    ]);
    const punchWindow = payPeriodPunchWindow(period, { weekStartsOn });
    // T640: a week split across two periods is priced on the whole week.
    const weekWindow = payPeriodPunchWindow(wholeWorkWeeks(period, weekStartsOn), { weekStartsOn });
    const options = timecardOptions(rules, weekStartsOn);
    // Periods made before overlaps were refused: time on the days they share
    // is paid in one file only.
    const overlapping = await Promise.all(
      periods
        .filter((p) => p.id !== period.id && periodsOverlap(p, period))
        .map(async (p) => ({ period: p, approvals: await store.listTimecardApprovals(p.id) })),
    );
    const approvedCard = async (p: HrPayPeriod, approval: HrTimecardApproval): Promise<ApprovedCard> => ({
      period: p,
      approval,
      approvedAt: firstApprovedAt(approval, await store.listTimecardEvents(p.id, approval.staffId)),
    });
    return Promise.all(
      staffList.map(async (s) => {
        const [weekPunches, approval] = await Promise.all([
          store.listPunches(s.userId, weekWindow.from, weekWindow.to),
          store.getTimecardApproval(period.id, s.userId),
        ]);
        const punches = weekPunches.filter((p) => Date.parse(p.punchedAt) <= Date.parse(punchWindow.to));
        // T136: an approved timecard exports the hours its approval
        // covers — never a punch recorded after it (that is an amendment
        // until it is re-approved).
        const approvedSummary = approvedTimecardSummary(approval, period, options);
        const summary = approvedSummary ?? summarizePayPeriod(punches, period, options);
        // D53: the same hours split by the site they were worked at.
        const siteHours = approvedSummary
          ? approvedSiteSplit(approval, punches, period, options)
          : splitPayPeriodBySite(punches, period, options);
        const snapshot = approvedSnapshotPunches(approval, punches);
        const leave = paidLeaveHours(timeOff, s.userId, period);
        const others = overlapping.flatMap((o) =>
          o.approvals
            .filter((a) => a.staffId === s.userId && a.status === "approved")
            .map((a) => ({ period: o.period, approval: a })),
        );
        const paid =
          approval?.status === "approved" && others.length > 0
            ? payOnceAcrossPeriods({
                mine: await approvedCard(period, approval),
                others: await Promise.all(others.map((o) => approvedCard(o.period, o.approval))),
                punches,
                requests: timeOff,
                options,
                summary,
                siteHours,
                leave,
              })
            : { summary, siteHours, leave, paidElsewhere: null };
        const weightedWeeks = snapshot
          ? weightedRatePreview({ approved: snapshot, live: weekPunches, staffId: s.userId, period, options, rates: payRates })
          : [];
        return {
          input: {
            employeeId: s.userId,
            employeeEmail: s.email,
            employeeName: s.fullName,
            period,
            summary: paid.summary,
            siteHours: paid.siteHours,
            leave: paid.leave,
            rates: payRates,
            siteName: (siteId: string) => labels.siteName(siteId),
          },
          approval,
          // T640: weighted-rate preview for weeks worked at two rates with overtime.
          weightedWeeks: weeksPaidHere(weightedWeeks, paid.paidElsewhere),
          paidElsewhere: paid.paidElsewhere,
        };
      }),
    );
  };

  /**
   * T638: everything the lock / export step shows. Throws when any part
   * cannot be read: a check that did not run is never shown as "Ready".
   */
  const loadCloseCheck = async (period: HrPayPeriod, stage: PayrollCloseStage): Promise<CloseCheck> => {
    if (!store.checkPayPeriodClose) throw new Error("This pay period can't be checked right now.");
    const [blockers, inputs] = await Promise.all([
      store.checkPayPeriodClose(period.id, stage, labels),
      stage === "export" ? collectExportInputs(period) : Promise.resolve(null),
    ]);
    return {
      blockers,
      inputs,
      preview: inputs ? buildExportPreview(inputs) : null,
      picture: closePicture(blockers, inputs),
    };
  };

  /** Open the step, or run its check again. `problem` stays on screen above the fresh list. */
  const startClose = async (period: HrPayPeriod, stage: PayrollCloseStage, problem = "") => {
    const request = ++closeRequest.current;
    const step = { periodId: period.id, stage };
    setClosing({ ...step, check: null, failed: false, problem });
    setError("");
    try {
      const check = await loadCloseCheck(period, stage);
      if (closeRequest.current !== request) return;
      setClosing({ ...step, check, failed: false, problem });
    } catch (err) {
      if (closeRequest.current !== request) return;
      const why = errMessage(err, stage === "lock" ? "Could not check this pay period." : "Could not prepare the export.");
      setClosing({ ...step, check: null, failed: true, problem: [problem, why].filter(Boolean).join(" ") });
    }
  };

  const cancelClose = () => {
    closeRequest.current += 1;
    setClosing(null);
  };

  const confirmClose = async (period: HrPayPeriod, shown: ClosingStep, reason: string) => {
    if (shown.periodId !== period.id || !shown.check) return;
    const { stage } = shown;
    const request = ++closeRequest.current;
    let exported = false;
    setBusy(true);
    setClosing({ ...shown, problem: "" });
    try {
      // Read it all again: approvals, rates or leave may have changed while
      // this was on screen. If anything did, show the new picture instead.
      const now = await loadCloseCheck(period, stage);
      if (closeRequest.current !== request) return;
      if (now.picture !== shown.check.picture) {
        setClosing({ ...shown, check: now, problem: PAY_PERIOD_CHANGED_WHILE_LOOKING });
        return;
      }
      const close = {
        overrideReason: reason || undefined,
        reviewedBlockers: now.blockers.map((b) => b.message),
        labels,
      };
      const settle = (updated: HrPayPeriod) => {
        setPeriods((prev) => prev.map((p) => (p.id === period.id ? updated : p)));
        loadCloseOverrides();
      };
      if (stage === "lock") {
        settle(await store.lockPayPeriod(period.id, close));
        cancelClose();
        return;
      }
      const approvedStaff = (now.inputs ?? []).filter((r) => r.approval?.status === "approved");
      // T638: the database decides first (blockers, reason, permission). Only
      // an accepted export downloads a file, so a refused export never
      // leaves a file behind that looks sent.
      settle(await store.markPayPeriodExported(period.id, close));
      exported = true;
      // T261: employee_id carries each person's employee number. Anyone
      // without one is given the next number by the server (persisted and
      // logged) before the file is built; if that fails, nothing downloads
      // and exporting again is safe.
      const employeeNumbers = await resolvePayrollEmployeeNumbers(
        store,
        approvedStaff.map((r) => r.input.employeeId),
      );
      const approved: PayrollRow[] = approvedStaff.flatMap((r) =>
        payrollRowsForStaff({
          ...r.input,
          employeeNumber: employeeNumbers.get(r.input.employeeId) as number,
        }),
      );
      downloadText(
        // Filename-level agency attribution only: the CSV body is a strict
        // vendor-import format and must not gain non-data rows.
        `${agencyFileSlug(session.agencyName)}-payroll-${period.startsOn}-to-${period.endsOn}.csv`,
        buildPayrollCsvExport(approved),
        "text/csv;charset=utf-8",
      );
      cancelClose();
    } catch (err) {
      if (closeRequest.current !== request) return;
      const why = errMessage(err, stage === "lock" ? "Could not lock the period." : "Could not export payroll.");
      await startClose(
        period,
        stage,
        exported ? `This period is marked exported, but the file did not download. Export it again. ${why}` : why,
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card" aria-label="Payroll">
      <h2>Payroll</h2>
      <p className="hub-sub">{payrollIntro({ canCreatePeriod, canLockPeriod, canExportPayroll })}</p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {doubleApprovals.length > 0 && (
        <div className="hub-error" role="status" data-testid="payroll-double-approvals">
          <strong>Time approved in two pay periods</strong>
          <p>
            These hours were approved in two pay periods that overlap, before Complyrer stopped
            that. Nothing was changed automatically. Pay this time in one period only.
          </p>
          <ul>
            {doubleApprovals.map((d) => (
              <li key={`${d.approvalId}:${d.otherApprovalId}`}>
                {staffName(staffList, d.staffId)}:{" "}
                {describePayPeriod({ startsOn: d.startsOn, endsOn: d.endsOn, status: d.periodStatus })} and{" "}
                {describePayPeriod({ startsOn: d.otherStartsOn, endsOn: d.otherEndsOn, status: d.otherPeriodStatus })}{" "}
                ({d.sharedPunches} {d.sharedPunches === 1 ? "punch" : "punches"} in both)
              </li>
            ))}
          </ul>
        </div>
      )}
      {closeOverridesFailed && (
        <p className="hub-sub" role="status">
          The reasons for periods locked or exported early could not be loaded. They are still in the Activity log.
        </p>
      )}
      {existingOverlaps.length > 0 && (
        <div className="hub-error" role="status" data-testid="payroll-existing-overlaps">
          <strong>
            <AlertTriangle size={18} aria-hidden="true" /> Pay periods that overlap
          </strong>
          <p>
            These periods were created before overlaps were stopped. Time on the days they share could be paid twice,
            so locking or exporting either one asks you to confirm first.
          </p>
          <p>
            An export file pays shared time once: in the period whose timecard was approved first. A file exported
            before Complyrer did this may already include it, so check that file first.
          </p>
          <ul>
            {existingOverlaps.map(([a, b]) => (
              <li key={`${a.id}:${b.id}`}>
                {describePayPeriod(a)} and {describePayPeriod(b)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <details className="payroll-rules" data-testid="payroll-overtime-rules">
        <summary>How hours and overtime are worked out</summary>
        <ul>
          <li>
            Work week: {weekStartLabel(weekStartsOn)} 12:00 AM to the next {weekStartLabel(weekStartsOn)} 12:00 AM,
            agency time. It stays fixed whatever the schedule (federal rule 29 CFR 778.105).
          </li>
          <li>
            {overtimeRules
              ? describeOvertimeRules(overtimeRules)
              : "Overtime after 40 hours worked in one work week."}{" "}
            Weeks are never averaged, even in a two-week pay period.
          </li>
          <li>
            A shift crossing the start of a work week counts each part in the week it was worked. Paid leave is not
            hours worked, so it never adds to overtime.
          </li>
          <li>
            Someone who works at two pay rates in one week gets one row per house, each with its rate and hours. The
            overtime rate is then the weighted average of those rates for that week (29 CFR 778.115). The export
            preview shows an estimate; your payroll company calculates the pay, including bonuses and shift
            differentials, which also count toward the overtime rate.
          </li>
          <li>
            The "approaching overtime" alerts on Timecards and Scheduling are planning limits only. They never change
            what anyone is paid.
          </li>
        </ul>
      </details>
      {canCreatePeriod && (
      <div className="hub-inline-form" style={{ marginBottom: 20 }}>
        <h3>New pay period</h3>
        <div className="hub-form">
          <label>
            Starts on
            <input
              type="date"
              value={startsOn}
              onChange={(e) => {
                setDatesTouched(true);
                setStartsOn(e.target.value);
              }}
            />
          </label>
          <label>
            Ends on
            <input
              type="date"
              value={endsOn}
              onChange={(e) => {
                setDatesTouched(true);
                setEndsOn(e.target.value);
              }}
            />
          </label>
          <label>
            Pay date (optional)
            <input type="date" value={payDate} min={endsOn} onChange={(e) => setPayDate(e.target.value)} />
          </label>
        </div>
        {endsOn >= startsOn && (
          <p className="hub-sub" data-testid="payroll-new-period-facts">
            {payPeriodFrequencyLabel({ startsOn, endsOn })} · Work week starts {weekStartLabel(weekStartsOn)}
            {payDate && !newPayDateProblem ? ` · Paid ${payrollDate(payDate)}` : ""}
          </p>
        )}
        {endsOn >= startsOn && workWeekAlignmentNote(startsOn, weekStartsOn) && (
          <p className="hub-sub">{workWeekAlignmentNote(startsOn, weekStartsOn)}</p>
        )}
        {newPeriodClash && (
          <p className="hub-error" role="alert" data-testid="payroll-new-period-overlap">
            <AlertTriangle size={18} aria-hidden="true" /> {payPeriodOverlapMessage(newPeriodClash)}
          </p>
        )}
        {newPayDateProblem && (
          <p className="hub-error" role="alert">
            <AlertTriangle size={18} aria-hidden="true" /> {newPayDateProblem}
          </p>
        )}
        <div className="hub-form-actions">
          <button
            className="hub-btn primary"
            disabled={busy || !!newPeriodClash || !!newPayDateProblem || endsOn < startsOn}
            onClick={create}
          >
            <Plus size={16} /> Create period
          </button>
        </div>
      </div>
      )}
      {loading ? (
        <p>Loading pay periods…</p>
      ) : periods.length === 0 ? (
        <Empty
          title="No pay periods yet"
          text={canCreatePeriod ? "Create the first period above." : "Pay periods appear here once one is created."}
          mark="quiet"
        />
      ) : (
        <ul className="hub-list">
          {periods.map((p) => (
            <li className="hub-list-item payroll-period" key={p.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  {fmtDate(p.startsOn)} – {fmtDate(p.endsOn)}
                </span>
                <span className="hub-item-sub">
                  {p.status === "exported"
                    ? "Exported"
                    : p.status === "locked"
                      ? canExportPayroll
                        ? "Locked — ready to export"
                        : "Locked — timecards can't change"
                      : p.startsOn > agencyToday()
                        ? "Not started yet"
                        : "Open — timecards still being submitted"}
                </span>
                <span className="hub-item-sub">
                  {payPeriodFrequencyLabel(p)}
                  {p.payDate ? ` · Pay date ${payrollDate(p.payDate)}` : ""}
                </span>
                {p.status !== "open" &&
                  closeOverrides
                    .filter((o) => o.payPeriodId === p.id)
                    .map((o) => (
                      <span className="hub-item-sub" key={o.id} data-testid={`payroll-${o.stage}-override`}>
                        <AlertTriangle size={14} aria-hidden="true" /> {o.stage === "lock" ? "Locked" : "Exported"} with{" "}
                        {o.blockers.length} unfinished {o.blockers.length === 1 ? "item" : "items"}. Reason: {o.reason}
                      </span>
                    ))}
              </div>
              <div className="hub-row">
                <span className={statusClass(p.status)}>{p.status}</span>
                {p.status === "open" && canLockPeriod && closing?.periodId !== p.id && (
                  <button
                    className="hub-btn"
                    disabled={busy || p.startsOn > agencyToday()}
                    title={p.startsOn > agencyToday() ? "This period hasn't started yet." : undefined}
                    onClick={() => void startClose(p, "lock")}
                  >
                    <Lock size={16} /> Lock period
                  </button>
                )}
                {p.status !== "open" && reopeningId !== p.id && (
                  <>
                    {canReopenPeriod && closing?.periodId !== p.id && (
                      <button
                        className="hub-btn"
                        disabled={busy}
                        onClick={() => {
                          setReopeningId(p.id);
                          setReopenReason("");
                        }}
                      >
                        Reopen period
                      </button>
                    )}
                    {canExportPayroll && closing?.periodId !== p.id && (
                      <button className="hub-btn primary" disabled={busy} onClick={() => void startClose(p, "export")}>
                        <Download size={16} /> Export CSV
                      </button>
                    )}
                  </>
                )}
              </div>
              {gaps.has(p.id) && (
                <p className="hub-clearance-warning" data-testid="payroll-gap">
                  <AlertTriangle size={16} aria-hidden="true" /> No pay period covers {payrollDateRange(gaps.get(p.id)!)}. Hours worked
                  then are not on a timecard.
                  {canCreatePeriod && " If anyone worked, create a period for those days."}
                </p>
              )}
              {p.status === "open" && p.reopenReason && (
                <span className="hub-item-sub">Reopened: {p.reopenReason}</span>
              )}
              {closing?.periodId === p.id && (
                <PayPeriodClosePanel
                  key={`${p.id}:${closing.stage}`}
                  stage={closing.stage}
                  period={p}
                  blockers={closing.check?.blockers ?? null}
                  preview={closing.check?.preview ?? null}
                  failed={closing.failed}
                  error={closing.problem}
                  busy={busy}
                  onRetry={() => void startClose(p, closing.stage)}
                  onConfirm={(reason) => void confirmClose(p, closing, reason)}
                  onCancel={cancelClose}
                />
              )}
              {reopeningId === p.id && canReopenPeriod && (
                <div className="hub-inline-form">
                  <span className="hub-item-sub">
                    {p.status === "exported"
                      ? "This period was already exported. If payroll was run from that file, changes here will not reach it until you export again."
                      : "Timecards in this period can change again until you lock it."}
                  </span>
                  <label>
                    Why are you reopening it?
                    <textarea
                      value={reopenReason}
                      onChange={(e) => setReopenReason(e.target.value)}
                      maxLength={1000}
                      rows={2}
                      required
                    />
                  </label>
                  <div className="hub-form-actions">
                    <button
                      className="hub-btn danger"
                      disabled={busy || !reopenReason.trim()}
                      onClick={() => reopen(p.id)}
                    >
                      Yes, reopen
                    </button>
                    <button className="hub-btn" disabled={busy} onClick={() => setReopeningId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              <PayPeriodTimecards
                store={store}
                period={p}
                staffList={staffList}
                options={timecardOptions(overtimeRules, weekStartsOn)}
              />
            </li>
          ))}
        </ul>
      )}
      {canManagePaySettings && <PaySettingsSection store={store} staffList={staffList} sites={sites} />}
      {canManagePaySettings && <PunchRulesConfig store={store} />}
    </section>
  );
}

/**
 * T109: who approved each timecard in a pay period, and when. Loaded only
 * when opened, from the stored approval rows (the record of truth the
 * export reads). #437 remainder: each row also shows its hours and
 * its decision note beside the approver line and badge. T136: an approved
 * row's hours are the frozen approved hours; a timecard changed since
 * approval says so and shows the hours now, not yet approved.
 */
export function PayPeriodTimecards({
  store,
  period,
  staffList,
  options = {},
}: {
  store: HrStore;
  period: HrPayPeriod;
  staffList: HubStaffEntry[];
  options?: PayPeriodOptions;
}) {
  const [rows, setRows] = useState<HrTimecardApproval[] | null>(null);
  const [liveMinutes, setLiveMinutes] = useState<Record<string, TimecardSummary>>({});
  const [error, setError] = useState("");
  const load = () => {
    store
      .listTimecardApprovals(period.id)
      .then(async (approvals) => {
        setRows(approvals);
        // Live hours for timecards not (or no longer only) as approved.
        const window = payPeriodPunchWindow(period, options);
        const live = await Promise.all(
          approvals
            .filter((a) => a.status !== "approved" || a.amendmentStatus || a.approvedMinutes == null)
            .map(async (a) => {
              const punches = await store.listPunches(a.staffId, window.from, window.to).catch(() => null);
              return punches ? ([a.id, summarizePayPeriod(punches, period, options)] as const) : null;
            }),
        );
        setLiveMinutes(Object.fromEntries(live.filter((x) => x !== null)));
      })
      .catch((err) => setError(errMessage(err, "Could not load this period's timecards.")));
  };
  const onToggle = (open: boolean) => {
    if (!open || rows) return;
    load();
  };
  const nameOf = (id: string | null) => reviewerName(staffList, id);
  return (
    <details onToggle={(e) => onToggle((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Timecards in this period</summary>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {!rows && !error ? (
        <p className="hub-sub">Loading timecards…</p>
      ) : rows && rows.length === 0 ? (
        <p className="hub-sub">
          {period.status === "exported"
            ? "No timecards were submitted or approved in this period, so its export file had no hours."
            : period.status === "locked"
              ? "No timecards were submitted or approved in this period before it was locked."
              : "No timecards submitted or decided yet."}
        </p>
      ) : (
        <ul className="hub-list">
          {(rows ?? [])
            .slice()
            .sort((a, b) => nameOf(a.staffId).localeCompare(nameOf(b.staffId)))
            .map((a) => {
              const state = timecardState(a);
              const approved = approvedTimecardSummary(a, period, options);
              const live = liveMinutes[a.id];
              const byline = decisionByline(a, nameOf);
              return (
                <li className="hub-list-item" key={a.id} data-testid="payroll-timecard-row">
                  <div className="hub-item-main">
                    <span className="hub-item-title">{staffName(staffList, a.staffId)}</span>
                    <span className="hub-item-sub">
                      {approved
                        ? approvedHoursLine(approved)
                        : live
                          ? `${fmtHours(live.totalMinutes)} recorded (${fmtHours(live.regularMinutes)} regular · ${fmtHours(live.overtimeMinutes)} OT)`
                          : "Hours loading…"}
                    </span>
                    <span className="hub-item-sub">{byline ?? "Not decided yet"}</span>
                    {a.note && byline && <span className="hub-item-sub">Note: {a.note}</span>}
                    {a.amendmentStatus && (
                      <span className="hub-item-sub">
                        {amendmentNotice(a)}
                        {/* T640: the current regular / overtime split, not only the total. */}
                        {live
                          ? ` Hours now, not approved: ${fmtHours(live.totalMinutes)} (${fmtHours(live.regularMinutes)} regular · ${fmtHours(live.overtimeMinutes)} OT).`
                          : ""}
                      </span>
                    )}
                  </div>
                  <span className={statusClass(state)}>{TIMECARD_STATE_LABEL[state]}</span>
                </li>
              );
            })}
        </ul>
      )}
    </details>
  );
}

/* ------------------------------ pay settings ------------------------------ */

/**
 * Pay-settings configuration (overtime rules + accrual policies), gated on
 * hub.manage_pay_settings by the Payroll tab. Renders nothing without the
 * phase-2 store surface.
 */
function PaySettingsSection({
  store,
  staffList = [],
  sites = [],
}: {
  store: HrStore;
  staffList?: HubStaffEntry[];
  sites?: HubSite[];
}) {
  return (
    <div style={{ marginTop: 24 }}>
      <h3>Pay settings</h3>
      <p className="hub-sub">
        Overtime rules feed every timecard summary and payroll export; accrual
        policies feed leave balances on the Time Off tab.
      </p>
      <p className="hub-sub">{PAYROLL_OVERTIME_OWNERSHIP}</p>
      <div className="hub-pay-grid">
        <OvertimeRulesCard store={store} />
        <AccrualPoliciesCard store={store} />
        <LeaveCarryoverCard store={store} staffList={staffList} />
        <SitePayRatesCard store={store} staffList={staffList} sites={sites} />
        <EmployeeNumbersCard store={store} staffList={staffList} />
      </div>
    </div>
  );
}

/**
 * D53: each person's hourly rate at each site they work. The export puts
 * the rate on that site's row for the payroll processor; Complyrer itself
 * computes no pay. Saving the same person + site again changes the rate.
 * Gated with the other pay settings on hub.manage_pay_settings; the server
 * enforces the same permission and logs every change to Activity.
 */
export function SitePayRatesCard({
  store,
  staffList,
  sites,
}: {
  store: HrStore;
  staffList: HubStaffEntry[];
  sites: HubSite[];
}) {
  const [rates, setRates] = useState<HrStaffSitePayRate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [siteId, setSiteId] = useState("");
  const [rate, setRate] = useState("");

  const load = () => {
    setLoading(true);
    setError("");
    store
      .listSitePayRates()
      .then((r) => {
        setRates(r);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load pay rates."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const siteLabel = (id: string) => sites.find((x) => x.id === id)?.name ?? "Unknown site";
  const existing = rates.find((r) => r.staffId === staffId && r.siteId === siteId) ?? null;

  const save = async () => {
    if (!staffId || !siteId) {
      setError("Choose a staff member and a site.");
      return;
    }
    let canonical: string;
    try {
      canonical = normalizePayRate(rate);
    } catch (err) {
      setError(errMessage(err, "Enter a valid hourly rate."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await store.setSitePayRate(staffId, siteId, canonical);
      setRates((prev) => [
        ...prev.filter((r) => !(r.staffId === saved.staffId && r.siteId === saved.siteId)),
        saved,
      ]);
      setRate("");
    } catch (err) {
      setError(errMessage(err, "Could not save the pay rate."));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (target: HrStaffSitePayRate) => {
    setBusy(true);
    setError("");
    try {
      await store.removeSitePayRate(target.staffId, target.siteId);
      setRates((prev) => prev.filter((r) => r.id !== target.id));
    } catch (err) {
      setError(errMessage(err, "Could not remove the pay rate."));
    } finally {
      setBusy(false);
    }
  };

  const sorted = rates
    .slice()
    .sort(
      (a, b) =>
        staffName(staffList, a.staffId).localeCompare(staffName(staffList, b.staffId)) ||
        siteLabel(a.siteId).localeCompare(siteLabel(b.siteId)),
    );

  return (
    <section className="hub-card hub-pay-card" aria-label="Pay rates by site">
      <h3>Pay rates by site</h3>
      <p className="hub-sub">
        Each person's hourly rate at each home. The payroll export puts the
        rate on that home's row so your payroll provider pays a multi-site
        week correctly. A person with no rate at a home exports a blank rate
        for it. Complyrer does not calculate pay.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {loading ? (
        <p>Loading pay rates…</p>
      ) : (
        <>
          {sorted.length === 0 ? (
            <p className="hub-sub">No pay rates yet.</p>
          ) : (
            <ul className="hub-list" aria-label="Pay rates">
              {sorted.map((r) => (
                <li className="hub-list-item" key={r.id} data-testid="site-pay-rate-row">
                  <div className="hub-item-main">
                    <span className="hub-item-title">{staffName(staffList, r.staffId)}</span>
                    <span className="hub-item-sub">
                      {siteLabel(r.siteId)} · ${formatPayRate(r.hourlyRate)}/hr
                    </span>
                  </div>
                  <div className="hub-row">
                    <button
                      className="hub-btn"
                      disabled={busy}
                      onClick={() => {
                        setStaffId(r.staffId);
                        setSiteId(r.siteId);
                        setRate(formatPayRate(r.hourlyRate));
                      }}
                    >
                      Change
                    </button>
                    <button className="hub-btn danger" disabled={busy} onClick={() => remove(r)}>
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <div className="hub-form" style={{ marginTop: 12 }}>
            <label>
              Staff member
              <AppSelect
                value={staffId}
                onChange={setStaffId}
                options={[
                  { value: "", label: "Choose a person…" },
                  ...staffList
                    .slice()
                    .sort((a, b) => a.fullName.localeCompare(b.fullName))
                    .map((s) => ({ value: s.userId, label: hubStaffLabel(s, staffList) })),
                ]}
              />
            </label>
            <label>
              Site
              <AppSelect
                value={siteId}
                onChange={setSiteId}
                options={[
                  { value: "", label: "Choose a site…" },
                  ...sites.map((x) => ({ value: x.id, label: x.name })),
                ]}
              />
            </label>
            <label>
              Hourly rate ($)
              <input
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="17.50"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
            </label>
          </div>
          {existing && (
            <p className="hub-sub">
              Current rate here: ${formatPayRate(existing.hourlyRate)}/hr. Saving replaces it.
            </p>
          )}
          <div className="hub-form-actions" style={{ marginTop: 12 }}>
            <button className="hub-btn primary" disabled={busy} onClick={save}>
              <Check size={16} /> {existing ? "Change pay rate" : "Save pay rate"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/**
 * T261: each person's payroll EMPLOYEE NUMBER — the simple number the
 * payroll export writes in employee_id (Paycor / ADP / Gusto key on it).
 * The database assigns one when someone joins (existing staff were
 * numbered from 100 in the order they were added); this card lets pay
 * settings managers change one to match the payroll provider. Gated with
 * the other pay settings on hub.manage_pay_settings; the server enforces
 * the same permission, keeps numbers unique and never reused, and logs
 * every change to Activity.
 */
export function EmployeeNumbersCard({
  store,
  staffList,
}: {
  store: HrStore;
  staffList: HubStaffEntry[];
}) {
  const [numbers, setNumbers] = useState<HrStaffEmployeeNumber[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [staffId, setStaffId] = useState("");
  const [value, setValue] = useState("");

  const load = () => {
    setLoading(true);
    setError("");
    store
      .listEmployeeNumbers()
      .then((rows) => {
        setNumbers(rows);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load employee numbers."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const numberOf = (id: string) => numbers.find((n) => n.staffId === id)?.employeeNumber ?? null;
  const current = staffId ? numberOf(staffId) : null;

  const save = async () => {
    setNotice("");
    if (!staffId) {
      setError("Choose a staff member.");
      return;
    }
    let next: number;
    try {
      next = normalizeEmployeeNumber(value);
    } catch (err) {
      setError(errMessage(err, "Enter a whole number from 100 up."));
      return;
    }
    if (next === current) {
      setError("");
      setNotice(`${staffName(staffList, staffId)} already has employee number ${next}.`);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await store.setEmployeeNumber(staffId, next);
      setNumbers((prev) => [...prev.filter((n) => n.staffId !== saved.staffId), saved]);
      setNotice(`${staffName(staffList, saved.staffId)} is now employee number ${saved.employeeNumber}.`);
      setValue("");
    } catch (err) {
      setError(errMessage(err, "Could not save the employee number."));
    } finally {
      setBusy(false);
    }
  };

  const rows = staffList
    .slice()
    .sort((a, b) => {
      const na = numberOf(a.userId);
      const nb = numberOf(b.userId);
      if (na !== null && nb !== null) return na - nb;
      if (na !== null) return -1;
      if (nb !== null) return 1;
      return a.fullName.localeCompare(b.fullName);
    });

  return (
    <section className="hub-card hub-pay-card" aria-label="Employee numbers">
      <h3>Employee numbers</h3>
      <p className="hub-sub">
        The number the payroll export puts in the employee_id column for
        your payroll provider. Everyone gets one automatically when they
        join, starting at 100. Change a number to match your provider&apos;s
        employee ID. Numbers are unique and never reused.
      </p>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {notice && <p className="hub-sub" role="status">{notice}</p>}
      {loading ? (
        <p>Loading employee numbers…</p>
      ) : (
        <>
          {rows.length === 0 ? (
            <p className="hub-sub">No staff yet.</p>
          ) : (
            <EmployeeNumberRoster
              staff={rows}
              numberOf={numberOf}
              busy={busy}
              onChange={(id, n) => {
                setStaffId(id);
                setValue(n === null ? "" : String(n));
                setError("");
                setNotice("");
              }}
            />
          )}
          <div className="hub-form" style={{ marginTop: 12 }}>
            <label>
              Staff member
              <AppSelect
                value={staffId}
                onChange={setStaffId}
                options={[
                  { value: "", label: "Choose a person…" },
                  ...staffList
                    .slice()
                    .sort((a, b) => a.fullName.localeCompare(b.fullName))
                    .map((s) => ({ value: s.userId, label: hubStaffLabel(s, staffList) })),
                ]}
              />
            </label>
            <label>
              Employee number
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="100"
                value={value}
                onChange={(e) => setValue(e.target.value)}
              />
            </label>
          </div>
          {current !== null && (
            <p className="hub-sub">Current number: {current}. Saving replaces it.</p>
          )}
          <div className="hub-form-actions" style={{ marginTop: 12 }}>
            <button className="hub-btn primary" disabled={busy} onClick={save}>
              <Check size={16} /> Save employee number
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function OvertimeRulesCard({ store }: { store: HrStore }) {
  const [rules, setRules] = useState<HrOvertimeRules | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [weekly, setWeekly] = useState(String(DEFAULT_OVERTIME_RULES.weeklyThresholdHours));
  const [daily, setDaily] = useState("");
  const [seventh, setSeventh] = useState(DEFAULT_OVERTIME_RULES.seventhConsecutiveDay);
  const [seventhHours, setSeventhHours] = useState(
    String(DEFAULT_OVERTIME_RULES.seventhDayThresholdHours),
  );

  const load = () => {
    setLoading(true);
    setError("");
    store
      .getOvertimeRules()
      .then((r) => {
        setRules(r);
        setWeekly(String(r.weeklyThresholdHours));
        setDaily(r.dailyThresholdHours == null ? "" : String(r.dailyThresholdHours));
        setSeventh(r.seventhConsecutiveDay);
        setSeventhHours(String(r.seventhDayThresholdHours));
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load overtime rules."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const save = async () => {
    const weeklyHours = Number(weekly);
    if (!Number.isFinite(weeklyHours) || weeklyHours <= 0) {
      setError("Weekly overtime threshold must be a positive number of hours.");
      return;
    }
    const dailyHours = daily.trim() === "" ? null : Number(daily);
    if (dailyHours != null && (!Number.isFinite(dailyHours) || dailyHours <= 0)) {
      setError("Daily overtime threshold must be a positive number, or blank to turn it off.");
      return;
    }
    const seventhDayHours = Number(seventhHours);
    if (seventh && (!Number.isFinite(seventhDayHours) || seventhDayHours <= 0)) {
      setError("Seventh-day threshold must be a positive number of hours.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const input: OvertimeRulesInput = {
        weeklyThresholdHours: weeklyHours,
        dailyThresholdHours: dailyHours,
        seventhConsecutiveDay: seventh,
        seventhDayThresholdHours: seventhDayHours,
      };
      const saved = await store.saveOvertimeRules(input);
      setRules(saved);
    } catch (err) {
      setError(errMessage(err, "Could not save overtime rules."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card hub-pay-card" aria-label="Overtime rules">
      <h3>Overtime rules</h3>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {loading ? (
        <p>Loading pay settings…</p>
      ) : (
        <>
          <div className="hub-summary-box" aria-live="polite">
            <strong>Active rules:</strong> {rules ? describeOvertimeRules(rules) : "None configured."}
            <br />
            Double-time is not supported — overtime is calculated at the single configured rate.
          </div>
          <div className="hub-form" style={{ marginTop: 12 }}>
            <label>
              Weekly threshold (hours)
              <input
                type="number"
                min="1"
                step="0.5"
                value={weekly}
                onChange={(e) => setWeekly(e.target.value)}
              />
            </label>
            <label>
              Daily threshold (hours, blank = off)
              <input
                type="number"
                min="1"
                step="0.5"
                value={daily}
                onChange={(e) => setDaily(e.target.value)}
                placeholder="Off"
              />
            </label>
            <label>
              Seventh-day threshold (hours)
              <input
                type="number"
                min="1"
                step="0.5"
                value={seventhHours}
                onChange={(e) => setSeventhHours(e.target.value)}
                disabled={!seventh}
              />
            </label>
            <label className="hub-check">
              <input
                type="checkbox"
                checked={seventh}
                onChange={(e) => setSeventh(e.target.checked)}
              />
              Seventh consecutive day overtime
            </label>
          </div>
          <div className="hub-form-actions" style={{ marginTop: 12 }}>
            <button className="hub-btn primary" disabled={busy} onClick={save}>
              <Check size={16} /> Save overtime rules
            </button>
          </div>
        </>
      )}
    </section>
  );
}

function AccrualPoliciesCard({ store }: { store: HrStore }) {
  const [policies, setPolicies] = useState<HrAccrualPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<HrAccrualPolicy | null>(null);
  const [leaveType, setLeaveType] = useState<LeaveType>("pto");
  const [bands, setBands] = useState<AccrualTenureBand[]>([
    { minYears: 0, maxYears: null, hoursPerPeriod: 3.08 },
  ]);
  const [capHours, setCapHours] = useState("40");
  const [basis, setBasis] = useState<"calendar_year" | "anniversary">("calendar_year");
  const [effectiveFrom, setEffectiveFrom] = useState(dayStamp(new Date()));
  const [effectiveTo, setEffectiveTo] = useState("");

  const load = () => {
    setLoading(true);
    setError("");
    store
      .listAccrualPolicies()
      .then((p) => {
        setPolicies(p);
        setLoading(false);
      })
      .catch((err) => {
        setError(errMessage(err, "Could not load accrual policies."));
        setLoading(false);
      });
  };

  useEffect(load, [store]);

  const openCreate = () => {
    setEditing(null);
    setLeaveType("pto");
    setBands([{ minYears: 0, maxYears: null, hoursPerPeriod: 3.08 }]);
    setCapHours("40");
    setBasis("calendar_year");
    setEffectiveFrom(dayStamp(new Date()));
    setEffectiveTo("");
    setFormError("");
    setFormOpen(true);
  };

  const openEdit = (policy: HrAccrualPolicy) => {
    setEditing(policy);
    setLeaveType(policy.leaveType);
    setBands(policy.tenureBands.map((b) => ({ ...b })));
    setCapHours(String(policy.carryoverCapHours));
    setBasis(policy.carryoverBasis);
    setEffectiveFrom(policy.effectiveFrom);
    setEffectiveTo(policy.effectiveTo ?? "");
    setFormError("");
    setFormOpen(true);
  };

  const updateBand = (index: number, patch: Partial<AccrualTenureBand>) => {
    setBands((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));
  };

  const save = async () => {
    const input: AccrualPolicyInput = {
      leaveType,
      // Bands must be sorted by minYears (the domain validator requires it).
      tenureBands: [...bands].sort((a, b) => a.minYears - b.minYears),
      carryoverCapHours: Number(capHours),
      carryoverBasis: basis,
      effectiveFrom,
      effectiveTo: effectiveTo === "" ? null : effectiveTo,
    };
    const problems = validateAccrualPolicy(input);
    if (problems.length > 0) {
      setFormError(problems.join(" "));
      return;
    }
    setBusy(true);
    setFormError("");
    try {
      if (editing) await store.updateAccrualPolicy(editing.id, input);
      else await store.createAccrualPolicy(input);
      setFormOpen(false);
      setEditing(null);
      load();
    } catch (err) {
      setFormError(errMessage(err, "Could not save the accrual policy."));
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (policy: HrAccrualPolicy) => {
    setBusy(true);
    setError("");
    try {
      await store.setAccrualPolicyActive(policy.id, !policy.active);
      load();
    } catch (err) {
      setError(errMessage(err, "Could not update the policy."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="hub-card hub-pay-card" aria-label="Accrual policies">
      <div className="hub-row">
        <h3>Accrual policies</h3>
        <button className="hub-btn primary" onClick={openCreate}>
          <Plus size={16} /> Add policy
        </button>
      </div>
      {error && <div className="hub-error" role="alert">{error}</div>}
      {formError && !formOpen && <div className="hub-error" role="alert">{formError}</div>}
      {formOpen && (
        <div className="hub-inline-form" style={{ margin: "12px 0" }}>
          <h3>{editing ? "Edit accrual policy" : "New accrual policy"}</h3>
          {formError && <div className="hub-error" role="alert">{formError}</div>}
          <div className="hub-form">
            <label>
              Leave type
              <AppSelect
                value={leaveType}
                onChange={(next) => setLeaveType(next as LeaveType)}
                options={LEAVE_TYPES.map((t) => ({ value: t, label: LEAVE_TYPE_LABELS[t] }))}
              />
            </label>
            <label>
              Carryover basis
              <AppSelect
                value={basis}
                onChange={(next) => setBasis(next as "calendar_year" | "anniversary")}
                options={[
                  { value: "calendar_year", label: "Calendar year" },
                  { value: "anniversary", label: "Anniversary" },
                ]}
              />
            </label>
            <label>
              Carryover cap (hours)
              <input
                type="number"
                min="0"
                step="0.5"
                value={capHours}
                onChange={(e) => setCapHours(e.target.value)}
                placeholder="40"
              />
            </label>
            <label>
              Effective from
              <input
                type="date"
                value={effectiveFrom}
                onChange={(e) => setEffectiveFrom(e.target.value)}
              />
            </label>
            <label>
              Effective to (blank = open-ended)
              <input
                type="date"
                value={effectiveTo}
                onChange={(e) => setEffectiveTo(e.target.value)}
              />
            </label>
          </div>
          <fieldset className="hub-fieldset">
            <legend>Tenure bands</legend>
            {bands.map((band, i) => (
              <div className="hub-band-row" key={i}>
                <label>
                  Min years
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={band.minYears}
                    onChange={(e) => updateBand(i, { minYears: Number(e.target.value) })}
                  />
                </label>
                <label>
                  Max years (blank = none)
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={band.maxYears == null ? "" : band.maxYears}
                    onChange={(e) =>
                      updateBand(i, {
                        maxYears: e.target.value === "" ? null : Number(e.target.value),
                      })
                    }
                    placeholder="None"
                  />
                </label>
                <label>
                  Hours / period
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={band.hoursPerPeriod}
                    onChange={(e) => updateBand(i, { hoursPerPeriod: Number(e.target.value) })}
                  />
                </label>
                {bands.length > 1 && (
                  <button
                    className="hub-btn danger"
                    aria-label={`Remove band ${i + 1}`}
                    onClick={() => setBands((prev) => prev.filter((_, j) => j !== i))}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>
            ))}
            <div className="hub-form-actions" style={{ marginTop: 8 }}>
              <button
                className="hub-btn"
                onClick={() => setBands((prev) => [...prev, { minYears: 0, maxYears: null, hoursPerPeriod: 0 }])}
              >
                <Plus size={16} /> Add band
              </button>
            </div>
          </fieldset>
          <div className="hub-form-actions">
            <button className="hub-btn primary" disabled={busy} onClick={save}>
              <Check size={16} /> Save policy
            </button>
            <button
              className="hub-btn"
              onClick={() => {
                setFormOpen(false);
                setEditing(null);
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
      {loading ? (
        <p>Loading policies…</p>
      ) : policies.length === 0 ? (
        <Empty title="No accrual policies" text="Add the first policy above — leave balances appear once a policy is active." mark="quiet" />
      ) : (
        <ul className="hub-list">
          {policies.map((p) => (
            <li className={`hub-list-item${p.active ? "" : " hub-inactive"}`} key={p.id}>
              <div className="hub-item-main">
                <span className="hub-item-title">
                  <span className="hub-leave-badge">{LEAVE_TYPE_LABELS[p.leaveType]}</span>
                </span>
                <span className="hub-item-sub">
                  {p.tenureBands.map(formatTenureBand).join(" · ")}
                </span>
                <span className="hub-item-sub">
                  Carryover: {p.carryoverCapHours}h ·{" "}
                  {p.carryoverBasis === "calendar_year" ? "Calendar year" : "Anniversary"} ·{" "}
                  Effective {fmtDate(p.effectiveFrom)}
                  {p.effectiveTo ? ` – ${fmtDate(p.effectiveTo)}` : " – present"}
                </span>
              </div>
              <div className="hub-row">
                <span className={statusClass(p.active ? "approved" : "draft")}>
                  {p.active ? "Active" : "Inactive"}
                </span>
                <button className="hub-btn" aria-label={`Edit ${LEAVE_TYPE_LABELS[p.leaveType]} policy`} disabled={busy} onClick={() => openEdit(p)}>
                  <Pencil size={16} />
                </button>
                <button className="hub-btn" disabled={busy} onClick={() => toggleActive(p)}>
                  {p.active ? "Deactivate" : "Activate"}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ------------------------------- page export ------------------------------ */

export default function EmployeeHubPage({
  focusTab,
  focusSubview,
  focusStaffId,
  onFocusHandled,
  onTabChange,
}: {
  /** Deep-link: open the Hub with this tab selected (e.g. "compliance"
   * from the dashboards' "View my compliance"). Consumed on mount — the
   * page remounts on every navigation here, so the tab lands fresh. */
  focusTab?: string | null;
  /** Deep-link subview inside focusTab (Settings discovery: "templates"
   * for the Binder Board's template editor). Consumed with focusTab. */
  focusSubview?: string | null;
  /** T571: open the binder on this staff member. Consumed with focusTab. */
  focusStaffId?: string | null;
  onFocusHandled?: () => void;
  /** T171 tab leg: the open tab (null = the default), for the address. */
  onTabChange?: (tab: string | null) => void;
} = {}) {
  const { api, session, workspace } = useData();
  // T168: the store is keyed on what it is built from (viewer + swap
  // scope), not on object identity. A workspace refresh that changes
  // nothing used to rebuild the store, which restarts every tab's reads
  // mid-flight; a real scope change still rebuilds it.
  const staffDirectory = (workspace?.staff ?? []).map((s) => ({ id: s.id, siteId: s.siteId }));
  const assignmentSiteIds = workspace?.assignmentSiteIds ?? [];
  // Demo only: leave carryover leaves out people whose access has ended.
  const staffAccess = everyStaff(workspace).map((s) => ({ id: s.id, expiresOn: s.expiresOn }));
  const scopeKey = [
    staffDirectory.map((s) => `${s.id}:${s.siteId ?? ""}`).join(","),
    assignmentSiteIds.join(","),
    staffAccess.map((s) => `${s.id}:${s.expiresOn ?? ""}`).join(","),
  ].join("|");
  const store = useMemo(
    () =>
      session
        ? createHrStore({
            agencyId: session.agencyId,
            userId: session.userId,
            roleKey: session.roleKey,
            // Batch 47: the store enforces the same swap-target scope the
            // picker shows, so a swap cannot be offered across homes.
            swapScope: {
              roleKey: session.roleKey,
              siteId: session.siteId,
              staffDirectory,
              assignmentSiteIds,
            },
            staffAccess,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session?.agencyId, session?.userId, session?.roleKey, session?.siteId, scopeKey],
  );
  // Batch 47: the swap target picker offers only coworkers this viewer may
  // see (staffVisibleTo) — a Juniper DSP no longer sees Maple staff.
  const swapPickerStaffList: HubStaffEntry[] = useMemo(() => {
    if (!session || !workspace) return [];
    const visibleIds = new Set(
      staffVisibleTo(session, workspace.staff, workspace.assignmentSiteIds).map(
        (s) => s.id,
      ),
    );
    return (workspace.staff ?? [])
      .filter((s) => visibleIds.has(s.id))
      .map((s) => ({
        userId: s.id,
        fullName: s.name,
        email: s.email,
        roleKey: s.roleKey,
        siteId: s.siteId,
      }));
  }, [session, workspace]);

  useEffect(() => {
    // The focus intent is consumed once the hub itself has rendered with
    // it (the shell reads it as its first tab, or switches to it when it
    // arrives while the hub is open). Waiting for the store keeps a
    // reload's tab from being dropped before the hub can mount.
    if (focusTab && session && store) onFocusHandled?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTab, session, store]);
  const staffList: HubStaffEntry[] = useMemo(
    () =>
      // Wave 6 item 4: ONE staff-directory rule (staffVisibleTo) — a
      // site-scoped viewer (house manager, DSP, nurse) gets the staff of
      // their visible homes on Timecards / Attendance / Binder /
      // Certificates, matching Performance Review's scoping; agency-wide
      // roles keep the full directory. T170: read through the shared
      // team-readiness population so Team Compliance and the Overview's
      // house cards count the same staff.
      [
        ...teamReadinessPopulation(session, workspace),
        ...(session ? staffVisibleTo(session, workspace?.deactivatedStaff ?? [], workspace?.assignmentSiteIds ?? []) : []),
      ].map((s) => ({
        userId: s.id,
        fullName: s.name,
        email: s.email,
        roleKey: s.roleKey,
        siteId: s.siteId,
        siteName: s.siteName,
        assignedSiteIds: s.assignedSiteIds,
        expiresOn: s.expiresOn,
        deactivated: s.accountStatus === "deactivated",
      })),
    [workspace, session],
  );
  const sites: HubSite[] = useMemo(
    () => (workspace?.sites ?? []).map((s) => ({ id: s.id, name: s.name, facts: { ...normalizeSiteFacts(s), staffed24h: s.staffed24h !== false } })),
    [workspace],
  );

  if (!session || !store) {
    return (
      <div className="hub-page">
        <PageHeading eyebrow="HR" title="Employee Hub" />
        <Empty title="Sign in required" text="Sign in to open the Employee Hub." mark="quiet" />
      </div>
    );
  }
  return (
    <EmployeeHubShell
      session={session}
      store={store}
      staffList={staffList}
      sites={sites}
      assignmentSiteIds={workspace?.assignmentSiteIds ?? []}
      swapPickerStaffList={swapPickerStaffList}
      api={api}
      logoDataUrl={workspace?.branding.logoUrl ?? null}
      initialTab={focusTab ?? undefined}
      focusSubview={focusSubview ?? undefined}
      focusStaffId={focusStaffId ?? undefined}
      onLateClockIn={(input) => api.noteLateClockIn(input)}
      onTabChange={onTabChange}
    />
  );
}

