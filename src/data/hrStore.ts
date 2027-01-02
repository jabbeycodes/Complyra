/**
 * HR / Employee Hub data store.
 *
 * `createHrStore({ agencyId, userId })` returns an HrStore backed by Supabase
 * when a browser client is configured (hosted), and by localStorage otherwise
 * (key "complyrer.hr.v1", JSON, namespaced per agency+user). RLS on the server
 * enforces real security; the Supabase implementation passes session scoping
 * (agency_id = opts.agencyId) in queries for the tables whose rows carry an
 * agency_id, and relies on RLS for the join tables (corrections, acks,
 * approvals) that don't.
 *
 * Table names follow the hr_* convention (snake_case columns). The hr_*
 * migrations are owned by the domain workstream; if a table is missing the
 * Supabase calls will fail and the error surfaces to the caller.
 *
 * Entity types and pure logic (validateClockIn/validateClockOut, the punch
 * guards) come from ./hr, owned by the domain workstream.
 */
import {
  CARRYOVER_CHANGED_ERROR,
  CARRYOVER_EMPTY_ERROR,
  CARRYOVER_KEY,
  carryoverDoneError,
  carryoverEarlyError,
  leaveCarryoverFingerprint,
  leaveCarryoverLines,
  leaveCarryoverTotals,
  type CarryoverBasis,
  type LeaveCarryoverPreview,
  type LeaveCarryoverRun,
  type StaffAccessRef,
} from "./leaveCarryover";
import { plainHubReads } from "./plainReads";
import { readTogether } from "./readTogether";
import { plainText } from "./plainText";
import { PHONE_CLOCK_OFF_MESSAGE } from "./housePhoneClock";
import { evaluatePunchGeofence, hasUsableFix, type PunchLocationInput } from "./geofence";
import { scheduledStartIso } from "./lateness";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import { agencyDaysRange } from "./agencyTime";
import { claimedCoverageShifts, forgetClaimedShift, rememberClaimedShift } from "./localSchedule";
import { saveWithLocalShiftAudit } from "./localShiftAudit";
import {
  ShiftOverlapError,
  findShiftOverlaps,
  isOverlapRefusal,
  PastShiftError,
  isPastShiftRefusal,
  notesWithCorrection,
  shiftHasEnded,
  TimeOffConflictError,
  approvedTimeOffDuring,
  isTimeOffRefusal,
  type OverlapCandidate,
  type TimeOffSpan,
} from "./shiftSafeguards";
import { swapStillPending } from "./swapEligibility";
import { staffVisibleTo, type StaffSiteRef } from "./dashboard";
import { createSupabaseBrowserClient } from "./index";
import type { SupabaseClient } from "@supabase/supabase-js";
import { canEditBinderTemplates, canViewBinderTemplates } from "./permissions";
import {
  DOCUMENT_SIGNED_URL_SECONDS,
  isIdentityDocumentKey,
} from "./documentClasses";
import {
  assertCanCancelTimeOff,
  assertCanDecideTimeOff,
  buildPayrollCsvExport,
  buildRequestDays,
  computePatternWeeklyHours,
  currentLeaveBalance,
  findPublishedShiftForPunch,
  buildLedgerReversal,
  compareLedgerEntries,
  ledgerDuplicateError,
  validateLedgerReversal,
  LEDGER_ALREADY_REVERSED_ERROR,
  LEDGER_DUPLICATE_ERROR,
  LEDGER_ENTRY_NOT_FOUND_ERROR,
  leaveTypeDebitsBalance,
  normalizeLeaveKind,
  pendingTimeOffHours,
  sumRequestDayHours,
  validateAccrualPolicy,
  validateClockIn,
  validateClockOut,
  validateShiftSwap,
  validateTimeOffBalance,
  validateTimeOffRequest,
  DEFAULT_OVERTIME_RULES,
} from "./hr";
import type {
  AccrualPolicyInput,
  ComplianceEvidence,
  HrAccrualLedgerEntry,
  HrAccrualPolicy,
  ClockSignInStatus,
  HrClockCredential,
  HrDocument,
  HrDocumentAck,
  HrKioskToken,
  HrMissedPunchReport,
  HrOvertimeRules,
  HrPayPeriod,
  HrPayPeriodCloseOverride,
  HrPunch,
  HrPunchCorrection,
  HrPunchRules,
  HrReadinessRequirement,
  HrShift,
  HrShiftSwap,
  HrStaffingPattern,
  HrStaffSitePayRate,
  HrStaffEmployeeNumber,
  HrApprovedPunch,
  HrTimecardApproval,
  HrTimecardEvent,
  HrTimeOffEvent,
  HrTimeOffRequest,
  HrTimeOffRequestDay,
  KioskVerifyResult,
  LedgerEntryInput,
  TimecardReview,
  LeaveType,
  OvertimeRulesInput,
  ShiftSwapInput,
  ShiftSwapStatus,
} from "./hr";
import {
  DEFAULT_PUNCH_RULES,
  TIMECARD_ALREADY_APPROVED,
  TIMECARD_CHANGED_SINCE_APPROVAL,
  TIMECARD_CHANGED_WHILE_REVIEWING,
  TIMECARD_RETURN_NEEDS_REASON,
  dateKeyOf,
  hrShiftSpanProblem,
  normalizePayRate,
  normalizeEmployeeNumber,
  employeeNumberWriteMessage,
  employeeNumberTakenMessage,
  rollPayPeriodsForward,
} from "./hr";
import {
  buildTimeExceptions,
  deriveTimeExceptions,
  isTimeExceptionKind,
  missedPunchDenyNeedsNote,
  timeExceptionOverrideProblem,
  MISSED_PUNCH_DENY_NOTE_REQUIRED,
  TIME_EXCEPTION_ACK_NOTE_REQUIRED,
  TIME_EXCEPTION_NOT_PENDING,
  TIME_EXCEPTION_OWN_ACK,
  TIME_EXCEPTION_REPORT_NOT_ACKABLE,
  type DerivedTimeException,
  type TimeException,
  type TimeExceptionAck,
} from "./timeExceptions";
import {
  DEFAULT_BINDER_TEMPLATE,
  binderTemplateForRole,
  cloneBinderTemplate,
  defaultBinderTemplateLibrary,
  validateBinderDocumentFile,
  validateBinderTemplate,
  validateEmergencyContact,
  type BackgroundAuthorizationRecord,
  type BinderDocument,
  type BinderTemplate,
  type BinderTemplateLibrary,
  type EmergencyContactInput,
  type StaffBinder,
  type StaffEmergencyContact,
} from "./newHireBinder";
import { BINDER_REQUEST_DAYS, BINDER_REQUEST_LABELS, binderRequestState, type BinderRequest } from "./binderRequests";
import {
  validateAcknowledgmentSignature,
  validateCorrectiveActionAck,
  validateCorrectiveActionOutcome,
  validatePerformanceReviewInput,
  validateReviewResponse,
  validateStaffCorrectiveActionInput,
  type CorrectiveActionAckInput,
  type CorrectiveActionOutcome,
  type PerformanceReview,
  type PerformanceReviewInput,
  type StaffCorrectiveAction,
  type StaffCorrectiveActionInput,
} from "./performanceRecords";
import { AGENCY_ID as EVERGREEN_DEMO_AGENCY_ID } from "./seed";
import { approvedPunchSnapshot } from "./timecardApproval";
import {
  agencyToday,
  doubleApprovalMessage,
  findDoubleApproval,
  hasPaidLeaveInPeriod,
  listDoubleApprovals,
  overlappingPayPeriod,
  payPeriodOverlapMessage,
  periodNotStartedMessage,
  TIMECARD_NOT_SUBMITTED,
  TIMECARD_NOTHING_TO_APPROVE,
  TIMECARD_NOTHING_TO_SUBMIT,
  type HrTimecardDoubleApproval,
} from "./payrollIntegrity";
import {
  PAY_PERIOD_CHANGED_WHILE_LOOKING,
  PAY_PERIOD_NOT_STARTED_LOCK,
  closeRefusalMessage,
  payDateProblem,
  payPeriodCloseBlockers,
  type PayPeriodCloseInput,
  type PayrollBlocker,
  type PayrollBlockerCode,
  type PayrollCloseStage,
  type PayrollLabels,
} from "./payrollCloseCheck";
import { summarizePayPeriod } from "./payPeriod";
import { notifyReadinessChanged } from "./readinessSignal";
import {
  DOCUMENT_INACTIVE_ERROR,
  DOCUMENT_NOT_READABLE_ERROR,
  STARTER_POLICY_DOCUMENTS,
  documentHasReadableContent,
  starterHrDocuments,
} from "./starterDocuments";

/* ------------------------------ input types ------------------------------ */
/* (the domain module exports entities only; inputs are a store concern) */


/**
 * Today's punch window as real UTC instants: the AGENCY calendar day
 * (America/Chicago), from 00:00:00.000 to 23:59:59.999 Central time.
 *
 * Punches store punchedAt as a UTC ISO string. The old range was the
 * zone-less text `${today}T00:00:00` … `${today}T23:59:59.999`, compared
 * as text (local store) or read in the server's UTC session zone (hosted
 * store). After 6 PM Central the UTC date has already rolled over, so an
 * evening clock-in fell outside "today" and the clock-out was refused with
 * "No open clock-in to close." — exactly the evening-shift case. The day
 * is the Central day (not the device's local day), like every other
 * "today" in the product.
 */
export function punchDayRange(d: Date = new Date()): { from: string; to: string } {
  return agencyDaysRange(centralTodayIso(d));
}

/**
 * The window "Who's here now" scans for open sessions: the start of
 * YESTERDAY's agency day through the end of today's, as real UTC instants.
 * An overnight shift that clocked in at 10 PM is still here at 2 AM; the
 * old zone-less `${today}T00:00:00` text was read in UTC by the hosted store
 * (and compared as text by the local one), so evening sessions were judged
 * against the wrong day (T1).
 */
export function openPunchWindow(d: Date = new Date()): { from: string; to: string } {
  const today = centralTodayIso(d);
  return agencyDaysRange(addDaysIso(today, -1), today);
}

/**
 * T544: the window a self-service clock (phone + Hub Time clock) reads to
 * know whether the person is clocked in — from KIOSK_STATE_WINDOW_DAYS ago
 * to the end of today (Central). Today's window alone missed an open
 * clock-in from before Central midnight: the phone said "clocked out" and
 * offered Clock in, the store refused it ("Already clocked in"), and the
 * punch was stranded with no Clock out. Same lookback as the kiosk.
 */
export function punchStateWindow(d: Date = new Date()): { from: string; to: string } {
  return {
    from: new Date(d.getTime() - KIOSK_STATE_WINDOW_DAYS * 86_400_000).toISOString(),
    to: punchDayRange(d).to,
  };
}

/** What a self-service clock shows: the clock state and today's punches. */
export interface SelfClockView {
  clockedIn: boolean;
  /** Start of the open clock-in, possibly on an earlier Central day. */
  sinceIso: string | null;
  /** True when the open clock-in started before today (Central). */
  openFromEarlierDay: boolean;
  /**
   * Today's punches (Central day), oldest first — plus the open clock-in
   * when it started on an earlier day, so a stranded punch is visible.
   */
  punches: HrPunch[];
}

/**
 * Derive the self-service clock view from punches read over
 * punchStateWindow(). The state comes from the same walk as the kiosk
 * (kioskStateFromPunches), never from "is the last row an in".
 */
export function selfClockView(punches: HrPunch[], now: Date = new Date()): SelfClockView {
  const nowMs = now.getTime();
  const sorted = punches
    .filter((p) => punchMs(p.punchedAt) <= nowMs)
    .sort((a, b) => punchMs(a.punchedAt) - punchMs(b.punchedAt));
  const state = kioskStateFromPunches("", sorted);
  const today = centralTodayIso(now);
  const sinceMs = state.sinceIso === null ? null : punchMs(state.sinceIso);
  const openFromEarlierDay =
    state.clockedIn && state.sinceIso !== null && centralTodayIso(new Date(state.sinceIso)) !== today;
  const shown = sorted.filter(
    (p) =>
      centralTodayIso(new Date(p.punchedAt)) === today ||
      (openFromEarlierDay && sinceMs !== null && punchMs(p.punchedAt) >= sinceMs),
  );
  return {
    clockedIn: state.clockedIn,
    sinceIso: state.clockedIn ? state.sinceIso : null,
    openFromEarlierDay,
    punches: shown,
  };
}

export type HrShiftInput = Omit<HrShift, "id" | "agencyId" | "createdBy"> & {
  createdBy?: string;
};
export type HrDocumentInput = Omit<HrDocument, "id" | "agencyId">;
export type HrTimeOffRequestInput = Pick<
  HrTimeOffRequest,
  "kind" | "startsOn" | "endsOn" | "reason"
> & {
  /** Per-day hours; the store derives the total from these rows. */
  days: HrTimeOffRequestDay[];
  /** The requester's home site; stamped so house managers can be scoped. */
  siteId?: string | null;
};
export type HrReadinessRequirementInput = Omit<
  HrReadinessRequirement,
  "id" | "agencyId"
> & { id?: string };

/** Input for creating a staffing pattern (id/agencyId + display hints are store-owned). */
export type HrStaffingPatternInput = Omit<
  HrStaffingPattern,
  "id" | "agencyId" | "staffName" | "individualName" | "siteName"
>;

/** Upload a wallet file for one binder "document" item (NEW-HIRE-BINDER). */
export interface BinderDocumentUploadInput {
  staffId: string;
  itemKey: string;
  file: File;
  /** "Obtained on" date for dated pulls (MVR); omit for other items.
   *  On a re-upload, omitting it (undefined) keeps the date already on
   *  file; pass null to clear it. */
  obtainedOn?: string | null;
  /** Display name of the person uploading (self or HR on their behalf). */
  uploaderName: string;
}

/* ------------------------- kiosk time clock (Worker 3) ---------------------- */
/*
 * RECONCILED 2026-09-16 with Worker 1's `20260916140000_hr_kiosk_timeclock`
 * migration and hr.ts kiosk types (HrKioskToken, HrClockCredential,
 * HrMissedPunchReport, HrPunchRules, KioskVerifyResult, DEFAULT_PUNCH_RULES).
 * Entity types come from hr.ts; only store-owned inputs and helpers live here.
 *
 * Backend facts (from the migration — do not drift from these):
 * - hr_kiosk_tokens(id, agency_id, site_id NOT NULL, token_hash UNIQUE sha256
 *   hex, label NULLABLE, active bool, created_by, created_at, last_used_at,
 *   revoked_at NULL). Raw tokens are generated client-side (32 random bytes
 *   hex); ONLY the sha256 hex is stored — the raw token is shown once.
 *   One active token per site (partial unique index).
 * - hr_clock_credentials (legacy PIN store): RETIRED as a clock credential
 *   by T262. Only the remote-punch list still reads its employee_id_number.
 * - hr_missed_punch_reports(id, agency_id, staff_id, site_id NULLABLE,
 *   work_date date, claimed_in_at NULLABLE, claimed_out_at NULLABLE, reason,
 *   status, reviewed_by, reviewed_at, review_note, created_at). DB check: at
 *   least one of claimed_in_at / claimed_out_at is not null. On approval the
 *   APP inserts the punch rows and writes correction-ledger entries into
 *   hr_punch_corrections (see decideMissedPunchReport).
 * - hr_punch_rules(agency_id PK, rounding_minutes ∈ {0,5,10,15},
 *   rounding_applies ∈ {'payroll','display_and_payroll'}, grace_minutes,
 *   auto_clockout_buffer_minutes, auto_approval_score_threshold,
 *   updated_by, updated_at). RLS: read hub.access, write hub.manage_pay_settings.
 * - hr_punches gains: service_type, individual_id, verification_method NOT
 *   NULL DEFAULT 'web' CHECK (web|mobile|kiosk_pin|qr|nfc) — NO photo
 *   method —, offline, remote, rounded_punched_at, attestation jsonb,
 *   transfer_group, auto_clockout, exception_flags; kind widened to
 *   in/out/break_in/break_out/transfer. There is no photo_data_url column:
 *   photo capture was cut from the kiosk path entirely.
 *
 * D59 (migration 20261217233000_d59_no_break_punches): there are no breaks.
 * break_in / break_out stay in the kind CHECK so historical rows remain
 * valid and readable, but trigger hr_punches_0_no_new_break refuses a NEW
 * break punch (or turning a punch into one) from every writer, and
 * submit_kiosk_punch accepts in / out / transfer only. A historical break
 * may still have its time corrected with its kind unchanged.
 *
 * T262 (migration 20261213200000_kiosk_derived_credential): the kiosk
 * credential is DERIVED — employee number (T261) + the last 4 of the SSN
 * (T263's completed cover sheet, or HR's entry on the staff record). RPC
 * verify_kiosk_credential(p_token, p_employee_number, p_ssn_last4) RETURNS
 * jsonb {ok, reason?, staff_id?, display_name?, photo_url?, pass?,
 * pass_expires_at?, attempts_left?, locked_until?} — NO site fields and
 * never the last 4. reason: bad_token | bad_credential (unknown number and
 * wrong last 4 alike) | credential_missing | locked. Lockout: 5 failures in
 * a row lock the number attempted for 15 minutes; success clears; the count
 * restarts after the window. verify_kiosk_pin no longer exists.
 *
 * resolveKioskToken calls the companion definer RPC
 * public.resolve_kiosk_token(p_token text) (migration
 * 20260916140001_hr_kiosk_token_resolve, granted to anon + authenticated
 * like verify_kiosk_credential). The raw token is hashed INSIDE the function; the
 * response carries only {ok, site_id, site_name, agency_id} — never hashes,
 * never staff data. Only active, non-revoked tokens resolve; anything else
 * returns {ok:false} and the store throws "Invalid kiosk token.". Because the
 * RPC is granted to anon, a kiosk device can resolve/brand itself before any
 * staff member clocks in, without any table reads.
 *
 * RLS / permission gates (Worker 1; the store does not gate, Worker 4's HR UI
 * does): kiosk token admin writes need hub.manage_schedule (NOT
 * hub.manage_staffing); clock sign-in admin (SSN last 4) needs the HR seat
 * (clock_sign_in_manage: HR / administrator holding members.invite);
 * missed-punch decisions need hub.review_timecards.
 *
 * Punch submission: kiosk devices are unauthenticated, so punches go through
 * the SECURITY DEFINER RPC public.submit_kiosk_punch (migration
 * 20260916140001_hr_kiosk_token_resolve) — NEVER a direct insert. The RPC
 * hashes the token server-side, requires an active token AND the clock pass
 * from verify_kiosk_credential (the staff member comes from the pass; the
 * punch time must sit inside the sign-in window), stamps
 * verification_method='kiosk_pin' (no client method is accepted), and the
 * stamp_punch_remote trigger derives remote=false. The store's
 * submitKioskPunch(token, input) takes the raw token + punch fields and
 * returns the punch row.
 *
 * Remote punching (personal device): staff clocking in/out from the hub
 * Time Clock need an individual hub.remote_punch grant
 * (hr_staff_permission_grants, Worker 1's migration). The store surfaces
 * hasRemotePunch / grantRemotePunch / revokeRemotePunch /
 * listRemotePunchGrants on both impls; local clockIn/clockOut REQUIRE the
 * grant, and the Supabase impl pre-checks it for a friendly message (the
 * hr_punches_insert_remote RLS policy is the real server-side gate).
 */

/**
 * Punch fields for submitKioskPunch(token, input). The raw kiosk token (not
 * the input) determines the site; verification_method is stamped
 * server-side as 'kiosk_pin' — the input carries NO method and NO photo
 * (photo capture was cut from the kiosk path entirely).
 */
/**
 * Punch kinds the manager add/edit RPCs accept. D59: only "in" / "out" may be
 * ADDED or set; "break_in" / "break_out" are accepted only when editing the
 * time of a historical break punch whose kind stays the same.
 */
export type ManagerPunchKind = "in" | "out" | "break_in" | "break_out";

/** D59: mirrors hr_punches_0_no_new_break / submit_kiosk_punch, word for word. */
export const NO_BREAK_PUNCH_MESSAGE = "There are no break punches. Clock in, clock out, or transfer instead.";

/** A break kind — historical only (D59): readable, never newly written. */
export function isBreakPunchKind(kind: string | null | undefined): kind is "break_in" | "break_out" {
  return kind === "break_in" || kind === "break_out";
}

export interface ManagerPunchInput {
  staffId: string;
  kind: ManagerPunchKind;
  /** ISO instant of the punch. */
  punchedAt: string;
  reason: string;
  siteId?: string | null;
}

const MANAGER_PUNCH_KINDS: ReadonlySet<string> = new Set(["in", "out", "break_in", "break_out"]);

/**
 * Same checks as private.assert_manager_punch_input plus the D59 rule
 * (hr_punches_0_no_new_break), before the round trip. existingKind is the
 * punch's current kind when editing: a break kind passes only when it is
 * unchanged (correcting a historical break's time).
 */
export function validateManagerPunch(
  input: {
    kind: string;
    punchedAt: string;
    reason: string;
  },
  existingKind?: string | null,
): void {
  if (!MANAGER_PUNCH_KINDS.has(input.kind)) {
    throw new Error("Pick clock in or clock out.");
  }
  if (isBreakPunchKind(input.kind) && input.kind !== existingKind) {
    throw new Error(NO_BREAK_PUNCH_MESSAGE);
  }
  const at = Date.parse(input.punchedAt);
  if (!input.punchedAt || Number.isNaN(at)) throw new Error("Pick the punch time.");
  if (at > Date.now() + 60_000) throw new Error("A punch cannot be in the future.");
  if (!input.reason?.trim()) throw new Error("Add a reason.");
}

export interface KioskPunchInput {
  staffId: string;
  /**
   * T262: the clock pass from verifyKioskCredential. The server takes the
   * staff member from the pass (staffId above is only for the local
   * guards), and refuses any kiosk punch without a valid one.
   */
  pass: string;
  kind: HrPunch["kind"];
  /** ISO timestamp of the punch (may be backdated for offline sync). */
  punchedAt: string;
  serviceType?: string | null;
  individualId?: string | null;
  /** True when the punch was captured offline and synced later. */
  offline: boolean;
  /**
   * Written to hr_punches.attestation (jsonb); surfaced on HrPunch.attestation.
   */
  attestation?: string | Record<string, unknown> | null;
  note?: string | null;
  shiftId?: string | null;
}

/**
 * One active hub.remote_punch grant (Worker 1's hr_staff_permission_grants).
 * employeeIdNumber comes from the staffer's clock credential when one exists
 * (null otherwise) so HR lists can show the familiar ID number.
 */
export interface RemotePunchGrant {
  staffId: string;
  grantedBy: string | null;
  grantedAt: string;
  employeeIdNumber: string | null;
}

/**
 * The exact argument object sent to the public.submit_kiosk_punch RPC.
 * Exported for unit tests: the RPC contract (argument names, server-stamped
 * verification_method='kiosk_pin') is pinned here, not in the impl.
 */
/** Clock-in facts the kiosk already showed the staff member. The agency comes from the token. */
export interface KioskLateClockInInput {
  agencyId: string;
  staffId: string;
  siteId: string | null;
  scheduledStart: string;
  punchedAt: string;
  sourceKey: string;
}

export function buildSubmitKioskPunchParams(
  token: string,
  input: KioskPunchInput,
): Record<string, unknown> {
  return {
    p_token: token,
    p_pass: input.pass,
    p_kind: input.kind,
    p_punched_at: input.punchedAt,
    p_service_type:
      input.serviceType?.trim() ? input.serviceType.trim() : null,
    p_individual_id: input.individualId ?? null,
    p_attestation: input.attestation ?? null,
    p_note: input.note?.trim() ? input.note.trim() : null,
    p_shift_id: input.shiftId ?? null,
    p_offline: input.offline,
  };
}

export interface KioskSite {
  siteId: string;
  siteName: string;
  agencyId: string;
}

export interface MissedPunchReportInput {
  staffId: string;
  siteId?: string | null;
  /** YYYY-MM-DD work date. */
  workDate: string;
  claimedInAt?: string | null;
  claimedOutAt?: string | null;
  reason: string;
}

export interface KioskShiftSuggestion {
  shiftLabel: string;
  serviceType: string | null;
  individualId: string | null;
  individualName: string | null;
  /** Scheduled start, when the house has a shift or staffing window today. */
  startsAt?: string | null;
}

/**
 * Test-only seed for the local impl: a known-good token plus one staff
 * member's derived credential (T262: employee number + SSN last 4). Never
 * pass this in production — createHrStore's kioskTestSeed exists so tests
 * get a working local kiosk flow without touching the network.
 */
export interface KioskTestSeed {
  rawToken: string;
  siteId: string;
  siteName: string;
  staffId: string;
  displayName: string;
  employeeNumber: number;
  /** Omit to seed a staff member whose record is missing the last 4. */
  ssnLast4?: string;
}

export interface HrStore {
  /* Shifts */
  /**
   * Shifts that START in [fromIso, toIso], so a day's list holds the overnight
   * that begins that night. For what is still running from the night before,
   * ask from a day earlier.
   */
  listShifts(fromIso: string, toIso: string, siteId?: string): Promise<HrShift[]>;
  /** T807: these shifts whatever their date; ones the viewer cannot see are left out. */
  listShiftsById?(ids: string[]): Promise<HrShift[]>;
  /** T645: whether the agency has any shift that is not cancelled. */
  hasAnyShift(): Promise<boolean>;
  createShift(input: HrShiftInput): Promise<HrShift>;
  updateShift(id: string, patch: Partial<HrShiftInput>): Promise<HrShift>;
  deleteShift(id: string): Promise<void>;
  /**
   * D72/T604: the assigned staff member confirms they have seen this
   * version of their shift ("Got it"). Only the person on the shift may.
   */
  acknowledgeShift?(id: string): Promise<HrShift>;
  /**
   * T604: names for the houses on the caller's own shifts, including a
   * house the caller cannot otherwise read (a shift at another home).
   */
  shiftSiteNames?(siteIds: string[]): Promise<Map<string, string>>;
  /* Time clock */
  listPunches(staffId: string, fromIso: string, toIso: string): Promise<HrPunch[]>;
  /**
   * D71: location is the fix read at the punch moment (preparePunchLocation).
   * The hosted database decides with it (private.enforce_punch_geofence);
   * the local store mirrors that decision against location.houses.
   */
  clockIn(note?: string, location?: PunchLocationInput): Promise<HrPunch>;
  clockOut(note?: string, location?: PunchLocationInput): Promise<HrPunch>;
  /* Punch corrections */
  listPunchCorrections(scope: { staffId?: string }): Promise<HrPunchCorrection[]>;
  requestPunchCorrection(
    punchId: string,
    req: { requestedKind: HrPunchCorrection["requestedKind"]; requestedAt: string; reason: string },
  ): Promise<HrPunchCorrection>;
  /** A record that a reviewer looked; the punch does not change. */
  approvePunchAsIs(punchId: string, reason: string): Promise<HrPunchCorrection>;
  /**
   * Manager add-punch (H-C1): records a punch for a staff member, stamped
   * with who added it and when, plus an approved correction-ledger entry.
   * Nobody adds their own time; locked or approved time is refused.
   */
  addPunchForStaff(input: ManagerPunchInput): Promise<HrPunch>;
  /**
   * Manager punch edit (H-C1): changes a punch's kind/time, stamps who
   * changed it and when, and keeps the original in the correction ledger.
   */
  editPunch(
    punchId: string,
    change: { kind: ManagerPunchKind; punchedAt: string; reason: string },
  ): Promise<HrPunch>;
  decidePunchCorrection(
    id: string,
    approve: boolean,
    reviewNote?: string,
  ): Promise<HrPunchCorrection>;
  /* Pay periods + timecard approvals */
  listPayPeriods(): Promise<HrPayPeriod[]>;
  /** T639: an optional pay date (on or after the period's last day, within 31 days). */
  createPayPeriod(startsOn: string, endsOn: string, payDate?: string | null): Promise<HrPayPeriod>;
  /**
   * T638: lock / export are refused while the period has unfinished items
   * (checkPayPeriodClose) unless `close.overrideReason` says why; the reason
   * and the items are stored and logged.
   */
  lockPayPeriod(id: string, close?: PayPeriodCloseInput): Promise<HrPayPeriod>;
  markPayPeriodExported(id: string, close?: PayPeriodCloseInput): Promise<HrPayPeriod>;
  /**
   * T638: what is still unfinished before a lock or export, in plain words
   * (public.pay_period_close_check). `labels` names people and houses for
   * the local store; the hosted store reads names server-side.
   */
  checkPayPeriodClose?(
    periodId: string,
    stage: PayrollCloseStage,
    labels?: PayrollLabels,
  ): Promise<PayrollBlocker[]>;
  /**
   * T638: the reasons behind each period's current lock or export, when it
   * went ahead past unfinished items. Empty for someone who may not lock,
   * export or approve payroll.
   */
  listPayPeriodCloseOverrides?(): Promise<HrPayPeriodCloseOverride[]>;
  /**
   * D64 / T443: reopen a locked or exported period. The reason is required
   * (the database refuses a reopen without one) and is written to the
   * Activity log with the actor. Needs payroll.reopen_period.
   */
  reopenPayPeriod(id: string, reason: string): Promise<HrPayPeriod>;
  getTimecardApproval(periodId: string, staffId: string): Promise<HrTimecardApproval | null>;
  /** Every visible timecard approval row in one pay period (Payroll tab). */
  listTimecardApprovals(periodId: string): Promise<HrTimecardApproval[]>;
  /**
   * T457: approved timecards whose time is also approved in an overlapping
   * pay period (approvals recorded before the guard). Read-only: nothing is
   * rewritten. Optional so older test doubles still type-check.
   */
  listTimecardDoubleApprovals?(): Promise<HrTimecardDoubleApproval[]>;
  /**
   * T108/T109: one timecard's append-only decision history (submitted /
   * approved / changes requested, each with actor, time and note), oldest
   * first. Scoped to exactly one pay period + person.
   */
  listTimecardEvents(periodId: string, staffId: string): Promise<HrTimecardEvent[]>;
  /**
   * Submit one's own timecard. T136: on an approved timecard that changed
   * since approval, this RE-SUBMITS the changes for re-approval.
   */
  submitTimecard(periodId: string): Promise<HrTimecardApproval>;
  /**
   * Decide a timecard. Approving records what was reviewed (`review`: the
   * punch ids shown and the totals computed from them) — required to
   * approve. T136: on a re-submitted approved timecard, "approved"
   * re-approves the changes and "changes_requested" returns them (a note
   * is then required); the approved record is untouched until re-approval.
   */
  decideTimecard(
    periodId: string,
    staffId: string,
    status: "approved" | "changes_requested",
    note?: string,
    review?: TimecardReview,
    /**
     * Time exception system: approving a timecard while critical exceptions
     * are still pending needs an explicit override note. The database
     * refuses the approval without one (private.gate_timecard_exceptions)
     * and logs the note to Activity with the approver.
     */
    opts?: { exceptionOverrideNote?: string | null },
  ): Promise<HrTimecardApproval>;
  /*
   * Time exception system (20261218213000). Optional on the interface so the
   * many partial test doubles keep compiling; both real stores implement
   * them. listTimeExceptions returns every exception in the Central
   * work-date window [from, to] that the viewer's scope covers (house
   * assignment scope — the roster rule), with status and history.
   * acknowledgeTimeException records a note against one pending exception
   * (never your own; a reported missed punch is decided, not acknowledged).
   */
  listTimeExceptions?(range: { from: string; to: string }): Promise<TimeException[]>;
  acknowledgeTimeException?(exceptionKey: string, note: string): Promise<TimeExceptionAck>;
  /* HR documents */
  listDocuments(): Promise<HrDocument[]>;
  createDocument(input: HrDocumentInput): Promise<HrDocument>;
  updateDocument(id: string, patch: Partial<HrDocumentInput>): Promise<HrDocument>;
  acknowledgeDocument(docId: string, signatureName: string): Promise<HrDocumentAck>;
  listDocumentAcks(docId?: string): Promise<HrDocumentAck[]>;
  /* Time off */
  listTimeOffRequests(scope: { staffId?: string }): Promise<HrTimeOffRequest[]>;
  createTimeOffRequest(input: HrTimeOffRequestInput): Promise<HrTimeOffRequest>;
  decideTimeOffRequest(id: string, approve: boolean, note?: string): Promise<HrTimeOffRequest>;
  /** Owner cancels a pending request; a manager cancels pending, or an
   * approved one before it starts (reason required) — restoring the ledger. */
  cancelTimeOffRequest(id: string, opts?: { reason?: string }): Promise<HrTimeOffRequest>;
  /** Append-only status history for one request, oldest first. */
  listTimeOffEvents(requestId: string): Promise<HrTimeOffEvent[]>;
  /* Readiness requirements */
  listReadinessRequirements(): Promise<HrReadinessRequirement[]>;
  saveReadinessRequirement(input: HrReadinessRequirementInput): Promise<HrReadinessRequirement>;
  /* Compliance evidence for the "My Compliance" tab */
  getComplianceEvidence(staffId: string): Promise<ComplianceEvidence>;
  /* Staffing patterns (recurring weekly assignments) */
  listStaffingPatterns(scope: { staffId?: string }): Promise<HrStaffingPattern[]>;
  createStaffingPattern(input: HrStaffingPatternInput): Promise<HrStaffingPattern>;
  updateStaffingPattern(
    id: string,
    patch: Partial<HrStaffingPatternInput>,
  ): Promise<HrStaffingPattern>;
  setStaffingPatternActive(id: string, active: boolean): Promise<void>;
  /* PTO accrual policies (HR-PHASE2) */
  listAccrualPolicies(): Promise<HrAccrualPolicy[]>;
  createAccrualPolicy(input: AccrualPolicyInput): Promise<HrAccrualPolicy>;
  updateAccrualPolicy(
    id: string,
    patch: Partial<AccrualPolicyInput>,
  ): Promise<HrAccrualPolicy>;
  setAccrualPolicyActive(id: string, active: boolean): Promise<HrAccrualPolicy>;
  /* Leave ledger (HR-PHASE2) */
  listLedgerEntries(
    staffId: string,
    opts?: { leaveType?: LeaveType },
  ): Promise<HrAccrualLedgerEntry[]>;
  postLedgerEntry(input: LedgerEntryInput): Promise<HrAccrualLedgerEntry>;
  /**
   * H-04: correct a mistaken entry by posting its REVERSING entry (linked
   * to the original, the poster as actor, now as timestamp, `reason` as
   * its note). The original is never edited or deleted. Refused when the
   * entry is itself a reversal, is already reversed, or no reason is given.
   */
  reverseLedgerEntry(entryId: string, reason: string): Promise<HrAccrualLedgerEntry>;
  /** Who carries what into the new leave year. Reads only. */
  previewLeaveCarryover(basis: CarryoverBasis, year: number): Promise<LeaveCarryoverPreview>;
  /** Posts it: once per year, and only what the fingerprinted preview showed. */
  runLeaveCarryover(basis: CarryoverBasis, year: number, fingerprint: string): Promise<LeaveCarryoverRun>;
  /* Overtime rules (HR-PHASE2) */
  getOvertimeRules(): Promise<HrOvertimeRules>;
  saveOvertimeRules(input: OvertimeRulesInput): Promise<HrOvertimeRules>;
  /*
   * D53: per-site pay rates (hr_staff_site_pay_rates). One rate per staff
   * member per site; an input for the payroll export only. Writes need
   * hub.manage_pay_settings (RLS); each set/change/removal is written to
   * the Activity log by the server (payroll.pay_rate_*). The rate is an
   * exact decimal string — normalizePayRate validates and canonicalizes.
   */
  listSitePayRates(): Promise<HrStaffSitePayRate[]>;
  setSitePayRate(staffId: string, siteId: string, hourlyRate: string): Promise<HrStaffSitePayRate>;
  removeSitePayRate(staffId: string, siteId: string): Promise<void>;
  /*
   * T261: payroll employee numbers (hr_staff_employee_numbers). The
   * database assigns one when a membership is created; numbers are 100+,
   * unique within the agency and never reused. setEmployeeNumber needs
   * hub.manage_pay_settings (enforced by the set_staff_employee_number
   * RPC) and the server logs the change to Activity. ensureEmployeeNumbers
   * is the payroll export's safety net: anyone listed without a number is
   * given the next one by the server (persisted + logged) and every listed
   * number is returned. Errors are always human sentences.
   */
  listEmployeeNumbers(): Promise<HrStaffEmployeeNumber[]>;
  setEmployeeNumber(staffId: string, employeeNumber: string | number): Promise<HrStaffEmployeeNumber>;
  ensureEmployeeNumbers(
    staffIds: string[],
  ): Promise<Pick<HrStaffEmployeeNumber, "staffId" | "employeeNumber">[]>;
  /* Shift swaps (HR-PHASE2) */
  listShiftSwaps(scope?: {
    staffId?: string;
    status?: ShiftSwapStatus;
  }): Promise<HrShiftSwap[]>;
  createShiftSwap(input: ShiftSwapInput): Promise<HrShiftSwap>;
  claimShiftSwap(
    id: string,
    claimerId: string,
    counterOfferShiftId?: string,
  ): Promise<HrShiftSwap>;
  decideShiftSwap(
    id: string,
    approve: boolean,
    decidedBy: string,
    note?: string,
  ): Promise<HrShiftSwap>;
  cancelShiftSwap(id: string): Promise<HrShiftSwap>;
  /* Kiosk time clock (Worker 3) — entity types are Worker 1's hr.ts types */
  /**
   * T262: kiosk sign-in with the DERIVED credential — employee number
   * (T261) + the last 4 of the SSN — checked server-side by the
   * verify_kiosk_credential RPC. Never compares locally; the answer never
   * carries the last 4. Success returns a clock pass for submitKioskPunch.
   */
  verifyKioskCredential(
    rawToken: string,
    employeeNumber: string,
    ssnLast4: string,
  ): Promise<KioskVerifyResult>;
  resolveKioskToken(rawToken: string): Promise<KioskSite>;
  /**
   * Submit a punch from a kiosk device via the submit_kiosk_punch definer
   * RPC — never a direct insert. The token is hashed server-side and must
   * belong to an active token; verification_method is stamped 'kiosk_pin'
   * and remote derives false. Throws "Invalid kiosk token." otherwise.
   */
  submitKioskPunch(token: string, input: KioskPunchInput): Promise<HrPunch>;
  /**
   * A2: the signed-in person's clock state as the server holds it, via the
   * pass-gated definer RPC kiosk_punch_state (sessionless-safe — a kiosk
   * cannot read hr_punches directly). The staff member comes from the clock
   * pass. Throws when the token or pass is not valid.
   */
  kioskPunchState(token: string, pass: string): Promise<KioskPunchState>;
  /**
   * Record a lateness point for a kiosk clock-in that is already stored.
   * The hosted path has no signed-in session, so the database checks the
   * kiosk token and the punch itself. Returns false when the clock-in is
   * inside the saved minutes or the point was already recorded.
   */
  noteKioskLateClockIn(
    token: string,
    input: KioskLateClockInInput,
  ): Promise<boolean>;
  suggestKioskShift(
    staffId: string,
    siteId: string,
  ): Promise<KioskShiftSuggestion | null>;
  /* hub.remote_punch per-staff grants (personal-device punching) */
  /** True when the staffer holds an active hub.remote_punch grant. */
  hasRemotePunch(staffId: string): Promise<boolean>;
  /**
   * Grant hub.remote_punch to a staffer. grantedBy defaults to the current
   * user. Idempotent: an existing active grant is returned as-is.
   */
  grantRemotePunch(
    staffId: string,
    grantedBy?: string,
  ): Promise<RemotePunchGrant>;
  /** Soft-revoke: sets revoked_at, never deletes the row. */
  revokeRemotePunch(staffId: string): Promise<void>;
  /** Active grants for this agency, newest first. */
  listRemotePunchGrants(): Promise<RemotePunchGrant[]>;
  /* Kiosk token admin (HR UI, writes gated on hub.manage_schedule) */
  listKioskTokens(siteId?: string): Promise<HrKioskToken[]>;
  generateKioskToken(
    siteId: string,
    label: string,
  ): Promise<{ token: HrKioskToken; rawToken: string }>;
  revokeKioskToken(id: string): Promise<void>;
  rotateKioskToken(
    id: string,
  ): Promise<{ token: HrKioskToken; rawToken: string }>;
  /*
   * T262 clock sign-in admin (HR seat only: HR / administrator with
   * members.invite, the same seat that sees T263's masked SSN — enforced by
   * the clock_sign_in_manage RPC). There is no PIN to issue or reset: the
   * credential is derived. HR sees where each person's last 4 comes from
   * (or that it is missing), adds or corrects it, and can clear a lockout.
   * The digits never come back from any of these.
   */
  listClockSignIn(): Promise<ClockSignInStatus[]>;
  setClockSsnLast4(staffId: string, last4: string): Promise<ClockSignInStatus>;
  clearClockSsnLast4(staffId: string): Promise<ClockSignInStatus>;
  unlockClockSignIn(staffId: string): Promise<ClockSignInStatus>;
  /* Open sessions, missed punches, punch rules */
  listOpenPunches(siteId: string): Promise<HrPunch[]>;
  listMissedPunchReports(scope?: {
    staffId?: string;
    siteId?: string;
    status?: HrMissedPunchReport["status"];
  }): Promise<HrMissedPunchReport[]>;
  reportMissedPunch(
    input: MissedPunchReportInput,
  ): Promise<HrMissedPunchReport>;
  decideMissedPunchReport(
    id: string,
    approve: boolean,
    note?: string,
  ): Promise<HrMissedPunchReport>;
  getPunchRules(): Promise<HrPunchRules>;
  savePunchRules(
    patch: Partial<
      Pick<
        HrPunchRules,
        | "roundingMinutes"
        | "roundingApplies"
        | "graceMinutes"
        | "autoClockoutBufferMinutes"
        | "autoApprovalScoreThreshold"
      >
    >,
  ): Promise<HrPunchRules>;
  /* New Hire Binder (2026-10-30) */
  /** The agency's binder template; the seeded default when none is saved. */
  getBinderTemplate(): Promise<BinderTemplate>;
  /** The full template library (build 2): the agency default plus the
   *  role presets, with any saved edits merged over the starters. */
  listBinderTemplates(): Promise<BinderTemplateLibrary>;
  /** Save an edited template ("default" or a preset key). Edits apply
   *  to future binder snapshots only — issued binders never change. */
  saveBinderTemplate(templateId: string, template: BinderTemplate): Promise<void>;
  /** A staff member's binder, created on first read by snapshotting the
   *  template for their role (preset when one exists, else the agency
   *  default). Existing binders return their own snapshot untouched. */
  getBinder(staffId: string, roleKey?: string): Promise<StaffBinder>;
  /** Read-only binder lookup for the readiness engine (HR P0, 2026-12-05):
   *  the issued binder when one exists, otherwise the UNSAVED snapshot
   *  this staff member's role would receive (id ""). Never writes, so any
   *  viewer can compute a verdict without opening a binder as a side
   *  effect. */
  peekBinder(staffId: string, roleKey?: string): Promise<StaffBinder>;
  /** Every issued binder in the agency (no creation on read). The Binder
   *  Board pools its headline totals over this population so the totals
   *  describe the agency, not whichever staff list the current viewer's
   *  hub happened to pass in. */
  listBinders(): Promise<StaffBinder[]>;
  /** Wallet documents filed against a staff member's binder. */
  listBinderDocuments(staffId: string): Promise<BinderDocument[]>;
  /**
   * T263: the applicant cover sheet the binder's background-authorization
   * item resolves to (null when none followed the staff member from their
   * candidate record). Hosted-only; the local demo has no cover sheets.
   */
  getBackgroundAuthorization?(staffId: string): Promise<BackgroundAuthorizationRecord | null>;
  /** T779: HR's in-app requests to this person, for identity items. */
  listBinderRequests(staffId: string): Promise<BinderRequest[]>;
  /** Ask this person, in the app, for one identity item. */
  requestBinderDocument(staffId: string, itemKey: string): Promise<void>;
  cancelBinderRequest(requestId: string): Promise<void>;
  /** Upload (or replace) the wallet file for one document item. A fresh
   *  upload always lands as "on_file" awaiting verification. */
  uploadBinderDocument(input: BinderDocumentUploadInput): Promise<BinderDocument>;
  /** HR verification: stamps the verifier + time. */
  verifyBinderDocument(documentId: string, verifierName: string): Promise<BinderDocument>;
  /** HR sends a document back with a note; the file must be re-uploaded. */
  returnBinderDocument(documentId: string, note: string): Promise<BinderDocument>;
  /** Save (or clear, with null) the "obtained on" date of a wallet file
   *  already on file — the date is persisted on its own, not only as part
   *  of an upload (BINDER-INTEGRITY item 1). */
  setBinderDocumentObtainedOn(
    documentId: string,
    obtainedOn: string | null,
  ): Promise<BinderDocument>;
  /** A viewable URL for a wallet file (signed URL hosted; data URL local).
   *  DOC-LINK-1: hosted signed URLs live at most
   *  DOCUMENT_SIGNED_URL_SECONDS, and identity-class documents never get
   *  one — this returns null for them; use getBinderDocumentFile. */
  getBinderDocumentFileUrl(documentId: string): Promise<string | null>;
  /** The wallet file itself, fetched through an authenticated route.
   *  This is the only way identity-class documents (SS card, driver's
   *  license, I-9-class) are served hosted: the binder-document-download
   *  edge function verifies the caller's session and binder read access
   *  before streaming, so nothing forwardable is ever minted. */
  getBinderDocumentFile(
    documentId: string,
  ): Promise<{ name: string; blob: Blob } | null>;
  getEmergencyContact(staffId: string): Promise<StaffEmergencyContact | null>;
  saveEmergencyContact(
    staffId: string,
    input: EmergencyContactInput,
  ): Promise<StaffEmergencyContact>;
  /* Performance records (New Hire Binder build 3, 2026-10-30): append-
   * only reviews + corrective actions in the employee file. Visibility
   * and filing gates live in the UI (performanceRecords.ts) and, hosted,
   * in RLS — the store enforces the state machine: content is frozen at
   * filing; only the acknowledgment, the one response note, and the
   * outcome move afterwards. */
  /** A staff member's performance reviews, newest first. */
  listPerformanceReviews(staffId: string): Promise<PerformanceReview[]>;
  /** File a review. The reviewer is the signed-in user. */
  filePerformanceReview(input: PerformanceReviewInput): Promise<PerformanceReview>;
  /** The subject acknowledges with a typed signature. */
  acknowledgePerformanceReview(
    reviewId: string,
    signatureName: string,
  ): Promise<PerformanceReview>;
  /** The subject's one response note, appended after acknowledging. */
  addPerformanceReviewResponse(
    reviewId: string,
    note: string,
  ): Promise<PerformanceReview>;
  /** A staff member's corrective actions, newest first. */
  listStaffCorrectiveActions(staffId: string): Promise<StaffCorrectiveAction[]>;
  /** File a corrective action. The issuer is the signed-in user. */
  fileStaffCorrectiveAction(
    input: StaffCorrectiveActionInput,
  ): Promise<StaffCorrectiveAction>;
  /** The subject signs, or declines to sign before a named witness. */
  acknowledgeStaffCorrectiveAction(
    actionId: string,
    ack: CorrectiveActionAckInput,
  ): Promise<StaffCorrectiveAction>;
  /** Move the outcome (issuer or HR), with a dated note. */
  setStaffCorrectiveActionOutcome(
    actionId: string,
    outcome: CorrectiveActionOutcome,
    note: string,
    actorName: string,
  ): Promise<StaffCorrectiveAction>;
}

/* ------------------------------ helpers -------------------------------- */

function newId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `hr-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
}

/** Read a wallet file into a data URL for the local store; null when the
 *  runtime cannot (metadata still records — the demo seed does the same). */
async function fileToDataUrl(file: File): Promise<string | null> {
  try {
    const buf = await file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let binary = "";
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return `data:${file.type || "application/octet-stream"};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

function nowIso(): string {
  return new Date().toISOString();
}

/** A wallet file's "obtained on" date: a calendar day (YYYY-MM-DD) or
 *  null to clear it. Anything else is refused rather than stored. */
function normalizeObtainedOn(value: string | null | undefined): string | null {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed) || Number.isNaN(Date.parse(`${trimmed}T00:00:00Z`))) {
    throw new Error("Enter the obtained date as a calendar date.");
  }
  return trimmed;
}

function todayStamp(d = new Date()): string {
  // The agency day (America/Chicago), never the device-local day.
  return centralTodayIso(d);
}

/* ------------------------- Supabase implementation ---------------------- */

type ShiftPlacement = Pick<HrShift, "staffId" | "siteId" | "startsAt" | "endsAt" | "status">;

/** Instants, not strings: the database and the form spell one time differently ("+00:00", ".000Z"). */
function shiftMoved(after: ShiftPlacement, before: ShiftPlacement): boolean {
  return (
    after.staffId !== before.staffId ||
    after.siteId !== before.siteId ||
    Date.parse(after.startsAt) !== Date.parse(before.startsAt) ||
    Date.parse(after.endsAt) !== Date.parse(before.endsAt)
  );
}

/**
 * The reason a write to a past shift must carry (mirrors the hr_shifts
 * trigger): null when the write is not a correction, and an error when it is
 * one with nothing written. `before` is null for a new shift.
 */
function correctionFor(
  after: ShiftPlacement,
  before: ShiftPlacement | null,
  written: string | null | undefined,
): string | null {
  const corrects = before
    ? (shiftHasEnded(before.endsAt) || shiftHasEnded(after.endsAt)) &&
      (shiftMoved(after, before) || after.status !== before.status)
    : shiftHasEnded(after.endsAt) && after.staffId !== null && after.status !== "cancelled";
  if (!corrects) return null;
  const reason = written?.trim();
  if (!reason) throw new PastShiftError();
  return reason;
}

/** The stamp tells the trigger the reason is new, even when the words repeat. */
function correctionColumns(reason: string) {
  return { correction_reason: reason, correction_reason_at: new Date().toISOString() };
}

/** Sent only when something was written; the stamp marks it as given now, even when the words repeat. */
function timeOffColumns(written: string | null | undefined) {
  const reason = written?.trim();
  return reason ? { time_off_reason: reason, time_off_reason_at: new Date().toISOString() } : {};
}

/**
 * The reason a shift keeps for working approved time off (mirrors the
 * hr_shifts time-off triggers): what was just written, or what was already
 * recorded for the same person and time. Refuses the write when the shift
 * touches approved time off and there is none. `before` is null for a new shift.
 */
function timeOffReasonFor(
  after: ShiftPlacement,
  before: (ShiftPlacement & Pick<HrShift, "timeOffReason">) | null,
  written: string | null | undefined,
  timeOff: readonly TimeOffSpan[],
): string | null {
  const samePersonAndTime = before && !shiftMoved(after, { ...before, siteId: after.siteId });
  const reason = written?.trim() || (samePersonAndTime ? before.timeOffReason : null) || null;
  const placed = !before || shiftMoved(after, before) || after.status !== before.status;
  if (
    placed && !reason && after.staffId && after.status !== "cancelled" && !shiftHasEnded(after.endsAt) &&
    approvedTimeOffDuring(timeOff, after.staffId, after)
  ) {
    throw new TimeOffConflictError();
  }
  return reason;
}

const SWAP_ONTO_TIME_OFF =
  "This swap would put someone on a shift during their approved time off. Deny it, or ask them to choose another shift.";

/** The hr_shifts trigger's own refusals, as the errors the screens know. */
function throwShiftRefusal(error: { message: string } | null): void {
  if (isPastShiftRefusal(error?.message)) throw new PastShiftError();
  if (isOverlapRefusal(error?.message)) throw new ShiftOverlapError([]);
  if (isTimeOffRefusal(error?.message)) throw new TimeOffConflictError();
}

function mapShift(r: Record<string, unknown>): HrShift {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    siteId: r.site_id == null ? null : String(r.site_id),
    staffId: r.staff_id == null ? null : String(r.staff_id),
    title: String(r.title ?? ""),
    startsAt: String(r.starts_at),
    endsAt: String(r.ends_at),
    status: (r.status as HrShift["status"]) ?? "scheduled",
    notes: r.notes == null ? null : String(r.notes),
    createdBy: String(r.created_by ?? ""),
    acknowledgedAt: r.acknowledged_at == null ? null : String(r.acknowledged_at),
    correctionReason: r.correction_reason == null ? null : String(r.correction_reason),
    timeOffReason: r.time_off_reason == null ? null : String(r.time_off_reason),
  };
}

function mapPunch(r: Record<string, unknown>): HrPunch {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    siteId: r.site_id == null ? null : String(r.site_id),
    staffId: String(r.staff_id),
    kind: r.kind as HrPunch["kind"],
    punchedAt: String(r.punched_at),
    source: String(r.source ?? "hub"),
    note: r.note == null ? null : String(r.note),
    shiftId: r.shift_id == null ? null : String(r.shift_id),
    /* Kiosk-era optional columns (Worker 1's hr.ts HrPunch). */
    serviceType: r.service_type == null ? undefined : String(r.service_type),
    individualId:
      r.individual_id == null ? undefined : String(r.individual_id),
    verificationMethod:
      r.verification_method == null
        ? undefined
        : String(r.verification_method),
    offline: r.offline == null ? undefined : Boolean(r.offline),
    /* True when punched from a personal device under a hub.remote_punch
     * grant (server-stamped: the trigger forces false for kiosk_pin). */
    remote: r.remote == null ? undefined : Boolean(r.remote),
    roundedPunchedAt:
      r.rounded_punched_at == null ? undefined : String(r.rounded_punched_at),
    createdBy: r.created_by == null ? undefined : String(r.created_by),
    editedBy: r.edited_by == null ? undefined : String(r.edited_by),
    editedAt: r.edited_at == null ? undefined : String(r.edited_at),
    /* D71 GPS clock-in (absent on older select lists). The coordinates are
     * write-only in the database and are never read into the app. */
    ...(Array.isArray(r.exception_flags) ? { exceptionFlags: (r.exception_flags as unknown[]).map(String) } : {}),
    ...(r.accuracy_m != null ? { accuracyM: Number(r.accuracy_m) } : {}),
    ...(r.distance_m != null ? { distanceM: Number(r.distance_m) } : {}),
    ...(r.geofence_site_id != null ? { geofenceSiteId: String(r.geofence_site_id) } : {}),
    ...(r.location_mock === true ? { locationMock: true } : {}),
  };
}

/**
 * D71: the location columns of a self phone / web punch insert. Only a
 * usable fix the phone reported — distance_m, geofence_site_id and the location
 * flags are the database's (the trigger overwrites anything sent).
 */
export function punchLocationColumns(location?: PunchLocationInput): Record<string, unknown> {
  const fix = location?.fix;
  if (!hasUsableFix(fix)) return {};
  return {
    punch_lat: fix.lat,
    punch_lng: fix.lng,
    accuracy_m: fix.accuracyM,
    location_mock: fix.mock === true,
  };
}

/** D71: the error a write gets when the location columns are not deployed yet. */
export function isMissingLocationColumn(error: { message?: string; code?: string } | null): boolean {
  if (!error) return false;
  const text = String(error.message ?? "");
  const namesColumn = /punch_lat|punch_lng|accuracy_m|location_mock/.test(text);
  return namesColumn && (error.code === "PGRST204" || error.code === "42703" || /column/i.test(text));
}

function mapCorrection(r: Record<string, unknown>): HrPunchCorrection {
  return {
    id: String(r.id),
    punchId: String(r.punch_id),
    staffId: String(r.staff_id),
    requestedKind: (r.requested_kind as HrPunchCorrection["requestedKind"]) ?? null,
    requestedAt: r.requested_at == null ? null : String(r.requested_at),
    reason: String(r.reason ?? ""),
    status: r.status as HrPunchCorrection["status"],
    reviewedBy: r.reviewed_by == null ? null : String(r.reviewed_by),
    reviewedAt: r.reviewed_at == null ? null : String(r.reviewed_at),
    reviewNote: r.review_note == null ? null : String(r.review_note),
  };
}

function mapPeriod(r: Record<string, unknown>): HrPayPeriod {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    startsOn: String(r.starts_on),
    endsOn: String(r.ends_on),
    status: r.status as HrPayPeriod["status"],
    lockedBy: r.locked_by == null ? null : String(r.locked_by),
    lockedAt: r.locked_at == null ? null : String(r.locked_at),
    reopenReason: r.reopen_reason == null ? null : String(r.reopen_reason),
    reopenedBy: r.reopened_by == null ? null : String(r.reopened_by),
    reopenedAt: r.reopened_at == null ? null : String(r.reopened_at),
    payDate: r.pay_date == null ? null : String(r.pay_date),
  };
}

function mapApproval(r: Record<string, unknown>): HrTimecardApproval {
  return {
    id: String(r.id),
    payPeriodId: String(r.pay_period_id),
    staffId: String(r.staff_id),
    status: r.status as HrTimecardApproval["status"],
    submittedAt: r.submitted_at == null ? null : String(r.submitted_at),
    decidedBy: r.decided_by == null ? null : String(r.decided_by),
    decidedAt: r.decided_at == null ? null : String(r.decided_at),
    note: r.note == null ? null : String(r.note),
    approvedMinutes: r.approved_minutes == null ? null : Number(r.approved_minutes),
    approvedOvertimeMinutes:
      r.approved_overtime_minutes == null ? null : Number(r.approved_overtime_minutes),
    approvedPunchIds: Array.isArray(r.approved_punch_ids) ? r.approved_punch_ids.map(String) : null,
    approvedPunches: Array.isArray(r.approved_punches)
      ? (r.approved_punches as Record<string, unknown>[]).map(
          (p): HrApprovedPunch => ({
            id: String(p.id),
            kind: p.kind as HrApprovedPunch["kind"],
            punchedAt: String(p.punched_at),
          }),
        )
      : null,
    amendmentStatus:
      r.amendment_status === "open" || r.amendment_status === "submitted" ? r.amendment_status : null,
    amendmentOpenedAt: r.amendment_opened_at == null ? null : String(r.amendment_opened_at),
    amendmentSubmittedAt: r.amendment_submitted_at == null ? null : String(r.amendment_submitted_at),
    amendmentNote: r.amendment_note == null ? null : String(r.amendment_note),
    exceptionOverrideNote:
      r.exception_override_note == null ? null : String(r.exception_override_note),
  };
}

function mapTimeExceptionAck(r: Record<string, unknown>): TimeExceptionAck {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id ?? ""),
    exceptionKey: String(r.exception_key),
    kind: (isTimeExceptionKind(r.kind) ? r.kind : "missed_out"),
    staffId: String(r.staff_id),
    siteId: r.site_id == null ? null : String(r.site_id),
    workDate: String(r.work_date ?? "").slice(0, 10),
    note: String(r.note ?? ""),
    acknowledgedBy: String(r.acknowledged_by ?? ""),
    acknowledgedByName: r.acknowledged_by_name == null ? null : String(r.acknowledged_by_name),
    acknowledgedAt: String(r.acknowledged_at ?? ""),
    resolvedAt: r.resolved_at == null ? null : String(r.resolved_at),
    resolvedBy: r.resolved_by == null ? null : String(r.resolved_by),
    resolvedByName: r.resolved_by_name == null ? null : String(r.resolved_by_name),
    resolutionNote: r.resolution_note == null ? null : String(r.resolution_note),
  };
}

function mapDerivedTimeException(r: Record<string, unknown>): DerivedTimeException | null {
  if (!isTimeExceptionKind(r.kind)) return null;
  const num = (v: unknown) => (v == null ? null : Number(v));
  const str = (v: unknown) => (v == null ? null : String(v));
  return {
    key: String(r.key),
    kind: r.kind,
    severity: r.severity === "critical" ? "critical" : "non_critical",
    staffId: String(r.staff_id),
    siteId: str(r.site_id),
    workDate: String(r.work_date ?? "").slice(0, 10),
    at: String(r.at),
    punchId: str(r.punch_id),
    reportId: str(r.report_id),
    punchAt: str(r.punch_at),
    shiftStartsAt: str(r.shift_starts_at),
    shiftEndsAt: str(r.shift_ends_at),
    workedMinutes: num(r.worked_minutes),
    scheduledMinutes: num(r.scheduled_minutes),
    // D71: on location rows only.
    ...("distance_m" in r ? { distanceM: num(r.distance_m), punchKind: str(r.punch_kind) as HrPunch["kind"] | null } : {}),
  };
}

/**
 * list_time_exceptions payload → queue rows. The RPC returns the pieces
 * (derived rows, acknowledgments, reports — each already scope-filtered) plus
 * display names; the statuses come from the one shared rule.
 */
function timeExceptionsFromPayload(
  payload: Record<string, unknown>,
  range: { from: string; to: string },
): TimeException[] {
  const list = (v: unknown) => (Array.isArray(v) ? (v as Record<string, unknown>[]) : []);
  const names = (payload.names ?? {}) as Record<string, string>;
  const siteNames = (payload.site_names ?? {}) as Record<string, string>;
  const derived = list(payload.derived)
    .map(mapDerivedTimeException)
    .filter((d): d is DerivedTimeException => d !== null);
  const acks = list(payload.acks).map(mapTimeExceptionAck);
  const reports = list(payload.reports).map(mapMissedReport);
  return buildTimeExceptions({
    derived,
    acks,
    reports,
    from: range.from,
    to: range.to,
    nameOf: (id) => (id ? names[id] ?? null : null),
  }).map((row) => ({
    ...row,
    staffName: names[row.staffId] ?? null,
    siteName: row.siteId ? siteNames[row.siteId] ?? null : null,
  }));
}

function mapDocument(r: Record<string, unknown>): HrDocument {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    title: String(r.title ?? ""),
    category: (r.category as HrDocument["category"]) ?? "notice",
    body: r.body == null ? null : String(r.body),
    fileUrl: r.file_url == null ? null : String(r.file_url),
    requiresAck: Boolean(r.requires_ack),
    active: r.active == null ? true : Boolean(r.active),
  };
}

function mapAck(r: Record<string, unknown>): HrDocumentAck {
  return {
    id: String(r.id),
    docId: String(r.doc_id),
    staffId: String(r.staff_id),
    ackedAt: String(r.acked_at),
    signatureName: String(r.signature_name ?? ""),
  };
}

/* --------------------- New Hire Binder mappers ---------------------- */

function mapBinder(r: Record<string, unknown>): StaffBinder {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    sections: (r.sections ?? []) as StaffBinder["sections"],
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapBinderRequest(r: Record<string, unknown>): BinderRequest {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    itemKey: String(r.item_key),
    requestedByName: String(r.requested_by_name ?? ""),
    requestedAt: String(r.requested_at),
    expiresAt: String(r.expires_at),
    cancelledAt: r.cancelled_at == null ? null : String(r.cancelled_at),
    answeredAt: r.answered_at == null ? null : String(r.answered_at),
  };
}

function mapBinderDocument(r: Record<string, unknown>): BinderDocument {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    binderId: String(r.binder_id),
    staffId: String(r.staff_id),
    itemKey: String(r.item_key),
    fileName: String(r.file_name ?? ""),
    fileSize: Number(r.file_size ?? 0),
    mimeType: String(r.mime_type ?? ""),
    storagePath: r.storage_path == null ? null : String(r.storage_path),
    dataUrl: null,
    obtainedOn: r.obtained_on == null ? null : String(r.obtained_on),
    status: (r.status as BinderDocument["status"]) ?? "on_file",
    uploadedBy: String(r.uploaded_by),
    uploadedByName: String(r.uploaded_by_name ?? ""),
    uploadedAt: String(r.uploaded_at),
    verifiedBy: r.verified_by == null ? null : String(r.verified_by),
    verifiedByName: r.verified_by_name == null ? null : String(r.verified_by_name),
    verifiedAt: r.verified_at == null ? null : String(r.verified_at),
    returnNote: r.return_note == null ? null : String(r.return_note),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapEmergencyContact(r: Record<string, unknown>): StaffEmergencyContact {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    contactName: String(r.contact_name ?? ""),
    relationship: String(r.relationship ?? ""),
    phone: String(r.phone ?? ""),
    alternatePhone: r.alternate_phone == null ? null : String(r.alternate_phone),
    address: r.address == null || String(r.address).trim() === "" ? null : String(r.address),
    updatedBy: String(r.updated_by),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

/* ------------------ Performance records mappers (build 3) ------------ */

function mapPerformanceReview(r: Record<string, unknown>): PerformanceReview {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    reviewDate: String(r.review_date),
    periodStart: String(r.period_start),
    periodEnd: String(r.period_end),
    reviewerId: String(r.reviewer_id),
    reviewerName: String(r.reviewer_name ?? ""),
    rating: (r.rating as PerformanceReview["rating"]) ?? "Meets expectations",
    strengths: String(r.strengths ?? ""),
    growthAreas: String(r.growth_areas ?? ""),
    goals: String(r.goals ?? ""),
    state: (r.state as PerformanceReview["state"]) ?? "filed",
    ackSignatureName:
      r.ack_signature_name == null ? null : String(r.ack_signature_name),
    ackAt: r.ack_at == null ? null : String(r.ack_at),
    responseNote: r.response_note == null ? null : String(r.response_note),
    responseAt: r.response_at == null ? null : String(r.response_at),
    supersedesId: r.supersedes_id == null ? null : String(r.supersedes_id),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapStaffCorrectiveAction(r: Record<string, unknown>): StaffCorrectiveAction {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    actionDate: String(r.action_date),
    issuerId: String(r.issuer_id),
    issuerName: String(r.issuer_name ?? ""),
    level: (r.level as StaffCorrectiveAction["level"]) ?? "Verbal warning",
    description: String(r.description ?? ""),
    expectations: String(r.expectations ?? ""),
    followUpDate: r.follow_up_date == null ? null : String(r.follow_up_date),
    ackState: (r.ack_state as StaffCorrectiveAction["ackState"]) ?? "pending",
    ackSignatureName:
      r.ack_signature_name == null ? null : String(r.ack_signature_name),
    ackAt: r.ack_at == null ? null : String(r.ack_at),
    witnessName: r.witness_name == null ? null : String(r.witness_name),
    outcome: (r.outcome as StaffCorrectiveAction["outcome"]) ?? "open",
    outcomeNote: r.outcome_note == null ? null : String(r.outcome_note),
    outcomeAt: r.outcome_at == null ? null : String(r.outcome_at),
    outcomeByName: r.outcome_by_name == null ? null : String(r.outcome_by_name),
    supersedesId: r.supersedes_id == null ? null : String(r.supersedes_id),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

/* Column names follow the hr_* snake_case convention; if the phase-2
 * migration names a column differently, the Supabase calls below fail loudly
 * and this mapping is the single place to reconcile. */

function mapAccrualPolicy(r: Record<string, unknown>): HrAccrualPolicy {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    leaveType: r.leave_type as LeaveType,
    tenureBands: (r.tenure_bands as HrAccrualPolicy["tenureBands"]) ?? [],
    carryoverCapHours: Number(r.carryover_cap_hours ?? 0),
    carryoverBasis: (r.carryover_basis as HrAccrualPolicy["carryoverBasis"]) ?? "calendar_year",
    effectiveFrom: String(r.effective_from),
    effectiveTo: r.effective_to == null ? null : String(r.effective_to),
    active: Boolean(r.active),
    createdBy: String(r.created_by ?? ""),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

function mapLedgerEntry(r: Record<string, unknown>): HrAccrualLedgerEntry {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    payPeriodId: r.pay_period_id == null ? null : String(r.pay_period_id),
    periodStart: String(r.period_start),
    leaveType: r.leave_type as LeaveType,
    accrued: Number(r.accrued ?? 0),
    used: Number(r.used ?? 0),
    adjustment: Number(r.adjustment ?? 0),
    balance: Number(r.balance ?? 0),
    note: r.note == null ? null : String(r.note),
    createdAt: String(r.created_at),
    reversesEntryId: r.reverses_entry_id == null ? null : String(r.reverses_entry_id),
    createdBy: r.created_by == null ? null : String(r.created_by),
    submissionKey: r.submission_key == null ? null : String(r.submission_key),
  };
}

/** hourly_rate is selected as ::text so the amount never becomes a JS float. */
const SITE_PAY_RATE_COLUMNS = "id, agency_id, staff_id, site_id, hourly_rate::text, updated_by, updated_at";

function mapSitePayRate(r: Record<string, unknown>): HrStaffSitePayRate {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    siteId: String(r.site_id),
    hourlyRate: String(r.hourly_rate),
    updatedBy: (r.updated_by as string | null) ?? null,
    updatedAt: String(r.updated_at),
  };
}

const EMPLOYEE_NUMBER_COLUMNS = "agency_id, staff_id, employee_number, updated_by, updated_at";

function mapEmployeeNumber(r: Record<string, unknown>): HrStaffEmployeeNumber {
  return {
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    employeeNumber: Number(r.employee_number),
    updatedBy: (r.updated_by as string | null) ?? null,
    updatedAt: String(r.updated_at ?? ""),
  };
}

function mapOvertimeRules(
  r: Record<string, unknown>,
  agencyId: string,
): HrOvertimeRules {
  return {
    agencyId,
    weeklyThresholdHours: Number(r.weekly_threshold_hours),
    dailyThresholdHours:
      r.daily_threshold_hours == null ? null : Number(r.daily_threshold_hours),
    seventhConsecutiveDay: Boolean(r.seventh_consecutive_day),
    seventhDayThresholdHours: Number(r.seventh_day_threshold_hours ?? 8),
    updatedBy: r.updated_by == null ? null : String(r.updated_by),
    updatedAt: String(r.updated_at),
  };
}

function mapShiftSwap(r: Record<string, unknown>): HrShiftSwap {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    requesterId: String(r.requester_id),
    offeredShiftId: String(r.offered_shift_id),
    requestedShiftId:
      r.requested_shift_id == null ? null : String(r.requested_shift_id),
    targetStaffId:
      r.target_staff_id == null ? null : String(r.target_staff_id),
    status: r.status as ShiftSwapStatus,
    decidedBy: r.decided_by == null ? null : String(r.decided_by),
    decidedAt: r.decided_at == null ? null : String(r.decided_at),
    decisionNote: r.decision_note == null ? null : String(r.decision_note),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    postedBy: r.posted_by == null ? null : String(r.posted_by),
    acceptedAt: r.accepted_at == null ? null : String(r.accepted_at),
  };
}

function mapTimeOffDay(r: Record<string, unknown>): HrTimeOffRequestDay {
  return { date: String(r.day_date), hours: Number(r.hours) };
}

function mapTimeOff(
  r: Record<string, unknown>,
  days: HrTimeOffRequestDay[] = [],
): HrTimeOffRequest {
  const startsOn = String(r.starts_on);
  const endsOn = String(r.ends_on);
  // Rows written before per-day hours existed carry no day rows: rebuild
  // them at the standard day so totals still reconcile.
  const dayRows =
    days.length > 0
      ? [...days].sort((a, b) => (a.date < b.date ? -1 : 1))
      : buildRequestDays(startsOn, endsOn);
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    siteId: r.site_id == null ? null : String(r.site_id),
    staffId: String(r.staff_id),
    kind: normalizeLeaveKind(r.kind),
    startsOn,
    endsOn,
    status: r.status as HrTimeOffRequest["status"],
    reason: String(r.reason ?? ""),
    days: dayRows,
    totalHours:
      r.total_hours == null ? sumRequestDayHours(dayRows) : Number(r.total_hours),
    decidedBy: r.decided_by == null ? null : String(r.decided_by),
    decidedAt: r.decided_at == null ? null : String(r.decided_at),
    decisionNote: r.decision_note == null ? null : String(r.decision_note),
    cancelledBy: r.cancelled_by == null ? null : String(r.cancelled_by),
    cancelledAt: r.cancelled_at == null ? null : String(r.cancelled_at),
    cancelReason: r.cancel_reason == null ? null : String(r.cancel_reason),
    createdAt: String(r.created_at ?? r.decided_at ?? new Date(0).toISOString()),
    updatedAt: String(r.updated_at ?? r.created_at ?? new Date(0).toISOString()),
  };
}

function mapTimecardEvent(r: Record<string, unknown>): HrTimecardEvent {
  return {
    id: String(r.id),
    approvalId: String(r.approval_id),
    payPeriodId: String(r.pay_period_id),
    staffId: String(r.staff_id),
    actorId: r.actor_id == null ? null : String(r.actor_id),
    event: r.event as HrTimecardEvent["event"],
    note: r.note == null ? null : String(r.note),
    createdAt: String(r.created_at),
    minutes: r.minutes == null ? null : Number(r.minutes),
    detail: r.detail == null ? null : String(r.detail),
  };
}

function mapTimeOffEvent(r: Record<string, unknown>): HrTimeOffEvent {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    requestId: String(r.request_id),
    actorId: String(r.actor_id),
    event: r.event as HrTimeOffEvent["event"],
    note: r.note == null ? null : String(r.note),
    createdAt: String(r.created_at),
  };
}

function mapRequirement(r: Record<string, unknown>): HrReadinessRequirement {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    key: String(r.key ?? ""),
    label: String(r.label ?? ""),
    kind: r.kind as HrReadinessRequirement["kind"],
    dueEveryDays: r.due_every_days == null ? null : Number(r.due_every_days),
    requiredRoleKeys: Array.isArray(r.required_role_keys)
      ? (r.required_role_keys as string[])
      : [],
    active: r.active == null ? true : Boolean(r.active),
    dmhRequirementId: r.dmh_requirement_id == null ? null : String(r.dmh_requirement_id),
    dmhRecordKeys: Array.isArray(r.dmh_record_keys) ? (r.dmh_record_keys as string[]) : [],
  };
}

function mapStaffingPattern(r: Record<string, unknown>): HrStaffingPattern {
  const numArray = (v: unknown): number[] =>
    Array.isArray(v) ? (v as unknown[]).map(Number).filter((n) => Number.isInteger(n)) : [];
  const strArray = (v: unknown): string[] =>
    Array.isArray(v) ? (v as unknown[]).map(String) : [];
  const windows = Array.isArray(r.windows)
    ? (r.windows as Record<string, unknown>[]).map((w) => ({
        start: String(w.start ?? ""),
        end: String(w.end ?? ""),
      }))
    : [];
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    siteId: r.site_id == null ? null : String(r.site_id),
    staffId: String(r.staff_id),
    individualId: r.individual_id == null ? null : String(r.individual_id),
    shiftLabel: r.shift_label == null ? null : String(r.shift_label),
    days: numArray(r.days),
    windows,
    weeklyHours: Number(r.weekly_hours ?? 0),
    serviceTags: strArray(r.service_tags),
    requiresIsdTraining: Boolean(r.requires_isd_training),
    onCall: Boolean(r.on_call),
    notes: r.notes == null ? null : String(r.notes),
    effectiveFrom: String(r.effective_from ?? ""),
    effectiveTo: r.effective_to == null ? null : String(r.effective_to),
    active: r.active == null ? true : Boolean(r.active),
  };
}

function throwIf(error: { message: string } | null, what: string): void {
  if (error) throw new Error(`${what}: ${error.message}`);
}

/**
 * A self punch the database refused with words written for the person
 * (P0001 — e.g. D71's "You look about 0.4 miles from Maple House. Clock in
 * when you arrive at the house.") is shown as is, with no prefix. Only
 * formatting tags in the house name are dropped (T728).
 */
export function throwPunchRefusal(error: { message: string; code?: string } | null, what: string): void {
  if (!error) return;
  if (error.code === "P0001" && error.message) throw new Error(plainText(error.message).replace(/ ([.,])/g, "$1"));
  throwIf(error, what);
}

/**
 * DOC-LINK-1: functions.invoke answers every non-2xx with a generic
 * message and keeps the server's reason on `error.context` (the F-1
 * lesson). Surface the binder-document-download function's own words
 * when it sent a JSON `{error}` body; anything else is a plain retry
 * message, so no raw backend text reaches the screen.
 */
async function binderDownloadErrorMessage(error: unknown): Promise<string> {
  const fallback = "Could not open that document. Please try again.";
  const context = (error as { context?: unknown } | null)?.context;
  if (context instanceof Response) {
    try {
      const body = (await context.clone().json()) as { error?: unknown };
      if (typeof body?.error === "string" && body.error) return body.error;
    } catch {
      // Not a JSON body — fall through to the safe message.
    }
  }
  return fallback;
}

/* ------------------------- kiosk helpers (Worker 3) ----------------------- */
/* Entity mappers target Worker 1's hr.ts types, which mirror the
 * 20260916140000_hr_kiosk_timeclock migration 1:1. */

/** T262 lockout, the existing kiosk pattern: 5 in a row lock for 15 minutes. */
const MAX_CREDENTIAL_ATTEMPTS = 5;
const CREDENTIAL_LOCKOUT_MINUTES = 15;
/** How long a clock pass covers punch times after a sign-in. */
const CLOCK_PASS_MINUTES = 15;
/** How long a queued (offline) punch may take to reach the server. */
const CLOCK_PASS_REDEEM_DAYS = 7;
const CLOCK_PASS_SKEW_MS = 2 * 60_000;

/** Same rule as private.normalize_kiosk_employee_number: digits, no leading zeros. */
export function normalizeKioskEmployeeNumber(value: string): string {
  return value.replace(/\s/g, "").replace(/^0+/, "");
}

/** Same rule as clock_sign_in_manage: exactly 4 digits, never 0000. */
export function normalizeSsnLast4(value: string): string {
  const digits = value.replace(/[\s-]/g, "");
  if (!/^\d{4}$/.test(digits) || digits === "0000") {
    throw new Error("Enter the last 4 digits of the Social Security number.");
  }
  return digits;
}

/** The HR seat for SSN-derived values (mirrors private.can_manage_candidates). */
export const CLOCK_SIGN_IN_ROLES: readonly string[] = ["hr", "administrator"];

/** sha256 hex digest of a raw kiosk token (what the server stores). */
async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** 32 random bytes as hex — the raw kiosk token, shown to the admin once. */
function randomTokenHex(bytes = 32): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function mapKioskToken(r: Record<string, unknown>): HrKioskToken {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    siteId: String(r.site_id),
    label: r.label == null ? null : String(r.label),
    active: Boolean(r.active),
    createdBy: r.created_by == null ? null : String(r.created_by),
    createdAt: String(r.created_at),
    lastUsedAt: r.last_used_at == null ? null : String(r.last_used_at),
    revokedAt: r.revoked_at == null ? null : String(r.revoked_at),
  };
}

function mapMissedReport(r: Record<string, unknown>): HrMissedPunchReport {
  return {
    id: String(r.id),
    agencyId: String(r.agency_id),
    staffId: String(r.staff_id),
    siteId: r.site_id == null ? null : String(r.site_id),
    workDate: String(r.work_date ?? ""),
    claimedInAt: r.claimed_in_at == null ? null : String(r.claimed_in_at),
    claimedOutAt:
      r.claimed_out_at == null ? null : String(r.claimed_out_at),
    reason: String(r.reason ?? ""),
    status: r.status as HrMissedPunchReport["status"],
    reviewedBy: r.reviewed_by == null ? null : String(r.reviewed_by),
    reviewedAt: r.reviewed_at == null ? null : String(r.reviewed_at),
    reviewNote: r.review_note == null ? null : String(r.review_note),
    createdAt: String(r.created_at),
  };
}

function mapPunchRules(
  r: Record<string, unknown>,
  agencyId: string,
): HrPunchRules {
  return {
    agencyId,
    roundingMinutes: Number(r.rounding_minutes ?? 0),
    roundingApplies:
      r.rounding_applies === "display_and_payroll"
        ? "display_and_payroll"
        : "payroll",
    graceMinutes: Number(r.grace_minutes ?? 5),
    autoClockoutBufferMinutes: Number(r.auto_clockout_buffer_minutes ?? 30),
    autoApprovalScoreThreshold: Number(r.auto_approval_score_threshold ?? 90),
    updatedBy: r.updated_by == null ? null : String(r.updated_by),
    updatedAt: String(r.updated_at ?? nowIso()),
  };
}

function defaultPunchRules(agencyId: string): HrPunchRules {
  return {
    agencyId,
    ...DEFAULT_PUNCH_RULES,
    updatedBy: null,
    updatedAt: nowIso(),
  };
}

const ROUNDING_MINUTES_ALLOWED = [0, 5, 10, 15] as const;

function assertPunchRulesPatch(
  patch: Partial<
    Pick<
      HrPunchRules,
      | "roundingMinutes"
      | "roundingApplies"
      | "graceMinutes"
      | "autoClockoutBufferMinutes"
      | "autoApprovalScoreThreshold"
    >
  >,
): void {
  if (
    patch.roundingMinutes !== undefined &&
    !(ROUNDING_MINUTES_ALLOWED as readonly number[]).includes(
      patch.roundingMinutes,
    )
  ) {
    throw new Error("roundingMinutes must be one of 0, 5, 10, 15.");
  }
  if (
    patch.roundingApplies !== undefined &&
    patch.roundingApplies !== "payroll" &&
    patch.roundingApplies !== "display_and_payroll"
  ) {
    throw new Error(
      "roundingApplies must be 'payroll' or 'display_and_payroll'.",
    );
  }
  if (
    patch.graceMinutes !== undefined &&
    (!Number.isFinite(patch.graceMinutes) || patch.graceMinutes < 0)
  ) {
    throw new Error("graceMinutes must be a non-negative number.");
  }
  if (
    patch.autoClockoutBufferMinutes !== undefined &&
    (!Number.isFinite(patch.autoClockoutBufferMinutes) ||
      patch.autoClockoutBufferMinutes < 0)
  ) {
    throw new Error("autoClockoutBufferMinutes must be a non-negative number.");
  }
  if (
    patch.autoApprovalScoreThreshold !== undefined &&
    (!Number.isFinite(patch.autoApprovalScoreThreshold) ||
      patch.autoApprovalScoreThreshold < 0 ||
      patch.autoApprovalScoreThreshold > 100)
  ) {
    throw new Error("autoApprovalScoreThreshold must be between 0 and 100.");
  }
}

type GuardPunch = Pick<HrPunch, "kind" | "punchedAt">;

/**
 * Kiosk-aware open session: "in" opens, "out" closes, break/transfer punches
 * are neutral. (hr.ts's analyzePunches skips break/transfer entirely; the
 * domain validators below are called with in/out punches only.)
 */
function kioskSessionOpen(punches: GuardPunch[]): boolean {
  const sorted = [...punches].sort((a, b) =>
    a.punchedAt < b.punchedAt ? -1 : a.punchedAt > b.punchedAt ? 1 : 0,
  );
  let open = false;
  for (const p of sorted) {
    if (p.kind === "in") open = true;
    else if (p.kind === "out") open = false;
  }
  return open;
}

/**
 * A2 (kiosk punch sync): the person's clock state as the SERVER holds it.
 *
 * The hosted kiosk is sessionless (anon), and hr_punches_select is granted to
 * `authenticated` only, so every direct read of hr_punches from a kiosk comes
 * back EMPTY. That is why the kiosk showed "Not clocked in" over a
 * server-confirmed clock-in and let a second clock-in through. The state now
 * comes from the pass-gated definer RPC public.kiosk_punch_state (the staff
 * member comes from the clock pass, like submit_kiosk_punch), and this one
 * pure function derives the state for both stores and the kiosk's sync.
 */
export interface KioskPunchState {
  staffId: string;
  clockedIn: boolean;
  /** Start of the open clock-in (the first "in" of the open run). */
  sinceIso: string | null;
  onBreak: boolean;
  breakSinceIso: string | null;
  /** The person's punches inside the window, oldest first. */
  punches: GuardPunch[];
}

/**
 * How far back the kiosk state looks. Covers a queued punch's 7-day
 * redemption window (submit_kiosk_punch) plus a day, and an overnight shift
 * that crosses midnight — the old Central-day window refused the 6 AM
 * clock-out of a 10 PM clock-in.
 */
export const KIOSK_STATE_WINDOW_DAYS = 8;

function punchMs(iso: string): number {
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Derive the clock state from the person's punches, optionally as of a punch
 * time (a backdated offline punch is checked against what was true then).
 * Times compare as instants, never as text: the server writes "+00:00",
 * the browser "Z".
 */
export function kioskStateFromPunches(
  staffId: string,
  punches: GuardPunch[],
  asOfIso?: string,
): KioskPunchState {
  const cutoff = asOfIso === undefined ? null : punchMs(asOfIso);
  const sorted = punches
    .map((p) => ({ kind: p.kind, punchedAt: p.punchedAt }))
    .sort((a, b) => punchMs(a.punchedAt) - punchMs(b.punchedAt));
  let clockedIn = false;
  let sinceIso: string | null = null;
  let onBreak = false;
  let breakSinceIso: string | null = null;
  for (const p of sorted) {
    if (cutoff !== null && punchMs(p.punchedAt) > cutoff) break;
    if (p.kind === "in") {
      if (!clockedIn) sinceIso = p.punchedAt;
      clockedIn = true;
    } else if (p.kind === "out") {
      clockedIn = false;
      sinceIso = null;
      onBreak = false;
      breakSinceIso = null;
    } else if (p.kind === "break_in") {
      onBreak = true;
      breakSinceIso = p.punchedAt;
    } else if (p.kind === "break_out") {
      onBreak = false;
      breakSinceIso = null;
    }
    // "transfer" keeps the open clock-in as-is.
  }
  return { staffId, clockedIn, sinceIso, onBreak, breakSinceIso, punches: sorted };
}

/**
 * The shift someone at the kiosk now is here for: the one a clock-in would be
 * matched to (last night's while it runs, the next one when they are early),
 * else their first shift today.
 */
function kioskShiftNow(shifts: readonly HrShift[], staffId: string, now: Date): HrShift | null {
  const own = shifts.filter((s) => s.staffId === staffId && s.status !== "cancelled");
  const clockIn = { staffId, siteId: null, punchedAt: now.toISOString() } as HrPunch;
  const today = centralTodayIso(now);
  return (
    findPublishedShiftForPunch(clockIn, own) ??
    own
      .filter((s) => centralTodayIso(new Date(s.startsAt)) === today)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))[0] ??
    null
  );
}

/** "7:02 AM", or "Sat 10:02 PM" when the start is not today (Central). */
export function kioskStartLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const time = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Chicago",
  });
  if (centralTodayIso(d) === centralTodayIso(now)) return time;
  const day = d.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "America/Chicago",
  });
  return `${day}, ${time}`;
}

/**
 * Kiosk punch guards against the server-derived state. A clock-in on top of
 * an open clock-in is refused in plain words naming when that shift started
 * — never written as a second "in".
 */
export function guardKioskPunchState(
  state: Pick<KioskPunchState, "clockedIn" | "sinceIso" | "onBreak">,
  kind: HrPunch["kind"],
): void {
  // D59: there are no breaks; submit_kiosk_punch refuses them too.
  if (isBreakPunchKind(kind)) throw new Error(NO_BREAK_PUNCH_MESSAGE);
  if (kind === "in") {
    if (state.clockedIn) {
      const since = state.sinceIso ? ` since ${kioskStartLabel(state.sinceIso)}` : "";
      throw new Error(`Already clocked in${since} — clock out first.`);
    }
  } else if (!state.clockedIn) {
    // "out" / "transfer": a clock-out also closes a historical open break.
    throw new Error("No open clock-in to close.");
  }
}

/** Raw verify_kiosk_credential RPC response (T262). */
interface VerifyKioskCredentialRow {
  ok: boolean;
  reason?: KioskVerifyResult["reason"] | null;
  staff_id?: string | null;
  display_name?: string | null;
  photo_url?: string | null;
  pass?: string | null;
  pass_expires_at?: string | null;
  attempts_left?: number | null;
  locked_until?: string | null;
}

function mapVerifyResult(row: VerifyKioskCredentialRow): KioskVerifyResult {
  if (row.ok && row.staff_id != null) {
    return {
      ok: true,
      staffId: String(row.staff_id),
      displayName: row.display_name ?? null,
      photoUrl: row.photo_url ?? null,
      pass: row.pass ?? null,
      passExpiresAt: row.pass_expires_at ?? null,
    };
  }
  return {
    ok: false,
    reason: row.reason ?? "bad_credential",
    attemptsLeft: row.attempts_left ?? null,
    lockedUntil: row.locked_until ?? null,
  };
}

function mapClockSignIn(r: Record<string, unknown>): ClockSignInStatus {
  const source = r.last4Source ?? r.last4_source;
  const n = r.employeeNumber ?? r.employee_number;
  return {
    staffId: String(r.staffId ?? r.staff_id ?? ""),
    fullName: String(r.fullName ?? r.full_name ?? ""),
    employeeNumber: n == null || n === "" ? null : Number(n),
    last4Source: source === "cover_sheet" || source === "hr" ? source : null,
    lockedUntil: (r.lockedUntil ?? r.locked_until ?? null) as string | null,
  };
}

function validateMissedPunchInput(input: MissedPunchReportInput): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.workDate)) {
    throw new Error("workDate must be YYYY-MM-DD.");
  }
  if (input.claimedInAt == null && input.claimedOutAt == null) {
    throw new Error(
      "At least one of claimedInAt / claimedOutAt is required.",
    );
  }
  for (const v of [input.claimedInAt, input.claimedOutAt]) {
    if (v != null && Number.isNaN(new Date(v).getTime())) {
      throw new Error("Invalid claimed punch time.");
    }
  }
  if (!input.reason.trim()) throw new Error("A reason is required.");
}

/**
 * Binder templates are configuration (wave 3, retest): both stores refuse a
 * save from anyone but an administrator or program manager. HR's board work
 * goes through other methods. A store built without a role is refused too.
 */
function assertCanEditBinderTemplates(roleKey: string | undefined) {
  if (!canEditBinderTemplates(roleKey)) {
    throw new Error(
      "Only an administrator or program manager can change binder templates.",
    );
  }
}

/**
 * The template LIBRARY read is gated at the store boundary too (PR #263
 * re-review): the Binder Board toggle alone was not a boundary — any
 * role's store could return the full library. Viewers are the editors
 * plus HR. The internal snapshot lookup (readBinderTemplateLibrary)
 * stays ungated: opening a binder for its subject must work for every
 * role, exactly as getBinder has always behaved.
 */
function assertCanViewBinderTemplates(roleKey: string | undefined) {
  if (!canViewBinderTemplates(roleKey)) {
    throw new Error(
      "Only an administrator, program manager, or HR can view binder templates.",
    );
  }
}

/**
 * Who the signed-in user may target with a shift swap (simulation batch 47).
 * Callers that know the session pass the full staff directory plus the
 * viewer's role/home; createShiftSwap then applies the same staffVisibleTo
 * rule the coworker picker uses, so a crafted request cannot offer a swap
 * to a coworker at another home. When no scope is supplied, the Supabase
 * store falls back to a memberships lookup; the local store skips the
 * check (single-user demo data).
 */
export interface HrSwapScope {
  roleKey: string;
  siteId: string | null;
  staffDirectory: StaffSiteRef[];
  assignmentSiteIds?: string[];
}

const SWAP_TARGET_OUT_OF_SCOPE =
  "You can only offer a shift swap to a coworker at your own home.";

function swapTargetVisible(
  scope: HrSwapScope,
  actorUserId: string,
  targetStaffId: string,
): boolean {
  const visible = staffVisibleTo(
    { userId: actorUserId, roleKey: scope.roleKey, siteId: scope.siteId, platformAdmin: false },
    scope.staffDirectory,
    scope.assignmentSiteIds ?? [],
  );
  return visible.some((row) => row.id === targetStaffId);
}

export class SupabaseHrStore implements HrStore {
  constructor(
    private client: SupabaseClient,
    private agencyId: string,
    private userId: string,
    private actorRoleKey?: string,
    private swapScope?: HrSwapScope,
  ) {}

  /* Compliance verdicts and the Binder Board ask for these for every staff
   * member at once, so each table is read once for the whole list. */
  private binderRows = readTogether(
    "staff_id",
    async (staffId) => {
      const { data, error } = await this.client
        .from("hr_binders")
        .select("*")
        .eq("agency_id", this.agencyId)
        .eq("staff_id", staffId)
        .maybeSingle();
      throwIf(error, "Could not load the binder");
      return data ? [data as Record<string, unknown>] : [];
    },
    (staffIds) =>
      this.client
        .from("hr_binders")
        .select("*", { count: "exact" })
        .eq("agency_id", this.agencyId)
        .in("staff_id", staffIds),
  );

  private binderDocumentRows = readTogether(
    "staff_id",
    async (staffId) => {
      const { data, error } = await this.client
        .from("hr_binder_documents")
        .select("*")
        .eq("agency_id", this.agencyId)
        .eq("staff_id", staffId)
        .order("uploaded_at", { ascending: true });
      throwIf(error, "Could not load binder documents");
      return (data ?? []) as Record<string, unknown>[];
    },
    (staffIds) =>
      this.client
        .from("hr_binder_documents")
        .select("*", { count: "exact" })
        .eq("agency_id", this.agencyId)
        .in("staff_id", staffIds)
        .order("uploaded_at", { ascending: true }),
  );

  private emergencyContactRows = readTogether(
    "staff_id",
    async (staffId) => {
      const { data, error } = await this.client
        .from("hr_emergency_contacts")
        .select("*")
        .eq("agency_id", this.agencyId)
        .eq("staff_id", staffId)
        .maybeSingle();
      throwIf(error, "Could not load the emergency contact");
      return data ? [data as Record<string, unknown>] : [];
    },
    (staffIds) =>
      this.client
        .from("hr_emergency_contacts")
        .select("*", { count: "exact" })
        .eq("agency_id", this.agencyId)
        .in("staff_id", staffIds),
  );

  /** Wave 6 item 3: auditors are read-only — swap writes are refused in
   *  the store itself, not just hidden in the UI. */
  private assertSwapWritable() {
    if (this.actorRoleKey === "auditor") {
      throw new Error("Auditors are read-only and cannot change shift swaps.");
    }
  }

  /**
   * Batch 47 enforcement for createShiftSwap. With an injected scope this
   * is a pure check; without one, resolve both memberships (plus the
   * actor's assignment homes) and apply the same visibility rule. If the
   * membership rows cannot be read, the check is skipped rather than
   * blocking a legitimate swap on missing data.
   */
  private async assertSwapTargetInScope(targetStaffId: string): Promise<void> {
    if (this.swapScope) {
      if (!swapTargetVisible(this.swapScope, this.userId, targetStaffId)) {
        throw new Error(SWAP_TARGET_OUT_OF_SCOPE);
      }
      return;
    }
    const { data, error } = await this.client
      .from("memberships")
      .select("user_id, role_key, site_id")
      .eq("agency_id", this.agencyId)
      .in("user_id", [this.userId, targetStaffId]);
    if (error || !data) return;
    const rows = data as Record<string, unknown>[];
    const actor = rows.find((r) => String(r.user_id) === this.userId);
    const target = rows.find((r) => String(r.user_id) === targetStaffId);
    if (!actor || !target) return;
    const { data: assignmentRows } = await this.client
      .from("staff_assignments")
      .select("site_id")
      .eq("agency_id", this.agencyId)
      .eq("user_id", this.userId)
      // D68 retest: only house-level rows place someone at a house.
      .is("individual_id", null);
    const directory: StaffSiteRef[] = rows.map((r) => ({
      id: String(r.user_id),
      siteId: r.site_id == null ? null : String(r.site_id),
    }));
    const scope: HrSwapScope = {
      roleKey: String(actor.role_key ?? ""),
      siteId: actor.site_id == null ? null : String(actor.site_id),
      staffDirectory: directory,
      assignmentSiteIds: (assignmentRows ?? []).map((r) =>
        String((r as Record<string, unknown>).site_id),
      ),
    };
    if (!swapTargetVisible(scope, this.userId, targetStaffId)) {
      throw new Error(SWAP_TARGET_OUT_OF_SCOPE);
    }
  }

  async hasAnyShift(): Promise<boolean> {
    const { data, error } = await this.client
      .from("hr_shifts")
      .select("id")
      .eq("agency_id", this.agencyId)
      .neq("status", "cancelled")
      .limit(1);
    throwIf(error, "Could not check shifts");
    return (data ?? []).length > 0;
  }

  async listShifts(fromIso: string, toIso: string, siteId?: string): Promise<HrShift[]> {
    let q = this.client
      .from("hr_shifts")
      .select("*")
      .eq("agency_id", this.agencyId)
      .gte("starts_at", fromIso)
      .lte("starts_at", toIso)
      .order("starts_at", { ascending: true });
    if (siteId) q = q.eq("site_id", siteId);
    const { data, error } = await q;
    throwIf(error, "Could not load shifts");
    return (data ?? []).map(mapShift);
  }

  async listShiftsById(ids: string[]): Promise<HrShift[]> {
    const rows: HrShift[] = [];
    // In batches: the ids travel in the request's address.
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await this.client
        .from("hr_shifts")
        .select("*")
        .eq("agency_id", this.agencyId)
        .in("id", ids.slice(i, i + 100));
      throwIf(error, "Could not load shifts");
      rows.push(...(data ?? []).map(mapShift));
    }
    return rows;
  }

  /**
   * T585 data-layer check: the person's other non-cancelled shifts that
   * overlap. The database trigger refuses the same overlap; this read
   * lets the store say so in plain words first.
   */
  private async shiftOverlaps(candidate: OverlapCandidate): Promise<HrShift[]> {
    if (!candidate.staffId) return [];
    let q = this.client
      .from("hr_shifts")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", candidate.staffId)
      .neq("status", "cancelled")
      .lt("starts_at", candidate.endsAt)
      .gt("ends_at", candidate.startsAt);
    if (candidate.id) q = q.neq("id", candidate.id);
    const { data, error } = await q;
    // A failed read leaves the decision to the database trigger.
    if (error) return [];
    return findShiftOverlaps(candidate, (data ?? []).map((r) => mapShift(r as Record<string, unknown>)));
  }

  async createShift(input: HrShiftInput): Promise<HrShift> {
    const spanProblem = hrShiftSpanProblem(input.startsAt, input.endsAt);
    if (spanProblem) throw new Error(spanProblem);
    const correctionReason = correctionFor(input, null, input.correctionReason);
    if (input.status !== "cancelled") {
      const clashes = await this.shiftOverlaps({ id: null, staffId: input.staffId, startsAt: input.startsAt, endsAt: input.endsAt });
      if (clashes.length) throw new ShiftOverlapError(clashes);
    }
    const { data, error } = await this.client
      .from("hr_shifts")
      .insert({
        agency_id: this.agencyId,
        site_id: input.siteId,
        staff_id: input.staffId,
        title: input.title,
        starts_at: input.startsAt,
        ends_at: input.endsAt,
        status: input.status,
        notes: correctionReason ? notesWithCorrection(input.notes, correctionReason) : input.notes,
        ...(correctionReason ? correctionColumns(correctionReason) : {}),
        ...timeOffColumns(input.timeOffReason),
        created_by: input.createdBy ?? this.userId,
      })
      .select()
      .single();
    throwShiftRefusal(error);
    throwIf(error, "Could not create shift");
    return mapShift(data as Record<string, unknown>);
  }

  async updateShift(id: string, patch: Partial<HrShiftInput>): Promise<HrShift> {
    if (patch.startsAt !== undefined && patch.endsAt !== undefined) {
      const spanProblem = hrShiftSpanProblem(patch.startsAt, patch.endsAt);
      if (spanProblem) throw new Error(spanProblem);
    }
    const row: Record<string, unknown> = {};
    if (patch.siteId !== undefined) row.site_id = patch.siteId;
    if (patch.staffId !== undefined) row.staff_id = patch.staffId;
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.startsAt !== undefined) row.starts_at = patch.startsAt;
    if (patch.endsAt !== undefined) row.ends_at = patch.endsAt;
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.notes !== undefined) row.notes = patch.notes;
    Object.assign(row, timeOffColumns(patch.timeOffReason));
    const touchesPlacement =
      patch.staffId !== undefined || patch.startsAt !== undefined || patch.endsAt !== undefined ||
      patch.siteId !== undefined;
    if (touchesPlacement || patch.status !== undefined) {
      const { data: current } = await this.client
        .from("hr_shifts")
        .select("*")
        .eq("id", id)
        .eq("agency_id", this.agencyId)
        .maybeSingle();
      // Unreadable: the database trigger still judges the write.
      if (current) {
        const before = mapShift(current as Record<string, unknown>);
        const after = { ...before, ...patch };
        const correctionReason = correctionFor(after, before, patch.correctionReason);
        if (correctionReason) {
          Object.assign(row, correctionColumns(correctionReason));
          row.notes = notesWithCorrection(after.notes, correctionReason);
        }
        if (after.status !== "cancelled" && (shiftMoved(after, before) || after.status !== before.status)) {
          const clashes = await this.shiftOverlaps(after);
          if (clashes.length) throw new ShiftOverlapError(clashes);
        }
      }
    }
    const { data, error } = await this.client
      .from("hr_shifts")
      .update(row)
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwShiftRefusal(error);
    throwIf(error, "Could not update shift");
    return mapShift(data as Record<string, unknown>);
  }

  async acknowledgeShift(id: string): Promise<HrShift> {
    const { data, error } = await this.client.rpc("acknowledge_shift", { p_shift_id: id });
    throwIf(error, "Could not confirm the shift");
    const row = Array.isArray(data) ? data[0] : data;
    return mapShift(row as Record<string, unknown>);
  }

  async shiftSiteNames(siteIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(siteIds.filter(Boolean))];
    if (!ids.length) return new Map();
    const { data, error } = await this.client.rpc("shift_site_names", { p_site_ids: ids });
    if (error) return new Map();
    return new Map(
      ((data ?? []) as Array<Record<string, unknown>>).map((r) => [String(r.site_id), String(r.site_name)]),
    );
  }

  async deleteShift(id: string): Promise<void> {
    const { error } = await this.client
      .from("hr_shifts")
      .delete()
      .eq("id", id)
      .eq("agency_id", this.agencyId);
    throwIf(error, "Could not delete shift");
  }

  async listPunches(staffId: string, fromIso: string, toIso: string): Promise<HrPunch[]> {
    const { data, error } = await this.client
      .from("hr_punches")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .gte("punched_at", fromIso)
      .lte("punched_at", toIso)
      .order("punched_at", { ascending: true });
    throwIf(error, "Could not load punches");
    return (data ?? []).map(mapPunch);
  }

  /**
   * Friendly pre-check for hub.remote_punch before a hub clock in/out. The
   * hr_punches_insert_remote RLS policy is the real server-side gate; this
   * surfaces the plain-language reason before the insert fails.
   */
  private async requireRemotePunchGrant(action: "in" | "out"): Promise<void> {
    // House phone clock: the home can turn phone punching off. The database
    // refuses the insert either way; this gives the plain message first. A
    // failed check falls through to that database rule.
    const { data: houseAllows, error: houseError } = await this.client.rpc("phone_clock_allowed", {
      p_agency_id: this.agencyId,
    });
    if (!houseError && houseAllows === false) throw new Error(PHONE_CLOCK_OFF_MESSAGE);
    if (await this.hasRemotePunch(this.userId)) return;
    throw new Error(
      action === "in"
        ? "Clock in on the house kiosk laptop — remote clock-in isn't enabled for your account."
        : "Clock out on the house kiosk laptop — remote clock-out isn't enabled for your account.",
    );
  }

  /**
   * D71: insert a self phone / web punch with the fix read at the punch
   * moment; the database decides (hr_punches_b_geofence). Migrations are
   * applied to the hosted database separately from the app deploy, so if the
   * location columns do not exist yet (PostgREST PGRST204 / Postgres 42703)
   * the punch is retried without them — clock-in keeps working exactly as
   * before until the migration lands.
   */
  private async insertSelfPunch(
    row: Record<string, unknown>,
    location?: PunchLocationInput,
  ): Promise<{ data: unknown; error: { message: string; code?: string } | null }> {
    const located = punchLocationColumns(location);
    const first = await this.client.from("hr_punches").insert({ ...row, ...located }).select().single();
    if (!first.error || Object.keys(located).length === 0) return first;
    if (!isMissingLocationColumn(first.error)) return first;
    return this.client.from("hr_punches").insert(row).select().single();
  }

  async clockIn(note?: string, location?: PunchLocationInput): Promise<HrPunch> {
    await this.requireRemotePunchGrant("in");
    // T544: the open clock-in may predate today (an evening or overnight
    // shift) — read the same lookback the kiosk does, never just today.
    const { from, to } = punchStateWindow();
    const todays = await this.listPunches(this.userId, from, to);
    // Domain punch guard throws a user-facing message when already clocked in.
    validateClockIn(todays, nowIso());
    const { data, error } = await this.insertSelfPunch(
      {
        agency_id: this.agencyId,
        site_id: null,
        staff_id: this.userId,
        kind: "in",
        punched_at: nowIso(),
        source: "hub",
        note: note?.trim() ? note.trim() : null,
        shift_id: null,
        // H-C1: NOT NULL with no default. The database stamps it too
        // (hr_punches_stamp_actor), but the insert must stand on its own.
        created_by: this.userId,
      },
      location,
    );
    throwPunchRefusal(error, "Could not clock in");
    return mapPunch(data as Record<string, unknown>);
  }

  async clockOut(note?: string, location?: PunchLocationInput): Promise<HrPunch> {
    await this.requireRemotePunchGrant("out");
    // T544: the open clock-in may predate today (an evening or overnight
    // shift) — read the same lookback the kiosk does, never just today.
    const { from, to } = punchStateWindow();
    const todays = await this.listPunches(this.userId, from, to);
    // Domain punch guard throws a user-facing message when nothing is open.
    validateClockOut(todays);
    const { data, error } = await this.insertSelfPunch(
      {
        agency_id: this.agencyId,
        site_id: null,
        staff_id: this.userId,
        kind: "out",
        punched_at: nowIso(),
        source: "hub",
        note: note?.trim() ? note.trim() : null,
        shift_id: null,
        // H-C1: NOT NULL with no default. The database stamps it too
        // (hr_punches_stamp_actor), but the insert must stand on its own.
        created_by: this.userId,
      },
      location,
    );
    throwPunchRefusal(error, "Could not clock out");
    return mapPunch(data as Record<string, unknown>);
  }

  async listPunchCorrections(scope: { staffId?: string }): Promise<HrPunchCorrection[]> {
    // hr_punch_corrections carries no agency_id in the domain contract; RLS
    // scopes rows to the caller's agency.
    let q = this.client
      .from("hr_punch_corrections")
      .select("*")
      .order("requested_at", { ascending: false });
    if (scope.staffId) q = q.eq("staff_id", scope.staffId);
    const { data, error } = await q;
    throwIf(error, "Could not load punch corrections");
    return (data ?? []).map(mapCorrection);
  }

  async requestPunchCorrection(
    punchId: string,
    req: { requestedKind: HrPunchCorrection["requestedKind"]; requestedAt: string; reason: string },
  ): Promise<HrPunchCorrection> {
    const { data, error } = await this.client.rpc("request_punch_correction", {
      p_punch_id: punchId,
      p_requested_kind: req.requestedKind,
      p_requested_at: req.requestedAt,
      p_reason: req.reason,
    });
    throwIf(error, "Could not request a punch correction");
    return mapCorrection(data as Record<string, unknown>);
  }

  async approvePunchAsIs(punchId: string, reason: string): Promise<HrPunchCorrection> {
    const { data, error } = await this.client.rpc("approve_punch_as_is", {
      p_punch_id: punchId,
      p_reason: reason,
    });
    throwIf(error, "Could not approve the punch");
    return mapCorrection(data as Record<string, unknown>);
  }

  async addPunchForStaff(input: ManagerPunchInput): Promise<HrPunch> {
    validateManagerPunch(input);
    const { data, error } = await this.client.rpc("add_punch_for_staff", {
      p_staff_id: input.staffId,
      p_kind: input.kind,
      p_punched_at: input.punchedAt,
      p_reason: input.reason.trim(),
      p_site_id: input.siteId ?? null,
    });
    throwIf(error, "Could not add the punch");
    return this.readPunchBack(data, "add");
  }

  async editPunch(
    punchId: string,
    change: { kind: ManagerPunchKind; punchedAt: string; reason: string },
  ): Promise<HrPunch> {
    // D59: a break kind is only a time fix on a historical break; read the
    // punch's current kind so the plain refusal comes before the round trip
    // (the database refuses it either way).
    let existingKind: string | null = null;
    if (isBreakPunchKind(change.kind)) {
      const { data: current } = await this.client
        .from("hr_punches")
        .select("kind")
        .eq("id", punchId)
        .maybeSingle();
      existingKind = (current as { kind?: string } | null)?.kind ?? null;
    }
    validateManagerPunch(change, existingKind);
    const { data, error } = await this.client.rpc("edit_punch", {
      p_punch_id: punchId,
      p_kind: change.kind,
      p_punched_at: change.punchedAt,
      p_reason: change.reason.trim(),
    });
    throwIf(error, "Could not edit the punch");
    const punch = await this.readPunchBack(data, "edit", punchId);
    if (Date.parse(punch.punchedAt) !== Date.parse(change.punchedAt) || punch.kind !== change.kind) {
      throw new Error("The punch did not change. Check the timecard is not locked, then try again.");
    }
    return punch;
  }

  /**
   * A write can "succeed" without the row changing (RLS filters it, or a
   * function returns stale data), so the stored row is read back and that
   * is what the caller gets.
   */
  private async readPunchBack(
    rpcData: unknown,
    action: "add" | "edit",
    fallbackId?: string,
  ): Promise<HrPunch> {
    const id =
      (rpcData as { id?: unknown } | null)?.id != null
        ? String((rpcData as { id: unknown }).id)
        : fallbackId;
    if (!id) throw new Error(`Could not ${action} the punch: nothing was saved.`);
    const { data, error } = await this.client
      .from("hr_punches")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    throwIf(error, "Could not read the punch back");
    if (!data) throw new Error(`Could not ${action} the punch: it was not saved.`);
    return mapPunch(data as Record<string, unknown>);
  }

  async decidePunchCorrection(
    id: string,
    approve: boolean,
    reviewNote?: string,
  ): Promise<HrPunchCorrection> {
    const { data, error } = await this.client
      .from("hr_punch_corrections")
      .update({
        status: approve ? "approved" : "denied",
        reviewed_by: this.userId,
        reviewed_at: nowIso(),
        review_note: reviewNote?.trim() ? reviewNote.trim() : null,
      })
      .eq("id", id)
      .select()
      .single();
    throwIf(error, "Could not decide the punch correction");
    return mapCorrection(data as Record<string, unknown>);
  }

  async listPayPeriods(): Promise<HrPayPeriod[]> {
    const { data, error } = await this.client
      .from("hr_pay_periods")
      .select("*")
      .eq("agency_id", this.agencyId)
      .order("starts_on", { ascending: false });
    throwIf(error, "Could not load pay periods");
    return (data ?? []).map(mapPeriod);
  }

  async createPayPeriod(startsOn: string, endsOn: string, payDate?: string | null): Promise<HrPayPeriod> {
    const payProblem = payDateProblem(endsOn, payDate);
    if (payProblem) throw new Error(payProblem);
    const { data, error } = await this.client
      .from("hr_pay_periods")
      .insert({
        agency_id: this.agencyId,
        starts_on: startsOn,
        ends_on: endsOn,
        status: "open",
        ...(payDate ? { pay_date: payDate } : {}),
      })
      .select()
      .single();
    throwIf(error, "Could not create pay period");
    return mapPeriod(data as Record<string, unknown>);
  }

  /**
   * D64: one status write. The database's pay-period guard
   * (private.guard_hr_pay_period) checks the specific permission for the
   * transition, stamps who and when, and logs it — so the client sends only
   * the new status (and, on a reopen, the reason).
   */
  private async setPeriodStatus(
    id: string,
    status: HrPayPeriod["status"],
    reopenReason?: string,
    close?: PayPeriodCloseInput,
  ): Promise<HrPayPeriod> {
    // T638: the close gate (private.guard_hr_pay_period_close) reads the
    // override reason once and clears it; without one, a period with
    // unfinished items is refused with the list.
    const note = close?.overrideReason?.trim();
    const { data, error } = await this.client
      .from("hr_pay_periods")
      .update(
        status === "open"
          ? { status, reopen_reason: reopenReason ?? null }
          : {
              status,
              ...(note ? { close_override_note: note } : {}),
              ...(close?.reviewedBlockers ? { close_reviewed_blockers: close.reviewedBlockers } : {}),
            },
      )
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not update pay period");
    return mapPeriod(data as Record<string, unknown>);
  }

  async lockPayPeriod(id: string, close?: PayPeriodCloseInput): Promise<HrPayPeriod> {
    return this.setPeriodStatus(id, "locked", undefined, close);
  }

  async markPayPeriodExported(id: string, close?: PayPeriodCloseInput): Promise<HrPayPeriod> {
    return this.setPeriodStatus(id, "exported", undefined, close);
  }

  async checkPayPeriodClose(periodId: string, stage: PayrollCloseStage): Promise<PayrollBlocker[]> {
    const { data, error } = await this.client.rpc("pay_period_close_check", {
      p_period_id: periodId,
      p_stage: stage,
    });
    throwIf(error, "Could not check this pay period");
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      code: String(r.code) as PayrollBlockerCode,
      staffId: r.staff_id == null ? null : String(r.staff_id),
      message: String(r.message),
    }));
  }

  async listPayPeriodCloseOverrides(): Promise<HrPayPeriodCloseOverride[]> {
    const { data, error } = await this.client
      .from("hr_pay_period_close_overrides")
      .select("id, pay_period_id, stage, reason, blockers, decided_by, decided_at")
      .eq("agency_id", this.agencyId)
      .is("superseded_at", null)
      .order("decided_at", { ascending: true });
    throwIf(error, "Could not load why pay periods were closed early");
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      payPeriodId: String(r.pay_period_id),
      stage: r.stage as HrPayPeriodCloseOverride["stage"],
      reason: String(r.reason),
      blockers: Array.isArray(r.blockers) ? r.blockers.map(String) : [],
      decidedBy: r.decided_by == null ? null : String(r.decided_by),
      decidedAt: String(r.decided_at),
    }));
  }

  async reopenPayPeriod(id: string, reason: string): Promise<HrPayPeriod> {
    const why = reason.trim();
    if (!why) throw new Error("Say why this pay period is being reopened.");
    return this.setPeriodStatus(id, "open", why);
  }

  async getTimecardApproval(
    periodId: string,
    staffId: string,
  ): Promise<HrTimecardApproval | null> {
    // hr_timecard_approvals carries no agency_id in the domain contract; RLS
    // scopes rows to the caller's agency.
    const { data, error } = await this.client
      .from("hr_timecard_approvals")
      .select("*")
      .eq("pay_period_id", periodId)
      .eq("staff_id", staffId)
      .maybeSingle();
    throwIf(error, "Could not load timecard approval");
    return data ? mapApproval(data as Record<string, unknown>) : null;
  }

  async listTimecardApprovals(periodId: string): Promise<HrTimecardApproval[]> {
    // RLS limits the rows to the people the caller may review (and their own).
    const { data, error } = await this.client
      .from("hr_timecard_approvals")
      .select("*")
      .eq("pay_period_id", periodId);
    throwIf(error, "Could not load timecard approvals");
    return (data ?? []).map((r) => mapApproval(r as Record<string, unknown>));
  }
  async listTimecardDoubleApprovals(): Promise<HrTimecardDoubleApproval[]> {
    const { data, error } = await this.client.rpc("list_timecard_double_approvals");
    throwIf(error, "Could not check for time approved in two pay periods");
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      staffId: String(r.staff_id),
      approvalId: String(r.approval_id),
      payPeriodId: String(r.pay_period_id),
      startsOn: String(r.starts_on),
      endsOn: String(r.ends_on),
      periodStatus: r.period_status as HrPayPeriod["status"],
      otherApprovalId: String(r.other_approval_id),
      otherPayPeriodId: String(r.other_pay_period_id),
      otherStartsOn: String(r.other_starts_on),
      otherEndsOn: String(r.other_ends_on),
      otherPeriodStatus: r.other_period_status as HrPayPeriod["status"],
      sharedPunches: Number(r.shared_punches ?? 0),
    }));
  }


  async listTimecardEvents(periodId: string, staffId: string): Promise<HrTimecardEvent[]> {
    // hr_timecard_events is written only by the server trigger on
    // hr_timecard_approvals (no browser insert policy exists).
    const { data, error } = await this.client
      .from("hr_timecard_events")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("pay_period_id", periodId)
      .eq("staff_id", staffId)
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load the timecard history");
    return (data ?? []).map((r) => mapTimecardEvent(r as Record<string, unknown>));
  }

  async submitTimecard(periodId: string): Promise<HrTimecardApproval> {
    const existing = await this.getTimecardApproval(periodId, this.userId);
    if (existing?.status === "approved") {
      // T136: an approved timecard is only ever re-submitted with its changes
      // since approval (the database guard admits nothing else).
      if (existing.amendmentStatus !== "open") throw new Error(TIMECARD_ALREADY_APPROVED);
      const { data, error } = await this.client
        .from("hr_timecard_approvals")
        .update({ amendment_status: "submitted" })
        .eq("id", existing.id)
        .select()
        .single();
      throwIf(error, "Could not re-submit the timecard");
      return mapApproval(data as Record<string, unknown>);
    }
    if (existing) {
      const { data, error } = await this.client
        .from("hr_timecard_approvals")
        .update({ status: "submitted", submitted_at: nowIso() })
        .eq("id", existing.id)
        .select()
        .single();
      throwIf(error, "Could not submit timecard");
      return mapApproval(data as Record<string, unknown>);
    }
    const { data, error } = await this.client
      .from("hr_timecard_approvals")
      .insert({
        pay_period_id: periodId,
        staff_id: this.userId,
        status: "submitted",
        submitted_at: nowIso(),
      })
      .select()
      .single();
    throwIf(error, "Could not submit timecard");
    return mapApproval(data as Record<string, unknown>);
  }

  async decideTimecard(
    periodId: string,
    staffId: string,
    status: "approved" | "changes_requested",
    note?: string,
    review?: TimecardReview,
    opts?: { exceptionOverrideNote?: string | null },
  ): Promise<HrTimecardApproval> {
    const existing = await this.getTimecardApproval(periodId, staffId);
    const trimmed = note?.trim() ? note.trim() : null;
    // Time exception system: the override note rides the approval write; the
    // database gate decides whether one is needed and logs it.
    const override =
      status === "approved" && opts?.exceptionOverrideNote?.trim()
        ? { exception_override_note: opts.exceptionOverrideNote.trim() }
        : {};
    // The approval records what the reviewer saw; the server verifies the
    // punch set and freezes it (20261209150000).
    const frozen = (r: TimecardReview | undefined) => {
      if (!r) throw new Error("Review the timecard's hours before approving it.");
      return {
        approved_punch_ids: r.punchIds,
        approved_minutes: r.minutes,
        approved_overtime_minutes: r.overtimeMinutes,
      };
    };
    if (existing?.status === "approved") {
      // T111: an approved timecard is settled. T136: unless it changed since
      // approval and its owner re-submitted the changes. The database guard
      // enforces both; checking here gives the reviewer the plain reason.
      if (existing.amendmentStatus === "open") throw new Error(TIMECARD_CHANGED_SINCE_APPROVAL);
      if (existing.amendmentStatus !== "submitted") throw new Error(TIMECARD_ALREADY_APPROVED);
      if (status === "changes_requested" && !trimmed) throw new Error(TIMECARD_RETURN_NEEDS_REASON);
      const patch =
        status === "approved"
          ? { amendment_status: null, note: trimmed, ...frozen(review), ...override }
          : { amendment_status: "open", amendment_note: trimmed };
      const { data, error } = await this.client
        .from("hr_timecard_approvals")
        .update(patch)
        .eq("id", existing.id)
        .select()
        .single();
      throwIf(error, "Could not decide the timecard");
      return mapApproval(data as Record<string, unknown>);
    }
    // T459: only a submitted timecard is decided (the database's state gate
    // refuses anything else; this gives the reviewer the same words sooner).
    if (existing?.status !== "submitted") throw new Error(TIMECARD_NOT_SUBMITTED);
    const base = {
      status,
      decided_by: this.userId,
      decided_at: nowIso(),
      note: trimmed,
      ...(status === "approved" ? { ...frozen(review), ...override } : {}),
    };
    const { data, error } = await this.client
      .from("hr_timecard_approvals")
      .update(base)
      .eq("id", existing.id)
      .select()
      .single();
    throwIf(error, "Could not decide the timecard");
    return mapApproval(data as Record<string, unknown>);
  }

  async listDocuments(): Promise<HrDocument[]> {
    const { data, error } = await this.client
      .from("hr_documents")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("active", true)
      .order("title", { ascending: true });
    throwIf(error, "Could not load HR documents");
    return (data ?? []).map(mapDocument);
  }

  async createDocument(input: HrDocumentInput): Promise<HrDocument> {
    const { data, error } = await this.client
      .from("hr_documents")
      .insert({
        agency_id: this.agencyId,
        title: input.title,
        category: input.category,
        body: input.body,
        file_url: input.fileUrl,
        requires_ack: input.requiresAck,
        active: input.active,
      })
      .select()
      .single();
    throwIf(error, "Could not create document");
    return mapDocument(data as Record<string, unknown>);
  }

  async updateDocument(id: string, patch: Partial<HrDocumentInput>): Promise<HrDocument> {
    const row: Record<string, unknown> = {};
    if (patch.title !== undefined) row.title = patch.title;
    if (patch.category !== undefined) row.category = patch.category;
    if (patch.body !== undefined) row.body = patch.body;
    if (patch.fileUrl !== undefined) row.file_url = patch.fileUrl;
    if (patch.requiresAck !== undefined) row.requires_ack = patch.requiresAck;
    if (patch.active !== undefined) row.active = patch.active;
    const { data, error } = await this.client
      .from("hr_documents")
      .update(row)
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not update document");
    return mapDocument(data as Record<string, unknown>);
  }

  async acknowledgeDocument(docId: string, signatureName: string): Promise<HrDocumentAck> {
    if (!signatureName.trim()) throw new Error("Type your full name to acknowledge.");
    // Wave 7I: never record a signature on a document the signer could
    // not read — the document must exist in this agency's library and
    // carry readable content (body text or a file link). It must also
    // be ACTIVE: a deactivated document is not a signable target, even
    // for a caller who reaches this method directly (the lists hide
    // inactive documents, but the guard cannot rely on the lists).
    const { data: doc, error: docError } = await this.client
      .from("hr_documents")
      .select("body, file_url, active")
      .eq("id", docId)
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    if (docError) throwIf(docError, "Could not load the document");
    if (!doc) throw new Error("Document not found.");
    const row = doc as Record<string, unknown>;
    if (row.active != null && !Boolean(row.active)) {
      throw new Error(DOCUMENT_INACTIVE_ERROR);
    }
    if (
      !documentHasReadableContent({
        body: row.body == null ? null : String(row.body),
        fileUrl: row.file_url == null ? null : String(row.file_url),
      })
    ) {
      throw new Error(DOCUMENT_NOT_READABLE_ERROR);
    }
    const { data, error } = await this.client
      .from("hr_document_acks")
      .insert({
        doc_id: docId,
        staff_id: this.userId,
        signature_name: signatureName.trim(),
        acked_at: nowIso(),
      })
      .select()
      .single();
    throwIf(error, "Could not record the acknowledgment");
    return mapAck(data as Record<string, unknown>);
  }

  async listDocumentAcks(docId?: string): Promise<HrDocumentAck[]> {
    // hr_document_acks carries no agency_id in the domain contract; RLS
    // scopes rows to the caller's agency.
    let q = this.client
      .from("hr_document_acks")
      .select("*")
      .order("acked_at", { ascending: false });
    if (docId) q = q.eq("doc_id", docId);
    const { data, error } = await q;
    throwIf(error, "Could not load document acknowledgments");
    return (data ?? []).map(mapAck);
  }

  /* ------------------------- New Hire Binder ------------------------- */

  /** The hr_binder_templates jsonb holds either a bare BinderTemplate
   *  (build 1) or the build-2 library wrapper { libraryVersion, default,
   *  presets } — normalize both. Only template BODIES are stored; preset
   *  names/roles come from the seeded constants. */
  private binderLibraryFromRaw(raw: unknown): {
    defaultTemplate: BinderTemplate;
    presetOverrides: Record<string, BinderTemplate>;
  } {
    if (raw && typeof raw === "object") {
      const obj = raw as Record<string, unknown>;
      if (Array.isArray(obj.sections)) {
        return {
          defaultTemplate: obj as unknown as BinderTemplate,
          presetOverrides: {},
        };
      }
      if (obj.default && typeof obj.default === "object") {
        return {
          defaultTemplate: obj.default as BinderTemplate,
          presetOverrides:
            (obj.presets as Record<string, BinderTemplate> | undefined) ?? {},
        };
      }
    }
    return {
      defaultTemplate: cloneBinderTemplate(DEFAULT_BINDER_TEMPLATE),
      presetOverrides: {},
    };
  }

  private async readBinderLibraryRaw(): Promise<unknown> {
    const { data, error } = await this.client
      .from("hr_binder_templates")
      .select("template")
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    if (error) throwIf(error, "Could not load the binder template");
    return (data as Record<string, unknown> | null)?.template ?? null;
  }

  async getBinderTemplate(): Promise<BinderTemplate> {
    assertCanViewBinderTemplates(this.actorRoleKey);
    return this.readBinderTemplate();
  }

  /** Ungated default-template read for internal use (binder flows). */
  private async readBinderTemplate(): Promise<BinderTemplate> {
    const stored = this.binderLibraryFromRaw(await this.readBinderLibraryRaw());
    return stored.defaultTemplate;
  }

  async listBinderTemplates(): Promise<BinderTemplateLibrary> {
    assertCanViewBinderTemplates(this.actorRoleKey);
    return this.readBinderTemplateLibrary();
  }

  /** Ungated library read for internal use (binder snapshotting). */
  private async readBinderTemplateLibrary(): Promise<BinderTemplateLibrary> {
    const stored = this.binderLibraryFromRaw(await this.readBinderLibraryRaw());
    const library = defaultBinderTemplateLibrary();
    return {
      defaultTemplate: stored.defaultTemplate,
      presets: library.presets.map((preset) => ({
        ...preset,
        template: stored.presetOverrides[preset.key] ?? preset.template,
      })),
    };
  }

  async saveBinderTemplate(
    templateId: string,
    template: BinderTemplate,
  ): Promise<void> {
    assertCanEditBinderTemplates(this.actorRoleKey);
    validateBinderTemplate(template);
    const stored = this.binderLibraryFromRaw(await this.readBinderLibraryRaw());
    const presetOverrides = { ...stored.presetOverrides };
    let defaultTemplate = stored.defaultTemplate;
    if (templateId === "default") {
      defaultTemplate = template;
    } else {
      const known = defaultBinderTemplateLibrary().presets.some(
        (p) => p.key === templateId,
      );
      if (!known) throw new Error(`Unknown binder template "${templateId}".`);
      presetOverrides[templateId] = template;
    }
    const payload = {
      libraryVersion: 2,
      default: defaultTemplate,
      presets: presetOverrides,
    };
    const { error } = await this.client
      .from("hr_binder_templates")
      .upsert(
        {
          agency_id: this.agencyId,
          template: payload,
          updated_by: this.userId,
        },
        { onConflict: "agency_id" },
      );
    if (error) throwIf(error, "Could not save the binder template");
  }

  async getBinder(staffId: string, roleKey?: string): Promise<StaffBinder> {
    const [row] = await this.binderRows(staffId);
    if (row) return mapBinder(row);
    const library = await this.readBinderTemplateLibrary();
    const template = binderTemplateForRole(library, roleKey);
    const { data: created, error: insertError } = await this.client
      .from("hr_binders")
      .insert({
        agency_id: this.agencyId,
        staff_id: staffId,
        sections: template.sections,
      })
      .select()
      .single();
    throwIf(insertError, "Could not open the binder");
    notifyReadinessChanged();
    return mapBinder(created as Record<string, unknown>);
  }

  async peekBinder(staffId: string, roleKey?: string): Promise<StaffBinder> {
    const [row] = await this.binderRows(staffId);
    if (row) return mapBinder(row);
    const library = await this.readBinderTemplateLibrary();
    return unsavedBinderSnapshot(this.agencyId, staffId, binderTemplateForRole(library, roleKey));
  }

  async listBinders(): Promise<StaffBinder[]> {
    const { data, error } = await this.client
      .from("hr_binders")
      .select("*")
      .eq("agency_id", this.agencyId);
    throwIf(error, "Could not load binders");
    return (data ?? []).map((r) => mapBinder(r as Record<string, unknown>));
  }

  async getBackgroundAuthorization(staffId: string): Promise<BackgroundAuthorizationRecord | null> {
    const { data, error } = await this.client.rpc("cover_sheet_for_staff", {
      p_agency: this.agencyId,
      p_staff: staffId,
    });
    throwIf(error, "Could not load the applicant cover sheet");
    return (data as BackgroundAuthorizationRecord | null) ?? null;
  }

  async listBinderDocuments(staffId: string): Promise<BinderDocument[]> {
    return (await this.binderDocumentRows(staffId)).map(mapBinderDocument);
  }

  async listBinderRequests(staffId: string): Promise<BinderRequest[]> {
    const { data, error } = await this.client
      .from("hr_binder_requests")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .order("requested_at", { ascending: false });
    throwIf(error, "Could not load the document requests");
    return (data ?? []).map(mapBinderRequest);
  }

  async requestBinderDocument(staffId: string, itemKey: string): Promise<void> {
    const { error } = await this.client.rpc("request_binder_document", {
      p_agency_id: this.agencyId, p_staff_id: staffId, p_item_key: itemKey,
    });
    if (error) throw new Error(error.message || "Could not send the request.");
  }

  async cancelBinderRequest(requestId: string): Promise<void> {
    const { error } = await this.client.rpc("cancel_binder_request", { p_request_id: requestId });
    if (error) throw new Error(error.message || "Could not cancel the request.");
  }

  async uploadBinderDocument(input: BinderDocumentUploadInput): Promise<BinderDocument> {
    validateBinderDocumentFile(input.file);
    const binder = await this.getBinder(input.staffId);
    const safeName = input.file.name.replace(/[^\w.\-]+/g, "_") || "document.pdf";
    const storagePath = `agency/${this.agencyId}/binder/${input.staffId}/${input.itemKey}/${safeName}`;
    const { error: uploadError } = await this.client.storage
      .from("binder-documents")
      .upload(storagePath, input.file, {
        contentType: input.file.type || "application/pdf",
        upsert: true,
      });
    if (uploadError) {
      throw new Error(uploadError.message || "Could not store the document file.");
    }
    const row = {
      agency_id: this.agencyId,
      binder_id: binder.id,
      staff_id: input.staffId,
      item_key: input.itemKey,
      file_name: input.file.name,
      file_size: input.file.size,
      mime_type: input.file.type || "application/octet-stream",
      storage_path: storagePath,
      obtained_on: input.obtainedOn ?? null,
      status: "on_file",
      uploaded_by: this.userId,
      uploaded_by_name: input.uploaderName,
      uploaded_at: nowIso(),
      verified_by: null,
      verified_by_name: null,
      verified_at: null,
      return_note: null,
    };
    const { data: existing } = await this.client
      .from("hr_binder_documents")
      .select("id, obtained_on")
      .eq("binder_id", binder.id)
      .eq("item_key", input.itemKey)
      .maybeSingle();
    if (existing) {
      // A replacement file without a new date keeps the date on file.
      if (input.obtainedOn === undefined) {
        const prior = (existing as Record<string, unknown>).obtained_on;
        row.obtained_on = prior == null ? null : String(prior);
      }
      const { data, error } = await this.client
        .from("hr_binder_documents")
        .update(row)
        .eq("id", String((existing as Record<string, unknown>).id))
        .select()
        .single();
      throwIf(error, "Could not save the document");
      return mapBinderDocument(data as Record<string, unknown>);
    }
    const { data, error } = await this.client
      .from("hr_binder_documents")
      .insert(row)
      .select()
      .single();
    throwIf(error, "Could not save the document");
    return mapBinderDocument(data as Record<string, unknown>);
  }

  async verifyBinderDocument(
    documentId: string,
    verifierName: string,
  ): Promise<BinderDocument> {
    const { data, error } = await this.client
      .from("hr_binder_documents")
      .update({
        status: "verified",
        verified_by: this.userId,
        verified_by_name: verifierName,
        verified_at: nowIso(),
        return_note: null,
      })
      .eq("id", documentId)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not verify the document");
    return mapBinderDocument(data as Record<string, unknown>);
  }

  async returnBinderDocument(documentId: string, note: string): Promise<BinderDocument> {
    const trimmed = note.trim();
    if (!trimmed) throw new Error("Say what needs fixing before sending a document back.");
    const { data, error } = await this.client
      .from("hr_binder_documents")
      .update({
        status: "returned",
        return_note: trimmed,
        verified_by: null,
        verified_by_name: null,
        verified_at: null,
      })
      .eq("id", documentId)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not send the document back");
    return mapBinderDocument(data as Record<string, unknown>);
  }

  async setBinderDocumentObtainedOn(
    documentId: string,
    obtainedOn: string | null,
  ): Promise<BinderDocument> {
    const value = normalizeObtainedOn(obtainedOn);
    const { data, error } = await this.client
      .from("hr_binder_documents")
      .update({ obtained_on: value })
      .eq("id", documentId)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not save the obtained date");
    return mapBinderDocument(data as Record<string, unknown>);
  }

  async getBinderDocumentFileUrl(documentId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("hr_binder_documents")
      .select("storage_path, item_key")
      .eq("id", documentId)
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as Record<string, unknown>;
    // DOC-LINK-1: identity-class documents are never given a signed URL —
    // a signed URL is a bearer credential anyone can forward. They are
    // served only through getBinderDocumentFile's authenticated route.
    if (isIdentityDocumentKey(String(row.item_key ?? ""))) return null;
    const path = row.storage_path;
    if (!path) return null;
    const { data: signed } = await this.client.storage
      .from("binder-documents")
      .createSignedUrl(String(path), DOCUMENT_SIGNED_URL_SECONDS);
    return signed?.signedUrl ?? null;
  }

  async getBinderDocumentFile(
    documentId: string,
  ): Promise<{ name: string; blob: Blob } | null> {
    const { data: row, error } = await this.client
      .from("hr_binder_documents")
      .select("file_name, mime_type")
      .eq("id", documentId)
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    if (error || !row) return null;
    // The edge function re-reads the row as the caller (RLS decides who
    // may see it), confirms the document is identity-class, and streams
    // the bytes. It answers application/octet-stream so functions.invoke
    // hands back a Blob; re-type it with the stored mime type for viewing.
    const { data, error: invokeError } = await this.client.functions.invoke(
      "binder-document-download",
      { body: { documentId } },
    );
    if (invokeError) {
      throw new Error(await binderDownloadErrorMessage(invokeError));
    }
    if (!(data instanceof Blob)) return null;
    const name = String((row as Record<string, unknown>).file_name ?? "");
    const mime = String((row as Record<string, unknown>).mime_type ?? "");
    const blob =
      mime && data.type !== mime ? new Blob([data], { type: mime }) : data;
    return { name: name || "document", blob };
  }

  async getEmergencyContact(staffId: string): Promise<StaffEmergencyContact | null> {
    const [row] = await this.emergencyContactRows(staffId);
    return row ? mapEmergencyContact(row) : null;
  }

  async saveEmergencyContact(
    staffId: string,
    input: EmergencyContactInput,
  ): Promise<StaffEmergencyContact> {
    validateEmergencyContact(input);
    const row = {
      agency_id: this.agencyId,
      staff_id: staffId,
      contact_name: input.contactName.trim(),
      relationship: input.relationship.trim(),
      phone: input.phone.trim(),
      alternate_phone: input.alternatePhone?.trim() ? input.alternatePhone.trim() : null,
      address: input.address?.trim() ? input.address.trim() : null,
      updated_by: this.userId,
    };
    const { data: existing } = await this.client
      .from("hr_emergency_contacts")
      .select("id")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .maybeSingle();
    if (existing) {
      const { data, error } = await this.client
        .from("hr_emergency_contacts")
        .update(row)
        .eq("id", String((existing as Record<string, unknown>).id))
        .select()
        .single();
      throwIf(error, "Could not save the emergency contact");
      return mapEmergencyContact(data as Record<string, unknown>);
    }
    const { data, error } = await this.client
      .from("hr_emergency_contacts")
      .insert(row)
      .select()
      .single();
    throwIf(error, "Could not save the emergency contact");
    return mapEmergencyContact(data as Record<string, unknown>);
  }

  /* --------------------- Performance records (build 3) ---------------- */

  async listPerformanceReviews(staffId: string): Promise<PerformanceReview[]> {
    const { data, error } = await this.client
      .from("hr_performance_reviews")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .order("review_date", { ascending: false });
    throwIf(error, "Could not load performance reviews");
    return (data ?? []).map(mapPerformanceReview);
  }

  async filePerformanceReview(
    input: PerformanceReviewInput,
  ): Promise<PerformanceReview> {
    validatePerformanceReviewInput(input);
    const { data, error } = await this.client
      .from("hr_performance_reviews")
      .insert({
        agency_id: this.agencyId,
        staff_id: input.staffId,
        review_date: input.reviewDate,
        period_start: input.periodStart,
        period_end: input.periodEnd,
        reviewer_id: this.userId,
        reviewer_name: input.reviewerName.trim(),
        rating: input.rating,
        strengths: input.strengths.trim(),
        growth_areas: input.growthAreas.trim(),
        goals: input.goals.trim(),
        state: "filed",
        supersedes_id: input.supersedesId ?? null,
      })
      .select()
      .single();
    throwIf(error, "Could not file the performance review");
    return mapPerformanceReview(data as Record<string, unknown>);
  }

  async acknowledgePerformanceReview(
    reviewId: string,
    signatureName: string,
  ): Promise<PerformanceReview> {
    validateAcknowledgmentSignature(signatureName);
    const { data, error } = await this.client
      .from("hr_performance_reviews")
      .update({
        state: "acknowledged",
        ack_signature_name: signatureName.trim(),
        ack_at: nowIso(),
      })
      .eq("id", reviewId)
      .eq("agency_id", this.agencyId)
      .eq("state", "filed")
      .select()
      .single();
    throwIf(error, "Could not acknowledge the review");
    return mapPerformanceReview(data as Record<string, unknown>);
  }

  async addPerformanceReviewResponse(
    reviewId: string,
    note: string,
  ): Promise<PerformanceReview> {
    validateReviewResponse(note);
    const { data, error } = await this.client
      .from("hr_performance_reviews")
      .update({ response_note: note.trim(), response_at: nowIso() })
      .eq("id", reviewId)
      .eq("agency_id", this.agencyId)
      .eq("state", "acknowledged")
      .is("response_note", null)
      .select()
      .single();
    throwIf(error, "Could not save the response");
    return mapPerformanceReview(data as Record<string, unknown>);
  }

  async listStaffCorrectiveActions(
    staffId: string,
  ): Promise<StaffCorrectiveAction[]> {
    const { data, error } = await this.client
      .from("hr_staff_corrective_actions")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .order("action_date", { ascending: false });
    throwIf(error, "Could not load corrective actions");
    return (data ?? []).map(mapStaffCorrectiveAction);
  }

  async fileStaffCorrectiveAction(
    input: StaffCorrectiveActionInput,
  ): Promise<StaffCorrectiveAction> {
    validateStaffCorrectiveActionInput(input);
    const { data, error } = await this.client
      .from("hr_staff_corrective_actions")
      .insert({
        agency_id: this.agencyId,
        staff_id: input.staffId,
        action_date: input.actionDate,
        issuer_id: this.userId,
        issuer_name: input.issuerName.trim(),
        level: input.level,
        description: input.description.trim(),
        expectations: input.expectations.trim(),
        follow_up_date: input.followUpDate || null,
        ack_state: "pending",
        outcome: "open",
        supersedes_id: input.supersedesId ?? null,
      })
      .select()
      .single();
    throwIf(error, "Could not file the corrective action");
    return mapStaffCorrectiveAction(data as Record<string, unknown>);
  }

  async acknowledgeStaffCorrectiveAction(
    actionId: string,
    ack: CorrectiveActionAckInput,
  ): Promise<StaffCorrectiveAction> {
    validateCorrectiveActionAck(ack);
    const patch =
      ack.kind === "signed"
        ? {
            ack_state: "signed",
            ack_signature_name: ack.signatureName.trim(),
            ack_at: nowIso(),
            witness_name: null,
          }
        : {
            ack_state: "declined",
            ack_signature_name: null,
            ack_at: nowIso(),
            witness_name: ack.witnessName.trim(),
          };
    const { data, error } = await this.client
      .from("hr_staff_corrective_actions")
      .update(patch)
      .eq("id", actionId)
      .eq("agency_id", this.agencyId)
      .eq("ack_state", "pending")
      .select()
      .single();
    throwIf(error, "Could not record the acknowledgment");
    return mapStaffCorrectiveAction(data as Record<string, unknown>);
  }

  async setStaffCorrectiveActionOutcome(
    actionId: string,
    outcome: CorrectiveActionOutcome,
    note: string,
    actorName: string,
  ): Promise<StaffCorrectiveAction> {
    validateCorrectiveActionOutcome(note);
    const { data, error } = await this.client
      .from("hr_staff_corrective_actions")
      .update({
        outcome,
        outcome_note: note.trim(),
        outcome_at: nowIso(),
        outcome_by_name: actorName,
      })
      .eq("id", actionId)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not update the outcome");
    return mapStaffCorrectiveAction(data as Record<string, unknown>);
  }

  /** Day rows for a set of requests, grouped by request id. */
  private async fetchTimeOffDays(
    requestIds: string[],
  ): Promise<Map<string, HrTimeOffRequestDay[]>> {
    const byRequest = new Map<string, HrTimeOffRequestDay[]>();
    if (requestIds.length === 0) return byRequest;
    const { data, error } = await this.client
      .from("hr_time_off_request_days")
      .select("*")
      .eq("agency_id", this.agencyId)
      .in("request_id", requestIds)
      .order("day_date", { ascending: true });
    throwIf(error, "Could not load the time-off days");
    for (const row of data ?? []) {
      const r = row as Record<string, unknown>;
      const key = String(r.request_id);
      const list = byRequest.get(key) ?? [];
      list.push(mapTimeOffDay(r));
      byRequest.set(key, list);
    }
    return byRequest;
  }

  /** One request with its day rows, or null when it cannot be read. */
  private async fetchTimeOffRequest(id: string): Promise<HrTimeOffRequest | null> {
    const { data, error } = await this.client
      .from("hr_time_off_requests")
      .select("*")
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    if (error || !data) return null;
    const days = await this.fetchTimeOffDays([id]);
    return mapTimeOff(data as Record<string, unknown>, days.get(id) ?? []);
  }

  private async appendTimeOffEvent(
    request: HrTimeOffRequest,
    event: HrTimeOffEvent["event"],
    note: string | null,
  ): Promise<void> {
    const { error } = await this.client.from("hr_time_off_events").insert({
      agency_id: this.agencyId,
      request_id: request.id,
      actor_id: this.userId,
      event,
      note,
    });
    throwIf(error, "Could not record the time-off history entry");
  }

  /** The signed-in member's home site in this agency (for request stamping). */
  private async ownSiteId(): Promise<string | null> {
    const { data, error } = await this.client
      .from("memberships")
      .select("site_id")
      .eq("agency_id", this.agencyId)
      .eq("user_id", this.userId)
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    const siteId = (data as Record<string, unknown>).site_id;
    return siteId == null ? null : String(siteId);
  }

  async listTimeOffRequests(scope: { staffId?: string }): Promise<HrTimeOffRequest[]> {
    let q = this.client
      .from("hr_time_off_requests")
      .select("*")
      .eq("agency_id", this.agencyId)
      .order("starts_on", { ascending: false });
    if (scope.staffId) q = q.eq("staff_id", scope.staffId);
    const { data, error } = await q;
    throwIf(error, "Could not load time-off requests");
    const rows = (data ?? []) as Record<string, unknown>[];
    const days = await this.fetchTimeOffDays(rows.map((r) => String(r.id)));
    return rows.map((r) => mapTimeOff(r, days.get(String(r.id)) ?? []));
  }

  async listTimeOffEvents(requestId: string): Promise<HrTimeOffEvent[]> {
    const { data, error } = await this.client
      .from("hr_time_off_events")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("request_id", requestId)
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load the time-off history");
    return (data ?? []).map(mapTimeOffEvent);
  }

  async createTimeOffRequest(input: HrTimeOffRequestInput): Promise<HrTimeOffRequest> {
    const problems = validateTimeOffRequest(input);
    if (problems.length > 0) throw new Error(problems.join(" "));
    const siteId = input.siteId ?? (await this.ownSiteId());
    const { data, error } = await this.client
      .rpc("submit_time_off_request", {
        p_agency_id: this.agencyId,
        p_site_id: siteId,
        p_kind: input.kind,
        p_starts_on: input.startsOn,
        p_ends_on: input.endsOn,
        p_reason: input.reason,
        p_days: input.days.map((day) => ({ day_date: day.date, hours: day.hours })),
      })
      .single();
    throwIf(error, "Could not submit the time-off request");
    return mapTimeOff(data as Record<string, unknown>, input.days);
  }

  async decideTimeOffRequest(
    id: string,
    approve: boolean,
    note?: string,
  ): Promise<HrTimeOffRequest> {
    const prev = await this.fetchTimeOffRequest(id);
    if (!prev) throw new Error("Time-off request not found");
    if (prev.staffId === this.userId) {
      throw new Error("Someone else must decide your own time off.");
    }
    assertCanDecideTimeOff(prev);
    const { data, error } = await this.client
      .from("hr_time_off_requests")
      .update({
        status: approve ? "approved" : "denied",
        decided_by: this.userId,
        decided_at: nowIso(),
        decision_note: note?.trim() ? note.trim() : null,
      })
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not decide the time-off request");
    const decided = mapTimeOff(data as Record<string, unknown>, prev.days);
    await this.appendTimeOffEvent(decided, approve ? "approved" : "denied", decided.decisionNote);
    // Approving a paid request debits the balance by the request's total
    // hours. Decisions are final — a reversal goes through
    // cancelTimeOffRequest, which posts the restoring adjustment.
    if (approve) await this.settleTimeOffLedger(prev, "debit");
    return (await this.fetchTimeOffRequest(id)) ?? decided;
  }

  async cancelTimeOffRequest(
    id: string,
    opts?: { reason?: string },
  ): Promise<HrTimeOffRequest> {
    const prev = await this.fetchTimeOffRequest(id);
    if (!prev) throw new Error("Time-off request not found");
    assertCanCancelTimeOff(prev, {
      byManager: prev.staffId !== this.userId,
      today: todayStamp(),
      reason: opts?.reason,
    });
    const reason = opts?.reason?.trim() ? opts.reason.trim() : null;
    const { data, error } = await this.client
      .from("hr_time_off_requests")
      .update({
        status: "cancelled",
        cancelled_by: this.userId,
        cancelled_at: nowIso(),
        cancel_reason: reason,
      })
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not cancel the time-off request");
    const cancelled = mapTimeOff(data as Record<string, unknown>, prev.days);
    await this.appendTimeOffEvent(cancelled, "cancelled", reason);
    // Cancelling an approved paid request restores the debited hours.
    if (prev.status === "approved") await this.settleTimeOffLedger(prev, "restore");
    return (await this.fetchTimeOffRequest(id)) ?? cancelled;
  }

  /**
   * Make sure a decided request is on the ledger, once. The database posts it
   * with the decision (20261230230000); until that migration is applied the
   * app posts it, under the same submission key. Hours that were never
   * charged are not given back.
   */
  private async settleTimeOffLedger(request: HrTimeOffRequest, step: "debit" | "restore"): Promise<void> {
    if (!leaveTypeDebitsBalance(request.kind)) return;
    const key = `time-off:${request.id}`;
    const posted = new Set(
      (await this.listLedgerEntries(request.staffId, { leaveType: request.kind })).map((e) => e.submissionKey),
    );
    if (posted.has(`${key}:${step}`) || (step === "restore" && !posted.has(`${key}:debit`))) return;
    try {
      await this.postLedgerEntry({
        staffId: request.staffId,
        leaveType: request.kind,
        ...(step === "debit" ? { used: request.totalHours } : { adjustment: request.totalHours }),
        note: step === "debit" ? `time-off ${request.id}` : `time-off restored ${request.id}`,
        submissionKey: `${key}:${step}`,
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== LEDGER_DUPLICATE_ERROR) throw error;
    }
  }

  async listReadinessRequirements(): Promise<HrReadinessRequirement[]> {
    const { data, error } = await this.client
      .from("hr_readiness_requirements")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("active", true)
      .order("label", { ascending: true });
    throwIf(error, "Could not load readiness requirements");
    return (data ?? []).map(mapRequirement);
  }

  async saveReadinessRequirement(input: HrReadinessRequirementInput): Promise<HrReadinessRequirement> {
    const row = {
      agency_id: this.agencyId,
      key: input.key,
      label: input.label,
      kind: input.kind,
      due_every_days: input.dueEveryDays,
      required_role_keys: input.requiredRoleKeys,
      active: input.active,
      // Omitted when not set, so saving works before 20261203120000 is applied.
      ...(input.dmhRequirementId === undefined
        ? {}
        : { dmh_requirement_id: input.dmhRequirementId, dmh_record_keys: input.dmhRecordKeys ?? [] }),
    };
    if (input.id) {
      const { data, error } = await this.client
        .from("hr_readiness_requirements")
        .update(row)
        .eq("id", input.id)
        .eq("agency_id", this.agencyId)
        .select()
        .single();
      throwIf(error, "Could not save the readiness requirement");
      return mapRequirement(data as Record<string, unknown>);
    }
    const { data, error } = await this.client
      .from("hr_readiness_requirements")
      .insert(row)
      .select()
      .single();
    throwIf(error, "Could not save the readiness requirement");
    return mapRequirement(data as Record<string, unknown>);
  }

  async getComplianceEvidence(staffId: string): Promise<ComplianceEvidence> {
    const evidence: ComplianceEvidence = {
      certs: [],
      trainings: [],
      delegations: [],
      docAcks: [],
    };
    // Certificates: live schema (staff_certificates.user_id, cert_name, expires_on).
    try {
      const { data, error } = await this.client
        .from("staff_certificates")
        .select("*")
        .eq("agency_id", this.agencyId)
        .eq("user_id", staffId);
      throwIf(error, "certificates");
      evidence.certs = (data ?? []).map((r: Record<string, unknown>) => ({
        key: String(r.cert_name ?? ""),
        name: String(r.cert_name ?? ""),
        expiresOn: String(r.expires_on ?? ""),
        requirementId: r.requirement_id == null ? null : String(r.requirement_id),
      }));
    } catch {
      // Best effort: evidence stays empty where the schema is unavailable.
    }
    // Trainings: best effort over training_requirements + training_signoffs.
    // Label resolution is unclear in the current schema, so topic_id doubles
    // as the evidence key and label; empty arrays are acceptable here.
    try {
      const { data, error } = await this.client
        .from("training_requirements")
        .select("id, topic_id, status, due_on")
        .eq("agency_id", this.agencyId)
        .eq("user_id", staffId)
        .eq("status", "complete");
      throwIf(error, "trainings");
      const reqs = (data ?? []) as Record<string, unknown>[];
      let signoffs: Record<string, unknown>[] = [];
      if (reqs.length) {
        const ids = reqs.map((r) => String(r.id));
        const so = await this.client
          .from("training_signoffs")
          .select("requirement_id, signed_on, next_due_on")
          .in("requirement_id", ids);
        if (!so.error) signoffs = (so.data ?? []) as Record<string, unknown>[];
      }
      const byReq = new Map(signoffs.map((s) => [String(s.requirement_id), s]));
      evidence.trainings = reqs.map((r) => {
        const so = byReq.get(String(r.id));
        return {
          key: String(r.topic_id ?? ""),
          label: String(r.topic_id ?? ""),
          completedOn: so ? String(so.signed_on ?? "") : "",
          nextDueOn: so
            ? so.next_due_on == null
              ? null
              : String(so.next_due_on)
            : r.due_on == null
              ? null
              : String(r.due_on),
        };
      });
    } catch {
      // Best effort only.
    }
    // Delegations: no delegation-completion table is visible in the schema, so
    // this stays empty until the domain workstream wires it up.
    // Document acknowledgments: join acks to hr_documents for the title key.
    try {
      const { data, error } = await this.client
        .from("hr_document_acks")
        .select("doc_id, acked_at")
        .eq("staff_id", staffId);
      throwIf(error, "acks");
      const acks = (data ?? []) as Record<string, unknown>[];
      const docIds = [...new Set(acks.map((a) => String(a.doc_id)))];
      const titles = new Map<string, string>();
      if (docIds.length) {
        const docs = await this.client
          .from("hr_documents")
          .select("id, title")
          .eq("agency_id", this.agencyId)
          .in("id", docIds);
        if (!docs.error) {
          for (const d of (docs.data ?? []) as Record<string, unknown>[]) {
            titles.set(String(d.id), String(d.title ?? ""));
          }
        }
      }
      evidence.docAcks = acks.map((a) => ({
        docKey: titles.get(String(a.doc_id)) ?? String(a.doc_id),
        ackedAt: String(a.acked_at ?? ""),
      }));
    } catch {
      // Best effort only.
    }
    return evidence;
  }

  /** Best-effort id -> display-name lookup for staffing pattern enrichment. */
  private async lookupDisplayNames(
    table: string,
    nameColumn: string,
    ids: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (!ids.length) return map;
    try {
      const { data, error } = await this.client
        .from(table)
        .select(`id, ${nameColumn}`)
        .in("id", ids);
      if (error || !data) return map;
      const rows = data as unknown as Array<Record<string, unknown>>;
      for (const row of rows) {
        const name = String(row[nameColumn] ?? "").trim();
        if (name) map.set(String(row.id), name);
      }
    } catch {
      // Best effort: rows render without names rather than failing the list.
    }
    return map;
  }

  async listStaffingPatterns(scope: { staffId?: string }): Promise<HrStaffingPattern[]> {
    let q = this.client
      .from("hr_staffing_patterns")
      .select("*")
      .eq("agency_id", this.agencyId)
      .order("staff_id", { ascending: true })
      .order("shift_label", { ascending: true });
    if (scope.staffId) q = q.eq("staff_id", scope.staffId);
    const { data, error } = await q;
    throwIf(error, "Could not load staffing patterns");
    const rows = (data ?? []).map(mapStaffingPattern);
    const staffIds = [...new Set(rows.map((p) => p.staffId))];
    const siteIds = [
      ...new Set(rows.map((p) => p.siteId).filter((s): s is string => s !== null)),
    ];
    const individualIds = [
      ...new Set(
        rows.map((p) => p.individualId).filter((s): s is string => s !== null),
      ),
    ];
    const [staffNames, siteNames, individualNames] = await Promise.all([
      this.lookupDisplayNames("profiles", "full_name", staffIds),
      this.lookupDisplayNames("sites", "name", siteIds),
      this.lookupDisplayNames("individuals", "full_name", individualIds),
    ]);
    for (const p of rows) {
      p.staffName = staffNames.get(p.staffId) ?? null;
      p.siteName = p.siteId ? (siteNames.get(p.siteId) ?? null) : null;
      p.individualName = p.individualId ? (individualNames.get(p.individualId) ?? null) : null;
    }
    return rows;
  }

  private staffingRow(input: HrStaffingPatternInput): Record<string, unknown> {
    return {
      agency_id: this.agencyId,
      site_id: input.siteId,
      staff_id: input.staffId,
      individual_id: input.individualId,
      shift_label: input.shiftLabel,
      days: input.days,
      windows: input.windows,
      weekly_hours: input.weeklyHours,
      service_tags: input.serviceTags,
      requires_isd_training: input.requiresIsdTraining,
      on_call: input.onCall,
      notes: input.notes,
      effective_from: input.effectiveFrom,
      effective_to: input.effectiveTo,
      active: input.active,
      created_by: this.userId,
    };
  }

  async createStaffingPattern(input: HrStaffingPatternInput): Promise<HrStaffingPattern> {
    const { data, error } = await this.client
      .from("hr_staffing_patterns")
      .insert(this.staffingRow(input))
      .select()
      .single();
    throwIf(error, "Could not create the staffing pattern");
    return mapStaffingPattern(data as Record<string, unknown>);
  }

  async updateStaffingPattern(
    id: string,
    patch: Partial<HrStaffingPatternInput>,
  ): Promise<HrStaffingPattern> {
    const row: Record<string, unknown> = {};
    if (patch.siteId !== undefined) row.site_id = patch.siteId;
    if (patch.staffId !== undefined) row.staff_id = patch.staffId;
    if (patch.individualId !== undefined) row.individual_id = patch.individualId;
    if (patch.shiftLabel !== undefined) row.shift_label = patch.shiftLabel;
    if (patch.days !== undefined) row.days = patch.days;
    if (patch.windows !== undefined) row.windows = patch.windows;
    if (patch.weeklyHours !== undefined) row.weekly_hours = patch.weeklyHours;
    if (patch.serviceTags !== undefined) row.service_tags = patch.serviceTags;
    if (patch.requiresIsdTraining !== undefined) row.requires_isd_training = patch.requiresIsdTraining;
    if (patch.onCall !== undefined) row.on_call = patch.onCall;
    if (patch.notes !== undefined) row.notes = patch.notes;
    if (patch.effectiveFrom !== undefined) row.effective_from = patch.effectiveFrom;
    if (patch.effectiveTo !== undefined) row.effective_to = patch.effectiveTo;
    if (patch.active !== undefined) row.active = patch.active;
    const { data, error } = await this.client
      .from("hr_staffing_patterns")
      .update(row)
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not update the staffing pattern");
    return mapStaffingPattern(data as Record<string, unknown>);
  }

  async setStaffingPatternActive(id: string, active: boolean): Promise<void> {
    const { error } = await this.client
      .from("hr_staffing_patterns")
      .update({ active })
      .eq("id", id)
      .eq("agency_id", this.agencyId);
    throwIf(error, "Could not update the staffing pattern");
  }

  /* ------------------------- PTO accrual policies ------------------------- */

  async listAccrualPolicies(): Promise<HrAccrualPolicy[]> {
    const { data, error } = await this.client
      .from("hr_accrual_policies")
      .select("*")
      .eq("agency_id", this.agencyId)
      .order("leave_type", { ascending: true })
      .order("effective_from", { ascending: false });
    throwIf(error, "Could not load accrual policies");
    return (data ?? []).map(mapAccrualPolicy);
  }

  private accrualPolicyRow(input: AccrualPolicyInput): Record<string, unknown> {
    return {
      agency_id: this.agencyId,
      leave_type: input.leaveType,
      tenure_bands: input.tenureBands,
      carryover_cap_hours: input.carryoverCapHours,
      carryover_basis: input.carryoverBasis,
      effective_from: input.effectiveFrom,
      effective_to: input.effectiveTo,
      active: true,
      created_by: this.userId,
    };
  }

  async createAccrualPolicy(input: AccrualPolicyInput): Promise<HrAccrualPolicy> {
    const problems = validateAccrualPolicy(input);
    if (problems.length > 0) throw new Error(problems.join(" "));
    const { data, error } = await this.client
      .from("hr_accrual_policies")
      .insert(this.accrualPolicyRow(input))
      .select()
      .single();
    throwIf(error, "Could not create the accrual policy");
    return mapAccrualPolicy(data as Record<string, unknown>);
  }

  async updateAccrualPolicy(
    id: string,
    patch: Partial<AccrualPolicyInput>,
  ): Promise<HrAccrualPolicy> {
    // Validate the merged policy, not just the patch.
    const { data: existing, error: fetchError } = await this.client
      .from("hr_accrual_policies")
      .select("*")
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .single();
    throwIf(fetchError, "Accrual policy not found");
    const merged = { ...mapAccrualPolicy(existing as Record<string, unknown>), ...patch };
    const problems = validateAccrualPolicy(merged);
    if (problems.length > 0) throw new Error(problems.join(" "));
    const row: Record<string, unknown> = { updated_at: nowIso() };
    if (patch.leaveType !== undefined) row.leave_type = patch.leaveType;
    if (patch.tenureBands !== undefined) row.tenure_bands = patch.tenureBands;
    if (patch.carryoverCapHours !== undefined) row.carryover_cap_hours = patch.carryoverCapHours;
    if (patch.carryoverBasis !== undefined) row.carryover_basis = patch.carryoverBasis;
    if (patch.effectiveFrom !== undefined) row.effective_from = patch.effectiveFrom;
    if (patch.effectiveTo !== undefined) row.effective_to = patch.effectiveTo;
    const { data, error } = await this.client
      .from("hr_accrual_policies")
      .update(row)
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not update the accrual policy");
    return mapAccrualPolicy(data as Record<string, unknown>);
  }

  async setAccrualPolicyActive(id: string, active: boolean): Promise<HrAccrualPolicy> {
    const { data, error } = await this.client
      .from("hr_accrual_policies")
      .update({ active, updated_at: nowIso() })
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not update the accrual policy");
    return mapAccrualPolicy(data as Record<string, unknown>);
  }

  /* ------------------------------ Leave ledger --------------------------- */

  async listLedgerEntries(
    staffId: string,
    opts: { leaveType?: LeaveType } = {},
  ): Promise<HrAccrualLedgerEntry[]> {
    let q = this.client
      .from("hr_accrual_ledger")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .order("period_start", { ascending: true })
      .order("created_at", { ascending: true });
    if (opts.leaveType) q = q.eq("leave_type", opts.leaveType);
    const { data, error } = await q;
    throwIf(error, "Could not load the leave ledger");
    return (data ?? []).map(mapLedgerEntry);
  }

  async postLedgerEntry(input: LedgerEntryInput): Promise<HrAccrualLedgerEntry> {
    const existing = await this.listLedgerEntries(input.staffId, {
      leaveType: input.leaveType,
    });
    // H-04: a genuine duplicate (same submission key, or a second reversal
    // of one original) is refused; a correction is a new submission.
    const duplicate = ledgerDuplicateError(existing, input);
    if (duplicate) throw new Error(duplicate);
    // Balances come from the full chain (originals + reversals).
    const balance =
      currentLeaveBalance(existing, input.leaveType) +
      (input.accrued ?? 0) -
      (input.used ?? 0) +
      (input.adjustment ?? 0);
    const { data, error } = await this.client
      .from("hr_accrual_ledger")
      .insert({
        agency_id: this.agencyId,
        staff_id: input.staffId,
        pay_period_id: input.payPeriodId ?? null,
        period_start: input.periodStart ?? todayStamp(),
        leave_type: input.leaveType,
        accrued: input.accrued ?? 0,
        used: input.used ?? 0,
        adjustment: input.adjustment ?? 0,
        balance,
        note: input.note ?? null,
        // created_by defaults to auth.uid() in the database (the actor).
        ...(input.reversesEntryId ? { reverses_entry_id: input.reversesEntryId } : {}),
        ...(input.submissionKey ? { submission_key: input.submissionKey } : {}),
      })
      .select()
      .single();
    if (error && (error as { code?: string }).code === "23505") {
      // The database's own duplicate guards (unique submission key / one
      // reversal per original) — the race the pre-check cannot see.
      throw new Error(
        input.reversesEntryId ? LEDGER_ALREADY_REVERSED_ERROR : LEDGER_DUPLICATE_ERROR,
      );
    }
    throwIf(error, "Could not post the ledger entry");
    return mapLedgerEntry(data as Record<string, unknown>);
  }

  async reverseLedgerEntry(entryId: string, reason: string): Promise<HrAccrualLedgerEntry> {
    const { data, error } = await this.client
      .from("hr_accrual_ledger")
      .select("*")
      .eq("id", entryId)
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    throwIf(error, "Could not load the ledger entry");
    if (!data) throw new Error(LEDGER_ENTRY_NOT_FOUND_ERROR);
    const original = mapLedgerEntry(data as Record<string, unknown>);
    const chain = await this.listLedgerEntries(original.staffId, {
      leaveType: original.leaveType,
    });
    const problems = validateLedgerReversal(chain, original, reason);
    if (problems.length > 0) throw new Error(problems.join(" "));
    return this.postLedgerEntry(buildLedgerReversal(original, reason));
  }

  async previewLeaveCarryover(basis: CarryoverBasis, year: number): Promise<LeaveCarryoverPreview> {
    const { data, error } = await this.client.rpc("preview_leave_carryover", {
      p_agency_id: this.agencyId,
      p_basis: basis,
      p_year: year,
    });
    throwIf(error, "Could not load the carryover list");
    return data as LeaveCarryoverPreview;
  }

  async runLeaveCarryover(basis: CarryoverBasis, year: number, fingerprint: string): Promise<LeaveCarryoverRun> {
    const { data, error } = await this.client.rpc("run_leave_carryover", {
      p_agency_id: this.agencyId,
      p_basis: basis,
      p_year: year,
      p_fingerprint: fingerprint,
    });
    throwIf(error, "Could not run the carryover");
    return data as LeaveCarryoverRun;
  }

  /* ----------------------------- Overtime rules --------------------------- */

  async getOvertimeRules(): Promise<HrOvertimeRules> {
    const { data, error } = await this.client
      .from("hr_overtime_rules")
      .select("*")
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    throwIf(error, "Could not load overtime rules");
    if (!data) {
      return {
        ...DEFAULT_OVERTIME_RULES,
        agencyId: this.agencyId,
        updatedBy: null,
        updatedAt: nowIso(),
      };
    }
    return mapOvertimeRules(data as Record<string, unknown>, this.agencyId);
  }

  async saveOvertimeRules(input: OvertimeRulesInput): Promise<HrOvertimeRules> {
    if (!(input.weeklyThresholdHours > 0)) {
      throw new Error("Weekly overtime threshold must be above 0 hours.");
    }
    if (input.dailyThresholdHours !== null && !(input.dailyThresholdHours > 0)) {
      throw new Error("Daily overtime threshold must be above 0 hours.");
    }
    if (!(input.seventhDayThresholdHours >= 0)) {
      throw new Error("Seventh-day overtime threshold cannot be negative.");
    }
    const { data, error } = await this.client
      .from("hr_overtime_rules")
      .upsert(
        {
          agency_id: this.agencyId,
          weekly_threshold_hours: input.weeklyThresholdHours,
          daily_threshold_hours: input.dailyThresholdHours,
          seventh_consecutive_day: input.seventhConsecutiveDay,
          seventh_day_threshold_hours: input.seventhDayThresholdHours,
          updated_by: this.userId,
          updated_at: nowIso(),
        },
        { onConflict: "agency_id" },
      )
      .select()
      .single();
    throwIf(error, "Could not save overtime rules");
    return mapOvertimeRules(data as Record<string, unknown>, this.agencyId);
  }

  /* ------------------------- D53: per-site pay rates ---------------------- */

  async listSitePayRates(): Promise<HrStaffSitePayRate[]> {
    const { data, error } = await this.client
      .from("hr_staff_site_pay_rates")
      .select(SITE_PAY_RATE_COLUMNS)
      .eq("agency_id", this.agencyId)
      .order("staff_id", { ascending: true })
      .order("site_id", { ascending: true });
    throwIf(error, "Could not load pay rates");
    return (data ?? []).map((r) => mapSitePayRate(r as Record<string, unknown>));
  }

  async setSitePayRate(staffId: string, siteId: string, hourlyRate: string): Promise<HrStaffSitePayRate> {
    const rate = normalizePayRate(hourlyRate);
    if (!staffId || !siteId) throw new Error("Choose a staff member and a site.");
    const { data, error } = await this.client
      .from("hr_staff_site_pay_rates")
      .upsert(
        {
          agency_id: this.agencyId,
          staff_id: staffId,
          site_id: siteId,
          // Sent as a string: PostgREST casts it to numeric without a float.
          hourly_rate: rate,
          updated_by: this.userId,
        },
        { onConflict: "agency_id,staff_id,site_id" },
      )
      .select(SITE_PAY_RATE_COLUMNS)
      .single();
    throwIf(error, "Could not save the pay rate");
    return mapSitePayRate(data as Record<string, unknown>);
  }

  async removeSitePayRate(staffId: string, siteId: string): Promise<void> {
    const { error } = await this.client
      .from("hr_staff_site_pay_rates")
      .delete()
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .eq("site_id", siteId);
    throwIf(error, "Could not remove the pay rate");
  }

  /* --------------------- T261: payroll employee numbers ------------------- */

  async listEmployeeNumbers(): Promise<HrStaffEmployeeNumber[]> {
    const { data, error } = await this.client
      .from("hr_staff_employee_numbers")
      .select(EMPLOYEE_NUMBER_COLUMNS)
      .eq("agency_id", this.agencyId)
      .order("employee_number", { ascending: true });
    if (error) throw new Error("Could not load employee numbers. Please try again.");
    return (data ?? []).map((r) => mapEmployeeNumber(r as Record<string, unknown>));
  }

  async setEmployeeNumber(staffId: string, employeeNumber: string | number): Promise<HrStaffEmployeeNumber> {
    const value = normalizeEmployeeNumber(employeeNumber);
    if (!staffId) throw new Error("Choose a staff member.");
    const { data, error } = await this.client.rpc("set_staff_employee_number", {
      p_agency_id: this.agencyId,
      p_staff_id: staffId,
      p_employee_number: value,
    });
    if (error) throw new Error(employeeNumberWriteMessage(error, value));
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
    // A write that answers with no row did not happen (never assume it did).
    if (!row || Number(row.employee_number) !== value) {
      throw new Error("Could not save the employee number. Please try again.");
    }
    return mapEmployeeNumber(row);
  }

  async ensureEmployeeNumbers(
    staffIds: string[],
  ): Promise<Pick<HrStaffEmployeeNumber, "staffId" | "employeeNumber">[]> {
    const ids = [...new Set(staffIds.filter(Boolean))];
    if (ids.length === 0) return [];
    const { data, error } = await this.client.rpc("ensure_staff_employee_numbers", {
      p_agency_id: this.agencyId,
      p_staff_ids: ids,
    });
    if (error) {
      throw new Error(
        error.code === "42501"
          ? "You don't have permission to export payroll."
          : "Could not assign employee numbers for the export. Please try again.",
      );
    }
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      staffId: String(r.staff_id),
      employeeNumber: Number(r.employee_number),
    }));
  }

  /* ------------------------------- Shift swaps --------------------------- */

  private async getSwap(id: string): Promise<HrShiftSwap> {
    const { data, error } = await this.client
      .from("hr_shift_swaps")
      .select("*")
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .single();
    throwIf(error, "Shift swap not found");
    return mapShiftSwap(data as Record<string, unknown>);
  }

  private async getShiftById(id: string): Promise<HrShift> {
    const { data, error } = await this.client
      .from("hr_shifts")
      .select("*")
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .single();
    throwIf(error, "Shift not found");
    return mapShift(data as Record<string, unknown>);
  }

  /** One staffer's shifts that could overlap [startsAt, endsAt). */
  private async shiftsOverlappingWindow(
    staffId: string,
    startsAt: string,
    endsAt: string,
  ): Promise<HrShift[]> {
    const { data, error } = await this.client
      .from("hr_shifts")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .lt("starts_at", endsAt)
      .gt("ends_at", startsAt);
    throwIf(error, "Could not load shifts for swap validation");
    return (data ?? []).map(mapShift);
  }

  async listShiftSwaps(
    scope: { staffId?: string; status?: ShiftSwapStatus } = {},
  ): Promise<HrShiftSwap[]> {
    let q = this.client
      .from("hr_shift_swaps")
      .select("*")
      .eq("agency_id", this.agencyId)
      .order("created_at", { ascending: false });
    if (scope.staffId) {
      q = q.or(`requester_id.eq.${scope.staffId},target_staff_id.eq.${scope.staffId}`);
    }
    if (scope.status) q = q.eq("status", scope.status);
    const { data, error } = await q;
    throwIf(error, "Could not load shift swaps");
    return (data ?? []).map(mapShiftSwap);
  }

  async createShiftSwap(input: ShiftSwapInput): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    if (input.onBehalfOfStaffId && input.onBehalfOfStaffId !== this.userId) {
      // T651: the server checks the manager's scope and every swap rule,
      // records who posted it and tells both people.
      const { data, error } = await this.client.rpc("post_shift_swap_for", {
        p_staff_id: input.onBehalfOfStaffId,
        p_offered_shift_id: input.offeredShiftId,
        p_requested_shift_id: input.requestedShiftId ?? null,
        p_target_staff_id: input.targetStaffId ?? null,
      });
      throwIf(error, "Could not post the shift swap");
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error("Could not post the shift swap.");
      return mapShiftSwap(row as Record<string, unknown>);
    }
    const offered = await this.getShiftById(input.offeredShiftId);
    const targetId = input.targetStaffId ?? null;
    if (targetId !== null && targetId === this.userId) {
      throw new Error("You can't offer a shift swap to yourself.");
    }
    if (targetId !== null) await this.assertSwapTargetInScope(targetId);
    const claimerShifts = targetId
      ? await this.shiftsOverlappingWindow(targetId, offered.startsAt, offered.endsAt)
      : [];
    let claimedShift: HrShift | null = null;
    if (input.requestedShiftId) {
      claimedShift = await this.getShiftById(input.requestedShiftId);
    }
    const requesterShifts = claimedShift
      ? await this.shiftsOverlappingWindow(
          this.userId,
          claimedShift.startsAt,
          claimedShift.endsAt,
        )
      : [];
    const problems = validateShiftSwap({
      offeredShift: offered,
      requesterId: this.userId,
      requesterShifts,
      claimerId: targetId ?? "unclaimed",
      claimerShifts,
      claimedShift,
      nowIso: nowIso(),
    });
    if (problems.length > 0) throw new Error(problems.join(" "));
    const { data, error } = await this.client
      .from("hr_shift_swaps")
      .insert({
        agency_id: this.agencyId,
        requester_id: this.userId,
        offered_shift_id: input.offeredShiftId,
        requested_shift_id: input.requestedShiftId ?? null,
        target_staff_id: targetId,
        status: "pending",
      })
      .select()
      .single();
    throwIf(error, "Could not create the shift swap");
    return mapShiftSwap(data as Record<string, unknown>);
  }

  async claimShiftSwap(
    id: string,
    claimerId: string,
    counterOfferShiftId?: string,
  ): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    const swap = await this.getSwap(id);
    if (swap.status !== "pending") {
      throw new Error("This shift swap is no longer open.");
    }
    if (claimerId === swap.requesterId) {
      throw new Error("You can't claim your own shift-swap posting.");
    }
    if (swap.targetStaffId !== null && swap.targetStaffId !== claimerId) {
      throw new Error("This shift was offered to someone else.");
    }
    if (swap.acceptedAt) throw new Error("You already accepted this swap.");
    const offered = await this.getShiftById(swap.offeredShiftId);
    const claimerShifts = await this.shiftsOverlappingWindow(
      claimerId,
      offered.startsAt,
      offered.endsAt,
    );
    let claimedShift: HrShift | null = null;
    if (counterOfferShiftId) {
      claimedShift = await this.getShiftById(counterOfferShiftId);
      if (claimedShift.staffId !== claimerId) {
        throw new Error("The counter-offered shift isn't assigned to you.");
      }
    } else if (swap.requestedShiftId) {
      claimedShift = await this.getShiftById(swap.requestedShiftId);
    }
    const requesterShifts = claimedShift
      ? await this.shiftsOverlappingWindow(
          swap.requesterId,
          claimedShift.startsAt,
          claimedShift.endsAt,
        )
      : [];
    const problems = validateShiftSwap({
      offeredShift: offered,
      requesterId: swap.requesterId,
      requesterShifts,
      claimerId,
      claimerShifts,
      claimedShift,
      nowIso: nowIso(),
    });
    if (problems.length > 0) throw new Error(problems.join(" "));
    const row: Record<string, unknown> = {
      target_staff_id: claimerId,
      updated_at: nowIso(),
    };
    if (counterOfferShiftId) row.requested_shift_id = counterOfferShiftId;
    const { data, error } = await this.client
      .from("hr_shift_swaps")
      .update(row)
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    // No row to change: someone else's answer landed between our read and this.
    if (error?.code === "PGRST116") {
      throw new Error("This swap changed while you were answering. It may have been accepted, withdrawn or decided already.");
    }
    throwIf(error, "Could not claim the shift swap");
    return mapShiftSwap(data as Record<string, unknown>);
  }

  async decideShiftSwap(
    id: string,
    approve: boolean,
    decidedBy: string,
    note?: string,
  ): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    const swap = await this.getSwap(id);
    if (swap.status !== "pending") {
      throw new Error("This shift swap has already been decided.");
    }
    if (approve) {
      if (!swap.targetStaffId) {
        throw new Error("This swap has no one to assign the shift to.");
      }
      // T585/D72: one transaction (approve_shift_swap) moves both shifts
      // and marks the swap approved — all of it lands or none of it does,
      // under the caller's own row-level security. Each person gets one
      // "swap approved" notice instead of a cancel + schedule pair.
      const { data, error } = await this.client.rpc("approve_shift_swap", {
        p_swap_id: id,
        p_note: note?.trim() ? note.trim() : null,
      });
      if (isTimeOffRefusal(error?.message)) throw new TimeOffConflictError(SWAP_ONTO_TIME_OFF);
      throwShiftRefusal(error);
      throwIf(error, "Could not approve the shift swap");
      const row = Array.isArray(data) ? data[0] : data;
      if (!row) throw new Error("Could not approve the shift swap.");
      return mapShiftSwap(row as Record<string, unknown>);
    }
    const now = nowIso();
    const { data, error } = await this.client
      .from("hr_shift_swaps")
      .update({
        status: approve ? "approved" : "denied",
        decided_by: decidedBy,
        decided_at: now,
        decision_note: note?.trim() ? note.trim() : null,
        updated_at: now,
      })
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not decide the shift swap");
    return mapShiftSwap(data as Record<string, unknown>);
  }

  async cancelShiftSwap(id: string): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    const swap = await this.getSwap(id);
    if (swap.status !== "pending") {
      throw new Error("Only a pending swap can be cancelled.");
    }
    const { data, error } = await this.client
      .from("hr_shift_swaps")
      .update({ status: "cancelled", updated_at: nowIso() })
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .select()
      .single();
    throwIf(error, "Could not cancel the shift swap");
    return mapShiftSwap(data as Record<string, unknown>);
  }

  /* ------------------------- kiosk time clock (Worker 3) ------------------ */
  /*
   * RLS NOTES (Worker 1's migration 20260916140000_hr_kiosk_timeclock):
   * - verify_kiosk_pin and resolve_kiosk_token are SECURITY DEFINER and
   *   granted to anon + authenticated; they are the ONLY data paths an
   *   unauthenticated kiosk device has (anon has no table policies).
   * - Token-hash/site lookups run inside resolve_kiosk_token; the store never
   *   sends or receives token hashes or raw tokens except the one-time raw
   *   token returned by generateKioskToken/rotateKioskToken.
   * - submitKioskPunch calls the SECURITY DEFINER RPC submit_kiosk_punch
   *   (migration 20260916140001_hr_kiosk_token_resolve) — never a direct
   *   insert. The RPC hashes the token server-side, requires an active
   *   token, stamps verification_method='kiosk_pin' (any client method is
   *   ignored), and the stamp_punch_remote trigger derives remote=false.
   *   The punch id returned by the RPC is read back for the caller.
   * - Known integration gaps (Worker 1/coordinator to resolve; the store
   *   attempts the documented writes and lets RLS enforce):
   *   1. reportMissedPunch: hr_missed_punch_reports_insert requires
   *      staff_id = auth.uid(); a manager cannot file for another staffer.
   */

  async verifyKioskCredential(
    rawToken: string,
    employeeNumber: string,
    ssnLast4: string,
  ): Promise<KioskVerifyResult> {
    // T262: the comparison happens ONLY inside the definer RPC, against the
    // live employee number and last 4. The kiosk never receives the last 4;
    // the token is hashed server-side; no site fields come back.
    const { data, error } = await this.client.rpc("verify_kiosk_credential", {
      p_token: rawToken,
      p_employee_number: employeeNumber.trim(),
      p_ssn_last4: ssnLast4,
    });
    throwIf(error, "Could not check the kiosk sign-in");
    return mapVerifyResult((data ?? {}) as VerifyKioskCredentialRow);
  }

  async resolveKioskToken(rawToken: string): Promise<KioskSite> {
    // Companion definer RPC (20260916140001_hr_kiosk_token_resolve): the raw
    // token is hashed inside the function and the response carries only
    // site/agency fields — never hashes, never staff data.
    const { data, error } = await this.client.rpc("resolve_kiosk_token", {
      p_token: rawToken,
    });
    throwIf(error, "Could not resolve kiosk token");
    const row = (data ?? {}) as {
      ok?: boolean;
      site_id?: string | null;
      site_name?: string | null;
      agency_id?: string | null;
    };
    if (!row.ok || row.site_id == null) {
      throw new Error("Invalid kiosk token.");
    }
    return {
      siteId: String(row.site_id),
      siteName: String(row.site_name ?? ""),
      agencyId: String(row.agency_id ?? this.agencyId),
    };
  }

  async kioskPunchState(token: string, pass: string): Promise<KioskPunchState> {
    // A2: pass-gated definer RPC (migration 20261213230000_kiosk_punch_state).
    // A sessionless kiosk gets ZERO rows from hr_punches (select is granted to
    // authenticated only), so this is the only honest source of "is this
    // person clocked in" on a kiosk device.
    const { data, error } = await this.client.rpc("kiosk_punch_state", {
      p_token: token,
      p_pass: pass,
    });
    throwIf(error, "Could not load your clock status");
    const row = (data ?? {}) as {
      ok?: boolean;
      staff_id?: string | null;
      punches?: { kind?: string; punched_at?: string }[] | null;
    };
    if (!row.ok || row.staff_id == null) {
      throw new Error(
        "This kiosk sign-in is not valid. Sign in again with your employee number and last 4.",
      );
    }
    const punches: GuardPunch[] = (row.punches ?? [])
      .filter((p) => p && typeof p.punched_at === "string" && typeof p.kind === "string")
      .map((p) => ({
        kind: p.kind as HrPunch["kind"],
        punchedAt: new Date(String(p.punched_at)).toISOString(),
      }));
    return kioskStateFromPunches(String(row.staff_id), punches);
  }

  async submitKioskPunch(
    token: string,
    input: KioskPunchInput,
  ): Promise<HrPunch> {
    // The RPC is the ONLY punch-writing path for kiosk devices (anon has no
    // table policies). verification_method is stamped 'kiosk_pin'
    // server-side; no client method is accepted or sent.
    // A2: guard against the SERVER's record of this person (the old guard
    // read hr_punches directly, which a sessionless kiosk sees as empty — so
    // a second clock-in went straight through).
    // Code ships with the Worker on merge; the migration is applied by hand.
    // Until kiosk_punch_state exists, punches keep flowing exactly as before
    // (unguarded) instead of every kiosk punch failing.
    let state: KioskPunchState | null = null;
    try {
      state = await this.kioskPunchState(token, input.pass);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (!/PGRST202|could not find the function|function .*kiosk_punch_state.* does not exist/i.test(message)) {
        throw err;
      }
    }
    if (state) {
      guardKioskPunchState(
        kioskStateFromPunches(state.staffId, state.punches, input.punchedAt),
        input.kind,
      );
    }
    const { data, error } = await this.client.rpc(
      "submit_kiosk_punch",
      buildSubmitKioskPunchParams(token, input),
    );
    throwIf(error, "Could not submit kiosk punch");
    const punchId = String(data);
    // The definer RPC returns only the new punch id; read the row back so
    // the caller gets the full HrPunch (verificationMethod, remote, ...).
    // A sessionless kiosk device may be RLS-blocked from the read — then
    // synthesize the row from what the RPC guarantees.
    const { data: row, error: fetchError } = await this.client
      .from("hr_punches")
      .select("*")
      .eq("id", punchId)
      .maybeSingle();
    // A2: the punch is already committed here. A failed read-back must NOT
    // throw — the kiosk would treat it as unsent, queue it and replay it.
    if (!fetchError && row) return mapPunch(row as Record<string, unknown>);
    return {
      id: punchId,
      agencyId: this.agencyId,
      siteId: null,
      staffId: input.staffId,
      kind: input.kind,
      punchedAt: input.punchedAt,
      source: "kiosk",
      note: input.note?.trim() ? input.note.trim() : null,
      shiftId: input.shiftId ?? null,
      serviceType:
        input.serviceType?.trim() ? input.serviceType.trim() : null,
      individualId: input.individualId ?? null,
      verificationMethod: "kiosk_pin",
      offline: input.offline,
      remote: false,
    };
  }

  async noteKioskLateClockIn(
    _token: string,
    _input: KioskLateClockInInput,
  ): Promise<boolean> {
    // The database adds the point when the punch is saved.
    return false;
  }

  /* ----------------- hub.remote_punch grants (Worker 1) ------------------ */
  /*
   * Per-staff permission grants (hr_staff_permission_grants): the grant is
   * what lets a staffer punch from a personal device instead of the house
   * kiosk. Writes need hub.manage_pay_settings (RLS); the staffer can read
   * their own row. Revocation is a soft delete (revoked_at), never a delete.
   */

  private mapRemoteGrant(
    r: Record<string, unknown>,
    employeeIdNumber: string | null,
  ): RemotePunchGrant {
    return {
      staffId: String(r.staff_id),
      grantedBy: r.granted_by == null ? null : String(r.granted_by),
      grantedAt: String(r.granted_at),
      employeeIdNumber,
    };
  }

  /** staffer -> employee ID number, from clock credentials (best effort). */
  private async remoteGrantIdNumbers(
    staffIds: string[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    if (!staffIds.length) return map;
    const { data, error } = await this.client
      .from("hr_clock_credentials")
      .select("staff_id, employee_id_number")
      .eq("agency_id", this.agencyId)
      .in("staff_id", staffIds);
    if (error || !data) return map;
    for (const r of data as Record<string, unknown>[]) {
      map.set(String(r.staff_id), String(r.employee_id_number ?? ""));
    }
    return map;
  }

  async hasRemotePunch(staffId: string): Promise<boolean> {
    const { data, error } = await this.client
      .from("hr_staff_permission_grants")
      .select("id")
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .eq("permission_key", "hub.remote_punch")
      .is("revoked_at", null)
      .maybeSingle();
    throwIf(error, "Could not check remote-punch access");
    return data != null;
  }

  async grantRemotePunch(
    staffId: string,
    grantedBy?: string,
  ): Promise<RemotePunchGrant> {
    const existing = await this.listRemotePunchGrants();
    const hit = existing.find((g) => g.staffId === staffId);
    if (hit) return hit;
    const { data, error } = await this.client
      .from("hr_staff_permission_grants")
      .insert({
        agency_id: this.agencyId,
        staff_id: staffId,
        permission_key: "hub.remote_punch",
        granted_by: grantedBy ?? this.userId,
      })
      .select()
      .single();
    throwIf(error, "Could not grant remote punching");
    const row = data as Record<string, unknown>;
    const ids = await this.remoteGrantIdNumbers([staffId]);
    return this.mapRemoteGrant(row, ids.get(staffId) ?? null);
  }

  async revokeRemotePunch(staffId: string): Promise<void> {
    const { error } = await this.client
      .from("hr_staff_permission_grants")
      .update({ revoked_at: nowIso(), revoked_by: this.userId })
      .eq("agency_id", this.agencyId)
      .eq("staff_id", staffId)
      .eq("permission_key", "hub.remote_punch")
      .is("revoked_at", null);
    throwIf(error, "Could not revoke remote punching");
  }

  async listRemotePunchGrants(): Promise<RemotePunchGrant[]> {
    const { data, error } = await this.client
      .from("hr_staff_permission_grants")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("permission_key", "hub.remote_punch")
      .is("revoked_at", null)
      .order("granted_at", { ascending: false });
    throwIf(error, "Could not load remote-punch grants");
    const rows = (data ?? []) as Record<string, unknown>[];
    const ids = await this.remoteGrantIdNumbers(
      rows.map((r) => String(r.staff_id)),
    );
    return rows.map((r) =>
      this.mapRemoteGrant(r, ids.get(String(r.staff_id)) ?? null),
    );
  }

  async suggestKioskShift(
    staffId: string,
    siteId: string,
  ): Promise<KioskShiftSuggestion | null> {
    const now = new Date();
    const stamp = todayStamp(now);
    const { from } = agencyDaysRange(centralTodayIso(new Date(now.getTime() - 86_400_000)));
    const shifts = await this.listShifts(from, agencyDaysRange(stamp).to, siteId);
    const mine = kioskShiftNow(shifts, staffId, now);
    if (mine) {
      return {
        shiftLabel: mine.title,
        serviceType: null,
        individualId: null,
        individualName: null,
        startsAt: mine.startsAt,
      };
    }
    const patterns = await this.listStaffingPatterns({ staffId });
    // The agency day's weekday, not the device's.
    const weekday = new Date(`${stamp}T12:00:00Z`).getUTCDay();
    const pattern = patterns.find(
      (p) =>
        p.active &&
        p.siteId === siteId &&
        p.days.includes(weekday) &&
        p.effectiveFrom <= stamp &&
        (p.effectiveTo == null || p.effectiveTo >= stamp),
    );
    if (!pattern) return null;
    return {
      shiftLabel: pattern.shiftLabel ?? "Scheduled shift",
      serviceType: pattern.serviceTags[0] ?? null,
      individualId: pattern.individualId,
      individualName: pattern.individualName ?? null,
      startsAt: pattern.windows[0] ? scheduledStartIso(stamp, pattern.windows[0].start) : null,
    };
  }

  async listKioskTokens(siteId?: string): Promise<HrKioskToken[]> {
    let q = this.client
      .from("hr_kiosk_tokens")
      .select(
        "id, agency_id, site_id, label, active, created_by, created_at, last_used_at, revoked_at",
      )
      .eq("agency_id", this.agencyId)
      .eq("active", true)
      .is("revoked_at", null)
      .order("created_at", { ascending: false });
    if (siteId) q = q.eq("site_id", siteId);
    const { data, error } = await q;
    throwIf(error, "Could not load kiosk tokens");
    return (data ?? []).map((r) => mapKioskToken(r as Record<string, unknown>));
  }

  async generateKioskToken(
    siteId: string,
    label: string,
  ): Promise<{ token: HrKioskToken; rawToken: string }> {
    // Raw token is generated client-side (32 random bytes hex); only its
    // sha256 hex is stored. The raw token is returned once for the admin to
    // enter on the kiosk device.
    const rawToken = randomTokenHex(32);
    const tokenHash = await sha256Hex(rawToken);
    const { data, error } = await this.client
      .from("hr_kiosk_tokens")
      .insert({
        agency_id: this.agencyId,
        site_id: siteId,
        label: label.trim() ? label.trim() : null,
        token_hash: tokenHash,
        active: true,
        created_by: this.userId,
      })
      .select(
        "id, agency_id, site_id, label, active, created_by, created_at, last_used_at, revoked_at",
      )
      .single();
    throwIf(error, "Could not generate kiosk token");
    return {
      token: mapKioskToken(data as Record<string, unknown>),
      rawToken,
    };
  }

  async revokeKioskToken(id: string): Promise<void> {
    const { error } = await this.client
      .from("hr_kiosk_tokens")
      .update({ revoked_at: nowIso(), active: false })
      .eq("id", id)
      .eq("agency_id", this.agencyId);
    throwIf(error, "Could not revoke kiosk token");
  }

  async rotateKioskToken(
    id: string,
  ): Promise<{ token: HrKioskToken; rawToken: string }> {
    const { data, error } = await this.client
      .from("hr_kiosk_tokens")
      .select(
        "id, agency_id, site_id, label, active, created_by, created_at, last_used_at, revoked_at",
      )
      .eq("id", id)
      .eq("agency_id", this.agencyId)
      .single();
    throwIf(error, "Could not load kiosk token");
    const current = mapKioskToken(data as Record<string, unknown>);
    if (!current.active || current.revokedAt) {
      throw new Error("This token is already revoked.");
    }
    await this.revokeKioskToken(id);
    return this.generateKioskToken(
      current.siteId,
      current.label ? `${current.label} (rotated ${todayStamp()})` : "",
    );
  }

  /* T262 clock sign-in admin: clock_sign_in_manage decides the seat (HR /
   * administrator with members.invite) and never returns the digits. */
  private async clockSignIn(
    action: "list" | "set" | "clear" | "unlock",
    staffId?: string,
    last4?: string,
  ): Promise<unknown> {
    const { data, error } = await this.client.rpc("clock_sign_in_manage", {
      p_agency: this.agencyId,
      p_action: action,
      p_staff: staffId ?? null,
      p_last4: last4 ?? null,
    });
    if (error) throw new Error(error.message || "Could not update clock sign-in.");
    return data;
  }

  async listClockSignIn(): Promise<ClockSignInStatus[]> {
    const rows = await this.clockSignIn("list");
    return (Array.isArray(rows) ? rows : []).map((r) => mapClockSignIn(r as Record<string, unknown>));
  }

  async setClockSsnLast4(staffId: string, last4: string): Promise<ClockSignInStatus> {
    const digits = normalizeSsnLast4(last4);
    return mapClockSignIn((await this.clockSignIn("set", staffId, digits)) as Record<string, unknown>);
  }

  async clearClockSsnLast4(staffId: string): Promise<ClockSignInStatus> {
    return mapClockSignIn((await this.clockSignIn("clear", staffId)) as Record<string, unknown>);
  }

  async unlockClockSignIn(staffId: string): Promise<ClockSignInStatus> {
    return mapClockSignIn((await this.clockSignIn("unlock", staffId)) as Record<string, unknown>);
  }

  private async listSitePunchesToday(
    siteId: string,
  ): Promise<Record<string, unknown>[]> {
    const { from, to } = openPunchWindow();
    const { data, error } = await this.client
      .from("hr_punches")
      .select("*")
      .eq("agency_id", this.agencyId)
      .eq("site_id", siteId)
      .gte("punched_at", from)
      .lte("punched_at", to)
      .order("punched_at", { ascending: true });
    throwIf(error, "Could not load site punches");
    return (data ?? []) as Record<string, unknown>[];
  }

  async listOpenPunches(siteId: string): Promise<HrPunch[]> {
    const rows = await this.listSitePunchesToday(siteId);
    const byStaff = new Map<string, Record<string, unknown>[]>();
    for (const r of rows) {
      const sid = String(r.staff_id);
      const list = byStaff.get(sid) ?? [];
      list.push(r);
      byStaff.set(sid, list);
    }
    const open: HrPunch[] = [];
    for (const staffRows of byStaff.values()) {
      const guards: GuardPunch[] = staffRows.map((r) => ({
        kind: r.kind as HrPunch["kind"],
        punchedAt: String(r.punched_at),
      }));
      if (!kioskSessionOpen(guards)) continue;
      const lastIn = [...staffRows]
        .filter((r) => r.kind === "in")
        .sort((a, b) => (String(a.punched_at) < String(b.punched_at) ? -1 : 1))
        .pop();
      if (lastIn) open.push(mapPunch(lastIn));
    }
    return open.sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : 1));
  }

  async listMissedPunchReports(scope?: {
    staffId?: string;
    siteId?: string;
    status?: HrMissedPunchReport["status"];
  }): Promise<HrMissedPunchReport[]> {
    let q = this.client
      .from("hr_missed_punch_reports")
      .select("*")
      .eq("agency_id", this.agencyId)
      .order("work_date", { ascending: false })
      .order("created_at", { ascending: false });
    if (scope?.staffId) q = q.eq("staff_id", scope.staffId);
    if (scope?.siteId) q = q.eq("site_id", scope.siteId);
    if (scope?.status) q = q.eq("status", scope.status);
    const { data, error } = await q;
    throwIf(error, "Could not load missed-punch reports");
    return (data ?? []).map((r) =>
      mapMissedReport(r as Record<string, unknown>),
    );
  }

  async reportMissedPunch(
    input: MissedPunchReportInput,
  ): Promise<HrMissedPunchReport> {
    validateMissedPunchInput(input);
    // RLS note: staff file their own reports (staff_id = auth.uid()).
    const { data, error } = await this.client
      .from("hr_missed_punch_reports")
      .insert({
        agency_id: this.agencyId,
        staff_id: input.staffId,
        site_id: input.siteId ?? null,
        work_date: input.workDate,
        claimed_in_at: input.claimedInAt ?? null,
        claimed_out_at: input.claimedOutAt ?? null,
        reason: input.reason.trim(),
        status: "pending",
      })
      .select()
      .single();
    throwIf(error, "Could not file the missed-punch report");
    return mapMissedReport(data as Record<string, unknown>);
  }

  async decideMissedPunchReport(
    id: string,
    approve: boolean,
    note?: string,
  ): Promise<HrMissedPunchReport> {
    // Time exception system: a denial needs a note the employee can read
    // (the database refuses one without it too).
    if (missedPunchDenyNeedsNote(approve, note)) throw new Error(MISSED_PUNCH_DENY_NOTE_REQUIRED);
    // One transaction in the database: the punches, their correction records
    // and the decision all save, or none do.
    const { data, error } = await this.client.rpc("decide_missed_punch_report", {
      p_report_id: id,
      p_approve: approve,
      p_note: note?.trim() ? note.trim() : null,
    });
    throwIf(error, "Could not decide the missed-punch report");
    return mapMissedReport(data as Record<string, unknown>);
  }

  async listTimeExceptions(range: { from: string; to: string }): Promise<TimeException[]> {
    // Derived server-side (private.derive_time_exceptions) for exactly the
    // houses the caller's scope covers; the statuses are joined here by the
    // one shared rule (buildTimeExceptions).
    const { data, error } = await this.client.rpc("list_time_exceptions", {
      p_from: range.from,
      p_to: range.to,
    });
    throwIf(error, "Could not load time exceptions");
    return timeExceptionsFromPayload((data ?? {}) as Record<string, unknown>, range);
  }

  async acknowledgeTimeException(exceptionKey: string, note: string): Promise<TimeExceptionAck> {
    if (!note.trim()) throw new Error(TIME_EXCEPTION_ACK_NOTE_REQUIRED);
    const { data, error } = await this.client.rpc("acknowledge_time_exception", {
      p_key: exceptionKey,
      p_note: note.trim(),
    });
    throwIf(error, "Could not acknowledge the exception");
    return mapTimeExceptionAck(data as Record<string, unknown>);
  }

  async getPunchRules(): Promise<HrPunchRules> {
    const { data, error } = await this.client
      .from("hr_punch_rules")
      .select("*")
      .eq("agency_id", this.agencyId)
      .maybeSingle();
    throwIf(error, "Could not load punch rules");
    return data
      ? mapPunchRules(data as Record<string, unknown>, this.agencyId)
      : defaultPunchRules(this.agencyId);
  }

  async savePunchRules(
    patch: Partial<
      Pick<
        HrPunchRules,
        | "roundingMinutes"
        | "roundingApplies"
        | "graceMinutes"
        | "autoClockoutBufferMinutes"
        | "autoApprovalScoreThreshold"
      >
    >,
  ): Promise<HrPunchRules> {
    assertPunchRulesPatch(patch);
    const current = await this.getPunchRules();
    const merged: HrPunchRules = {
      ...current,
      ...patch,
      agencyId: this.agencyId,
      updatedBy: this.userId,
      updatedAt: nowIso(),
    };
    const { data, error } = await this.client
      .from("hr_punch_rules")
      .upsert(
        {
          agency_id: this.agencyId,
          rounding_minutes: merged.roundingMinutes,
          rounding_applies: merged.roundingApplies,
          grace_minutes: merged.graceMinutes,
          auto_clockout_buffer_minutes: merged.autoClockoutBufferMinutes,
          auto_approval_score_threshold: merged.autoApprovalScoreThreshold,
          updated_by: merged.updatedBy,
          updated_at: merged.updatedAt,
        },
        { onConflict: "agency_id" },
      )
      .select()
      .single();
    throwIf(error, "Could not save punch rules");
    return mapPunchRules(data as Record<string, unknown>, this.agencyId);
  }
}

/* ------------------------ localStorage implementation -------------------- */

const LOCAL_KEY = "complyrer.hr.v1";

interface LocalBucket {
  shifts: HrShift[];
  punches: HrPunch[];
  corrections: HrPunchCorrection[];
  periods: HrPayPeriod[];
  approvals: HrTimecardApproval[];
  /** T108/T109: append-only timecard decision history (absent in older buckets). */
  timecardEvents: HrTimecardEvent[];
  documents: HrDocument[];
  acks: HrDocumentAck[];
  timeOff: HrTimeOffRequest[];
  /** TIME-OFF: append-only status history for time-off requests. */
  timeOffEvents: HrTimeOffEvent[];
  requirements: HrReadinessRequirement[];
  patterns: HrStaffingPattern[];
  /** True once the Evergreen demo seed has been written (so a user who clears all patterns doesn't get them back). */
  staffingSeeded?: boolean;
  /** True once the Evergreen demo hub seed (time off, shifts, leave ledger) has been written into this bucket. */
  demoHubSeeded?: boolean;
  /** Compliance evidence projections by staff id (local only; the hosted store reads the live tables instead). */
  evidence: Record<string, ComplianceEvidence>;
  /** True once the Evergreen demo readiness seed (requirements + evidence) has been written into this bucket. */
  demoReadinessSeeded?: boolean;
  /** True once the Evergreen demo accountability seed (one unassigned published shift) has been written into this bucket. */
  demoAccountabilitySeeded?: boolean;
  /* HR-PHASE2 */
  policies: HrAccrualPolicy[];
  ledger: HrAccrualLedgerEntry[];
  /** Leave carryover runs (mirrors private.leave_carryover_runs). */
  carryoverRuns?: { basis: CarryoverBasis; year: number; run: LeaveCarryoverRun }[];
  overtimeRules: HrOvertimeRules | null;
  /** D53: per-site pay rates (mirrors hr_staff_site_pay_rates). */
  payRates: HrStaffSitePayRate[];
  /** T638: current close decisions (absent in older buckets). */
  closeOverrides?: HrPayPeriodCloseOverride[];
  /** T261: payroll employee numbers (mirrors hr_staff_employee_numbers). */
  employeeNumbers: HrStaffEmployeeNumber[];
  /** T261: every number ever issued and to whom (numbers are never reused). */
  employeeNumberLedger: { employeeNumber: number; staffId: string }[];
  swaps: HrShiftSwap[];
  /* Kiosk time clock (Worker 3) */
  kioskTokens: LocalKioskTokenRow[];
  /** Legacy PIN credentials: only the remote-punch list's ID numbers read them now. */
  credentials: LocalCredentialRow[];
  /** T262: HR-entered SSN last 4 (local demo/test mirror of private.hr_staff_ssn_last4). */
  ssnLast4: LocalSsnLast4Row[];
  /** T262: per-number lockouts (mirror of private.hr_kiosk_credential_lockouts). */
  credentialLockouts: LocalCredentialLockoutRow[];
  /** T262: clock passes, digest only (mirror of private.hr_kiosk_clock_passes). */
  clockPasses: LocalClockPassRow[];
  /** T262: kiosk sign-in audit (mirror of hr_kiosk_audit). Never holds a last 4. */
  kioskAudit: LocalKioskAuditRow[];
  /** Display-name hints for the local kiosk (test seed only; not a DB column). */
  kioskDisplayNames?: Record<string, string>;
  missedReports: HrMissedPunchReport[];
  /** Time exception system: stored acknowledgments (mirrors hr_time_exception_acks). */
  timeExceptionAcks: TimeExceptionAck[];
  punchRules: HrPunchRules | null;
  /** True once the kiosk test seed has been written (tests only). */
  kioskTestSeeded?: boolean;
  /* hub.remote_punch grants: active + revoked rows (revocation is soft). */
  remoteGrants: LocalGrantRow[];
  /* NEW-HIRE-BINDER: agency template override (null = seeded default),
   * per-staff binder snapshots by staff id, wallet documents, and
   * emergency contacts by staff id. Reads merge across this agency's
   * buckets (an upload saved in the staff member's own session must show
   * in HR's), newest updatedAt wins — the agencyShifts pattern. */
  binderTemplate: BinderTemplate | null;
  /** Build 2: role-preset template overrides by preset key (absent = the
   *  seeded starter preset). The agency default rides binderTemplate. */
  binderPresets: Record<string, BinderTemplate>;
  binders: Record<string, StaffBinder>;
  binderDocuments: BinderDocument[];
  binderRequests: BinderRequest[];
  emergencyContacts: Record<string, StaffEmergencyContact>;
  /** True once the Evergreen demo binder seed has been written. */
  demoBinderSeeded?: boolean;
  /** Wave 7I: true once pre-7I demo policy shells got their starter bodies. */
  demoBinderBodiesFilled?: boolean;
  /** Wave 7I: true once the starter policy library seed has run for
   *  this (non-demo) agency bucket — seeded once, only into an empty
   *  library, so an agency's own document choices are never undone. */
  starterDocumentsSeeded?: boolean;
  /* PERFORMANCE (build 3): per-staff reviews + corrective actions.
   * Reads merge across buckets like the binder; newest updatedAt wins. */
  performanceReviews: PerformanceReview[];
  staffCorrectiveActions: StaffCorrectiveAction[];
  /** True once the Evergreen demo performance seed has been written. */
  demoPerformanceSeeded?: boolean;
}

/** Local hub.remote_punch grant row (mirrors hr_staff_permission_grants). */
interface LocalGrantRow {
  staffId: string;
  permissionKey: string;
  grantedBy: string | null;
  grantedAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

/** Local kiosk token row: metadata + the sha256 hex of the raw token. */
interface LocalKioskTokenRow extends HrKioskToken {
  tokenHash: string;
  /** Display hint for the seeded site; not a DB column. */
  siteName?: string;
}

/** Legacy local credential row (pre-T262 PIN store); only its ID number is read. */
interface LocalCredentialRow extends HrClockCredential {
  displayName?: string;
  pinHash?: string;
}

interface LocalSsnLast4Row {
  agencyId: string;
  staffId: string;
  last4: string;
  updatedBy: string | null;
  updatedAt: string;
}

interface LocalCredentialLockoutRow {
  agencyId: string;
  employeeNumber: string;
  failedAttempts: number;
  lockedUntil: string | null;
}

interface LocalClockPassRow {
  passHash: string;
  tokenId: string;
  staffId: string;
  issuedAt: string;
  expiresAt: string;
}

export interface LocalKioskAuditRow {
  agencyId: string;
  siteId: string | null;
  tokenId: string | null;
  employeeNumber: string;
  event: "credential_ok" | "credential_failed" | "credential_locked" | "credential_missing";
  detail: string | null;
  attemptedAt: string;
}

function emptyBucket(): LocalBucket {
  return {
    shifts: [],
    punches: [],
    corrections: [],
    periods: [],
    approvals: [],
    timecardEvents: [],
    documents: [],
    acks: [],
    timeOff: [],
    timeOffEvents: [],
    requirements: [],
    patterns: [],
    policies: [],
    ledger: [],
    overtimeRules: null,
    payRates: [],
    employeeNumbers: [],
    employeeNumberLedger: [],
    swaps: [],
    kioskTokens: [],
    credentials: [],
    ssnLast4: [],
    credentialLockouts: [],
    clockPasses: [],
    kioskAudit: [],
    missedReports: [],
    timeExceptionAcks: [],
    punchRules: null,
    remoteGrants: [],
    evidence: {},
    binderTemplate: null,
    binderPresets: {},
    binders: {},
    binderDocuments: [],
    binderRequests: [],
    emergencyContacts: {},
    performanceReviews: [],
    staffCorrectiveActions: [],
  };
}

/* ------------------------- demo staffing seed (local) ---------------------- */
/* Fictional staffing patterns for the Evergreen demo agency, localStorage
 * only. Every row is clearly fictional (Demo Staff N, Demo Individual A.., Demo
 * House North/South, notes prefixed "DEMO — ") and never uses real names or
 * phone numbers. */

function seedDemoStaffingPatterns(): HrStaffingPattern[] {
  const demoId = (n: number) => `demo-pattern-${String(n).padStart(2, "0")}`;
  const rows: Array<
    Omit<HrStaffingPattern, "id" | "agencyId" | "weeklyHours">
  > = [];
  const split = [
    { start: "07:30", end: "08:30" },
    { start: "16:30", end: "17:30" },
  ];

  // ~8 CSS-style rows: split-shift In-Home Respite / Community Networking.
  const cssRows: Array<{
    staff: string;
    client: string;
    days: number[];
    tags: string[];
    isd: boolean;
    onCall: boolean;
  }> = [
    { staff: "Demo Staff 1", client: "Demo Individual A", days: [1, 2, 3, 4, 5], tags: ["In-Home Respite"], isd: true, onCall: false },
    { staff: "Demo Staff 2", client: "Demo Individual B", days: [1, 2, 3, 4, 5], tags: ["In-Home Respite"], isd: false, onCall: true },
    { staff: "Demo Staff 3", client: "Demo Individual C", days: [1, 3, 5], tags: ["Community Networking"], isd: true, onCall: false },
    { staff: "Demo Staff 4", client: "Demo Individual D", days: [2, 4], tags: ["Community Networking", "In-Home Respite"], isd: false, onCall: false },
    { staff: "Demo Staff 5", client: "Demo Individual E", days: [1, 2, 3, 4, 5], tags: ["In-Home Respite"], isd: false, onCall: false },
    { staff: "Demo Staff 6", client: "Demo Individual F", days: [6, 0], tags: ["Community Networking"], isd: false, onCall: true },
    { staff: "Demo Staff 7", client: "Demo Individual G", days: [1, 3, 5], tags: ["In-Home Respite"], isd: false, onCall: false },
    { staff: "Demo Staff 8", client: "Demo Individual H", days: [2, 4], tags: ["In-Home Respite"], isd: true, onCall: false },
  ];
  cssRows.forEach((r) => {
    rows.push({
      siteId: null,
      staffId: `demo-staff-${r.staff.split(" ").pop()}`,
      staffName: r.staff,
      individualId: null,
      individualName: r.client,
      siteName: null,
      shiftLabel: "CSS split shift",
      days: r.days,
      windows: split,
      serviceTags: r.tags,
      requiresIsdTraining: r.isd,
      onCall: r.onCall,
      notes: "DEMO — example community-support-services pattern",
      effectiveFrom: "2026-09-01",
      effectiveTo: null,
      active: true,
    });
  });

  // ~6 LPMM-style rows: residential house coverage, three shifts, two houses.
  const houses = [
    { siteName: "Demo House North", staff: ["Demo Staff 9", "Demo Staff 10", "Demo Staff 11"] },
    { siteName: "Demo House South", staff: ["Demo Staff 12", "Demo Staff 13", "Demo Staff 14"] },
  ];
  const houseShifts = [
    { label: "1st shift", windows: [{ start: "07:00", end: "15:00" }] },
    { label: "2nd shift", windows: [{ start: "15:00", end: "23:00" }] },
    { label: "Overnight", windows: [{ start: "23:00", end: "07:00" }] },
  ];
  houses.forEach((house, h) => {
    houseShifts.forEach((shift, s) => {
      rows.push({
        siteId: null,
        staffId: `demo-staff-${9 + h * 3 + s}`,
        staffName: house.staff[s],
        individualId: null,
        individualName: null,
        siteName: house.siteName,
        shiftLabel: shift.label,
        days: [1, 2, 3, 4, 5],
        windows: shift.windows,
        serviceTags: ["Residential"],
        requiresIsdTraining: shift.label === "Overnight",
        onCall: false,
        notes: "DEMO — example residential house coverage",
        effectiveFrom: "2026-09-01",
        effectiveTo: null,
        active: true,
      });
    });
  });

  return rows.map((r, i) => ({
    ...r,
    id: demoId(i + 1),
    agencyId: EVERGREEN_DEMO_AGENCY_ID,
    weeklyHours: computePatternWeeklyHours(r.days, r.windows),
  }));
}

/* --------------------- demo hub seed (time off + shifts) ------------------ */
/* Fictional hub data for the Evergreen demo agency, localStorage only: an
 * Earned Time Off accrual policy, three months of ledger balances for the
 * seven demo staff (padId 201–207 in seed.ts), one approved and one pending
 * time-off request, and published shifts for the current week at both demo
 * houses (padId 11/12). Dates are relative to today so the coverage board
 * and Who's-out views open populated whenever the demo is visited. */

const DEMO_STAFF_IDS = {
  sarah: "00000000-0000-4000-8000-000000000201",
  james: "00000000-0000-4000-8000-000000000202",
  alex: "00000000-0000-4000-8000-000000000203",
  taylor: "00000000-0000-4000-8000-000000000204",
  jordan: "00000000-0000-4000-8000-000000000205",
  casey: "00000000-0000-4000-8000-000000000206",
  cameron: "00000000-0000-4000-8000-000000000207",
} as const;
const DEMO_CEDAR_ID = "00000000-0000-4000-8000-000000000011";
const DEMO_WILLOW_ID = "00000000-0000-4000-8000-000000000012";

function demoDayIso(offsetDays: number, from = new Date()): string {
  const base = centralTodayIso(from);
  const ms = Date.parse(`${base}T12:00:00Z`) + offsetDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

function demoMonthStartIso(monthsAgo: number): string {
  const [year, month] = centralTodayIso().split("-").map(Number);
  const first = new Date(Date.UTC(year, (month || 1) - 1 - monthsAgo, 1));
  return first.toISOString().slice(0, 10);
}

function seedDemoHubData(): Pick<
  LocalBucket,
  "policies" | "ledger" | "timeOff" | "timeOffEvents" | "shifts"
> {
  const agencyId = EVERGREEN_DEMO_AGENCY_ID;
  const today = demoDayIso(0);
  const sunday = demoDayIso(-new Date(`${today}T12:00:00Z`).getUTCDay());

  const policies: HrAccrualPolicy[] = [
    {
      id: "policy-demo-eto",
      agencyId,
      leaveType: "pto",
      tenureBands: [
        { minYears: 0, maxYears: 2, hoursPerPeriod: 3.08 },
        { minYears: 2, maxYears: 5, hoursPerPeriod: 4.62 },
        { minYears: 5, maxYears: null, hoursPerPeriod: 6.15 },
      ],
      carryoverCapHours: 80,
      carryoverBasis: "calendar_year",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
      active: true,
      createdBy: DEMO_STAFF_IDS.sarah,
      createdAt: "2026-01-02T15:00:00.000Z",
      updatedAt: "2026-01-02T15:00:00.000Z",
    },
  ];

  // Three monthly accruals per person. Jordan's current-month entry carries
  // the 16 hours his approved request below uses, so his balance is lower.
  const accruals: Array<{ staffId: string; slug: string; monthly: number; usedThisMonth: number }> = [
    { staffId: DEMO_STAFF_IDS.sarah, slug: "sarah", monthly: 24, usedThisMonth: 0 },
    { staffId: DEMO_STAFF_IDS.james, slug: "james", monthly: 24, usedThisMonth: 0 },
    { staffId: DEMO_STAFF_IDS.alex, slug: "alex", monthly: 16, usedThisMonth: 0 },
    { staffId: DEMO_STAFF_IDS.taylor, slug: "taylor", monthly: 16, usedThisMonth: 0 },
    { staffId: DEMO_STAFF_IDS.jordan, slug: "jordan", monthly: 16, usedThisMonth: 16 },
    { staffId: DEMO_STAFF_IDS.casey, slug: "casey", monthly: 16, usedThisMonth: 0 },
    { staffId: DEMO_STAFF_IDS.cameron, slug: "cameron", monthly: 20, usedThisMonth: 0 },
  ];
  const ledger: HrAccrualLedgerEntry[] = [];
  for (const person of accruals) {
    let balance = 0;
    for (let monthsAgo = 2; monthsAgo >= 0; monthsAgo -= 1) {
      const used = monthsAgo === 0 ? person.usedThisMonth : 0;
      balance += person.monthly - used;
      ledger.push({
        id: `ledger-demo-${person.slug}-${monthsAgo}`,
        agencyId,
        staffId: person.staffId,
        payPeriodId: null,
        periodStart: demoMonthStartIso(monthsAgo),
        leaveType: "pto",
        accrued: person.monthly,
        used,
        adjustment: 0,
        balance,
        note:
          used > 0
            ? "Monthly accrual; includes hours used for approved Earned Time Off."
            : "Monthly accrual.",
        createdAt: `${demoMonthStartIso(monthsAgo)}T06:00:00.000Z`,
      });
    }
  }

  const jordanCreated = `${demoDayIso(-5)}T14:00:00.000Z`;
  const jordanDecided = `${demoDayIso(-2)}T15:00:00.000Z`;
  const taylorCreated = `${demoDayIso(-1)}T16:00:00.000Z`;
  const timeOff: HrTimeOffRequest[] = [
    {
      id: "timeoff-demo-jordan",
      agencyId,
      siteId: DEMO_WILLOW_ID,
      staffId: DEMO_STAFF_IDS.jordan,
      kind: "pto",
      startsOn: demoDayIso(1),
      endsOn: demoDayIso(4),
      status: "approved",
      reason: "Visiting family in Kansas City.",
      days: [
        { date: demoDayIso(1), hours: 8 },
        { date: demoDayIso(4), hours: 8 },
      ],
      totalHours: 16,
      decidedBy: DEMO_STAFF_IDS.james,
      decidedAt: jordanDecided,
      decisionNote: "Coverage confirmed with Casey.",
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      createdAt: jordanCreated,
      updatedAt: jordanDecided,
    },
    {
      id: "timeoff-demo-taylor",
      agencyId,
      siteId: DEMO_CEDAR_ID,
      staffId: DEMO_STAFF_IDS.taylor,
      kind: "pto",
      startsOn: demoDayIso(8),
      endsOn: demoDayIso(8),
      status: "pending",
      reason: "Family appointment in St. Louis.",
      days: [{ date: demoDayIso(8), hours: 8 }],
      totalHours: 8,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      cancelledBy: null,
      cancelledAt: null,
      cancelReason: null,
      createdAt: taylorCreated,
      updatedAt: taylorCreated,
    },
  ];
  const timeOffEvents: HrTimeOffEvent[] = [
    { id: "timeoff-event-demo-jordan-1", agencyId, requestId: "timeoff-demo-jordan", actorId: DEMO_STAFF_IDS.jordan, event: "submitted", note: null, createdAt: jordanCreated },
    { id: "timeoff-event-demo-jordan-2", agencyId, requestId: "timeoff-demo-jordan", actorId: DEMO_STAFF_IDS.james, event: "approved", note: "Coverage confirmed with Casey.", createdAt: jordanDecided },
    { id: "timeoff-event-demo-taylor-1", agencyId, requestId: "timeoff-demo-taylor", actorId: DEMO_STAFF_IDS.taylor, event: "submitted", note: null, createdAt: taylorCreated },
  ];

  // Published shifts for the current (Sunday-start) week. Cedar Sunday and
  // Willow Saturday are deliberately left without shifts, so the coverage
  // board still shows days to fill.
  const sundayDate = new Date(`${sunday}T12:00:00Z`);
  const shift = (
    slug: string,
    siteId: string,
    staffId: string,
    dayOffset: number,
    start: string,
    end: string,
    title: string,
    createdBy: string,
    endDayOffset = dayOffset,
  ): HrShift => ({
    id: `shift-demo-${slug}`,
    agencyId,
    siteId,
    staffId,
    title,
    startsAt: `${demoDayIso(dayOffset, sundayDate)}T${start}`,
    endsAt: `${demoDayIso(endDayOffset, sundayDate)}T${end}`,
    status: "published",
    notes: null,
    createdBy,
  });
  const day = ["13:00:00.000Z", "21:00:00.000Z"] as const; // 8a–4p Central
  const shifts: HrShift[] = [
    shift("cedar-alex-mon", DEMO_CEDAR_ID, DEMO_STAFF_IDS.alex, 1, day[0], day[1], "Day shift", DEMO_STAFF_IDS.sarah),
    shift("cedar-alex-wed", DEMO_CEDAR_ID, DEMO_STAFF_IDS.alex, 3, day[0], day[1], "Day shift", DEMO_STAFF_IDS.sarah),
    shift("cedar-alex-fri", DEMO_CEDAR_ID, DEMO_STAFF_IDS.alex, 5, day[0], day[1], "Day shift", DEMO_STAFF_IDS.sarah),
    shift("cedar-alex-sat", DEMO_CEDAR_ID, DEMO_STAFF_IDS.alex, 6, "12:00:00.000Z", "20:00:00.000Z", "Day shift — community outing", DEMO_STAFF_IDS.sarah),
    shift("cedar-taylor-tue", DEMO_CEDAR_ID, DEMO_STAFF_IDS.taylor, 2, day[0], day[1], "Day shift", DEMO_STAFF_IDS.sarah),
    shift("cedar-taylor-thu", DEMO_CEDAR_ID, DEMO_STAFF_IDS.taylor, 4, day[0], day[1], "Day shift", DEMO_STAFF_IDS.sarah),
    shift("cedar-taylor-sat", DEMO_CEDAR_ID, DEMO_STAFF_IDS.taylor, 6, "20:00:00.000Z", "04:00:00.000Z", "Evening shift", DEMO_STAFF_IDS.sarah, 7),
    shift("cedar-cameron-wed", DEMO_CEDAR_ID, DEMO_STAFF_IDS.cameron, 3, "14:00:00.000Z", "18:00:00.000Z", "Nurse visit", DEMO_STAFF_IDS.sarah),
    shift("willow-jordan-mon", DEMO_WILLOW_ID, DEMO_STAFF_IDS.jordan, 1, day[0], day[1], "Day shift", DEMO_STAFF_IDS.james),
    shift("willow-jordan-wed", DEMO_WILLOW_ID, DEMO_STAFF_IDS.jordan, 3, day[0], day[1], "Day shift", DEMO_STAFF_IDS.james),
    shift("willow-jordan-thu", DEMO_WILLOW_ID, DEMO_STAFF_IDS.jordan, 4, day[0], day[1], "Day shift", DEMO_STAFF_IDS.james),
    shift("willow-casey-sun", DEMO_WILLOW_ID, DEMO_STAFF_IDS.casey, 0, day[0], day[1], "Day shift", DEMO_STAFF_IDS.james),
    shift("willow-casey-tue", DEMO_WILLOW_ID, DEMO_STAFF_IDS.casey, 2, day[0], day[1], "Day shift", DEMO_STAFF_IDS.james),
    shift("willow-casey-fri", DEMO_WILLOW_ID, DEMO_STAFF_IDS.casey, 5, day[0], day[1], "Day shift", DEMO_STAFF_IDS.james),
  ];

  return { policies, ledger, timeOff, timeOffEvents, shifts };
}

/**
 * One deliberately UNASSIGNED published shift for the Evergreen demo
 * agency (Cedar House, Friday evening of the current week), so the
 * Scheduling board's shift-accountability lines include an "Unowned"
 * shift next to the staffed ones. Friday already carries a staffed day
 * shift and Saturday an evening shift, so this row marks no new day as
 * scheduled — it only leaves one published window without an owner.
 */
function seedDemoOpenShift(): HrShift {
  const today = demoDayIso(0);
  const sunday = demoDayIso(-new Date(`${today}T12:00:00Z`).getUTCDay());
  const sundayDate = new Date(`${sunday}T12:00:00Z`);
  return {
    id: "shift-demo-cedar-open-fri",
    agencyId: EVERGREEN_DEMO_AGENCY_ID,
    siteId: DEMO_CEDAR_ID,
    staffId: null,
    title: "Evening shift",
    startsAt: `${demoDayIso(5, sundayDate)}T20:00:00.000Z`,
    endsAt: `${demoDayIso(6, sundayDate)}T04:00:00.000Z`,
    status: "published",
    notes: null,
    createdBy: DEMO_STAFF_IDS.sarah,
  };
}

/* --------------------- demo readiness seed (local) ----------------------- */
/* Fictional readiness requirements + per-staff compliance evidence for the
 * Evergreen demo agency, localStorage only, so the personal-compliance
 * surfaces (Overview strip/card, mobile home card, Hub → My Compliance,
 * and the Overview's per-house team lines) show real roll-ups in the demo
 * instead of "No requirements assigned". Dates are relative to today, so
 * the designed statuses hold whenever the demo is visited:
 *   - Sarah (administrator): everything current except her HIPAA training,
 *     due in about two weeks — her strip reads 75% with 1 item coming up.
 *   - James (house manager, Willow): fully current.
 *   - Alex (DSP, Cedar): CPR certification expired about two weeks ago —
 *     the one Cedar staff member who needs attention.
 *   - Taylor (DSP, Cedar): fully current.
 *   - Casey (DSP, Willow): abuse-prevention training due in about three
 *     weeks — due soon only, so Willow's team line stays all-current.
 *   - Jordan (DSP, Willow): fully current.
 *   - Cameron (nurse, Cedar): handbook acknowledgment signed about a year
 *     ago, renewal due in about two weeks — 1 attention item of his own,
 *     but due-soon counts as current in the team rule, so Cedar's team
 *     line shows only Alex needing attention.
 * CPR is agency-wide (residential-care norm); TB screening and a valid
 * driver's license are scoped to the direct-care roles. */

const DIRECT_CARE_ROLE_KEYS = ["dsp", "house_manager", "nurse"];
const ALL_DEMO_ROLE_KEYS = ["administrator", ...DIRECT_CARE_ROLE_KEYS];

function seedDemoReadinessData(): {
  requirements: HrReadinessRequirement[];
  evidence: Record<string, ComplianceEvidence>;
} {
  const agencyId = EVERGREEN_DEMO_AGENCY_ID;
  const requirements: HrReadinessRequirement[] = [
    {
      id: "req-demo-abuse-training",
      agencyId,
      key: "abuse",
      dmhRequirementId: "abuse-neglect-training-annual",
      dmhRecordKeys: ["chk-5-13"],
      label: "Abuse, neglect & exploitation training",
      kind: "training",
      dueEveryDays: 365,
      requiredRoleKeys: ALL_DEMO_ROLE_KEYS,
      active: true,
    },
    {
      id: "req-demo-hipaa-training",
      agencyId,
      key: "hipaa",
      label: "Annual HIPAA & confidentiality training",
      kind: "training",
      dueEveryDays: 365,
      requiredRoleKeys: ALL_DEMO_ROLE_KEYS,
      active: true,
    },
    {
      id: "req-demo-cpr",
      agencyId,
      key: "cpr",
      dmhRequirementId: "first-aid-cpr-biennial",
      dmhRecordKeys: ["CPR", "CPR & First Aid"],
      label: "CPR & First Aid certification",
      kind: "certificate",
      dueEveryDays: 730,
      requiredRoleKeys: ALL_DEMO_ROLE_KEYS,
      active: true,
    },
    {
      id: "req-demo-handbook",
      agencyId,
      key: "handbook",
      label: "Employee handbook acknowledgment",
      kind: "acknowledgment",
      dueEveryDays: 365,
      requiredRoleKeys: ALL_DEMO_ROLE_KEYS,
      active: true,
    },
    {
      id: "req-demo-tb",
      agencyId,
      key: "tb",
      label: "TB screening",
      kind: "certificate",
      dueEveryDays: 365,
      requiredRoleKeys: DIRECT_CARE_ROLE_KEYS,
      active: true,
    },
    {
      id: "req-demo-license",
      agencyId,
      key: "driver",
      label: "Valid driver's license",
      kind: "certificate",
      dueEveryDays: null,
      requiredRoleKeys: DIRECT_CARE_ROLE_KEYS,
      active: true,
    },
  ];

  const cpr = (expiresInDays: number): ComplianceEvidence["certs"][number] => ({
    key: "CPR & First Aid",
    name: "CPR & First Aid Certification",
    expiresOn: demoDayIso(expiresInDays),
  });
  const license = (): ComplianceEvidence["certs"][number] => ({
    key: "Driver's License",
    name: "Driver's License",
    expiresOn: demoDayIso(400),
  });
  const tb = (): ComplianceEvidence["certs"][number] => ({
    key: "TB Screening",
    name: "TB Screening",
    expiresOn: demoDayIso(200),
  });
  const hipaa = (
    completedDaysAgo: number,
    dueInDays: number,
  ): ComplianceEvidence["trainings"][number] => ({
    key: "hipaa",
    label: "HIPAA & Confidentiality Training",
    completedOn: demoDayIso(-completedDaysAgo),
    nextDueOn: demoDayIso(dueInDays),
  });
  const abuse = (
    completedDaysAgo: number,
    dueInDays: number,
  ): ComplianceEvidence["trainings"][number] => ({
    key: "abuse",
    label: "Abuse, Neglect & Exploitation Training",
    completedOn: demoDayIso(-completedDaysAgo),
    nextDueOn: demoDayIso(dueInDays),
  });
  const handbook = (
    ackedDaysAgo: number,
  ): ComplianceEvidence["docAcks"][number] => ({
    docKey: "Employee Handbook",
    ackedAt: `${demoDayIso(-ackedDaysAgo)}T15:00:00.000Z`,
  });
  /** Fully-current direct-care evidence; overrides create the stories above. */
  const directCare = (
    overrides: Partial<ComplianceEvidence> = {},
  ): ComplianceEvidence => ({
    certs: [cpr(300), license(), tb()],
    trainings: [hipaa(90, 275), abuse(60, 305)],
    delegations: [],
    docAcks: [handbook(30)],
    ...overrides,
  });

  const evidence: Record<string, ComplianceEvidence> = {
    // Administrator: no TB/license requirements; HIPAA renewal is the one
    // item coming up (due in ~15 days), everything else current.
    [DEMO_STAFF_IDS.sarah]: {
      certs: [cpr(300)],
      trainings: [hipaa(350, 15), abuse(100, 265)],
      delegations: [],
      docAcks: [handbook(40)],
    },
    [DEMO_STAFF_IDS.james]: directCare({
      trainings: [hipaa(80, 285), abuse(45, 320)],
      docAcks: [handbook(25)],
    }),
    // Cedar's one needs-attention story: CPR lapsed ~12 days ago.
    [DEMO_STAFF_IDS.alex]: directCare({
      certs: [cpr(-12), license(), tb()],
    }),
    [DEMO_STAFF_IDS.taylor]: directCare({
      certs: [cpr(240), license(), tb()],
      trainings: [hipaa(120, 245), abuse(30, 335)],
    }),
    [DEMO_STAFF_IDS.jordan]: directCare({
      trainings: [hipaa(70, 295), abuse(110, 255)],
      docAcks: [handbook(35)],
    }),
    // Due-soon training only — counts as current in the team rule.
    [DEMO_STAFF_IDS.casey]: directCare({
      trainings: [hipaa(90, 275), abuse(345, 20)],
    }),
    // Handbook ack from ~350 days ago: renewal due in ~15 days, so the
    // item is due soon on his own list but current for the team line.
    [DEMO_STAFF_IDS.cameron]: directCare({
      docAcks: [handbook(350)],
    }),
  };

  return { requirements, evidence };
}

/* --------------------- demo new-hire-binder seed (local) ------------------ */
/* Fictional binder content for the Evergreen demo agency: the HR policy
 * documents the binder's acknowledgment items read (with every demo staff
 * member's signature), one binder per staff member snapshotted from the
 * default template, wallet documents in a believable spread of states,
 * and emergency contacts. Names are the demo staff's own; phone numbers
 * use the fictional 555 range. */

const DEMO_STAFF_NAMES: Record<string, string> = {
  [DEMO_STAFF_IDS.sarah]: "Sarah Mitchell",
  [DEMO_STAFF_IDS.james]: "James Wilson",
  [DEMO_STAFF_IDS.alex]: "Alex Morgan",
  [DEMO_STAFF_IDS.taylor]: "Taylor Reed",
  [DEMO_STAFF_IDS.jordan]: "Jordan Lee",
  [DEMO_STAFF_IDS.casey]: "Casey Adams",
  [DEMO_STAFF_IDS.cameron]: "Cameron Price",
};

/* The demo library IS the starter library (wave 7I): same twelve
 * titles, same readable bodies — the demo used to seed title-only
 * shells a signer could not read. Keys/titles come from
 * STARTER_POLICY_DOCUMENTS so the demo and a provisioned agency agree. */
const DEMO_POLICY_DOCS: Array<{ key: string; title: string; body: string }> =
  STARTER_POLICY_DOCUMENTS.map((doc) => ({
    key: doc.key,
    title: doc.title,
    body: doc.body,
  }));

/** Wallet ("document") item keys from the default template, in order. */
const DEMO_WALLET_ITEMS = [
  "fcsr-record",
  "background-authorization",
  "fcsr-registration",
  "ee01-voluntary-info",
  "interview-packet",
  "resume",
  "mvr",
  "direct-deposit",
  "missouri-w4",
  "federal-w4",
  "offer-letter",
  "job-description",
  "benefits-enrollment",
  "education-record",
] as const;

function seedDemoBinderData(): {
  documents: HrDocument[];
  acks: HrDocumentAck[];
  binders: Record<string, StaffBinder>;
  binderDocuments: BinderDocument[];
  emergencyContacts: Record<string, StaffEmergencyContact>;
  evidenceCerts: Record<string, ComplianceEvidence["certs"]>;
} {
  const agencyId = EVERGREEN_DEMO_AGENCY_ID;
  const staffIds = Object.values(DEMO_STAFF_IDS);
  const slugOf = (id: string) =>
    Object.entries(DEMO_STAFF_IDS).find(([, v]) => v === id)?.[0] ?? id;

  const documents: HrDocument[] = DEMO_POLICY_DOCS.map((doc) => ({
    id: `doc-demo-policy-${doc.key}`,
    agencyId,
    title: doc.title,
    category: "policy",
    body: doc.body,
    fileUrl: null,
    requiresAck: true,
    active: true,
  }));
  const acks: HrDocumentAck[] = staffIds.flatMap((staffId, si) =>
    DEMO_POLICY_DOCS.map((doc, di) => ({
      id: `ack-demo-${slugOf(staffId)}-${doc.key}`,
      docId: `doc-demo-policy-${doc.key}`,
      staffId,
      ackedAt: `${demoDayIso(-(20 + si * 3 + di))}T15:00:00.000Z`,
      signatureName: DEMO_STAFF_NAMES[staffId],
    })),
  );

  const binders: Record<string, StaffBinder> = {};
  for (const staffId of staffIds) {
    binders[staffId] = {
      id: `binder-demo-${slugOf(staffId)}`,
      agencyId,
      staffId,
      sections: JSON.parse(
        JSON.stringify(DEFAULT_BINDER_TEMPLATE.sections),
      ) as StaffBinder["sections"],
      createdAt: `${demoDayIso(-45)}T09:00:00.000Z`,
      updatedAt: `${demoDayIso(-2)}T09:00:00.000Z`,
    };
  }

  // The spread: Sarah + James fully verified; Alex missing his FCSR
  // registration; Jordan's direct deposit + resume still awaiting
  // verification; Taylor missing her education record; Casey missing
  // his MVR; Cameron complete on paper (his gap is the emergency
  // contact below).
  const missing: Record<string, string[]> = {
    [DEMO_STAFF_IDS.alex]: ["fcsr-registration"],
    [DEMO_STAFF_IDS.taylor]: ["education-record"],
    [DEMO_STAFF_IDS.casey]: ["mvr"],
  };
  const awaiting: Record<string, string[]> = {
    [DEMO_STAFF_IDS.jordan]: ["direct-deposit", "resume"],
  };
  const binderDocuments: BinderDocument[] = [];
  for (const staffId of staffIds) {
    const slug = slugOf(staffId);
    const verifierId =
      staffId === DEMO_STAFF_IDS.sarah ? DEMO_STAFF_IDS.james : DEMO_STAFF_IDS.sarah;
    DEMO_WALLET_ITEMS.forEach((itemKey, ii) => {
      if ((missing[staffId] ?? []).includes(itemKey)) return;
      const uploadedAt = `${demoDayIso(-(28 - ii))}T10:00:00.000Z`;
      const onFile = (awaiting[staffId] ?? []).includes(itemKey);
      binderDocuments.push({
        id: `binderdoc-demo-${slug}-${itemKey}`,
        agencyId,
        binderId: `binder-demo-${slug}`,
        staffId,
        itemKey,
        fileName: `${itemKey}.pdf`,
        fileSize: 84_000 + ii * 3_100,
        mimeType: "application/pdf",
        storagePath: null,
        dataUrl: null,
        obtainedOn:
          itemKey === "mvr" ? demoDayIso(-26) : null,
        status: onFile ? "on_file" : "verified",
        uploadedBy: staffId,
        uploadedByName: DEMO_STAFF_NAMES[staffId],
        uploadedAt,
        verifiedBy: onFile ? null : verifierId,
        verifiedByName: onFile ? null : DEMO_STAFF_NAMES[verifierId],
        verifiedAt: onFile ? null : `${demoDayIso(-(26 - ii))}T11:00:00.000Z`,
        returnNote: null,
        createdAt: uploadedAt,
        updatedAt: uploadedAt,
      });
    });
  }

  const contactNames: Record<string, [string, string]> = {
    [DEMO_STAFF_IDS.sarah]: ["Daniel Mitchell", "Spouse"],
    [DEMO_STAFF_IDS.james]: ["Renee Wilson", "Spouse"],
    [DEMO_STAFF_IDS.alex]: ["Marcus Morgan", "Brother"],
    [DEMO_STAFF_IDS.taylor]: ["Priya Reed", "Sister"],
    [DEMO_STAFF_IDS.jordan]: ["Sam Lee", "Father"],
    [DEMO_STAFF_IDS.casey]: ["Jamie Adams", "Partner"],
  };
  const emergencyContacts: Record<string, StaffEmergencyContact> = {};
  staffIds.forEach((staffId, i) => {
    const entry = contactNames[staffId];
    if (!entry) return; // Cameron: no contact on file — his one binder gap.
    emergencyContacts[staffId] = {
      id: `emergency-demo-${slugOf(staffId)}`,
      agencyId,
      staffId,
      contactName: entry[0],
      relationship: entry[1],
      phone: `573-555-014${i}`,
      alternatePhone: null,
      address: null,
      updatedBy: staffId,
      createdAt: `${demoDayIso(-40)}T09:00:00.000Z`,
      updatedAt: `${demoDayIso(-40)}T09:00:00.000Z`,
    };
  });

  // Certificate evidence for the binder's linked items the readiness
  // seed doesn't carry (L1MA, insulin, CPI, Relias driving). Everyone is
  // current; Sarah (administrator) also gains the driver's license her
  // readiness set doesn't require but her binder lists.
  const evidenceCerts: Record<string, ComplianceEvidence["certs"]> = {};
  for (const staffId of staffIds) {
    evidenceCerts[staffId] = [
      { key: "L1MA", name: "Level 1 Medication Aide (L1MA)", expiresOn: demoDayIso(500) },
      { key: "Insulin", name: "Insulin Administration", expiresOn: demoDayIso(450) },
      { key: "CPI", name: "Crisis Prevention (CPI)", expiresOn: demoDayIso(380) },
      {
        key: "Relias Driving",
        name: "Relias Driving Certificate",
        expiresOn: demoDayIso(300),
      },
    ];
  }
  evidenceCerts[DEMO_STAFF_IDS.sarah].push({
    key: "Driver's License",
    name: "Driver's License",
    expiresOn: demoDayIso(600),
  });

  return { documents, acks, binders, binderDocuments, emergencyContacts, evidenceCerts };
}

/* ----------------- demo performance-records seed (local) -------------- */
/* Fictional performance file for the Evergreen demo agency (build 3):
 * Jordan Lee has a review filed and awaiting his acknowledgment; Casey
 * Adams's review is acknowledged with his response note attached;
 * Taylor Reed carries a written warning for late shift documentation,
 * signed, its outcome still open with a follow-up date ahead. Dates are
 * relative to today, like the other demo seeds, and the rows are
 * written into every demo bucket (identical ids dedupe on merge). */

function seedDemoPerformanceData(): {
  reviews: PerformanceReview[];
  actions: StaffCorrectiveAction[];
} {
  const agencyId = EVERGREEN_DEMO_AGENCY_ID;
  const james = DEMO_STAFF_IDS.james;
  const sarah = DEMO_STAFF_IDS.sarah;
  const quarterStart = demoMonthStartIso(3);
  const quarterEnd = (() => {
    // The last day of last month: the first of this month, stepped back.
    const first = new Date(`${demoMonthStartIso(0)}T12:00:00Z`);
    first.setUTCDate(0);
    return first.toISOString().slice(0, 10);
  })();

  const reviews: PerformanceReview[] = [
    {
      id: "perfreview-demo-jordan",
      agencyId,
      staffId: DEMO_STAFF_IDS.jordan,
      reviewDate: demoDayIso(-6),
      periodStart: quarterStart,
      periodEnd: quarterEnd,
      reviewerId: james,
      reviewerName: DEMO_STAFF_NAMES[james],
      rating: "Developing",
      strengths:
        "Builds genuine rapport with the Individuals at Willow House and is consistently reliable for shift coverage.",
      growthAreas:
        "ISP data entries are sometimes finished after the shift ends; entries need to be completed during the shift they describe.",
      goals:
        "Complete all ISP data before the end of each shift for the next 60 days; confirm with the house manager at the weekly check-in.",
      state: "filed",
      ackSignatureName: null,
      ackAt: null,
      responseNote: null,
      responseAt: null,
      supersedesId: null,
      createdAt: `${demoDayIso(-6)}T14:00:00.000Z`,
      updatedAt: `${demoDayIso(-6)}T14:00:00.000Z`,
    },
    {
      id: "perfreview-demo-casey",
      agencyId,
      staffId: DEMO_STAFF_IDS.casey,
      reviewDate: demoDayIso(-13),
      periodStart: quarterStart,
      periodEnd: quarterEnd,
      reviewerId: james,
      reviewerName: DEMO_STAFF_NAMES[james],
      rating: "Meets expectations",
      strengths:
        "Careful, unhurried medication passes and clear, factual shift notes that the next shift can act on.",
      growthAreas:
        "Double-check the med count at shift change even when the outgoing count looks right.",
      goals:
        "Keep MAR accuracy at 100% through the next review period and mentor new staff on the count routine.",
      state: "acknowledged",
      ackSignatureName: DEMO_STAFF_NAMES[DEMO_STAFF_IDS.casey],
      ackAt: `${demoDayIso(-12)}T09:30:00.000Z`,
      responseNote:
        "Thanks for the feedback — I will keep using the two-person count at shift change like we discussed.",
      responseAt: `${demoDayIso(-12)}T09:32:00.000Z`,
      supersedesId: null,
      createdAt: `${demoDayIso(-13)}T15:00:00.000Z`,
      updatedAt: `${demoDayIso(-12)}T09:32:00.000Z`,
    },
  ];

  const actions: StaffCorrectiveAction[] = [
    {
      id: "perfaction-demo-taylor",
      agencyId,
      staffId: DEMO_STAFF_IDS.taylor,
      actionDate: demoDayIso(-9),
      issuerId: sarah,
      issuerName: DEMO_STAFF_NAMES[sarah],
      level: "Written warning",
      description:
        "Shift documentation for October 14, 16, and 19 was submitted one to two days after the shifts ended, outside the same-day documentation standard.",
      expectations:
        "All shift notes and ISP data are completed before the end of the shift they cover. Any barrier to same-day documentation is raised with the house manager during the shift, not after it.",
      followUpDate: demoDayIso(21),
      ackState: "signed",
      ackSignatureName: DEMO_STAFF_NAMES[DEMO_STAFF_IDS.taylor],
      ackAt: `${demoDayIso(-9)}T16:45:00.000Z`,
      witnessName: null,
      outcome: "open",
      outcomeNote: null,
      outcomeAt: null,
      outcomeByName: null,
      supersedesId: null,
      createdAt: `${demoDayIso(-9)}T16:30:00.000Z`,
      updatedAt: `${demoDayIso(-9)}T16:45:00.000Z`,
    },
  ];

  return { reviews, actions };
}

type LocalRoot = Record<string, Record<string, LocalBucket>>;

const PERIOD_LOCKED = "This pay period is locked. Reopen it first.";
const PERIOD_EXPORTED = "This pay period was already sent to payroll. Reopen it first.";
/** Mirrors private.punch_lock_reason for an approved timecard (T111: no return path). */

/** "a clock-in at Dec 9, 2026, 12:13 AM" — mirrors private.describe_punch. */
function describeLocalPunch(kind: HrPunch["kind"], iso: string): string {
  const label =
    kind === "in"
      ? "a clock-in"
      : kind === "out"
        ? "a clock-out"
        : kind === "break_in"
          ? "a break start"
          : kind === "break_out"
            ? "a break end"
            : "a punch";
  const d = new Date(iso);
  const when = Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleString("en-US", {
        timeZone: "America/Chicago",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      });
  return `${label} at ${when}`;
}

/**
 * D71: the local mirror of private.enforce_punch_geofence for a self phone
 * punch — throws the same plain refusal, or returns the location fields the
 * database would store. Without location.houses (the local API provides
 * them) there is nothing to judge: today's behaviour.
 */
function localGeofence(kind: "in" | "out", location?: PunchLocationInput): Partial<HrPunch> {
  const fix = location?.fix ?? null;
  const decision = evaluatePunchGeofence({ kind, fix, houses: location?.houses ?? [] });
  if (decision.outcome === "refuse") throw new Error(decision.message);
  return {
    // Kept only when the location decided the punch, as in the database.
    ...(decision.distanceM != null && fix ? { accuracyM: fix.accuracyM } : {}),
    ...(decision.flags.includes("mock_location") ? { locationMock: true } : {}),
    distanceM: decision.distanceM,
    geofenceSiteId: decision.geofenceSiteId,
    exceptionFlags: decision.flags,
  };
}

class LocalHrStore implements HrStore {
  private memory: LocalBucket | null = null;

  constructor(
    private agencyId: string,
    private userId: string,
    private kioskTestSeed?: KioskTestSeed,
    private actorRoleKey?: string,
    private swapScope?: HrSwapScope,
    private staffAccess?: readonly StaffAccessRef[],
  ) {}

  /** Wave 6 item 3: auditors are read-only — swap writes are refused in
   *  the store itself, not just hidden in the UI. */
  private assertSwapWritable() {
    if (this.actorRoleKey === "auditor") {
      throw new Error("Auditors are read-only and cannot change shift swaps.");
    }
  }

  private storageAvailable(): boolean {
    try {
      return typeof localStorage !== "undefined";
    } catch {
      return false;
    }
  }

  private load(): LocalBucket {
    if (this.memory) return this.memory;
    if (!this.storageAvailable()) {
      this.memory = emptyBucket();
    } else {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
        const bucket = root[this.agencyId]?.[this.userId] ?? emptyBucket();
        // Buckets written before staffing patterns existed have no patterns array.
        if (!Array.isArray(bucket.patterns)) bucket.patterns = [];
        // Buckets written before HR-PHASE2 existed have no phase-2 arrays.
        if (!Array.isArray(bucket.policies)) bucket.policies = [];
        if (!Array.isArray(bucket.ledger)) bucket.ledger = [];
        if (!Array.isArray(bucket.swaps)) bucket.swaps = [];
        if (bucket.overtimeRules === undefined) bucket.overtimeRules = null;
        // Buckets written before D53 per-site pay rates have no rates array.
        if (!Array.isArray(bucket.payRates)) bucket.payRates = [];
        // Buckets written before T261 have no employee numbers.
        if (!Array.isArray(bucket.employeeNumbers)) bucket.employeeNumbers = [];
        if (!Array.isArray(bucket.employeeNumberLedger)) bucket.employeeNumberLedger = [];
        // Buckets written before the kiosk build existed have no kiosk arrays.
        if (!Array.isArray(bucket.kioskTokens)) bucket.kioskTokens = [];
        if (!Array.isArray(bucket.credentials)) bucket.credentials = [];
        // Buckets written before T262 have no derived-credential arrays.
        if (!Array.isArray(bucket.ssnLast4)) bucket.ssnLast4 = [];
        if (!Array.isArray(bucket.credentialLockouts)) bucket.credentialLockouts = [];
        if (!Array.isArray(bucket.clockPasses)) bucket.clockPasses = [];
        if (!Array.isArray(bucket.kioskAudit)) bucket.kioskAudit = [];
        if (!Array.isArray(bucket.missedReports)) bucket.missedReports = [];
        if (!Array.isArray(bucket.timeExceptionAcks)) bucket.timeExceptionAcks = [];
        if (bucket.punchRules === undefined) bucket.punchRules = null;
        // Buckets written before remote-punch grants existed have no grants array.
        if (!Array.isArray(bucket.remoteGrants)) bucket.remoteGrants = [];
        // Buckets written before the time-off lifecycle existed have no events array.
        if (!Array.isArray(bucket.timeOffEvents)) bucket.timeOffEvents = [];
        if (!Array.isArray(bucket.timecardEvents)) bucket.timecardEvents = [];
        // Buckets written before compliance evidence existed have no evidence map.
        if (!bucket.evidence || typeof bucket.evidence !== "object") bucket.evidence = {};
        // Buckets written before the New Hire Binder existed have no binder data.
        if (bucket.binderTemplate === undefined) bucket.binderTemplate = null;
        if (!bucket.binders || typeof bucket.binders !== "object") bucket.binders = {};
        if (!Array.isArray(bucket.binderDocuments)) bucket.binderDocuments = [];
        if (!Array.isArray(bucket.binderRequests)) bucket.binderRequests = [];
        if (!bucket.emergencyContacts || typeof bucket.emergencyContacts !== "object")
          bucket.emergencyContacts = {};
        // Buckets written before performance records existed have no arrays.
        if (!Array.isArray(bucket.performanceReviews)) bucket.performanceReviews = [];
        if (!Array.isArray(bucket.staffCorrectiveActions))
          bucket.staffCorrectiveActions = [];
        this.memory = bucket;
      } catch {
        this.memory = emptyBucket();
      }
    }
    // One-time fictional demo seed for the Evergreen demo agency.
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.staffingSeeded &&
      this.memory.patterns.length === 0
    ) {
      this.memory.patterns = seedDemoStaffingPatterns();
      this.memory.staffingSeeded = true;
      this.save(this.memory);
    }
    // One-time fictional hub seed (Earned Time Off policy + ledger, two
    // time-off requests, this week's published shifts) for the Evergreen
    // demo agency. Written into every demo bucket: the ledger is read
    // from the signed-in user's own bucket, while requests and shifts
    // merge across buckets, so identical ids dedupe cleanly.
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.demoHubSeeded
    ) {
      const demo = seedDemoHubData();
      this.memory.policies.push(...demo.policies);
      this.memory.ledger.push(...demo.ledger);
      this.memory.timeOff.push(...demo.timeOff);
      this.memory.timeOffEvents.push(...demo.timeOffEvents);
      this.memory.shifts.push(...demo.shifts);
      this.memory.demoHubSeeded = true;
      this.save(this.memory);
    }
    // One-time fictional accountability seed: a single unassigned published
    // shift (Cedar, Friday evening) so the demo Scheduling board shows an
    // "Unowned" accountability line. Same merge-across-buckets id dedupe
    // as the hub seed above.
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.demoAccountabilitySeeded
    ) {
      if (!this.memory.shifts.some((row) => row.id === "shift-demo-cedar-open-fri")) {
        this.memory.shifts.push(seedDemoOpenShift());
      }
      this.memory.demoAccountabilitySeeded = true;
      this.save(this.memory);
    }
    // One-time fictional readiness seed (requirements + per-staff evidence)
    // for the Evergreen demo agency, so the personal-compliance surfaces
    // show real roll-ups. Written into every demo bucket: requirements are
    // read from the signed-in user's own bucket, and the evidence map
    // carries every demo staff member because the team roll-up asks the
    // signed-in user's store for each teammate's evidence.
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.demoReadinessSeeded
    ) {
      const demo = seedDemoReadinessData();
      this.memory.requirements.push(...demo.requirements);
      this.memory.evidence = { ...this.memory.evidence, ...demo.evidence };
      this.memory.demoReadinessSeeded = true;
      this.save(this.memory);
    }
    // One-time fictional New Hire Binder seed for the Evergreen demo
    // agency: the policy documents + signatures the binder's
    // acknowledgment items read, one binder per demo staff member, a
    // believable spread of wallet documents (Jordan has two awaiting
    // verification; Alex is missing his FCSR registration; Taylor her
    // education record; Casey his MVR; Cameron his emergency contact),
    // written into every demo bucket like the readiness seed.
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.demoBinderSeeded
    ) {
      const demo = seedDemoBinderData();
      this.memory.documents.push(...demo.documents);
      this.memory.acks.push(...demo.acks);
      for (const [staffId, certs] of Object.entries(demo.evidenceCerts)) {
        const ev = (this.memory.evidence[staffId] ??= {
          certs: [],
          trainings: [],
          delegations: [],
          docAcks: [],
        });
        ev.certs = [...ev.certs, ...certs];
      }
      this.memory.binders = { ...demo.binders, ...this.memory.binders };
      this.memory.binderDocuments.push(...demo.binderDocuments);
      this.memory.emergencyContacts = {
        ...demo.emergencyContacts,
        ...this.memory.emergencyContacts,
      };
      this.memory.demoBinderSeeded = true;
      this.save(this.memory);
    }
    // Wave 7I repair: demo buckets seeded before the starter bodies
    // existed hold title-only policy shells a signer cannot read. Fill
    // each shell's body once from the starter library; a document that
    // already has a body or a file (agency-edited) is never touched.
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.demoBinderBodiesFilled
    ) {
      const bodies = new Map(
        STARTER_POLICY_DOCUMENTS.map((d) => [`doc-demo-policy-${d.key}`, d.body]),
      );
      for (const doc of this.memory.documents) {
        const body = bodies.get(doc.id);
        if (body && !doc.body && !doc.fileUrl) doc.body = body;
      }
      this.memory.demoBinderBodiesFilled = true;
      this.save(this.memory);
    }
    // Wave 7I: the starter policy library for every non-demo agency,
    // seeded once and only into an empty library. Hosted agencies get
    // the same twelve documents from migration 20261031270000; this is
    // the local-mode half of that provisioning, so a new agency's
    // binder signature links resolve from the first day. Running once
    // (and only when the library is empty) means an agency that later
    // removes or replaces documents never gets the starters back.
    if (
      this.agencyId !== EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.starterDocumentsSeeded
    ) {
      if (this.memory.documents.length === 0) {
        this.memory.documents.push(...starterHrDocuments(this.agencyId));
      }
      this.memory.starterDocumentsSeeded = true;
      this.save(this.memory);
    }
    // One-time fictional performance-records seed for the Evergreen demo
    // agency (build 3): one review awaiting its subject's acknowledgment,
    // one acknowledged review with a response note, one signed written
    // warning with an open outcome. Written into every demo bucket like
    // the binder seed (identical ids dedupe on merge).
    if (
      this.agencyId === EVERGREEN_DEMO_AGENCY_ID &&
      !this.memory.demoPerformanceSeeded
    ) {
      const demo = seedDemoPerformanceData();
      this.memory.performanceReviews.push(...demo.reviews);
      this.memory.staffCorrectiveActions.push(...demo.actions);
      this.memory.demoPerformanceSeeded = true;
      this.save(this.memory);
    }
    return this.memory;
  }

  private save(bucket: LocalBucket): void {
    this.memory = bucket;
    if (!this.storageAvailable()) return;
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
      if (!root[this.agencyId]) root[this.agencyId] = {};
      root[this.agencyId][this.userId] = bucket;
      localStorage.setItem(LOCAL_KEY, JSON.stringify(root));
    } catch {
      // Storage full or unavailable: keep the in-memory copy.
    }
  }

  private mutate<T>(fn: (b: LocalBucket) => T): T {
    const bucket = this.load();
    const result = fn(bucket);
    this.save(bucket);
    return result;
  }

  /** Everyone's time-off requests, for the shift checks. */
  private agencyTimeOff(): HrTimeOffRequest[] {
    return Object.values(this.loadAllBuckets()).flatMap((bucket) => bucket.timeOff ?? []);
  }

  /** Every bucket for this agency, so a pickup saved by one person shows on the house board. */
  private agencyShifts(): HrShift[] {
    const own = this.load().shifts;
    const byId = new Map<string, HrShift>();
    if (this.storageAvailable()) {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
        for (const bucket of Object.values(root[this.agencyId] ?? {})) {
          for (const shift of bucket.shifts ?? []) byId.set(shift.id, shift);
        }
      } catch {
        // Keep the signed-in person's copy.
      }
    }
    for (const shift of own) byId.set(shift.id, shift);
    for (const shift of claimedCoverageShifts(this.agencyId)) {
      if (!byId.has(shift.id)) byId.set(shift.id, shift);
    }
    return [...byId.values()];
  }

  async hasAnyShift(): Promise<boolean> {
    return this.agencyShifts().some((s) => s.status !== "cancelled");
  }

  async listShifts(fromIso: string, toIso: string, siteId?: string): Promise<HrShift[]> {
    return this.agencyShifts()
      .filter(
        (s) =>
          s.startsAt >= fromIso &&
          s.startsAt <= toIso &&
          (!siteId || s.siteId === siteId),
      )
      .sort((a, b) => (a.startsAt < b.startsAt ? -1 : 1));
  }

  async listShiftsById(ids: string[]): Promise<HrShift[]> {
    return this.agencyShifts().filter((shift) => ids.includes(shift.id));
  }

  async createShift(input: HrShiftInput): Promise<HrShift> {
    const spanProblem = hrShiftSpanProblem(input.startsAt, input.endsAt);
    if (spanProblem) throw new Error(spanProblem);
    // The same rules the hosted trigger enforces.
    const correctionReason = correctionFor(input, null, input.correctionReason);
    if (input.status !== "cancelled") {
      const clashes = findShiftOverlaps(
        { id: null, staffId: input.staffId, startsAt: input.startsAt, endsAt: input.endsAt },
        this.agencyShifts(),
      );
      if (clashes.length) throw new ShiftOverlapError(clashes);
    }
    const timeOffReason = timeOffReasonFor(input, null, input.timeOffReason, this.agencyTimeOff());
    const bucket = this.load();
    const shift: HrShift = {
      ...input,
      timeOffReason,
      notes: correctionReason ? notesWithCorrection(input.notes, correctionReason) : input.notes,
      correctionReason,
      acknowledgedAt: null,
      id: newId(),
      agencyId: this.agencyId,
      createdBy: input.createdBy ?? this.userId,
    };
    // X7 (d): the Activity entry, then the schedule in one storage write;
    // either failure rejects and leaves both as they were (localShiftAudit.ts).
    saveWithLocalShiftAudit({ op: "insert", after: shift, correctionReason }, this.userId, () =>
      this.writeShiftBuckets({ [this.userId]: { ...bucket, shifts: [...bucket.shifts, shift] } }),
    );
    return shift;
  }

  /**
   * X7 (d): the scheduling saves' storage write. Every changed bucket goes
   * into ONE localStorage write, which throws when the browser refuses it,
   * and the in-memory copy changes only after it succeeded, so a refused
   * write leaves the old schedule everywhere. (save()/saveBucketFor() keep
   * their keep-in-memory behaviour for every other caller.)
   */
  private writeShiftBuckets(next: Record<string, LocalBucket>): void {
    if (this.storageAvailable()) {
      const raw = localStorage.getItem(LOCAL_KEY);
      const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
      root[this.agencyId] = { ...(root[this.agencyId] ?? {}), ...next };
      localStorage.setItem(LOCAL_KEY, JSON.stringify(root));
    }
    if (next[this.userId]) this.memory = next[this.userId];
  }

  async updateShift(id: string, patch: Partial<HrShiftInput>): Promise<HrShift> {
    const buckets = this.loadAllBuckets();
    const claimed = claimedCoverageShifts(this.agencyId).find((shift) => shift.id === id);
    const current = buckets[this.userId]?.shifts?.find((shift) => shift.id === id)
      ?? Object.values(buckets).flatMap((bucket) => bucket.shifts ?? []).find((shift) => shift.id === id)
      ?? claimed;
    if (!current) throw new Error("Shift not found.");

    const updated: HrShift = { ...current, ...patch };
    if (patch.startsAt !== undefined || patch.endsAt !== undefined) {
      const spanProblem = hrShiftSpanProblem(updated.startsAt, updated.endsAt);
      if (spanProblem) throw new Error(spanProblem);
    }
    // Mirrors the hosted store and trigger: a past shift needs a correction
    // reason, and nobody is ever on two shifts at once. A notes-only edit is
    // never re-judged.
    const moved = shiftMoved(updated, current);
    const correctionReason = correctionFor(updated, current, patch.correctionReason);
    updated.correctionReason = correctionReason ?? current.correctionReason ?? null;
    if (correctionReason) updated.notes = notesWithCorrection(updated.notes, correctionReason);
    if (updated.status !== "cancelled" && (moved || updated.status !== current.status)) {
      const clashes = findShiftOverlaps(updated, this.agencyShifts());
      if (clashes.length) throw new ShiftOverlapError(clashes);
    }
    updated.timeOffReason = timeOffReasonFor(updated, current, patch.timeOffReason, this.agencyTimeOff());
    // D72: a new time, house or person needs a fresh "Got it".
    if (moved) updated.acknowledgedAt = null;
    const rescheduled = updated.startsAt !== current.startsAt || updated.endsAt !== current.endsAt || updated.siteId !== current.siteId;
    // The agency schedule can show rows created in another local user's
    // bucket. Update every persisted copy (in one write, after the Activity
    // entry; mirrors the hr_shifts_audit trigger), then any in-memory
    // pickup fallback.
    const next: Record<string, LocalBucket> = {};
    for (const [owner, bucket] of Object.entries(buckets)) {
      if (!bucket.shifts?.some((shift) => shift.id === id)) continue;
      next[owner] = {
        ...bucket,
        shifts: bucket.shifts.map((shift) => shift.id === id ? updated : shift),
        // Likewise a yes to a swap covers the shift as it was (hr_shift_swap_unaccept).
        // A copy, so a refused write leaves the yes in place too.
        swaps: !rescheduled ? bucket.swaps : bucket.swaps?.map((swap) =>
          swap.status === "pending" && [swap.offeredShiftId, swap.requestedShiftId].includes(id) ? { ...swap, acceptedAt: null } : swap),
      };
    }
    saveWithLocalShiftAudit({ op: "update", before: current, after: updated, correctionReason }, this.userId, () =>
      this.writeShiftBuckets(next),
    );
    if (claimed) rememberClaimedShift(this.agencyId, updated);
    return updated;
  }

  async deleteShift(id: string): Promise<void> {
    const existing = this.agencyShifts().find((shift) => shift.id === id);
    if (existing && shiftHasEnded(existing.endsAt)) throw new PastShiftError();
    const next: Record<string, LocalBucket> = {};
    for (const [owner, bucket] of Object.entries(this.loadAllBuckets())) {
      if (!bucket.shifts?.some((shift) => shift.id === id)) continue;
      next[owner] = { ...bucket, shifts: bucket.shifts.filter((shift) => shift.id !== id) };
    }
    if (existing) {
      saveWithLocalShiftAudit({ op: "delete", before: existing }, this.userId, () => this.writeShiftBuckets(next));
    }
    forgetClaimedShift(this.agencyId, id);
  }

  async acknowledgeShift(id: string): Promise<HrShift> {
    const buckets = this.loadAllBuckets();
    const current = Object.values(buckets).flatMap((bucket) => bucket.shifts ?? []).find((shift) => shift.id === id);
    if (!current) throw new Error("Shift not found.");
    if (current.staffId !== this.userId) throw new Error("Only the person on this shift can confirm it.");
    if (current.status !== "published") throw new Error("This shift is not on your schedule.");
    const updated: HrShift = { ...current, acknowledgedAt: current.acknowledgedAt ?? nowIso() };
    for (const [owner, bucket] of Object.entries(buckets)) {
      if (!bucket.shifts?.some((shift) => shift.id === id)) continue;
      bucket.shifts = bucket.shifts.map((shift) => (shift.id === id ? updated : shift));
      this.saveBucketFor(owner, bucket);
    }
    return updated;
  }

  async listPunches(staffId: string, fromIso: string, toIso: string): Promise<HrPunch[]> {
    return this.load()
      .punches.filter(
        (p) => p.staffId === staffId && p.punchedAt >= fromIso && p.punchedAt <= toIso,
      )
      .sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : 1));
  }

  /**
   * Local mirror of the hr_punches_insert_remote RLS gate: hub clock in/out
   * from a personal device REQUIRE an individual hub.remote_punch grant —
   * otherwise the staffer clocks in on the house kiosk laptop.
   */
  private async requireRemotePunchGrantLocal(
    action: "in" | "out",
  ): Promise<void> {
    if (await this.hasRemotePunch(this.userId)) return;
    throw new Error(
      action === "in"
        ? "Clock in on the house kiosk laptop — remote clock-in isn't enabled for your account."
        : "Clock out on the house kiosk laptop — remote clock-out isn't enabled for your account.",
    );
  }

  async clockIn(note?: string, location?: PunchLocationInput): Promise<HrPunch> {
    await this.requireRemotePunchGrantLocal("in");
    // T544: the open clock-in may predate today (an evening or overnight
    // shift) — read the same lookback the kiosk does, never just today.
    const { from, to } = punchStateWindow();
    const todays = await this.listPunches(this.userId, from, to);
    validateClockIn(todays, nowIso());
    const located = localGeofence("in", location);
    return this.mutate((b) => {
      const punch: HrPunch = {
        ...located,
        id: newId(),
        agencyId: this.agencyId,
        siteId: null,
        staffId: this.userId,
        kind: "in",
        punchedAt: nowIso(),
        source: "hub",
        note: note?.trim() ? note.trim() : null,
        shiftId: null,
        // Mirrors the stamp_punch_remote trigger: a non-kiosk_pin punch is a
        // remote punch (the grant above is what allows it).
        verificationMethod: "web",
        remote: true,
      };
      this.recordPunch(b, punch);
      return punch;
    });
  }

  async clockOut(note?: string, location?: PunchLocationInput): Promise<HrPunch> {
    await this.requireRemotePunchGrantLocal("out");
    // T544: the open clock-in may predate today (an evening or overnight
    // shift) — read the same lookback the kiosk does, never just today.
    const { from, to } = punchStateWindow();
    const todays = await this.listPunches(this.userId, from, to);
    validateClockOut(todays);
    const located = localGeofence("out", location);
    return this.mutate((b) => {
      const punch: HrPunch = {
        ...located,
        id: newId(),
        agencyId: this.agencyId,
        siteId: null,
        staffId: this.userId,
        kind: "out",
        punchedAt: nowIso(),
        source: "hub",
        note: note?.trim() ? note.trim() : null,
        shiftId: null,
        verificationMethod: "web",
        remote: true,
      };
      this.recordPunch(b, punch);
      return punch;
    });
  }

  async listPunchCorrections(scope: { staffId?: string }): Promise<HrPunchCorrection[]> {
    return this.load().corrections.filter(
      (c) => !scope.staffId || c.staffId === scope.staffId,
    );
  }

  /**
   * Every local punch write goes through here, mirroring the database:
   * created_by is stamped (hr_punches_stamp_actor — the PIN-verified staff
   * member for a kiosk punch, otherwise the signed-in person) and a punch
   * past the last pay period opens the next one (hr_punches_roll_pay_period).
   */
  private recordPunch(b: LocalBucket, punch: HrPunch): void {
    punch.createdBy = punch.verificationMethod === "kiosk_pin" ? punch.staffId : this.userId;
    punch.editedBy = null;
    punch.editedAt = null;
    b.punches.push(punch);
    for (const period of rollPayPeriodsForward(b.periods, dateKeyOf(punch.punchedAt, "America/Chicago"))) {
      b.periods.push({ ...period, id: newId(), agencyId: this.agencyId });
    }
    this.noteTimecardAmendment(b, null, punch, punch.createdBy ?? this.userId);
  }

  /**
   * Mirrors private.punch_lock_reason: why this time cannot change. T136: an
   * approved timecard no longer refuses the change — the change becomes an
   * amendment (noteTimecardAmendment) and the approval keeps its snapshot.
   */
  private assertTimeOpen(b: LocalBucket, _staffId: string, atIso: string) {
    const day = dateKeyOf(atIso, "America/Chicago");
    for (const p of b.periods) {
      if (day < p.startsOn || day > p.endsOn) continue;
      if (p.status === "exported") throw new Error(PERIOD_EXPORTED);
      if (p.status === "locked") throw new Error(PERIOD_LOCKED);
    }
  }

  /**
   * T136 — mirrors private.open_timecard_amendment: a punch recorded,
   * changed or removed after a timecard's approval never touches the
   * approved record. It marks the timecard "changed since approval" and
   * writes what changed to the timecard's history.
   */
  private noteTimecardAmendment(
    b: LocalBucket,
    before: HrApprovedPunch | null,
    after: HrPunch | null,
    actorId: string,
  ) {
    const staffId = after?.staffId ?? null;
    const inPeriod = (period: HrPayPeriod | undefined, iso: string | undefined) => {
      if (!period || !iso) return false;
      const day = dateKeyOf(iso, "America/Chicago");
      return day >= period.startsOn && day <= period.endsOn;
    };
    if (before && after && before.kind === after.kind && Date.parse(before.punchedAt) === Date.parse(after.punchedAt)) {
      return;
    }
    const change = !before && after
      ? `${describeLocalPunch(after.kind, after.punchedAt)} was recorded`
      : before && after
        ? `${describeLocalPunch(before.kind, before.punchedAt)} was changed to ${describeLocalPunch(after.kind, after.punchedAt)}`
        : before
          ? `${describeLocalPunch(before.kind, before.punchedAt)} was removed`
          : "";
    if (!change) return;
    const at = nowIso();
    for (const approval of b.approvals) {
      if (approval.status !== "approved") continue;
      const period = b.periods.find((p) => p.id === approval.payPeriodId);
      const touches =
        (approval.staffId === staffId && inPeriod(period, after?.punchedAt)) ||
        (before != null &&
          (approval.approvedPunchIds?.includes(before.id) ||
            (approval.staffId === staffId && inPeriod(period, before.punchedAt))));
      if (!touches) continue;
      approval.amendmentStatus = "open";
      approval.amendmentOpenedAt = approval.amendmentOpenedAt ?? at;
      approval.amendmentSubmittedAt = null;
      b.timecardEvents.push({
        id: newId(),
        approvalId: approval.id,
        payPeriodId: approval.payPeriodId,
        staffId: approval.staffId,
        actorId,
        event: "amended",
        note: null,
        createdAt: at,
        minutes: null,
        detail: `Changed since approval: ${change}.`,
      });
    }
  }

  async approvePunchAsIs(punchId: string, reason: string): Promise<HrPunchCorrection> {
    return this.mutate((b) => {
      const punch = b.punches.find((p) => p.id === punchId);
      if (!punch) throw new Error("Punch not found.");
      if (punch.staffId === this.userId) throw new Error("Someone else must review your own punch.");
      const correction: HrPunchCorrection = {
        id: newId(),
        punchId,
        staffId: punch.staffId,
        requestedKind: punch.kind === "in" || punch.kind === "out" ? punch.kind : null,
        requestedAt: punch.punchedAt,
        reason,
        status: "approved",
        reviewedBy: this.userId,
        reviewedAt: nowIso(),
        reviewNote: "Approved as-is.",
      };
      b.corrections.push(correction);
      return correction;
    });
  }

  async addPunchForStaff(input: ManagerPunchInput): Promise<HrPunch> {
    validateManagerPunch(input);
    if (input.staffId === this.userId) throw new Error("Someone else must add your own time.");
    return this.mutate((b) => {
      this.assertTimeOpen(b, input.staffId, input.punchedAt);
      const reason = input.reason.trim();
      const punch: HrPunch = {
        id: newId(),
        agencyId: this.agencyId,
        siteId: input.siteId ?? null,
        staffId: input.staffId,
        kind: input.kind,
        punchedAt: input.punchedAt,
        source: "manager",
        note: `Added by manager: ${reason}`,
        shiftId: null,
        verificationMethod: "web",
        remote: true,
      };
      this.recordPunch(b, punch);
      b.corrections.push({
        id: newId(),
        punchId: punch.id,
        staffId: input.staffId,
        requestedKind: input.kind === "in" || input.kind === "out" ? input.kind : null,
        requestedAt: input.punchedAt,
        reason,
        status: "approved",
        reviewedBy: this.userId,
        reviewedAt: nowIso(),
        reviewNote: "Punch added by a manager.",
      });
      return { ...punch };
    });
  }

  async editPunch(
    punchId: string,
    change: { kind: ManagerPunchKind; punchedAt: string; reason: string },
  ): Promise<HrPunch> {
    return this.mutate((b) => {
      const punch = b.punches.find((p) => p.id === punchId && p.agencyId === this.agencyId);
      if (!punch) throw new Error("Punch not found.");
      // D59: a break kind passes only unchanged (hr_punches_0_no_new_break).
      validateManagerPunch(change, punch.kind);
      if (punch.staffId === this.userId) throw new Error("Someone else must change your own time.");
      this.assertTimeOpen(b, punch.staffId, punch.punchedAt);
      this.assertTimeOpen(b, punch.staffId, change.punchedAt);
      const before: HrApprovedPunch = { id: punch.id, kind: punch.kind, punchedAt: punch.punchedAt };
      b.corrections.push({
        id: newId(),
        punchId,
        staffId: punch.staffId,
        requestedKind: change.kind === "in" || change.kind === "out" ? change.kind : null,
        requestedAt: change.punchedAt,
        reason: change.reason.trim(),
        status: "approved",
        reviewedBy: this.userId,
        reviewedAt: nowIso(),
        reviewNote: "Edited by a manager.",
      });
      punch.kind = change.kind;
      punch.punchedAt = change.punchedAt;
      punch.editedBy = this.userId;
      punch.editedAt = nowIso();
      for (const period of rollPayPeriodsForward(b.periods, dateKeyOf(change.punchedAt, "America/Chicago"))) {
        b.periods.push({ ...period, id: newId(), agencyId: this.agencyId });
      }
      this.noteTimecardAmendment(b, before, punch, this.userId);
      return { ...punch };
    });
  }

  async requestPunchCorrection(
    punchId: string,
    req: { requestedKind: HrPunchCorrection["requestedKind"]; requestedAt: string; reason: string },
  ): Promise<HrPunchCorrection> {
    return this.mutate((b) => {
      const correction: HrPunchCorrection = {
        id: newId(),
        punchId,
        staffId: b.punches.find((p) => p.id === punchId)?.staffId ?? this.userId,
        requestedKind: req.requestedKind,
        requestedAt: req.requestedAt,
        reason: req.reason,
        status: "pending",
        reviewedBy: null,
        reviewedAt: null,
        reviewNote: null,
      };
      b.corrections.push(correction);
      return correction;
    });
  }

  async decidePunchCorrection(
    id: string,
    approve: boolean,
    reviewNote?: string,
  ): Promise<HrPunchCorrection> {
    return this.mutate((b) => {
      const c = b.corrections.find((x) => x.id === id);
      if (!c) throw new Error("Correction not found.");
      if (c.staffId === this.userId) throw new Error("Someone else must decide your own correction.");
      if (c.status !== "pending") throw new Error("This correction was already decided.");
      if (approve) {
        const punch = b.punches.find((p) => p.id === c.punchId);
        if (!punch) throw new Error("Punch not found.");
        const nextAt = c.requestedAt ?? punch.punchedAt;
        this.assertTimeOpen(b, punch.staffId, punch.punchedAt);
        this.assertTimeOpen(b, punch.staffId, nextAt);
        const before: HrApprovedPunch = { id: punch.id, kind: punch.kind, punchedAt: punch.punchedAt };
        punch.kind = c.requestedKind ?? punch.kind;
        punch.punchedAt = nextAt;
        this.noteTimecardAmendment(b, before, punch, this.userId);
      }
      c.status = approve ? "approved" : "denied";
      c.reviewedBy = this.userId;
      c.reviewedAt = nowIso();
      c.reviewNote = reviewNote?.trim() ? reviewNote.trim() : null;
      return c;
    });
  }

  async listPayPeriods(): Promise<HrPayPeriod[]> {
    return [...this.load().periods].sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1));
  }

  async createPayPeriod(startsOn: string, endsOn: string, payDate?: string | null): Promise<HrPayPeriod> {
    return this.mutate((b) => {
      if (endsOn < startsOn) throw new Error("The end date can't be before the start date.");
      const payProblem = payDateProblem(endsOn, payDate);
      if (payProblem) throw new Error(payProblem);
      // T457: mirrors private.guard_hr_pay_period_overlap.
      const other = overlappingPayPeriod(b.periods, startsOn, endsOn);
      if (other) throw new Error(payPeriodOverlapMessage(other));
      const period: HrPayPeriod = {
        id: newId(),
        agencyId: this.agencyId,
        startsOn,
        endsOn,
        status: "open",
        lockedBy: null,
        lockedAt: null,
        payDate: payDate || null,
      };
      b.periods.push(period);
      return period;
    });
  }

  /**
   * Mirrors private.guard_hr_pay_period's transition rules (D64) and the
   * T638 close gate (private.guard_hr_pay_period_close).
   */
  private setPeriodStatus(
    id: string,
    status: HrPayPeriod["status"],
    reopenReason?: string,
    close?: PayPeriodCloseInput,
  ): HrPayPeriod {
    return this.mutate((b) => {
      const p = b.periods.find((x) => x.id === id);
      if (!p) throw new Error("Pay period not found.");
      if (status === "exported" && p.status === "open") {
        throw new Error("Lock the pay period before exporting it.");
      }
      if (status === "locked" && p.status === "exported") {
        throw new Error("An exported pay period can only be reopened.");
      }
      const stage: PayrollCloseStage | null =
        status === "locked" && p.status === "open" ? "lock" : status === "exported" ? "export" : null;
      if (stage) {
        if (stage === "lock" && p.startsOn > agencyToday()) throw new Error(PAY_PERIOD_NOT_STARTED_LOCK);
        const blockers = this.closeBlockers(b, p, stage, close?.labels);
        const note = close?.overrideReason?.trim() ?? "";
        if (blockers.length > 0) {
          if (!note) throw new Error(closeRefusalMessage(stage, blockers));
          if (note.length > 1000) throw new Error("Keep the reason under 1,000 characters.");
          const reviewed = close?.reviewedBlockers;
          if (reviewed && JSON.stringify(reviewed) !== JSON.stringify(blockers.map((x) => x.message))) {
            throw new Error(PAY_PERIOD_CHANGED_WHILE_LOOKING);
          }
        }
        b.closeOverrides = (b.closeOverrides ?? []).filter((o) => o.payPeriodId !== p.id || o.stage !== stage);
        if (blockers.length > 0) {
          b.closeOverrides.push({
            id: newId(),
            payPeriodId: p.id,
            stage,
            reason: note,
            blockers: blockers.map((x) => x.message),
            decidedBy: this.userId,
            decidedAt: nowIso(),
          });
        }
      }
      if (status === "open" && p.status !== "open") {
        const why = (reopenReason ?? "").trim();
        if (!why) throw new Error("Say why this pay period is being reopened.");
        b.closeOverrides = (b.closeOverrides ?? []).filter((o) => o.payPeriodId !== p.id);
        p.reopenReason = why;
        p.reopenedBy = this.userId;
        p.reopenedAt = nowIso();
        p.lockedBy = null;
        p.lockedAt = null;
      } else if (status !== "open") {
        p.lockedBy = this.userId;
        p.lockedAt = nowIso();
        p.reopenReason = null;
        p.reopenedBy = null;
        p.reopenedAt = null;
      }
      p.status = status;
      return p;
    });
  }

  async lockPayPeriod(id: string, close?: PayPeriodCloseInput): Promise<HrPayPeriod> {
    return this.setPeriodStatus(id, "locked", undefined, close);
  }

  async markPayPeriodExported(id: string, close?: PayPeriodCloseInput): Promise<HrPayPeriod> {
    return this.setPeriodStatus(id, "exported", undefined, close);
  }

  async checkPayPeriodClose(
    periodId: string,
    stage: PayrollCloseStage,
    labels?: PayrollLabels,
  ): Promise<PayrollBlocker[]> {
    const b = this.load();
    const p = b.periods.find((x) => x.id === periodId);
    if (!p) throw new Error("Pay period not found.");
    return this.closeBlockers(b, p, stage, labels);
  }

  async listPayPeriodCloseOverrides(): Promise<HrPayPeriodCloseOverride[]> {
    return [...(this.load().closeOverrides ?? [])];
  }

  /** T638: mirrors private.pay_period_close_blockers. */
  private closeBlockers(
    b: LocalBucket,
    period: HrPayPeriod,
    stage: PayrollCloseStage,
    labels?: PayrollLabels,
  ): PayrollBlocker[] {
    return payPeriodCloseBlockers({
      period,
      stage,
      periods: b.periods,
      approvals: b.approvals,
      punches: b.punches,
      rates: b.payRates ?? [],
      labels: labels ?? {
        staffName: (id) => b.kioskDisplayNames?.[id] || "A staff member",
        siteName: () => "a house",
      },
      today: agencyToday(),
    });
  }

  async reopenPayPeriod(id: string, reason: string): Promise<HrPayPeriod> {
    return this.setPeriodStatus(id, "open", reason);
  }

  async getTimecardApproval(
    periodId: string,
    staffId: string,
  ): Promise<HrTimecardApproval | null> {
    const found = this.load().approvals.find(
      (a) => a.payPeriodId === periodId && a.staffId === staffId,
    );
    // A copy: a caller holding this row must never see a later decision on
    // the stored object change under it.
    return found ? { ...found } : null;
  }

  async listTimecardApprovals(periodId: string): Promise<HrTimecardApproval[]> {
    return this.load()
      .approvals.filter((a) => a.payPeriodId === periodId)
      .map((a) => ({ ...a }));
  }

  async listTimecardDoubleApprovals(): Promise<HrTimecardDoubleApproval[]> {
    const b = this.load();
    return listDoubleApprovals(b.periods, b.approvals);
  }

  /** T459: punches whose agency day falls in the period (the server's set). */
  private periodPunchCount(b: LocalBucket, period: HrPayPeriod, staffId: string): number {
    return b.punches.filter((p) => {
      if (p.staffId !== staffId) return false;
      const day = dateKeyOf(p.punchedAt, "America/Chicago");
      return day >= period.startsOn && day <= period.endsOn;
    }).length;
  }

  /** T457: mirrors private.timecard_double_approval. */
  private assertNotApprovedElsewhere(b: LocalBucket, approval: HrTimecardApproval) {
    const hit = findDoubleApproval({
      periods: b.periods,
      approvals: b.approvals,
      approvalId: approval.id,
      periodId: approval.payPeriodId,
      staffId: approval.staffId,
      punchIds: approval.approvedPunchIds ?? [],
    });
    if (hit) throw new Error(doubleApprovalMessage(hit.period));
  }

  async listTimecardEvents(periodId: string, staffId: string): Promise<HrTimecardEvent[]> {
    return this.load()
      .timecardEvents.filter((e) => e.payPeriodId === periodId && e.staffId === staffId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((e) => ({ ...e }));
  }

  /** T108/T109: append one attributed entry to a timecard's history. */
  private recordTimecardEvent(
    b: LocalBucket,
    approval: HrTimecardApproval,
    event: HrTimecardEvent["event"],
    at: string,
  ) {
    const note =
      event === "submitted" || event === "resubmitted"
        ? null
        : event === "amendment_returned"
          ? (approval.amendmentNote ?? null)
          : approval.note;
    b.timecardEvents.push({
      id: newId(),
      approvalId: approval.id,
      payPeriodId: approval.payPeriodId,
      staffId: approval.staffId,
      actorId: this.userId,
      event,
      note,
      createdAt: at,
      minutes: event === "approved" || event === "reapproved" ? (approval.approvedMinutes ?? null) : null,
      detail: null,
    });
  }

  /**
   * T136 — mirrors private.freeze_timecard_approval: the reviewed punch set
   * must cover every punch of the period, and the snapshot is taken here.
   */
  private freezeApproval(b: LocalBucket, approval: HrTimecardApproval, given: TimecardReview | undefined) {
    const period = b.periods.find((p) => p.id === approval.payPeriodId);
    const own = b.punches.filter((p) => p.staffId === approval.staffId);
    const current = own.filter((p) => {
      if (!period) return false;
      const day = dateKeyOf(p.punchedAt, "America/Chicago");
      return day >= period.startsOn && day <= period.endsOn;
    });
    // The app always sends what the reviewer saw. A scripted local caller
    // that sends nothing is reviewed against the punches as they are now —
    // the same as the server's no-user path (the hosted store and the
    // database require the review).
    const review: TimecardReview = given ?? {
      punchIds: current.map((p) => p.id),
      ...(() => {
        const summary = period ? summarizePayPeriod(own, period) : null;
        return { minutes: summary?.totalMinutes ?? 0, overtimeMinutes: summary?.overtimeMinutes ?? 0 };
      })(),
    };
    const reviewed = new Set(review.punchIds);
    if (
      current.some((p) => !reviewed.has(p.id)) ||
      review.punchIds.some((id) => !own.some((p) => p.id === id))
    ) {
      throw new Error(TIMECARD_CHANGED_WHILE_REVIEWING);
    }
    if (review.minutes < 0 || review.overtimeMinutes < 0 || review.overtimeMinutes > review.minutes) {
      throw new Error("The approved hours are not valid.");
    }
    const ids = [...reviewed].sort();
    approval.approvedPunchIds = ids;
    approval.approvedPunches = approvedPunchSnapshot(own, ids);
    approval.approvedMinutes = review.minutes;
    approval.approvedOvertimeMinutes = review.overtimeMinutes;
  }

  async submitTimecard(periodId: string): Promise<HrTimecardApproval> {
    return this.mutate((b) => {
      const period = b.periods.find((p) => p.id === periodId);
      if (period?.status === "exported") throw new Error(PERIOD_EXPORTED);
      if (period?.status === "locked") throw new Error(PERIOD_LOCKED);
      let approval = b.approvals.find(
        (a) => a.payPeriodId === periodId && a.staffId === this.userId,
      );
      if (approval?.status === "approved") {
        // T136: only the changes since approval are re-submitted; the
        // approved record stays as it is until someone re-approves them.
        if (approval.amendmentStatus !== "open") throw new Error("This timecard is already approved.");
        const at = nowIso();
        approval.amendmentStatus = "submitted";
        approval.amendmentSubmittedAt = at;
        this.recordTimecardEvent(b, approval, "resubmitted", at);
        return { ...approval };
      }
      // T459: mirrors private.gate_hr_timecard_state.
      if (period && approval?.status !== "submitted") {
        if (period.startsOn > agencyToday()) throw new Error(periodNotStartedMessage(period.startsOn));
        if (
          this.periodPunchCount(b, period, this.userId) === 0 &&
          !hasPaidLeaveInPeriod(b.timeOff, this.userId, period)
        ) {
          throw new Error(TIMECARD_NOTHING_TO_SUBMIT);
        }
      }
      const at = nowIso();
      if (approval) {
        approval.status = "submitted";
        approval.submittedAt = at;
      } else {
        approval = {
          id: newId(),
          payPeriodId: periodId,
          staffId: this.userId,
          status: "submitted",
          submittedAt: at,
          decidedBy: null,
          decidedAt: null,
          note: null,
        };
        b.approvals.push(approval);
      }
      this.recordTimecardEvent(b, approval, "submitted", at);
      return { ...approval };
    });
  }

  async decideTimecard(
    periodId: string,
    staffId: string,
    status: "approved" | "changes_requested",
    note?: string,
    review?: TimecardReview,
    opts?: { exceptionOverrideNote?: string | null },
  ): Promise<HrTimecardApproval> {
    if (staffId === this.userId) throw new Error("Someone else must decide your own timecard.");
    // Time exception system: never approve silently over pending critical
    // exceptions (the database gate's local mirror).
    let overrideNote: string | null = null;
    if (status === "approved") {
      const period = this.load().periods.find((p) => p.id === periodId);
      if (period) {
        const rows = (await this.listTimeExceptions({ from: period.startsOn, to: period.endsOn }))
          .filter((r) => r.staffId === staffId);
        const pendingCritical = rows.filter((r) => r.status === "pending" && r.severity === "critical").length;
        const problem = timeExceptionOverrideProblem(pendingCritical, opts?.exceptionOverrideNote);
        if (problem) throw new Error(problem);
        if (pendingCritical > 0) overrideNote = opts!.exceptionOverrideNote!.trim();
      }
    }
    return this.mutate((b) => {
      let approval = b.approvals.find(
        (a) => a.payPeriodId === periodId && a.staffId === staffId,
      );
      const period = b.periods.find((p) => p.id === periodId);
      if (period?.status === "exported") throw new Error(PERIOD_EXPORTED);
      const at = nowIso();
      const trimmed = note?.trim() ? note.trim() : null;
      // T111: an approved timecard is settled — no second approval (which
      // would overwrite who approved it, when, and why) and no request for
      // changes. T136: unless it changed since approval and its owner
      // re-submitted the changes; then they are re-approved or returned.
      if (approval?.status === "approved") {
        if (approval.amendmentStatus === "open") throw new Error(TIMECARD_CHANGED_SINCE_APPROVAL);
        if (approval.amendmentStatus !== "submitted") throw new Error(TIMECARD_ALREADY_APPROVED);
        if (status === "changes_requested") {
          if (!trimmed) throw new Error(TIMECARD_RETURN_NEEDS_REASON);
          approval.amendmentStatus = "open";
          approval.amendmentNote = trimmed;
          approval.amendmentSubmittedAt = null;
          this.recordTimecardEvent(b, approval, "amendment_returned", at);
          return { ...approval };
        }
        const next = { ...approval };
        this.freezeApproval(b, next, review);
        this.assertNotApprovedElsewhere(b, next);
        Object.assign(approval, next, {
          decidedBy: this.userId,
          decidedAt: at,
          note: trimmed,
          amendmentStatus: null,
          amendmentOpenedAt: null,
          amendmentSubmittedAt: null,
          amendmentNote: null,
          exceptionOverrideNote: overrideNote,
        });
        this.recordTimecardEvent(b, approval, "reapproved", at);
        return { ...approval };
      }
      // T459: mirrors private.gate_hr_timecard_state — no decision in a
      // period that has not started, and only on a submitted timecard.
      if (period && period.startsOn > agencyToday()) throw new Error(periodNotStartedMessage(period.startsOn));
      if (approval?.status !== "submitted") throw new Error(TIMECARD_NOT_SUBMITTED);
      const next: HrTimecardApproval = { ...approval, status };
      if (status === "approved") {
        this.freezeApproval(b, next, review);
        if (
          period &&
          Math.round(next.approvedMinutes ?? 0) <= 0 &&
          !hasPaidLeaveInPeriod(b.timeOff, staffId, period)
        ) {
          throw new Error(TIMECARD_NOTHING_TO_APPROVE);
        }
        this.assertNotApprovedElsewhere(b, next);
      }
      Object.assign(approval, next, {
        decidedBy: this.userId,
        decidedAt: at,
        note: trimmed,
        exceptionOverrideNote: status === "approved" ? overrideNote : null,
      });
      this.recordTimecardEvent(b, approval, status, at);
      return { ...approval };
    });
  }

  async listDocuments(): Promise<HrDocument[]> {
    return this.load()
      .documents.filter((d) => d.active)
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  async createDocument(input: HrDocumentInput): Promise<HrDocument> {
    return this.mutate((b) => {
      const doc: HrDocument = {
        ...input,
        id: newId(),
        agencyId: this.agencyId,
      };
      b.documents.push(doc);
      return doc;
    });
  }

  async updateDocument(id: string, patch: Partial<HrDocumentInput>): Promise<HrDocument> {
    return this.mutate((b) => {
      const doc = b.documents.find((d) => d.id === id);
      if (!doc) throw new Error("Document not found.");
      Object.assign(doc, patch);
      return doc;
    });
  }

  async acknowledgeDocument(docId: string, signatureName: string): Promise<HrDocumentAck> {
    if (!signatureName.trim()) throw new Error("Type your full name to acknowledge.");
    return this.mutate((b) => {
      // Wave 7I: never record a signature on a document the signer
      // could not read — it must exist in the library with readable
      // content (body text or a file link). It must also be ACTIVE:
      // a deactivated document is not a signable target, even for a
      // caller who reaches this method directly (listDocuments hides
      // inactive documents, but the guard cannot rely on the lists).
      const doc = b.documents.find((d) => d.id === docId);
      if (!doc) throw new Error("Document not found.");
      if (!doc.active) {
        throw new Error(DOCUMENT_INACTIVE_ERROR);
      }
      if (!documentHasReadableContent(doc)) {
        throw new Error(DOCUMENT_NOT_READABLE_ERROR);
      }
      const ack: HrDocumentAck = {
        id: newId(),
        docId,
        staffId: this.userId,
        signatureName: signatureName.trim(),
        ackedAt: nowIso(),
      };
      b.acks.push(ack);
      return ack;
    });
  }

  async listDocumentAcks(docId?: string): Promise<HrDocumentAck[]> {
    return this.load()
      .acks.filter((a) => !docId || a.docId === docId)
      .sort((a, b) => (a.ackedAt < b.ackedAt ? 1 : -1));
  }

  /* ------------------------- New Hire Binder ------------------------- */
  /* Binder state is keyed by the SUBJECT staff member, but the store
   * instance belongs to the signed-in user — so reads merge every bucket
   * of this agency (the agencyShifts pattern), newest updatedAt wins,
   * and writes upsert into the caller's own bucket. */

  private allAgencyBuckets(): LocalBucket[] {
    const buckets: LocalBucket[] = [];
    if (this.storageAvailable()) {
      try {
        const raw = localStorage.getItem(LOCAL_KEY);
        const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
        for (const bucket of Object.values(root[this.agencyId] ?? {})) {
          if (bucket && typeof bucket === "object") buckets.push(bucket);
        }
      } catch {
        // Keep just the signed-in person's bucket.
      }
    }
    buckets.push(this.load());
    return buckets;
  }

  private mergedBinders(): Record<string, StaffBinder> {
    const out: Record<string, StaffBinder> = {};
    for (const bucket of this.allAgencyBuckets()) {
      for (const binder of Object.values(bucket.binders ?? {})) {
        const prev = out[binder.staffId];
        if (!prev || binder.updatedAt >= prev.updatedAt) out[binder.staffId] = binder;
      }
    }
    return out;
  }

  private mergedBinderDocuments(): BinderDocument[] {
    const byId = new Map<string, BinderDocument>();
    for (const bucket of this.allAgencyBuckets()) {
      for (const doc of bucket.binderDocuments ?? []) {
        const prev = byId.get(doc.id);
        if (!prev || doc.updatedAt >= prev.updatedAt) byId.set(doc.id, doc);
      }
    }
    return [...byId.values()];
  }

  private mergedEmergencyContacts(): Record<string, StaffEmergencyContact> {
    const out: Record<string, StaffEmergencyContact> = {};
    for (const bucket of this.allAgencyBuckets()) {
      for (const contact of Object.values(bucket.emergencyContacts ?? {})) {
        const prev = out[contact.staffId];
        if (!prev || contact.updatedAt >= prev.updatedAt) out[contact.staffId] = contact;
      }
    }
    return out;
  }

  async getBinderTemplate(): Promise<BinderTemplate> {
    assertCanViewBinderTemplates(this.actorRoleKey);
    return this.readBinderTemplate();
  }

  /** Ungated default-template read for internal use (binder flows). */
  private async readBinderTemplate(): Promise<BinderTemplate> {
    for (const bucket of this.allAgencyBuckets()) {
      if (bucket.binderTemplate) return bucket.binderTemplate;
    }
    return DEFAULT_BINDER_TEMPLATE;
  }

  async listBinderTemplates(): Promise<BinderTemplateLibrary> {
    assertCanViewBinderTemplates(this.actorRoleKey);
    return this.readBinderTemplateLibrary();
  }

  /** Ungated library read for internal use (binder snapshotting). */
  private async readBinderTemplateLibrary(): Promise<BinderTemplateLibrary> {
    const library = defaultBinderTemplateLibrary();
    // First bucket holding an override wins, per template — the same
    // merge-across-buckets rule the rest of the binder state follows.
    let defaultTemplate: BinderTemplate | null = null;
    const presetOverrides: Record<string, BinderTemplate> = {};
    for (const bucket of this.allAgencyBuckets()) {
      if (!defaultTemplate && bucket.binderTemplate) {
        defaultTemplate = bucket.binderTemplate;
      }
      for (const [key, template] of Object.entries(bucket.binderPresets ?? {})) {
        if (!(key in presetOverrides)) presetOverrides[key] = template;
      }
    }
    return {
      defaultTemplate: defaultTemplate ?? library.defaultTemplate,
      presets: library.presets.map((preset) => ({
        ...preset,
        template: presetOverrides[preset.key] ?? preset.template,
      })),
    };
  }

  async saveBinderTemplate(
    templateId: string,
    template: BinderTemplate,
  ): Promise<void> {
    assertCanEditBinderTemplates(this.actorRoleKey);
    validateBinderTemplate(template);
    if (templateId === "default") {
      this.mutate((b) => {
        b.binderTemplate = template;
      });
      return;
    }
    const known = defaultBinderTemplateLibrary().presets.some(
      (p) => p.key === templateId,
    );
    if (!known) throw new Error(`Unknown binder template "${templateId}".`);
    this.mutate((b) => {
      b.binderPresets = { ...(b.binderPresets ?? {}), [templateId]: template };
    });
  }

  async getBinder(staffId: string, roleKey?: string): Promise<StaffBinder> {
    const existing = this.mergedBinders()[staffId];
    if (existing) return existing;
    const library = await this.readBinderTemplateLibrary();
    const template = binderTemplateForRole(library, roleKey);
    const now = nowIso();
    const binder: StaffBinder = {
      id: newId(),
      agencyId: this.agencyId,
      staffId,
      sections: JSON.parse(JSON.stringify(template.sections)) as StaffBinder["sections"],
      createdAt: now,
      updatedAt: now,
    };
    this.mutate((b) => {
      b.binders[staffId] = binder;
    });
    return binder;
  }

  async peekBinder(staffId: string, roleKey?: string): Promise<StaffBinder> {
    const existing = this.mergedBinders()[staffId];
    if (existing) return existing;
    const library = await this.readBinderTemplateLibrary();
    return unsavedBinderSnapshot(this.agencyId, staffId, binderTemplateForRole(library, roleKey));
  }

  async listBinders(): Promise<StaffBinder[]> {
    return Object.values(this.mergedBinders()).filter(
      (b) => b.agencyId === this.agencyId,
    );
  }

  async listBinderDocuments(staffId: string): Promise<BinderDocument[]> {
    return this.mergedBinderDocuments()
      .filter((d) => d.staffId === staffId && d.agencyId === this.agencyId)
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? -1 : 1));
  }

  /** Demo store: a request is answered by a later upload, read across sessions. */
  async listBinderRequests(staffId: string): Promise<BinderRequest[]> {
    const documents = this.mergedBinderDocuments();
    const byId = new Map<string, BinderRequest>();
    for (const bucket of this.allAgencyBuckets()) {
      for (const request of bucket.binderRequests ?? []) {
        if (request.agencyId !== this.agencyId || request.staffId !== staffId) continue;
        if (!byId.get(request.id)?.cancelledAt) byId.set(request.id, request);
      }
    }
    return [...byId.values()].map((request) => {
      const upload = documents.find((doc) => doc.staffId === staffId && doc.itemKey === request.itemKey
        && doc.uploadedAt >= request.requestedAt);
      return { ...request, answeredAt: request.cancelledAt ? null : upload?.uploadedAt ?? null };
    });
  }

  async requestBinderDocument(staffId: string, itemKey: string): Promise<void> {
    if (!BINDER_REQUEST_LABELS[itemKey]) throw new Error("Choose the driver's license or the Form I-9 documents.");
    if (staffId === this.userId) throw new Error("This is your own binder. Upload your copy here.");
    if ((await this.listBinderRequests(staffId)).some((r) => r.itemKey === itemKey && binderRequestState(r) === "open")) {
      throw new Error("You already asked for this.");
    }
    const now = Date.now();
    this.mutate((b) => {
      b.binderRequests.push({
        id: newId(), agencyId: this.agencyId, staffId, itemKey, requestedByName: "HR",
        requestedAt: new Date(now).toISOString(),
        expiresAt: new Date(now + BINDER_REQUEST_DAYS * 86_400_000).toISOString(),
        cancelledAt: null, answeredAt: null,
      });
    });
  }

  async cancelBinderRequest(requestId: string): Promise<void> {
    // Another HR person's request is closed by a cancelled copy in this bucket.
    const request = this.allAgencyBuckets().flatMap((b) => b.binderRequests ?? []).find((r) => r.id === requestId);
    if (!request) throw new Error("Request not found.");
    this.mutate((b) => {
      b.binderRequests = [...b.binderRequests.filter((r) => r.id !== requestId), { ...request, cancelledAt: nowIso() }];
    });
  }

  async uploadBinderDocument(input: BinderDocumentUploadInput): Promise<BinderDocument> {
    validateBinderDocumentFile(input.file);
    const binder = await this.getBinder(input.staffId);
    const dataUrl = await fileToDataUrl(input.file);
    const now = nowIso();
    const existing = this.mergedBinderDocuments().find(
      (d) => d.binderId === binder.id && d.itemKey === input.itemKey,
    );
    const doc: BinderDocument = {
      id: existing?.id ?? newId(),
      agencyId: this.agencyId,
      binderId: binder.id,
      staffId: input.staffId,
      itemKey: input.itemKey,
      fileName: input.file.name,
      fileSize: input.file.size,
      mimeType: input.file.type || "application/octet-stream",
      storagePath: null,
      dataUrl,
      // A replacement file without a new date keeps the date on file.
      obtainedOn:
        input.obtainedOn === undefined
          ? (existing?.obtainedOn ?? null)
          : (input.obtainedOn ?? null),
      status: "on_file",
      uploadedBy: this.userId,
      uploadedByName: input.uploaderName,
      uploadedAt: now,
      verifiedBy: null,
      verifiedByName: null,
      verifiedAt: null,
      returnNote: null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.mutate((b) => {
      const idx = b.binderDocuments.findIndex((d) => d.id === doc.id);
      if (idx >= 0) b.binderDocuments[idx] = doc;
      else b.binderDocuments.push(doc);
    });
    return doc;
  }

  async verifyBinderDocument(
    documentId: string,
    verifierName: string,
  ): Promise<BinderDocument> {
    const doc = this.mergedBinderDocuments().find((d) => d.id === documentId);
    if (!doc) throw new Error("Document not found.");
    const now = nowIso();
    const updated: BinderDocument = {
      ...doc,
      status: "verified",
      verifiedBy: this.userId,
      verifiedByName: verifierName,
      verifiedAt: now,
      returnNote: null,
      updatedAt: now,
    };
    this.mutate((b) => {
      const idx = b.binderDocuments.findIndex((d) => d.id === documentId);
      if (idx >= 0) b.binderDocuments[idx] = updated;
      else b.binderDocuments.push(updated);
    });
    return updated;
  }

  async returnBinderDocument(documentId: string, note: string): Promise<BinderDocument> {
    const trimmed = note.trim();
    if (!trimmed) throw new Error("Say what needs fixing before sending a document back.");
    const doc = this.mergedBinderDocuments().find((d) => d.id === documentId);
    if (!doc) throw new Error("Document not found.");
    const updated: BinderDocument = {
      ...doc,
      status: "returned",
      returnNote: trimmed,
      verifiedBy: null,
      verifiedByName: null,
      verifiedAt: null,
      updatedAt: nowIso(),
    };
    this.mutate((b) => {
      const idx = b.binderDocuments.findIndex((d) => d.id === documentId);
      if (idx >= 0) b.binderDocuments[idx] = updated;
      else b.binderDocuments.push(updated);
    });
    return updated;
  }

  async setBinderDocumentObtainedOn(
    documentId: string,
    obtainedOn: string | null,
  ): Promise<BinderDocument> {
    const value = normalizeObtainedOn(obtainedOn);
    const doc = this.mergedBinderDocuments().find((d) => d.id === documentId);
    if (!doc || doc.agencyId !== this.agencyId) throw new Error("Document not found.");
    const canVerify =
      this.actorRoleKey === "administrator" || this.actorRoleKey === "hr";
    const updated: BinderDocument = { ...doc, obtainedOn: value, updatedAt: nowIso() };
    // Mirrors the hosted guard: a date change on a verified file by
    // someone who cannot verify sends it back to awaiting verification.
    if (doc.status === "verified" && doc.obtainedOn !== value && !canVerify) {
      updated.status = "on_file";
      updated.verifiedBy = null;
      updated.verifiedByName = null;
      updated.verifiedAt = null;
    }
    this.mutate((b) => {
      const idx = b.binderDocuments.findIndex((d) => d.id === documentId);
      if (idx >= 0) b.binderDocuments[idx] = updated;
      else b.binderDocuments.push(updated);
    });
    return updated;
  }

  async getBinderDocumentFileUrl(documentId: string): Promise<string | null> {
    const doc = this.mergedBinderDocuments().find((d) => d.id === documentId);
    return doc?.dataUrl ?? null;
  }

  async getBinderDocumentFile(
    documentId: string,
  ): Promise<{ name: string; blob: Blob } | null> {
    // Local mode keeps the file on this device as a data URL; there is no
    // server and no link to forward, so handing back the bytes directly
    // matches the hosted route's guarantee.
    const doc = this.mergedBinderDocuments().find((d) => d.id === documentId);
    if (!doc?.dataUrl) return null;
    const blob = await (await fetch(doc.dataUrl)).blob();
    return {
      name: doc.fileName || "document",
      blob:
        doc.mimeType && blob.type !== doc.mimeType
          ? new Blob([blob], { type: doc.mimeType })
          : blob,
    };
  }

  async getEmergencyContact(staffId: string): Promise<StaffEmergencyContact | null> {
    return this.mergedEmergencyContacts()[staffId] ?? null;
  }

  async saveEmergencyContact(
    staffId: string,
    input: EmergencyContactInput,
  ): Promise<StaffEmergencyContact> {
    validateEmergencyContact(input);
    const existing = this.mergedEmergencyContacts()[staffId];
    const now = nowIso();
    const contact: StaffEmergencyContact = {
      id: existing?.id ?? newId(),
      agencyId: this.agencyId,
      staffId,
      contactName: input.contactName.trim(),
      relationship: input.relationship.trim(),
      phone: input.phone.trim(),
      alternatePhone: input.alternatePhone?.trim() ? input.alternatePhone.trim() : null,
      address: input.address?.trim() ? input.address.trim() : null,
      updatedBy: this.userId,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.mutate((b) => {
      b.emergencyContacts[staffId] = contact;
    });
    return contact;
  }

  /* --------------------- Performance records (build 3) ---------------- */
  /* Like the binder, records are keyed by the SUBJECT staff member but
   * the store belongs to the signed-in user — reads merge every bucket
   * of this agency (newest updatedAt wins), writes upsert into the
   * caller's own bucket by record id. */

  private mergedPerformanceReviews(): PerformanceReview[] {
    const byId = new Map<string, PerformanceReview>();
    for (const bucket of this.allAgencyBuckets()) {
      for (const row of bucket.performanceReviews ?? []) {
        const prev = byId.get(row.id);
        if (!prev || row.updatedAt >= prev.updatedAt) byId.set(row.id, row);
      }
    }
    return [...byId.values()];
  }

  private mergedStaffCorrectiveActions(): StaffCorrectiveAction[] {
    const byId = new Map<string, StaffCorrectiveAction>();
    for (const bucket of this.allAgencyBuckets()) {
      for (const row of bucket.staffCorrectiveActions ?? []) {
        const prev = byId.get(row.id);
        if (!prev || row.updatedAt >= prev.updatedAt) byId.set(row.id, row);
      }
    }
    return [...byId.values()];
  }

  private upsertPerformanceReview(row: PerformanceReview): void {
    this.mutate((b) => {
      const idx = b.performanceReviews.findIndex((r) => r.id === row.id);
      if (idx >= 0) b.performanceReviews[idx] = row;
      else b.performanceReviews.push(row);
    });
  }

  private upsertStaffCorrectiveAction(row: StaffCorrectiveAction): void {
    this.mutate((b) => {
      const idx = b.staffCorrectiveActions.findIndex((r) => r.id === row.id);
      if (idx >= 0) b.staffCorrectiveActions[idx] = row;
      else b.staffCorrectiveActions.push(row);
    });
  }

  async listPerformanceReviews(staffId: string): Promise<PerformanceReview[]> {
    return this.mergedPerformanceReviews()
      .filter((r) => r.staffId === staffId)
      .sort((a, b) => (a.reviewDate < b.reviewDate ? 1 : -1));
  }

  async filePerformanceReview(
    input: PerformanceReviewInput,
  ): Promise<PerformanceReview> {
    validatePerformanceReviewInput(input);
    const now = nowIso();
    const row: PerformanceReview = {
      id: newId(),
      agencyId: this.agencyId,
      staffId: input.staffId,
      reviewDate: input.reviewDate,
      periodStart: input.periodStart,
      periodEnd: input.periodEnd,
      reviewerId: this.userId,
      reviewerName: input.reviewerName.trim(),
      rating: input.rating,
      strengths: input.strengths.trim(),
      growthAreas: input.growthAreas.trim(),
      goals: input.goals.trim(),
      state: "filed",
      ackSignatureName: null,
      ackAt: null,
      responseNote: null,
      responseAt: null,
      supersedesId: input.supersedesId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.upsertPerformanceReview(row);
    return row;
  }

  async acknowledgePerformanceReview(
    reviewId: string,
    signatureName: string,
  ): Promise<PerformanceReview> {
    validateAcknowledgmentSignature(signatureName);
    const row = this.mergedPerformanceReviews().find((r) => r.id === reviewId);
    if (!row) throw new Error("That review could not be found.");
    if (row.state !== "filed") {
      throw new Error("This review has already been acknowledged.");
    }
    const next: PerformanceReview = {
      ...row,
      state: "acknowledged",
      ackSignatureName: signatureName.trim(),
      ackAt: nowIso(),
      updatedAt: nowIso(),
    };
    this.upsertPerformanceReview(next);
    return next;
  }

  async addPerformanceReviewResponse(
    reviewId: string,
    note: string,
  ): Promise<PerformanceReview> {
    validateReviewResponse(note);
    const row = this.mergedPerformanceReviews().find((r) => r.id === reviewId);
    if (!row) throw new Error("That review could not be found.");
    if (row.state !== "acknowledged") {
      throw new Error("Acknowledge the review before adding a response.");
    }
    if (row.responseNote) {
      throw new Error("A response has already been added to this review.");
    }
    const next: PerformanceReview = {
      ...row,
      responseNote: note.trim(),
      responseAt: nowIso(),
      updatedAt: nowIso(),
    };
    this.upsertPerformanceReview(next);
    return next;
  }

  async listStaffCorrectiveActions(
    staffId: string,
  ): Promise<StaffCorrectiveAction[]> {
    return this.mergedStaffCorrectiveActions()
      .filter((r) => r.staffId === staffId)
      .sort((a, b) => (a.actionDate < b.actionDate ? 1 : -1));
  }

  async fileStaffCorrectiveAction(
    input: StaffCorrectiveActionInput,
  ): Promise<StaffCorrectiveAction> {
    validateStaffCorrectiveActionInput(input);
    const now = nowIso();
    const row: StaffCorrectiveAction = {
      id: newId(),
      agencyId: this.agencyId,
      staffId: input.staffId,
      actionDate: input.actionDate,
      issuerId: this.userId,
      issuerName: input.issuerName.trim(),
      level: input.level,
      description: input.description.trim(),
      expectations: input.expectations.trim(),
      followUpDate: input.followUpDate || null,
      ackState: "pending",
      ackSignatureName: null,
      ackAt: null,
      witnessName: null,
      outcome: "open",
      outcomeNote: null,
      outcomeAt: null,
      outcomeByName: null,
      supersedesId: input.supersedesId ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.upsertStaffCorrectiveAction(row);
    return row;
  }

  async acknowledgeStaffCorrectiveAction(
    actionId: string,
    ack: CorrectiveActionAckInput,
  ): Promise<StaffCorrectiveAction> {
    validateCorrectiveActionAck(ack);
    const row = this.mergedStaffCorrectiveActions().find((r) => r.id === actionId);
    if (!row) throw new Error("That corrective action could not be found.");
    if (row.ackState !== "pending") {
      throw new Error("This corrective action has already been acknowledged.");
    }
    const now = nowIso();
    const next: StaffCorrectiveAction =
      ack.kind === "signed"
        ? {
            ...row,
            ackState: "signed",
            ackSignatureName: ack.signatureName.trim(),
            ackAt: now,
            witnessName: null,
            updatedAt: now,
          }
        : {
            ...row,
            ackState: "declined",
            ackSignatureName: null,
            ackAt: now,
            witnessName: ack.witnessName.trim(),
            updatedAt: now,
          };
    this.upsertStaffCorrectiveAction(next);
    return next;
  }

  async setStaffCorrectiveActionOutcome(
    actionId: string,
    outcome: CorrectiveActionOutcome,
    note: string,
    actorName: string,
  ): Promise<StaffCorrectiveAction> {
    validateCorrectiveActionOutcome(note);
    const row = this.mergedStaffCorrectiveActions().find((r) => r.id === actionId);
    if (!row) throw new Error("That corrective action could not be found.");
    const now = nowIso();
    const next: StaffCorrectiveAction = {
      ...row,
      outcome,
      outcomeNote: note.trim(),
      outcomeAt: now,
      outcomeByName: actorName,
      updatedAt: now,
    };
    this.upsertStaffCorrectiveAction(next);
    return next;
  }

  /** Fill the lifecycle fields onto a request row written before TIME-OFF. */
  private normalizeLocalTimeOff(row: HrTimeOffRequest): HrTimeOffRequest {
    const days =
      Array.isArray(row.days) && row.days.length > 0
        ? row.days
        : buildRequestDays(row.startsOn, row.endsOn);
    return {
      ...row,
      kind: normalizeLeaveKind(row.kind),
      days,
      totalHours:
        typeof row.totalHours === "number" ? row.totalHours : sumRequestDayHours(days),
      cancelledBy: row.cancelledBy ?? null,
      cancelledAt: row.cancelledAt ?? null,
      cancelReason: row.cancelReason ?? null,
      createdAt: row.createdAt ?? row.decidedAt ?? new Date(0).toISOString(),
      updatedAt: row.updatedAt ?? row.createdAt ?? new Date(0).toISOString(),
    };
  }

  /** All buckets for this agency (local mode keeps one bucket per user). */
  private loadAllBuckets(): Record<string, LocalBucket> {
    const own = this.load();
    if (!this.storageAvailable()) return { [this.userId]: own };
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
      const buckets = root[this.agencyId] ?? {};
      for (const bucket of Object.values(buckets)) {
        if (!Array.isArray(bucket.timeOff)) bucket.timeOff = [];
        if (!Array.isArray(bucket.timeOffEvents)) bucket.timeOffEvents = [];
        if (!Array.isArray(bucket.timecardEvents)) bucket.timecardEvents = [];
        bucket.timeOff = bucket.timeOff.map((r) => this.normalizeLocalTimeOff(r));
      }
      if (buckets[this.userId]) {
        // Another handle may have written our bucket since we loaded it
        // (a manager deciding our request writes the requester's bucket):
        // storage wins, so refresh the in-memory copy.
        this.memory = buckets[this.userId];
      } else {
        buckets[this.userId] = own;
      }
      return buckets;
    } catch {
      return { [this.userId]: own };
    }
  }

  private saveBucketFor(ownerKey: string, bucket: LocalBucket): void {
    if (ownerKey === this.userId) {
      this.save(bucket);
      return;
    }
    if (!this.storageAvailable()) return;
    try {
      const raw = localStorage.getItem(LOCAL_KEY);
      const root = (raw ? JSON.parse(raw) : {}) as LocalRoot;
      if (!root[this.agencyId]) root[this.agencyId] = {};
      root[this.agencyId][ownerKey] = bucket;
      localStorage.setItem(LOCAL_KEY, JSON.stringify(root));
    } catch {
      // Storage full or unavailable: keep the in-memory copies.
    }
  }

  /** Locate a request and the bucket that owns it (requests live with their requester). */
  private findTimeOffBucket(
    requestId: string,
  ): { ownerKey: string; bucket: LocalBucket; request: HrTimeOffRequest } | null {
    for (const [ownerKey, bucket] of Object.entries(this.loadAllBuckets())) {
      const request = bucket.timeOff.find((t) => t.id === requestId);
      if (request) return { ownerKey, bucket, request };
    }
    return null;
  }

  private appendTimeOffEventLocal(
    b: LocalBucket,
    request: HrTimeOffRequest,
    event: HrTimeOffEvent["event"],
    note: string | null,
  ): void {
    b.timeOffEvents.push({
      id: newId(),
      agencyId: this.agencyId,
      requestId: request.id,
      actorId: this.userId,
      event,
      note,
      createdAt: nowIso(),
    });
  }

  async listTimeOffRequests(scope: { staffId?: string }): Promise<HrTimeOffRequest[]> {
    const all = Object.values(this.loadAllBuckets()).flatMap((b) => b.timeOff);
    const byId = new Map(all.map((r) => [r.id, r]));
    return [...byId.values()]
      .filter((t) => !scope.staffId || t.staffId === scope.staffId)
      .sort((a, b) => (a.startsOn < b.startsOn ? 1 : -1));
  }

  async listTimeOffEvents(requestId: string): Promise<HrTimeOffEvent[]> {
    return Object.values(this.loadAllBuckets())
      .flatMap((b) => b.timeOffEvents)
      .filter((e) => e.requestId === requestId)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  }

  private assertTimeOffBalanceLocal(
    b: LocalBucket,
    kind: HrTimeOffRequest["kind"],
    totalHours: number,
    staffId: string,
  ): void {
    if (!leaveTypeDebitsBalance(kind)) return;
    const balance = currentLeaveBalance(
      this.mergedLedger(b).filter((e) => e.staffId === staffId),
      kind,
    );
    const pending = pendingTimeOffHours(
      b.timeOff.map((r) => this.normalizeLocalTimeOff(r)),
      staffId,
      kind,
    );
    const check = validateTimeOffBalance(totalHours, balance - pending, kind);
    if (!check.ok) throw new Error(check.errors.join(" "));
  }

  /**
   * The agency's ledger across every local bucket (H-04): HR posts an
   * adjustment into HR's own bucket, a time-off debit lands in the
   * requester's — one ledger, so every surface reads every entry (the
   * same merge binders use). Deduped by id; `extra` is the bucket being
   * mutated (its unsaved rows count too).
   */
  private mergedLedger(extra?: LocalBucket): HrAccrualLedgerEntry[] {
    const byId = new Map<string, HrAccrualLedgerEntry>();
    for (const bucket of [...this.allAgencyBuckets(), ...(extra ? [extra] : [])]) {
      for (const entry of bucket.ledger ?? []) {
        if (entry.agencyId === this.agencyId) byId.set(entry.id, entry);
      }
    }
    return [...byId.values()];
  }

  private postLedgerEntryLocal(
    b: LocalBucket,
    input: LedgerEntryInput,
  ): HrAccrualLedgerEntry {
    const chain = this.mergedLedger(b).filter(
      (e) => e.staffId === input.staffId && e.leaveType === input.leaveType,
    );
    // H-04: genuine duplicates are refused; a correction is a reversal.
    const duplicate = ledgerDuplicateError(this.mergedLedger(b), input);
    if (duplicate) throw new Error(duplicate);
    const balance =
      currentLeaveBalance(chain, input.leaveType) +
      (input.accrued ?? 0) -
      (input.used ?? 0) +
      (input.adjustment ?? 0);
    const entry: HrAccrualLedgerEntry = {
      id: newId(),
      agencyId: this.agencyId,
      staffId: input.staffId,
      payPeriodId: input.payPeriodId ?? null,
      periodStart: input.periodStart ?? todayStamp(),
      leaveType: input.leaveType,
      accrued: input.accrued ?? 0,
      used: input.used ?? 0,
      adjustment: input.adjustment ?? 0,
      balance,
      note: input.note ?? null,
      createdAt: nowIso(),
      reversesEntryId: input.reversesEntryId ?? null,
      createdBy: this.userId,
      submissionKey: input.submissionKey ?? null,
    };
    b.ledger.push(entry);
    return entry;
  }

  async createTimeOffRequest(input: HrTimeOffRequestInput): Promise<HrTimeOffRequest> {
    const problems = validateTimeOffRequest(input);
    if (problems.length > 0) throw new Error(problems.join(" "));
    return this.mutate((b) => {
      const totalHours = sumRequestDayHours(input.days);
      const duplicate = b.timeOff.map((request) => this.normalizeLocalTimeOff(request)).find(
        (request) =>
          request.staffId === this.userId &&
          request.kind === input.kind &&
          (request.status === "pending" || request.status === "approved") &&
          request.startsOn === input.startsOn &&
          request.endsOn === input.endsOn &&
          request.days.length === input.days.length &&
          input.days.every((day) =>
            request.days.some((existing) => existing.date === day.date && existing.hours === day.hours),
          ),
      );
      if (duplicate) {
        throw new Error(
          `A matching ${duplicate.status} time-off request already exists for ${duplicate.startsOn} to ${duplicate.endsOn} (${totalHours}h, request ${duplicate.id}).`,
        );
      }
      this.assertTimeOffBalanceLocal(b, input.kind, totalHours, this.userId);
      const now = nowIso();
      const req: HrTimeOffRequest = {
        id: newId(),
        agencyId: this.agencyId,
        siteId: input.siteId ?? null,
        staffId: this.userId,
        kind: input.kind,
        startsOn: input.startsOn,
        endsOn: input.endsOn,
        status: "pending",
        reason: input.reason,
        days: [...input.days].sort((a, c) => (a.date < c.date ? -1 : 1)),
        totalHours,
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
        cancelledBy: null,
        cancelledAt: null,
        cancelReason: null,
        createdAt: now,
        updatedAt: now,
      };
      b.timeOff.push(req);
      this.appendTimeOffEventLocal(b, req, "submitted", null);
      return req;
    });
  }

  async decideTimeOffRequest(
    id: string,
    approve: boolean,
    note?: string,
  ): Promise<HrTimeOffRequest> {
    const found = this.findTimeOffBucket(id);
    if (!found) throw new Error("Time-off request not found.");
    const { ownerKey, bucket, request } = found;
    if (request.staffId === this.userId) {
      throw new Error("Someone else must decide your own time off.");
    }
    assertCanDecideTimeOff(request);
    request.status = approve ? "approved" : "denied";
    request.decidedBy = this.userId;
    request.decidedAt = nowIso();
    request.decisionNote = note?.trim() ? note.trim() : null;
    request.updatedAt = nowIso();
    this.appendTimeOffEventLocal(bucket, request, approve ? "approved" : "denied", request.decisionNote);
    // Ledger integration mirrors the Supabase implementation: approving a
    // paid request debits the balance by the request's total hours.
    // Decisions are final — a reversal goes through cancelTimeOffRequest.
    if (approve && leaveTypeDebitsBalance(request.kind)) {
      this.postLedgerEntryLocal(bucket, {
        staffId: request.staffId,
        leaveType: request.kind,
        used: request.totalHours,
        note: `time-off ${request.id}`,
        submissionKey: `time-off:${request.id}:debit`,
      });
    }
    this.saveBucketFor(ownerKey, bucket);
    return request;
  }

  async cancelTimeOffRequest(
    id: string,
    opts?: { reason?: string },
  ): Promise<HrTimeOffRequest> {
    const found = this.findTimeOffBucket(id);
    if (!found) throw new Error("Time-off request not found.");
    const { ownerKey, bucket, request } = found;
    assertCanCancelTimeOff(request, {
      byManager: request.staffId !== this.userId,
      today: todayStamp(),
      reason: opts?.reason,
    });
    const wasApproved = request.status === "approved";
    const reason = opts?.reason?.trim() ? opts.reason.trim() : null;
    request.status = "cancelled";
    request.cancelledBy = this.userId;
    request.cancelledAt = nowIso();
    request.cancelReason = reason;
    request.updatedAt = nowIso();
    this.appendTimeOffEventLocal(bucket, request, "cancelled", reason);
    // Cancelling an approved paid request restores the debited hours.
    if (wasApproved && leaveTypeDebitsBalance(request.kind)) {
      this.postLedgerEntryLocal(bucket, {
        staffId: request.staffId,
        leaveType: request.kind,
        adjustment: request.totalHours,
        note: `time-off restored ${request.id}`,
        submissionKey: `time-off:${request.id}:restore`,
      });
    }
    this.saveBucketFor(ownerKey, bucket);
    return request;
  }

  async listReadinessRequirements(): Promise<HrReadinessRequirement[]> {
    // H-19 (HR P0, 2026-12-05): requirements are AGENCY records — HR
    // saves them into HR's own bucket, so a staff member's self-view must
    // read every bucket in the agency (the same merge binders use), not
    // only their own; otherwise the self-view and HR disagree about what
    // is required. The reader's own bucket wins on an id collision.
    const byId = new Map<string, HrReadinessRequirement>();
    for (const bucket of this.allAgencyBuckets()) {
      for (const requirement of bucket.requirements ?? []) {
        if (requirement.agencyId === this.agencyId) byId.set(requirement.id, requirement);
      }
    }
    for (const requirement of this.load().requirements) byId.set(requirement.id, requirement);
    return [...byId.values()]
      .filter((r) => r.active)
      .sort((a, b) => a.label.localeCompare(b.label));
  }

  async saveReadinessRequirement(
    input: HrReadinessRequirementInput,
  ): Promise<HrReadinessRequirement> {
    return this.mutate((b) => {
      if (input.id) {
        const existing = b.requirements.find((r) => r.id === input.id);
        if (!existing) throw new Error("Requirement not found.");
        Object.assign(existing, {
          key: input.key,
          label: input.label,
          kind: input.kind,
          dueEveryDays: input.dueEveryDays,
          requiredRoleKeys: input.requiredRoleKeys,
          active: input.active,
          ...(input.dmhRequirementId === undefined
            ? {}
            : { dmhRequirementId: input.dmhRequirementId, dmhRecordKeys: input.dmhRecordKeys ?? [] }),
        });
        return existing;
      }
      const created: HrReadinessRequirement = {
        id: newId(),
        agencyId: this.agencyId,
        key: input.key,
        label: input.label,
        kind: input.kind,
        dueEveryDays: input.dueEveryDays,
        requiredRoleKeys: input.requiredRoleKeys,
        active: input.active,
        dmhRequirementId: input.dmhRequirementId ?? null,
        dmhRecordKeys: input.dmhRecordKeys ?? [],
      };
      b.requirements.push(created);
      return created;
    });
  }

  async getComplianceEvidence(staffId: string): Promise<ComplianceEvidence> {
    // Local mode has no certificate/training/delegation/document tables;
    // the only local evidence is what the bucket carries (the Evergreen
    // demo seeds fictional projections for its staff). Anyone else has no
    // local evidence to roll up.
    return (
      this.load().evidence[staffId] ?? {
        certs: [],
        trainings: [],
        delegations: [],
        docAcks: [],
      }
    );
  }

  async listStaffingPatterns(scope: { staffId?: string }): Promise<HrStaffingPattern[]> {
    return this.load()
      .patterns.filter((p) => !scope.staffId || p.staffId === scope.staffId)
      .sort((a, b) => {
        const nameA = a.staffName ?? a.staffId;
        const nameB = b.staffName ?? b.staffId;
        return nameA.localeCompare(nameB);
      });
  }

  async createStaffingPattern(input: HrStaffingPatternInput): Promise<HrStaffingPattern> {
    return this.mutate((b) => {
      const pattern: HrStaffingPattern = {
        ...input,
        id: newId(),
        agencyId: this.agencyId,
      };
      b.patterns.push(pattern);
      return pattern;
    });
  }

  async updateStaffingPattern(
    id: string,
    patch: Partial<HrStaffingPatternInput>,
  ): Promise<HrStaffingPattern> {
    return this.mutate((b) => {
      const pattern = b.patterns.find((p) => p.id === id);
      if (!pattern) throw new Error("Staffing pattern not found.");
      Object.assign(pattern, patch);
      return pattern;
    });
  }

  async setStaffingPatternActive(id: string, active: boolean): Promise<void> {
    this.mutate((b) => {
      const pattern = b.patterns.find((p) => p.id === id);
      if (!pattern) throw new Error("Staffing pattern not found.");
      pattern.active = active;
    });
  }

  /* ------------------------- PTO accrual policies ------------------------- */

  async listAccrualPolicies(): Promise<HrAccrualPolicy[]> {
    return this.load()
      .policies.slice()
      .sort(
        (a, b) =>
          a.leaveType.localeCompare(b.leaveType) ||
          (b.effectiveFrom < a.effectiveFrom ? -1 : 1),
      );
  }

  async createAccrualPolicy(input: AccrualPolicyInput): Promise<HrAccrualPolicy> {
    const problems = validateAccrualPolicy(input);
    if (problems.length > 0) throw new Error(problems.join(" "));
    return this.mutate((b) => {
      const now = nowIso();
      const policy: HrAccrualPolicy = {
        ...input,
        id: newId(),
        agencyId: this.agencyId,
        active: true,
        createdBy: this.userId,
        createdAt: now,
        updatedAt: now,
      };
      b.policies.push(policy);
      return policy;
    });
  }

  async updateAccrualPolicy(
    id: string,
    patch: Partial<AccrualPolicyInput>,
  ): Promise<HrAccrualPolicy> {
    return this.mutate((b) => {
      const policy = b.policies.find((p) => p.id === id);
      if (!policy) throw new Error("Accrual policy not found.");
      const problems = validateAccrualPolicy({ ...policy, ...patch });
      if (problems.length > 0) throw new Error(problems.join(" "));
      Object.assign(policy, patch, { updatedAt: nowIso() });
      return policy;
    });
  }

  async setAccrualPolicyActive(id: string, active: boolean): Promise<HrAccrualPolicy> {
    return this.mutate((b) => {
      const policy = b.policies.find((p) => p.id === id);
      if (!policy) throw new Error("Accrual policy not found.");
      policy.active = active;
      policy.updatedAt = nowIso();
      return policy;
    });
  }

  /* ------------------------------ Leave ledger --------------------------- */

  async listLedgerEntries(
    staffId: string,
    opts: { leaveType?: LeaveType } = {},
  ): Promise<HrAccrualLedgerEntry[]> {
    return this.mergedLedger(this.load())
      .filter(
        (e) =>
          e.staffId === staffId &&
          (!opts.leaveType || e.leaveType === opts.leaveType),
      )
      .sort(compareLedgerEntries);
  }

  async postLedgerEntry(input: LedgerEntryInput): Promise<HrAccrualLedgerEntry> {
    return this.mutate((b) => this.postLedgerEntryLocal(b, input));
  }

  async reverseLedgerEntry(entryId: string, reason: string): Promise<HrAccrualLedgerEntry> {
    const ledger = this.mergedLedger(this.load());
    const original = ledger.find((e) => e.id === entryId) ?? null;
    const problems = validateLedgerReversal(ledger, original, reason);
    if (problems.length > 0 || !original) throw new Error(problems.join(" "));
    return this.mutate((b) => this.postLedgerEntryLocal(b, buildLedgerReversal(original, reason)));
  }

  private carryoverView(basis: CarryoverBasis, year: number): LeaveCarryoverPreview {
    const today = todayStamp();
    const thisYear = Number(today.slice(0, 4));
    if (year !== thisYear && !(basis === "calendar_year" && year === thisYear + 1)) {
      throw new Error("Carryover is only available for this year and next year.");
    }
    const asOf = year === thisYear ? today : `${year}-01-01`;
    const run =
      this.allAgencyBuckets()
        .flatMap((bucket) => bucket.carryoverRuns ?? [])
        .filter((r) => r.basis === basis && r.year === year)
        .sort((a, b) => b.run.ranAt.localeCompare(a.run.ranAt))[0]?.run ?? null;
    const closed = basis === "calendar_year" && run !== null;
    const lines = closed
      ? []
      : leaveCarryoverLines({ policies: this.load().policies, ledger: this.mergedLedger(), basis, asOf, staffAccess: this.staffAccess });
    return {
      basis,
      year,
      run,
      lines,
      canRun: !closed && asOf <= today && lines.length > 0,
      fingerprint: leaveCarryoverFingerprint(lines),
    };
  }

  async previewLeaveCarryover(basis: CarryoverBasis, year: number): Promise<LeaveCarryoverPreview> {
    return this.carryoverView(basis, year);
  }

  async runLeaveCarryover(basis: CarryoverBasis, year: number, fingerprint: string): Promise<LeaveCarryoverRun> {
    const view = this.carryoverView(basis, year);
    if (year > Number(todayStamp().slice(0, 4))) throw new Error(carryoverEarlyError(year));
    if (basis === "calendar_year" && view.run) throw new Error(carryoverDoneError(year));
    if (view.lines.length === 0) throw new Error(CARRYOVER_EMPTY_ERROR);
    if (view.fingerprint !== fingerprint) throw new Error(CARRYOVER_CHANGED_ERROR);
    return this.mutate((b) => {
      for (const line of view.lines) {
        this.postLedgerEntryLocal(b, {
          staffId: line.staffId,
          leaveType: line.leaveType,
          periodStart: line.startsOn,
          adjustment: -line.forfeited,
          note: `carryover ${line.startsOn.slice(0, 4)}`,
          submissionKey: `${CARRYOVER_KEY}${line.staffId}:${line.leaveType}:${line.startsOn}`,
        });
      }
      const run: LeaveCarryoverRun = { ...leaveCarryoverTotals(view.lines), ranAt: nowIso(), ranBy: "" };
      b.carryoverRuns = [...(b.carryoverRuns ?? []), { basis, year, run }];
      return run;
    });
  }

  /* ----------------------------- Overtime rules --------------------------- */

  async getOvertimeRules(): Promise<HrOvertimeRules> {
    const stored = this.load().overtimeRules;
    if (stored) return { ...stored };
    return {
      ...DEFAULT_OVERTIME_RULES,
      agencyId: this.agencyId,
      updatedBy: null,
      updatedAt: nowIso(),
    };
  }

  async saveOvertimeRules(input: OvertimeRulesInput): Promise<HrOvertimeRules> {
    if (!(input.weeklyThresholdHours > 0)) {
      throw new Error("Weekly overtime threshold must be above 0 hours.");
    }
    if (input.dailyThresholdHours !== null && !(input.dailyThresholdHours > 0)) {
      throw new Error("Daily overtime threshold must be above 0 hours.");
    }
    if (!(input.seventhDayThresholdHours >= 0)) {
      throw new Error("Seventh-day overtime threshold cannot be negative.");
    }
    return this.mutate((b) => {
      const rules: HrOvertimeRules = {
        ...input,
        agencyId: this.agencyId,
        updatedBy: this.userId,
        updatedAt: nowIso(),
      };
      b.overtimeRules = rules;
      return { ...rules };
    });
  }

  /* ------------------------- D53: per-site pay rates ---------------------- */

  async listSitePayRates(): Promise<HrStaffSitePayRate[]> {
    return this.load()
      .payRates.filter((r) => r.agencyId === this.agencyId)
      .map((r) => ({ ...r }));
  }

  async setSitePayRate(staffId: string, siteId: string, hourlyRate: string): Promise<HrStaffSitePayRate> {
    const rate = normalizePayRate(hourlyRate);
    if (!staffId || !siteId) throw new Error("Choose a staff member and a site.");
    return this.mutate((b) => {
      const existing = b.payRates.find(
        (r) => r.agencyId === this.agencyId && r.staffId === staffId && r.siteId === siteId,
      );
      if (existing) {
        existing.hourlyRate = rate;
        existing.updatedBy = this.userId;
        existing.updatedAt = nowIso();
        return { ...existing };
      }
      const row: HrStaffSitePayRate = {
        id: newId(),
        agencyId: this.agencyId,
        staffId,
        siteId,
        hourlyRate: rate,
        updatedBy: this.userId,
        updatedAt: nowIso(),
      };
      b.payRates.push(row);
      return { ...row };
    });
  }

  async removeSitePayRate(staffId: string, siteId: string): Promise<void> {
    await this.mutate((b) => {
      b.payRates = b.payRates.filter(
        (r) => !(r.agencyId === this.agencyId && r.staffId === staffId && r.siteId === siteId),
      );
    });
  }

  /* --------------------- T261: payroll employee numbers ------------------- */
  // Mirrors the database rules: 100+, unique within the agency, never
  // reused (a ledger of every number issued), and the next number is always
  // past the highest ever issued.

  private nextLocalEmployeeNumber(b: LocalBucket): number {
    let max = 99;
    for (const r of b.employeeNumbers) if (r.agencyId === this.agencyId) max = Math.max(max, r.employeeNumber);
    for (const l of b.employeeNumberLedger) max = Math.max(max, l.employeeNumber);
    return max + 1;
  }

  async listEmployeeNumbers(): Promise<HrStaffEmployeeNumber[]> {
    return this.load()
      .employeeNumbers.filter((r) => r.agencyId === this.agencyId)
      .sort((a, b) => a.employeeNumber - b.employeeNumber)
      .map((r) => ({ ...r }));
  }

  async setEmployeeNumber(staffId: string, employeeNumber: string | number): Promise<HrStaffEmployeeNumber> {
    const value = normalizeEmployeeNumber(employeeNumber);
    if (!staffId) throw new Error("Choose a staff member.");
    return this.mutate((b) => {
      const holder =
        b.employeeNumberLedger.find((l) => l.employeeNumber === value)?.staffId ??
        b.employeeNumbers.find((r) => r.agencyId === this.agencyId && r.employeeNumber === value)?.staffId;
      if (holder && holder !== staffId) throw new Error(employeeNumberTakenMessage(value));
      if (!b.employeeNumberLedger.some((l) => l.employeeNumber === value)) {
        b.employeeNumberLedger.push({ employeeNumber: value, staffId });
      }
      const existing = b.employeeNumbers.find(
        (r) => r.agencyId === this.agencyId && r.staffId === staffId,
      );
      if (existing) {
        existing.employeeNumber = value;
        existing.updatedBy = this.userId;
        existing.updatedAt = nowIso();
        return { ...existing };
      }
      const row: HrStaffEmployeeNumber = {
        agencyId: this.agencyId,
        staffId,
        employeeNumber: value,
        updatedBy: this.userId,
        updatedAt: nowIso(),
      };
      b.employeeNumbers.push(row);
      return { ...row };
    });
  }

  async ensureEmployeeNumbers(
    staffIds: string[],
  ): Promise<Pick<HrStaffEmployeeNumber, "staffId" | "employeeNumber">[]> {
    const ids = [...new Set(staffIds.filter(Boolean))];
    if (ids.length === 0) return [];
    return this.mutate((b) => {
      for (const staffId of ids) {
        if (b.employeeNumbers.some((r) => r.agencyId === this.agencyId && r.staffId === staffId)) continue;
        const employeeNumber = this.nextLocalEmployeeNumber(b);
        b.employeeNumbers.push({
          agencyId: this.agencyId,
          staffId,
          employeeNumber,
          updatedBy: this.userId,
          updatedAt: nowIso(),
        });
        b.employeeNumberLedger.push({ employeeNumber, staffId });
      }
      return b.employeeNumbers
        .filter((r) => r.agencyId === this.agencyId && ids.includes(r.staffId))
        .sort((x, y) => x.employeeNumber - y.employeeNumber)
        .map((r) => ({ staffId: r.staffId, employeeNumber: r.employeeNumber }));
    });
  }

  /* ------------------------------- Shift swaps --------------------------- */

  private getShiftLocal(b: LocalBucket, id: string): HrShift {
    const shift = b.shifts.find((s) => s.id === id);
    if (!shift) throw new Error("Shift not found.");
    return shift;
  }

  private getSwapLocal(b: LocalBucket, id: string): HrShiftSwap {
    const swap = b.swaps.find((s) => s.id === id);
    if (!swap) throw new Error("Shift swap not found.");
    return swap;
  }

  async listShiftSwaps(
    scope: { staffId?: string; status?: ShiftSwapStatus } = {},
  ): Promise<HrShiftSwap[]> {
    return this.load()
      .swaps.filter(
        (s) =>
          (!scope.staffId ||
            s.requesterId === scope.staffId ||
            s.targetStaffId === scope.staffId) &&
          (!scope.status || s.status === scope.status),
      )
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async createShiftSwap(input: ShiftSwapInput): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    return this.mutate((b) => {
      const offered = this.getShiftLocal(b, input.offeredShiftId);
      const targetId = input.targetStaffId ?? null;
      // T651: a schedule manager may post for someone they schedule.
      const requesterId = input.onBehalfOfStaffId || this.userId;
      const onBehalf = requesterId !== this.userId;
      if (onBehalf) {
        const role = this.swapScope?.roleKey ?? "";
        if (
          !["administrator", "program_manager", "house_manager", "hr"].includes(role) ||
          !swapTargetVisible(this.swapScope!, this.userId, requesterId)
        ) {
          throw new Error("You can post a swap only for shifts at houses you schedule.");
        }
        if (offered.staffId !== requesterId || offered.status !== "published") {
          throw new Error("Only a published shift on this person's schedule can be swapped.");
        }
      }
      // The database holds everyone to these two (hr_shift_swap_guard).
      if (offered.status !== "published") {
        throw new Error("Only a published shift that has not started can be swapped.");
      }
      const shifts = this.agencyShifts();
      if (b.swaps.some((s) => s.offeredShiftId === offered.id && s.requesterId === requesterId && swapStillPending({ swap: s, shifts }))) {
        throw new Error("This shift is already offered for swap.");
      }
      if (targetId !== null && targetId === requesterId) {
        throw new Error(onBehalf ? "Choose a different person to take the shift." : "You can't offer a shift swap to yourself.");
      }
      // Batch 47: same staffVisibleTo rule as the picker and the hosted
      // store — an out-of-scope target is refused, not just hidden.
      if (
        targetId !== null &&
        this.swapScope &&
        !swapTargetVisible(this.swapScope, this.userId, targetId)
      ) {
        throw new Error(SWAP_TARGET_OUT_OF_SCOPE);
      }
      let claimedShift: HrShift | null = null;
      if (input.requestedShiftId) {
        claimedShift = this.getShiftLocal(b, input.requestedShiftId);
      }
      const problems = validateShiftSwap({
        offeredShift: offered,
        requesterId,
        requesterShifts: b.shifts.filter((s) => s.staffId === requesterId),
        claimerId: targetId ?? "unclaimed",
        claimerShifts: targetId
          ? b.shifts.filter((s) => s.staffId === targetId)
          : [],
        claimedShift,
        nowIso: nowIso(),
      });
      if (problems.length > 0) throw new Error(problems.join(" "));
      const now = nowIso();
      const swap: HrShiftSwap = {
        id: newId(),
        agencyId: this.agencyId,
        requesterId,
        offeredShiftId: input.offeredShiftId,
        requestedShiftId: input.requestedShiftId ?? null,
        targetStaffId: targetId,
        status: "pending",
        decidedBy: null,
        decidedAt: null,
        decisionNote: null,
        createdAt: now,
        updatedAt: now,
        postedBy: this.userId,
        acceptedAt: null,
      };
      b.swaps.push(swap);
      return swap;
    });
  }

  async claimShiftSwap(
    id: string,
    claimerId: string,
    counterOfferShiftId?: string,
  ): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    return this.mutate((b) => {
      const swap = this.getSwapLocal(b, id);
      if (swap.status !== "pending") {
        throw new Error("This shift swap is no longer open.");
      }
      if (claimerId === swap.requesterId) {
        throw new Error("You can't claim your own shift-swap posting.");
      }
      if (swap.targetStaffId !== null && swap.targetStaffId !== claimerId) {
        throw new Error("This shift was offered to someone else.");
      }
      if (swap.acceptedAt) throw new Error("You already accepted this swap.");
      const offered = this.getShiftLocal(b, swap.offeredShiftId);
      let claimedShift: HrShift | null = null;
      if (counterOfferShiftId) {
        claimedShift = this.getShiftLocal(b, counterOfferShiftId);
        if (claimedShift.staffId !== claimerId) {
          throw new Error("The counter-offered shift isn't assigned to you.");
        }
      } else if (swap.requestedShiftId) {
        claimedShift = this.getShiftLocal(b, swap.requestedShiftId);
      }
      const problems = validateShiftSwap({
        offeredShift: offered,
        requesterId: swap.requesterId,
        requesterShifts: b.shifts.filter((s) => s.staffId === swap.requesterId),
        claimerId,
        claimerShifts: b.shifts.filter((s) => s.staffId === claimerId),
        claimedShift,
        nowIso: nowIso(),
      });
      if (problems.length > 0) throw new Error(problems.join(" "));
      if (offered.status !== "published" || offered.staffId !== swap.requesterId) {
        throw new Error("This shift can no longer be swapped. It has started or is off the schedule.");
      }
      swap.targetStaffId = claimerId;
      swap.acceptedAt = nowIso();
      if (counterOfferShiftId) swap.requestedShiftId ??= counterOfferShiftId;
      swap.updatedAt = nowIso();
      return swap;
    });
  }

  async decideShiftSwap(
    id: string,
    approve: boolean,
    decidedBy: string,
    note?: string,
  ): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    const b = this.load();
    const swap = this.getSwapLocal(b, id);
    if (swap.status !== "pending") {
      throw new Error("This shift swap has already been decided.");
    }
    // Both shifts and the swap go into one storage write, after every check
    // (mirrors the hosted approve_shift_swap transaction).
    const moved: { before: HrShift; after: HrShift }[] = [];
    if (approve) {
      if (!swap.targetStaffId) {
        throw new Error("This swap has no one to assign the shift to.");
      }
      const offered = this.getShiftLocal(b, swap.offeredShiftId);
      const requested = swap.requestedShiftId ? this.getShiftLocal(b, swap.requestedShiftId) : null;
      if (offered.staffId !== swap.requesterId || offered.status === "cancelled") {
        throw new Error("This swap is out of date: the offered shift is no longer on the requester's schedule.");
      }
      if (requested && (requested.staffId !== swap.targetStaffId || requested.status === "cancelled")) {
        throw new Error("This swap is out of date: the requested shift is no longer on the other person's schedule.");
      }
      if ([offered, requested].some((shift) => shift && shiftHasEnded(shift.endsAt))) throw new PastShiftError();
      // T585: neither person may end up on two shifts at once.
      const traded = new Set([offered.id, requested?.id].filter(Boolean));
      const others = this.agencyShifts().filter((shift) => !traded.has(shift.id));
      const targetClash = findShiftOverlaps({ ...offered, staffId: swap.targetStaffId }, others);
      if (targetClash.length) throw new ShiftOverlapError(targetClash);
      if (requested) {
        const requesterClash = findShiftOverlaps({ ...requested, staffId: swap.requesterId }, others);
        if (requesterClash.length) throw new ShiftOverlapError(requesterClash);
      }
      const timeOff = this.agencyTimeOff();
      if (
        approvedTimeOffDuring(timeOff, swap.targetStaffId, offered) ||
        (requested && approvedTimeOffDuring(timeOff, swap.requesterId, requested))
      ) {
        throw new TimeOffConflictError(SWAP_ONTO_TIME_OFF);
      }
      // A new person on each shift: their own fresh "Got it".
      const handTo = (shift: HrShift, staffId: string) =>
        moved.push({ before: shift, after: { ...shift, staffId, acknowledgedAt: null, timeOffReason: null } });
      if (requested) handTo(requested, swap.requesterId);
      handTo(offered, swap.targetStaffId);
    }
    const at = nowIso();
    const decided: HrShiftSwap = {
      ...swap,
      status: approve ? "approved" : "denied",
      decidedBy,
      decidedAt: at,
      decisionNote: note?.trim() ? note.trim() : null,
      updatedAt: at,
    };
    // X7 (d): one Activity entry per shift that changed hands, as the
    // hr_shifts_audit trigger writes; a denied swap changes no shift.
    saveWithLocalShiftAudit(moved.map((change) => ({ op: "update" as const, ...change })), this.userId, () =>
      this.writeShiftBuckets({
        [this.userId]: {
          ...b,
          shifts: b.shifts.map((shift) => moved.find((change) => change.before.id === shift.id)?.after ?? shift),
          swaps: b.swaps.map((row) => (row.id === id ? decided : row)),
        },
      }),
    );
    return decided;
  }

  async cancelShiftSwap(id: string): Promise<HrShiftSwap> {
    this.assertSwapWritable();
    return this.mutate((b) => {
      const swap = this.getSwapLocal(b, id);
      if (swap.status !== "pending") {
        throw new Error("Only a pending swap can be cancelled.");
      }
      swap.status = "cancelled";
      swap.updatedAt = nowIso();
      return swap;
    });
  }

  /* ------------------------- kiosk time clock (Worker 3) ------------------ */
  /*
   * Local (localStorage) mirror of the Supabase impl. Entity shapes match
   * Worker 1's hr.ts types; verifyKioskCredential mirrors the
   * verify_kiosk_credential RPC (see that method) and returns its flat shape
   * (no site fields); token resolution is a hash lookup.
   */

  /**
   * Writes the test seed (known token + one staff member's employee number
   * and, unless omitted, SSN last 4) once. Test-only: only runs when
   * createHrStore was given a kioskTestSeed.
   */
  private async ensureKioskSeed(): Promise<void> {
    const seed = this.kioskTestSeed;
    if (!seed) return;
    const bucket = this.load();
    if (bucket.kioskTestSeeded) return;
    const tokenHash = await sha256Hex(seed.rawToken);
    const now = nowIso();
    bucket.kioskTokens.push({
      id: newId(),
      agencyId: this.agencyId,
      siteId: seed.siteId,
      label: "Test kiosk token",
      active: true,
      createdBy: this.userId,
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
      siteName: seed.siteName,
      tokenHash,
    });
    if (!bucket.employeeNumbers.some((r) => r.agencyId === this.agencyId && r.staffId === seed.staffId)) {
      bucket.employeeNumbers.push({
        agencyId: this.agencyId,
        staffId: seed.staffId,
        employeeNumber: seed.employeeNumber,
        updatedBy: this.userId,
        updatedAt: now,
      });
      bucket.employeeNumberLedger.push({ employeeNumber: seed.employeeNumber, staffId: seed.staffId });
    }
    if (seed.ssnLast4) {
      bucket.ssnLast4.push({
        agencyId: this.agencyId,
        staffId: seed.staffId,
        last4: normalizeSsnLast4(seed.ssnLast4),
        updatedBy: this.userId,
        updatedAt: now,
      });
    }
    bucket.kioskDisplayNames = { ...(bucket.kioskDisplayNames ?? {}), [seed.staffId]: seed.displayName };
    bucket.kioskTestSeeded = true;
    this.save(bucket);
  }

  /** Safe token: drops tokenHash and the siteName display hint. */
  private tokenSafe(t: LocalKioskTokenRow): HrKioskToken {
    return {
      id: t.id,
      agencyId: t.agencyId,
      siteId: t.siteId,
      label: t.label,
      active: t.active,
      createdBy: t.createdBy,
      createdAt: t.createdAt,
      lastUsedAt: t.lastUsedAt,
      revokedAt: t.revokedAt,
    };
  }

  private findTokenLocal(
    bucket: LocalBucket,
    tokenHash: string,
  ): LocalKioskTokenRow | undefined {
    return bucket.kioskTokens.find(
      (t) => t.tokenHash === tokenHash && t.active && t.revokedAt == null,
    );
  }

  /** The live last 4 for a staff member (local mirror of private.kiosk_ssn_last4). */
  private localSsnLast4(b: LocalBucket, staffId: string): LocalSsnLast4Row | undefined {
    return b.ssnLast4.find((r) => r.agencyId === this.agencyId && r.staffId === staffId);
  }

  private kioskAuditLocal(
    b: LocalBucket,
    token: LocalKioskTokenRow,
    employeeNumber: string,
    event: LocalKioskAuditRow["event"],
    detail: string | null,
  ): void {
    b.kioskAudit.push({
      agencyId: this.agencyId,
      siteId: token.siteId,
      tokenId: token.id,
      employeeNumber,
      event,
      detail,
      attemptedAt: nowIso(),
    });
  }

  /** Kiosk sign-in audit rows (local mirror; tests read it). */
  listKioskAuditLocal(): LocalKioskAuditRow[] {
    return this.load().kioskAudit.map((r) => ({ ...r }));
  }

  /**
   * Local mirror of verify_kiosk_credential: same order (token, lockout,
   * holder, missing last 4, compare), the same one refusal for an unknown
   * number and a wrong last 4, lockout per number ATTEMPTED (5 in a row, 15
   * minutes, the count restarts after the window), a clock pass on success,
   * and audit rows that never carry the digits.
   */
  async verifyKioskCredential(
    rawToken: string,
    employeeNumber: string,
    ssnLast4: string,
  ): Promise<KioskVerifyResult> {
    await this.ensureKioskSeed();
    const tokenHash = await sha256Hex(rawToken);
    const pass = randomTokenHex();
    const passHash = await sha256Hex(pass);
    return this.mutate((b) => {
      const token = this.findTokenLocal(b, tokenHash);
      if (!token) return { ok: false, reason: "bad_token" } as KioskVerifyResult;
      const key = normalizeKioskEmployeeNumber(employeeNumber);
      if (!/^\d{1,12}$/.test(key)) {
        this.kioskAuditLocal(b, token, employeeNumber.slice(0, 20), "credential_failed", "not an employee number");
        return { ok: false, reason: "bad_credential", attemptsLeft: null } as KioskVerifyResult;
      }
      let lock = b.credentialLockouts.find((l) => l.agencyId === this.agencyId && l.employeeNumber === key);
      const now = Date.now();
      if (lock?.lockedUntil && Date.parse(lock.lockedUntil) > now) {
        this.kioskAuditLocal(b, token, key, "credential_failed", "refused: number is locked");
        return { ok: false, reason: "locked", lockedUntil: lock.lockedUntil } as KioskVerifyResult;
      }
      if (lock?.lockedUntil) {
        lock.failedAttempts = 0;
        lock.lockedUntil = null;
      }
      const holder = b.employeeNumbers.find(
        (r) => r.agencyId === this.agencyId && String(r.employeeNumber) === key,
      );
      const expected = holder ? this.localSsnLast4(b, holder.staffId)?.last4 : undefined;
      if (holder && !expected) {
        this.kioskAuditLocal(b, token, key, "credential_missing", "no SSN last 4 on the staff record");
        return { ok: false, reason: "credential_missing" } as KioskVerifyResult;
      }
      if (holder && /^\d{4}$/.test(ssnLast4) && ssnLast4 === expected) {
        b.credentialLockouts = b.credentialLockouts.filter(
          (l) => !(l.agencyId === this.agencyId && l.employeeNumber === key),
        );
        token.lastUsedAt = nowIso();
        this.kioskAuditLocal(b, token, key, "credential_ok", null);
        const issuedAt = new Date(now).toISOString();
        const expiresAt = new Date(now + CLOCK_PASS_MINUTES * 60_000).toISOString();
        b.clockPasses.push({ passHash, tokenId: token.id, staffId: holder.staffId, issuedAt, expiresAt });
        return {
          ok: true,
          staffId: holder.staffId,
          displayName: b.kioskDisplayNames?.[holder.staffId] ?? null,
          photoUrl: null,
          pass,
          passExpiresAt: expiresAt,
        } as KioskVerifyResult;
      }
      if (!lock) {
        lock = { agencyId: this.agencyId, employeeNumber: key, failedAttempts: 0, lockedUntil: null };
        b.credentialLockouts.push(lock);
      }
      lock.failedAttempts += 1;
      const detail = holder ? "last 4 did not match" : "no active staff member holds this number";
      if (lock.failedAttempts >= MAX_CREDENTIAL_ATTEMPTS) {
        lock.lockedUntil = new Date(now + CREDENTIAL_LOCKOUT_MINUTES * 60_000).toISOString();
        this.kioskAuditLocal(b, token, key, "credential_locked",
          `${detail}; locked for ${CREDENTIAL_LOCKOUT_MINUTES} minutes after ${lock.failedAttempts} failed attempts`);
        return { ok: false, reason: "locked", lockedUntil: lock.lockedUntil } as KioskVerifyResult;
      }
      this.kioskAuditLocal(b, token, key, "credential_failed",
        `${detail}; ${lock.failedAttempts} of ${MAX_CREDENTIAL_ATTEMPTS} attempts used`);
      return {
        ok: false,
        reason: "bad_credential",
        attemptsLeft: MAX_CREDENTIAL_ATTEMPTS - lock.failedAttempts,
      } as KioskVerifyResult;
    });
  }

  async resolveKioskToken(rawToken: string): Promise<KioskSite> {
    await this.ensureKioskSeed();
    const bucket = this.load();
    const token = this.findTokenLocal(bucket, await sha256Hex(rawToken));
    if (!token) {
      throw new Error("Invalid kiosk token.");
    }
    return {
      siteId: token.siteId,
      siteName: token.siteName ?? "",
      agencyId: token.agencyId,
    };
  }

  /** The person's punches in the kiosk state window (local mirror). */
  private kioskPunchStateLocal(b: LocalBucket, staffId: string): KioskPunchState {
    const from = Date.now() - KIOSK_STATE_WINDOW_DAYS * 86_400_000;
    const punches = b.punches
      .filter(
        (p) =>
          p.agencyId === this.agencyId &&
          p.staffId === staffId &&
          Date.parse(p.punchedAt) >= from,
      )
      .map((p) => ({ kind: p.kind, punchedAt: p.punchedAt }));
    return kioskStateFromPunches(staffId, punches);
  }

  /**
   * Local mirror of kiosk_punch_state: the token must be active and the pass
   * must belong to it (and be under 7 days old); the staff member comes from
   * the pass; the answer is that person's recent punches and derived state.
   */
  async kioskPunchState(token: string, rawPass: string): Promise<KioskPunchState> {
    await this.ensureKioskSeed();
    const bucket = this.load();
    const tokenRow = this.findTokenLocal(bucket, await sha256Hex(token));
    if (!tokenRow) throw new Error("Invalid kiosk token.");
    const passHash = await sha256Hex(rawPass ?? "");
    const pass = bucket.clockPasses.find((p) => p.passHash === passHash && p.tokenId === tokenRow.id);
    if (!pass || Date.now() > Date.parse(pass.issuedAt) + CLOCK_PASS_REDEEM_DAYS * 86_400_000) {
      throw new Error("This kiosk sign-in is not valid. Sign in again with your employee number and last 4.");
    }
    return this.kioskPunchStateLocal(bucket, pass.staffId);
  }

  /**
   * Local mirror of the submit_kiosk_punch definer RPC: the raw token is
   * required and must belong to an active token (otherwise it throws
   * "Invalid kiosk token.", like the RPC's raise); verification_method is
   * stamped 'kiosk_pin' and remote derives false, exactly as the server
   * does. Never a direct insert in the Supabase impl.
   */
  async submitKioskPunch(
    token: string,
    input: KioskPunchInput,
  ): Promise<HrPunch> {
    await this.ensureKioskSeed();
    const d = new Date(input.punchedAt);
    if (Number.isNaN(d.getTime())) throw new Error("Invalid punch time.");
    const bucket = this.load();
    const tokenRow = this.findTokenLocal(bucket, await sha256Hex(token));
    if (!tokenRow) {
      throw new Error("Invalid kiosk token.");
    }
    // T262: the clock pass, as submit_kiosk_punch checks it — the staff
    // member comes from the pass, and the punch time must sit inside it.
    const passHash = await sha256Hex(input.pass ?? "");
    const pass = bucket.clockPasses.find((p) => p.passHash === passHash && p.tokenId === tokenRow.id);
    const issued = pass ? Date.parse(pass.issuedAt) : NaN;
    if (!pass || Date.now() > issued + CLOCK_PASS_REDEEM_DAYS * 86_400_000) {
      throw new Error("This kiosk sign-in is not valid. Sign in again with your employee number and last 4.");
    }
    if (d.getTime() > Date.now() + CLOCK_PASS_SKEW_MS) {
      throw new Error("A punch cannot be in the future.");
    }
    if (d.getTime() < issued - CLOCK_PASS_SKEW_MS || d.getTime() > Date.parse(pass.expiresAt) + CLOCK_PASS_SKEW_MS) {
      throw new Error("This punch time is outside its kiosk sign-in. Sign in again with your employee number and last 4.");
    }
    const staffId = pass.staffId;
    const state = this.kioskPunchStateLocal(bucket, staffId);
    guardKioskPunchState(
      kioskStateFromPunches(staffId, state.punches, input.punchedAt),
      input.kind,
    );
    const punch: HrPunch = {
      id: newId(),
      agencyId: this.agencyId,
      siteId: tokenRow.siteId,
      staffId,
      kind: input.kind,
      punchedAt: input.punchedAt,
      source: "kiosk",
      note: input.note?.trim() ? input.note.trim() : null,
      shiftId: input.shiftId ?? null,
      serviceType: input.serviceType?.trim()
        ? input.serviceType.trim()
        : undefined,
      individualId: input.individualId ?? undefined,
      verificationMethod: "kiosk_pin",
      offline: input.offline,
      remote: false,
      attestation: input.attestation ?? undefined,
    };
    return this.mutate((b) => {
      this.recordPunch(b, punch);
      return punch;
    });
  }

  async noteKioskLateClockIn(
    _token: string,
    input: KioskLateClockInInput,
  ): Promise<boolean> {
    const { recordKioskLateClockIn } = await import("./localApi");
    await recordKioskLateClockIn(input);
    return true;
  }

  /* ----------------- hub.remote_punch grants (local mirror) ---------------- */
  /*
   * In-memory (+localStorage-persisted) mirror of hr_staff_permission_grants.
   * Revocation is a soft delete (revoked_at), never a row delete.
   */

  private activeGrantLocal(
    b: LocalBucket,
    staffId: string,
  ): LocalGrantRow | undefined {
    return b.remoteGrants.find(
      (g) =>
        g.staffId === staffId &&
        g.permissionKey === "hub.remote_punch" &&
        g.revokedAt == null,
    );
  }

  private mapGrantLocal(
    b: LocalBucket,
    g: LocalGrantRow,
  ): RemotePunchGrant {
    const cred = b.credentials.find((c) => c.staffId === g.staffId);
    return {
      staffId: g.staffId,
      grantedBy: g.grantedBy,
      grantedAt: g.grantedAt,
      employeeIdNumber: cred ? cred.employeeIdNumber : null,
    };
  }

  async hasRemotePunch(staffId: string): Promise<boolean> {
    return this.activeGrantLocal(this.load(), staffId) != null;
  }

  async grantRemotePunch(
    staffId: string,
    grantedBy?: string,
  ): Promise<RemotePunchGrant> {
    return this.mutate((b) => {
      const existing = this.activeGrantLocal(b, staffId);
      if (existing) return this.mapGrantLocal(b, existing);
      const row: LocalGrantRow = {
        staffId,
        permissionKey: "hub.remote_punch",
        grantedBy: grantedBy ?? this.userId,
        grantedAt: nowIso(),
        revokedAt: null,
        revokedBy: null,
      };
      b.remoteGrants.push(row);
      return this.mapGrantLocal(b, row);
    });
  }

  async revokeRemotePunch(staffId: string): Promise<void> {
    this.mutate((b) => {
      const now = nowIso();
      for (const g of b.remoteGrants) {
        if (
          g.staffId === staffId &&
          g.permissionKey === "hub.remote_punch" &&
          g.revokedAt == null
        ) {
          g.revokedAt = now;
          g.revokedBy = this.userId;
        }
      }
    });
  }

  async listRemotePunchGrants(): Promise<RemotePunchGrant[]> {
    const b = this.load();
    return b.remoteGrants
      .filter(
        (g) => g.permissionKey === "hub.remote_punch" && g.revokedAt == null,
      )
      .sort((a, c) => (a.grantedAt < c.grantedAt ? 1 : -1))
      .map((g) => this.mapGrantLocal(b, g));
  }

  async suggestKioskShift(
    staffId: string,
    siteId: string,
  ): Promise<KioskShiftSuggestion | null> {
    const now = new Date();
    const stamp = todayStamp(now);
    const { from } = agencyDaysRange(centralTodayIso(new Date(now.getTime() - 86_400_000)));
    const shifts = await this.listShifts(from, agencyDaysRange(stamp).to, siteId);
    const mine = kioskShiftNow(shifts, staffId, now);
    if (mine) {
      return {
        shiftLabel: mine.title,
        serviceType: null,
        individualId: null,
        individualName: null,
        startsAt: mine.startsAt,
      };
    }
    const patterns = await this.listStaffingPatterns({ staffId });
    // The agency day's weekday, not the device's.
    const weekday = new Date(`${stamp}T12:00:00Z`).getUTCDay();
    const pattern = patterns.find(
      (p) =>
        p.active &&
        p.siteId === siteId &&
        p.days.includes(weekday) &&
        p.effectiveFrom <= stamp &&
        (p.effectiveTo == null || p.effectiveTo >= stamp),
    );
    if (!pattern) return null;
    return {
      shiftLabel: pattern.shiftLabel ?? "Scheduled shift",
      serviceType: pattern.serviceTags[0] ?? null,
      individualId: pattern.individualId,
      individualName: pattern.individualName ?? null,
      startsAt: pattern.windows[0] ? scheduledStartIso(stamp, pattern.windows[0].start) : null,
    };
  }

  async listKioskTokens(siteId?: string): Promise<HrKioskToken[]> {
    const bucket = this.load();
    return bucket.kioskTokens
      .filter(
        (t) =>
          t.agencyId === this.agencyId &&
          t.active &&
          t.revokedAt == null &&
          (!siteId || t.siteId === siteId),
      )
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map((t) => this.tokenSafe(t));
  }

  async generateKioskToken(
    siteId: string,
    label: string,
  ): Promise<{ token: HrKioskToken; rawToken: string }> {
    const rawToken = randomTokenHex(32);
    const tokenHash = await sha256Hex(rawToken);
    const now = nowIso();
    const row: LocalKioskTokenRow = {
      id: newId(),
      agencyId: this.agencyId,
      siteId,
      label: label.trim() ? label.trim() : null,
      active: true,
      createdBy: this.userId,
      createdAt: now,
      lastUsedAt: null,
      revokedAt: null,
      tokenHash,
    };
    return this.mutate((b) => {
      b.kioskTokens.push(row);
      return { token: this.tokenSafe(row), rawToken };
    });
  }

  async revokeKioskToken(id: string): Promise<void> {
    this.mutate((b) => {
      const token = b.kioskTokens.find(
        (t) => t.id === id && t.agencyId === this.agencyId,
      );
      if (!token) throw new Error("Kiosk token not found.");
      token.active = false;
      token.revokedAt = nowIso();
    });
  }

  async rotateKioskToken(
    id: string,
  ): Promise<{ token: HrKioskToken; rawToken: string }> {
    const bucket = this.load();
    const current = bucket.kioskTokens.find(
      (t) => t.id === id && t.agencyId === this.agencyId,
    );
    if (!current || !current.active || current.revokedAt) {
      throw new Error("This token is already revoked.");
    }
    const siteId = current.siteId;
    const label = current.label ? `${current.label} (rotated ${todayStamp()})` : "";
    await this.revokeKioskToken(id);
    return this.generateKioskToken(siteId, label);
  }

  /* T262 clock sign-in admin (local mirror of clock_sign_in_manage). */
  private assertClockSignInSeat(): void {
    if (!this.actorRoleKey || !CLOCK_SIGN_IN_ROLES.includes(this.actorRoleKey)) {
      throw new Error("Only HR can see or change the last 4 used for clock sign-in.");
    }
  }

  private clockSignInRow(b: LocalBucket, staffId: string): ClockSignInStatus {
    const number = b.employeeNumbers.find((r) => r.agencyId === this.agencyId && r.staffId === staffId);
    const lock = number
      ? b.credentialLockouts.find(
          (l) =>
            l.agencyId === this.agencyId &&
            l.employeeNumber === String(number.employeeNumber) &&
            l.lockedUntil != null &&
            Date.parse(l.lockedUntil) > Date.now(),
        )
      : undefined;
    return {
      staffId,
      fullName: b.kioskDisplayNames?.[staffId] ?? "",
      employeeNumber: number ? number.employeeNumber : null,
      last4Source: this.localSsnLast4(b, staffId) ? "hr" : null,
      lockedUntil: lock?.lockedUntil ?? null,
    };
  }

  async listClockSignIn(): Promise<ClockSignInStatus[]> {
    this.assertClockSignInSeat();
    await this.ensureKioskSeed();
    const b = this.load();
    const ids = new Set<string>([
      ...b.employeeNumbers.filter((r) => r.agencyId === this.agencyId).map((r) => r.staffId),
      ...b.ssnLast4.filter((r) => r.agencyId === this.agencyId).map((r) => r.staffId),
    ]);
    return [...ids].map((id) => this.clockSignInRow(b, id));
  }

  async setClockSsnLast4(staffId: string, last4: string): Promise<ClockSignInStatus> {
    this.assertClockSignInSeat();
    await this.ensureKioskSeed();
    const digits = normalizeSsnLast4(last4);
    if (!staffId) throw new Error("Choose a staff member.");
    return this.mutate((b) => {
      const existing = this.localSsnLast4(b, staffId);
      if (existing) {
        existing.last4 = digits;
        existing.updatedBy = this.userId;
        existing.updatedAt = nowIso();
      } else {
        b.ssnLast4.push({ agencyId: this.agencyId, staffId, last4: digits, updatedBy: this.userId, updatedAt: nowIso() });
      }
      return this.clockSignInRow(b, staffId);
    });
  }

  async clearClockSsnLast4(staffId: string): Promise<ClockSignInStatus> {
    this.assertClockSignInSeat();
    await this.ensureKioskSeed();
    return this.mutate((b) => {
      b.ssnLast4 = b.ssnLast4.filter((r) => !(r.agencyId === this.agencyId && r.staffId === staffId));
      return this.clockSignInRow(b, staffId);
    });
  }

  async unlockClockSignIn(staffId: string): Promise<ClockSignInStatus> {
    this.assertClockSignInSeat();
    await this.ensureKioskSeed();
    return this.mutate((b) => {
      const number = b.employeeNumbers.find((r) => r.agencyId === this.agencyId && r.staffId === staffId);
      if (number) {
        b.credentialLockouts = b.credentialLockouts.filter(
          (l) => !(l.agencyId === this.agencyId && l.employeeNumber === String(number.employeeNumber)),
        );
      }
      return this.clockSignInRow(b, staffId);
    });
  }

  async listOpenPunches(siteId: string): Promise<HrPunch[]> {
    const { from, to } = openPunchWindow();
    const fromMs = Date.parse(from);
    const toMs = Date.parse(to);
    const bucket = this.load();
    const siteRows = bucket.punches.filter(
      (p) =>
        p.agencyId === this.agencyId &&
        p.siteId === siteId &&
        Date.parse(p.punchedAt) >= fromMs &&
        Date.parse(p.punchedAt) <= toMs,
    );
    const byStaff = new Map<string, HrPunch[]>();
    for (const r of siteRows) {
      const list = byStaff.get(r.staffId) ?? [];
      list.push(r);
      byStaff.set(r.staffId, list);
    }
    const open: HrPunch[] = [];
    for (const staffRows of byStaff.values()) {
      if (!kioskSessionOpen(staffRows)) continue;
      const lastIn = [...staffRows]
        .filter((p) => p.kind === "in")
        .sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : 1))
        .pop();
      if (lastIn) open.push(lastIn);
    }
    return open.sort((a, b) => (a.punchedAt < b.punchedAt ? -1 : 1));
  }

  async listMissedPunchReports(scope?: {
    staffId?: string;
    siteId?: string;
    status?: HrMissedPunchReport["status"];
  }): Promise<HrMissedPunchReport[]> {
    const bucket = this.load();
    return bucket.missedReports
      .filter(
        (r) =>
          r.agencyId === this.agencyId &&
          (!scope?.staffId || r.staffId === scope.staffId) &&
          (!scope?.siteId || r.siteId === scope.siteId) &&
          (!scope?.status || r.status === scope.status),
      )
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  async reportMissedPunch(
    input: MissedPunchReportInput,
  ): Promise<HrMissedPunchReport> {
    validateMissedPunchInput(input);
    const report: HrMissedPunchReport = {
      id: newId(),
      agencyId: this.agencyId,
      staffId: input.staffId,
      siteId: input.siteId ?? null,
      workDate: input.workDate,
      claimedInAt: input.claimedInAt ?? null,
      claimedOutAt: input.claimedOutAt ?? null,
      reason: input.reason.trim(),
      status: "pending",
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: nowIso(),
    };
    return this.mutate((b) => {
      b.missedReports.push(report);
      return report;
    });
  }

  async decideMissedPunchReport(
    id: string,
    approve: boolean,
    note?: string,
  ): Promise<HrMissedPunchReport> {
    if (missedPunchDenyNeedsNote(approve, note)) throw new Error(MISSED_PUNCH_DENY_NOTE_REQUIRED);
    const reviewNote = note?.trim() ? note.trim() : null;
    return this.mutate((b) => {
      const report = b.missedReports.find(
        (r) => r.id === id && r.agencyId === this.agencyId,
      );
      if (!report) throw new Error("Missed-punch report not found.");
      if (report.staffId === this.userId) {
        throw new Error("Someone else must decide your own missed punch.");
      }
      if (report.status !== "pending") {
        throw new Error("This report has already been decided.");
      }
      const decidedAt = nowIso();
      if (approve) {
        // Correction ledger: the actual punch rows (source = 'correction')
        // plus a correction entry per punch, mirroring hr_punch_corrections.
        const claimed: Array<{ kind: "in" | "out"; at: string }> = [];
        if (report.claimedInAt)
          claimed.push({ kind: "in", at: report.claimedInAt });
        if (report.claimedOutAt)
          claimed.push({ kind: "out", at: report.claimedOutAt });
        for (const c of claimed) this.assertTimeOpen(b, report.staffId, c.at);
        for (const c of claimed) {
          const punch: HrPunch = {
            id: newId(),
            agencyId: this.agencyId,
            siteId: report.siteId,
            staffId: report.staffId,
            kind: c.kind,
            punchedAt: c.at,
            source: "correction",
            verificationMethod: "web",
            // A manager-entered web correction is a remote punch, exactly as
            // the stamp_punch_remote server trigger derives it.
            remote: true,
            note: `Missed-punch report approved${
              reviewNote ? `: ${reviewNote}` : ""
            }`,
            shiftId: null,
          };
          this.recordPunch(b, punch);
          b.corrections.push({
            id: newId(),
            punchId: punch.id,
            staffId: report.staffId,
            requestedKind: c.kind,
            requestedAt: c.at,
            reason: report.reason,
            status: "approved",
            reviewedBy: this.userId,
            reviewedAt: decidedAt,
            reviewNote,
          });
        }
      }
      report.status = approve ? "approved" : "denied";
      report.reviewedBy = this.userId;
      report.reviewedAt = decidedAt;
      report.reviewNote = reviewNote;
      return report;
    });
  }

  /**
   * Local mirror of the time-exception scope (private.time_exception_in_scope):
   * agency-wide seats see every house; everyone else sees their home house
   * and their house-level assignments. A row with no house follows the
   * employee's home house.
   */
  private timeExceptionScope(): ((siteId: string | null, staffId: string) => boolean) {
    const role = this.swapScope?.roleKey ?? this.actorRoleKey ?? "";
    if (["administrator", "compliance_admin", "degreed_professional_manager", "program_manager", "hr"].includes(role)) {
      return () => true;
    }
    if (!this.swapScope) return () => true;
    const sites = new Set<string>([
      ...(this.swapScope.siteId ? [this.swapScope.siteId] : []),
      ...(this.swapScope.assignmentSiteIds ?? []),
    ]);
    const home = new Map(this.swapScope.staffDirectory.map((s) => [s.id, s.siteId ?? null]));
    return (siteId, staffId) => {
      const site = siteId ?? home.get(staffId) ?? null;
      return site !== null && sites.has(site);
    };
  }

  private deriveLocalTimeExceptions(range: { from: string; to: string }): DerivedTimeException[] {
    const b = this.load();
    return deriveTimeExceptions({
      punches: b.punches.filter((p) => p.agencyId === this.agencyId || !p.agencyId),
      shifts: this.agencyShifts(),
      reports: b.missedReports.filter((r) => r.agencyId === this.agencyId),
      graceMinutes: b.punchRules?.graceMinutes ?? null,
      nowIso: nowIso(),
      from: range.from,
      to: range.to,
    });
  }

  async listTimeExceptions(range: { from: string; to: string }): Promise<TimeException[]> {
    const inScope = this.timeExceptionScope();
    const derived = this.deriveLocalTimeExceptions(range).filter((d) => inScope(d.siteId, d.staffId));
    const keys = new Set(derived.map((d) => d.key));
    const b = this.load();
    // An acknowledged exception the data no longer produces was fixed:
    // stamp its resolution once (the hosted punch trigger's local mirror).
    const unresolved = b.timeExceptionAcks.filter(
      (a) => a.resolvedAt === null && !keys.has(a.exceptionKey) && a.workDate >= range.from && a.workDate <= range.to,
    );
    if (unresolved.length > 0) {
      this.mutate((bucket) => {
        for (const a of bucket.timeExceptionAcks) {
          if (unresolved.some((u) => u.id === a.id)) {
            a.resolvedAt = nowIso();
            a.resolvedBy = null;
            a.resolutionNote = "The punch was fixed.";
          }
        }
        return null;
      });
    }
    const acks = this.load().timeExceptionAcks.filter((a) => inScope(a.siteId, a.staffId));
    const reports = b.missedReports.filter((r) => r.agencyId === this.agencyId && inScope(r.siteId, r.staffId));
    return buildTimeExceptions({ derived, acks, reports, from: range.from, to: range.to });
  }

  async acknowledgeTimeException(exceptionKey: string, note: string): Promise<TimeExceptionAck> {
    const trimmed = note.trim();
    if (!trimmed) throw new Error(TIME_EXCEPTION_ACK_NOTE_REQUIRED);
    if (exceptionKey.startsWith("report:")) throw new Error(TIME_EXCEPTION_REPORT_NOT_ACKABLE);
    // Search a generous window: the key names the punch, not the day.
    const today = nowIso().slice(0, 10);
    const from = addDaysToStamp(today, -400);
    const inScope = this.timeExceptionScope();
    const match = this.deriveLocalTimeExceptions({ from, to: addDaysToStamp(today, 1) })
      .find((d) => d.key === exceptionKey);
    if (!match || !inScope(match.siteId, match.staffId)) throw new Error(TIME_EXCEPTION_NOT_PENDING);
    if (match.staffId === this.userId) throw new Error(TIME_EXCEPTION_OWN_ACK);
    return this.mutate((b) => {
      if (b.timeExceptionAcks.some((a) => a.exceptionKey === exceptionKey)) {
        throw new Error(TIME_EXCEPTION_NOT_PENDING);
      }
      const ack: TimeExceptionAck = {
        id: newId(),
        agencyId: this.agencyId,
        exceptionKey,
        kind: match.kind,
        staffId: match.staffId,
        siteId: match.siteId,
        workDate: match.workDate,
        note: trimmed,
        acknowledgedBy: this.userId,
        acknowledgedAt: nowIso(),
        resolvedAt: null,
        resolvedBy: null,
        resolutionNote: null,
      };
      b.timeExceptionAcks.push(ack);
      return ack;
    });
  }

  async getPunchRules(): Promise<HrPunchRules> {
    const bucket = this.load();
    return bucket.punchRules ?? defaultPunchRules(this.agencyId);
  }

  async savePunchRules(
    patch: Partial<
      Pick<
        HrPunchRules,
        | "roundingMinutes"
        | "roundingApplies"
        | "graceMinutes"
        | "autoClockoutBufferMinutes"
        | "autoApprovalScoreThreshold"
      >
    >,
  ): Promise<HrPunchRules> {
    assertPunchRulesPatch(patch);
    return this.mutate((b) => {
      const merged: HrPunchRules = {
        ...(b.punchRules ?? defaultPunchRules(this.agencyId)),
        ...patch,
        agencyId: this.agencyId,
        updatedBy: this.userId,
        updatedAt: nowIso(),
      };
      b.punchRules = merged;
      return merged;
    });
  }
}

/** The binder a staff member WOULD receive, never persisted (peekBinder). */
function unsavedBinderSnapshot(
  agencyId: string,
  staffId: string,
  template: BinderTemplate,
): StaffBinder {
  return {
    id: "",
    agencyId,
    staffId,
    sections: cloneBinderTemplate(template).sections,
    createdAt: "",
    updatedAt: "",
  };
}

/**
 * Writes that can move a readiness verdict (HR P0, H-18). After any of
 * these resolves, the store signals readinessSignal so every mounted
 * readiness surface re-derives in the same session.
 */
const READINESS_WRITES = new Set<string>([
  "acknowledgeDocument",
  "uploadBinderDocument",
  "verifyBinderDocument",
  "returnBinderDocument",
  "setBinderDocumentObtainedOn",
  "saveEmergencyContact",
  "saveReadinessRequirement",
]);

export function withReadinessSignal<T extends object>(store: T): T {
  return new Proxy(store, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target) as unknown;
      if (typeof value !== "function") return value;
      const fn = value as (...args: unknown[]) => unknown;
      if (typeof prop === "string" && READINESS_WRITES.has(prop)) {
        return async (...args: unknown[]) => {
          const result = await fn.apply(target, args);
          notifyReadinessChanged();
          return result;
        };
      }
      return fn.bind(target);
    },
  });
}

/* -------------------------------- factory -------------------------------- */

/**
 * Build the HR store for this session. Hosted when Supabase env is present,
 * localStorage-backed otherwise.
 */
function addDaysToStamp(stamp: string, days: number): string {
  const d = new Date(`${stamp}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function createHrStore(opts: {
  agencyId: string;
  userId: string;
  /** Acting user's role — the stores refuse auditor writes (wave 6 item 3). */
  roleKey?: string;
  /** Test-only: seeds a known kiosk token + one derived credential (employee number + SSN last 4) in the local impl. */
  kioskTestSeed?: KioskTestSeed;
  /** Batch 47: swap-target visibility context for createShiftSwap. */
  swapScope?: HrSwapScope;
  /** Demo only: the agency's members, for leave carryover. Hosted reads memberships itself. */
  staffAccess?: readonly StaffAccessRef[];
}): HrStore {
  const client = createSupabaseBrowserClient();
  if (client) {
    return plainHubReads(withReadinessSignal(
      new SupabaseHrStore(client, opts.agencyId, opts.userId, opts.roleKey, opts.swapScope),
    ));
  }
  return plainHubReads(withReadinessSignal(
    new LocalHrStore(opts.agencyId, opts.userId, opts.kioskTestSeed, opts.roleKey, opts.swapScope, opts.staffAccess),
  ));
}

/** CSV export is pure domain logic; re-exported here for page convenience. */
export { buildPayrollCsvExport };
