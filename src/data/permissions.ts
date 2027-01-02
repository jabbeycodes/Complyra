/**
 * ============================================================================
 * SOURCE OF TRUTH — Complyrer permission model
 * ============================================================================
 *
 * This module is the single canonical definition of every permission,
 * role template, and grant rule in the app. All guards — client API layers
 * (src/data/hostedApi.ts, src/data/localApi.ts), UI components, edge
 * functions, and the `role_permission_matrix` SQL seed
 * (supabase/migrations/20260914040000_permission_source_of_truth.sql) —
 * mirror THIS module. Change it here first, then regenerate the seed.
 *
 * Rules encoded here (do not scatter conditionals elsewhere):
 *  - PERMISSION_KEYS: every permission string the app may reference.
 *  - ROLE_TEMPLATES / ROLE_TEMPLATE_BY_KEY: default permission maps per role.
 *  - GRANT_RULES: who may grant which role (data, not conditionals).
 *  - TEMPLATE_LOCKED_PERMISSIONS: template permissions the UI/API refuse to
 *    strip (e.g. administrator keeps members.assign_roles + roles.manage).
 *
 * The Postgres layer (supabase/migrations/20260913191500_phase0_security.sql)
 * enforces the same hierarchy server-side — private.can_grant_role_key(),
 * private.guard_last_administrator(), and the memberships/agency_roles
 * triggers. That SQL is the backstop; this module is the authoring source.
 */
import type { AppRole } from "./types";

export const PERMISSION_KEYS = [
  "members.invite",
  "members.assign_roles",
  "members.reset_password",
  "roles.manage",
  "hr.view_staff",
  "individuals.view",
  "documents.view",
  "documents.upload",
  // PCSP-EXTRACTION (documents.review goes here)
  "documents.review",
  // ISP WORKFLOW P1 (2026-12-07): edit + publish the ISP Data configuration
  // built from an accepted PCSP. PM default; grantable to any one person.
  "isp.configure",
  "requirements.approve",
  "requirements.complete",
  "acknowledgments.manage",
  "acknowledgments.sign_own",
  "clinical.view",
  "audit.read",
  "audit.export",
  // PAYROLL-INTEGRITY (T110): read the Activity log's workforce events
  // (timecards, time clock, payroll, onboarding) without the care-record
  // audit access that audit.read carries. HR holds it by default; it is
  // grantable per person (hr_staff_permission_grants) by an administrator.
  "activity.read",
  // QA-AUDIT (qa.* goes here)
  "qa.audit",
  "qa.dispute",
  "qa.schedule",
  "sites.create",
  // AUDIT-READINESS (corrective actions)
  "correctiveActions.manage",
  // LIFE-EVENTS (lifeEvents.record goes here)
  "lifeEvents.record",
  // LIFEPATH-P4-PERM (certificates.manage goes here)
  "certificates.manage",
  // LIFEPATH-P7-PERM (mileage.manage goes here)
  "mileage.manage",
  // RECOGNITION (winners-only recognition: ratings/reviews + weekly winners)
  "recognition.rate_hm",
  "recognition.review_dsp",
  "recognition.view_winners",
  "recognition.manage",
  // DELEGATION (delegation.* goes here)
  "delegation.templates.view",
  "delegation.templates.manage",
  "delegation.activate",
  "delegation.assign",
  "delegation.training.review",
  "delegation.training.approve",
  "delegation.acknowledge",
  // HR-EMPLOYEE-HUB (hub.* goes here)
  "hub.access",
  "hub.manage_schedule",
  "hub.review_timecards",
  "hub.approve_time_off",
  "hub.view_team",
  "hub.approve_payroll",
  "hub.manage_documents",
  "hub.manage_staffing",
  // HR-PHASE2 (pto accrual / overtime rules go here)
  "hub.manage_pay_settings",
  // KIOSK (remote punch is individually granted per staff, never role-default)
  "hub.remote_punch",
  // MESSAGING (staff-to-staff internal messaging: operational roles only —
  // the auditor template deliberately never receives this key, in the TS
  // packs below and in the SQL gate private.can_use_messaging()).
  "messages.use",
  // THERAP-CORE-GAPS-1 (event reports, behavior supports, health tracking)
  "ger.create",
  "ger.review",
  "ger.resolve",
  "behavior.record",
  "behavior.plan",
  "health.record",
  // D41 (founder decision 2026-12-05): record a training-hours waiver for a
  // period, with a required reason (and revoke it). House Manager and RN by
  // default (administrator holds every key); enforced in
  // public.waive_training_hours(). D55 (2026-12-14): hours never gate, so a
  // waiver unblocks nothing — the key survives for the record path only.
  "training.waive_hours",
  // T269 course catalog (20261214090000): manage the agency's training
  // course catalog (create, edit, publish, archive) — administrator + HR by
  // default; assign a published course to staff — administrator, HM, PM,
  // HR; record attendance for an in-person / HM-led session the holder led
  // — administrator, HM, PM, RN. Read live by the catalog RPCs.
  "training.manage_courses",
  "training.assign_courses",
  "training.record_attendance",
  // T425 / D58 (Joshua, 2026-12-15): reveal the Applicant Cover Sheet's
  // protected values (full SSN, date of birth, driver's license number) on
  // screen. HR by default; grantable to / revocable from any one staff member
  // by an administrator (Manage access). Read live by
  // public.cover_sheet_reveal() (private.can_reveal_cover_sheet_values) — the
  // only data path that decrypts; every reveal is Activity-logged without the
  // value, and printouts always stay masked.
  "hr.reveal_cover_sheet_values",
  // T454 (2026-12-16): add a staff member's extra houses and people
  // (staff_assignments rows) alongside their home house, and end-date them.
  // Administrator by default; grantable to / revocable from any one staff
  // member by an administrator (Manage access). Read live by
  // public.add_staff_assignment / end_staff_assignment /
  // list_staff_assignments (private.can_manage_staff_assignments); every
  // change is Activity-logged.
  "members.manage_assignments",
  // D64 (founder ruling 2026-12-17; closes T428, folds in T443): supervisors
  // own time, HR / payroll admins own money and the payroll cycle. Each pay
  // period power is its own permission — HR + administrator by default, the
  // Program Manager keeps timecard approval (hub.review_timecards) only — and
  // each is grantable to / revocable from any one staff member by an
  // administrator (Manage access; set_pipeline_permission_grant, logged).
  // Enforced on every write path by private.guard_hr_pay_period (the
  // hr_pay_periods trigger) through private.has_permission, which honours
  // the per-person grants (20261217140000).
  "payroll.create_period",
  "payroll.lock_period",
  // Reopening a locked or exported period requires a reason, written to the
  // Activity log with the actor (T443 / D40).
  "payroll.reopen_period",
  // Mark a period exported, plus the export's own data reads (per-site pay
  // rates, employee numbers, assigning a missing number at export).
  "payroll.export",
  // D64 ripple (2026-12-18): the two pay-adjacent time-clock controls the
  // Program Manager could still change by default join the same grantable
  // family — HR + administrator by default, grantable to / revocable from any
  // one staff member by an administrator (Manage access;
  // set_pipeline_permission_grant, logged), read live by the database
  // (20261218020000):
  //   - the house kiosks' pairing credentials (generate / rotate / revoke a
  //     kiosk token) — private.guard_hr_kiosk_token on hr_kiosk_tokens;
  "timeclock.manage_kiosk_credentials",
  //   - each home's "clock in and out from the phone" (remote punch) switch —
  //     public.set_site_phone_clock and private.guard_site_phone_clock.
  "timeclock.manage_remote_punch",
  // D62 (founder ruling 2026-12-17, closes T17): incomplete intake is an
  // in-progress work-queue state, never a live record. intake.save_draft
  // saves, resumes and discards Intake drafts (public.intake_drafts, which no
  // roster, count or score reads); intake.activate turns a COMPLETED intake
  // into the live Individual (the restrictive individuals INSERT policy and
  // the draft-activation trigger in 20261218180000 read it). Both default to
  // the seats that already ran Intake (administrator, PM, HM, RN) and both are
  // grantable to / revocable from any one staff member (Manage access).
  "intake.save_draft",
  "intake.activate",
  // T495 (2026-12-18): clear a staff member's sign-in lockout early (5 failed
  // tries lock an account for 15 minutes). Administrator + HR by default;
  // any agency can switch it on for another role in Roles & Access. Read live
  // by public.unlock_staff_sign_in (20261218200000); every unlock is logged.
  "members.unlock_sign_in",
  // T664 (2026-12-22): deactivate / reactivate a staff account (a leaver's
  // sign-in is revoked on the server; records are kept). Administrator + HR
  // by default, switchable per role in Roles & Access. Read live by
  // public.deactivate_staff / reactivate_staff (20261222060000), which also
  // refuse yourself, the last administrator, and HR acting on an
  // administrator; every change is logged.
  "members.deactivate",
  // Time exception system (2026-12-18, Paycor study build #1/#2): work the
  // time exception queue — see the critical / non-critical exceptions for
  // the houses in the holder's scope (house assignment scope, the roster's
  // rule), acknowledge one with a note, and see each employee's timecard
  // score. The seats that already review timecards hold it by default
  // (administrator, HR, PM, HM); grantable to / revocable from any one staff
  // member by an administrator (Manage access; set_pipeline_permission_grant,
  // logged). Read live by public.list_time_exceptions /
  // acknowledge_time_exception (private.has_time_exception_capability,
  // 20261218213000). Adds no payroll power (D64): deciding a missed-punch
  // report and approving timecards stay on hub.review_timecards.
  "timeclock.manage_exceptions",
  // T455 (2026-12-19): move an Individual to another house — chart, MAR,
  // consents, documents and open items follow them; the old house loses
  // access at once; capacity is checked; every move is Activity-logged with
  // actor, from, to and reason. Administrator + PM by default; grantable to /
  // revocable from any one staff member by an administrator (Manage access;
  // set_pipeline_permission_grant, logged). Read live by
  // public.transfer_individual (private.can_transfer_individual,
  // 20261219200000).
  "individuals.transfer",
  // T456 (2026-12-19): discharge an Individual (they leave the active lists
  // and house counts; their house seat frees; MAR, notes and other care
  // records stop; the chart is kept read-only for audit) and re-admit them
  // to a house with room. Administrator + PM by default; grantable to /
  // revocable from any one staff member by an administrator (Manage access;
  // set_pipeline_permission_grant, logged). Read live by
  // public.discharge_individual / public.readmit_individual
  // (private.can_discharge_individual, 20261219230000).
  "individuals.discharge",
] as const;

export type PermissionKey = (typeof PERMISSION_KEYS)[number];
export type PermissionMap = Record<PermissionKey, boolean>;
export type RoleScope = "agency" | "program" | "site" | "assigned";
export type RoleKey =
  | "administrator"
  | "house_manager"
  | "program_manager"
  | "dsp"
  | "nurse"
  | "hr"
  | "auditor";

export interface RoleTemplate {
  key: RoleKey;
  name: string;
  shortCode: string;
  description: string;
  defaultScope: RoleScope;
  capability: AppRole;
  permissions: PermissionMap;
}

export interface AgencyRole extends RoleTemplate {
  agencyId: string;
}

function pack(enabled: PermissionKey[]): PermissionMap {
  return Object.fromEntries(
    PERMISSION_KEYS.map((key) => [key, enabled.includes(key)]),
  ) as PermissionMap;
}

const ALL = [...PERMISSION_KEYS];

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: "administrator",
    name: "Agency administrator",
    shortCode: "ADMIN",
    description: "Creates the agency workspace, assigns roles, and manages agency operations. Certificate management is a separate permission.",
    defaultScope: "agency",
    capability: "administrator",
    // LIFEPATH-P4 (certificates): certificates.manage is NOT in the
    // administrator default set — it is grantable explicitly via Roles & access.
    // T425 / D58: hr.reveal_cover_sheet_values is likewise not an
    // administrator default — the ruling gives it to the HR seat by default;
    // an administrator can switch it on for any role or grant it per person
    // (themselves included), and every grant and reveal is logged.
    permissions: pack(
      ALL.filter((key) => key !== "certificates.manage" && key !== "hr.reveal_cover_sheet_values"),
    ),
  },
  {
    key: "house_manager",
    name: "House manager",
    shortCode: "HM",
    description: "Runs one home, creates plans for PM approval, and signs acknowledgments for that site.",
    defaultScope: "site",
    capability: "manager",
    permissions: pack([
      "hr.view_staff",
      "individuals.view",
      "documents.view",
      "documents.upload",
      "requirements.complete",
      "acknowledgments.manage",
      "acknowledgments.sign_own",
      "clinical.view",
      "audit.read",
      // CORRECTIVE-ACTIONS (simulation batch 7): the house manager owns
      // QA follow-up at their home — they must be able to start and
      // resolve corrective actions, not just view them.
      "correctiveActions.manage",
      // LIFE-EVENTS: record/edit/void timeline entries for their home.
      "lifeEvents.record",
      "mileage.manage",
      "recognition.review_dsp",
      "recognition.view_winners",
      // QA-AUDIT (2026-09-14): dispute findings with photo evidence.
      "qa.dispute",
      // DELEGATION: view templates + sign own site's acknowledgments.
      "delegation.templates.view",
      "delegation.acknowledge",
      // D41: training-hours waiver records (D55: nothing requires one).
      "training.waive_hours",
      // T269: assign catalog courses; record attendance at sessions they led
      // (an HM-led course's hours count as hours with the House Manager).
      "training.assign_courses",
      "training.record_attendance",
      // HR-EMPLOYEE-HUB: hub access plus the scheduling/timecard/time-off
      // duties a house manager owns for their home.
      "hub.access",
      "hub.manage_schedule",
      "hub.review_timecards",
      "hub.approve_time_off",
      "hub.view_team",
      // Time exception system (2026-12-18): the exception queue for their
      // home(s) — the seat that already reviews the home's timecards.
      "timeclock.manage_exceptions",
      // HR-STAFFING (2026-09-16): recurring staffing patterns for their home.
      "hub.manage_staffing",
      // MESSAGING: staff-to-staff internal messaging.
      "messages.use",
      // THERAP-CORE-GAPS-1: event reports, behavior supports, health tracking.
      // GER APPROVAL (founder rule 2026-09-25; audit C5): a house manager
      // writes and follows up on event reports, but a program manager or
      // higher reviews and approves them. No ger.review here.
      "ger.create",
      "ger.resolve",
      "behavior.record",
      "behavior.plan",
      "health.record",
      // D62: Intake drafts and activation (grantable; see PERMISSION_KEYS).
      "intake.save_draft",
      "intake.activate",
    ]),
  },
  {
    key: "program_manager",
    name: "Program Manager",
    shortCode: "PM",
    description:
      "Program-level oversight across homes: creates and approves ISPs/PCSPs, uploads and signs plans, and reviews delegation training.",
    defaultScope: "program",
    capability: "manager",
    permissions: pack([
      "individuals.view",
      // T455: the program manager places people across the homes they oversee.
      "individuals.transfer",
      // T456: and discharges / re-admits them.
      "individuals.discharge",
      "documents.view",
      "documents.upload",
      // PCSP-EXTRACTION: review/approve AI-extracted items.
      "documents.review",
      // ISP WORKFLOW P1: the PM owns the PCSP → ISP Data pipeline by default.
      "isp.configure",
      // T269: assign catalog courses; record attendance at sessions they led.
      "training.assign_courses",
      "training.record_attendance",
      "requirements.approve",
      "requirements.complete",
      "acknowledgments.manage",
      "acknowledgments.sign_own",
      "clinical.view",
      "audit.read",
      "audit.export",
      // LIFE-EVENTS: record/edit/void timeline entries across their homes.
      "lifeEvents.record",
      "sites.create",
      "correctiveActions.manage",
      "mileage.manage",
      "recognition.view_winners",
      "recognition.manage",
      // QA-AUDIT (2026-09-14): schedule audits + dispute findings with evidence.
      "qa.dispute",
      "qa.schedule",
      // DELEGATION: full delegation workflow (activate/assign/review/approve).
      "delegation.templates.view",
      "delegation.activate",
      "delegation.assign",
      "delegation.training.review",
      "delegation.training.approve",
      "delegation.acknowledge",
      // HR-EMPLOYEE-HUB: hub management (scheduling, timecard approval,
      // time-off, team view, HR documents). D64 (2026-12-17): the PM keeps
      // timecard approval and the Payroll tab's view (hub.approve_payroll:
      // pay periods and who approved each timecard). Creating, locking,
      // reopening and exporting pay periods (payroll.*) and pay settings /
      // pay rates (hub.manage_pay_settings) are HR + administrator by
      // default; an administrator grants any of them to a trusted PM in
      // Manage access, or switches them on for the role.
      "hub.access",
      "hub.manage_schedule",
      "hub.review_timecards",
      "hub.approve_time_off",
      "hub.view_team",
      "hub.approve_payroll",
      "hub.manage_documents",
      // Time exception system (2026-12-18): the exception queue for the
      // houses the PM oversees (agency-wide, the roster's rule). Time, not
      // money: D64's payroll powers are unchanged.
      "timeclock.manage_exceptions",
      // HR-STAFFING (2026-09-16): recurring staffing patterns agency-wide.
      "hub.manage_staffing",
      // MESSAGING: staff-to-staff internal messaging.
      "messages.use",
      // THERAP-CORE-GAPS-1: event reports, behavior supports, health tracking.
      "ger.create",
      "ger.review",
      "ger.resolve",
      "behavior.record",
      "behavior.plan",
      "health.record",
      // D62: Intake drafts and activation (grantable; see PERMISSION_KEYS).
      "intake.save_draft",
      "intake.activate",
    ]),
  },
  {
    key: "dsp",
    name: "Direct support professional",
    shortCode: "DSP",
    description: "Sees assigned individuals, completes assigned work, and signs their own acknowledgments.",
    defaultScope: "assigned",
    capability: "dsp",
    permissions: pack([
      "individuals.view",
      "documents.view",
      "requirements.complete",
      "acknowledgments.sign_own",
      "clinical.view",
      "mileage.manage",
      "recognition.rate_hm",
      "recognition.view_winners",
      // DELEGATION: view templates + sign own acknowledgments.
      "delegation.templates.view",
      "delegation.acknowledge",
      // HR-EMPLOYEE-HUB: every employee opens their own hub.
      "hub.access",
      // MESSAGING: staff-to-staff internal messaging.
      "messages.use",
      // THERAP-CORE-GAPS-1: DSPs file event reports and record behavior
      // and health data for the people they support.
      "ger.create",
      "behavior.record",
      "health.record",
    ]),
  },
  {
    key: "nurse",
    name: "Nurse",
    shortCode: "RN",
    description: "Creates and approves clinical plans, uploads ISPs, and signs acknowledgments.",
    defaultScope: "site",
    capability: "nurse",
    permissions: pack([
      "individuals.view",
      "documents.view",
      "documents.upload",
      // PCSP-EXTRACTION: review/approve AI-extracted items.
      "documents.review",
      "requirements.approve",
      "requirements.complete",
      "acknowledgments.sign_own",
      "clinical.view",
      "audit.read",
      // LIFE-EVENTS: record/edit/void timeline entries for their Individuals.
      "lifeEvents.record",
      // D41: training-hours waiver records (D55: nothing requires one).
      "training.waive_hours",
      // T269: record attendance at in-person courses the RN led.
      "training.record_attendance",
      "mileage.manage",
      "recognition.view_winners",
      // DELEGATION: assign to individuals + review/approve training + sign own.
      "delegation.templates.view",
      "delegation.assign",
      "delegation.training.review",
      "delegation.training.approve",
      "delegation.acknowledge",
      // HR-EMPLOYEE-HUB: every employee opens their own hub.
      "hub.access",
      // MESSAGING: staff-to-staff internal messaging.
      "messages.use",
      // THERAP-CORE-GAPS-1: nurses review event reports, own behavior plans
      // and health tracking for their sites.
      "ger.create",
      "ger.review",
      "ger.resolve",
      "behavior.record",
      "behavior.plan",
      "health.record",
      // D62: Intake drafts and activation (grantable; see PERMISSION_KEYS).
      "intake.save_draft",
      "intake.activate",
    ]),
  },
  {
    key: "hr",
    name: "Human resources",
    shortCode: "HR",
    description: "Staff accounts and employment records only. Sees the agency score, not individual care files.",
    defaultScope: "agency",
    capability: "hr",
    // LIFEPATH-P4 (certificates): certificates.manage granted to HR by default.
    // HR-ROLES (2026-09-13): members.assign_roles lets HR assign staff roles.
    // roles.manage (edit the role templates themselves) stays administrator-only.
    permissions: pack([
      "members.invite",
      "members.assign_roles",
      "members.reset_password",
      // T495: HR clears sign-in lockouts with the administrator.
      "members.unlock_sign_in",
      // T664: HR turns a leaver's sign-in off (never an administrator's).
      "members.deactivate",
      "hr.view_staff",
      "certificates.manage",
      // T269: HR owns the training course catalog with the administrator,
      // and assigns courses to staff.
      "training.manage_courses",
      "training.assign_courses",
      // T425 / D58: HR reveals a cover sheet's full protected values
      // (vendor disputes, form corrections). Logged per reveal.
      "hr.reveal_cover_sheet_values",
      "mileage.manage",
      "recognition.view_winners",
      // DELEGATION: view templates only.
      "delegation.templates.view",
      // HR-EMPLOYEE-HUB: every employee opens their own hub.
      "hub.access",
      // HR HUB OWNERSHIP (founder decision, Joshua 2026-10-31; wave 6
      // item 9): HR owns payroll/time like Paycor — Payroll, Timecards
      // and Attendance are HR's tabs. These keys are in the canonical
      // template for new agencies; hasHubTeamPermission ALSO accepts
      // the HR role directly so existing agencies, whose stored
      // templates predate this grant, get the tabs without a template
      // flip.
      "hub.view_team",
      "hub.review_timecards",
      "hub.approve_payroll",
      // Founder decision 2026-12-02: HR sets shift schedules, decides time
      // off, and keeps the HR documents.
      "hub.manage_schedule",
      "hub.approve_time_off",
      "hub.manage_documents",
      // HR-STAFFING (2026-09-16): recurring staffing patterns agency-wide.
      "hub.manage_staffing",
      // HR-PHASE2 (2026-09-16): accrual policies + overtime rules.
      "hub.manage_pay_settings",
      // D64: HR owns the payroll cycle — create, lock, reopen (with a
      // logged reason) and export pay periods.
      "payroll.create_period",
      "payroll.lock_period",
      "payroll.reopen_period",
      "payroll.export",
      // D64 ripple: HR owns the time-clock credentials and the per-home
      // phone clock-in switch.
      "timeclock.manage_kiosk_credentials",
      "timeclock.manage_remote_punch",
      // Time exception system (2026-12-18): HR owns time like Paycor — the
      // exception queue agency-wide.
      "timeclock.manage_exceptions",
      // MESSAGING: HR is an operational staff role for internal messaging
      // (messaging is staff communication, not a care-record surface).
      "messages.use",
      // PAYROLL-INTEGRITY (T110): the approving role reads the audit trail
      // of the work it owns — the workforce slice of the Activity log.
      "activity.read",
    ]),
  },
  {
    key: "auditor",
    name: "Auditor",
    shortCode: "AUD",
    // AUDITOR CONTRACT (founder decision, 2026-11-04, PR #252 review): the
    // auditor reads and exports everything and AUTHORS QA reviews — it
    // scores the reviewable items, signs and finalizes the review, and
    // decides disputes raised against its scores (qa.audit). It cannot
    // START a review (qa.schedule: administrator / program manager), and
    // it changes no other record. Every other key below is read-only.
    description:
      "Time-limited read and export access to every record. Scores, signs and finalizes QA reviews and decides disputes on them; cannot start a review, change any other record, or add staff.",
    defaultScope: "agency",
    capability: "auditor",
    permissions: pack([
      "individuals.view",
      "documents.view",
      "clinical.view",
      "audit.read",
      "audit.export",
      // QA-AUDIT (2026-09-14): conduct QA audits — system-verified items stay
      // locked; the auditor scores the rest and resolves disputes. The ONE
      // write key the auditor holds (see the AUDITOR CONTRACT above).
      "qa.audit",
      "recognition.view_winners",
      // DELEGATION: view templates only.
      "delegation.templates.view",
      // HR-EMPLOYEE-HUB: every employee opens their own hub.
      "hub.access",
    ]),
  },
];

export const ROLE_TEMPLATE_BY_KEY = Object.fromEntries(
  ROLE_TEMPLATES.map((row) => [row.key, row]),
) as Record<RoleKey, RoleTemplate>;

/** All role keys, in template order. */
export const ROLE_KEYS = ROLE_TEMPLATES.map((row) => row.key);

/** Roles whose grant must stay with privileged granters — never HR / line staff. */
export const PRIVILEGED_ROLE_KEYS = [
  "administrator",
] as const satisfies readonly RoleKey[];

/**
 * GRANT_RULES — the role-grant hierarchy as DATA.
 *
 * `"any"` marks operational roles: any caller may be evaluated for them and
 * the permission gates (members.invite / members.assign_roles) live in the
 * API layer. Explicit granter lists restrict privileged targets:
 *  - only `administrator` may grant `administrator`.
 *
 * This mirrors the Postgres backstop private.can_grant_role_key() in
 * 20260913191500_phase0_security.sql — keep both in sync.
 */
export const GRANT_RULES: Record<RoleKey, readonly RoleKey[] | "any"> = {
  administrator: ["administrator"],
  house_manager: "any",
  program_manager: "any",
  dsp: "any",
  nurse: "any",
  hr: "any",
  auditor: "any",
};

/** Role keys grantable through the operational (HR) path — everything not privileged. */
export const OPERATIONAL_ROLE_KEYS: readonly RoleKey[] = ROLE_KEYS.filter(
  (key) => GRANT_RULES[key] === "any",
);

export const PERMISSION_LABELS: Record<PermissionKey, string> = {
  "members.invite": "Add members",
  // HR-ROLES (2026-09-13): assigning roles to people is separate from editing
  // the role templates themselves (roles.manage).
  "members.assign_roles": "Assign roles to staff",
  "members.reset_password": "Reset staff passwords",
  "roles.manage": "Edit role access levels",
  "hr.view_staff": "View staff records",
  "individuals.view": "View individual records",
  "documents.view": "View plans and documents",
  "documents.upload": "Create and upload plans",
  // PCSP-EXTRACTION (2026-09-14): review/approve AI-extracted document items.
  "documents.review": "Review and approve extracted document items",
  // ISP WORKFLOW P1 (2026-12-07)
  "isp.configure": "Edit and publish ISP data built from a PCSP",
  "requirements.approve": "Approve requirements",
  "requirements.complete": "Record completions",
  "acknowledgments.manage": "Manage acknowledgment sheets",
  "acknowledgments.sign_own": "Sign own acknowledgments",
  "clinical.view": "View clinical / delegation records",
  "audit.read": "Open Audit center",
  "audit.export": "Export audit packets",
  "activity.read": "Read the Activity log (timecards, time clock, payroll, onboarding)",
  // QA-AUDIT (2026-09-14)
  "qa.audit": "Conduct QA audits (score items, finalize)",
  "qa.dispute": "Dispute QA findings with a picture or file as evidence",
  "qa.schedule": "Schedule QA audits for program sites",
  "sites.create": "Add program sites",
  // AUDIT-READINESS (corrective actions)
  "correctiveActions.manage": "Manage corrective actions",
  // LIFE-EVENTS
  "lifeEvents.record": "Record life events on Individual charts",
  // LIFEPATH-P4 (certificates)
  "certificates.manage": "Manage staff certificates",
  // LIFEPATH-P7 (mileage)
  "mileage.manage": "Log vehicle mileage",
  // RECOGNITION
  "recognition.rate_hm": "Rate assigned house managers",
  "recognition.review_dsp": "Review assigned DSPs",
  "recognition.view_winners": "See weekly winners",
  "recognition.manage": "Manage recognition scoring",
  // DELEGATION
  "delegation.templates.view": "View delegation templates",
  "delegation.templates.manage": "Manage delegation templates",
  "delegation.activate": "Activate delegation templates for sites",
  "delegation.assign": "Assign delegation to individuals",
  "delegation.training.review": "Review delegation training drafts",
  "delegation.training.approve": "Approve delegation training materials",
  "delegation.acknowledge": "Sign delegation acknowledgments",
  // HR-EMPLOYEE-HUB
  "hub.access": "Open Employee Hub",
  "hub.manage_schedule": "Create and publish staff schedules",
  "hub.review_timecards": "Review and correct staff timecards",
  "hub.approve_time_off": "Approve or deny time-off requests",
  "hub.view_team": "View team schedules and attendance",
  // D64: no longer writes pay periods — the payroll.* keys below do.
  "hub.approve_payroll": "Open the Payroll tab (pay periods and who approved each timecard)",
  "hub.manage_documents": "Manage HR documents",
  "hub.manage_staffing": "Configure recurring staffing patterns",
  // HR-PHASE2
  "hub.manage_pay_settings": "Edit pay settings and pay rates (overtime rules, leave accrual, per-site pay rates, employee numbers)",
  // KIOSK — granted per staff member by admins (see hr_staff_permission_grants),
  // never enabled by default in any role pack.
  "hub.remote_punch": "Clock in/out from a personal device",
  // MESSAGING — the auditor template never carries this key by design.
  "messages.use": "Use staff messaging",
  // THERAP-CORE-GAPS-1
  "ger.create": "Create and submit event reports",
  "ger.review": "Review event reports (approve or return)",
  "ger.resolve": "Work event report follow-up to resolution",
  // D69 (2026-12-18): behavior log removed; key kept for seed/RLS parity only,
  // hidden from the Roles & access editor (RETIRED_PERMISSION_KEYS).
  "behavior.record": "Record behavior data (retired — the behavior log was removed)",
  "behavior.plan": "Manage behavior support plans",
  "health.record": "Record health tracking entries",
  // D41
  "training.waive_hours": "Record or revoke a training-hours waiver (kept as history; nothing requires one)",
  // T269
  "training.manage_courses": "Manage the training course catalog (create, edit, publish, archive)",
  "training.assign_courses": "Assign catalog training courses to staff",
  "training.record_attendance": "Record attendance for an in-person or HM-led course they led",
  // T425 / D58
  "hr.reveal_cover_sheet_values": "Reveal a cover sheet's full SSN, date of birth and driver's license number (every reveal is logged; printouts stay masked)",
  // T454
  "members.manage_assignments": "Add or remove a staff member's extra houses and people (assignments; every change is logged)",
  // D64
  "payroll.create_period": "Create pay periods",
  "payroll.lock_period": "Lock pay periods",
  "payroll.reopen_period": "Reopen a locked or exported pay period (a reason is required and logged)",
  "payroll.export": "Export payroll (mark a period sent to payroll; reads pay rates and employee numbers for the file)",
  // D64 ripple
  "timeclock.manage_kiosk_credentials": "Pair house kiosks (generate, rotate and revoke kiosk tokens)",
  "timeclock.manage_remote_punch": "Turn phone clock-in (remote punch) on or off for each home",
  // D62
  "intake.save_draft": "Save, resume and discard Intake drafts (a draft is not an Individual yet)",
  "intake.activate": "Activate a completed intake as a live Individual",
  // T495
  "members.unlock_sign_in": "Unlock a staff member's sign-in after too many failed tries (every unlock is logged)",
  // T664
  "members.deactivate": "Deactivate or reactivate a staff account (turns sign-in off or on, keeps every record; each change is logged)",
  // Time exception system
  "timeclock.manage_exceptions": "Work the time exception queue (see exceptions for your houses, acknowledge them with a note; every acknowledgment is logged)",
  // T455
  "individuals.transfer": "Move an Individual to another house (their records go with them; every move is logged with a reason)",
  // T456
  "individuals.discharge": "Discharge an Individual and re-admit them later (the chart is kept read-only; every discharge is logged with a reason)",
};

/**
 * PERMISSION_REGISTRY — human-readable metadata for every permission, so UI
 * (RolesAccessPage) renders from the registry instead of hardcoded lists.
 * `defaultRoles` is derived from the role templates above.
 */
export interface PermissionRegistryEntry {
  key: PermissionKey;
  description: string;
  /** Role keys whose DEFAULT template enables this permission. */
  defaultRoles: RoleKey[];
}

export const PERMISSION_REGISTRY: Record<PermissionKey, PermissionRegistryEntry> =
  Object.fromEntries(
    PERMISSION_KEYS.map((key) => [
      key,
      {
        key,
        description: PERMISSION_LABELS[key],
        defaultRoles: ROLE_TEMPLATES.filter((row) => row.permissions[key]).map(
          (row) => row.key,
        ),
      },
    ]),
  ) as Record<PermissionKey, PermissionRegistryEntry>;

/**
 * TEMPLATE_LOCKED_PERMISSIONS — template permissions the Roles UI locks and
 * the API refuses to strip, so an agency can never lock itself out of
 * administering roles. Data, not scattered conditionals.
 */
export const TEMPLATE_LOCKED_PERMISSIONS: Record<RoleKey, readonly PermissionKey[]> = {
  administrator: ["members.assign_roles", "roles.manage"],
  house_manager: [],
  program_manager: [],
  dsp: [],
  nurse: [],
  hr: [],
  auditor: [],
};

export function isRoleKey(value: string): value is RoleKey {
  return value in ROLE_TEMPLATE_BY_KEY;
}

export function capabilityForRoleKey(roleKey: string): AppRole {
  return ROLE_TEMPLATE_BY_KEY[roleKey as RoleKey]?.capability ?? "dsp";
}

export function defaultPermissions(roleKey: string): PermissionMap {
  return { ...(ROLE_TEMPLATE_BY_KEY[roleKey as RoleKey]?.permissions ?? pack([])) };
}

export function hasPermission(
  session: { permissions?: Partial<PermissionMap>; role?: string },
  key: PermissionKey,
) {
  if (session.permissions && key in session.permissions) {
    return Boolean(session.permissions[key]);
  }
  if (session.role && isRoleKey(session.role)) {
    return ROLE_TEMPLATE_BY_KEY[session.role].permissions[key];
  }
  if (session.role === "manager") {
    return ROLE_TEMPLATE_BY_KEY.house_manager.permissions[key];
  }
  if (session.role === "administrator") {
    return ROLE_TEMPLATE_BY_KEY[session.role].permissions[key];
  }
  return ROLE_TEMPLATE_BY_KEY.dsp.permissions[key];
}

/** The Employee Hub team-management permissions (Attendance/Timecards/Payroll). */
export type HubTeamPermissionKey =
  | "hub.view_team"
  | "hub.review_timecards"
  | "hub.approve_payroll";

/**
 * Hub team-tool access (HR hub rule — founder decision, Joshua
 * 2026-10-31: "HR must have Payroll, Timecards, and Attendance in the
 * Employee Hub... use what other platforms do like Paycor"). HR is a
 * first-class owner of payroll/time, so the HR ROLE satisfies these
 * three gates directly — even when the agency's stored role template
 * still carries an explicit false from before the decision (stored
 * templates are only rewritten by an admin, and a template flip must
 * not be what stands between HR and payroll). Every other role goes
 * through the ordinary permission check, so a DSP gains nothing here.
 *
 * This is the gate PR #213 item 9 defines for the desktop hub; wave 7S
 * carries the same helper so the phone hub's HR doors (batch 103) use
 * the identical rule, and the two waves converge on one implementation.
 */
export function hasHubTeamPermission(
  session: {
    permissions?: Partial<PermissionMap>;
    role?: string;
    roleKey?: string;
  },
  key: HubTeamPermissionKey,
) {
  if (session.roleKey === "hr" || session.role === "hr") return true;
  return hasPermission(session, key);
}

/**
 * Who may grant which role — derived from GRANT_RULES.
 *
 * HR can grant operational roles (invite + assign), but the administrator
 * role can only be granted by someone who already
 * holds equivalent-or-higher standing — otherwise HR could silently promote
 * anyone (including themselves) to full administrator.
 *
 * Operational targets return true for any caller (including undefined): the
 * members.invite / members.assign_roles permission gates are enforced in the
 * API layer, not here. Unknown targets are rejected.
 */
export function canGrantRole(
  callerRoleKey: string | undefined,
  targetRoleKey: string,
): boolean {
  if (!isRoleKey(targetRoleKey)) return false;
  const rule = GRANT_RULES[targetRoleKey];
  if (rule === "any") return true;
  return callerRoleKey !== undefined && rule.includes(callerRoleKey as RoleKey);
}

/** Roles the caller may offer in invite/assign dropdowns, derived from GRANT_RULES. */
export function grantableRoleTemplates(
  callerRoleKey: string | undefined,
): RoleTemplate[] {
  return ROLE_TEMPLATES.filter((row) => canGrantRole(callerRoleKey, row.key));
}

/**
 * May this role assign operational (non-privileged) roles to staff?
 * HR's members.assign_roles path: operational targets are always grantable;
 * administrator is never in reach through this function.
 */
export function canAssignOperationalRole(
  granterRoleKey: string | undefined,
  targetRoleKey: string,
): boolean {
  return (
    isRoleKey(targetRoleKey) &&
    GRANT_RULES[targetRoleKey] === "any" &&
    canGrantRole(granterRoleKey, targetRoleKey)
  );
}

/**
 * May this role edit role templates (the roles.manage permission)?
 * Derived from the default templates: only administrator holds it.
 * HR (members.assign_roles) may assign roles to people but may NOT
 * redefine templates.
 */
export function canEditRoleTemplates(roleKey: string | undefined): boolean {
  return (
    roleKey !== undefined &&
    isRoleKey(roleKey) &&
    ROLE_TEMPLATE_BY_KEY[roleKey].permissions["roles.manage"] === true
  );
}

/** Is this template permission locked against edits (UI checkbox + API guard)? */
export function isTemplatePermissionLocked(
  roleKey: string,
  key: PermissionKey,
): boolean {
  return (
    isRoleKey(roleKey) &&
    (TEMPLATE_LOCKED_PERMISSIONS[roleKey] as readonly string[]).includes(key)
  );
}

/**
 * Validates a role-template permission update against TEMPLATE_LOCKED_PERMISSIONS.
 * Returns the exact rejection message, or null when the update is allowed.
 * Callers throw the returned string unchanged.
 */
export function checkRoleTemplateUpdate(
  roleKey: string,
  permissions: PermissionMap,
): string | null {
  if (roleKey === "administrator") {
    if (!permissions["members.assign_roles"]) {
      return "The administrator role must keep role-assignment access.";
    }
    if (!permissions["roles.manage"]) {
      return "The administrator role must keep role-management access.";
    }
  }
  return null;
}

/**
 * Throws when any permission string is referenced anywhere but missing from
 * PERMISSION_KEYS — the no-drift guard used by tests.
 */
export function assertNoDrift(allKnownKeys: string[]): void {
  const known = new Set<string>(PERMISSION_KEYS);
  const missing = allKnownKeys.filter((key) => !known.has(key));
  if (missing.length > 0) {
    throw new Error(
      `Permission key drift: not declared in PERMISSION_KEYS: ${missing.join(", ")}`,
    );
  }
}


export const PLAN_SIGNER_ROLE_KEYS: RoleKey[] = [
  "house_manager",
  "program_manager",
];

export function canCreateSite(roleKey: string) {
  return Boolean(
    isRoleKey(roleKey) && ROLE_TEMPLATE_BY_KEY[roleKey].permissions["sites.create"],
  );
}

/**
 * D62 — may this person save / resume / discard an Intake draft, and may
 * they activate a completed intake as the live Individual? Capability
 * checks (role default or a per-person grant, both in session.permissions),
 * never role names. UI and client guards only: public.save_intake_draft /
 * discard_intake_draft and the individuals INSERT policy + activation
 * trigger (20261218180000) are the enforcement of record.
 */
export function canSaveIntakeDraft(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "intake.save_draft");
}
export function canActivateIntake(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "intake.activate");
}

/**
 * T455 — may this person move an Individual to another house? Capability
 * check (role default or a per-person grant, both in session.permissions),
 * never a role name. UI and client guard only: public.transfer_individual
 * (20261219200000) is the enforcement of record.
 */
export function canTransferIndividual(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "individuals.transfer");
}

/**
 * T456 — may this person discharge or re-admit an Individual? Capability
 * check (role default or a per-person grant), never a role name. UI and
 * client guard only: public.discharge_individual / public.readmit_individual
 * (20261219230000) are the enforcement of record.
 */
export function canDischargeIndividual(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "individuals.discharge");
}

export function canCreateIndividual(roleKey: string) {
  return (
    canCreateSite(roleKey) ||
    roleKey === "program_manager" ||
    roleKey === "house_manager" ||
    roleKey === "nurse"
  );
}

/**
 * Issue #80 — Structured ISP Data: ISP program config. DPM/PM and administrators
 * only: create/edit ISP programs, tasks, and scoring methods; approve programs.
 * (DPM was merged into the PM role.)
 */
export function canConfigureIspTasks(roleKey: string) {
  return ["administrator", "program_manager"].includes(roleKey);
}

/**
 * ISP workflow P1 — edit and publish the ISP Data configuration built from a
 * PCSP. A capability check, not a role check: the isp.configure permission
 * (PM / administrator by role default, or a per-person grant from Manage
 * access), plus the Issue #80 configuring roles.
 */
export function canConfigureIspData(session: {
  roleKey: string;
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return canConfigureIspTasks(session.roleKey) || hasPermission(session, "isp.configure");
}

/**
 * D41 — who may waive (and revoke a waiver of) a staff member's in-ratio
 * training-hours shortfall. A capability check: House Manager and RN by
 * default, administrators through ALL; public.waive_training_hours() reads
 * the same key live with private.has_permission().
 */
export function canWaiveTrainingHours(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "training.waive_hours");
}

/**
 * T269 — the course catalog capabilities, each read live by its RPC
 * (public.save_training_course / set_training_course_status,
 * assign_training_course, record_training_course_completion).
 */
export function canManageTrainingCourses(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "training.manage_courses");
}
/**
 * T280 / D56 (founder ruling 2026-12-15): an attested course completion is
 * a compliance record. Only an HR or administrator SEAT may void one (the
 * seat is pinned — no grant opens it), and nobody voids their own
 * completion, HR and administrators included. Mirrors
 * public.void_training_course_completion + the completions guard trigger
 * (20261216130000), which are the enforcement of record.
 */
export const COURSE_COMPLETION_VOID_ROLE_KEYS: readonly string[] = ["administrator", "hr"];
export function canVoidTrainingCourseCompletion(
  session: { userId: string; roleKey?: string },
  completion: { userId: string },
) {
  if (completion.userId === session.userId) return false;
  return COURSE_COMPLETION_VOID_ROLE_KEYS.includes(session.roleKey ?? "");
}
export function canAssignTrainingCourses(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "training.assign_courses");
}
export function canRecordCourseAttendance(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "training.record_attendance");
}

/**
 * T425 / D58 — may this person reveal a cover sheet's protected values?
 * Role default (HR) or a per-person grant (both arrive in
 * session.permissions). UI only: public.cover_sheet_reveal() re-checks.
 */
export function canRevealCoverSheetValues(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "hr.reveal_cover_sheet_values");
}

/**
 * T454 — may this person add or end a staff member's house / person
 * assignments? Role default (administrator) or a per-person grant (both
 * arrive in session.permissions). UI only: the add / end / list RPCs
 * re-check private.can_manage_staff_assignments().
 */
export function canManageStaffAssignments(session: {
  permissions?: Partial<PermissionMap>;
  role?: string;
}) {
  return hasPermission(session, "members.manage_assignments");
}

/** Issue #80 — who may enter shift notes against an approved ISP program. */
export function canEnterShiftNotes(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "house_manager",
    "nurse",
    "dsp",
  ].includes(roleKey);
}

/**
 * Medication Orders — who may open the orders + reconciliation surfaces.
 *
 * Nurses, Program Managers, and administrators own
 * the workflow. House managers may view (and start a reconciliation) for their
 * homes. Auditors read everything, read-only. Direct support professionals are
 * deliberately excluded here — they continue to see only the MAR check-off.
 * Mirrors the medication_orders / medication_reconciliations RLS select policy.
 */
export function canViewMedicationOrders(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "nurse",
    "house_manager",
    "auditor",
  ].includes(roleKey);
}

/**
 * D61 (founder rule): does this seat hold the RN role? A member holds one
 * role per agency, so an RN is the nurse seat. Mirrors
 * private.holds_rn_role() in 20261219010000_d61_rn_medication_orders.sql.
 * A hard role rule, never a grantable permission: it does not read
 * session.permissions.
 */
export function holdsRnRole(roleKey: string) {
  return roleKey === "nurse";
}

/**
 * Who may create, edit, activate, discard, or discontinue medication
 * orders, and attach their prescription (script): the RN only (D61).
 * PM, HM, DSP and administrator seats are refused unless they hold the RN
 * role. Mirrors the RESTRICTIVE medication_orders RLS policies and the
 * medication_orders_d61_guard trigger.
 */
export function canManageMedicationOrders(roleKey: string) {
  return holdsRnRole(roleKey);
}

/**
 * Who may start a reconciliation + save its decisions. House managers may run
 * one for their homes; nurses / PMs / admins may too. Mirrors the
 * medication_reconciliations RLS write policy.
 */
export function canStartReconciliation(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "nurse",
    "house_manager",
  ].includes(roleKey);
}

/**
 * Who may sign off a reconciliation. A nurse sign-off is required; PMs and
 * administrators may also sign. House managers run the checklist but cannot
 * provide the clinical sign-off.
 */
export function canSignReconciliation(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "nurse",
  ].includes(roleKey);
}

/**
 * MESSAGING — role keys whose default templates carry `messages.use`.
 * Operational staff only; auditors are excluded by design (staff messaging
 * is internal communication, not a compliance record surface). The API gate
 * itself is the `messages.use` permission — this list is the DB/seed mirror
 * used for recipient eligibility and the SQL helper private.can_use_messaging().
 */
export const MESSAGING_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
  "nurse",
  "dsp",
  "hr",
];

/**
 * The messaging gate used by both API layers: the `messages.use` permission
 * AND not the auditor role. The role half is deliberate defense in depth —
 * even if an agency admin mistakenly grants the permission to the auditor
 * template, auditors stay out of staff messaging (the SQL helper
 * private.can_use_messaging() mirrors this exactly).
 */
export function canUseMessaging(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return session.roleKey !== "auditor" && hasPermission(session, "messages.use");
}

/** Program managers use the Staff directory through their team-view access. */
export function canViewStaffAsProgramManager(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return session.roleKey === "program_manager" && hasPermission(session, "hub.view_team");
}

/**
 * AUDITOR-NAV (wave 7U, sim batches 159/172): the auditor's READ path.
 * The founder's rule is that auditors see everything read-only (the only
 * designed exceptions are Internal Messaging and Time-Off). Several read
 * surfaces are gated on write-ish keys the auditor template deliberately
 * never holds — hr.view_staff, certificates.manage, requirements.approve,
 * and clinical.view (absent from the stored auditor template, which carries
 * isp.view instead) — so keying those surfaces on the write keys alone made
 * whole pages unreachable for a read-only role. This predicate is the single
 * place the read path is granted: the auditor role holding its audit.read
 * key. It never widens any other role, and it grants no write power: every
 * write control on the surfaces it opens stays keyed on its own write key.
 */
export function canReadAsAuditor(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return session.roleKey === "auditor" && hasPermission(session, "audit.read");
}

/**
 * TRAINING-ROSTER (simulation batches 195/196/197): who may read the Training
 * roster and open another staffer's training profile. Every hr.view_staff
 * holder, plus the program manager: an agency-wide role whose template does
 * not carry hr.view_staff (and should not — that key also unlocks staff
 * records and the assign/waive controls). Read only: every write on the page
 * stays keyed on hr.view_staff. The auditor's read path (canReadAsAuditor)
 * opens it read-only too. House managers reach the roster through the
 * training-oversight rule (canOverseeTraining). Which rows a viewer gets is
 * decided by trainingRosterEntries; a DSP holds neither key and keeps
 * own-record only.
 */
export function canViewTrainingRoster(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return (
    hasPermission(session, "hr.view_staff") ||
    session.roleKey === "program_manager" ||
    // AUDITOR-NAV (wave 7U): the auditor reads the roster read-only.
    canReadAsAuditor(session)
  );
}

/**
 * Who may read a colleague's certificates: certificates.manage, hr.view_staff,
 * or the auditor's read path. Narrower than canViewTrainingRoster: a program
 * manager or nurse reads training records but not certificates. Everyone reads
 * their own (H-19).
 */
export function canReadStaffCertificates(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return (
    hasPermission(session, "certificates.manage") ||
    hasPermission(session, "hr.view_staff") ||
    canReadAsAuditor(session)
  );
}

/** Issue #80 — who may read shift notes (entry visibility is the approve gate). */
export function canSeeShiftNotes(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "house_manager",
    "nurse",
    "dsp",
    "auditor",
  ].includes(roleKey);
}

/**
 * LIFE EVENTS — role keys that may add, edit, and void timeline entries on
 * an Individual's chart. Viewing is NOT gated by this list: anyone who can
 * read the Individual (DSPs on their Individuals, auditors read-only) sees
 * the timeline, because life events are part of the person's record. HR is
 * excluded entirely — the HR role carries no `individuals.view`, so HR has
 * no chart access path. This list is the DB/seed mirror used by
 * private.can_record_life_event() in
 * supabase/migrations/20261027190000_life_events.sql.
 */
export const LIFE_EVENT_EDITOR_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
  "nurse",
];

/**
 * The life-event write gate used by both API layers: an editor role AND
 * the `lifeEvents.record` permission. Both must agree — the role half is
 * defense in depth so a mistaken template grant cannot turn a DSP or an
 * auditor into a timeline editor (the SQL helper mirrors this exactly).
 */
export function canRecordLifeEvents(session: {
  roleKey: string;
  role?: string;
  permissions?: Partial<PermissionMap>;
}): boolean {
  return (
    (LIFE_EVENT_EDITOR_ROLE_KEYS as readonly string[]).includes(
      session.roleKey,
    ) && hasPermission(session, "lifeEvents.record")
  );
}

/**
 * HOUSE CARD — the per-home petty cash ledger. Role lists (no new
 * permission key, mirroring the menu-records approach so the
 * program_manager template trap does not apply): DSPs and house managers
 * record for their own home; program managers and administrators reach
 * every home in the agency; house managers, PMs, and administrators sign
 * months closed. Auditors read only.
 * Nurses are deliberately absent from every list — the house card is not
 * their workflow, so the site tab stays hidden for them. Site scoping
 * itself is enforced by the API layers (canAccessSite locally,
 * private.can_read_site in the database); these lists are mirrored by
 * the RLS policies in supabase/migrations/20261029130000_house_card.sql.
 */
export const HOUSE_CARD_VIEWER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
  "dsp",
  "auditor",
];

export const HOUSE_CARD_RECORDER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
  "dsp",
];

export const HOUSE_CARD_CLOSER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
];

/** House card — who may open the ledger (view + print). */
export function canViewHouseCard(roleKey: string) {
  return (HOUSE_CARD_VIEWER_ROLE_KEYS as readonly string[]).includes(roleKey);
}

/** House card — who may record entries and void/replace them. */
export function canRecordHouseCard(roleKey: string) {
  return (HOUSE_CARD_RECORDER_ROLE_KEYS as readonly string[]).includes(
    roleKey,
  );
}

/** House card — who may sign a month closed. */
export function canCloseHouseCardMonth(roleKey: string) {
  return (HOUSE_CARD_CLOSER_ROLE_KEYS as readonly string[]).includes(roleKey);
}

/**
 * PERSONAL SPENDING — one Individual's own money, on their chart. Role
 * lists (no new permission key, the same menu-records approach as the
 * house card): DSPs and house managers record for the Individuals at
 * their own site; program managers and administrators reach the whole
 * agency; house managers, PMs, and administrators sign months closed
 * (with the Individual's own sign-off recorded alongside). Auditors
 * read only. Nurses are deliberately absent
 * from every list — an Individual's money is not their workflow, so the
 * chart section stays hidden for them. Person scoping itself is
 * enforced by the API layers (canReadIndividual locally,
 * private.can_read_individual in the database); these lists are
 * mirrored by the RLS policies in
 * supabase/migrations/20261029130100_personal_spending.sql.
 */
export const PERSONAL_SPENDING_VIEWER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
  "dsp",
  "auditor",
];

export const PERSONAL_SPENDING_RECORDER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
  "dsp",
];

export const PERSONAL_SPENDING_CLOSER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "house_manager",
];

/** Personal spending — who may open the ledger (view + print). */
export function canViewPersonalSpending(roleKey: string) {
  return (PERSONAL_SPENDING_VIEWER_ROLE_KEYS as readonly string[]).includes(
    roleKey,
  );
}

/** Personal spending — who may record entries and void/replace them. */
export function canRecordPersonalSpending(roleKey: string) {
  return (PERSONAL_SPENDING_RECORDER_ROLE_KEYS as readonly string[]).includes(
    roleKey,
  );
}

/**
 * Personal spending — who may void an entry (wave 6, item 3; simulation
 * batches 37/38: a DSP could void ledger entries recorded by the admin
 * and by a house manager). Month-closers may void any entry in the
 * ledger; anyone else who can record may void ONLY their own entry —
 * that is the shipped mobile "Undo right after recording" path, and it
 * must never extend to other people's entries.
 *
 * On a signed month the own-entry path ends (founder decision 2026-11-04):
 * only month-closers may void there. Matches the database guard
 * (20261104130000) and both APIs.
 */
export function canVoidPersonalSpendingEntry(
  session: { roleKey: string; userId: string },
  entry: { recordedBy: string },
  monthClosed: boolean,
) {
  if (canClosePersonalSpendingMonth(session.roleKey)) return true;
  return !monthClosed && entry.recordedBy === session.userId;
}

/** Personal spending — who may sign a month closed. */
export function canClosePersonalSpendingMonth(roleKey: string) {
  return (PERSONAL_SPENDING_CLOSER_ROLE_KEYS as readonly string[]).includes(
    roleKey,
  );
}

/**
 * Personal spending — may this person record an entry dated inside a month
 * with this closed state? A signed month stays open to month-closers, who
 * may record and void there (founder decision 2026-11-04); it is read-only
 * for everyone else. The form gate, both APIs, and the database guard
 * (20261104130000) all follow this one rule.
 */
export function canOfferPersonalSpendingEntryForm(
  roleKey: string,
  monthClosed: boolean,
) {
  if (!canRecordPersonalSpending(roleKey)) return false;
  return !monthClosed || canClosePersonalSpendingMonth(roleKey);
}

/**
 * New hire binder templates are agency configuration (wave 3, retest):
 * administrators and program managers only. HR runs the binder board
 * (issuing, the chase list, contacts) from the templates set here.
 * Matches the hr_binder_templates write policy (20261104110000).
 */
export const BINDER_TEMPLATE_EDITOR_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
];

export function canEditBinderTemplates(roleKey: string | undefined) {
  return (BINDER_TEMPLATE_EDITOR_ROLE_KEYS as readonly string[]).includes(
    roleKey ?? "",
  );
}

/**
 * Who may VIEW the binder templates (read-only) from the Binder Board:
 * the editors, plus HR — HR works every binder the templates produce
 * and needs to see what a complete binder requires, but template
 * editing stays administrator/PM (the hr_binder_templates write policy,
 * 20261104110000; reads are open to agency members at the DB layer).
 * Wave 4D (retest batches 299–302): HR previously got no Templates
 * control at all, so read-only viewing was impossible. Auditors keep
 * the board-only view — no template access (retest batch 303).
 */
export const BINDER_TEMPLATE_VIEWER_ROLE_KEYS: RoleKey[] = [
  "administrator",
  "program_manager",
  "hr",
];

export function canViewBinderTemplates(roleKey: string | undefined) {
  return (BINDER_TEMPLATE_VIEWER_ROLE_KEYS as readonly string[]).includes(
    roleKey ?? "",
  );
}

/** Menu records — who may record what an Individual ate (daily-care staff). */
export function canEnterMenuEntries(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "house_manager",
    "nurse",
    "dsp",
  ].includes(roleKey);
}

/** Menu records — who may read them. Auditors see everything, enter nothing. */
export function canSeeMenuEntries(roleKey: string) {
  return [
    "administrator",
    "program_manager",
    "house_manager",
    "nurse",
    "dsp",
    "auditor",
  ].includes(roleKey);
}
