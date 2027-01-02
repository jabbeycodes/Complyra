import type { AgencyIdentity } from "./agencyIdentity";
import type { Category, Status } from "../domain";
import { centralTodayIso } from "./menuRecords";

export type AppRole =
  | "administrator"
  | "manager"
  | "dsp"
  | "nurse"
  | "hr"
  | "auditor";

export type DocumentKind =
  | "pcsp"
  | "isp"
  | "policy"
  | "consultation"
  | "doctor_notes"
  | "physician_orders"
  | "other";
export type ReviewStatus = "pending_review" | "active" | "archived";
export type PacketStatus = "open" | "archived";

export type AgencyProvisionedBy = "self" | "platform";
export type AgencyStatus = "pending" | "active" | "rejected" | "suspended";
/** Customers, or the public demo and Complyrer's own agency, which are not. */
export type AgencyKind = "customer" | "demo" | "internal";

export interface Agency extends Partial<AgencyIdentity> {
  id: string;
  name: string;
  agencyCode: string;
  stateCode: string;
  provisionedBy?: AgencyProvisionedBy;
  status: AgencyStatus;
  monthlyDue?: import("./monthlyChecks").MonthlyDueSettings;
  logoPath?: string | null;
  idleTimeoutMinutes?: number | null;
  createdAt?: string;
}

export interface Program {
  id: string;
  agencyId: string;
  name: string;
}

export type SiteServiceType = "ISL" | "GH" | "SL" | "DH" | "CN" | "ISD";

export interface SiteRecord {
  id: string;
  agencyId: string;
  programId: string;
  name: string;
  address: string;
  serviceType?: SiteServiceType;
  staffed24h?: boolean;
  overnightSleepStaff?: boolean;
  wellWater?: boolean;
  lastWaterTestOn?: string;
  sitePhone?: string;
  contactName?: string;
  contactPhone?: string;
  city?: string;
  county?: string;
  zip?: string;
  /** House phone clock: staff whose home this is may clock in from their phone. Missing = on. */
  phoneClockEnabled?: boolean;
  /* D71 house pin (GPS clock-in lock). Missing latitude = no pin. */
  latitude?: number | null;
  longitude?: number | null;
  /** Meters; missing = 150. */
  geofenceRadiusM?: number;
  /** Per-house GPS lock switch; missing = on (applies once a pin is set). */
  gpsRequired?: boolean;
  pinSource?: "geocoded" | "device" | "manual" | null;
  pinSetAt?: string | null;
}

export interface Profile {
  id: string;
  fullName: string;
  email: string;
  jobTitle: string;
  username: string;
  homeAgencyId: string;
  mustChangePassword: boolean;
  platformAdmin?: boolean;
  /** First day with the agency. CPI and PBS are due this many days later. */
  hiredOn?: string | null;
  /**
   * The staff member's supervisor (profiles.supervisor_id, set at
   * employee activation). A program manager's dashboard groups the house
   * managers they supervise.
   */
  supervisorId?: string | null;
  /** Set when the person deleted their account (Apple 5.1.1(v)). */
  deletedAt?: string | null;
  /** T664: set while the account is deactivated (sign-in off, records kept). */
  deactivatedAt?: string | null;
}

export interface Membership {
  id: string;
  agencyId: string;
  userId: string;
  role: AppRole;
  roleKey: string;
  siteId: string | null;
  expiresOn: string | null;
}

export interface IndividualRecord {
  id: string;
  agencyId: string;
  siteId: string;
  fullName: string;
  dateOfBirth: string;
  profile?: import("./planStack").IndividualProfile;
  /**
   * T456: "discharged" = archived (siteId is their last house; no seat; the
   * chart is read-only). Missing = active.
   */
  status?: "active" | "discharged";
}

export interface StaffAssignment {
  id: string;
  agencyId: string;
  userId: string;
  individualId: string | null;
  siteId: string | null;
  startsOn: string;
  endsOn: string | null;
}

/**
 * D68 — an assignment that was turned off (removed). Assignments are on/off:
 * the current list (StaffAssignment rows) holds only assignments that are on;
 * a removed one moves here. Mirrors public.staff_assignment_history. Who and
 * when is also in the Activity log.
 */
export interface StaffAssignmentHistoryRecord {
  id: string;
  agencyId: string;
  userId: string;
  individualId: string | null;
  siteId: string | null;
  removedAt: string;
  removedBy: string | null;
  reason: "removed" | "ended" | "account_deleted" | "migrated_ended" | "migrated_duplicate" | "discharged";
}

export interface DocumentRecord {
  id: string;
  agencyId: string;
  individualId: string;
  title: string;
  kind: DocumentKind;
}

export interface DocumentVersion {
  id: string;
  agencyId: string;
  documentId: string;
  versionLabel: string;
  status: ReviewStatus;
  storagePath: string | null;
  contentHash: string | null;
  pageCount: number;
  effectiveOn: string;
  expiresOn: string | null;
  createdBy: string | null;
  /** T572: upload time of this version (hosted rows carry created_at). */
  createdAt?: string | null;
}

export interface RequirementRecord {
  id: string;
  agencyId: string;
  documentVersionId: string | null;
  individualId: string | null;
  siteId: string;
  title: string;
  category: Category;
  ownerUserId: string | null;
  dueOn: string;
  frequency: string;
  sourcePage: number;
  status: Status;
  evidenceNote: string;
  completedAt?: string;
}

export interface PcspAcknowledgmentApproval {
  approvedBy: string | null;
  approvedAt: string;
}

export interface AcknowledgmentPacket {
  id: string;
  agencyId: string;
  individualId: string;
  documentVersionId: string;
  whatAcknowledging: string;
  startsOn: string;
  endsOn: string | null;
  status: PacketStatus;
}

export interface AcknowledgmentRow {
  id: string;
  agencyId: string;
  packetId: string;
  userId: string;
  staffName: string;
  addedManually: boolean;
  addReason: string | null;
  openedAt: string | null;
  signedAt: string | null;
  signatureName: string | null;
  signatureMark: string | null;
}

export interface AuditEvent {
  id: string;
  agencyId: string;
  actorId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  detail: string;
  createdAt: string;
  /** Structured context (hosted audit_events.metadata); optional locally. */
  metadata?: Record<string, unknown>;
}

export interface SessionUser {
  userId: string;
  email: string;
  username: string;
  fullName: string;
  jobTitle: string;
  role: AppRole;
  roleKey: string;
  agencyId: string;
  agencyName: string;
  agencyIdentity?: AgencyIdentity;
  agencyCode: string;
  siteId: string | null;
  mustChangePassword: boolean;
  expiresOn: string | null;
  permissions: Record<string, boolean>;
  platformAdmin: boolean;
  agencyStatus: AgencyStatus;
  agencyProvisionedBy?: AgencyProvisionedBy;
}

export interface LoginInput {
  agencyCode: string;
  username: string;
  password: string;
}

export interface InviteMemberInput {
  fullName: string;
  username: string;
  tempPassword: string;
  roleKey: string;
  jobTitle?: string;
  siteId?: string | null;
  expiresOn?: string | null;
}

export interface InviteMemberResult {
  username: string;
  agencyCode: string;
  fullName: string;
  role: AppRole;
}

export interface CreateAgencyInput {
  agencyIdentity?: Partial<AgencyIdentity>;
  name: string;
  stateCode: string;
  slug: string;
  adminFullName: string;
  adminUsername: string;
  adminTempPassword: string;
  provisionedBy?: AgencyProvisionedBy;
}

export interface CreateAgencyResult {
  agencyCode: string;
  username: string;
  fullName: string;
  status: AgencyStatus;
}

export interface PendingAgency {
  id: string;
  name: string;
  agencyCode: string;
  stateCode: string;
  provisionedBy: AgencyProvisionedBy;
  status: AgencyStatus;
  /** T646: how the reviewer reaches the applicant, when they gave it. */
  email?: string;
  phone?: string;
}

/** One row of the operator's agency list. */
export interface OperatorAgency extends PendingAgency {
  kind: AgencyKind;
  /** Null when the record has no date. */
  createdAt: string | null;
}

export interface PacketDetail {
  packet: AcknowledgmentPacket;
  individual: IndividualRecord;
  site: SiteRecord;
  version: DocumentVersion;
  document: DocumentRecord;
  rows: AcknowledgmentRow[];
}

export interface UploadDocumentInput {
  individualId: string;
  /** May be left out for a PCSP only; anything else must be named (T785). */
  title?: string;
  kind: DocumentKind;
  file: File;
  pageCount: number;
  effectiveOn: string;
  expiresOn?: string;
  requirementTitle?: string;
  category?: Category;
  ownerUserId?: string;
  dueOn?: string;
  frequency?: string;
  sourcePage?: number;
}

export const DEMO_PASSWORD = "Evergreen!demo1";

export const USERNAME_PATTERN = /^[a-z0-9.]{3,40}$/;

export const LOGIN_FAILED_MESSAGE =
  "That agency code, username, or password is not recognized.";

export const LOGIN_NO_MEMBERSHIP_MESSAGE =
  "This account is not a member of an agency.";

export const LOGIN_RETRY_MESSAGE =
  "We couldn’t sign you in because of a problem on our side. Please try again.";

export function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

export { normalizeAgencyCode } from "./agencyCode";

// ===== LIFEPATH-P2 TYPES (training engine) =====
/** Section numbers of the LifePath in-home training checklist (section 6 repeats per individual). */
export type TrainingSectionNumber = 1 | 2 | 3 | 4 | 5 | 6;
export type TrainingTopicScope = "agency" | "site";
/** "checklist" = the ~65 verbatim checklist topics; "supplemental" = A1-A6 sets from extraction notes. */
export type TrainingTopicSourceKind = "checklist" | "supplemental";
export interface TrainingTopic {
  /** Stable seed id, e.g. "chk-1-03", "chk-6-11", "gt-07", "law-04", "cor-02". */
  id: string;
  section: TrainingSectionNumber;
  /** Verbatim from the source document (checklist transcription or extraction notes). */
  title: string;
  /** True only for section 6 and per-individual supplemental sets (G-tube, acknowledgments). */
  perIndividual: boolean;
  scope: TrainingTopicScope;
  /** True for reusable sets like the G-tube competency template (per Joshua's build decision). */
  reusableTemplate: boolean;
  source: TrainingTopicSourceKind;
  /** Display set name, e.g. "In-home training checklist", "G-tube competency template". */
  setName: string;
  /**
   * Agency policy this item cites (e.g. "call_in"). The agency's own policy
   * number comes from its checklist template — never from code.
   */
  policyKey?: string;
  /**
   * Wording lines were signed under before templates were configurable. Lines
   * without a title snapshot keep reading this so their seals stay valid.
   */
  legacyTitle?: string;
}
export type TrainingRequirementSource = "checklist" | "plan_version" | "corrective" | "delegation";
export type TrainingRequirementStatus =
  | "pending"
  | "in_progress"
  | "complete"
  | "overdue"
  | "waived_na";
export type TrainingMethod = "shadowing" | "classroom" | "video" | "hands-on" | "reading";
export interface TrainingRequirement {
  id: string;
  agencyId: string;
  /** Staff member the requirement belongs to. */
  userId: string;
  topicId: string;
  /** Set only for section-6 / per-individual topics. */
  individualId: string | null;
  siteId: string | null;
  source: TrainingRequirementSource;
  planVersionId: string | null;
  delegationId: string | null;
  /** "overdue" is derived on read when dueOn passes; the rest are stored. */
  status: TrainingRequirementStatus;
  dueOn: string | null;
  createdAt: string;
  /**
   * The line's wording as the agency's checklist template rendered it when the
   * line was assigned (policy references included). Frozen so later template
   * edits never rewrite — or break the seal of — a line already assigned or
   * signed. Null on lines assigned before templates were configurable; those
   * read the built-in wording they were signed under.
   */
  titleSnapshot?: string | null;
  /** Agency checklist template version the line was assigned under (0 = built-in). */
  templateVersion?: number | null;
}
export interface TrainingSignoff {
  id: string;
  requirementId: string;
  /** Typed initials, NOT a checkmark. */
  initials: string;
  signedOn: string;
  /**
   * Sign-off version for the per-line e-initials flow. The first initialing
   * is version 1; every edit voids the previous version and bumps this, so
   * the line must be re-initialed (each version gets its own tamper-evident
   * signature event on field `line:<requirementId>:v<signoffVersion>`).
   */
  signoffVersion: number;
  /** N/A allowed; no blanks — every line must be initialed or N/A. */
  na: boolean;
  naReason: string | null;
  /** Display name of the trainer, resolved from the agency staff roster. */
  trainerName: string;
  /** Roster id of the trainer who delivered the training (never free text). */
  trainerUserId: string | null;
  /** Session user who recorded the sign-off. */
  signedByUserId: string | null;
  /** True when the staffer trained themselves (flagged for review). */
  selfTraining: boolean;
  method: TrainingMethod | null;
  hoursTotal: number;
  hoursWithHm: number;
  competencyText: string | null;
  observerName: string | null;
  observerSignature: string | null;
  evidenceRef: string | null;
  /** e.g. "annual" */
  renewalRule: string | null;
  nextDueOn: string | null;
  createdAt: string;
}
export interface TrainingCountersignature {
  id: string;
  agencyId: string;
  userId: string;
  siteId: string;
  staffSignatureName: string | null;
  staffSignatureMark: string | null;
  staffSignedAt: string | null;
  hmSignatureName: string | null;
  hmSignatureMark: string | null;
  hmSignedAt: string | null;
  /** Acknowledgment statement the staff member signed (frozen at signing). */
  acknowledgmentText?: string | null;
  /** Checklist template version in force when the staff member signed. */
  templateVersion?: number | null;
}
/** Full per-line sign-off payload for a training requirement line. */
export interface RequirementLineSignoffInput {
  initials: string;
  signedOn?: string;
  /** Agency staff roster id of the trainer (selected from a roster picker — never free text). */
  trainerUserId: string;
  method?: TrainingMethod;
  hoursTotal?: number;
  hoursWithHm?: number;
  competencyText?: string;
  observerName?: string;
  observerSignature?: string;
  evidenceRef?: string;
  renewalRule?: string;
  nextDueOn?: string;
}
/** Optional extra sign-off detail accepted by the legacy initialTrainingLine (backward compat). */
export interface LegacyLineSignoffInput {
  initials?: string;
  trainerName?: string;
  method?: TrainingMethod;
  hoursTotal?: number;
  hoursWithHm?: number;
  notes?: string;
}
export interface AssignTrainingInput {
  userId: string;
  siteId?: string | null;
  individualId?: string | null;
  source: TrainingRequirementSource;
  planVersionId?: string | null;
  delegationId?: string | null;
  /** Topic ids to generate; defaults to the full in-home checklist when source is "checklist". */
  topicIds?: string[];
  dueOn?: string | null;
}
/** A training line as screens, prints and seals read it (the hosted read leaves the rest behind). */
export type TrainingLine = Omit<
  TrainingRequirement,
  "agencyId" | "planVersionId" | "delegationId" | "createdAt" | "templateVersion"
>;
export interface TrainingRequirementView extends TrainingLine {
  topicTitle: string;
  section: TrainingSectionNumber;
  perIndividual: boolean;
  individualName: string | null;
  signoff: TrainingSignoff | null;
  resolvedStatus: TrainingRequirementStatus;
}
/** Correction flow: a privileged role deletes the HM countersignature (with a
 *  written reason) to unlock a signed sheet so bad lines can be fixed. */
export interface RequestTrainingCorrectionInput {
  countersignatureId: string;
  reason: string;
}
export interface StaffTrainingProfile {
  userId: string;
  fullName: string;
  siteNames: string[];
  individualNames: { id: string; fullName: string }[];
  requirements: TrainingRequirementView[];
  countersignatures: TrainingCountersignature[];
  hoursTotal: number;
  hoursWithHm: number;
  counts: { required: number; complete: number; pending: number; overdue: number; waived: number };
  clearedForInRatio: boolean;
  gateReasons: string[];
  /** Extension point for Phase 4 (certificate tracking). */
  certificates: never[];
  /** Logged training sessions (dates, duration, trainer, type). */
  sessions?: TrainingSession[];
  /** House-manager returns for correction (open and resolved). */
  returns?: TrainingSheetReturn[];
  /** Frozen, approved copies of each signed sheet (audit evidence). */
  records?: TrainingSheetRecord[];
  /**
   * In-home checklists this staff member has on Individuals' charts — the
   * very training_checklists rows the chart's "Assigned staff" card shows
   * and signs, read at profile time (never copied into the engine tables).
   * Shown on the profile and its site sheets; they do NOT feed the in-ratio
   * clearance gate, which stays on the engine records exactly as
   * private.med_admin_cleared evaluates them server-side.
   */
  chartChecklists?: ChartTrainingChecklistView[];
  /**
   * T269: catalog course completions (standing and voided). Standing ones
   * add their hours to hoursTotal / hoursWithHm — the same hours the gate
   * and private.training_hours_of() count.
   */
  courseCompletions?: TrainingCourseCompletion[];
  /** T269: the hours standing course completions credit (part of hoursTotal). */
  courseHours?: { hoursTotal: number; hoursWithHm: number };
  /**
   * D41: every hours waiver recorded for this staff member (active and
   * revoked). D55: a RECORD only — training hours never gate, so no waiver
   * is consulted by any verdict.
   */
  hoursWaivers?: TrainingHoursWaiver[];
}

/** One chart in-home checklist (training_checklists), as the profile reads it. */
export interface ChartTrainingChecklistView {
  id: string;
  individualId: string;
  individualName: string;
  /** The Individual's home; null when the reader cannot see the Individual row. */
  siteId: string | null;
  lines: { id: string; title: string; initialedAt: string | null }[];
  staffSignedAt: string | null;
  staffSignatureName: string | null;
  hmSignedAt: string | null;
  hmSignatureName: string | null;
}

// ===== IN-HOME TRAINING & SITE READINESS =====
export type TrainingSessionType =
  | "orientation"
  | "shadowing"
  | "hands-on"
  | "classroom"
  | "video"
  | "reading";
/**
 * One dated training session on a staff member's in-home sheet. Session hours
 * count toward the in-ratio minimums alongside any hours recorded on lines.
 */
export interface TrainingSession {
  id: string;
  agencyId: string;
  userId: string;
  siteId: string;
  sessionDate: string;
  hours: number;
  /** Hours of this session delivered by the house manager. */
  hoursWithHm: number;
  trainerUserId: string;
  trainerName: string;
  sessionType: TrainingSessionType;
  notes: string | null;
  recordedByUserId: string;
  createdAt: string;
  /** Voided sessions stay for audit but no longer count. */
  voidedAt: string | null;
  voidReason: string | null;
}
export interface RecordTrainingSessionInput {
  userId: string;
  siteId: string;
  sessionDate: string;
  hours: number;
  hoursWithHm: number;
  trainerUserId: string;
  sessionType: TrainingSessionType;
  notes?: string;
}
/** A house manager sent a submitted sheet back for correction. */
export interface TrainingSheetReturn {
  id: string;
  agencyId: string;
  userId: string;
  siteId: string;
  reason: string;
  /** Lines the reviewer flagged; their sign-offs were cleared to redo. */
  requirementIds: string[];
  returnedByUserId: string;
  returnedByName: string;
  returnedAt: string;
  /** Set when the staff member re-signs and re-submits. */
  resolvedAt: string | null;
}
export interface ReturnTrainingSheetInput {
  userId: string;
  siteId: string;
  reason: string;
  requirementIds?: string[];
}
/** One line inside a frozen sheet record. */
export interface TrainingSheetRecordLine {
  requirementId: string;
  topicId: string;
  section: TrainingSectionNumber;
  title: string;
  individualId: string | null;
  individualName: string | null;
  initials: string | null;
  acknowledgedAt: string | null;
  signedOn: string | null;
  na: boolean;
  naReason: string | null;
  naByStaff: boolean;
  trainerName: string | null;
  hours: number;
}
/** Frozen copy of an approved in-home sheet. Append-only; never edited. */
export interface TrainingSheetSnapshot {
  agencyName: string;
  staffName: string;
  siteName: string;
  individuals: { id: string; fullName: string }[];
  templateVersion: number;
  acknowledgmentText: string;
  hourRuleText: string;
  firstTrainingDate: string | null;
  lastTrainingDate: string | null;
  hoursTotal: number;
  hoursWithHm: number;
  lines: TrainingSheetRecordLine[];
  sessions: Pick<
    TrainingSession,
    "sessionDate" | "hours" | "hoursWithHm" | "trainerName" | "sessionType" | "notes"
  >[];
  staffSignatureName: string | null;
  staffSignedAt: string | null;
  hmSignatureName: string | null;
  hmSignedAt: string | null;
  /**
   * The chart in-home checklists at this site, as they stood when the sheet
   * was approved. Present only when the staff member has any — so records
   * frozen before chart checklists were read keep their exact shape (and hash).
   */
  chartChecklists?: ChartTrainingChecklistView[];
}
export interface TrainingSheetRecord {
  id: string;
  agencyId: string;
  userId: string;
  siteId: string;
  /** 1 for the first approval; a correction and re-approval adds version 2, … */
  version: number;
  snapshot: TrainingSheetSnapshot;
  /** SHA-256 of the canonical snapshot JSON (tamper evidence). */
  contentHash: string;
  approvedByUserId: string;
  approvedAt: string;
}
/** Agency minimums before in-ratio work (rule store; defaults 20 / 8). */
export interface TrainingHourRules {
  minHours: number;
  minHmHours: number;
}
/**
 * D41 (founder decision 2026-12-05): a House Manager or RN (training.waive_hours)
 * waives a staff member's in-ratio training-HOURS shortfall for a period, with
 * a required reason. Only the hours requirement is waived (total and the
 * House Manager part); lines, overdue items and signatures still gate. The
 * row is never edited except to stamp a revocation, which also needs a reason.
 */
export interface TrainingHoursWaiver {
  id: string;
  agencyId: string;
  userId: string;
  /** First and last Central day the waiver covers (inclusive, YYYY-MM-DD). */
  periodStart: string;
  periodEnd: string;
  reason: string;
  /** The shortfall as it stood when the waiver was recorded. */
  hoursTotalAtWaiver: number;
  hoursWithHmAtWaiver: number;
  minHoursAtWaiver: number;
  minHmHoursAtWaiver: number;
  waivedByUserId: string;
  waivedByName: string;
  waivedAt: string;
  revokedAt: string | null;
  revokedByUserId: string | null;
  revokedByName: string | null;
  revokeReason: string | null;
}
// ===== T269 TRAINING COURSE CATALOG =====
export type TrainingCourseDelivery = "self_paced" | "in_person" | "hm_led";
export type TrainingCourseStatus = "draft" | "published" | "archived";
/** One course in the agency's catalog (public.training_courses). */
export interface TrainingCourse {
  id: string;
  agencyId: string;
  title: string;
  description: string;
  category: string;
  /** Hours a completion credits toward the in-ratio minimums. */
  creditHours: number;
  deliveryType: TrainingCourseDelivery;
  status: TrainingCourseStatus;
  createdByUserId: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  archivedAt: string | null;
}
export interface SaveTrainingCourseInput {
  /** Omit to add a new (draft) course. */
  id?: string;
  title: string;
  description: string;
  category: string;
  creditHours: number;
  deliveryType: TrainingCourseDelivery;
}
export interface TrainingCourseAssignment {
  id: string;
  agencyId: string;
  courseId: string;
  userId: string;
  dueOn: string | null;
  assignedByUserId: string;
  assignedByName: string;
  assignedAt: string;
}
export interface AssignTrainingCourseInput {
  courseId: string;
  userId: string;
  dueOn?: string | null;
}
/**
 * A completion RECORD (public.training_course_completions): the course's
 * title, delivery type and hours are frozen on it, so a later course edit
 * never rewrites hours already earned. Voided rows stay for audit only.
 */
export interface TrainingCourseCompletion {
  id: string;
  agencyId: string;
  courseId: string;
  userId: string;
  completedOn: string;
  courseTitle: string;
  deliveryType: TrainingCourseDelivery;
  hoursCredited: number;
  /** Non-zero only for an HM-led course recorded by the House Manager who led it. */
  hoursWithHm: number;
  trainerUserId: string | null;
  trainerName: string | null;
  attestation: string | null;
  recordedByUserId: string;
  recordedByName: string;
  recordedAt: string;
  voidedAt: string | null;
  voidedByUserId: string | null;
  voidReason: string | null;
}
export interface RecordCourseCompletionInput {
  courseId: string;
  userId: string;
  completedOn: string;
  /** Required for a self-paced course (the staff member's own confirmation). */
  attestation?: string;
}
/** What the catalog surface reads: visible courses + one staff member's records. */
export interface TrainingCatalog {
  courses: TrainingCourse[];
  assignments: TrainingCourseAssignment[];
  completions: TrainingCourseCompletion[];
}
export interface WaiveTrainingHoursInput {
  userId: string;
  periodStart: string;
  periodEnd: string;
  reason: string;
}
/**
 * Agency-configured wording of the in-home checklist. Versions are
 * append-only: lines and signatures keep the version they were made under.
 */
export interface TrainingTemplateSettings {
  agencyId: string;
  /** 0 = Complyrer's built-in template (nothing saved yet). */
  version: number;
  /** Policy key -> the agency's own reference, e.g. call_in -> "HR-110". */
  policyRefs: Record<string, string>;
  /** topicId -> the agency's own wording for that item. */
  itemWording: Record<string, string>;
  acknowledgmentText: string;
  savedByName: string | null;
  savedAt: string | null;
}
export interface SaveTrainingTemplateInput {
  policyRefs: Record<string, string>;
  itemWording: Record<string, string>;
  acknowledgmentText: string;
}
export interface StaffClearanceRow {
  userId: string;
  fullName: string;
  siteName: string;
  clearedForInRatio: boolean;
  gateReasons: string[];
  pendingCount: number;
  overdueCount: number;
  hoursTotal: number;
  hoursWithHm: number;
}
// ===== LIFEPATH-P3 TYPES (delegation forms) =====

/**
 * Which delegation rendering produced a record. Kept for data compatibility
 * with older rows; the UI no longer offers a template choice — every view and
 * export is the Complyrer version.
 */
export type DelegationTemplateVersion = "lifepath_exact" | "complyrer_improved";

export type DelegationRescindReason = "health_status_change" | "other";

/** One row of the 12-row employee roster on the RN delegation form. */
export interface DelegationRosterRow {
  printName: string;
  title: string;
  /**
   * The agency staff member this row names, when the row was seeded
   * from the recipient picker at creation time (or matched to a member
   * since). Null for rows typed by hand on the paper-style form — the
   * printed name stays the signing key either way.
   */
  staffUserId?: string | null;
  staffSignature: string | null;
  signatureName: string | null;
  signedAt: string | null;
  /** Per-row rescinded date from the form's roster table. */
  rescindedDate: string | null;
  initials: string | null;
  /** Complyrer improved template: competency checklist selections. */
  competency: string[];
}

export interface DelegationInstructingProfessional {
  name: string;
  title: string;
  signedAt: string | null;
  contactNumber: string;
}

export interface DelegationDelegatingRn {
  name: string;
  signatureName: string | null;
  dateSigned: string | null;
  contactNumber: string;
}

/**
 * Full "Delegation of Specified Nursing Task" form (Complyrer's own design),
 * stored as one jsonb object on the delegation obligation. One form per
 * individual per task; delegation is non-transferable.
 */
export interface DelegationForm {
  templateVersion: DelegationTemplateVersion;
  purpose: string;
  /** PROCEDURES / steps to follow to perform the task. */
  procedures: string;
  /** What to OBSERVE for and REPORT, what to DO and WHOM to CONTACT. */
  observeReportDo: string;
  nonTransferableAcknowledged: boolean;
  /** Free text; inspections run "as determined by the delegating RN". */
  inspectionInterval: string;
  /** Nurse review reminder. Does not end the delegation. */
  reviewDate: string | null;
  /** Structured inspection cadence with reminders. */
  inspectionCadence: string | null;
  instructingProfessional: DelegationInstructingProfessional;
  delegatingRn: DelegationDelegatingRn;
  rescindReason: DelegationRescindReason | null;
  rescindExplanation: string;
  /** 12 rows, like the paper form. */
  roster: DelegationRosterRow[];
}

export const DELEGATION_ROSTER_ROWS = 12;

/** A staff member who may receive an RN delegation for one Individual. */
export interface DelegationRecipient {
  userId: string;
  name: string;
  title: string;
}

/** Patch shape accepted by updateDelegationForm (local + hosted). */
export type DelegationFormPatch = Partial<
  Omit<DelegationForm, "roster" | "instructingProfessional" | "delegatingRn" | "templateVersion">
> & {
  instructingProfessional?: Partial<DelegationInstructingProfessional>;
  delegatingRn?: Partial<DelegationDelegatingRn>;
  roster?: DelegationRosterRow[];
};

/** Complyrer's own wording; same compliance meaning (individual-specific, non-transferable). */
export const DELEGATION_NON_TRANSFERABILITY_CLAUSE =
  "The staff named below were instructed by a licensed professional and have shown they can carry out each step of the task above. This delegation — the instruction and the authorization it carries — is written for this individual alone and cannot be used for anyone else, in this agency or any other.";

/** Complyrer's own wording; same compliance meaning (RN retains responsibility, oversight, and authority to correct or rescind). */
export const DELEGATION_RN_RESPONSIBILITY_CLAUSE =
  "The delegating RN stays accountable for the delegated task: providing guidance, evaluating it on an ongoing basis with inspections on a schedule the RN sets, and keeping the authority to order corrective action or end the delegation at any time.";

/** Complyrer delegation view: competency checklist offered per roster row. */
export const DELEGATION_COMPETENCY_ITEMS = [
  "Demonstrates all instructed procedures",
  "Knows what to observe and report",
  "Knows whom to contact and when",
  "Understands documentation requirements",
] as const;

/** Complyrer delegation view: structured inspection cadence options. */
export const DELEGATION_INSPECTION_CADENCES = [
  "Weekly",
  "Every 2 weeks",
  "Monthly",
  "Quarterly",
] as const;

export function blankDelegationRoster(): DelegationRosterRow[] {
  return Array.from({ length: DELEGATION_ROSTER_ROWS }, () => ({
    printName: "",
    title: "",
    staffUserId: null,
    staffSignature: null,
    signatureName: null,
    signedAt: null,
    rescindedDate: null,
    initials: null,
    competency: [],
  }));
}

export function blankDelegationForm(
  templateVersion: DelegationTemplateVersion = "complyrer_improved",
): DelegationForm {
  return {
    templateVersion,
    purpose: "",
    procedures: "",
    observeReportDo: "",
    nonTransferableAcknowledged: false,
    inspectionInterval: "As determined by the delegating RN",
    reviewDate: null,
    inspectionCadence: null,
    instructingProfessional: {
      name: "",
      title: "",
      signedAt: null,
      contactNumber: "",
    },
    delegatingRn: { name: "", signatureName: null, dateSigned: null, contactNumber: "" },
    rescindReason: null,
    rescindExplanation: "",
    roster: blankDelegationRoster(),
  };
}

/** Pure summary used by the UI and unit tests. */
export function delegationFormStatus(form: DelegationForm): {
  rowsNamed: number;
  rowsSigned: number;
  rowsRescinded: number;
  fullySigned: boolean;
  rescinded: boolean;
} {
  const named = form.roster.filter((row) => row.printName.trim().length > 0);
  const signed = named.filter((row) => row.signedAt);
  const rescindedRows = named.filter((row) => row.rescindedDate);
  return {
    rowsNamed: named.length,
    rowsSigned: signed.length,
    rowsRescinded: rescindedRows.length,
    fullySigned: named.length > 0 && signed.length === named.length,
    rescinded: form.rescindReason !== null,
  };
}

/**
 * Improved-template review reminder state. Returns null when the exact
 * template is in use without a review date set.
 */
export function delegationReviewState(
  form: DelegationForm,
  today = centralTodayIso(),
): { label: string; overdue: boolean; dueSoon: boolean } | null {
  if (!form.reviewDate) return null;
  const days = Math.round(
    (new Date(form.reviewDate).getTime() - new Date(today).getTime()) / 86400000,
  );
  if (days < 0) return { label: `Review overdue by ${-days} day${-days === 1 ? "" : "s"}`, overdue: true, dueSoon: true };
  if (days === 0) return { label: "Review due today", overdue: false, dueSoon: true };
  if (days <= 30)
    return { label: `Review due in ${days} day${days === 1 ? "" : "s"}`, overdue: false, dueSoon: true };
  return { label: `Review due ${form.reviewDate}`, overdue: false, dueSoon: false };
}
// ===== LIFEPATH-P4 TYPES (certificates) =====
// LIFEPATH-P4 (certificates): staff certificate tracking for HR.

/** A staff certificate record (CPR, CPI, PBS, L1MA, or free text). */
export interface StaffCertificate {
  id: string;
  agencyId: string;
  userId: string;
  certName: string;
  issuedOn: string; // ISO yyyy-mm-dd
  expiresOn: string; // ISO yyyy-mm-dd (renewal date)
  filePath: string | null; // Supabase Storage path (bucket: staff-certificates)
  fileName: string | null;
  enteredBy: string; // userId of the HR member who recorded it
  /** The readiness requirement HR approved it for; absent = matched by name. */
  requirementId?: string | null;
  issuer?: string | null;
  createdAt: string; // ISO timestamp
}

export interface AddCertificateInput {
  userId: string;
  certName: string;
  issuedOn: string;
  expiresOn: string;
}

export interface UpdateCertificateInput {
  certName?: string;
  issuedOn?: string;
  expiresOn?: string;
}

export interface UploadCertificateFileInput {
  userId: string;
  file: File;
  certName: string;
  issuedOn: string;
  expiresOn: string;
}

/** A certificate enriched for HR views: staff name + live days-remaining countdown. */
export interface ExpiringCertificate extends StaffCertificate {
  staffName: string;
  daysRemaining: number;
}
// ===== LIFEPATH-P7 TYPES (mileage tracking) =====
// LIFEPATH-P7 (mileage): vehicle mileage log, one entry per trip per house.
// Mirrors the paper "Mileage Log" form: DATE | ODOMETER START | ODOMETER
// STOP | MILES | per-individual rider columns | REASON/TRIP | SIGNATURE.

/** One mileage trip row. miles is always odometerEnd - odometerStart. */
export interface MileageTrip {
  id: string;
  agencyId: string;
  siteId: string;
  tripDate: string; // ISO yyyy-mm-dd
  odometerStart: number;
  odometerEnd: number;
  miles: number; // computed: odometerEnd - odometerStart
  riderIds: string[]; // individuals who rode; each gets an equal share
  reason: string; // display reason (backfill marker stripped by the API mappers)
  /** True when an authorized backfiller logged this trip out of sequence. */
  backfilled: boolean;
  driverName: string; // print name
  signatureName: string; // signature
  createdBy: string; // userId of the staff member who logged the trip
  createdAt: string; // ISO timestamp
}

export interface AddMileageTripInput {
  siteId: string;
  tripDate: string;
  odometerStart: number;
  odometerEnd: number;
  riderIds: string[];
  reason: string;
  driverName: string;
  signatureName: string;
  /**
   * Admin backfill: skip the odometer-continuity check for a forgotten trip
   * logged out of sequence, and mark the trip backfilled. Only
   * administrator / house_manager (or platform admin)
   * may pass true — the API rejects it from everyone else.
   */
  backfill?: boolean;
}

export interface UpdateMileageTripInput {
  tripDate?: string;
  odometerStart?: number;
  odometerEnd?: number;
  riderIds?: string[];
  reason?: string;
  driverName?: string;
  signatureName?: string;
  /** Same backfill bypass as AddMileageTripInput; also marks the trip backfilled. */
  backfill?: boolean;
}

/** One trip enriched for the monthly log table: per-rider mile shares. */
export interface MileageTripView extends MileageTrip {
  riderShares: Array<{ individualId: string; miles: number }>;
}
// ===== LIFEPATH-P5 TYPES (HM weekly checklist) =====
export type ChecklistAnswer = "Y" | "N" | "N/A";

export interface ChecklistItem {
  key: string;
  prompt: string;
  answer: ChecklistAnswer | null;
  note: string;
  /** Item 21 is auto-computed from training data and cannot be answered by hand. */
  autoComputed?: boolean;
}

export type ServiceLogKind =
  | "class_reminder"
  | "call_in"
  | "direct_care"
  | "off_shift"
  | "issue";

export interface ServiceLogEntry {
  id: string;
  kind: ServiceLogKind;
  detail: string;
  staffName?: string | null;
  dateTime?: string | null;
  createdAt: string;
}

export interface ChecklistAttestation {
  signedBy: string;
  signedAt: string;
  signatureMark: string;
}

export type WeeklyChecklistStatus = "open" | "submitted" | "overdue" | "locked";

export interface HmWeeklyChecklist {
  id: string;
  agencyId: string;
  siteId: string;
  /** ISO date of the Sunday that opens the week. */
  weekOf: string;
  /**
   * Scheduler-owned week anchor: the Monday (ISO date) opening the week.
   * Present on rows created by the Sunday scheduler; absent on legacy or
   * client-created rows.
   */
  weekStart?: string | null;
  /** Due instant (ISO timestamptz) for this week's checklist. */
  dueAt?: string | null;
  /** True once the scheduler's late sweep flagged the row past due. */
  late?: boolean;
  /** When the late flag was set (ISO timestamptz). */
  lateFlaggedAt?: string | null;
  /** The HM this instance is assigned to. */
  assignedToUserId: string;
  /** The PM (or system rollover) that created the assignment. */
  assignedByUserId: string | null;
  status: WeeklyChecklistStatus;
  submittedAt: string | null;
  items: ChecklistItem[];
  serviceLogs: ServiceLogEntry[];
  attestation: ChecklistAttestation | null;
  createdAt: string;
  updatedAt: string;
}
// ===== LIFEPATH-P6 TYPES (med inventory) =====
/**
 * "unknown" = no figure to band: never counted, marked unknown by staff, or a
 * count too old to trust. It is never shown as stocked and never as out.
 */
export type MedInventoryStatus = "ok" | "low" | "critical" | "out" | "unknown";

/** Staff said the count cannot be relied on. The next real count clears it. */
export interface MedCountUnknown {
  /** ISO timestamp the count was marked unknown. */
  markedAt: string;
  /** Resolved at read time; null falls back to "Staff member" (never a raw id). */
  markedByName: string | null;
  reason: string;
}

/**
 * Refused / held / wasted dose events (reason + pills). T615: only Wasted
 * pills leave the bottle — refused and held pills stay on hand.
 */
export type DoseExceptionKind = "refused" | "held" | "wasted";

export interface MedDoseException {
  id: string;
  agencyId: string;
  individualId: string;
  medicationId: string;
  /** ISO date the exception occurred. */
  occurredOn: string;
  kind: DoseExceptionKind;
  /** Positive whole number of pills affected. */
  pillsAffected: number;
  /** Non-blank reason; written into the audit trail. */
  reason: string;
  createdBy: string | null;
  createdAt: string;
}

export interface AddMedDoseExceptionInput {
  medicationId: string;
  kind: DoseExceptionKind;
  pillsAffected: number;
  reason: string;
  occurredOn?: string;
}

/** Default reorder threshold: raise a reorder alert when this many days of doses remain. */
export const DEFAULT_MED_LOW_THRESHOLD_DAYS = 7;

/**
 * Stored med-inventory record (one per medication). The pill count itself is
 * derived deterministically from delivery records, so this row only carries
 * Phase-6-owned state: the reorder threshold, dose-time schedule, and the
 * last reorder-alert acknowledgment.
 */
export interface MedInventoryRecord {
  id: string;
  agencyId: string;
  individualId: string;
  medicationId: string;
  lowThresholdDays: number;
  doseTimes: string[];
  /**
   * T119: the activated order's first scheduled dose (agency day + HH:MM).
   * Slots before it are not on the schedule. Null/absent = no cutoff.
   */
  firstDoseDate?: string | null;
  firstDoseTime?: string | null;
  reorderAcknowledgedOn: string | null;
  updatedAt: string | null;
}

/** Deterministic projection of a medication's supply. Pure — see projectInventory. */
export interface MedInventoryProjection {
  /** Pills remaining after scheduled drops and logged PRN doses. */
  currentCount: number;
  /** Whole days of scheduled doses remaining; null for PRN meds. */
  daysRemaining: number | null;
  /** Pill count at which a reorder alert fires. */
  reorderPointPills: number;
  status: MedInventoryStatus;
  /** True when the status needs attention and no acknowledgment covers today. */
  alertActive: boolean;
  /** PRN doses logged since the delivery-day count. */
  prnDosesSinceDelivery: number;
}

export interface MedDeliverySummary {
  id: string;
  countedOn: string;
  /** ISO timestamp the count was recorded; null on legacy (pre-timestamp) rows. */
  countedAt: string | null;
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
  /** Countdown-expected on-hand figure at count time; null for first counts. */
  expectedPills?: number | null;
  /** Note explaining a count that differs from expectedPills. */
  varianceReason?: string | null;
}

/** Medication + stored inventory state + deterministic projection. */
export interface MedInventory extends MedInventoryRecord {
  medicationName: string;
  /** D61: the medication's prescription (script) on the chart; null when none is on file. */
  prescriptionFileId?: string | null;
  /** T746: route and directions as ordered; null when no order supplied them. */
  route?: string | null;
  directions?: string | null;
  strength: string;
  kind: "scheduled" | "prn";
  dosesPerDay: number;
  /** Delivery-day quantity the projection counts down from. */
  quantityOnDelivery: number;
  /** Date of the delivery-day count (ISO). */
  deliveredOn: string | null;
}

export interface MedInventoryView extends MedInventory, MedInventoryProjection {
  deliveries: MedDeliverySummary[];
  /** Logged refused/held/wasted dose exceptions, newest first (combined into supply history). */
  doseExceptions: MedDoseException[];
  /**
   * ISO date of the most recent recorded count for this med (the newest
   * delivery/count row, else the medication row's last-delivery date);
   * null when the med has never been counted. Always set by
   * projectMedInventory; optional so hand-built views in tests may omit it.
   */
  lastCountedOn?: string | null;
  /** Set while the count is marked unknown; null/absent when it is not. */
  countUnknown?: MedCountUnknown | null;
  /** The medication matches an active allergy on the chart; null/absent when it does not. */
  allergyAlert?: import("./medicationAllergy").MedAllergyAlert | null;
}

/** Aggregate supply picture for one home — read by the HM weekly checklist. */
export interface MedSupplyStatus {
  siteId: string;
  siteName: string;
  checkedOn: string;
  totalMeds: number;
  okCount: number;
  lowCount: number;
  criticalCount: number;
  outCount: number;
  /** True only when every medication has a count to rely on and it is "ok". */
  allClear: boolean;
  /** Never counted, marked unknown, or too old to trust: these need a count. */
  needsCount: MedInventoryView[];
  /** Non-ok meds, worst first. */
  alerts: MedInventoryView[];
  summary: string;
}

// ===== E-SIGNATURE TYPES (DocuSign-style adopted signatures) =====

/** Document kinds that can carry adopted-signature events. */
export type SignableDocumentType =
  | "delegation_form"
  | "training_checklist"
  | "hm_checklist"
  | "certificate";

/**
 * One user's adopted signature + initials + ESIGN/UETA consent.
 * Hosted: mirrors the `user_signatures` table (sibling-owned migration).
 */
export interface UserSignature {
  userId: string;
  agencyId: string;
  signaturePath: string;
  initialsPath: string;
  adoptedAt: string;
  consentAt: string;
  consentTextVersion: string;
}

/** What the client needs to know about its own adoption (no user id). */
export interface AdoptedSignature {
  signaturePath: string;
  initialsPath: string;
  adoptedAt: string;
  consentAt: string;
  consentTextVersion: string;
}

/**
 * One signature event binding a signer to a document hash.
 * Hosted: mirrors the `signature_events` table (sibling-owned migration).
 */
export interface SignatureEvent {
  id: string;
  agencyId: string;
  userId: string;
  signerName: string;
  documentType: SignableDocumentType;
  documentId: string;
  fieldName: string;
  kind: "signature" | "initials";
  documentHash: string;
  signedAt: string;
}

/** Agency-level toggles for the adoption methods staff may use. */
export interface SignatureSettings {
  allowDraw: boolean;
  allowType: boolean;
  allowUpload: boolean;
}

export interface AdoptSignatureInput {
  signatureDataUrl: string;
  initialsDataUrl: string;
  consentTextVersion: string;
  consentGiven: boolean;
}

export interface ApplySignatureInput {
  documentType: SignableDocumentType;
  documentId: string;
  fieldName: string;
  kind: "signature" | "initials";
  /** Canonical signable CONTENT of the document (no signature fields). */
  documentPayload: object;
}

export interface ApplySignatureResult {
  eventId: string;
  signedAt: string;
  documentHash: string;
}

/**
 * Client-observed audit actions for the 13 CSR 65-3.050 trail. Password
 * re-entry outcomes and applied signatures are logged server-side
 * automatically; the client reports logins, logouts, and signed-document
 * views through logSignatureAudit.
 */
export type SignatureClientAuditAction = "login" | "logout" | "document_viewed";

export interface LogSignatureAuditInput {
  action: SignatureClientAuditAction;
  documentType?: SignableDocumentType;
  documentId?: string;
  fieldName?: string;
  details?: Record<string, unknown>;
}

/**
 * One row of the 13 CSR 65-3.050 audit trail. Hosted: mirrors the
 * `signature_audit_log` table (sibling-owned migration); local: an in-memory
 * collection with the same shape.
 */
export interface SignatureAuditRecord {
  id: string;
  userId: string;
  agencyId: string;
  action: string;
  documentType: string | null;
  documentId: string | null;
  fieldName: string | null;
  createdAt: string;
  deviceId: string | null;
  ipAddress: string | null;
  userAgent: string | null;
  details: Record<string, unknown> | null;
}

// ===== ISSUE #75 (alone time) + #76 (MAR dose marks) =====

/**
 * Issue #75 — HM-set "alone time" windows for an Individual. During these
 * hours the Individual is intentionally unstaffed, so a Shift note is NOT
 * required for that Individual (the requirement range shrinks). Windows never
 * flag missing notes and are soft-deleted (deletedAt) so the audit trail is
 * preserved. Time-of-day is stored as site-local "HH:MM" (24-hour).
 *
 * A window is either recurring weekly (weekday 0=Sun..6=Sat) or a one-off on a
 * specific ISO date. Overnight windows (end <= start) wrap past midnight.
 */
export type AloneTimeRecurrence = "weekly" | "once";

export interface AloneTimeWindow {
  id: string;
  agencyId: string;
  individualId: string;
  recurrence: AloneTimeRecurrence;
  /** 0=Sunday .. 6=Saturday. Set when recurrence === "weekly". */
  weekday: number | null;
  /** ISO date (YYYY-MM-DD). Set when recurrence === "once". */
  onDate: string | null;
  /** Site-local start time, "HH:MM" 24-hour. */
  startTime: string;
  /** Site-local end time, "HH:MM" 24-hour. End <= start means it wraps midnight. */
  endTime: string;
  /** Optional "why" — ISP / family / community. Never required. */
  note: string;
  createdBy: string | null;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Alone-time window with the Individual's display name attached (site read). */
export interface AloneTimeWindowView extends AloneTimeWindow {
  individualName: string;
}

/**
 * Issue #76 — a MAR check-off status for a single scheduled dose. Any of the
 * statuses "marks" the dose and clears the unmarked-overdue due item; an
 * absent row is the due item. One row per (medication × date × scheduled time).
 */
export type MedDoseMarkStatus =
  | "given"
  | "missed"
  | "loa"
  | "on_hold"
  | "refused"
  | "held"
  | "wasted";
/** T545/T614: dose outcomes that also log a med_dose_exceptions row (reason, pills, refusal streak). */
export const MAR_EXCEPTION_MARKS = ["refused", "held", "wasted"] as const;

export interface MedDoseMark {
  id: string;
  agencyId: string;
  individualId: string;
  medicationId: string;
  /** ISO date (YYYY-MM-DD) of the dose. */
  doseDate: string;
  /** Scheduled time "HH:MM" this mark answers. */
  doseTime: string;
  status: MedDoseMarkStatus;
  markedBy: string | null;
  markedByName: string;
  markedAt: string;
  /** True when the mark was recorded after the dose window ended. */
  late?: boolean;
  /** Brief reason recorded with a late mark; null when not late. */
  lateReason?: string | null;
  /** T616: why the latest correction changed this mark; null for a first mark. */
  correctionReason?: string | null;
}

/**
 * One logged PRN administration — the per-dose audit record for a PRN med.
 * Written by logPrnDose (hosted: prn_dose_logs via record_prn_dose); the
 * reason is required so every dose answers who gave it, when, and why.
 */
export interface PrnDoseLog {
  id: string;
  agencyId: string;
  individualId: string;
  medicationId: string;
  /** ISO timestamp the dose was given. */
  givenAt: string;
  /** ISO date (YYYY-MM-DD) of the dose. */
  givenOn: string;
  pills: number;
  /** Why the dose was given (required at log time). */
  reason: string;
  /** Optional follow-up note captured at log time. */
  followUp: string | null;
  givenByName: string;
  givenByUserId: string | null;
  /** Stock remaining immediately after this dose. */
  remainingAfter: number;
}

// ===== MEDICATION ORDERS + RECONCILIATION =====

/**
 * Lifecycle of a prescriber order. A draft is reviewed and activated by a
 * nurse / Program Manager; activating a scheduled order projects it onto the
 * MAR. Discontinuing it removes the dose from the MAR but keeps the order on
 * the chart. A draft that should never go live is DISCARDED (T94): it keeps
 * its audit trail but never reaches the MAR and can no longer be activated.
 */
export type MedicationOrderStatus = "draft" | "active" | "discontinued" | "discarded";

/** Per-Individual prescriber order (source of truth for the MAR medication list). */
export interface MedicationOrder {
  id: string;
  agencyId: string;
  individualId: string;
  medicationName: string;
  dose: string;
  route: string;
  /** Human-readable schedule as the prescriber wrote it (e.g. "BID"). */
  schedule: string;
  /** Scheduled "HH:MM" dose times projected onto the MAR; empty for PRN. */
  scheduleTimes: string[];
  isPrn: boolean;
  startDate: string;
  /** End / review date; null for an open-ended order. */
  endReviewDate: string | null;
  prescriberName: string;
  reason: string;
  status: MedicationOrderStatus;
  /** The MAR medication this order feeds, set on activation. */
  medicationId: string | null;
  createdBy: string | null;
  createdByName: string;
  activatedBy: string | null;
  activatedByName: string;
  activatedAt: string | null;
  discontinuedBy: string | null;
  discontinuedByName: string;
  discontinuedAt: string | null;
  discontinueReason: string;
  /**
   * T94 allergy override: set only when the order was activated over an
   * active chart allergy. Who / when / why, plus the allergens it overrode.
   */
  allergyOverrideReason: string;
  allergyOverrideBy: string | null;
  allergyOverrideByName: string;
  allergyOverrideAt: string | null;
  allergyOverrideAllergens: string[];
  /** T94: set when a draft is discarded (never reaches the MAR). */
  discardedBy: string | null;
  discardedByName: string;
  discardedAt: string | null;
  discardReason: string;
  createdAt: string;
  updatedAt: string;
  /** ISP workflow P1: "pcsp" when placed from an accepted PCSP proposal. */
  source?: "manual" | "pcsp";
  /** ISP workflow P1: the accepted proposal that placed this draft. */
  sourceItemId?: string | null;
  /**
   * D61: the prescription (script) on the chart (chart_files.kind =
   * "prescription"). Required before the order can activate; null on
   * drafts still waiting for one and on orders activated before D61.
   */
  prescriptionFileId?: string | null;
}

/** Input for creating a draft order. */
export interface CreateMedicationOrderInput {
  individualId: string;
  medicationName: string;
  dose: string;
  route: string;
  schedule: string;
  scheduleTimes?: string[];
  isPrn?: boolean;
  startDate?: string;
  endReviewDate?: string | null;
  prescriberName: string;
  reason: string;
  /**
   * T94: the person entering the order has read the allergy warning for
   * it. Required (true) when the medication matches an active chart
   * allergy; ignored otherwise.
   */
  allergyWarningAcknowledged?: boolean;
  /**
   * D61: the prescription (script) — PDF, PNG or JPG. Optional when saving
   * a draft; the order cannot activate until one is on file.
   */
  prescriptionFile?: File | null;
}

/** Narrow patch for editing a draft order (active/discontinued orders are frozen). */
export interface UpdateMedicationOrderInput {
  medicationName?: string;
  dose?: string;
  route?: string;
  schedule?: string;
  scheduleTimes?: string[];
  isPrn?: boolean;
  startDate?: string;
  endReviewDate?: string | null;
  prescriberName?: string;
  reason?: string;
  /** T94: see CreateMedicationOrderInput.allergyWarningAcknowledged. */
  allergyWarningAcknowledged?: boolean;
}

/** How close an active order is to its end / review date. */
export type MedicationOrderExpiry = "ok" | "expiring" | "expired";

/** An order plus its derived expiry state, for worklists and reports. */
export interface MedicationOrderView extends MedicationOrder {
  expiry: MedicationOrderExpiry;
  /** Whole days until the end / review date (negative once passed); null when open-ended. */
  daysUntilReview: number | null;
  individualName: string;
  siteName: string;
}

/** Why a reconciliation was started. */
export type ReconciliationTrigger = "admission" | "hospital_return" | "order_change";

export type ReconciliationStatus = "in_progress" | "completed";

/** A continue / change / stop decision for one medication during reconciliation. */
export type ReconciliationDecision = "continue" | "change" | "stop";

export interface MedicationReconciliationItem {
  id: string;
  agencyId: string;
  reconciliationId: string;
  orderId: string | null;
  medicationId: string | null;
  medicationLabel: string;
  decision: ReconciliationDecision;
  discrepancy: boolean;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface MedicationReconciliation {
  id: string;
  agencyId: string;
  individualId: string;
  trigger: ReconciliationTrigger;
  status: ReconciliationStatus;
  startedBy: string | null;
  startedByName: string;
  startedAt: string;
  signedOffBy: string | null;
  signedOffByName: string;
  signedOffAt: string | null;
  signOffNote: string;
  createdAt: string;
  updatedAt: string;
}

/** A reconciliation with its line items, for the chart history + detail view. */
export interface MedicationReconciliationView extends MedicationReconciliation {
  items: MedicationReconciliationItem[];
  individualName: string;
}

/** Draft line a caller submits when saving reconciliation decisions. */
export interface ReconciliationItemInput {
  orderId?: string | null;
  medicationId?: string | null;
  medicationLabel: string;
  decision: ReconciliationDecision;
  discrepancy?: boolean;
  note?: string;
}
