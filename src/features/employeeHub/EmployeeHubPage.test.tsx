/**
 * Smoke test for the Employee Hub page.
 *
 * Renders the presentational EmployeeHubShell with a fake session and an
 * in-memory stub HrStore (the real localStorage-backed implementation is NOT
 * imported here), then asserts the tab structure and permission gating.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EmployeeHubShell, LeaveLedgerHistory, defaultTimecardStaffId, describeOvertimeRules, hubRowActionScope, hubSchedulingFormScope, rowActionAllowed, swapClaimable, type HubStaffEntry, type HubSite } from "./EmployeeHubPage";
import type { HrStore } from "../../data/hrStore";
import { WeekPublishBanner } from "../scheduling/ShiftSafeguards";
import { weekPublishState } from "../../data/shiftSafeguards";
import {
  DEFAULT_BINDER_TEMPLATE,
  defaultBinderTemplateLibrary,
} from "../../data/newHireBinder";
import type { SessionUser } from "../../data/types";
import { defaultPermissions } from "../../data/permissions";
import type {
  ComplianceEvidence,
  HrDocument,
  HrDocumentAck,
  HrPayPeriod,
  HrPunch,
  HrPunchCorrection,
  HrReadinessRequirement,
  HrShift,
  HrStaffingPattern,
  HrTimecardApproval,
  HrTimeOffRequest,
} from "../../data/hr";
import {
  computePatternWeeklyHours,
  currentLeaveBalance,
  ledgerHistory,
  timeOffRequestHours,
  validateAccrualPolicy,
  validateShiftSwap,
  validateTimeOffBalance,
  validateStaffingPattern,
} from "../../data/hr";
import { StaffingBoard } from "./StaffingBoard";

const EMPTY_EVIDENCE: ComplianceEvidence = {
  certs: [],
  trainings: [],
  delegations: [],
  docAcks: [],
};

function makeSession(overrides: Partial<SessionUser>): SessionUser {
  return {
    userId: "user-alex",
    email: "alex.rivera@example.com",
    username: "arivera",
    fullName: "Alex Rivera",
    jobTitle: "Direct Support Professional",
    role: "dsp",
    agencyId: "agency-1",
    agencyName: "Test Agency",
    agencyCode: "TEST01",
    siteId: "site-1",
    mustChangePassword: false,
    expiresOn: null,
    permissions: {},
    platformAdmin: false,
    agencyStatus: "active",
    ...overrides,
  } as SessionUser;
}

const PM_PERMISSIONS: Record<string, boolean> = {
  "hub.access": true,
  "hub.manage_schedule": true,
  "hub.manage_staffing": true,
  "hub.review_timecards": true,
  "hub.approve_time_off": true,
  "hub.view_team": true,
  "hub.approve_payroll": true,
  "hub.manage_documents": true,
};

const pmSession = makeSession({
  userId: "user-pat",
  fullName: "Pat Morgan",
  role: "manager",
  roleKey: "program_manager",
  jobTitle: "Program Manager",
  permissions: PM_PERMISSIONS,
});

const pmPaySession = makeSession({
  userId: "user-pat",
  fullName: "Pat Morgan",
  role: "manager",
  roleKey: "program_manager",
  jobTitle: "Program Manager",
  permissions: { ...PM_PERMISSIONS, "hub.manage_pay_settings": true },
});

const dspSession = makeSession({
  role: "dsp",
  roleKey: "dsp",
  permissions: { "hub.access": true },
});

// Wave 7S (batch 103): HR with a stored template that still denies the
// hub team keys outright — the HR role must own Attendance / Timecards
// / Payroll anyway (HR hub rule, Joshua 2026-10-31; PR #213 item 9's
// gate, carried here so the phone hub's doors land on open tabs).
const hrDeniedTemplateSession = makeSession({
  userId: "user-riley",
  fullName: "Riley Hart",
  role: "hr",
  roleKey: "hr",
  jobTitle: "Human Resources",
  permissions: {
    "hub.access": true,
    "hub.view_team": false,
    "hub.review_timecards": false,
    "hub.approve_payroll": false,
    "hub.manage_schedule": false,
  },
});

const staffList: HubStaffEntry[] = [
  { userId: "user-pat", fullName: "Pat Morgan", email: "pat@example.com", roleKey: "program_manager", siteId: "site-1" },
  { userId: "user-alex", fullName: "Alex Rivera", email: "alex.rivera@example.com", roleKey: "dsp", siteId: "site-1" },
  { userId: "user-sam", fullName: "Sam Chen", email: "sam@example.com", roleKey: "dsp", siteId: "site-2" },
];

const sites: HubSite[] = [
  { id: "site-1", name: "Maple House" },
  { id: "site-2", name: "Oak House" },
];

/** In-memory stub HrStore with canned data — never touches localStorage. */
function makeStubStore(): HrStore {
  const shifts: HrShift[] = [
    {
      id: "shift-1",
      agencyId: "agency-1",
      siteId: "site-1",
      staffId: "user-alex",
      title: "DSP day shift",
      startsAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 8 * 3600_000).toISOString(),
      status: "published",
      notes: null,
      createdBy: "user-pat",
    },
  ];
  const docs: HrDocument[] = [
    {
      id: "doc-1",
      agencyId: "agency-1",
      title: "Employee Handbook",
      category: "handbook",
      body: "Welcome to the agency.",
      fileUrl: null,
      requiresAck: true,
      active: true,
    },
  ];
  const periods: HrPayPeriod[] = [
    {
      id: "period-1",
      agencyId: "agency-1",
      startsOn: "2026-09-01",
      endsOn: "2026-09-15",
      status: "open",
      lockedBy: null,
      lockedAt: null,
    },
  ];
  const requirements: HrReadinessRequirement[] = [
    {
      id: "req-1",
      agencyId: "agency-1",
      key: "CPR",
      label: "CPR certification",
      kind: "certificate",
      dueEveryDays: 730,
      requiredRoleKeys: [],
      active: true,
    },
  ];
  const accrualPolicies = [
    {
      id: "pol-1",
      agencyId: "agency-1",
      leaveType: "pto" as const,
      tenureBands: [
        { minYears: 0, maxYears: 2 as number | null, hoursPerPeriod: 3.08 },
        { minYears: 2, maxYears: null as number | null, hoursPerPeriod: 4.62 },
      ],
      carryoverCapHours: 40,
      carryoverBasis: "calendar_year" as const,
      effectiveFrom: "2026-01-01",
      effectiveTo: null as string | null,
      active: true,
      createdBy: "user-pat",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ];
  const ledgerEntries = [
    { id: "le-1", agencyId: "agency-1", staffId: "user-alex", payPeriodId: null as string | null, periodStart: "2026-08-01", leaveType: "pto" as const, accrued: 6.16, used: 0, adjustment: 0, balance: 6.16, note: null as string | null, createdAt: "2026-08-01T00:00:00.000Z" },
    { id: "le-2", agencyId: "agency-1", staffId: "user-alex", payPeriodId: null as string | null, periodStart: "2026-09-01", leaveType: "pto" as const, accrued: 6.16, used: 8, adjustment: 0, balance: 4.32, note: null as string | null, createdAt: "2026-09-01T00:00:00.000Z" },
  ];
  const patterns: HrStaffingPattern[] = [
    {
      id: "pat-1",
      agencyId: "agency-1",
      siteId: null,
      staffId: "user-alex",
      staffName: "Alex Rivera",
      individualId: null,
      individualName: "Demo Individual A",
      siteName: null,
      shiftLabel: null,
      days: [1, 2, 3, 4, 5],
      windows: [
        { start: "07:30", end: "08:30" },
        { start: "16:30", end: "17:30" },
      ],
      weeklyHours: 10,
      serviceTags: ["In-Home Respite"],
      requiresIsdTraining: true,
      onCall: false,
      notes: null,
      effectiveFrom: "2026-09-01",
      effectiveTo: null,
      active: true,
    },
    {
      id: "pat-2",
      agencyId: "agency-1",
      siteId: "site-1",
      staffId: "user-sam",
      staffName: "Sam Chen",
      individualId: null,
      individualName: null,
      siteName: "Maple House",
      shiftLabel: "1st shift",
      days: [6, 0],
      windows: [{ start: "07:00", end: "15:00" }],
      weeklyHours: 16,
      serviceTags: ["Residential"],
      requiresIsdTraining: false,
      onCall: true,
      notes: null,
      effectiveFrom: "2026-09-01",
      effectiveTo: null,
      active: true,
    },
  ];
  const notFound = (what: string) => Promise.reject(new Error(`${what} not found.`));
  const store: HrStore = {
    listShifts: async () => shifts,
    hasAnyShift: async () => shifts.length > 0,
    createShift: async (input) => ({ ...input, id: "shift-new", agencyId: "agency-1", createdBy: "user-pat" }),
    updateShift: async (id, patch) => {
      const s = shifts.find((x) => x.id === id);
      if (!s) throw new Error("not found");
      return { ...s, ...patch };
    },
    deleteShift: async () => {},
    listPunches: async () => [] as HrPunch[],
    clockIn: async () => ({ id: "p1", agencyId: "agency-1", siteId: null, staffId: "user-alex", shiftId: null, kind: "in", punchedAt: new Date().toISOString(), source: "web", note: null }),
    clockOut: async () => ({ id: "p2", agencyId: "agency-1", siteId: null, staffId: "user-alex", shiftId: null, kind: "out", punchedAt: new Date().toISOString(), source: "web", note: null }),
    listPunchCorrections: async () => [] as HrPunchCorrection[],
    requestPunchCorrection: async (punchId, req) => ({
      id: "c1", agencyId: "agency-1", punchId, staffId: "user-alex",
      requestedKind: req.requestedKind, requestedAt: req.requestedAt, reason: req.reason,
      status: "pending", reviewedBy: null, reviewedAt: null, reviewNote: null,
    }),
    decidePunchCorrection: async (id, approve) => ({
      id, agencyId: "agency-1", punchId: "p1", staffId: "user-alex",
      requestedKind: "in", requestedAt: null, reason: "", status: approve ? "approved" : "denied",
      reviewedBy: "user-pat", reviewedAt: new Date().toISOString(), reviewNote: null,
    }),
    listPayPeriods: async () => periods,
    createPayPeriod: async (startsOn, endsOn) => ({ id: "p-new", agencyId: "agency-1", startsOn, endsOn, status: "open", lockedBy: null, lockedAt: null }),
    lockPayPeriod: async (id) => {
      const p = periods.find((x) => x.id === id);
      if (!p) throw new Error("not found");
      return { ...p, status: "locked" };
    },
    markPayPeriodExported: async (id) => {
      const p = periods.find((x) => x.id === id);
      if (!p) throw new Error("not found");
      return { ...p, status: "exported" };
    },
    reopenPayPeriod: async (id) => {
      const p = periods.find((x) => x.id === id);
      if (!p) throw new Error("not found");
      return { ...p, status: "open" };
    },
    approvePunchAsIs: async () => { throw new Error("not used"); },
    addPunchForStaff: async () => { throw new Error("not used"); },
    editPunch: async () => { throw new Error("not used"); },
    getTimecardApproval: async () => null as HrTimecardApproval | null,
    listTimecardApprovals: async () => [] as HrTimecardApproval[],
    listTimecardEvents: async () => [],
    submitTimecard: async (periodId) => ({ id: "a1", agencyId: "agency-1", payPeriodId: periodId, staffId: "user-alex", status: "submitted", submittedAt: new Date().toISOString(), decidedBy: null, decidedAt: null, note: null }),
    decideTimecard: async (periodId, staffId, status) => ({ id: "a1", agencyId: "agency-1", payPeriodId: periodId, staffId, status, submittedAt: new Date().toISOString(), decidedBy: "user-pat", decidedAt: new Date().toISOString(), note: null }),
    listDocuments: async () => docs,
    createDocument: async (input) => ({ ...input, id: "doc-new", agencyId: "agency-1" }),
    updateDocument: async (id, patch) => {
      const d = docs.find((x) => x.id === id);
      if (!d) throw new Error("not found");
      return { ...d, ...patch };
    },
    acknowledgeDocument: async (docId, signatureName) => ({
      id: "ack1", agencyId: "agency-1", docId, staffId: "user-alex", signatureName, ackedAt: new Date().toISOString(),
    }),
    listDocumentAcks: async () => [] as HrDocumentAck[],
    listTimeOffRequests: async () => [] as HrTimeOffRequest[],
    createTimeOffRequest: async (input) => ({
      ...input,
      id: "t1", agencyId: "agency-1", siteId: null, staffId: "user-alex", status: "pending",
      totalHours: input.days.reduce((sum, d) => sum + d.hours, 0),
      decidedBy: null, decidedAt: null, decisionNote: null,
      cancelledBy: null, cancelledAt: null, cancelReason: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }),
    decideTimeOffRequest: async (id, approve) => ({
      id, agencyId: "agency-1", siteId: null, staffId: "user-alex", kind: "pto",
      startsOn: "2026-09-20", endsOn: "2026-09-21", reason: "Family trip",
      days: [
        { date: "2026-09-20", hours: 8 },
        { date: "2026-09-21", hours: 8 },
      ],
      totalHours: 16,
      status: approve ? "approved" : "denied",
      decidedBy: "user-pat", decidedAt: new Date().toISOString(), decisionNote: null,
      cancelledBy: null, cancelledAt: null, cancelReason: null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }),
    cancelTimeOffRequest: async (id, opts) => ({
      id, agencyId: "agency-1", siteId: null, staffId: "user-alex", kind: "pto",
      startsOn: "2026-09-20", endsOn: "2026-09-21", reason: "Family trip",
      days: [
        { date: "2026-09-20", hours: 8 },
        { date: "2026-09-21", hours: 8 },
      ],
      totalHours: 16,
      status: "cancelled",
      decidedBy: null, decidedAt: null, decisionNote: null,
      cancelledBy: "user-pat", cancelledAt: new Date().toISOString(),
      cancelReason: opts?.reason ?? null,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }),
    listTimeOffEvents: async () => [],
    listReadinessRequirements: async () => requirements,
    saveReadinessRequirement: async (input) => ({ ...input, id: input.id ?? "req-new", agencyId: "agency-1" }),
    getComplianceEvidence: async () => EMPTY_EVIDENCE,
    listStaffingPatterns: async (scope) =>
      scope.staffId ? patterns.filter((p) => p.staffId === scope.staffId) : patterns,
    createStaffingPattern: async (input) => ({
      ...input,
      id: "pat-new",
      agencyId: "agency-1",
    }),
    updateStaffingPattern: async (id, patch) => {
      const p = patterns.find((x) => x.id === id);
      if (!p) throw new Error("not found");
      return { ...p, ...patch };
    },
    setStaffingPatternActive: async () => {},
    // Phase-2 surface (accrual, overtime rules, shift swaps).
    getOvertimeRules: async () => ({
      agencyId: "agency-1",
      weeklyThresholdHours: 40,
      dailyThresholdHours: null as number | null,
      seventhConsecutiveDay: false,
      seventhDayThresholdHours: 8,
      updatedBy: null,
      updatedAt: new Date().toISOString(),
    }),
    saveOvertimeRules: async (input) => ({
      agencyId: "agency-1",
      weeklyThresholdHours: input.weeklyThresholdHours,
      dailyThresholdHours: input.dailyThresholdHours,
      seventhConsecutiveDay: input.seventhConsecutiveDay,
      seventhDayThresholdHours: input.seventhDayThresholdHours,
      updatedBy: "user-pat",
      updatedAt: new Date().toISOString(),
    }),
    listSitePayRates: async () => [],
    setSitePayRate: async (staffId, siteId, hourlyRate) => ({
      id: "rate-new", agencyId: "agency-1", staffId, siteId, hourlyRate,
      updatedBy: "user-pat", updatedAt: new Date().toISOString(),
    }),
    removeSitePayRate: async () => {},
    listEmployeeNumbers: async () => [],
    setEmployeeNumber: async (staffId, employeeNumber) => ({
      agencyId: "agency-1", staffId, employeeNumber: Number(employeeNumber),
      updatedBy: "user-pat", updatedAt: new Date().toISOString(),
    }),
    ensureEmployeeNumbers: async (staffIds) =>
      staffIds.map((staffId, i) => ({ staffId, employeeNumber: 100 + i })),
    listAccrualPolicies: async () => accrualPolicies,
    createAccrualPolicy: async (input) => ({
      ...input,
      id: "pol-new",
      agencyId: "agency-1",
      active: true,
      createdBy: "user-pat",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    updateAccrualPolicy: async (id, patch) => {
      const p = accrualPolicies.find((x) => x.id === id);
      if (!p) throw new Error("policy not found");
      return { ...p, ...patch };
    },
    setAccrualPolicyActive: async (id, active) => {
      const p = accrualPolicies.find((x) => x.id === id);
      if (!p) throw new Error("policy not found");
      return { ...p, active };
    },
    listLedgerEntries: async () => ledgerEntries,
    postLedgerEntry: async (input) => ({
      id: "le-new",
      agencyId: "agency-1",
      payPeriodId: input.payPeriodId ?? null,
      periodStart: input.periodStart ?? "2026-09-01",
      staffId: input.staffId,
      leaveType: input.leaveType,
      accrued: input.accrued ?? 0,
      used: input.used ?? 0,
      adjustment: input.adjustment ?? 0,
      balance: (input.accrued ?? 0) - (input.used ?? 0) + (input.adjustment ?? 0),
      note: input.note ?? null,
      createdAt: new Date().toISOString(),
    }),
    reverseLedgerEntry: async () => {
      throw new Error("not used in this test");
    },
    previewLeaveCarryover: async (basis, year) => ({ basis, year, run: null, canRun: false, fingerprint: "", lines: [] }),
    runLeaveCarryover: async () => {
      throw new Error("not used in this test");
    },
    listShiftSwaps: async () => [],
    createShiftSwap: async (input) => ({
      id: "swap-new",
      agencyId: "agency-1",
      requesterId: "user-alex",
      offeredShiftId: input.offeredShiftId,
      requestedShiftId: input.requestedShiftId ?? null,
      targetStaffId: input.targetStaffId ?? null,
      status: "pending" as const,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    claimShiftSwap: async (id, claimerId) => ({
      id,
      agencyId: "agency-1",
      requesterId: "user-pat",
      offeredShiftId: "shift-1",
      requestedShiftId: null,
      targetStaffId: claimerId,
      status: "pending" as const,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    decideShiftSwap: async (id, approve, decidedBy, note) => ({
      id,
      agencyId: "agency-1",
      requesterId: "user-alex",
      offeredShiftId: "shift-1",
      requestedShiftId: null,
      targetStaffId: null,
      status: (approve ? "approved" : "denied") as "approved" | "denied",
      decidedBy,
      decidedAt: new Date().toISOString(),
      decisionNote: note?.trim() ? note.trim() : null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    cancelShiftSwap: async (id) => ({
      id,
      agencyId: "agency-1",
      requesterId: "user-alex",
      offeredShiftId: "shift-1",
      requestedShiftId: null,
      targetStaffId: null,
      status: "cancelled" as const,
      decidedBy: null,
      decidedAt: null,
      decisionNote: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    // Kiosk time-clock surface (Worker 3) — stubs for page tests.
    verifyKioskCredential: async () => ({ ok: false as const, reason: "bad_credential" as const }),
    resolveKioskToken: async () => ({
      siteId: "site-1",
      siteName: "Maple House",
      agencyId: "agency-1",
    }),
    kioskPunchState: async () => ({
      staffId: "u1",
      clockedIn: false,
      sinceIso: null,
      onBreak: false,
      breakSinceIso: null,
      punches: [],
    }),
    submitKioskPunch: async (token, input) => ({
      id: "kp1",
      agencyId: "agency-1",
      siteId: "site-1",
      staffId: input.staffId,
      kind: input.kind,
      punchedAt: input.punchedAt,
      source: "kiosk",
      note: input.note ?? null,
      shiftId: input.shiftId ?? null,
      verificationMethod: "kiosk_pin",
      offline: input.offline,
      remote: false,
    }),
    noteKioskLateClockIn: async () => false,
    hasRemotePunch: async () => false,
    grantRemotePunch: async (staffId, grantedBy) => ({
      staffId,
      grantedBy: grantedBy ?? "user-pat",
      grantedAt: new Date().toISOString(),
      employeeIdNumber: null,
    }),
    revokeRemotePunch: async () => {},
    listRemotePunchGrants: async () => [],
    suggestKioskShift: async () => null,
    listKioskTokens: async () => [],
    generateKioskToken: async (siteId, label) => ({
      token: {
        id: "tok1",
        agencyId: "agency-1",
        siteId,
        label,
        active: true,
        createdBy: "user-pat",
        createdAt: new Date().toISOString(),
        revokedAt: null,
        lastUsedAt: null,
      },
      rawToken: "raw-token-stub",
    }),
    revokeKioskToken: async () => {},
    rotateKioskToken: async (id) => ({
      token: {
        id: "tok2",
        agencyId: "agency-1",
        siteId: "site-1",
        label: `rotated from ${id}`,
        active: true,
        createdBy: "user-pat",
        createdAt: new Date().toISOString(),
        revokedAt: null,
        lastUsedAt: null,
      },
      rawToken: "raw-token-stub-2",
    }),
    listClockSignIn: async () => [],
    setClockSsnLast4: async (staffId) => ({
      staffId,
      fullName: "",
      employeeNumber: 1001,
      last4Source: "hr" as const,
      lockedUntil: null,
    }),
    clearClockSsnLast4: async (staffId) => ({
      staffId,
      fullName: "",
      employeeNumber: 1001,
      last4Source: null,
      lockedUntil: null,
    }),
    unlockClockSignIn: async (staffId) => ({
      staffId,
      fullName: "",
      employeeNumber: 1001,
      last4Source: null,
      lockedUntil: null,
    }),
    listOpenPunches: async () => [],
    listMissedPunchReports: async () => [],
    reportMissedPunch: async (input) => ({
      id: "mrp1",
      agencyId: "agency-1",
      staffId: input.staffId,
      siteId: input.siteId ?? null,
      workDate: input.workDate,
      claimedInAt: input.claimedInAt ?? null,
      claimedOutAt: input.claimedOutAt ?? null,
      reason: input.reason,
      status: "pending" as const,
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      createdAt: new Date().toISOString(),
    }),
    decideMissedPunchReport: async (id, approve, note) => ({
      id,
      agencyId: "agency-1",
      staffId: "user-alex",
      siteId: "site-1",
      workDate: "2026-09-16",
      claimedInAt: "2026-09-16T08:00:00",
      claimedOutAt: null,
      reason: "Forgot",
      status: (approve ? "approved" : "denied") as "approved" | "denied",
      reviewedBy: "user-pat",
      reviewedAt: new Date().toISOString(),
      reviewNote: note?.trim() ? note.trim() : null,
      createdAt: new Date().toISOString(),
    }),
    getPunchRules: async () => ({
      agencyId: "agency-1",
      roundingMinutes: 15,
      roundingApplies: "payroll" as const,
      graceMinutes: 5,
      autoClockoutBufferMinutes: 30,
      autoApprovalScoreThreshold: 90,
      updatedBy: null,
      updatedAt: new Date().toISOString(),
    }),
    savePunchRules: async (patch) => ({
      agencyId: "agency-1",
      roundingMinutes: patch.roundingMinutes ?? 15,
      roundingApplies: patch.roundingApplies ?? ("payroll" as const),
      graceMinutes: patch.graceMinutes ?? 5,
      autoClockoutBufferMinutes: patch.autoClockoutBufferMinutes ?? 30,
      autoApprovalScoreThreshold: patch.autoApprovalScoreThreshold ?? 90,
      updatedBy: "user-pat",
      updatedAt: new Date().toISOString(),
    }),
    getBinderTemplate: async () => DEFAULT_BINDER_TEMPLATE,
    listBinderTemplates: async () => defaultBinderTemplateLibrary(),
    saveBinderTemplate: async () => {},
    getBinder: async (staffId) => ({
      id: `binder-${staffId}`,
      agencyId: "agency-1",
      staffId,
      sections: DEFAULT_BINDER_TEMPLATE.sections,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    peekBinder: async (staffId) => ({
      id: `binder-${staffId}`,
      agencyId: "agency-1",
      staffId,
      sections: DEFAULT_BINDER_TEMPLATE.sections,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    listBinders: async () => [],
    listBinderDocuments: async () => [],
    listBinderRequests: async () => [],
    requestBinderDocument: async () => undefined,
    cancelBinderRequest: async () => undefined,
    uploadBinderDocument: async () => {
      throw new Error("not used in this test");
    },
    verifyBinderDocument: async () => {
      throw new Error("not used in this test");
    },
    returnBinderDocument: async () => {
      throw new Error("not used in this test");
    },
    setBinderDocumentObtainedOn: async () => {
      throw new Error("not used in this test");
    },
    getBinderDocumentFileUrl: async () => null,
    getBinderDocumentFile: async () => null,
    getEmergencyContact: async () => null,
    saveEmergencyContact: async (staffId, input) => ({
      id: "emergency-1",
      agencyId: "agency-1",
      staffId,
      contactName: input.contactName,
      relationship: input.relationship,
      phone: input.phone,
      alternatePhone: input.alternatePhone ?? null,
      updatedBy: "user-pat",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }),
    listPerformanceReviews: async () => [],
    filePerformanceReview: async () => {
      throw new Error("not used in this test");
    },
    acknowledgePerformanceReview: async () => {
      throw new Error("not used in this test");
    },
    addPerformanceReviewResponse: async () => {
      throw new Error("not used in this test");
    },
    listStaffCorrectiveActions: async () => [],
    fileStaffCorrectiveAction: async () => {
      throw new Error("not used in this test");
    },
    acknowledgeStaffCorrectiveAction: async () => {
      throw new Error("not used in this test");
    },
    setStaffCorrectiveActionOutcome: async () => {
      throw new Error("not used in this test");
    },
  };
  void notFound;
  return store;
}

function render(session: SessionUser, initialTab?: string): string {
  return renderToStaticMarkup(
    <EmployeeHubShell session={session} store={makeStubStore()} staffList={staffList} sites={sites} initialTab={initialTab} />,
  );
}

function renderWith(session: SessionUser, store: HrStore, initialTab?: string): string {
  return renderToStaticMarkup(
    <EmployeeHubShell session={session} store={store} staffList={staffList} sites={sites} initialTab={initialTab} />,
  );
}

const EMPLOYEE_TAB_LABELS = ["My Schedule", "Staffing", "Open Shifts", "Time Clock", "My Timecard", "My Compliance", "Documents", "Time Off"];
const MANAGER_TAB_LABELS = ["Team Schedule", "Attendance", "Timecards", "Team Compliance", "Payroll"];

describe("EmployeeHubShell", () => {
  it("renders the page heading", () => {
    const html = render(pmSession);
    assert.ok(html.includes("Employee Hub"), "heading");
  });

  it("shows all employee tabs for a program manager", () => {
    const html = render(pmSession);
    for (const label of EMPLOYEE_TAB_LABELS) {
      assert.ok(html.includes(label), `employee tab "${label}"`);
    }
  });

  it("shows all manager tabs for a program manager", () => {
    const html = render(pmSession);
    for (const label of MANAGER_TAB_LABELS) {
      assert.ok(html.includes(label), `manager tab "${label}"`);
    }
  });

  it("shows employee tabs but no manager tabs for a dsp", () => {
    const html = render(dspSession);
    for (const label of EMPLOYEE_TAB_LABELS) {
      assert.ok(html.includes(label), `employee tab "${label}"`);
    }
    for (const label of MANAGER_TAB_LABELS) {
      assert.ok(!html.includes(label), `manager tab "${label}" hidden`);
    }
  });

  it("gates the Kiosk tab on its permAny permissions, not on having no perm", () => {
    // Regression (role audit 2026-10-30, M2): the manager-tab filter's
    // leading "!t.perm ||" clause offered the permAny-only Kiosk tab to
    // every role. D64 ripple (2026-12-18): the tab opens on
    // timeclock.manage_kiosk_credentials or hub.manage_pay_settings (HR +
    // administrator by default) — a default PM holds neither any more, a PM
    // granted the kiosk credentials does, and the DSP never does.
    assert.ok(!render(pmSession).includes(">Kiosk<"), "kiosk tab hidden for a default PM");
    const grantedPm = makeSession({
      userId: "user-pat",
      fullName: "Pat Morgan",
      role: "manager",
      roleKey: "program_manager",
      jobTitle: "Program Manager",
      permissions: { ...PM_PERMISSIONS, "timeclock.manage_kiosk_credentials": true },
    });
    assert.ok(render(grantedPm).includes("Kiosk"), "kiosk tab for a PM granted the kiosk credentials");
    assert.ok(!render(dspSession).includes("Kiosk"), "kiosk tab hidden for DSP");
  });

  it("honours initialTab", () => {
    const html = render(pmSession, "payroll");
    assert.ok(html.includes("Pay periods and the approved hours in each."), "payroll tab content");
    // T531 / D64: a Program Manager is not promised lock or export.
    assert.ok(!html.includes("Export-first payroll"), "no lock/export promise for a PM");
    assert.ok(html.includes('aria-selected="true"'), "selected tab marked");
  });

  it("defaults to the first employee tab", () => {
    const html = render(pmSession);
    // "My Schedule" is the first tab and its content renders by default.
    assert.ok(html.includes("My Schedule"), "default tab label");
  });

  it("opens Attendance, Timecards and Payroll for HR even when the stored template denies the keys", () => {
    const html = render(hrDeniedTemplateSession);
    for (const label of ["Attendance", "Timecards", "Payroll"]) {
      assert.ok(html.includes(label), `HR tab "${label}"`);
    }
    // The ownership is exactly those three tabs: Team Schedule and
    // Team Compliance keep their permission-only gates.
    assert.ok(!html.includes("Team Schedule"), "Team Schedule stays permission-gated");
    assert.ok(!html.includes("Team Compliance"), "Team Compliance stays permission-gated");
  });

  it("renders the Payroll tab content for HR, not just the tab chip", () => {
    const html = render(hrDeniedTemplateSession, "payroll");
    assert.ok(html.includes("Export-first payroll"), "payroll tab content for HR");
  });
});

function renderBoard(editable: boolean): string {
  return renderToStaticMarkup(
    <StaffingBoard
      patterns={BOARD_PATTERNS}
      staffList={staffList}
      sites={sites}
      editable={editable}
      loading={false}
      error=""
      onEdit={() => {}}
      onToggleActive={() => {}}
    />,
  );
}

const BOARD_PATTERNS: HrStaffingPattern[] = [
  {
    id: "pat-1",
    agencyId: "agency-1",
    siteId: null,
    staffId: "user-alex",
    staffName: "Alex Rivera",
    individualId: null,
    individualName: "Demo Individual A",
    siteName: null,
    shiftLabel: null,
    days: [1, 2, 3, 4, 5],
    windows: [
      { start: "07:30", end: "08:30" },
      { start: "16:30", end: "17:30" },
    ],
    weeklyHours: 10,
    serviceTags: ["In-Home Respite"],
    requiresIsdTraining: true,
    onCall: false,
    notes: null,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
    active: true,
  },
  {
    id: "pat-2",
    agencyId: "agency-1",
    siteId: "site-1",
    staffId: "user-sam",
    staffName: "Sam Chen",
    individualId: null,
    individualName: null,
    siteName: "Maple House",
    shiftLabel: "1st shift",
    days: [6, 0],
    windows: [{ start: "07:00", end: "15:00" }],
    weeklyHours: 16,
    serviceTags: ["Residential"],
    requiresIsdTraining: false,
    onCall: true,
    notes: null,
    effectiveFrom: "2026-09-01",
    effectiveTo: null,
    active: true,
  },
];

describe("Staffing tab", () => {
  it("shows the staffing config to a program manager with hub.manage_staffing", () => {
    const html = render(pmSession, "staffing");
    assert.ok(html.includes("Add pattern"), "add-pattern button");
  });

  it("shows a read-only staffing tab to a dsp without hub.manage_staffing", () => {
    const html = render(dspSession, "staffing");
    assert.ok(html.includes("Staffing"), "tab renders");
    assert.ok(!html.includes("Add pattern"), "no add-pattern button");
    assert.ok(html.includes("Read-only view"), "read-only notice");
  });

  it("staffing board renders day chips, window pills, tags, and flags", () => {
    const html = renderBoard(false);
    // Day chips (Mon..Sun, active days highlighted).
    assert.ok(html.includes("Mon"), "Mon chip");
    assert.ok(html.includes("Sun"), "Sun chip");
    assert.ok(html.includes("hub-day-chip on"), "highlighted days");
    // Window pills via formatWindowLabel.
    assert.ok(html.includes("7:30a"), "morning window pill");
    assert.ok(html.includes("4:30p"), "afternoon window pill");
    // Assignment lines.
    assert.ok(html.includes("Demo Individual A"), "individual assignment");
    assert.ok(html.includes("1st shift"), "shift label");
    // Service tag + flags.
    assert.ok(html.includes("In-Home Respite"), "service tag");
    assert.ok(html.includes("ISD training required"), "ISD flag");
    assert.ok(html.includes("On call"), "on-call flag");
    // Week-hours badges: per-staff totals in the staff headers.
    assert.ok(html.includes("10h/week"), "staff week hours");
    assert.ok(html.includes("16h/week"), "second staff week hours");
  });

  it("editable board shows edit and deactivate controls; read-only board hides them", () => {
    const editableHtml = renderBoard(true);
    assert.ok(editableHtml.includes("Deactivate"), "deactivate control");
    assert.ok(editableHtml.includes("Edit staffing pattern for"), "edit control");
    const readOnlyHtml = renderBoard(false);
    assert.ok(!readOnlyHtml.includes("Deactivate"), "no deactivate control");
    assert.ok(!readOnlyHtml.includes("Edit staffing pattern for"), "no edit control");
  });
});

describe("coverage posting gates (wave 7T, simulation batch 157)", () => {
  // Sessions carry the roles' real default templates so the pins track the
  // permission model, not a hand-picked subset.
  const hrSession = makeSession({
    userId: "user-riley",
    fullName: "Riley Hart",
    role: "hr",
    roleKey: "hr",
    jobTitle: "Human Resources",
    permissions: defaultPermissions("hr"),
  });
  const adminSession = makeSession({
    userId: "user-admin",
    fullName: "Sim Admin",
    role: "administrator",
    roleKey: "administrator",
    jobTitle: "Agency Administrator",
    permissions: defaultPermissions("administrator"),
  });

  it("HR posts coverage (founder decision 2026-12-02)", () => {
    const html = render(hrSession, "open-shifts");
    assert.ok(html.includes('id="post-coverage"'), "post-coverage button for HR");
  });

  it("a program manager keeps site coverage posting", () => {
    const html = render(pmSession, "open-shifts");
    assert.ok(html.includes('id="post-coverage"'), "post-coverage button for PM");
  });

  it("an administrator keeps coverage posting", () => {
    const html = render(adminSession, "open-shifts");
    assert.ok(html.includes('id="post-coverage"'), "post-coverage button for administrator");
  });

  it("item 5: a house manager's scheduling-form scope covers only their own house", () => {
    const hm = makeSession({
      userId: "user-alex",
      role: "manager",
      roleKey: "house_manager",
      siteId: "site-1",
      permissions: { "hub.access": true, "hub.manage_schedule": true },
    });
    const scope = hubSchedulingFormScope(hm, staffList, sites);
    assert.ok(scope, "HM is site-scoped");
    assert.deepEqual(
      scope.staffList.map((s) => s.userId).sort(),
      ["user-alex", "user-pat"],
      "only Maple House staff (site-1) are offered",
    );
    assert.deepEqual(scope.sites.map((s) => s.id), ["site-1"], "only Maple House is offered");
  });

  it("item 5: an HM's assignment sites join the form scope", () => {
    const hm = makeSession({
      userId: "user-alex",
      role: "manager",
      roleKey: "house_manager",
      siteId: "site-1",
      permissions: { "hub.access": true, "hub.manage_schedule": true },
    });
    const scope = hubSchedulingFormScope(hm, staffList, sites, ["site-2"]);
    assert.ok(scope, "HM is site-scoped");
    assert.equal(scope.sites.length, 2, "both houses offered with an active assignment");
    assert.equal(scope.staffList.length, 3, "both houses' staff offered");
  });

  it("item 5: agency-wide roles get no form scoping (full lists kept)", () => {
    for (const [roleKey, perms] of [
      ["program_manager", PM_PERMISSIONS],
      ["administrator", defaultPermissions("administrator")],
      ["hr", defaultPermissions("hr")],
    ] as const) {
      const s = makeSession({ roleKey, permissions: perms });
      assert.equal(hubSchedulingFormScope(s, staffList, sites), null, `${roleKey} unscoped`);
    }
  });

  it("item 5: the HM's Team Schedule site filter offers only their own house", async () => {
    // Slice 11b: the site filter is an AppSelect (ui-sdk) — its options live
    // in the open listbox, not in static markup, so this test mounts the
    // shell interactively (jsdom + the slice-8 SDK harness, installed for
    // this test only) and reads the open list per role. Stronger than the
    // pre-migration static includes() checks: the full option sets, in
    // order, for both roles.
    const hm = makeSession({
      userId: "user-hm",
      fullName: "Jordan Reyes",
      role: "manager",
      roleKey: "house_manager",
      siteId: "site-1",
      permissions: { "hub.access": true, "hub.manage_schedule": true, "hub.view_team": true },
    });

    const dom = new JSDOM("<!doctype html><html><body></body></html>", {
      pretendToBeVisual: true,
    });
    const setNames: string[] = [];
    const setGlobal = (name: string, value: unknown) => {
      setNames.push(name);
      Object.defineProperty(globalThis, name, {
        value,
        configurable: true,
        writable: true,
      });
    };
    setGlobal("window", dom.window);
    setGlobal("document", dom.window.document);
    setGlobal("navigator", dom.window.navigator);
    setGlobal("HTMLElement", dom.window.HTMLElement);
    setGlobal("HTMLCanvasElement", dom.window.HTMLCanvasElement);
    setGlobal("Element", dom.window.Element);
    setGlobal("Node", dom.window.Node);
    setGlobal("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    setGlobal("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    for (const name of [
      "ShadowRoot",
      "DocumentFragment",
      "HTMLInputElement",
      "HTMLButtonElement",
      "HTMLAnchorElement",
      "HTMLSelectElement",
      "HTMLTextAreaElement",
      "HTMLFieldSetElement",
      "HTMLFormElement",
      "HTMLLabelElement",
      "HTMLOptionElement",
      "HTMLDataListElement",
      "MutationObserver",
      "CustomEvent",
      "Event",
      "MouseEvent",
      "KeyboardEvent",
      "FocusEvent",
      "NodeFilter",
    ]) {
      setGlobal(name, (dom.window as unknown as Record<string, unknown>)[name]);
    }
    setGlobal("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    setGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const win = dom.window as unknown as {
      HTMLElement: { prototype: Record<string, unknown> };
      Element: { prototype: Record<string, unknown> };
    };
    win.HTMLElement.prototype.showPopover = function () {};
    win.HTMLElement.prototype.hidePopover = function () {};
    setGlobal("AbortController", dom.window.AbortController);
    setGlobal("AbortSignal", dom.window.AbortSignal);
    if (typeof dom.window.matchMedia !== "function") {
      setGlobal("matchMedia", (query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        onchange: null,
        dispatchEvent: () => false,
      }));
    }
    win.Element.prototype.getAnimations = () => [];
    win.Element.prototype.scrollIntoView = function () {};
    win.Element.prototype.checkVisibility = () => true;
    win.Element.prototype.getClientRects = () => [];
    dom.window.document.elementFromPoint = () => null;
    dom.window.document.elementsFromPoint = () => [];
    setGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );

    const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
    const { createRoot } = await import("react-dom/client");
    const openFilterOptions = async (session: SessionUser): Promise<string[]> => {
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      await React.act(async () => {
        root.render(
          <EmployeeHubShell session={session} store={makeStubStore()} staffList={staffList} sites={sites} initialTab="team-schedule" />,
        );
        await settle();
      });
      await React.act(async () => {
        await settle();
      });
      const trigger = [...container.querySelectorAll('[data-slot="select-trigger"]')].find((el) =>
        el.closest("label")?.textContent?.includes("Site"),
      );
      assert.ok(trigger, "site filter trigger renders");
      await React.act(async () => {
        (trigger as HTMLElement).click();
        await settle();
      });
      const items = [...container.querySelectorAll('[data-slot="select-item"]')].map(
        (el) => el.textContent,
      );
      await React.act(async () => {
        root.unmount();
        await settle();
      });
      container.remove();
      return items as string[];
    };

    try {
      assert.deepEqual(
        await openFilterOptions(hm),
        ["All sites", "Maple House"],
        "HM is offered only their own house in the site filter",
      );
      assert.deepEqual(
        await openFilterOptions(pmSession),
        ["All sites", "Maple House", "Oak House"],
        "PM keeps every house in the filter",
      );
    } finally {
      for (const name of setNames) {
        delete (globalThis as Record<string, unknown>)[name];
      }
      dom.window.close();
    }
  });

  it("HR keeps its staffing-pattern power (hub.manage_staffing, a deliberate template grant)", () => {
    // Wave 7T flags rather than changes this: the Staffing tab's Add pattern
    // is gated on hub.manage_staffing, the same key HM/PM use there, and the
    // HR template grants that key by design (HR-STAFFING, 2026-09-16).
    // Removing it is a role-template change, out of this wave's scope.
    const html = render(hrSession, "staffing");
    assert.ok(html.includes("Add pattern"), "add-pattern button for HR under current templates");
  });
});

describe("wave 7T-3 row-action scope (batches 174/187)", () => {
  const hm = makeSession({
    userId: "user-alex",
    role: "manager",
    roleKey: "house_manager",
    siteId: "site-1",
    permissions: { "hub.access": true, "hub.manage_schedule": true, "hub.manage_staffing": true },
  });

  it("an HM's row actions cover only their own house", () => {
    const scope = hubRowActionScope(hm, staffList);
    assert.ok(scope, "HM is site-scoped");
    assert.equal(rowActionAllowed(scope, "site-1"), true, "own house row actionable");
    assert.equal(rowActionAllowed(scope, "site-2"), false, "other house row read-only");
    assert.equal(rowActionAllowed(scope, null), false, "unassigned/agency row reserved for agency-wide roles");
  });

  it("an HM's assignment sites join the row-action scope", () => {
    const scope = hubRowActionScope(hm, staffList, ["site-2"]);
    assert.ok(scope, "HM is site-scoped");
    assert.equal(rowActionAllowed(scope, "site-2"), true, "assigned house row actionable");
  });

  it("a DSP is site-scoped the same way", () => {
    const scope = hubRowActionScope(dspSession, staffList);
    assert.ok(scope, "DSP is site-scoped");
    assert.equal(rowActionAllowed(scope, "site-1"), true);
    assert.equal(rowActionAllowed(scope, "site-2"), false);
  });

  it("agency-wide roles keep row actions on every row", () => {
    for (const [roleKey, perms] of [
      ["program_manager", PM_PERMISSIONS],
      ["administrator", { "hub.access": true }],
      ["hr", { "hub.access": true }],
      ["nurse", { "hub.access": true }],
      ["auditor", { "hub.access": true }],
    ] as const) {
      const s = makeSession({ roleKey, permissions: perms });
      const scope = hubRowActionScope(s, staffList);
      assert.equal(scope, null, `${roleKey} unscoped`);
      assert.equal(rowActionAllowed(scope, "site-2"), true, `${roleKey} acts on any house`);
      assert.equal(rowActionAllowed(scope, null), true, `${roleKey} acts on agency rows`);
    }
  });

  it("the staffing board gates row controls per pattern when canActOnPattern is given", () => {
    const html = renderToStaticMarkup(
      <StaffingBoard
        patterns={BOARD_PATTERNS}
        staffList={staffList}
        sites={sites}
        editable={true}
        canActOnPattern={(p) => rowActionAllowed(new Set(["site-1"]), p.siteId)}
        loading={false}
        error=""
        onEdit={() => {}}
        onToggleActive={() => {}}
      />,
    );
    // pat-2 sits at site-1 (actionable); pat-1 is unassigned (agency row).
    assert.ok(html.includes("Edit staffing pattern for Sam Chen"), "in-scope pattern keeps edit");
    assert.ok(!html.includes("Edit staffing pattern for Alex Rivera"), "out-of-scope pattern loses edit");
    assert.equal(html.split("Deactivate").length - 1, 1, "only the in-scope pattern keeps deactivate");
    // Rows themselves stay visible either way (display scoping is #213's concern).
    assert.ok(html.includes("Demo Individual A"), "out-of-scope row still renders");
  });
});

describe("wave 7T-3 timecards picker default (batch 187)", () => {
  it("defaults to the viewer themselves, not the first roster row", () => {
    const sam = makeSession({ userId: "user-sam", roleKey: "dsp", role: "dsp" });
    assert.equal(staffList[0].userId, "user-pat", "fixture: viewer is not the first row");
    assert.equal(defaultTimecardStaffId(sam, staffList), "user-sam", "own timecard by default");
  });

  it("a viewer who is not on the roster gets no preselection", () => {
    const outsider = makeSession({ userId: "user-outsider", roleKey: "administrator", role: "administrator" });
    assert.equal(defaultTimecardStaffId(outsider, staffList), "", "never silently the first roster row");
  });
});

describe("staffing pattern domain", () => {
  it("accepts a well-formed pattern", () => {
    const errors = validateStaffingPattern({
      staffId: "user-alex",
      days: [1, 2, 3, 4, 5],
      windows: [
        { start: "07:30", end: "08:30" },
        { start: "16:30", end: "17:30" },
      ],
      weeklyHours: 10,
      effectiveFrom: "2026-09-01",
      effectiveTo: null,
    });
    assert.deepEqual(errors, []);
  });

  it("rejects missing staff, no days, overlapping windows, and bad dates", () => {
    const errors = validateStaffingPattern({
      staffId: "",
      days: [],
      windows: [
        { start: "08:00", end: "12:00" },
        { start: "11:00", end: "14:00" },
      ],
      weeklyHours: 99,
      effectiveFrom: "bad-date",
      effectiveTo: null,
    });
    assert.ok(errors.length >= 4, `expected several errors, got: ${errors.join(" | ")}`);
  });

  it("computes weekly hours as days x windows", () => {
    assert.equal(
      computePatternWeeklyHours(
        [1, 2, 3, 4, 5],
        [
          { start: "07:30", end: "08:30" },
          { start: "16:30", end: "17:30" },
        ],
      ),
      10,
    );
    // Overnight window spans midnight.
    assert.equal(
      computePatternWeeklyHours([1], [{ start: "23:00", end: "07:00" }]),
      8,
    );
  });
});

describe("phase-2 domain adapters", () => {
  it("describes overtime rules in plain English", () => {
    assert.equal(
      describeOvertimeRules({
        weeklyThresholdHours: 40,
        dailyThresholdHours: null,
        seventhConsecutiveDay: false,
        seventhDayThresholdHours: 8,
      }),
      "Overtime after 40 hours per week.",
    );
    const full = describeOvertimeRules({
      weeklyThresholdHours: 40,
      dailyThresholdHours: 10,
      seventhConsecutiveDay: true,
      seventhDayThresholdHours: 8,
    });
    assert.ok(full.includes("Overtime after 40 hours per week."), "weekly");
    assert.ok(full.includes("Daily overtime after 10 hours in a day."), "daily");
    assert.ok(
      full.includes("Seventh consecutive day: overtime after 8 hours."),
      "seventh day",
    );
  });

  it("computes the current leave balance from the full entry chain", () => {
    const entries = [
      { id: "le-1", agencyId: "agency-1", staffId: "user-alex", payPeriodId: null as string | null, periodStart: "2026-08-01", leaveType: "pto" as const, accrued: 6.16, used: 0, adjustment: 0, balance: 6.16, note: null as string | null, createdAt: "2026-08-01T00:00:00.000Z" },
      { id: "le-2", agencyId: "agency-1", staffId: "user-alex", payPeriodId: null as string | null, periodStart: "2026-09-01", leaveType: "pto" as const, accrued: 6.16, used: 8, adjustment: 0, balance: 4.32, note: null as string | null, createdAt: "2026-09-01T00:00:00.000Z" },
    ];
    assert.equal(currentLeaveBalance(entries, "pto"), 4.32);
    assert.equal(currentLeaveBalance(entries, "sick"), 0, "other leave type");
    assert.equal(currentLeaveBalance([], "pto"), 0, "no entries");
  });

  it("H-04: the ledger history keeps a reversed entry, linked to its reversal, with no second Reverse", () => {
    const base = { agencyId: "agency-1", staffId: "user-alex", payPeriodId: null as string | null, periodStart: "2026-09-01", leaveType: "pto" as const, accrued: 0, used: 0, adjustment: 0, balance: 0 };
    const entries = [
      { ...base, id: "le-open", accrued: 80, note: "Opening balance", createdAt: "2026-09-01T00:00:00.000Z", createdBy: null },
      { ...base, id: "le-mistake", adjustment: 1, note: "test adjustment", createdAt: "2026-09-02T00:00:00.000Z", createdBy: "user-pat" },
      { ...base, id: "le-rev", adjustment: -1, note: "Posted by mistake", reversesEntryId: "le-mistake", createdAt: "2026-09-03T00:00:00.000Z", createdBy: "user-pat" },
    ];
    const rows = ledgerHistory(entries).slice().reverse();
    const html = renderToStaticMarkup(
      <LeaveLedgerHistory
        rows={rows}
        staffList={staffList}
        reverseId={null}
        reverseReason=""
        busy={false}
        onStartReverse={() => {}}
        onReasonChange={() => {}}
        onConfirmReverse={() => {}}
        onCancelReverse={() => {}}
      />,
    );
    assert.ok(html.includes("test adjustment"), "the original stays visible");
    assert.ok(html.includes(" · Reversed"), "the original is marked reversed");
    assert.ok(html.includes(" · Reversal"), "the reversal is marked");
    assert.ok(html.includes("Posted by mistake"), "the reason is shown");
    assert.ok(html.includes("Reverses the entry posted"), "the reversal links its original");
    assert.ok(html.includes("by System"), "system rows have no named actor");
    assert.equal(html.split(">Reverse<").length - 1, 1, "only the untouched opening entry can still be reversed");
    assert.ok(html.indexOf("Balance after: 80h") < html.indexOf("Balance after: 81h"), "newest first, chain balance back to 80h");
    const empty = renderToStaticMarkup(
      <LeaveLedgerHistory rows={[]} staffList={staffList} reverseId={null} reverseReason="" busy={false} onStartReverse={() => {}} onReasonChange={() => {}} onConfirmReverse={() => {}} onCancelReverse={() => {}} />,
    );
    assert.ok(empty.includes("No ledger entries yet."));
  });

  it("computes requested hours as inclusive days x hours per day", () => {
    assert.equal(timeOffRequestHours("2026-09-20", "2026-09-22"), 24);
    assert.equal(timeOffRequestHours("2026-09-20", "2026-09-20"), 8);
    assert.throws(
      () => timeOffRequestHours("2026-09-20", "2026-09-19"),
      /cannot be before/,
      "inverted range throws",
    );
  });

  it("validates accrual policies", () => {
    assert.deepEqual(
      validateAccrualPolicy({
        leaveType: "pto",
        tenureBands: [{ minYears: 0, maxYears: null, hoursPerPeriod: 3.08 }],
        carryoverCapHours: 40,
        carryoverBasis: "calendar_year",
        effectiveFrom: "2026-01-01",
        effectiveTo: null,
      }),
      [],
    );
    const problems = validateAccrualPolicy({
      leaveType: "pto",
      tenureBands: [],
      carryoverCapHours: -1,
      carryoverBasis: "calendar_year",
      effectiveFrom: "",
      effectiveTo: null,
    });
    assert.ok(problems.length >= 2, `expected errors, got: ${problems.join(" | ")}`);
  });

  it("validates time-off balances", () => {
    const within = validateTimeOffBalance(8, 40, "pto");
    assert.equal(within.ok, true, "within balance");
    assert.equal(within.errors.length, 0);
    const exceeds = validateTimeOffBalance(48, 40, "pto");
    assert.equal(exceeds.ok, false, "exceeding balance is not ok");
    assert.ok(exceeds.errors.length > 0, "has errors");
    const low = validateTimeOffBalance(36, 40, "pto");
    assert.equal(low.ok, true, "still ok under the balance");
    assert.ok(low.warnings.length > 0, "warns about low remaining balance");
  });

  it("validates shift swaps", () => {
    const shift = {
      id: "shift-1",
      agencyId: "agency-1",
      staffId: "user-alex",
      siteId: null as string | null,
      title: "Day shift",
      startsAt: "2026-09-20T09:00:00.000Z",
      endsAt: "2026-09-20T17:00:00.000Z",
      status: "published" as const,
      notes: null as string | null,
      createdBy: "user-pat",
    };
    const valid = validateShiftSwap({
      offeredShift: shift,
      requesterId: "user-alex",
      requesterShifts: [],
      claimerId: "user-pat",
      claimerShifts: [],
      claimedShift: null,
      nowIso: "2026-09-19T12:00:00.000Z",
    });
    assert.deepEqual(valid, []);
    const selfClaim = validateShiftSwap({
      offeredShift: shift,
      requesterId: "user-alex",
      requesterShifts: [],
      claimerId: "user-alex",
      claimerShifts: [],
      claimedShift: null,
      nowIso: "2026-09-19T12:00:00.000Z",
    });
    assert.ok(selfClaim.length > 0, "requester cannot claim their own shift");
    const pastShift = validateShiftSwap({
      offeredShift: { ...shift, startsAt: "2026-09-18T09:00:00.000Z", endsAt: "2026-09-18T17:00:00.000Z" },
      requesterId: "user-alex",
      requesterShifts: [],
      claimerId: "user-pat",
      claimerShifts: [],
      claimedShift: null,
      nowIso: "2026-09-19T12:00:00.000Z",
    });
    assert.ok(pastShift.length > 0, "past shifts are not eligible");
  });

  it("guards swap claiming: never on own posting, only pending and open/targeted", () => {
    const base = {
      id: "sw-1",
      agencyId: "agency-1",
      requesterId: "user-pat",
      offeredShiftId: "shift-1",
      requestedShiftId: null,
      targetStaffId: null as string | null,
      status: "pending",
      decidedBy: null as string | null,
      decidedAt: null as string | null,
      decisionNote: null as string | null,
      createdAt: "2026-09-19T00:00:00.000Z",
      updatedAt: "2026-09-19T00:00:00.000Z",
    };
    assert.equal(swapClaimable(base, "user-pat"), false, "own posting hidden");
    assert.equal(swapClaimable(base, "user-alex"), true, "open swap claimable");
    assert.equal(
      swapClaimable({ ...base, targetStaffId: "user-sam" }, "user-alex"),
      false,
      "targeted at someone else",
    );
    assert.equal(
      swapClaimable({ ...base, targetStaffId: "user-alex" }, "user-alex"),
      true,
      "targeted at me",
    );
    assert.equal(
      swapClaimable({ ...base, targetStaffId: "user-alex", acceptedAt: base.createdAt }, "user-alex"),
      false,
      "already accepted",
    );
    assert.equal(
      swapClaimable({ ...base, status: "approved" }, "user-alex"),
      false,
      "no longer pending",
    );
  });
});

describe("phase-2 pay settings", () => {
  it("shows overtime rules and accrual policy cards with hub.manage_pay_settings", () => {
    const html = renderWith(pmPaySession, makeStubStore(), "payroll");
    assert.ok(html.includes("Overtime rules"), "overtime rules card");
    assert.ok(html.includes("Accrual policies"), "accrual policies card");
    assert.ok(html.includes("Pay settings"), "pay settings section");
    // D53: the per-site pay rate editor sits with the other pay settings.
    assert.ok(html.includes("Pay rates by site"), "per-site pay rates card");
    assert.ok(html.includes("Complyrer does not calculate pay"), "rates are inputs only");
    // T261: the employee number editor sits next to the per-site rates.
    assert.ok(html.includes("Employee numbers"), "employee numbers card");
    assert.ok(
      html.indexOf("Employee numbers") > html.indexOf("Pay rates by site"),
      "employee numbers follow the per-site rates card",
    );
  });

  it("hides pay settings without hub.manage_pay_settings", () => {
    const html = renderWith(pmSession, makeStubStore(), "payroll");
    assert.ok(!html.includes("Overtime rules"), "no overtime rules card");
    assert.ok(!html.includes("Accrual policies"), "no accrual policies card");
    assert.ok(!html.includes("Pay rates by site"), "no per-site pay rates card");
    assert.ok(!html.includes("Employee numbers"), "no employee number editor (T261)");
  });

  it("renders the swap board for the dsp", () => {
    const html = renderWith(dspSession, makeStubStore(), "schedule");
    assert.ok(html.includes("Post a shift for swap"), "swap form");
    assert.ok(html.includes("Open swaps"), "open swaps list");
  });

  it("renders swap approvals on the team schedule for a manager", () => {
    const html = renderWith(pmSession, makeStubStore(), "team-schedule");
    assert.ok(html.includes("Shift swap approvals"), "approvals section");
  });

  it("X7 (a): the week publish banner keeps an enabled publish control, drafts or not", () => {
    // The Team Schedule renders main's WeekPublishBanner once its week has
    // loaded; it used to drop the control whenever there were no drafts.
    const banner = (drafts: number, total: number) =>
      renderToStaticMarkup(
        React.createElement(WeekPublishBanner, {
          state: weekPublishState(
            Array.from({ length: total }, (_, i) => ({
              id: `s${i}`,
              staffId: "u1",
              startsAt: "2030-01-07T12:00:00Z",
              endsAt: "2030-01-07T20:00:00Z",
              status: i < drafts ? "scheduled" : "published",
            })) as never,
          ),
          onPublish: () => {},
        }),
      );
    const buttonOf = (html: string) =>
      /<button[^>]*>(?:(?!<\/button>).)*<\/button>/s.exec(html)?.[0] ?? "";
    for (const [drafts, total] of [[0, 0], [0, 3]] as const) {
      const button = buttonOf(banner(drafts, total));
      assert.ok(button.includes("Publish week"), `Publish week offered (${total} shifts, no drafts)`);
      assert.ok(!/\sdisabled=""/.test(button), "and it is not disabled");
    }
    assert.ok(buttonOf(banner(2, 3)).includes("Review and publish 2 drafts"), "with drafts it opens the gated review");
  });
});

/* ------------------------- wave 6: HR hub + auditor ------------------------ */

const hrSession = makeSession({
  userId: "user-hr",
  fullName: "Harriet HR",
  role: "hr",
  roleKey: "hr",
  jobTitle: "Human Resources",
  // Stored template WITHOUT the payroll/time keys — and with explicit
  // false values, as an existing agency's template would carry. The HR
  // role must still own the three tabs (founder decision 2026-10-31).
  permissions: {
    "hub.access": true,
    "hub.view_team": false,
    "hub.review_timecards": false,
    "hub.approve_payroll": false,
  },
});

const adminSession = makeSession({
  userId: "user-admin",
  fullName: "Ada Admin",
  role: "administrator",
  roleKey: "administrator",
  jobTitle: "Administrator",
  permissions: { ...PM_PERMISSIONS, "hub.manage_pay_settings": true },
});

const nurseSession = makeSession({
  userId: "user-nurse",
  fullName: "Nina Nurse",
  role: "nurse",
  roleKey: "nurse",
  jobTitle: "Nurse",
  permissions: { ...PM_PERMISSIONS, "hub.manage_pay_settings": true },
});

const auditorSession = makeSession({
  userId: "user-auditor",
  fullName: "Aubrey Auditor",
  role: "auditor",
  roleKey: "auditor",
  jobTitle: "Auditor",
  permissions: { "hub.access": true },
});

describe("wave 6 item 9 — HR owns Payroll, Timecards and Attendance", () => {
  it("shows all three tabs to HR even when the stored template denies the keys", () => {
    const html = render(hrSession);
    for (const label of ["Attendance", "Timecards", "Payroll"]) {
      assert.ok(html.includes(label), `HR tab "${label}"`);
    }
  });

  it("renders the Attendance tab for HR", () => {
    const html = render(hrSession, "attendance");
    assert.ok(html.includes('aria-label="Attendance"'), "attendance section");
    assert.ok(!html.includes("Cannot read properties"), "no raw TypeError");
  });

  it("renders the Timecards tab for HR", () => {
    const html = render(hrSession, "timecards");
    assert.ok(html.includes("<h2>Timecards</h2>"), "timecards heading");
  });

  it("renders the Payroll tab for HR", () => {
    const html = render(hrSession, "payroll");
    assert.ok(html.includes("Export-first payroll"), "payroll content");
  });

  it("does not give the DSP any management tab", () => {
    const html = render(dspSession);
    for (const label of ["Attendance", "Timecards", "Payroll"]) {
      assert.ok(!html.includes(`>${label}<`), `DSP must not see "${label}"`);
    }
  });
});

describe("wave 6 item 1 — hub tabs render under admin / nurse / HR sessions", () => {
  for (const [name, session] of [
    ["administrator", adminSession],
    ["nurse", nurseSession],
    ["hr", hrSession],
  ] as const) {
    it(`Attendance renders for ${name}`, () => {
      const html = render(session, "attendance");
      assert.ok(html.includes('aria-label="Attendance"'), "attendance section");
      assert.ok(!html.includes("Cannot read properties"), "no raw TypeError");
    });
    it(`Payroll renders for ${name}`, () => {
      const html = render(session, "payroll");
      assert.ok(html.includes("No payroll is processed inside Complyrer."), "payroll content");
      assert.ok(!html.includes("Cannot read properties"), "no raw TypeError");
    });
  }
});

describe("wave 6 item 3 — auditor swap board is read-only", () => {
  it("shows the board with a read-only note and no post form for an auditor", () => {
    const html = render(auditorSession);
    assert.ok(html.includes("Shift swaps"), "swap board visible");
    assert.ok(
      html.includes("Auditors can view the swap board but cannot post, claim, or cancel swaps."),
      "read-only note",
    );
    assert.ok(!html.includes("Post a shift for swap"), "no post form");
    assert.ok(!html.includes("Post swap"), "no post button");
  });

  it("keeps the post form for a DSP", () => {
    const html = render(dspSession);
    assert.ok(html.includes("Post a shift for swap"), "post form for DSP");
  });
});

/* ---------------- T168: schedule reads survive a reload ---------------- */

/**
 * T168 (partner QA, 2026-12-10): "My Schedule" showed the week on first
 * load and "No shifts this week" after a reload. A reload rebuilds the
 * hub's store while the workspace arrives, so the schedule tabs start a
 * second read while the first is still in flight. A read that resolves
 * LATE for a store the page has already replaced must never overwrite
 * the current one — the Team Schedule loader had no such guard.
 */
describe("schedule reads after a reload (T168)", () => {
  async function withDom<T>(run: () => Promise<T>): Promise<T> {
    const dom = new JSDOM("<!doctype html><html><body></body></html>", { pretendToBeVisual: true });
    const names: string[] = [];
    const set = (name: string, value: unknown) => {
      names.push(name);
      Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    };
    const w = dom.window as unknown as Record<string, unknown>;
    set("window", dom.window);
    set("document", dom.window.document);
    set("navigator", dom.window.navigator);
    for (const name of [
      "HTMLElement", "HTMLCanvasElement", "Element", "Node", "ShadowRoot", "DocumentFragment",
      "HTMLInputElement", "HTMLButtonElement", "HTMLAnchorElement", "HTMLSelectElement",
      "HTMLTextAreaElement", "HTMLFieldSetElement", "HTMLFormElement", "HTMLLabelElement",
      "HTMLOptionElement", "HTMLDataListElement", "MutationObserver", "CustomEvent", "Event",
      "MouseEvent", "KeyboardEvent", "FocusEvent", "NodeFilter", "AbortController", "AbortSignal",
    ]) set(name, w[name]);
    set("requestAnimationFrame", dom.window.requestAnimationFrame.bind(dom.window));
    set("cancelAnimationFrame", dom.window.cancelAnimationFrame.bind(dom.window));
    set("getComputedStyle", dom.window.getComputedStyle.bind(dom.window));
    set("IS_REACT_ACT_ENVIRONMENT", true);
    if (typeof dom.window.matchMedia !== "function") {
      set("matchMedia", (query: string) => ({
        matches: false, media: query, onchange: null,
        addEventListener: () => {}, removeEventListener: () => {},
        addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
      }));
    }
    const proto = (dom.window as unknown as { Element: { prototype: Record<string, unknown> } }).Element.prototype;
    proto.getAnimations = () => [];
    proto.scrollIntoView = function () {};
    proto.checkVisibility = () => true;
    proto.getClientRects = () => [];
    set("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    try {
      return await run();
    } finally {
      for (const name of names) delete (globalThis as Record<string, unknown>)[name];
      dom.window.close();
    }
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  /** A store whose shift read answers late — and, for the stale store, empty. */
  function lateStore(rows: HrShift[] | null, delayMs: number): HrStore {
    const base = makeStubStore();
    return {
      ...base,
      listShifts: async (from: string, to: string, siteId?: string) => {
        await wait(delayMs);
        return rows ?? base.listShifts(from, to, siteId);
      },
    };
  }

  async function sectionAfterStoreSwap(tab: "schedule" | "team-schedule", session: SessionUser) {
    const { createRoot } = await import("react-dom/client");
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    const render = (store: HrStore) =>
      root.render(
        <EmployeeHubShell session={session} store={store} staffList={staffList} sites={sites} initialTab={tab} />,
      );
    // First store (the one built before the workspace settled): its read
    // answers late and empty. The replacement store answers first.
    await React.act(async () => {
      render(lateStore([], 150));
      await wait(10);
    });
    await React.act(async () => {
      render(lateStore(null, 20));
      await wait(50);
    });
    const label = tab === "schedule" ? "My schedule" : "Team schedule";
    const read = () => container.querySelector(`section[aria-label="${label}"]`)?.textContent ?? container.textContent ?? "";
    // Settle: wait out BOTH reads (the stale one lands at ~150ms), then
    // until the section is no longer loading.
    await React.act(async () => {
      await wait(250);
    });
    for (let i = 0; i < 60 && /Loading (schedule|shifts)/.test(read()); i++) {
      await React.act(async () => {
        await wait(50);
      });
    }
    const text = read();
    await React.act(async () => root.unmount());
    container.remove();
    return text;
  }

  it("Team Schedule keeps the current store's week when an older read lands late", async () => {
    const text = await withDom(() => sectionAfterStoreSwap("team-schedule", pmSession));
    assert.doesNotMatch(text, /No shifts this week/, "a stale empty read must not replace the week");
    assert.match(text, /DSP day shift/);
  });

  it("My Schedule keeps the viewer's shifts when an older read lands late", async () => {
    const text = await withDom(() => sectionAfterStoreSwap("schedule", dspSession));
    assert.doesNotMatch(text, /No shifts this week/);
    assert.match(text, /DSP day shift/);
  });

  it("X7 (a): a Team Schedule week that did not load says so, never that it is empty or published", async () => {
    await withDom(async () => {
      const { createRoot } = await import("react-dom/client");
      const container = document.createElement("div");
      document.body.appendChild(container);
      const root = createRoot(container);
      const store: HrStore = {
        ...makeStubStore(),
        listShifts: async () => {
          throw new Error("The schedule could not be read.");
        },
      };
      await React.act(async () => {
        root.render(
          <EmployeeHubShell session={pmSession} store={store} staffList={staffList} sites={sites} initialTab="team-schedule" />,
        );
        await wait(200);
      });
      const section = container.querySelector('section[aria-label="Team schedule"]')!;
      const publish = Array.from(section.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Publish week");
      if (publish) await React.act(async () => publish.click());
      const text = section.textContent ?? "";
      assert.match(text, /The schedule could not be read/, "the failed read stays on screen");
      assert.doesNotMatch(text, /nothing to publish/i);
      await React.act(async () => root.unmount());
      container.remove();
    });
  });

  // The board's Publish week was corrected in X7's review; Team Schedule kept
  // its own sentence, and its reload cleared the reason before anyone saw it.
  for (const { refused, says, alert } of [
    {
      refused: ["draft-a", "draft-b"],
      says: undefined,
      alert: /^Nothing was published\. 2 shifts could not be published and stay drafts\. .+The schedule could not be stored/,
    },
    {
      refused: ["draft-b"],
      says: "Published 1 shift. 1 staff member was notified just now. 1 shift could not be published and stays a draft; the reason is shown above.",
      alert: /The schedule could not be stored/,
    },
  ]) {
    // Said as a refusal with no tick when nothing went out, and never as "Published 0 shifts".
    it(`X7: Team Schedule says what a refused publish did (${refused.length} of 2 refused)`, async () => {
      await withDom(async () => {
        const { createRoot } = await import("react-dom/client");
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        // Next Wednesday, so both drafts are always ahead of now; one each, so nobody is double booked.
        const day = new Date();
        day.setUTCDate(day.getUTCDate() + 7 + ((3 - day.getUTCDay() + 7) % 7));
        const iso = day.toISOString().slice(0, 10);
        const base = makeStubStore();
        const rows = (["draft-a", "draft-b"] as const).map((id, i) => ({
          id, agencyId: "agency-1", siteId: "site-1", staffId: i === 0 ? "user-alex" : null, title: "Coverage",
          startsAt: `${iso}T15:00:00.000Z`, endsAt: `${iso}T23:00:00.000Z`, status: "scheduled" as HrShift["status"], notes: null, createdBy: "user-pat",
        }));
        const store: HrStore = {
          ...base,
          listShifts: async () => rows.map((row) => ({ ...row })),
          updateShift: async (id, patch) => {
            if (refused.includes(id)) throw new Error("The schedule could not be stored.");
            const row = rows.find((item) => item.id === id)!;
            Object.assign(row, patch);
            return { ...row };
          },
        };
        const button = (name: RegExp) =>
          Array.from(document.querySelectorAll("button")).find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""));
        const click = (name: RegExp) =>
          React.act(async () => {
            const found = button(name);
            assert.ok(found, `button ${name}`);
            found.click();
            await wait(150);
          });
        await React.act(async () => {
          root.render(
            <EmployeeHubShell session={pmSession} store={store} staffList={staffList} sites={sites} initialTab="team-schedule" />,
          );
          await wait(200);
        });
        for (let i = 0; i < 2 && !button(/^Review and publish/); i += 1) await click(/^Next week/);
        await click(/^Review and publish 2 drafts/);
        // Alex's record is not ready in this stub, so that shift needs its reason.
        const tick = document.querySelector<HTMLInputElement>(".sched-check input");
        if (tick) {
          await React.act(async () => tick.click());
          const reason = document.querySelector<HTMLTextAreaElement>(".sched-reason textarea")!;
          await React.act(async () => {
            Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!.call(reason, "Working beside a senior staff member");
            reason.dispatchEvent(new window.Event("input", { bubbles: true }));
          });
        }
        await click(/^Publish 2 shifts/);
        const section = container.querySelector('section[aria-label="Team schedule"]')!;
        assert.equal(section.querySelector(".sched-saved")?.textContent?.trim(), says);
        assert.match(section.querySelector('[role="alert"]')?.textContent ?? "", alert, "the reason stays on screen");
        assert.equal(rows.filter((row) => row.status === "scheduled").length, refused.length, "a refused shift is still a draft");
        await React.act(async () => root.unmount());
        container.remove();
      });
    });
  }

  it("a fresh mount over the same records (a reload) shows the same week", async (t) => {
    // Each mount builds its own stub store, whose shift starts "now" and is printed to the minute.
    // One clock for both, or a minute turning between them makes them different records.
    t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-16T20:30:00Z") });
    const read = () =>
      withDom(async () => {
        const { createRoot } = await import("react-dom/client");
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        await React.act(async () => {
          root.render(
            <EmployeeHubShell session={dspSession} store={makeStubStore()} staffList={staffList} sites={sites} initialTab="schedule" />,
          );
          await wait(100);
        });
        const section = () => container.querySelector('section[aria-label="My schedule"]')?.textContent ?? "";
        for (let i = 0; i < 60 && /Loading schedule/.test(section()); i++) {
          await React.act(async () => {
            await wait(50);
          });
        }
        const text = section();
        await React.act(async () => root.unmount());
        container.remove();
        return text.replace(/\s+/g, " ");
      });
    const first = await read();
    const reload = await read();
    assert.match(first, /DSP day shift/);
    assert.equal(reload, first);
  });
});
