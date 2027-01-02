import { DEFAULT_IDLE_TIMEOUT_MINUTES, validIdleTimeout } from "../security/inactivity";
import { pollWhileVisible } from "./visiblePolling";
import { DEMO_READ_ONLY_MESSAGE, isReadOnlyRefusal } from "./demoReadOnly";
import { filedDocumentAs, planExpiry, assertExpiryAfterStart, assertSameKind, hostedDocumentKind } from "./documentFiling";
import {
  DEFAULT_GEOFENCE_RADIUS_M,
  GEOFENCE_PIN_REFUSED_MESSAGE,
  locationRequiredFor,
  validateHousePin,
  type ClockLocationRequirement,
  type GeofenceHouse,
  type HouseGpsPin,
  type HouseGpsPinInput,
} from "./geofence";
import type { GeocodeMatch } from "./geocode";
import {
  canChangeHousePhoneClock,
  PHONE_CLOCK_REFUSED_MESSAGE,
  seesHousePhoneClock,
  type HousePhoneClock,
} from "./housePhoneClock";
import { chartCarePlan, chartCarePlanWaiting } from "./chartCarePlan";
import { countSignatures, withSheetCounts } from "./planSignatures";
import {
  mapIntakeDraft,
  normalizeIntakeDraftFields,
  type IntakeDraft,
  type IntakeDraftFields,
} from "./intakeDrafts";
import {
  cleanPersonName,
  DUPLICATE_REASON_MIN,
  intakeDuplicateCheckable,
  isPossibleDuplicateMessage,
  mapDuplicateMatch,
  PossibleDuplicateError,
  profileWithAdmission,
  type AdmissionDetails,
  type DuplicateMatch,
} from "./admission";
import {
  activeQaAuditorGrant,
  canManageQaAuditorGrants,
  qaAuditorGrantProblem,
  withQaAuditorGrant,
  type QaAuditorGrant,
} from "./qaAuditorGrant";
import { notifyReadinessChanged } from "./readinessSignal";
import { readAllRows } from "./readAllRows";
import { isRawErrorText } from "./plainErrors";
import { agencyIdentityFromRow, normalizeAgencyIdentity, type AgencyIdentity } from "./agencyIdentity";
import { parseRequirementScorecard } from "./scorecard";
import { assertChartPdf } from "./documentLimits";
import { mapOperatorAiSetup, validateAiModel, type AiConnectionCheck, type OperatorAgencyAiInput, type OperatorAiSetup, type OperatorNoteDraftingInput } from "./operatorAi";
import type { DraftShiftNoteInput, NoteDraftingStatus, NoteNameCheckInput, ShiftNoteDraft } from "./aiShiftNote";
import { AI_DRAFT_MESSAGES, type NameRole } from "./aiShiftNoteDraft";
import { assertPacketDates, packetOutstanding, validatePacketSubmission, packetFile, type ConsentPacket, type PacketCreateInput, type PacketEvidence, type PacketChoices, type PacketSignature, type PacketPublicView } from "./consentPackets";
import { RIGHTS_PACKET_COPY_VERSION, rightsCompletionFields, validateRightsCompletion, validateRightsPacketStart } from "./rightsPackets";
import {
  canManageFamilyAccess,
  mapFamilyAccessGrant,
  mapViewerHome,
  validateFamilyAccessGrant,
  type FamilyAccessGrant,
  type FamilyAccessGrantInput,
  type FamilyAccessLink,
  type RelationshipKind,
  type ViewerHome,
} from "./familyAccess";
import { DEFAULT_CONSENT_TYPES, assertConsentRole, canConfigureConsentTypes, canManageConsents, canSeeConsents, consentAlertPairs, isStaleConsentNotification, splitConsentPeople, validateConsentTypes, type ConsentDraft, type ConsentRegister, type ConsentType } from "./consents";
import type { CareAction, CareScreeningData } from "./careScreening";
import { recheckQaItemForScoring } from "./qaAudit";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { agencySetupErrorFromBody, agencySetupErrorFromInvoke } from "./agencySetupErrors";
import type { Activity, Plan, Requirement } from "../domain";
import {
  computeRequirementStatus,
  isPrivileged,
  requirementStatusFromDb,
  requirementStatusToDb,
  reviewStatusLabel,
  roleLabel,
} from "./status";
import type { ComplyraApi, NotificationListOptions, DischargedIndividualView, QaAuditSummary, WorkspaceView } from "./localApi";
import type {
  AcknowledgmentPacket,
  AcknowledgmentRow,
  AddCertificateInput,
  AddMedDoseExceptionInput,
  AppRole,
  AssignTrainingInput,
  ChecklistAnswer,
  ChecklistAttestation,
  ChecklistItem,
  DelegationFormPatch,
  DelegationRecipient,
  DelegationTemplateVersion,
  DocumentRecord,
  DocumentVersion,
  ExpiringCertificate,
  HmWeeklyChecklist,
  IndividualRecord,
  AgencyStatus,
  CreateAgencyInput,
  CreateAgencyResult,
  LegacyLineSignoffInput,
  LoginInput,
  MedDoseException,
  CreateMedicationOrderInput,
  UpdateMedicationOrderInput,
  MedicationOrder,
  MedicationOrderView,
  MedicationReconciliation,
  MedicationReconciliationItem,
  MedicationReconciliationView,
  ReconciliationItemInput,
  ReconciliationTrigger,
  PacketDetail,
  PcspAcknowledgmentApproval,
  PendingAgency,
  RequestTrainingCorrectionInput,
  RequirementLineSignoffInput,
  RequirementRecord,
  ServiceLogEntry,
  ServiceLogKind,
  SessionUser,
  SiteRecord,
  StaffAssignment,
  StaffCertificate,
  StaffClearanceRow,
  StaffTrainingProfile,
  TrainingCountersignature,
  TrainingRequirement,
  TrainingLine,
  TrainingRequirementView,
  TrainingSignoff,
  TrainingTopic,
  UpdateCertificateInput,
  UploadCertificateFileInput,
  UploadDocumentInput,
  WeeklyChecklistStatus,
  AdoptedSignature,
  AdoptSignatureInput,
  ApplySignatureInput,
  ApplySignatureResult,
  LogSignatureAuditInput,
  SignableDocumentType,
  SignatureAuditRecord,
  SignatureEvent,
  SignatureSettings,
} from "./types";
import { blankDelegationForm, DELEGATION_ROSTER_ROWS } from "./types";
import type {
  RecordTrainingSessionInput,
  ReturnTrainingSheetInput,
  TrainingHoursWaiver,
  WaiveTrainingHoursInput,
  AssignTrainingCourseInput,
  RecordCourseCompletionInput,
  SaveTrainingCourseInput,
  TrainingCatalog,
  TrainingCourse,
  TrainingCourseAssignment,
  TrainingCourseCompletion,
  SaveTrainingTemplateInput,
  TrainingSession,
  TrainingSheetRecord,
  TrainingSheetReturn,
  TrainingSheetSnapshot,
  TrainingTemplateSettings,
} from "./types";
import {
  builtInTemplate,
  normalizeTemplateInput,
  renderTemplateTitle,
} from "../features/training/inHomeTemplate";
import {
  buildSheetSnapshot,
  buildTrainingProfile,
  chartChecklistViews,
  snapshotHash,
  summarizeSheet,
  validateSessionInput,
} from "../features/training/inHomeSheet";
import { createRulesStore } from "./rulesStore";
import { readAgencyRules, referenceCacheFor, type ReferenceCache, type ReferenceKind } from "./referenceCache";
import {
  LOGIN_FAILED_MESSAGE,
  LOGIN_RETRY_MESSAGE,
  LOGIN_NO_MEMBERSHIP_MESSAGE,
  normalizeAgencyCode,
  normalizeUsername,
} from "./types";
import { canResetStaffPassword } from "./passwordRecovery";
import { canUnlockSignIn, type SignInLockStatus } from "./signInLockout";
import { accessEnded, type StaffAccountView, type StaffReactivation } from "./staffDeactivation";
import { canAccessSite, isAgencyWideViewer } from "./dashboard";
import { trainingRosterEntries } from "./trainingRosterScope";
import type { IndividualPhoto } from "./individualPhotos";
import {
  assertCalendarDate,
  canActAtSite,
  canReadIndividual,
  correctiveActionInScope,
  CORRECTIVE_ACTION_AGENCY_ROLES,
  dspRecipientCoversIndividual,
  staffActiveAtSite,
} from "./access";
import {
  sortLifeEvents,
  toLifeEventView,
  validateLifeEventDraft,
  validateVoidReason,
  type LifeEventDraft,
  type LifeEventRow,
} from "./lifeEvents";
import {
  balanceThroughCents,
  closeForMonth,
  closedMonthMessage,
  monthEndIso,
  toHouseCardEntryView,
  validateHouseCardDraft,
  validateHouseCardMonth,
  validateHouseCardSignature,
  validateHouseCardVoidReason,
  type HouseCardEntryDraft,
  type HouseCardEntryRow,
  type HouseCardEntryView,
  type HouseCardMonthClose,
  type HouseCardReceiptPhoto,
} from "./houseCard";
import {
  assertPersonalSpendingCloseBalance,
  assertPersonalSpendingSpendWithinBalance,
  balanceThroughCents as personalBalanceThroughCents,
  buildPersonalSpendingViews,
  closedMonthMessage as personalClosedMonthMessage,
  closedMonthVoidMessage as personalClosedMonthVoidMessage,
  monthEndIso as personalMonthEndIso,
  validatePersonalSpendingCloseDraft,
  validatePersonalSpendingDraft,
  validatePersonalSpendingVoidReason,
  type PersonalSpendingCloseDraft,
  type PersonalSpendingEntryDraft,
  type PersonalSpendingEntryRow,
  type PersonalSpendingMonthClose,
  type PersonalSpendingReceiptPhoto,
} from "./personalSpending";
import { addDaysIso, centralTodayIso } from "./menuRecords";
import { assertSiteHasCapacity } from "./siteCapacity";
import {
  cleanDischargeNote,
  dischargeReasonProblem,
  isDischarged,
  readmitNoteProblem,
  type DischargeHistoryRow,
  type DischargeInput,
  type DischargeOpenItem,
  type DischargePreview,
  type DischargeResult,
  type ReadmitInput,
  type ReadmitPreview,
  type ReadmitResult,
} from "./individualDischarge";
import {
  cleanTransferReason,
  currentHouseStaffIds,
  houseStaffIdsBySite,
  assignedHouseIds,
  transferReasonProblem,
  type HouseStaffAssignment,
  type HouseStaffMembership,
  type TransferInput,
  type TransferPreview,
  type TransferResult,
} from "./individualTransfer";
import {
  appointmentChangeDetail,
  assertConsultationUpload,
  assertVisitDayReached,
  canCompleteAppointments,
  completedVisitDateProblem,
  canEditAllergies,
  canManageAppointments,
  canSeeAppointments,
  isAppointmentRemoved,
  validateAppointmentDraft,
  visibleAppointments,
  type Appointment,
  type AppointmentDraft,
} from "./appointments";
import { AppointmentOverlapError } from "./appointmentSafeguards";
import {
  appointmentFollowUps,
  consultationAuditDetail,
  validateConsultationForm,
  type AppointmentFollowUp,
  type ConsultationForm,
  type SaveConsultationFormInput,
} from "./consultationForms";
import {
  assertAdoptableSignature,
  dataUrlToBlob,
  EdgeFunctionError,
  formatSignatureDate,
  getDeviceId,
  ReauthRequiredError,
} from "../features/signatures/signatureUtils";
import {
  legacyTrainingDocId,
  trainingChecklistDocId,
  trainingLineFieldName,
} from "../features/signatures/documentPayloads";
import {
  hasBackfillMarker,
  stripBackfillMarker,
  withBackfillMarker,
} from "./mileage";
import {
  unreadTotal,
  validateGroupName,
  CONVERSATION_START_FAILED,
  SITE_GROUP_MANAGED_MESSAGE,
  assembleMessageViews,
  assembleThreadView,
  firstUnreadMessageId,
  isMessagingRole,
  isSiteGroup,
  messageDedupeKey,
  messagePreview,
  messageSearchHits,
  escapeLikePattern,
  MESSAGE_SEARCH_LIMIT,
  MESSAGE_SEARCH_MIN,
  normalizeSearchQuery,
  sortThreads,
  threadPeopleIds,
  validateMessageBody,
  validateRecipientIds,
  validateThreadSubject,
  type MessageParticipantRow,
  type MessageRow,
  type MessageThreadRow,
} from "./messaging";
import {
  ROLE_TEMPLATES,
  ROLE_TEMPLATE_BY_KEY,
  capabilityForRoleKey,
  canConfigureIspTasks,
  canConfigureIspData,
  canCreateIndividual,
  canTransferIndividual,
  canDischargeIndividual,
  canEnterShiftNotes,
  canRecordLifeEvents,
  canGrantRole,
  canManageMedicationOrders,
  canSeeShiftNotes,
  canSignReconciliation,
  canStartReconciliation,
  canViewMedicationOrders,
  canUseMessaging,
  canEnterMenuEntries,
  canSeeMenuEntries,
  canViewHouseCard,
  canRecordHouseCard,
  canCloseHouseCardMonth,
  canViewPersonalSpending,
  canViewTrainingRoster,
  canWaiveTrainingHours,
  canManageTrainingCourses,
  canAssignTrainingCourses,
  canRecordCourseAttendance,
  canRecordPersonalSpending,
  canClosePersonalSpendingMonth,
  canOfferPersonalSpendingEntryForm,
  canVoidPersonalSpendingEntry as sessionCanVoidPersonalSpendingEntry,
  canReadAsAuditor,
  defaultPermissions,
  hasPermission,
  hasHubTeamPermission,
  isRoleKey,
  PLAN_SIGNER_ROLE_KEYS,
  type AgencyRole,
  type PermissionKey,
  type PermissionMap,
} from "./permissions";
import { activityLogScope, filterActivityRows, isPersonGrantableKey } from "./activityAccess";
import type { ChartView } from "./chartViews";
import { nativePlatform } from "../mobile/native";
import {
  checkAddStaffAssignment,
  staffAssignmentActivityDetail,
  staffAssignmentActivityIndividualIds,
  type AddStaffAssignmentInput,
  type StaffAssignmentOptions,
  type StaffAssignmentView,
} from "./staffAssignments";
import {
  ACTIVITY_LATEST_LIMIT,
  ACTIVITY_SEARCH_LIMIT,
  PERSON_WITHHELD_ACTIONS,
  activitySearchTerms,
  type ActivityQuery,
} from "./activityQuery";
import { activityLabel, activityLabelPatterns } from "./activityLabels";
import {
  canEditShiftNoteRow,
  displayStaffTitle,
  ispProgramVisibleToStaff,
  normalizeTaskTitle,
  progressNoteProblem,
  shiftDurationMinutes,
  shiftNoteTimingProblem,
  type IspProgram,
  type IspProgramTask,
  type IspProgramView,
  type IspScoringMethod,
  type ShiftNoteMonthlyReport,
  type SignedMonthlySummary,
  MONTHLY_SUMMARY_CHANGED,
  type ShiftNoteView,
  type SiteShiftNoteView,
} from "./shiftNotes";
import {
  computeReadiness,
  isPipelineGrantableKey,
  type ConfigTaskInput,
  type IspAcknowledgement,
  type IspConfigurationSource,
  type IspConfigurationView,
  type IspReadiness,
  type PipelineGrantableKey,
  type StaffPermissionGrant,
  pickConfigurationPrograms,
  publishedSummary,
  type ConfigRevisionInput,
} from "./ispConfiguration";
import {
  canEditMenuEntryRow,
  MEAL_SLOTS,
  AMOUNT_EATEN_OPTIONS,
  type MenuEntryHistory,
  type MenuEntryView,
} from "./menuRecords";
import { isValidRating } from "../recognition/scoring";
import {
  allergiesChangeDetail,
  allergiesUnchanged,
  applyRenewalEvidence,
  applyRenewalFileRemovalFromList,
  applyRenewalUpload,
  canRemoveRenewalFile,
  ChartChangeIncompleteError,
  chartFileDisplayTitle,
  renewalFileViews,
  type RenewalUploadMode,
  validateRenewalUpload,
  canEditCover,
  canEditExtraction,
  canSeeRenewals,
  canSignAsDelegatingRn,
  canToggleDelegation,
  canUploadRenewal,
  defaultRenewals,
  emptyProfile,
  isObligationActive,
  nextAllergiesStamp,
  normalizeAllergies,
  normalizeGuardianContacts,
  normalizeProfile,
  coverProfileForSave,
  coverConflicts,
  coverFieldList,
  coverMismatches,
  coverPatch,
  CoverSaveConflictError,
  type CoverSaveOptions,
  normalizeProviderContacts,
  renewalStatus,
  requiredForSigning,
  sortObligations,
  staffCanSignDelegation,
  type AllergiesOnFile,
  type Allergy,
  type ClinicalEvidenceKind,
  type ClinicalRenewal,
  type GuardianContact,
  type IndividualProfile,
  type ObligationItem,
  type ObligationSignature,
  type PlanStackView,
  type ProviderContact,
} from "./planStack";
import { normalizeReadinessExclusions, validateReadinessExclusion, withReadinessExclusion, withoutReadinessExclusion } from "./readinessExclusions";
import { assertReadinessItemKey } from "./individualReadiness";
import {
  allLinesInitialed,
  canEditDiagnoses,
  canEditIndividualContacts,
  canEditTrainingLine,
  canCorrectDoseMark,
  canLogDoseException,
  canLogPrnDose,
  CORRECT_UNKNOWN_COUNT_MESSAGE,
  canRecordDelivery,
  canRequestTrainingCorrection,
  canSeeMeds,
  canOverseeTraining,
  canSignTrainingAsHm,
  canReviewTrainingSheet,
  toMedicationView,
  todayIso,
  trainingLinesFromObligations,
  trainingStatus,
  type ChartFile,
  type Medication,
  type TrainingChecklist,
} from "./chart";
import {
  buildSiteDueItems,
  canEditAloneTime,
  computeMedDueItems,
  computeShiftNoteDueItems,
  serviceDayHasShifts,
  blockForShiftLabel,
  matchingShiftId,
  shiftBlocksForSite,
  zonedWallTimeMs,
  consecutiveRefusals,
  alreadyMarkedDoseMessage,
  MAR_CORRECTION_REASON_MESSAGE,
  marLateRecording,
  marRecordingProblem,
  type ScheduledDose,
  type ShiftBlockId,
} from "./dueItems";
import {
  canSeeControlledCounts,
  controlledCountDueItems,
  CountUnexplainedError,
  type ControlledCountView,
  type SubmitControlledCountInput,
} from "./controlledCounts";
import {
  prnFollowupStillOpen,
  recognitionAwardProblem,
  type LatenessEntry,
  type LatenessLedger,
  type LatenessWriteup,
  type WriteupDecision,
} from "./lateness";
import { agencyClock, dueItemClock, medUnrecordedRowRetired, operatingReminderNotices, prnNoticeKeys, reminderRecipientIds, siteHasOverdueMedDose, unmarkedDoseRefreshes, type ReminderMembership } from "./operatingReminders";
import { canRetireStaleMissingNoteNotices, operatingNoticeBlockReason } from "./operatingNoticeGate";
import { NOTIFICATION_RECENT_WINDOW, messageThreadDeepLink, windowNotifications } from "../features/notifications/notify";
import {
  medAdminClearanceMessage,
  roleRequiresMedClearance,
} from "./medClearance";
import {
  accountabilityDates,
  checklistAccountabilityItems,
  computeShiftAccountability,
  ispAccountabilityItems,
  medicationAccountabilityItems,
  menuAccountabilityItems,
  shiftNoteAccountabilityItems,
  type AccountabilityDueItem,
  type AccountabilityShift,
} from "./shiftAccountability";
import { operatingRulesFrom, type EffectiveRule } from "./rules";
// Delegation template workflow: domain types + helpers.
import {
  DIGITAL_RECORD_MARK,
  isAcknowledgmentOverdue,
  type DelegationAcknowledgment,
  type DelegationAckStatusRow,
  type DelegationTemplate,
  type DelegationTemplateCategory,
  type IndividualDelegationAssignment,
  type DelegationTrainingMaterial,
  type SiteDelegationActivation,
  type TemplateSections,
  type TrainingMaterialContent,
} from "../delegation/delegation";
// PCSP-EXTRACTION: document pipeline types.
import type {
  DocumentStatus,
  DocumentType,
  DocumentUpload,
  TrackableItem,
  TrackableItemType,
  AddPhysicianOrderInput,
  PhysicianOrderLine,
  ExtractionPage,
} from "./documents";
import { normalizeOrderCategory, toDocumentPagesPayload } from "./documents";
import {
  itemsToRow,
  mapLetterText,
  mapOrderRequest,
  type LetterText,
  type PhysicianOrderRequest,
  type SaveOrderRequestInput,
  type OpenPhysicianOrderLetter,
} from "./physicianOrderLetter";
import type { LocalAgencyAiSettings, LocalDocumentExtraction } from "./seed";

function mapPhysicianOrder(row: Record<string, unknown>): PhysicianOrderLine {
  const str = (v: unknown) => (typeof v === "string" ? v : null);
  return {
    id: String(row.id),
    agencyId: String(row.agency_id),
    individualId: String(row.individual_id),
    category: normalizeOrderCategory(row.category),
    description: String(row.description ?? ""),
    frequency: str(row.frequency),
    quantity: str(row.quantity),
    source: row.source === "pcsp" || row.source === "annual_order" ? row.source : "manual",
    sourceItemId: str(row.source_item_id),
    adaptiveEquipmentId: str(row.adaptive_equipment_id),
    status: row.status === "discontinued" ? "discontinued" : "active",
    lastSignedOn: str(row.last_signed_on),
    discontinuedOn: str(row.discontinued_on),
    discontinuedReason: str(row.discontinued_reason),
    createdAt: String(row.created_at ?? ""),
  };
}
import {
  fileSha256,
  isSubmissionPath,
  submissionPath,
  validateDecision,
  validateSubmission,
  type CertificateFile,
  type CertificateSubmission,
  type DecideCertificateInput,
  type SubmitCertificateInput,
} from "./certificateSubmissions";
// LIFEPATH-P4 (certificates): expiry countdown + file validation helpers.
import {
  daysRemaining,
  validateCertificateDates,
  validateCertificateFile,
} from "./certificates";
// AUDIT-READINESS: corrective-action row mapping + validation.
import {
  buildCorrectiveActionRow,
  correctiveActionFromRow,
  deriveCorrectiveActionStatus,
  sortCorrectiveActions,
  validateCorrectiveActionInput,
  type AddCorrectiveActionInput,
  type CorrectiveAction,
  type UpdateCorrectiveActionInput,
} from "./correctiveActions";
// THERAP-CORE-GAPS-1: event reports, behavior supports, health trackers.
import {
  buildGerReportRow,
  canDecideGerReport,
  canEditGerReportBody,
  canReadGerReport,
  canViewGerReports,
  gerNeedsFollowUp,
  gerReportFromRow,
  gerSubmitNotificationTargets,
  sortGerReports,
  wholeGerListAbout,
  validateGerDraft,
  validateGerResolution,
  GER_OWN_REPORT,
  gerDecisionRefusal,
  isGerReporter,
  gerSubmitErrors,
  type GerReport,
  type GerReportFilter,
  type GerReportDraft,
  type GerResolutionPatch,
} from "./ger";
import { fallPromptFromRow, type FallPrompt } from "./fallPrompts";
import {
  admissionOwnerFromRow,
  canChooseAdmissionOwner,
  gerHandoffFromRow,
  gerOverdueNoticesFromRows,
  type AdmissionOwnerView,
  type GerHandoffView,
  type GerOverdueNotice,
} from "./ownership";
import {
  behaviorPlanFromRow,
  buildBehaviorPlanRow,
  canManageBehaviorPlan,
  canViewBehavior,
  validateBehaviorPlanDraft,
  type BehaviorPlan,
  type BehaviorPlanDraft,
} from "./behavior";
import {
  buildHealthTrackRow,
  canCorrectHealthTrackEntry,
  canRecordHealthEntry,
  canViewHealthTrack,
  healthAlertTargets,
  healthEntryNeedsAlert,
  HEALTH_TRACK_ACTIVITY_ACTIONS,
  healthTrackActivityDetail,
  healthTrackEntryFromRow,
  healthTrackHistoryFromRow,
  healthTrackTitle,
  isImmunizationOverdue,
  validateHealthCorrection,
  validateHealthVoidReason,
  lowFluidAlertTargets,
  lowFluidDays,
  validateHealthTrackDraft,
  type HealthTrackAudit,
  type HealthTrackEntry,
  type HealthTrackEntryDraft,
  type HealthTrackKind,
} from "./healthTrack";
// AUDIT-READINESS: score snapshot rows for the trend chart.
import {
  buildScoreSnapshotRow,
  type ComplianceScore,
  type ScoreSnapshot,
} from "./complianceScore";
import {
  DEFAULT_MONTHLY_DUE,
  blankSafetyLines,
  canCompleteMonthly,
  canConfigureMonthlyDue,
  canManageEquipment,
  drillComplete,
  drillDateConflict,
  drillDateConflictMessage,
  drillsForMonth,
  equipmentViewForPerson,
  monthKeyFrom,
  monthLabel,
  normalizeMonthlyDue,
  safetyComplete,
  siteSafetyView,
  type AdaptiveEquipment,
  type DrillType,
  type SafetyLine,
} from "./monthlyChecks";
// QA-AUDIT (2026-09-14): pure checklist/scoring module + row mappers.
import {
  expandAndVerifyQaItems,
  mapQaAuditItemRow,
  mapQaAuditRow,
  mapQaScheduleRow,
  qaAuditItemToRow,
} from "./qaAuditApi";
import {
  nextQaDueDate,
  qaQuarterMonths,
  qaUndecidedItems,
  raiseQaDisputeState,
  rankQaSites,
  resolveQaDisputeState,
  scoreQaAudit,
  scoreQaItemState,
  type QaAudit,
  type QaAuditItemState,
  type QaAuditSchedule,
  type QaAutoVerifyContext,
  type QaPhotoInput,
  type QaRankedSite,
} from "./qaAudit";
import {
  applyWellWaterDefault,
  blankSiteReview,
  buildPreSurveyRow,
  canEditSiteReview,
  monthlySafetyOnFile,
  normalizeSiteFacts,
  normalizeSiteReview,
  type SiteFacts,
} from "./siteReview";
import { agencyStateCode, formatSiteAddressLine, siteLocationFrom, type SiteAddressParts } from "./siteAddress";
import {
  blobToDataUrl,
  canManageAgencyLogo,
  validateLogoFile,
} from "./branding";
import {
  applyItem21,
  applyItemAnswer,
  blankItemNumbers,
  buildChecklistItems,
  computeItem21,
  weekOfSundayIso,
  ITEM_21_KEY,
  type TrainingReadiness,
} from "./hmChecklist";
import {
  buildWeeklyChecklistPdf,
  buildWeeklyServiceLogPdf,
  weeklyChecklistPdfName,
  weeklyServiceLogPdfName,
} from "../pdf/hmChecklistPdf";
import {
  buildHmChecklistsPdf,
  buildServiceLogsPdf,
  hmChecklistsFileName,
  serviceLogsFileName,
} from "../pdf/checklistsPdf";
import {
  buildDrillSchedulePdf,
  drillScheduleFileName,
} from "../pdf/drillSchedulePdf";
import { drillExportScopeLabel, drillScheduleYearSummary } from "./drillSchedule";
import {
  buildDrillsMonthPdf,
  buildEquipmentMonthPdf,
  buildSafetyMonthPdf,
  drillsFileName,
  equipmentFileName,
  safetyFileName,
} from "../pdf/monthlyChecksPdf";
import {
  buildPreSurveyPdf,
  buildSiteReviewPdf,
  preSurveyFileName,
  siteReviewFileName,
} from "../pdf/siteReviewPdf";
import {
  CLINICAL_RENEWAL_COLUMNS,
  EMERGENCY_DRILL_COLUMNS,
  EQUIPMENT_MONTH_LOG_COLUMNS,
  HOME_SAFETY_REPORT_COLUMNS,
  MEDICATION_COLUMNS,
  OBLIGATION_COLUMNS,
  OBLIGATION_SIGNATURE_COLUMNS,
  TRAINING_CHECKLIST_COLUMNS,
  mapAdaptiveEquipment,
  mapAppointment,
  mapConsultationForm,
  mapChartFile,
  mapClinicalRenewal,
  mapEmergencyDrill,
  mapEquipmentMonthLog,
  mapHomeSafetyReport,
  mapMedication,
  mapMedicationOrder,
  mapMedicationReconciliation,
  mapMedicationReconciliationItem,
  mapObligation,
  mapObligationSignature,
  mapDelegationForm,
  mapSiteReview,
  mapTrainingChecklist,
  obligationPatch,
  profileFromRow,
} from "./hostedMappers";
import {
  buildReconciliationChecklist,
  compareOrderExpiry,
  daysUntilReview,
  assertPrescriptionUpload,
  isReconciliationTrigger,
  activeOrderFor,
  medicationStaysOnMar,
  missingScriptMessage,
  orderExpiry,
  projectOrderToMedication,
  validateOrderInput,
  validateReconciliationItems,
} from "./medicationOrders";
import { medicationOrderReminders } from "./medicationOrderReminders";
import {
  AllergyConflictError,
  allergySaveConflicts,
  medicationAllergyAlert,
  orderAllergyReview,
  type AllergyReview,
  allergyOverrideLogDetail,
  allergyWarningLogDetail,
  conflictAllergens,
  findAllergyConflicts,
  type AllergyConflict,
} from "./medicationAllergy";
// LIFEPATH-P2: training engine seeds + pure gate logic (supporting import for the P2 markers).
import {
  TRAINING_TOPICS,
  TRAINING_TOPIC_BY_ID,
  individualChecklistTopics,
  planUpdateRetrainingTopicIds,
  renderTopicTitle,
  siteChecklistTopics,
} from "../features/training/topics";
import {
  computeNextDueOn,
  evaluateInRatioGate,
  LOCKED_TRAINING_SHEET_MESSAGE,
  lineStatusWithSignoff,
  resolveRequirementStatus,
  sumHours,
  validateHoursWaiverInput,
  validateTrainingLineInput,
  trainingDueOnFrom,
} from "../features/training/gate";
import {
  completionRefusal,
  validateCompletionDate,
  validateCourseInput,
} from "../features/training/courseCatalog";

import { mapReadinessSources, type ReadinessSources } from "./readinessEvidence";

const BUCKET = "agency-documents";
const CHART_BUCKET = "care-plan-docs";
const ASSETS_BUCKET = "agency-assets";
const PHOTOS_BUCKET = "individual-photos";
/** Long enough for a shift. PhotoLinks reuses one for its first hour. */
const PHOTO_LINK_SECONDS = 8 * 60 * 60;

/** T455: public.preview_individual_transfer → TransferPreview. */
export function mapTransferPreview(row: Record<string, unknown>): TransferPreview {
  const num = (value: unknown) => Number(value ?? 0) || 0;
  const moves = (row.moves ?? {}) as Record<string, unknown>;
  const stays = (row.stays ?? {}) as Record<string, unknown>;
  return {
    individualId: String(row.individual_id ?? ""),
    fromSiteId: String(row.from_site_id ?? ""),
    fromSiteName: String(row.from_site_name ?? ""),
    sites: ((row.sites ?? []) as Record<string, unknown>[]).map((site) => ({
      id: String(site.id),
      name: String(site.name ?? ""),
      people: num(site.people),
      cap: num(site.cap),
      full: Boolean(site.full),
      staff: num(site.staff),
    })),
    moves: {
      medications: num(moves.medications),
      consents: num(moves.consents),
      documents: num(moves.documents),
      lifeEvents: num(moves.life_events),
      openItems: num(moves.open_items),
    },
    stays: {
      personAssignments: num(stays.person_assignments),
      delegations: num(stays.delegations),
    },
  };
}

/** T456: public.preview_individual_discharge → DischargePreview. */
export function mapDischargePreview(row: Record<string, unknown>): DischargePreview {
  const num = (value: unknown) => Number(value ?? 0) || 0;
  const closes = (row.closes ?? {}) as Record<string, unknown>;
  const kept = (row.kept ?? {}) as Record<string, unknown>;
  return {
    individualId: String(row.individual_id ?? ""),
    siteId: String(row.site_id ?? ""),
    siteName: String(row.site_name ?? ""),
    sitePeople: num(row.site_people),
    siteCap: num(row.site_cap),
    closes: {
      medications: num(closes.medications),
      personAssignments: num(closes.person_assignments),
      delegations: num(closes.delegations),
    },
    kept: { documents: num(kept.documents), notes: num(kept.notes) },
    openItems: ((row.open_items ?? []) as Record<string, unknown>[]).map((item) => ({
      kind: String(item.kind ?? "requirement") as DischargeOpenItem["kind"],
      label: String(item.label ?? ""),
      status: String(item.status ?? ""),
    })),
  };
}

/** T456: public.discharge_individual → DischargeResult. */
export function mapDischargeResult(row: Record<string, unknown>): DischargeResult {
  const num = (value: unknown) => Number(value ?? 0) || 0;
  const closed = (row.closed ?? {}) as Record<string, unknown>;
  return {
    dischargeId: String(row.discharge_id ?? ""),
    individualId: String(row.individual_id ?? ""),
    siteId: String(row.site_id ?? ""),
    siteName: String(row.site_name ?? ""),
    reasonKey: String(row.reason_key ?? ""),
    reason: String(row.reason ?? ""),
    note: String(row.note ?? ""),
    closed: {
      personAssignments: num(closed.person_assignments),
      delegations: num(closed.delegations),
      medications: num(closed.medications),
    },
  };
}

/** T456: public.preview_individual_readmission → ReadmitPreview. */
export function mapReadmitPreview(row: Record<string, unknown>): ReadmitPreview {
  const num = (value: unknown) => Number(value ?? 0) || 0;
  return {
    individualId: String(row.individual_id ?? ""),
    lastSiteId: String(row.last_site_id ?? ""),
    lastSiteName: String(row.last_site_name ?? ""),
    sites: ((row.sites ?? []) as Record<string, unknown>[]).map((site) => ({
      id: String(site.id),
      name: String(site.name ?? ""),
      people: num(site.people),
      cap: num(site.cap),
      full: Boolean(site.full),
      staff: num(site.staff),
    })),
  };
}

/** T455: public.transfer_individual → TransferResult. */
export function mapTransferResult(row: Record<string, unknown>): TransferResult {
  const num = (value: unknown) => Number(value ?? 0) || 0;
  const moved = (row.moved ?? {}) as Record<string, unknown>;
  return {
    transferId: String(row.transfer_id ?? ""),
    individualId: String(row.individual_id ?? ""),
    fromSiteId: String(row.from_site_id ?? ""),
    fromSiteName: String(row.from_site_name ?? ""),
    toSiteId: String(row.to_site_id ?? ""),
    toSiteName: String(row.to_site_name ?? ""),
    reason: String(row.reason ?? ""),
    moved: {
      requirements: num(moved.requirements),
      documentUploads: num(moved.document_uploads),
      lifeEvents: num(moved.life_events),
      ispPrograms: num(moved.isp_programs),
    },
  };
}

function throwIf(error: { message: string } | null | undefined, fallback: string) {
  if (error) throw new Error(error.message || fallback);
}

/** T687: the database's refusal of an unconfirmed overlap, as the error the forms ask about. */
function throwIfAppointmentOverlap(error: { code?: string; message: string } | null | undefined) {
  if (error?.code === "23P01") throw new AppointmentOverlapError(error.message);
}

/** Sent only for a confirmed overlap; the server writes its own time and person. */
function overlapConfirmation(draft: AppointmentDraft) {
  return draft.overlapConfirmed ? { overlap_confirmed_at: new Date().toISOString() } : {};
}

/**
 * X6: the consultation form this visit books the follow-up for. Sent only
 * when the draft changes it (current: what the row holds now), so every
 * other save leaves the column alone.
 * The database checks the form is this Individual's
 * (private.appointment_follow_up_link).
 */
function followUpLinkColumn(draft: AppointmentDraft, current: string | null = null) {
  if (draft.followUpForFormId === undefined) return {};
  if ((draft.followUpForFormId ?? null) === current) return {};
  return { follow_up_for_form_id: draft.followUpForFormId ?? null };
}

/** A PostgREST "column not found" (a column whose migration is not applied yet). */
function isMissingColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST204" || error.code === "42703" || /could not find the '.*' column/i.test(error.message ?? "");
}

/** A PostgREST "function not found" (an RPC whose migration is not applied yet). */
function isMissingRpc(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return error.code === "PGRST202" || error.code === "42883" || /could not find the function/i.test(error.message ?? "");
}

/**
 * Messaging (T2): never surface database text. Only refusals the messaging
 * RPCs raise themselves as plain sentences (errcode P0001) pass through;
 * anything else — RLS, constraint, network — shows the caller's plain
 * fallback and logs the detail for support.
 */
function throwMessagingIf(
  error: { message?: string; code?: string } | null | undefined,
  fallback: string,
) {
  if (!error) return;
  const message = error.message ?? "";
  if (error.code === "P0001" && message && !isRawErrorText(message)) {
    throw new Error(message);
  }
  console.error("[messaging]", fallback, error);
  throw new Error(fallback);
}

/**
 * The correct_med_dose_mark RPC raises DOSE_MARK_CONFLICT (errcode
 * P0001) when its compare-and-set matches zero rows — another corrector
 * wrote first. PostgREST surfaces the exception text in `message` and
 * the DETAIL in `details`; accept the token in either.
 */
function isDoseMarkConflict(error: unknown): boolean {
  const parts = error as { message?: unknown; details?: unknown } | null;
  return [parts?.message, parts?.details].some(
    (part) => typeof part === "string" && part.includes("DOSE_MARK_CONFLICT"),
  );
}

function asRole(value: string): AppRole {
  if (
    value === "administrator" ||
    value === "manager" ||
    value === "dsp" ||
    value === "nurse" ||
    value === "hr" ||
    value === "auditor"
  ) {
    return value;
  }
  return "dsp";
}

/**
 * What the busiest reads download. Name a column here when a screen starts to
 * use it; the types (NotificationRow, TrainingLine) leave out the rest.
 */
const NOTIFICATION_COLUMNS =
  "id, user_id, type, title, body, deep_link, entity_type, entity_id, read_at, created_at";
const TRAINING_LINE_COLUMNS =
  "id, user_id, topic_id, individual_id, site_id, source, status, due_on, title_snapshot";
/** metadata stays behind: a role change stores two whole permission maps there. */
const ACTIVITY_COLUMNS = "id, action, detail, created_at, individual_id:metadata->individual_id";

function hostedActivity(
  event: Record<string, unknown>,
  nameOf: (individualId: string) => string | null = () => null,
): Activity {
  return {
    id: event.id as string,
    text: activityLabel(String(event.action)),
    // D68 retest: assignment entries read without dates and name the
    // Individual for a viewer who may read them (staffAssignmentActivityDetail).
    detail: staffAssignmentActivityDetail(
      String(event.action),
      (event.detail as string) ?? "",
      { individual_id: event.individual_id },
      nameOf,
    ),
    time: event.created_at as string,
    kind: activityKind(String(event.action)),
  };
}

function activityKind(action: string): Activity["kind"] {
  if (action.includes("complete") || action.includes("signed")) return "complete";
  if (action.includes("review") || action.includes("approved")) return "review";
  if (action.includes("overdue")) return "alert";
  return "document";
}

/** "No such table": the app is ahead of the T791 migration. */
function fallPromptTableMissing(error: { code?: string } | null): boolean {
  return error?.code === "PGRST205" || error?.code === "42P01";
}

/** PostgREST / Postgres "no such column" for shift_notes.ai_draft_id (pre-migration). */
export function aiDraftColumnMissing(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (error.code === "PGRST204" || error.code === "42703") && /ai_draft_id/.test(error.message ?? "");
}

/**
 * Invoke a Supabase edge function and surface application errors faithfully.
 * supabase-js surfaces non-2xx responses as FunctionsHttpError with the
 * structured body on `error.context`; this helper parses `{error, code}` so
 * the UI can act on machine-readable codes (e.g. `reauth_required` opens the
 * password sheet). A 200 response carrying an error envelope is handled too.
 */
async function invokeEdgeFunction<T>(
  client: SupabaseClient,
  name: string,
  body: Record<string, unknown>,
): Promise<T> {
  const { data, error } = await client.functions.invoke(name, { body });
  if (!error) {
    if (data && typeof data === "object" && "error" in data) {
      throw edgeErrorFromBody(data as { error?: unknown; code?: unknown }, undefined);
    }
    return data as T;
  }
  if (error instanceof FunctionsHttpError) {
    try {
      const bodyText = await error.context.text();
      const parsed = bodyText ? (JSON.parse(bodyText) as { error?: unknown; code?: unknown }) : {};
      throw edgeErrorFromBody(parsed, error);
    } catch (err) {
      if (err instanceof EdgeFunctionError || err instanceof ReauthRequiredError) throw err;
      // Body wasn't JSON — fall through to the generic message below.
    }
  }
  throw new Error(error.message ?? "The signature service is unavailable.");
}

/**
 * Map an edge-function `{error, code}` body to the matching client error.
 * Exported for contract tests: the UI opens the password sheet exactly when
 * the server answers code "reauth_required".
 */
export function edgeErrorFromBody(
  parsed: { error?: unknown; code?: unknown },
  cause: unknown,
): Error {
  const message =
    typeof parsed.error === "string" && parsed.error
      ? parsed.error
      : "The signature service returned an unexpected response.";
  const code = typeof parsed.code === "string" ? parsed.code : undefined;
  if (code === "reauth_required") {
    const err = new ReauthRequiredError(message);
    (err as { cause?: unknown }).cause = cause;
    return err;
  }
  const err = new EdgeFunctionError(message, code);
  (err as { cause?: unknown }).cause = cause;
  return err;
}

function mapQaAuditorGrantRow(row: Record<string, unknown>): QaAuditorGrant {
  return {
    id: String(row.id),
    agencyId: String(row.agency_id),
    staffId: String(row.staff_id),
    grantedBy: row.granted_by ? String(row.granted_by) : null,
    grantedAt: String(row.granted_at),
    revokedAt: row.revoked_at ? String(row.revoked_at) : null,
    revokedBy: row.revoked_by ? String(row.revoked_by) : null,
  };
}

export class HostedApi implements ComplyraApi {
  async getCareScreeningData(individualId?: string): Promise<CareScreeningData> {
    const session = await this.requireSession();
    const {data, error} = await this.client.rpc('get_care_screening_data', {p_agency_id: session.agencyId, p_individual_id: individualId ?? null});
    throwIf(error, 'Could not load care records.');
    return data as CareScreeningData;
  }
  async mutateCareScreening(input: CareAction) {
    const session = await this.requireSession();
    const {error} = await this.client.rpc('mutate_care_screening', {p_agency_id: session.agencyId, p_input: input});
    throwIf(error, 'Could not save care records.');
  }
  async sweepCareScreening() {
    const session = await this.requireSession();
    const {error} = await this.client.rpc('sweep_care_screening', {p_agency_id: session.agencyId});
    throwIf(error, 'Could not refresh care reminders.');
  }
  /** Roles, requirements, agency rules and settings already read by this tab. */
  private readonly reference: ReferenceCache;

  /**
   * The signed-in person, looked up once and shared (full test,
   * 2026-12-05). Each lookup is four server calls, and nearly every method
   * starts with one, so Audit Me alone ran 34 lookups (~18 seconds). The
   * lookup is shared while in flight, kept for SESSION_REUSE_MS, and
   * dropped on any sign-in state change and after writes that change what
   * the session holds. Row-level security still checks every request.
   */
  private sessionLookup: { at: number; promise: Promise<SessionUser | null> } | null = null;
  private static readonly SESSION_REUSE_MS = 15_000;
  /** An ended session leaves the screen within 12 seconds (verify-local-hosted.ts). */
  private static readonly SESSION_CHECK_MS = 10_000;

  constructor(private readonly client: SupabaseClient) {
    this.reference = referenceCacheFor(client);
    client.auth?.onAuthStateChange?.((event, session) => {
      // SIGNED_IN also comes each time the same person returns to the tab.
      this.reference.signedInAs(event === "SIGNED_OUT" ? undefined : session?.user?.id);
      if (event !== "TOKEN_REFRESHED" && event !== "INITIAL_SESSION") {
        this.forgetSession();
      }
    });
  }

  private forgetSession() {
    this.sessionLookup = null;
  }

  /**
   * Every write that changes reference data goes through here, so the next
   * read asks the server. Also when the write fails: it may have got through.
   */
  private async changing<T>(kinds: ReferenceKind[], write: PromiseLike<T>): Promise<T> {
    try {
      return await write;
    } finally {
      this.reference.forget(...kinds);
    }
  }

  /** Another tab saved something. */
  forgetReferenceData() {
    this.reference.forgetAll();
  }

  /** Runs when reference data on screen turns out to have been changed elsewhere. */
  watchReferenceData(onChange: () => void) {
    return this.reference.onChange(() => {
      this.forgetSession();
      onChange();
    });
  }

  // ── LIFE EVENTS — per-Individual timeline (hosted) ────────────────────
  // Mirrors LocalApi semantics exactly. The DB layer backstops everything
  // (supabase/migrations/20261027190000_life_events.sql): RLS scopes reads
  // to Individual readers, writes to the editor roles in scope, voids are
  // reasoned updates, and there is no delete path. No notifications are
  // emitted here — life events are context, not compliance.

  private lifeEventFromRow(row: Record<string, unknown>): LifeEventRow {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      individualId: row.individual_id as string,
      eventDate: row.event_date as string,
      category: row.category as string,
      title: row.title as string,
      note: (row.note as string) ?? "",
      relatedGerId: (row.related_ger_id as string | null) ?? null,
      recordedBy: row.recorded_by as string,
      createdAt: row.created_at as string,
      updatedBy: (row.updated_by as string | null) ?? null,
      updatedAt: (row.updated_at as string | null) ?? null,
      voidedBy: (row.voided_by as string | null) ?? null,
      voidedAt: (row.voided_at as string | null) ?? null,
      voidReason: (row.void_reason as string | null) ?? null,
    };
  }

  private async lifeEventNames(userIds: string[]) {
    const names = new Map<string, string>();
    const unique = [...new Set(userIds.filter(Boolean))];
    if (!unique.length) return names;
    const { data } = await this.client
      .from("profiles")
      .select("id, full_name")
      .in("id", unique);
    for (const row of data ?? []) {
      const record = row as { id: string; full_name: string };
      names.set(record.id, record.full_name);
    }
    return names;
  }

  private async lifeEventView(row: LifeEventRow) {
    const names = await this.lifeEventNames(
      [row.recordedBy, row.updatedBy, row.voidedBy].filter(
        (id): id is string => Boolean(id),
      ),
    );
    return toLifeEventView(row, (userId) => names.get(userId) ?? "Staff member");
  }

  private assertLifeEventEditor(session: SessionUser) {
    if (!canRecordLifeEvents(session)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  /** Every staff_assignments row in the agency, mapped to the app shape. */
  private async agencyAssignments(agencyId: string): Promise<StaffAssignment[]> {
    const { data } = await this.client
      .from("staff_assignments")
      .select("*")
      .eq("agency_id", agencyId);
    return (data ?? []).map((row) => {
      const record = row as Record<string, unknown>;
      return {
        id: record.id as string,
        agencyId: record.agency_id as string,
        userId: record.user_id as string,
        individualId: (record.individual_id as string | null) ?? null,
        siteId: (record.site_id as string | null) ?? null,
        startsOn: record.starts_on as string,
        endsOn: (record.ends_on as string | null) ?? null,
      };
    });
  }

  /** Lightweight Individual refs (id + site) for assignment resolution. */
  private async agencyIndividualRefs(
    agencyId: string,
  ): Promise<{ id: string; siteId: string }[]> {
    const { data } = await this.client
      .from("individuals")
      .select("id, site_id")
      .eq("agency_id", agencyId);
    return (data ?? []).map((row) => {
      const record = row as Record<string, unknown>;
      return { id: record.id as string, siteId: record.site_id as string };
    });
  }

  /** The Individual, if this session may read them; otherwise throws. */
  private async assertLifeEventReadable(
    session: SessionUser,
    individualId: string,
  ) {
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const assignments = await this.agencyAssignments(session.agencyId);
    if (!canReadIndividual(session, person, assignments, [person])) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    return person;
  }

  private async requireLifeEventRow(session: SessionUser, lifeEventId: string) {
    const { data, error } = await this.client
      .from("life_events")
      .select("*")
      .eq("id", lifeEventId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(error, "Could not load that life event.");
    if (!data) throw new Error("Life event not found.");
    return this.lifeEventFromRow(data as Record<string, unknown>);
  }

  async listLifeEvents(individualId: string) {
    const session = await this.requireSession();
    try {
      await this.assertLifeEventReadable(session, individualId);
    } catch {
      return [];
    }
    const { data, error } = await this.client
      .from("life_events")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .is("voided_at", null)
      .order("event_date", { ascending: false })
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load life events.");
    const rows = (data ?? []).map((row) =>
      this.lifeEventFromRow(row as Record<string, unknown>),
    );
    const names = await this.lifeEventNames(
      rows.flatMap((row) =>
        [row.recordedBy, row.updatedBy, row.voidedBy].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    return sortLifeEvents(rows).map((row) =>
      toLifeEventView(row, (userId) => names.get(userId) ?? "Staff member"),
    );
  }

  async createLifeEvent(input: {
    individualId: string;
    eventDate: string;
    category: string;
    title: string;
    note?: string;
    relatedGerId?: string | null;
  }) {
    const session = await this.requireSession();
    this.assertLifeEventEditor(session);
    const person = await this.assertLifeEventReadable(session, input.individualId);
    const draft = validateLifeEventDraft(input);
    const { data, error } = await this.client
      .from("life_events")
      .insert({
        agency_id: session.agencyId,
        site_id: person.siteId,
        individual_id: person.id,
        event_date: draft.eventDate,
        category: draft.category,
        title: draft.title,
        note: draft.note,
        related_ger_id: draft.relatedGerId,
        recorded_by: session.userId,
      })
      .select("*")
      .single();
    throwIf(error, "Could not save that life event.");
    return this.lifeEventView(
      this.lifeEventFromRow(data as Record<string, unknown>),
    );
  }

  async updateLifeEvent(lifeEventId: string, patch: LifeEventDraft) {
    const session = await this.requireSession();
    this.assertLifeEventEditor(session);
    const existing = await this.requireLifeEventRow(session, lifeEventId);
    if (existing.voidedAt) {
      throw new Error("A voided life event cannot be changed.");
    }
    await this.assertLifeEventReadable(session, existing.individualId);
    const draft = validateLifeEventDraft(patch);
    const { data, error } = await this.client
      .from("life_events")
      .update({
        event_date: draft.eventDate,
        category: draft.category,
        title: draft.title,
        note: draft.note,
        related_ger_id: draft.relatedGerId,
      })
      .eq("id", existing.id)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(error, "Could not update that life event.");
    return this.lifeEventView(
      this.lifeEventFromRow(data as Record<string, unknown>),
    );
  }

  async voidLifeEvent(lifeEventId: string, reason: string) {
    const session = await this.requireSession();
    this.assertLifeEventEditor(session);
    const existing = await this.requireLifeEventRow(session, lifeEventId);
    if (existing.voidedAt) {
      throw new Error("That life event is already voided.");
    }
    await this.assertLifeEventReadable(session, existing.individualId);
    const voidReason = validateVoidReason(reason);
    const { data, error } = await this.client
      .from("life_events")
      .update({
        voided_at: new Date().toISOString(),
        voided_by: session.userId,
        void_reason: voidReason,
      })
      .eq("id", existing.id)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(error, "Could not void that life event.");
    return this.lifeEventView(
      this.lifeEventFromRow(data as Record<string, unknown>),
    );
  }

  // ── HOUSE CARD — per-home petty cash ledger (hosted) ───────────────
  // Mirrors LocalApi semantics exactly. The DB backstops everything
  // (supabase/migrations/20261029130000_house_card.sql): RLS scopes reads
  // to the ledger's reader roles at readable sites, writes to the
  // recorder roles in scope, voids are reasoned updates, and there is no
  // delete path. Until that migration is applied these queries fail and
  // the House Card tab shows its own contained error state.

  private houseCardFromRow(row: Record<string, unknown>): HouseCardEntryRow {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      entryDate: String(row.entry_date).slice(0, 10),
      kind: row.kind as HouseCardEntryRow["kind"],
      location: (row.location as string) ?? "",
      amountCents: Number(row.amount_cents),
      category: (row.category as HouseCardEntryRow["category"]) ?? null,
      individualId: (row.individual_id as string | null) ?? null,
      note: (row.note as string) ?? "",
      receiptPhoto:
        (row.receipt_photo as HouseCardReceiptPhoto | null) ?? null,
      recordedBy: row.recorded_by as string,
      recordedByName: (row.recorded_by_name as string) ?? "",
      recordedByRole: (row.recorded_by_role as string) ?? "",
      createdAt: row.created_at as string,
      voidedBy: (row.voided_by as string | null) ?? null,
      voidedAt: (row.voided_at as string | null) ?? null,
      voidReason: (row.void_reason as string | null) ?? null,
      replacesEntryId: (row.replaces_entry_id as string | null) ?? null,
      replacedByEntryId: (row.replaced_by_entry_id as string | null) ?? null,
    };
  }

  private houseCardCloseFromRow(
    row: Record<string, unknown>,
  ): HouseCardMonthClose {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      month: String(row.month).slice(0, 7),
      closingBalanceCents: Number(row.closing_balance_cents),
      printedName: (row.printed_name as string) ?? "",
      signatureText: (row.signature_text as string) ?? "",
      signedBy: row.signed_by as string,
      signedByName: (row.signed_by_name as string) ?? "",
      signedAt: row.signed_at as string,
      createdAt: row.created_at as string,
    };
  }

  private assertHouseCardViewer(session: SessionUser) {
    if (!canViewHouseCard(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private assertHouseCardRecorder(session: SessionUser) {
    if (!canRecordHouseCard(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  /** The home must exist in the agency AND sit inside the session's scope. */
  private async assertHouseCardSite(session: SessionUser, siteId: string) {
    await this.assertSiteInAgency(session, siteId);
    if (!canAccessSite(session, siteId)) {
      throw new Error("Home not found.");
    }
  }

  private async houseCardClosesFor(session: SessionUser, siteId: string) {
    const { data, error } = await this.client
      .from("house_card_month_closes")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .order("month", { ascending: false });
    throwIf(error, "Could not load the house card sign-offs.");
    return (data ?? []).map((row) =>
      this.houseCardCloseFromRow(row as Record<string, unknown>),
    );
  }

  private async houseCardViewList(
    session: SessionUser,
    rows: HouseCardEntryRow[],
    closes: HouseCardMonthClose[],
  ): Promise<HouseCardEntryView[]> {
    const names = await this.lifeEventNames(
      rows.flatMap((row) =>
        [row.recordedBy, row.voidedBy].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    const individualIds = [
      ...new Set(
        rows
          .map((row) => row.individualId)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
    const individualNames = new Map<string, string>();
    if (individualIds.length) {
      const { data } = await this.client
        .from("individuals")
        .select("id, full_name")
        .eq("agency_id", session.agencyId)
        .in("id", individualIds);
      for (const row of data ?? []) {
        const record = row as { id: string; full_name: string };
        individualNames.set(record.id, record.full_name);
      }
    }
    return rows.map((row) =>
      toHouseCardEntryView(
        row,
        row.individualId
          ? (individualNames.get(row.individualId) ?? "Former Individual")
          : null,
        (userId) => names.get(userId) ?? row.recordedByName ?? "Staff member",
        closeForMonth(closes, monthKeyFrom(row.entryDate)),
      ),
    );
  }

  private async houseCardIndividualOrThrow(
    session: SessionUser,
    siteId: string,
    individualId: string,
  ) {
    const { data, error } = await this.client
      .from("individuals")
      .select("id, site_id")
      .eq("id", individualId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(error, "Could not verify the Individual.");
    if (!data || (data as { site_id: string }).site_id !== siteId) {
      throw new Error("That Individual is not part of this home.");
    }
  }

  private async assertHouseCardMonthOpen(
    session: SessionUser,
    siteId: string,
    entryDate: string,
  ) {
    const month = monthKeyFrom(entryDate);
    const { data, error } = await this.client
      .from("house_card_month_closes")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .eq("month", month)
      .maybeSingle();
    throwIf(error, "Could not check whether the month is closed.");
    if (data) throw new Error(closedMonthMessage(monthLabel(month)));
  }

  async listHouseCardEntries(siteId: string) {
    const session = await this.requireSession();
    this.assertHouseCardViewer(session);
    await this.assertHouseCardSite(session, siteId);
    const { data, error } = await this.client
      .from("house_card_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .order("entry_date", { ascending: true })
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load the house card ledger.");
    const rows = (data ?? []).map((row) =>
      this.houseCardFromRow(row as Record<string, unknown>),
    );
    const closes = await this.houseCardClosesFor(session, siteId);
    return this.houseCardViewList(session, rows, closes);
  }

  async createHouseCardEntry(
    input: { siteId: string } & HouseCardEntryDraft,
  ) {
    const session = await this.requireSession();
    this.assertHouseCardRecorder(session);
    await this.assertHouseCardSite(session, input.siteId);
    const draft = validateHouseCardDraft(input, centralTodayIso());
    if (draft.individualId) {
      await this.houseCardIndividualOrThrow(
        session,
        input.siteId,
        draft.individualId,
      );
    }
    await this.assertHouseCardMonthOpen(session, input.siteId, draft.entryDate);
    const { data, error } = await this.client
      .from("house_card_entries")
      .insert({
        agency_id: session.agencyId,
        site_id: input.siteId,
        entry_date: draft.entryDate,
        kind: draft.kind,
        location: draft.location,
        amount_cents: draft.amountCents,
        category: draft.category,
        individual_id: draft.individualId,
        note: draft.note,
        receipt_photo: draft.receiptPhoto,
        recorded_by: session.userId,
        recorded_by_name: session.fullName,
        recorded_by_role: session.roleKey,
      })
      .select("*")
      .single();
    throwIf(error, "Could not save that house card entry.");
    const row = this.houseCardFromRow(data as Record<string, unknown>);
    const closes = await this.houseCardClosesFor(session, input.siteId);
    const [view] = await this.houseCardViewList(session, [row], closes);
    return view;
  }

  async voidHouseCardEntry(
    entryId: string,
    reason: string,
    replacement?: ({ siteId: string } & HouseCardEntryDraft) | null,
  ) {
    const session = await this.requireSession();
    this.assertHouseCardRecorder(session);
    const { data: existingData, error: fetchError } = await this.client
      .from("house_card_entries")
      .select("*")
      .eq("id", entryId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(fetchError, "Could not load that house card entry.");
    if (!existingData) throw new Error("House card entry not found.");
    const existing = this.houseCardFromRow(
      existingData as Record<string, unknown>,
    );
    await this.assertHouseCardSite(session, existing.siteId);
    // Voiding is a manager action (simulation batch 9): anyone who can
    // close the month may void any entry; a recorder may void only
    // their OWN entry (the quick-entry Undo and self-correction path) —
    // never another staff member's.
    if (
      !canCloseHouseCardMonth(session.roleKey) &&
      existing.recordedBy !== session.userId
    ) {
      throw new Error(
        "Only a manager can void another staff member's entry. Ask your house manager to void it.",
      );
    }
    if (existing.voidedAt) {
      throw new Error("That entry is already voided.");
    }
    const voidReason = validateHouseCardVoidReason(reason);

    // Validate + insert the replacement BEFORE voiding, so a failed
    // replacement never leaves a half-applied correction behind.
    let replacementRow: HouseCardEntryRow | null = null;
    if (replacement) {
      if (replacement.siteId !== existing.siteId) {
        throw new Error("The replacement must belong to the same home.");
      }
      const draft = validateHouseCardDraft(replacement, centralTodayIso());
      if (draft.individualId) {
        await this.houseCardIndividualOrThrow(
          session,
          existing.siteId,
          draft.individualId,
        );
      }
      if (monthKeyFrom(draft.entryDate) !== monthKeyFrom(existing.entryDate)) {
        await this.assertHouseCardMonthOpen(
          session,
          existing.siteId,
          draft.entryDate,
        );
      }
      const { data, error } = await this.client
        .from("house_card_entries")
        .insert({
          agency_id: session.agencyId,
          site_id: existing.siteId,
          entry_date: draft.entryDate,
          kind: draft.kind,
          location: draft.location,
          amount_cents: draft.amountCents,
          category: draft.category,
          individual_id: draft.individualId,
          note: draft.note,
          receipt_photo: draft.receiptPhoto,
          recorded_by: session.userId,
          recorded_by_name: session.fullName,
          recorded_by_role: session.roleKey,
          replaces_entry_id: existing.id,
        })
        .select("*")
        .single();
      throwIf(error, "Could not save the replacement entry.");
      replacementRow = this.houseCardFromRow(data as Record<string, unknown>);
    }

    const { data, error } = await this.client
      .from("house_card_entries")
      .update({
        voided_at: new Date().toISOString(),
        voided_by: session.userId,
        void_reason: voidReason,
        replaced_by_entry_id: replacementRow?.id ?? null,
      })
      .eq("id", existing.id)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(error, "Could not void that entry.");
    const voidedRow = this.houseCardFromRow(data as Record<string, unknown>);
    const closes = await this.houseCardClosesFor(session, existing.siteId);
    const views = await this.houseCardViewList(
      session,
      replacementRow ? [voidedRow, replacementRow] : [voidedRow],
      closes,
    );
    return {
      voided: views[0],
      replacement: replacementRow ? views[1] : null,
    };
  }

  async listHouseCardMonthCloses(siteId: string) {
    const session = await this.requireSession();
    this.assertHouseCardViewer(session);
    await this.assertHouseCardSite(session, siteId);
    return this.houseCardClosesFor(session, siteId);
  }

  async closeHouseCardMonth(input: {
    siteId: string;
    month: string;
    signatureText: string;
  }) {
    const session = await this.requireSession();
    if (!canCloseHouseCardMonth(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    await this.assertHouseCardSite(session, input.siteId);
    const month = validateHouseCardMonth(input.month);
    const signatureText = validateHouseCardSignature(input.signatureText);
    const closes = await this.houseCardClosesFor(session, input.siteId);
    if (closeForMonth(closes, month)) {
      throw new Error(`${monthLabel(month)} is already closed and signed.`);
    }
    const { data: entryData, error: entryError } = await this.client
      .from("house_card_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", input.siteId)
      .lte("entry_date", monthEndIso(month));
    throwIf(entryError, "Could not total the month before closing it.");
    const entries = (entryData ?? []).map((row) =>
      this.houseCardFromRow(row as Record<string, unknown>),
    );
    const { data, error } = await this.client
      .from("house_card_month_closes")
      .insert({
        agency_id: session.agencyId,
        site_id: input.siteId,
        month,
        closing_balance_cents: balanceThroughCents(entries, monthEndIso(month)),
        printed_name: session.fullName,
        signature_text: signatureText,
        signed_by: session.userId,
        signed_by_name: session.fullName,
      })
      .select("*")
      .single();
    throwIf(error, "Could not close the month.");
    return this.houseCardCloseFromRow(data as Record<string, unknown>);
  }

  // ── PERSONAL SPENDING — one Individual's own money (hosted) ────────
  // Mirrors LocalApi semantics exactly. The DB backstops everything
  // (supabase/migrations/20261029130100_personal_spending.sql): RLS
  // scopes reads and writes through private.can_read_individual plus
  // the reader/recorder role lists, voids are reasoned updates, and
  // there is no delete path. Until that migration is applied these
  // queries fail and the chart section shows its own contained error
  // state. SEPARATE from the house card: different tables, different
  // money, no shared rows.

  private personalSpendingFromRow(
    row: Record<string, unknown>,
  ): PersonalSpendingEntryRow {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      individualId: row.individual_id as string,
      entryDate: String(row.entry_date).slice(0, 10),
      kind: row.kind as PersonalSpendingEntryRow["kind"],
      location: (row.location as string) ?? "",
      purpose: (row.purpose as string) ?? "",
      amountCents: Number(row.amount_cents),
      note: (row.note as string) ?? "",
      receiptPhoto:
        (row.receipt_photo as PersonalSpendingReceiptPhoto | null) ?? null,
      recordedBy: row.recorded_by as string,
      recordedByName: (row.recorded_by_name as string) ?? "",
      recordedByRole: (row.recorded_by_role as string) ?? "",
      createdAt: row.created_at as string,
      voidedBy: (row.voided_by as string | null) ?? null,
      voidedAt: (row.voided_at as string | null) ?? null,
      voidReason: (row.void_reason as string | null) ?? null,
      replacesEntryId: (row.replaces_entry_id as string | null) ?? null,
      replacedByEntryId: (row.replaced_by_entry_id as string | null) ?? null,
    };
  }

  private personalSpendingCloseFromRow(
    row: Record<string, unknown>,
  ): PersonalSpendingMonthClose {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      individualId: row.individual_id as string,
      month: String(row.month).slice(0, 7),
      closingBalanceCents: Number(row.closing_balance_cents),
      printedName: (row.printed_name as string) ?? "",
      signatureText: (row.signature_text as string) ?? "",
      signedBy: row.signed_by as string,
      signedByName: (row.signed_by_name as string) ?? "",
      signedAt: row.signed_at as string,
      createdAt: row.created_at as string,
      individualSignoff:
        row.individual_signoff as PersonalSpendingMonthClose["individualSignoff"],
      secondStaffId: (row.second_staff_id as string | null) ?? null,
      secondStaffName: (row.second_staff_name as string | null) ?? null,
      secondStaffSignatureText:
        (row.second_staff_signature as string | null) ?? null,
    };
  }

  private assertPersonalSpendingViewer(session: SessionUser) {
    if (!canViewPersonalSpending(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private assertPersonalSpendingRecorder(session: SessionUser) {
    if (!canRecordPersonalSpending(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  /** The Individual, if this session may read them; otherwise throws. */
  private async assertPersonalSpendingReadable(
    session: SessionUser,
    individualId: string,
  ) {
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const { data } = await this.client
      .from("staff_assignments")
      .select("*")
      .eq("agency_id", session.agencyId);
    const assignments = (data ?? []).map((row) => {
      const record = row as Record<string, unknown>;
      return {
        id: record.id as string,
        agencyId: record.agency_id as string,
        userId: record.user_id as string,
        individualId: (record.individual_id as string | null) ?? null,
        siteId: (record.site_id as string | null) ?? null,
        startsOn: record.starts_on as string,
        endsOn: (record.ends_on as string | null) ?? null,
      };
    });
    if (!canReadIndividual(session, person, assignments, [person])) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    return person;
  }

  private async personalSpendingClosesFor(
    session: SessionUser,
    individualId: string,
  ) {
    const { data, error } = await this.client
      .from("personal_spending_month_closes")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("month", { ascending: false });
    throwIf(error, "Could not load the personal spending sign-offs.");
    return (data ?? []).map((row) =>
      this.personalSpendingCloseFromRow(row as Record<string, unknown>),
    );
  }

  private async personalSpendingViewsFor(
    session: SessionUser,
    individualId: string,
  ) {
    const { data, error } = await this.client
      .from("personal_spending_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("entry_date", { ascending: true })
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load the personal spending ledger.");
    const rows = (data ?? []).map((row) =>
      this.personalSpendingFromRow(row as Record<string, unknown>),
    );
    const closes = await this.personalSpendingClosesFor(session, individualId);
    const names = await this.lifeEventNames(
      rows.flatMap((row) =>
        [row.recordedBy, row.voidedBy].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    );
    return buildPersonalSpendingViews(
      rows,
      closes,
      (userId) => names.get(userId) ?? "Staff member",
    );
  }

  private async personalSpendingMonthClosed(
    session: SessionUser,
    individualId: string,
    entryDate: string,
  ) {
    const { data, error } = await this.client
      .from("personal_spending_month_closes")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .eq("month", monthKeyFrom(entryDate))
      .maybeSingle();
    throwIf(error, "Could not check whether the month is closed.");
    return Boolean(data);
  }

  /**
   * A signed month takes new entries from month-closers only (founder
   * decision 2026-11-04; same rule as the database guard).
   */
  private async assertPersonalSpendingMonthWritable(
    session: SessionUser,
    individualId: string,
    entryDate: string,
  ) {
    const closed = await this.personalSpendingMonthClosed(
      session,
      individualId,
      entryDate,
    );
    if (!canOfferPersonalSpendingEntryForm(session.roleKey, closed)) {
      throw new Error(
        personalClosedMonthMessage(monthLabel(monthKeyFrom(entryDate))),
      );
    }
  }

  async listPersonalSpendingEntries(individualId: string) {
    const session = await this.requireSession();
    this.assertPersonalSpendingViewer(session);
    await this.assertPersonalSpendingReadable(session, individualId);
    return this.personalSpendingViewsFor(session, individualId);
  }

  async createPersonalSpendingEntry(
    input: { individualId: string } & PersonalSpendingEntryDraft,
  ) {
    const session = await this.requireSession();
    this.assertPersonalSpendingRecorder(session);
    const person = await this.assertPersonalSpendingReadable(
      session,
      input.individualId,
    );
    const draft = validatePersonalSpendingDraft(input, centralTodayIso());
    await this.assertPersonalSpendingMonthWritable(
      session,
      person.id,
      draft.entryDate,
    );
    // A spend may not take the person's balance below $0 (batch 7) —
    // the ledger is fetched so the refusal uses the real balance.
    const currentEntries = await this.personalSpendingViewsFor(
      session,
      person.id,
    );
    assertPersonalSpendingSpendWithinBalance(currentEntries, draft);
    const { data, error } = await this.client
      .from("personal_spending_entries")
      .insert({
        agency_id: session.agencyId,
        site_id: person.siteId,
        individual_id: person.id,
        entry_date: draft.entryDate,
        kind: draft.kind,
        location: draft.location,
        purpose: draft.purpose,
        amount_cents: draft.amountCents,
        note: draft.note,
        receipt_photo: draft.receiptPhoto,
        recorded_by: session.userId,
        recorded_by_name: session.fullName,
        recorded_by_role: session.roleKey,
      })
      .select("*")
      .single();
    throwIf(error, "Could not save that personal spending entry.");
    const row = this.personalSpendingFromRow(data as Record<string, unknown>);
    const views = await this.personalSpendingViewsFor(session, person.id);
    return views.find((view) => view.id === row.id) ?? views[views.length - 1];
  }

  async voidPersonalSpendingEntry(
    entryId: string,
    reason: string,
    replacement?:
      | ({ individualId: string } & PersonalSpendingEntryDraft)
      | null,
  ) {
    const session = await this.requireSession();
    this.assertPersonalSpendingRecorder(session);
    const { data: existingData, error: fetchError } = await this.client
      .from("personal_spending_entries")
      .select("*")
      .eq("id", entryId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(fetchError, "Could not load that personal spending entry.");
    if (!existingData) throw new Error("Personal spending entry not found.");
    const existing = this.personalSpendingFromRow(
      existingData as Record<string, unknown>,
    );
    await this.assertPersonalSpendingReadable(session, existing.individualId);
    // Wave 6 item 3: closers may void any entry; other recorders only
    // their own (the mobile Undo path) — a DSP must not void entries
    // recorded by managers or the admin. On a signed month the own-entry
    // path ends: only closers may void there.
    const monthClosed = await this.personalSpendingMonthClosed(
      session,
      existing.individualId,
      existing.entryDate,
    );
    if (!sessionCanVoidPersonalSpendingEntry(session, existing, monthClosed)) {
      throw new Error(
        monthClosed
          ? personalClosedMonthVoidMessage(
              monthLabel(monthKeyFrom(existing.entryDate)),
            )
          : "Only the person who recorded an entry can undo it, or a manager can void it.",
      );
    }
    if (existing.voidedAt) {
      throw new Error("That entry is already voided.");
    }
    const voidReason = validatePersonalSpendingVoidReason(reason);

    let replacementId: string | null = null;
    if (replacement) {
      if (replacement.individualId !== existing.individualId) {
        throw new Error(
          "The replacement must belong to the same Individual's ledger.",
        );
      }
      const draft = validatePersonalSpendingDraft(
        replacement,
        centralTodayIso(),
      );
      // The replacement is a new entry in its own month, which may
      // differ from the original's.
      await this.assertPersonalSpendingMonthWritable(
        session,
        existing.individualId,
        draft.entryDate,
      );
      // The replacement is a new spend: it may not take the balance
      // below $0 either (the entry it replaces counts as voided).
      const currentEntries = await this.personalSpendingViewsFor(
        session,
        existing.individualId,
      );
      assertPersonalSpendingSpendWithinBalance(
        currentEntries,
        draft,
        existing.id,
      );
      // One transaction records the replacement and voids the original, so
      // a dropped connection never leaves both counting. The database guard
      // stamps who and when, and re-checks every rule above.
      const { data, error } = await this.client.rpc(
        "replace_personal_spending_entry",
        {
          p_entry_id: existing.id,
          p_reason: voidReason,
          p_entry_date: draft.entryDate,
          p_kind: draft.kind,
          p_location: draft.location,
          p_purpose: draft.purpose,
          p_amount_cents: draft.amountCents,
          p_note: draft.note,
          p_receipt_photo: draft.receiptPhoto,
        },
      );
      if (isMissingRpc(error)) {
        throw new Error("Corrections cannot be saved right now. The entry has not been changed.");
      }
      throwIf(error, "Could not save the correction.");
      replacementId = data as string;
    } else {
      const { error } = await this.client
        .from("personal_spending_entries")
        .update({
          voided_at: new Date().toISOString(),
          voided_by: session.userId,
          void_reason: voidReason,
        })
        .eq("id", existing.id)
        .eq("agency_id", session.agencyId)
        .select("*")
        .single();
      throwIf(error, "Could not void that entry.");
    }
    const views = await this.personalSpendingViewsFor(
      session,
      existing.individualId,
    );
    const voided = views.find((view) => view.id === existing.id);
    if (!voided) throw new Error("Personal spending entry not found.");
    return {
      voided,
      replacement: views.find((view) => view.id === replacementId) ?? null,
    };
  }

  async listPersonalSpendingMonthCloses(individualId: string) {
    const session = await this.requireSession();
    this.assertPersonalSpendingViewer(session);
    await this.assertPersonalSpendingReadable(session, individualId);
    return this.personalSpendingClosesFor(session, individualId);
  }

  async closePersonalSpendingMonth(
    input: { individualId: string } & PersonalSpendingCloseDraft,
  ) {
    const session = await this.requireSession();
    if (!canClosePersonalSpendingMonth(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    const person = await this.assertPersonalSpendingReadable(
      session,
      input.individualId,
    );
    const draft = validatePersonalSpendingCloseDraft(input);
    const closes = await this.personalSpendingClosesFor(session, person.id);
    if (closes.some((close) => close.month === draft.month)) {
      throw new Error(`${monthLabel(draft.month)} is already closed and signed.`);
    }

    // The unable-to-sign case names a second staff member: an active
    // member of this agency, never the closer themselves.
    let secondStaffName: string | null = null;
    if (draft.individualSignoff === "unable_second_staff") {
      const secondId = draft.secondStaffId!;
      if (secondId === session.userId) {
        throw new Error(
          "The second staff member must be someone other than the manager closing the month.",
        );
      }
      const today = centralTodayIso();
      const { data: member, error: memberError } = await this.client
        .from("memberships")
        .select("user_id, expires_on")
        .eq("agency_id", session.agencyId)
        .eq("user_id", secondId)
        .maybeSingle();
      throwIf(memberError, "Could not verify the second staff member.");
      const memberRow = member as { expires_on: string | null } | null;
      if (!memberRow || (memberRow.expires_on && memberRow.expires_on < today)) {
        throw new Error(
          "Choose an active staff member in this agency as the second signer.",
        );
      }
      const names = await this.lifeEventNames([secondId]);
      secondStaffName = names.get(secondId) ?? "Staff member";
    }

    const { data: entryData, error: entryError } = await this.client
      .from("personal_spending_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", person.id)
      .lte("entry_date", personalMonthEndIso(draft.month));
    throwIf(entryError, "Could not total the month before closing it.");
    const entries = (entryData ?? []).map((row) =>
      this.personalSpendingFromRow(row as Record<string, unknown>),
    );
    // A month cannot be signed closed on a negative balance (batch 7):
    // the figure is computed here from the ledger, never client-given.
    const closingBalanceCents = personalBalanceThroughCents(
      entries,
      personalMonthEndIso(draft.month),
    );
    assertPersonalSpendingCloseBalance(
      closingBalanceCents,
      monthLabel(draft.month),
    );
    const { data, error } = await this.client
      .from("personal_spending_month_closes")
      .insert({
        agency_id: session.agencyId,
        site_id: person.siteId,
        individual_id: person.id,
        month: draft.month,
        closing_balance_cents: closingBalanceCents,
        printed_name: session.fullName,
        signature_text: draft.signatureText,
        signed_by: session.userId,
        signed_by_name: session.fullName,
        individual_signoff: draft.individualSignoff,
        second_staff_id: draft.secondStaffId,
        second_staff_name: secondStaffName,
        second_staff_signature: draft.secondStaffSignatureText,
      })
      .select("*")
      .single();
    throwIf(error, "Could not close the month.");
    return this.personalSpendingCloseFromRow(data as Record<string, unknown>);
  }

    async listConsentPackets(): Promise<ConsentPacket[]> {
        const session = await this.requireSession();
        assertConsentRole(session);
        if (session.roleKey === 'dsp')
            return [];
        const { data, error } = await this.client.from('consent_packets').select('*,consent_packet_audit(*)').eq('agency_id', session.agencyId);
        throwIf(error, 'Could not load packets.');
        return (data ?? []).map(r => ({ id: r.id, agencyId: r.agency_id, individualId: r.individual_id, createdBy: r.created_by, createdAt: r.created_at, snapshot: r.snapshot, status: r.status, generatedAt: r.generated_at, sentAt: r.sent_at, openedAt: r.opened_at, signedAt: r.signed_at, filedAt: r.filed_at, linkExpiresAt: r.link_expires_at, outstandingAfterDays: r.outstanding_after_days, choices: r.choices, signer: r.signer, evidenceName: r.evidence_name, audit: (r.consent_packet_audit ?? []).map((a: Record<string, string>) => ({ event: a.event, at: a.at, signerName: a.signer_name, authority: a.authority })) }));
    }
    async createConsentPacket(input: PacketCreateInput): Promise<string> {
        assertConsentRole(await this.requireSession(), true);
        assertPacketDates(input);
        const { data, error } = await this.client.rpc('create_consent_packet', { p_input: input });
        throwIf(error, 'Could not create packet.');
        return data;
    }
    async generateConsentPacket(id: string) {
        assertConsentRole(await this.requireSession(), true);
        const { error } = await this.client.rpc('generate_consent_packet', { p_id: id });
        throwIf(error, 'Could not generate packet.');
    }
    async sendConsentPacket(id: string, expiresInDays: number): Promise<string> {
        assertConsentRole(await this.requireSession(), true);
        const { data, error } = await this.client.rpc('send_consent_packet', { p_id: id, p_days: expiresInDays });
        throwIf(error, 'Could not create signing link.');
        return data;
    }
    async filePaperConsentPacket(id: string, choices: PacketChoices, signer: PacketSignature, file: File) {
        assertConsentRole(await this.requireSession(), true);
        // The database checks every section against the packet's own frozen sections.
        if (!signer.sections)
            validatePacketSubmission(choices, signer);
        const evidence = await packetFile(file);
        const { error } = await this.client.rpc('file_paper_consent_packet', { p_id: id, p_choices: choices, p_signer: signer, p_evidence: evidence });
        throwIf(error, 'Could not file packet.');
    }
    async getConsentPacketEvidence(id: string): Promise<PacketEvidence> {
        assertConsentRole(await this.requireSession());
        const { data, error } = await this.client.rpc('get_consent_packet_evidence', { p_id: id });
        throwIf(error, 'Could not load packet evidence.');
        return data;
    }
    async listRightsPackets(): Promise<import("./rightsPackets").RightsPacket[]> {
        const session = await this.requireSession();
        assertConsentRole(session);
        if (session.roleKey === 'dsp')
            return [];
        const { data, error } = await this.client.from('rights_packets').select('*').eq('agency_id', session.agencyId);
        throwIf(error, 'Could not load rights packets.');
        return (data ?? []).map(r => ({ id: r.id, agencyId: r.agency_id, individualId: r.individual_id, createdBy: r.created_by, createdAt: r.created_at, signerName: r.signer_name, reviewedBy: r.reviewed_by, packetOn: r.packet_on, status: r.status, signer: r.signer, signedAt: r.signed_at, filedAt: r.filed_at, evidenceName: r.evidence_name, copyVersion: r.copy_version }));
    }
    async createRightsPacket(input: { individualId: string; signerName: string }): Promise<string> {
        const session = await this.requireSession();
        assertConsentRole(session, true);
        validateRightsPacketStart(input);
        const { data, error } = await this.client.from('rights_packets').insert({ agency_id: session.agencyId, individual_id: input.individualId, created_by: session.userId, signer_name: input.signerName.trim(), copy_version: RIGHTS_PACKET_COPY_VERSION }).select('id').single();
        throwIf(error, 'Could not start the rights packet.');
        return (data as { id: string }).id;
    }
    private async completeRightsPacket(id: string, input: import("./rightsPackets").RightsPacketCompletion, evidence: PacketEvidence | null) {
        const session = await this.requireSession();
        assertConsentRole(session, true);
        const fields = rightsCompletionFields(input);
        validateRightsCompletion(fields);
        const now = new Date().toISOString();
        const { data, error } = await this.client.from('rights_packets').update({ reviewed_by: fields.reviewedBy.trim(), packet_on: fields.packetOn, signer: fields.signer, status: evidence ? 'filed' : 'signed', signed_at: now, filed_at: evidence ? now : null, evidence_name: evidence?.name ?? null }).eq('id', id).eq('agency_id', session.agencyId).eq('status', 'awaiting_signature').select('id, individual_id').single();
        throwIf(error, 'Could not complete the rights packet.');
        if (evidence) {
            const { error: evidenceError } = await this.client.from('rights_packet_evidence').insert({ packet_id: id, agency_id: session.agencyId, individual_id: (data as { individual_id: string }).individual_id, evidence });
            throwIf(evidenceError, 'Could not file the signed evidence.');
        }
    }
    async signRightsPacket(id: string, input: import("./rightsPackets").RightsPacketCompletion) {
        await this.completeRightsPacket(id, input, null);
    }
    async filePaperRightsPacket(id: string, input: import("./rightsPackets").RightsPacketCompletion, file: File) {
        const evidence = await packetFile(file);
        await this.completeRightsPacket(id, input, evidence);
    }
    async getRightsPacketEvidence(id: string): Promise<PacketEvidence> {
        assertConsentRole(await this.requireSession());
        if (!(await this.listRightsPackets()).some(p => p.id === id))
            throw new Error('Rights packet not found.');
        const { data, error } = await this.client.from('rights_packet_evidence').select('evidence').eq('packet_id', id).single();
        throwIf(error, 'No signed evidence filed.');
        return (data as { evidence: PacketEvidence }).evidence;
    }
    private async publicPacketRequest(body: Record<string, unknown>) {
        // Suppress any signed-in account JWT: the token is the sole authority here.
        const url = import.meta.env.VITE_SUPABASE_URL;
        const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
        if (!url || !anonKey)
            throw new Error('Hosted signing is not configured.');
        const response = await fetch(`${url}/functions/v1/consent-signing`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: anonKey }, body: JSON.stringify(body), referrerPolicy: 'no-referrer' });
        // T499: a gateway or proxy error page is not JSON; never surface a
        // parser message ("Unexpected token <") to a signer.
        const result = await response.json().catch(() => null);
        if (!response.ok || !result)
            throw new Error(result?.error ?? 'Signing link is unavailable or expired.');
        return result;
    }
    async openConsentPacket(token: string): Promise<PacketPublicView> { return this.publicPacketRequest({ action: 'open', token }); }
    async signConsentPacket(token: string, choices: PacketChoices, signer: PacketSignature): Promise<PacketEvidence> {
        validatePacketSubmission(choices, signer);
        return this.publicPacketRequest({ action: 'sign', token, choices, signer });
    }
    async getConsents(): Promise<ConsentRegister> {
        const session = await this.requireSession();
        assertConsentRole(session);
        const [people, config, consents, revoked] = await Promise.all([
            this.client.from('individuals').select('id,agency_id,site_id,full_name,status').eq('agency_id', session.agencyId),
            this.client.from('consent_type_settings').select('types').eq('agency_id', session.agencyId).maybeSingle(),
            this.client.from('individual_consents').select('*').eq('agency_id', session.agencyId),
            this.client.from('consent_revocations').select('*').eq('agency_id', session.agencyId),
        ]);
        for (const result of [people, config, consents, revoked])
            throwIf(result.error, 'Could not load consents.');
        // T533: discharged people leave every consent count, gap, alert and
        // score; their records stay readable on the archived chart only.
        const toPerson = (p: { id: string; agency_id: string; site_id: string; full_name: string }) =>
            ({ id: p.id, agencyId: p.agency_id, siteId: p.site_id, fullName: p.full_name });
        const split = splitConsentPeople((people.data ?? []) as { id: string; agency_id: string; site_id: string; full_name: string; status?: string | null }[]);
        return { types: config.data?.types ?? structuredClone(DEFAULT_CONSENT_TYPES),
            individuals: split.active.map(toPerson),
            dischargedIndividuals: split.discharged.map(toPerson),
            records: (consents.data ?? []).map(r => ({ ...r.details, id: r.id, agencyId: r.agency_id, individualId: r.individual_id, typeId: r.type_id,
                supersedesId: r.supersedes_id, createdBy: r.created_by, createdAt: r.created_at, activatedBy: r.activated_by, activatedAt: r.activated_at })),
            revocations: (revoked.data ?? []).map(r => ({ consentId: r.consent_id, revokedOn: r.revoked_on, reason: r.reason, revokedBy: r.revoked_by, revokedByName: r.revoked_by_name })) };
    }
    /**
     * Best-effort hard-retire of stale consent notices for one
     * Individual (retire_stale_consent_notices, sim wave 6 item 8 —
     * the consent mirror of the missing-note retire in the reminder
     * sweep below). The RPC only marks a consent.missing /
     * consent.expiring / consent.packet_outstanding notice read when
     * a current consent now covers that type (or the packet is no
     * longer outstanding), and it always exempts rights-packet rows.
     * A missing database function must not undo the consent action
     * that triggered this, so every failure is swallowed.
     */
    private async retireStaleConsentNotices(session: SessionUser, individualId: string | null | undefined) {
        if (!individualId) return;
        try {
            await this.client.rpc('retire_stale_consent_notices', {
                p_agency_id: session.agencyId,
                p_individual_id: individualId,
            });
        } catch {
            // The consent action already succeeded; retirement is cleanup.
        }
    }
    /** The Individual a consent record belongs to, for notice retirement. */
    private async consentIndividualId(id: string): Promise<string | null> {
        const { data } = await this.client.from('individual_consents')
            .select('individual_id').eq('id', id).maybeSingle();
        return (data as { individual_id?: string } | null)?.individual_id ?? null;
    }
    async saveConsent(draft: ConsentDraft, id?: string): Promise<string> {
        const session = await this.requireSession();
        assertConsentRole(session, true);
        const { data, error } = await this.client.rpc('save_consent', { p_id: id ?? null, p_draft: draft });
        throwIf(error, 'Could not save consent.');
        await this.retireStaleConsentNotices(session, draft.individualId);
        return data as string;
    }
    async activateConsent(id: string) {
        const session = await this.requireSession();
        assertConsentRole(session, true);
        const { error } = await this.client.rpc('activate_consent', { p_id: id });
        throwIf(error, 'Could not activate consent.');
        await this.retireStaleConsentNotices(session, await this.consentIndividualId(id));
    }
    async revokeConsent(id: string, revokedOn: string, reason: string) {
        const session = await this.requireSession();
        assertConsentRole(session, true);
        const { error } = await this.client.rpc('revoke_consent', { p_id: id, p_revoked_on: revokedOn, p_reason: reason });
        throwIf(error, 'Could not revoke consent.');
        await this.retireStaleConsentNotices(session, await this.consentIndividualId(id));
    }
    async saveConsentTypes(types: ConsentType[]) {
        const session = await this.requireSession();
        validateConsentTypes(types);
        if (!canConfigureConsentTypes(session))
            throw new Error('An administrator or agency-wide program manager configures consent types.');
        const { error } = await this.client.rpc('save_consent_types', { p_agency_id: session.agencyId, p_types: types });
        throwIf(error, 'Could not save consent types.');
    }

  /** Wave 7M clear set from the most recent full sweep (reused by fast reads). */
  private lastMedClearSiteIds = new Set<string>();

  async listNotifications(
    options: NotificationListOptions = {},
  ): Promise<import("../features/notifications/notify").NotificationRow[]> {
    const session = await this.requireSession();
    // T562/T577: the fast read skips the sweeps (operating reminders, consent
    // alerts and the per-Individual consent retirement loop, which took tens
    // of seconds on a full agency) so the badge and the list paint at once.
    const sweep = options.sweep !== false;
    const medClearSiteIds = sweep ? await this.sweepOperatingReminders(session) : this.lastMedClearSiteIds;
    if (sweep) this.lastMedClearSiteIds = medClearSiteIds;
    if (sweep && canManageConsents(session.roleKey)) {
      const { error } = await this.client.rpc('sweep_consent_alerts', { p_agency_id: session.agencyId });
      // The shared demo saves nothing, notices included: show what is there.
      const readOnly = isReadOnlyRefusal(error);
      if (!readOnly) throwIf(error, 'Could not check consent alerts.');
      // The sweep only ever raises consent notices; hard-retire the
      // ones whose state has since resolved (a current consent now
      // covers the type, or the packet was signed/filed — including
      // packets signed through the public signing link, which never
      // pass through save/activate above). Best-effort per Individual,
      // mirroring how the reminder sweep retires stale missing-note
      // notices after queueing its own.
      // T533: active people only (a discharged person's notices are retired
      // at discharge, and the sweep raises none for them).
      const { data: people } = readOnly ? { data: [] } : await this.client.from("individuals")
        .select("id").eq("agency_id", session.agencyId).eq("status", "active");
      for (const person of people ?? [])
        await this.retireStaleConsentNotices(session, (person as { id: string }).id);
    }
    const fetched = await this.fetchNotificationWindow(session);
    const mapped = fetched
      // Wave 7M: an "Unmarked medication" row retires once the sweep in
      // this same call verified the site has no overdue unmarked dose.
      .filter((row) => !medUnrecordedRowRetired(
        { type: String(row.type ?? ""), entityId: row.entity_id ? String(row.entity_id) : null },
        medClearSiteIds,
      ));
    return this.filterStaleConsentNotifications(session, mapped);
  }

  /** Page size and page cap for the unread pass of the bell fetch. */
  private static readonly UNREAD_PAGE_SIZE = 200;
  private static readonly UNREAD_PAGE_CAP = 5;

  /**
   * Wave 4A (retest batches 305-306): the bell fetched only the newest
   * 100 visible rows. A nurse's visible set was 547 rows — hundreds of
   * read med.prn_repeat / med.unrecorded rows — and her unread consent
   * alerts ranked ~367, so they never loaded. Two passes now:
   *   1. the newest NOTIFICATION_RECENT_WINDOW rows of any state (the old
   *      fetch, so recent history reads the same), and
   *   2. older rows whose own read_at is null, newest first, paged. For
   *      role-addressed rows the per-reader read lives in
   *      notification_reads, so a row can be null here yet read by this
   *      user; those are dropped after mapping and only truly unread rows
   *      are kept from this pass. Paging stops at a short page or after
   *      UNREAD_PAGE_CAP pages.
   * windowNotifications merges both by id, newest first. read_at is
   * mapped from notification_reads exactly as before.
   */
  private async fetchNotificationWindow(
    session: SessionUser,
  ): Promise<import("../features/notifications/notify").NotificationRow[]> {
    const select = `${NOTIFICATION_COLUMNS}, notification_reads!left(read_at)`;
    const mapRow = (row: Record<string, any>) => ({ ...row,
      read_at: row.read_at ?? row.notification_reads?.[0]?.read_at ?? null,
    }) as import("../features/notifications/notify").NotificationRow;
    const recent = await this.client.from("notifications")
      .select(select).eq("agency_id", session.agencyId)
      .order("created_at", { ascending: false }).limit(NOTIFICATION_RECENT_WINDOW);
    throwIf(recent.error, "Could not load notifications.");
    const rows = (recent.data ?? []).map(mapRow);
    // A short recent page holds every visible row already.
    if ((recent.data ?? []).length >= NOTIFICATION_RECENT_WINDOW) {
      const size = HostedApi.UNREAD_PAGE_SIZE;
      // The first pass holds everything newer than its oldest row, so this one
      // starts there ("or equal": notices of one sweep share an instant).
      const oldestLoaded = String(recent.data![recent.data!.length - 1].created_at);
      for (let page = 0; page < HostedApi.UNREAD_PAGE_CAP; page++) {
        const { data, error } = await this.client.from("notifications")
          .select(select).eq("agency_id", session.agencyId).is("read_at", null)
          .lte("created_at", oldestLoaded)
          .order("created_at", { ascending: false }).order("id", { ascending: false })
          .range(page * size, page * size + size - 1);
        throwIf(error, "Could not load notifications.");
        for (const row of (data ?? []).map(mapRow)) if (!row.read_at) rows.push(row);
        if ((data ?? []).length < size) break;
      }
    }
    return windowNotifications(rows, NOTIFICATION_RECENT_WINDOW);
  }

  /**
   * Batch 24: stored consent alerts never retired — the bell kept saying
   * "Consent needs attention — Missing" for consents the chart already
   * showed Active, and a consent flipping "Expiring soon" → "Expired"
   * showed BOTH alerts at once. The notifications RLS grants clients
   * only update(read_at), so retirement happens at the read boundary:
   * drop consent.missing / consent.expiring rows whose (type, entity)
   * pair is no longer a current gap, and consent.packet_outstanding
   * rows whose packet is no longer outstanding — one consent carries
   * one current status on every surface. A server-side hard delete
   * (like retire_stale_missing_note_notices) would need a migration.
   * Fails open: a register that fails to load never hides alerts.
   */
  private async filterStaleConsentNotifications(
    session: SessionUser,
    rows: import("../features/notifications/notify").NotificationRow[],
  ): Promise<import("../features/notifications/notify").NotificationRow[]> {
    if (
      !canSeeConsents(session.roleKey) ||
      !rows.some((row) =>
        ["consent.missing", "consent.expiring", "consent.packet_outstanding"].includes(row.type),
      )
    ) {
      return rows;
    }
    try {
      const register = await this.getConsents();
      const livePairs = consentAlertPairs(register);
      const packets = await this.listConsentPackets().catch(() => [] as ConsentPacket[]);
      // T533: a discharged person's packet is no longer chased.
      const activeIds = new Set(register.individuals.map((person) => person.id));
      const outstandingPacketIds = new Set(
        packets
          .filter((packet) => packetOutstanding(packet) && activeIds.has(packet.individualId))
          .map((packet) => packet.id),
      );
      return rows.filter(
        (row) =>
          !isStaleConsentNotification(
            { type: row.type, entityId: row.entity_id, entityType: row.entity_type },
            livePairs,
            outstandingPacketIds,
          ),
      );
    } catch {
      return rows;
    }
  }

  async markNotificationsRead(ids: string[]) {
    const session = await this.requireSession();
    // T562: marking read never re-runs the sweeps (the fast read decides
    // visibility); the bell's own cadence runs them.
    const visible = (await this.listNotifications({ sweep: false })).filter((row) => ids.includes(row.id) && !row.read_at);
    const direct = visible.filter((row) => row.user_id === session.userId);
    const broadcasts = visible.filter((row) => !row.user_id);
    const now = new Date().toISOString();
    if (direct.length) {
      const { error } = await this.client.from("notifications").update({ read_at: now })
        .eq("agency_id", session.agencyId).eq("user_id", session.userId).in("id", direct.map((row) => row.id));
      throwIf(error, "Could not mark notifications read.");
    }
    if (broadcasts.length) {
      const { error } = await this.client.from("notification_reads").upsert(broadcasts.map((row) => ({
        notification_id: row.id, user_id: session.userId, read_at: now,
      })), { onConflict: "notification_id,user_id", ignoreDuplicates: true });
      throwIf(error, "Could not mark notifications read.");
    }
  }

  // ── MESSAGING — staff-to-staff internal messaging (hosted) ─────────────
  // Mirrors LocalApi semantics exactly. The DB layer backstops everything
  // (supabase/migrations/20261027151000_internal_messaging.sql): RLS scopes
  // reads to thread participants, messages are immutable, authorship is
  // bound to auth.uid(), and private.can_use_messaging() excludes auditors.

  private messageThreadFromRow(row: Record<string, unknown>): MessageThreadRow {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      kind: row.kind === "site_group" ? "site_group" : "direct",
      siteId: (row.site_id as string | null) ?? null,
      subject: (row.subject as string) ?? "",
      individualId: (row.individual_id as string | null) ?? null,
      // Site groups are created by the system (no creating staff member).
      createdBy: (row.created_by as string | null) ?? "",
      createdAt: row.created_at as string,
      lastMessageAt: row.last_message_at as string,
    };
  }

  private messageParticipantFromRow(row: Record<string, unknown>): MessageParticipantRow {
    return {
      threadId: row.thread_id as string,
      agencyId: row.agency_id as string,
      userId: row.user_id as string,
      addedBy: (row.added_by as string | null) ?? null,
      addedAt: row.added_at as string,
      lastReadAt: (row.last_read_at as string | null) ?? null,
      hiddenAt: (row.hidden_at as string | null) ?? null,
    };
  }

  private messageFromRow(row: Record<string, unknown>): MessageRow {
    return {
      id: row.id as string,
      threadId: row.thread_id as string,
      agencyId: row.agency_id as string,
      senderId: (row.sender_id as string | null) ?? null,
      kind: row.kind === "system" ? "system" : "user",
      body: row.body as string,
      createdAt: row.created_at as string,
    };
  }

  private async messageBundle(session: SessionUser, threadIds: string[]) {
    if (!threadIds.length) {
      return {
        threads: [] as MessageThreadRow[],
        participants: [] as MessageParticipantRow[],
        messages: [] as MessageRow[],
      };
    }
    const [threadsRes, partsRes, msgsRes] = await Promise.all([
      this.client.from("message_threads").select("*")
        .eq("agency_id", session.agencyId).in("id", threadIds),
      this.client.from("message_participants").select("*")
        .eq("agency_id", session.agencyId).in("thread_id", threadIds),
      this.client.from("messages").select("*")
        .eq("agency_id", session.agencyId).in("thread_id", threadIds)
        .order("created_at", { ascending: true }),
    ]);
    throwMessagingIf(threadsRes.error, "Could not load conversations.");
    throwMessagingIf(partsRes.error, "Could not load conversations.");
    throwMessagingIf(msgsRes.error, "Could not load messages.");
    return {
      threads: (threadsRes.data ?? []).map((row) =>
        this.messageThreadFromRow(row as Record<string, unknown>)),
      participants: (partsRes.data ?? []).map((row) =>
        this.messageParticipantFromRow(row as Record<string, unknown>)),
      messages: (msgsRes.data ?? []).map((row) =>
        this.messageFromRow(row as Record<string, unknown>)),
    };
  }

  /** Display names + role keys for a set of staff user ids in this agency. */
  private async messagePeople(session: SessionUser, userIds: string[]) {
    const names = new Map<string, string>();
    const roles = new Map<string, string>();
    const unique = [...new Set(userIds.filter(Boolean))];
    if (!unique.length) return { names, roles };
    const [profilesRes, membershipsRes] = await Promise.all([
      this.client.from("profiles").select("id, full_name").in("id", unique),
      this.client.from("memberships").select("user_id, role, role_key")
        .eq("agency_id", session.agencyId).in("user_id", unique),
    ]);
    for (const row of profilesRes.data ?? []) {
      const record = row as { id: string; full_name: string };
      names.set(record.id, record.full_name);
    }
    for (const row of membershipsRes.data ?? []) {
      const record = row as { user_id: string; role: string; role_key: string | null };
      roles.set(record.user_id, record.role_key ?? record.role);
    }
    return { names, roles };
  }

  private assembleHostedThread(
    session: SessionUser,
    thread: MessageThreadRow,
    participants: MessageParticipantRow[],
    messages: MessageRow[],
    names: Map<string, string>,
    roles: Map<string, string>,
    individualName: string | null,
  ) {
    return assembleThreadView({
      thread,
      participants,
      messages,
      nameFor: (userId) => names.get(userId) ?? "Staff member",
      roleFor: (userId) => roles.get(userId) ?? "",
      individualName,
      selfUserId: session.userId,
    });
  }

  /** One notify-event call; failures are logged, never fatal (GER pattern). */
  private async emitMessageNotification(input: {
    session: SessionUser;
    userId: string;
    title: string;
    body: string;
    threadId: string;
    dedupeKey: string;
  }): Promise<void> {
    try {
      const { error } = await this.client.functions.invoke("notify-event", {
        body: {
          agency_id: input.session.agencyId,
          user_id: input.userId,
          role_key: null,
          type: "message.received",
          title: input.title,
          body: input.body,
          deep_link: messageThreadDeepLink(input.threadId),
          entity_type: "message_thread",
          entity_id: input.threadId,
          dedupe_key: input.dedupeKey,
        },
      });
      if (error) {
        console.warn("[notifications] notify-event failed:", error.message);
      }
    } catch (err) {
      console.warn("[notifications] notify-event threw:", err);
    }
  }

  /**
   * Bell fan-out after a message lands: one entry per other participant per
   * unread burst, dedupe-keyed to their first unread message (identical
   * semantics to LocalApi.queueMessageNotifications).
   */
  private async notifyMessageRecipients(
    session: SessionUser,
    thread: MessageThreadRow,
    participants: MessageParticipantRow[],
    messages: MessageRow[],
    anchor: MessageRow,
    recipientIds: string[],
  ) {
    const { names, roles } = await this.messagePeople(
      session,
      participants.map((row) => row.userId),
    );
    const view = this.assembleHostedThread(
      session, thread, participants, messages, names, roles, null,
    );
    const isAdd = anchor.kind === "system";
    await Promise.allSettled(
      recipientIds
        .filter((userId) => userId !== session.userId)
        .map(async (userId) => {
          const participant = participants.find((row) => row.userId === userId);
          if (!participant) return;
          const firstUnread = firstUnreadMessageId(messages, participant) ?? anchor.id;
          await this.emitMessageNotification({
            session,
            userId,
            title: isAdd
              ? `${session.fullName} added you to a conversation`
              : `New message from ${session.fullName}`,
            body: `${view.title} — ${messagePreview(anchor.body)}`,
            threadId: thread.id,
            dedupeKey: messageDedupeKey(thread.id, userId, firstUnread),
          });
        }),
    );
  }

  private async myParticipantRow(session: SessionUser, threadId: string) {
    const { data, error } = await this.client
      .from("message_participants")
      .select("*")
      .eq("thread_id", threadId)
      .eq("user_id", session.userId)
      .maybeSingle();
    throwMessagingIf(error, "Could not load the conversation.");
    return data ? this.messageParticipantFromRow(data as Record<string, unknown>) : null;
  }

  private async requireHostedParticipant(session: SessionUser, threadId: string) {
    const participant = await this.myParticipantRow(session, threadId);
    if (!participant) throw new Error("Conversation not found.");
    const { data, error } = await this.client
      .from("message_threads")
      .select("*")
      .eq("id", threadId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwMessagingIf(error, "Could not load the conversation.");
    if (!data) throw new Error("Conversation not found.");
    return {
      thread: this.messageThreadFromRow(data as Record<string, unknown>),
      participant,
    };
  }

  private assertMessaging(session: SessionUser) {
    if (!canUseMessaging(session)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  /**
   * Active agency members whose role can use messaging. The role list and
   * the role's `messages.use` permission must agree (defaults or the
   * agency's configured role map) — auditors are out on both checks.
   */
  private async messagingMemberships(session: SessionUser) {
    const today = centralTodayIso();
    const [membershipsRes, rolesRes] = await Promise.all([
      this.client.from("memberships").select("*").eq("agency_id", session.agencyId),
      this.client.from("agency_roles").select("*").eq("agency_id", session.agencyId),
    ]);
    throwMessagingIf(membershipsRes.error, "Could not load staff.");
    const rolePermissions = new Map<string, Record<string, boolean>>();
    for (const row of rolesRes.data ?? []) {
      const record = row as { template_key: string; permissions: Record<string, boolean> };
      rolePermissions.set(record.template_key, record.permissions ?? {});
    }
    return (membershipsRes.data ?? [])
      .map((row) => row as Record<string, unknown>)
      .filter((row) => {
        const expires = row.expires_on as string | null;
        return !expires || expires >= today;
      })
      .filter((row) => {
        const roleKey = (row.role_key as string) ?? (row.role as string);
        if (!isMessagingRole(roleKey)) return false;
        const configured = rolePermissions.get(roleKey);
        const permissions = configured
          ? { ...defaultPermissions(roleKey), ...configured }
          : defaultPermissions(roleKey);
        return Boolean(permissions["messages.use"]);
      });
  }

  private async assertIndividualReadable(session: SessionUser, individualId: string) {
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const { data } = await this.client
      .from("staff_assignments")
      .select("*")
      .eq("agency_id", session.agencyId);
    const assignments = (data ?? []).map((row) => {
      const record = row as Record<string, unknown>;
      return {
        id: record.id as string,
        agencyId: record.agency_id as string,
        userId: record.user_id as string,
        individualId: (record.individual_id as string | null) ?? null,
        siteId: (record.site_id as string | null) ?? null,
        startsOn: record.starts_on as string,
        endsOn: (record.ends_on as string | null) ?? null,
      };
    });
    if (!canReadIndividual(session, person, assignments, [person])) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    return person;
  }

  async listMessageContacts() {
    const session = await this.requireSession();
    if (!canUseMessaging(session)) return [];
    const memberships = await this.messagingMemberships(session);
    const others = memberships.filter(
      (row) => (row.user_id as string) !== session.userId,
    );
    const { names } = await this.messagePeople(
      session,
      others.map((row) => row.user_id as string),
    );
    const seen = new Set<string>();
    return others
      .map((row) => {
        const roleKey = (row.role_key as string) ?? (row.role as string);
        return {
          userId: row.user_id as string,
          fullName: names.get(row.user_id as string) ?? "Staff member",
          roleKey,
          roleLabel: ROLE_TEMPLATE_BY_KEY[roleKey as keyof typeof ROLE_TEMPLATE_BY_KEY]?.name ?? roleKey,
        };
      })
      .filter((row) => (seen.has(row.userId) ? false : (seen.add(row.userId), true)))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async listMessageThreads() {
    const session = await this.requireSession();
    if (!canUseMessaging(session)) return [];
    const { data, error } = await this.client
      .from("message_participants")
      .select("thread_id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", session.userId);
    throwMessagingIf(error, "Could not load conversations.");
    const threadIds = (data ?? []).map((row) => (row as { thread_id: string }).thread_id);
    const bundle = await this.messageBundle(session, threadIds);
    const people = await this.messagePeople(
      session,
      threadPeopleIds(bundle.participants, bundle.messages),
    );
    const individualIds = [...new Set(
      bundle.threads.map((row) => row.individualId).filter(Boolean) as string[],
    )];
    const individualNames = new Map<string, string>();
    if (individualIds.length) {
      const { data: people2 } = await this.client
        .from("individuals")
        .select("id, full_name")
        .eq("agency_id", session.agencyId)
        .in("id", individualIds);
      for (const row of people2 ?? []) {
        const record = row as { id: string; full_name: string };
        individualNames.set(record.id, record.full_name);
      }
    }
    const views = bundle.threads.map((thread) =>
      this.assembleHostedThread(
        session,
        thread,
        bundle.participants.filter((row) => row.threadId === thread.id),
        bundle.messages.filter((row) => row.threadId === thread.id),
        people.names,
        people.roles,
        thread.individualId ? individualNames.get(thread.individualId) ?? null : null,
      ),
    );
    return sortThreads(views.filter((view) => !view.hidden));
  }

  async getMessageThread(threadId: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    const { thread } = await this.requireHostedParticipant(session, threadId);
    const bundle = await this.messageBundle(session, [threadId]);
    const participants = bundle.participants.filter((row) => row.threadId === threadId);
    const messages = bundle.messages.filter((row) => row.threadId === threadId);
    const people = await this.messagePeople(
      session,
      threadPeopleIds(participants, messages),
    );
    let individualName: string | null = null;
    if (thread.individualId) {
      const person = await this.individualRecord(thread.individualId);
      individualName = person?.fullName ?? null;
    }
    const view = this.assembleHostedThread(
      session, thread, participants, messages, people.names, people.roles, individualName,
    );
    return {
      ...view,
      messages: assembleMessageViews(
        messages,
        (userId) => people.names.get(userId) ?? "Staff member",
      ),
    };
  }

  async createMessageThread(input: {
    recipientUserIds: string[];
    subject?: string;
    body: string;
    individualId?: string | null;
  }) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    const recipientIds = validateRecipientIds(input.recipientUserIds, session.userId);
    const memberships = await this.messagingMemberships(session);
    const eligible = new Set(memberships.map((row) => row.user_id as string));
    for (const userId of recipientIds) {
      if (!eligible.has(userId)) {
        throw new Error("Choose staff members in this agency who can use messaging.");
      }
    }
    const subject = validateThreadSubject(input.subject);
    const body = validateMessageBody(input.body);
    let individualId: string | null = null;
    if (input.individualId) {
      individualId = (await this.assertIndividualReadable(session, input.individualId)).id;
    }
    // T2: one RLS-checked RPC (20261217220000). The old path inserted the
    // thread with insert().select() — INSERT ... RETURNING — which the
    // participants-only SELECT policy always refused for a brand-new thread.
    const { data: threadId, error: createError } = await this.client.rpc(
      "create_message_thread",
      {
        p_agency_id: session.agencyId,
        p_recipient_ids: recipientIds,
        p_subject: subject,
        p_body: body,
        p_individual_id: individualId,
      },
    );
    throwMessagingIf(createError, CONVERSATION_START_FAILED);
    if (typeof threadId !== "string" || !threadId) {
      throw new Error(CONVERSATION_START_FAILED);
    }
    // A notification hiccup after a successful create must never report the
    // create as failed: the conversation exists.
    try {
      const { thread } = await this.requireHostedParticipant(session, threadId);
      const bundle = await this.messageBundle(session, [threadId]);
      const message = bundle.messages.find((row) => row.kind === "user");
      if (message) {
        await this.notifyMessageRecipients(
          session,
          thread,
          bundle.participants,
          bundle.messages,
          message,
          recipientIds,
        );
      }
    } catch (err) {
      console.error("[messaging] conversation started; notifying recipients failed", err);
    }
    return threadId;
  }

  async sendMessage(threadId: string, body: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    const { thread } = await this.requireHostedParticipant(session, threadId);
    const text = validateMessageBody(body);
    const { data, error } = await this.client
      .from("messages")
      .insert({
        thread_id: thread.id,
        agency_id: session.agencyId,
        sender_id: session.userId,
        kind: "user",
        body: text,
      })
      .select("*")
      .single();
    throwMessagingIf(error, "Could not send the message.");
    const message = this.messageFromRow(data as Record<string, unknown>);
    const { error: readError } = await this.client
      .from("message_participants")
      .update({ last_read_at: message.createdAt, hidden_at: null })
      .eq("thread_id", thread.id)
      .eq("user_id", session.userId);
    throwMessagingIf(readError, "Could not update the conversation.");
    const bundle = await this.messageBundle(session, [thread.id]);
    await this.notifyMessageRecipients(
      session,
      thread,
      bundle.participants,
      bundle.messages,
      message,
      bundle.participants.map((row) => row.userId),
    );
    return {
      id: message.id,
      threadId: message.threadId,
      senderId: message.senderId,
      senderName: session.fullName,
      kind: message.kind,
      body: message.body,
      createdAt: message.createdAt,
    };
  }

  async markThreadRead(threadId: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    await this.requireHostedParticipant(session, threadId);
    const { data } = await this.client
      .from("messages")
      .select("created_at")
      .eq("thread_id", threadId)
      .order("created_at", { ascending: false })
      .limit(1);
    const latest = (data ?? [])[0] as { created_at: string } | undefined;
    if (!latest) return;
    const { error } = await this.client
      .from("message_participants")
      .update({ last_read_at: latest.created_at })
      .eq("thread_id", threadId)
      .eq("user_id", session.userId);
    throwMessagingIf(error, "Could not mark the conversation read.");
  }

  async addThreadParticipant(threadId: string, userId: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    const { thread } = await this.requireHostedParticipant(session, threadId);
    if (isSiteGroup(thread)) throw new Error(SITE_GROUP_MANAGED_MESSAGE);
    const existing = await this.client
      .from("message_participants")
      .select("user_id")
      .eq("thread_id", threadId)
      .eq("user_id", userId)
      .maybeSingle();
    if (existing.data) {
      throw new Error("That staff member is already in this conversation.");
    }
    const memberships = await this.messagingMemberships(session);
    if (!memberships.some((row) => (row.user_id as string) === userId)) {
      throw new Error("Choose a staff member in this agency who can use messaging.");
    }
    const { error } = await this.client.from("message_participants").insert({
      thread_id: thread.id,
      agency_id: session.agencyId,
      user_id: userId,
      added_by: session.userId,
    });
    throwMessagingIf(error, "Could not add that staff member.");
    // The DB trigger writes the visible "added" system note; it also bumps
    // the thread's last activity. Notify only the person who was added.
    const bundle = await this.messageBundle(session, [thread.id]);
    const note = [...bundle.messages].reverse().find((row) => row.kind === "system");
    if (note) {
      await this.notifyMessageRecipients(
        session,
        thread,
        bundle.participants,
        bundle.messages,
        note,
        [userId],
      );
    }
  }

  async renameMessageThread(threadId: string, name: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    // T783: threads have no UPDATE policy; the RPC checks membership and the
    // kind of group, and writes the note and the Activity entry with it.
    const { error } = await this.client.rpc("rename_message_thread", {
      p_thread_id: threadId,
      p_name: validateGroupName(name),
    });
    throwMessagingIf(error, "Couldn't rename that group. Please try again.");
  }

  async hideMessageThread(threadId: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    await this.requireHostedParticipant(session, threadId);
    const { error } = await this.client
      .from("message_participants")
      .update({ hidden_at: new Date().toISOString() })
      .eq("thread_id", threadId)
      .eq("user_id", session.userId);
    throwMessagingIf(error, "Could not hide the conversation.");
  }

  async leaveMessageThread(threadId: string) {
    const session = await this.requireSession();
    this.assertMessaging(session);
    // T839: participants have no DELETE policy; the RPC removes only the
    // caller's own row, and writes the note and the Activity entry with it.
    const { error } = await this.client.rpc("leave_message_thread", { p_thread_id: threadId });
    throwMessagingIf(error, "Couldn't leave that group. Please try again.");
  }

  async listIndividualMessageThreads(individualId: string) {
    const session = await this.requireSession();
    if (!canUseMessaging(session)) return [];
    try {
      await this.assertIndividualReadable(session, individualId);
    } catch {
      return [];
    }
    const { data, error } = await this.client
      .from("message_threads")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId);
    throwMessagingIf(error, "Could not load conversations.");
    const threadIds = (data ?? []).map((row) => (row as { id: string }).id);
    const bundle = await this.messageBundle(session, threadIds);
    const mine = new Set(
      bundle.participants
        .filter((row) => row.userId === session.userId)
        .map((row) => row.threadId),
    );
    const people = await this.messagePeople(
      session,
      threadPeopleIds(bundle.participants, bundle.messages),
    );
    const person = await this.individualRecord(individualId);
    const views = bundle.threads
      .filter((thread) => mine.has(thread.id))
      .map((thread) =>
        this.assembleHostedThread(
          session,
          thread,
          bundle.participants.filter((row) => row.threadId === thread.id),
          bundle.messages.filter((row) => row.threadId === thread.id),
          people.names,
          people.roles,
          person?.fullName ?? null,
        ),
      );
    return sortThreads(views);
  }

  async getMessageUnreadTotal() {
    return unreadTotal(await this.listMessageThreads());
  }

  /**
   * T594: message search. Scoped to the viewer's visible conversations
   * (the same list the inbox shows) AND to rows RLS lets a participant
   * read; the match runs in the database (ILIKE, wildcards escaped).
   */
  async searchMessages(query: string) {
    const text = normalizeSearchQuery(query);
    if (text.length < MESSAGE_SEARCH_MIN) return [];
    const session = await this.requireSession();
    if (!canUseMessaging(session)) return [];
    const threads = await this.listMessageThreads();
    if (!threads.length) return [];
    const { data, error } = await this.client
      .from("messages")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("kind", "user")
      .in("thread_id", threads.map((thread) => thread.id))
      .ilike("body", `%${escapeLikePattern(text)}%`)
      .order("created_at", { ascending: false })
      .limit(MESSAGE_SEARCH_LIMIT);
    throwMessagingIf(error, "Could not search messages.");
    const rows = (data ?? []).map((row) => this.messageFromRow(row as Record<string, unknown>));
    const { names } = await this.messagePeople(session, threadPeopleIds([], rows));
    return messageSearchHits(threads, rows, text, (userId) => names.get(userId) ?? "");
  }

  watchSessionLoss(onLoss: () => void) {
    let stopped = false;
    let checking = false;
    let hadSession = false;
    const loseSession = () => {
      hadSession = false;
      onLoss();
    };
    const { data: { subscription } } = this.client.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT" && hadSession) loseSession();
      else if (session) hadSession = true;
    });
    const check = async () => {
      if (checking || stopped) return;
      checking = true;
      try {
        const { data: before } = await this.client.auth.getSession();
        if (stopped) return;
        if (!before.session) {
          if (hadSession) loseSession();
          return;
        }
        hadSession = true;
        const { data, error } = await this.client.rpc("password_session_active");
        if (stopped || (data !== false && !isEndedSessionError(error))) return;
        const { data: after } = await this.client.auth.getSession();
        if (stopped || after.session?.access_token !== before.session.access_token) return;
        loseSession();
        await this.client.auth.signOut({ scope: "local" });
      } catch {
        // The next check retries transient connection failures.
      } finally {
        checking = false;
      }
    };
    // The server refuses an ended session on every request by itself; this
    // takes the records off the screen. Nobody is looking at a hidden tab, so
    // it checks again the moment the tab is back in view.
    const stopPolling = pollWhileVisible(() => void check(), HostedApi.SESSION_CHECK_MS);
    void check();
    return () => {
      stopped = true;
      subscription.unsubscribe();
      stopPolling();
    };
  }

  async getSession(): Promise<SessionUser | null> {
    const now = Date.now();
    const kept = this.sessionLookup;
    if (kept && now - kept.at < HostedApi.SESSION_REUSE_MS) return kept.promise;
    const promise = this.lookUpSession();
    const lookup = { at: now, promise };
    this.sessionLookup = lookup;
    // A failed lookup is never kept: the next check tries again.
    promise.catch(() => {
      if (this.sessionLookup === lookup) this.sessionLookup = null;
    });
    return promise;
  }

  private async lookUpSession() {
    const { data, error } = await this.client.auth.getUser();
    if (!data?.user) {
      // T525: only a definite "no session" (401/403, missing session) counts
      // as signed out. A dropped connection or a server hiccup while checking
      // is an error the caller can retry; reading it as null showed the
      // sign-in screen to someone whose session was fine.
      if (isTransientAuthError(error)) {
        throw new Error("Could not reach the server to check your sign-in. Your session is still open; try again.");
      }
      return null;
    }
    return this.sessionFromUser(data.user.id, data.user.email ?? "");
  }

  async signIn(input: LoginInput) {
    // Audit S1: the server resolves the account and checks the password, so
    // the account email never reaches the browser and an unknown username
    // looks exactly like a wrong password.
    const { data, error } = await this.client.functions.invoke("sign-in", {
      body: {
        agencyCode: normalizeAgencyCode(input.agencyCode),
        username: normalizeUsername(input.username),
        password: input.password,
      },
    });
    this.forgetSession();
    if (error) throw new Error(await signInErrorMessage(error));
    const tokens = data as { access_token?: string; refresh_token?: string } | null;
    if (!tokens?.access_token || !tokens.refresh_token) throw new Error(LOGIN_FAILED_MESSAGE);
    const { error: authError, data: auth } = await this.client.auth.setSession({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
    });
    if (authError || !auth.user) {
      throw new Error(LOGIN_FAILED_MESSAGE);
    }
    const session = await this.sessionFromUser(auth.user.id, auth.user.email ?? "");
    if (!session) {
      throw new Error(LOGIN_NO_MEMBERSHIP_MESSAGE);
    }
    // 13 CSR 65-3.050: track user log-in (server records device + IP).
    await this.logSignatureAudit({ action: "login" });
    return session;
  }

  async signOut() {
    // 13 CSR 65-3.050: track user log-out before the session is destroyed.
    await this.logSignatureAudit({ action: "logout" });
    // T525: end THIS device's session only. supabase-js defaults to the
    // global scope, which revokes every session the account holds, so a
    // sign-out (or the idle sign-out) on one device ended the
    // person's session on every other device mid-task: watchSessionLoss
    // there found its session revoked and dropped to the sign-in screen
    // right after a save. "local" still revokes this session on the server.
    // Other flows that must end every session keep their own server calls.
    const { error } = await this.client.auth.signOut({ scope: "local" });
    this.forgetSession();
    this.reference.clear();
    // Offline with an expired token, the library leaves the saved sign-in on
    // the device. On a shared device the person has to be told.
    throwIf(error, "Could not complete sign-out.");
  }

  // ── PHASE 8 FAMILY ACCESS ───────────────────────────────────────────────
  // Grants are written only by the audited SECURITY DEFINER functions; the
  // server re-checks the role and the Individual on every call.
  async listFamilyAccess(individualId: string): Promise<FamilyAccessGrant[]> {
    const session = await this.requireSession();
    if (!canManageFamilyAccess(session)) return [];
    const { data, error } = await this.client.rpc("viewer_access_list", { p_individual: individualId });
    throwIf(error, "Could not load family access.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapFamilyAccessGrant);
  }

  async grantFamilyAccess(input: FamilyAccessGrantInput): Promise<FamilyAccessLink> {
    const session = await this.requireSession();
    if (!canManageFamilyAccess(session)) {
      throw new Error("Only an administrator or house manager can give family access.");
    }
    const problem = validateFamilyAccessGrant(input);
    if (problem) throw new Error(problem);
    const { data, error } = await this.client.rpc("viewer_access_grant", {
      p_individual: input.individualId,
      p_input: {
        personName: input.personName.trim(),
        relationshipKind: input.relationshipKind,
        username: input.username.trim().toLowerCase(),
      },
    });
    throwIf(error, "Could not give family access.");
    return data as FamilyAccessLink;
  }

  async updateFamilyAccess(id: string, patch: { personName?: string; relationshipKind?: RelationshipKind }) {
    const session = await this.requireSession();
    if (!canManageFamilyAccess(session)) throw new Error("You cannot change family access.");
    const { error } = await this.client.rpc("viewer_access_update", {
      p_relationship: id,
      p_input: { personName: patch.personName?.trim() || null, relationshipKind: patch.relationshipKind ?? null },
    });
    throwIf(error, "Could not save the relationship.");
  }

  async renewFamilyAccessLink(id: string): Promise<FamilyAccessLink> {
    const session = await this.requireSession();
    if (!canManageFamilyAccess(session)) throw new Error("You cannot change family access.");
    const { data, error } = await this.client.rpc("viewer_access_renew", { p_relationship: id });
    throwIf(error, "Could not make a new link.");
    return data as FamilyAccessLink;
  }

  async revokeFamilyAccess(id: string, reason: string) {
    const session = await this.requireSession();
    if (!canManageFamilyAccess(session)) throw new Error("You cannot change family access.");
    const { error } = await this.client.rpc("viewer_access_revoke", { p_relationship: id, p_reason: reason.trim() });
    throwIf(error, "Could not end family access.");
  }

  async getViewerHome(): Promise<ViewerHome | null> {
    const { data: auth } = await this.client.auth.getUser();
    if (!auth.user) return null;
    const { data, error } = await this.client.rpc("viewer_home");
    if (error) return null;
    return mapViewerHome(data);
  }

  async deleteMyAccount() {
    await this.requireSession();
    const { data, error } = await this.client.functions.invoke("delete-account", { body: {} });
    if (error) {
      // A refusal (409) carries a message written for the person.
      let message = (data as { error?: string } | null)?.error;
      const context = (error as { context?: Response }).context;
      if (!message && context && typeof context.json === "function") {
        message = await context
          .json()
          .then((body: { error?: string }) => body?.error)
          .catch(() => undefined);
      }
      throw new Error(message || "Could not delete your account. Please try again.");
    }
    // The server already ended every session; clear this device's copy.
    await this.client.auth.signOut({ scope: "local" });
    this.forgetSession();
    this.reference.clear();
  }

  async changePassword(currentPassword: string, nextPassword: string) {
    const session = await this.requireSession();
    if (nextPassword.length < 8) {
      throw new Error("New password must be at least 8 characters.");
    }
    if (nextPassword === currentPassword) {
      throw new Error("Choose a new password that is different from the temporary one.");
    }
    const { data: locked } = await this.client.rpc("demo_writes_locked");
    if (locked === true) throw new Error(DEMO_READ_ONLY_MESSAGE);
    const { error: checkError } = await this.client.auth.signInWithPassword({
      email: session.email,
      password: currentPassword,
    });
    if (checkError) throw new Error("Current password is not correct.");
    const { error } = await this.client.auth.updateUser({ password: nextPassword });
    throwIf(error, "Could not update the password.");
    const { error: flagError } = await this.client.rpc("complete_password_change");
    throwIf(flagError, "Password was updated, but the account flag could not be cleared.");
    this.forgetSession();
  }

  async createAgency(input: CreateAgencyInput): Promise<CreateAgencyResult> {
    const { data, error } = await this.client.functions.invoke("create-agency", {
      body: {
        name: input.name.trim(),
        agencyIdentity: normalizeAgencyIdentity(input.agencyIdentity),
        stateCode: input.stateCode,
        slug: input.slug,
        adminFullName: input.adminFullName.trim(),
        adminUsername: input.adminUsername,
        adminTempPassword: input.adminTempPassword,
        provisionedBy: input.provisionedBy ?? "self",
      },
    });
    if (error) throw await agencySetupErrorFromInvoke(error);
    if ((data as { error?: string } | null)?.error) throw agencySetupErrorFromBody(data);
    const result = data as CreateAgencyResult;
    return {
      agencyCode: result.agencyCode,
      username: result.username,
      fullName: result.fullName,
      status: result.status ?? "pending",
    };
  }

  async assignMemberRole(
    userId: string,
    roleKey: string,
    siteId?: string | null,
    expiresOn?: string | null,
  ) {
    const session = await this.requireSession();
    if (!session.permissions["members.assign_roles"]) {
      throw new Error("You do not have permission to assign roles.");
    }
    if (!isRoleKey(roleKey)) throw new Error("Choose a valid role.");
    // HR-ROLES (2026-09-13): HR can assign operational roles, but granting
    // administrator stays with administrators.
    if (!canGrantRole(session.roleKey, roleKey)) {
      throw new Error("Only an administrator can grant that role.");
    }
    const { data: membership, error } = await this.client
      .from("memberships")
      .select("id, role_key, site_id")
      .eq("user_id", userId)
      .eq("agency_id", session.agencyId)
      .single();
    throwIf(error, "Staff member not found.");
    if (membership!.role_key === "administrator" && roleKey !== "administrator") {
      const { count } = await this.client
        .from("memberships")
        .select("id", { count: "exact", head: true })
        .eq("agency_id", session.agencyId)
        .eq("role_key", "administrator")
        // T664: an administrator whose access ended cannot run the agency.
        .or(`expires_on.is.null,expires_on.gte.${centralTodayIso()}`);
      if ((count ?? 0) < 2) {
        throw new Error("Keep at least one agency administrator.");
      }
    }
    const { error: updateError } = await this.client
      .from("memberships")
      .update({
        role: capabilityForRoleKey(roleKey),
        role_key: roleKey,
        site_id: siteId === undefined ? membership!.site_id : siteId,
        expires_on: expiresOn ?? null,
      })
      .eq("id", membership!.id);
    throwIf(updateError, "Could not assign that role.");
    this.forgetSession();
    await this.audit(
      session,
      "member.role_assigned",
      `${roleLabel(roleKey)} assigned`,
      "membership",
      membership!.id,
    );
  }

  async updateAgencyRole(roleKey: string, permissions: PermissionMap) {
    const session = await this.requireSession();
    // HR-ROLES (2026-09-13): editing the role templates themselves is a
    // separate permission from assigning roles to people, so HR cannot use
    // role assignment to escalate its own access.
    if (!session.permissions["roles.manage"]) {
      throw new Error("Only administrators can edit role access.");
    }
    if (!isRoleKey(roleKey)) throw new Error("Choose a valid role.");
    if (roleKey === "administrator" && !permissions["members.assign_roles"]) {
      throw new Error("The administrator role must keep role-assignment access.");
    }
    if (roleKey === "administrator" && !permissions["roles.manage"]) {
      throw new Error("The administrator role must keep role-management access.");
    }
    const { error } = await this.changing(["roles"], this.client
      .from("agency_roles")
      .update({ permissions })
      .eq("agency_id", session.agencyId)
      .eq("template_key", roleKey));
    throwIf(error, "Could not update that role.");
    this.forgetSession();
    await this.audit(
      session,
      "role.updated",
      `${roleLabel(roleKey)} access levels updated`,
      "agency_role",
    );
  }

  async resetMemberPassword(userId: string, reason: string, confirmed: boolean) {
    const session = await this.requireSession();
    if (!canResetStaffPassword(session.roleKey)) {
      throw new Error("You do not have permission to reset passwords.");
    }
    const { data, error } = await this.client.functions.invoke("reset-member-password", {
      body: { userId, reason, confirmed },
    });
    if (!error && typeof data?.link === "string" && /#\/set-password\/[0-9a-f]{64}$/.test(data.link)) {
      return { link: data.link };
    }
    throw new Error(await passwordRecoveryError(error, "Could not reset that password."));
  }

  async listStaffPasswordResets(userId: string) {
    const session = await this.requireSession();
    if (!canResetStaffPassword(session.roleKey)) return [];
    const { data, error } = await this.client.from("audit_events")
      .select("detail, created_at")
      .eq("agency_id", session.agencyId)
      .eq("target_id", userId)
      .eq("action", "member.password_reset")
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load password reset history.");
    return (data ?? []).map((row) => ({ detail: row.detail as string, createdAt: row.created_at as string }));
  }

  async requestPasswordRecovery(input: Pick<LoginInput, "agencyCode" | "username">) {
    await this.client.functions.invoke("password-recovery", { body: input });
  }

  async redeemPasswordRecovery(token: string, password: string) {
    const { data, error } = await this.client.functions.invoke("password-recovery", {
      body: { action: "redeem", token, password },
    });
    if (!error && typeof data?.requestedBy === "string") return data.requestedBy;
    throw new Error(await passwordRecoveryError(error, "Could not set the password. Try again."));
  }

  async checkPasswordRecovery(token: string): Promise<"ready" | "unavailable"> {
    const { error } = await this.client.functions.invoke("password-recovery", {
      body: { action: "check", token },
    });
    // Only a definite 410 dead-ends the page; anything uncertain shows the form.
    if (error instanceof FunctionsHttpError && (error.context as Response | undefined)?.status === 410) {
      return "unavailable";
    }
    return "ready";
  }

  async getStaffSignInLock(userId: string): Promise<SignInLockStatus> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("staff_sign_in_lock_status", { p_target: userId });
    throwIf(error, "Could not check this person’s sign-in.");
    const row = (Array.isArray(data) ? data[0] : data) as
      | { locked?: boolean; locked_until?: string | null; recent_failures?: number }
      | null;
    return {
      locked: row?.locked === true,
      lockedUntil: row?.locked_until ?? null,
      recentFailures: Number(row?.recent_failures ?? 0),
    };
  }

  async unlockStaffSignIn(userId: string): Promise<void> {
    const session = await this.requireSession();
    if (!canUnlockSignIn(session.permissions)) {
      throw new Error("You do not have permission to unlock sign-in.");
    }
    const { error } = await this.client.rpc("unlock_staff_sign_in", { p_target: userId });
    throwIf(error, "Could not unlock this person’s sign-in.");
  }

  // T664: every rule (permission, self, last administrator, live session) is
  // in the database functions; their messages are written for the screen.
  async getStaffAccountStatus(userId: string): Promise<StaffAccountView> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("staff_account_status", { p_target: userId });
    throwIf(error, "Could not check this person’s account.");
    return data as StaffAccountView;
  }

  async deactivateStaff(userId: string, reason: string, confirmed: boolean): Promise<{ releasedShifts: number }> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("deactivate_staff", {
      p_target: userId, p_reason: reason, p_confirmed: confirmed,
    });
    throwIf(error, "Could not deactivate this account.");
    return { releasedShifts: Number((data as { releasedShifts?: number } | null)?.releasedShifts ?? 0) };
  }

  async reactivateStaff(userId: string, reason: string, confirmed: boolean): Promise<StaffReactivation> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("reactivate_staff", {
      p_target: userId, p_reason: reason, p_confirmed: confirmed,
    });
    throwIf(error, "Could not reactivate this account.");
    const result = data as Partial<StaffReactivation> | null;
    return { accessEnded: result?.accessEnded === true, signInHeld: result?.signInHeld === true };
  }

  async listAgencies(): Promise<PendingAgency[]> {
    const session = await this.requireSession();
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can list agencies.");
    }
    const { data, error } = await this.client
      .from("agencies")
      .select("id, name, agency_code, state_code, provisioned_by, status, email, phone")
      .order("name");
    throwIf(error, "Could not load agencies.");
    return (data ?? []).map((row) => ({
      id: row.id as string,
      name: row.name as string,
      agencyCode: String(row.agency_code),
      stateCode: String(row.state_code),
      provisionedBy: row.provisioned_by === "platform" ? "platform" : "self",
      status: row.status as AgencyStatus,
      email: String(row.email ?? ""),
      phone: String(row.phone ?? ""),
    }));
  }

  async listPendingAgencies(): Promise<PendingAgency[]> {
    const session = await this.requireSession();
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can review agency setups.");
    }
    const { data, error } = await this.client
      .from("agencies")
      .select("id, name, agency_code, state_code, provisioned_by, status, email, phone")
      .eq("status", "pending")
      .order("name");
    throwIf(error, "Could not load pending agencies.");
    return (data ?? []).map((row) => ({
      id: row.id as string,
      name: row.name as string,
      agencyCode: String(row.agency_code),
      stateCode: String(row.state_code),
      provisionedBy: row.provisioned_by === "platform" ? "platform" : "self",
      status: "pending",
      email: String(row.email ?? ""),
      phone: String(row.phone ?? ""),
    }));
  }

  async getIdleTimeout(agencyId: string) {
    const { data, error } = await this.client.from("agency_idle_timeout")
      .select("timeout_minutes").eq("agency_id", agencyId).maybeSingle();
    throwIf(error, "Could not load the idle timeout.");
    return data ? data.timeout_minutes as number | null : DEFAULT_IDLE_TIMEOUT_MINUTES;
  }

  async setIdleTimeout(agencyId: string, minutes: number | null) {
    if (!validIdleTimeout(minutes)) throw new Error("Enter a valid idle timeout.");
    const { error } = await this.client.from("agency_idle_timeout")
      .upsert({ agency_id: agencyId, timeout_minutes: minutes });
    throwIf(error, "Could not save the idle timeout.");
  }

  async updateAgencyIdentity(identity: AgencyIdentity) {
    const session = await this.requireSession();
    const { error } = await this.changing(["identity"], this.client.rpc("update_agency_identity", {
      p_agency_id: session.agencyId,
      p_identity: normalizeAgencyIdentity(identity),
    }));
    throwIf(error, "Could not save organization details.");
    this.forgetSession();
  }

  async setAgencyStatus(agencyId: string, status: AgencyStatus) {
    const session = await this.requireSession();
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can approve agency setups.");
    }
    const { data: current, error: readError } = await this.client
      .from("agencies")
      .select("status")
      .eq("id", agencyId)
      .maybeSingle();
    throwIf(readError, "Could not update that agency.");
    if (!current) throw new Error("Agency not found.");
    // F-2: rejected is terminal. Re-activating a rejected row whose code
    // was re-issued would collide with the code's live holder.
    if (current.status === "rejected" && status !== "rejected") {
      throw new Error(
        "A rejection is final — that agency can't change status. Its code is free for a new application.",
      );
    }
    const { error } = await this.client
      .from("agencies")
      .update({ status })
      .eq("id", agencyId);
    throwIf(error, "Could not update that agency.");
    this.forgetSession();
  }

  async searchActivity(session: SessionUser, text: string): Promise<Activity[]> {
    if (text.trim().length < 2) return [];
    return this.listActivity(session, { text, limit: ACTIVITY_SEARCH_LIMIT });
  }

  async listActivity(session: SessionUser, query: ActivityQuery = {}): Promise<Activity[]> {
    // The same reader rule as the workspace's activity list; the
    // audit_events policies return only rows the caller may read.
    const scope = this.activityScope(session);
    if (scope === "own") return [];
    const terms = activitySearchTerms(query.text ?? "");
    if (query.text !== undefined && terms.length === 0) return [];
    const withholdPeople = terms.length > 0 && (await this.activitySearchNamesPerson(session.agencyId, terms));
    const { data, error } = await this.activityRows(session.agencyId, query, terms, withholdPeople);
    throwIf(error, query.text ? "Could not search the Activity log." : "Could not load the Activity log.");
    return this.readableActivity(data ?? [], scope, session, await this.activityIndividualNames(data ?? []));
  }

  /** The database sets the viewer, agency and time, and skips repeats within 15 minutes. */
  async recordChartView(individualId: string): Promise<void> {
    const { error } = await this.client.rpc("record_chart_view", {
      p_individual_id: individualId,
      p_surface: nativePlatform(),
    });
    throwIf(error, "Could not record this chart view.");
  }

  /** Refused by the database for anyone but an administrator or auditor. */
  async listChartViews(session: SessionUser, text = ""): Promise<ChartView[]> {
    const { data, error } = await this.client.rpc("list_chart_views", {
      p_agency_id: session.agencyId,
      p_terms: activitySearchTerms(text),
      p_limit: text ? ACTIVITY_SEARCH_LIMIT : ACTIVITY_LATEST_LIMIT,
    });
    throwIf(error, "Could not load chart views.");
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      viewedAt: String(row.viewed_at),
      viewerName: String(row.viewer_name),
      individualName: String(row.individual_name),
      surface: String(row.surface),
    }));
  }

  /**
   * D68 retest: names for the Individuals person-level assignment entries
   * refer to, read through the caller's own RLS (individuals_select →
   * private.can_read_individual) — an Individual the caller may not read
   * simply has no name here. A failed lookup only means no names.
   */
  private async activityIndividualNames(
    rows: readonly Record<string, unknown>[],
  ): Promise<Map<string, string>> {
    const ids = staffAssignmentActivityIndividualIds(
      rows.map((row) => ({ action: row.action, metadata: { individual_id: row.individual_id } })),
    );
    if (ids.length === 0) return new Map();
    const { data, error } = await this.client.from("individuals").select("id, full_name").in("id", ids);
    if (error) return new Map();
    return new Map((data ?? []).map((row) => [row.id as string, row.full_name as string]));
  }

  /**
   * ACTIVITY-LOG CORRECTNESS: the one audit_events reader — the workspace's
   * latest list, the page's refresh, the word search (T147: every word must
   * appear in the action or the detail; one AND-ed or() filter per word) and a
   * target's entries (T149: a person's permission changes).
   */
  private activityRows(
    agencyId: string,
    query: ActivityQuery,
    terms: readonly string[],
    withholdPeople = false,
  ) {
    let rows = this.client.from("audit_events").select(ACTIVITY_COLUMNS).eq("agency_id", agencyId);
    if (query.actions) rows = rows.in("action", [...query.actions]);
    if (query.targetType !== undefined) rows = rows.eq("target_type", query.targetType);
    if (query.targetId !== undefined) rows = rows.eq("target_id", query.targetId);
    // Terms are letter/digit runs only (activitySearchTerms), so they can
    // carry neither filter syntax nor LIKE wildcards.
    // T810: a word of an entry's title finds it even when its code lacks it.
    for (const term of terms) {
      const titled = activityLabelPatterns(term).map((pattern) => `,action.ilike.${pattern}`).join("");
      rows = rows.or(`action.ilike.%${term}%,detail.ilike.%${term}%${titled}`);
    }
    // T535: a search that names a person leaves out the entries that
    // withhold a person (private.activity_entry_withholds_person).
    if (withholdPeople) {
      rows = rows
        .not("action", "in", `(${PERSON_WITHHELD_ACTIONS.map((action) => `"${action}"`).join(",")})`)
        .or("action.not.like.staff_assignment.*,metadata->>individual_id.is.null");
    }
    return rows.order("created_at", { ascending: false }).limit(query.limit ?? ACTIVITY_LATEST_LIMIT);
  }

  /**
   * T535: do these search words name a person of the agency? Answered by the
   * database (public.activity_search_names_person), which reads every person
   * — including ones this caller may not open — and returns one boolean. If
   * the check fails, the search fails closed: it leaves the entries that
   * withhold a person out.
   */
  private async activitySearchNamesPerson(agencyId: string, terms: readonly string[]): Promise<boolean> {
    try {
      const { data, error } = await this.client.rpc("activity_search_names_person", {
        p_agency_id: agencyId,
        p_terms: [...terms],
      });
      if (error) return true;
      return data !== false;
    } catch {
      return true;
    }
  }

  private activityScope(session: SessionUser) {
    // T110: activity.read holders read the workforce slice; D50: the HR
    // role's activity.read reads the full feed (audit_select_hr_full). The
    // audit_events policies return only those rows, and the shared filter
    // keeps the client to the same rule.
    return activityLogScope(
      session,
      hasPermission(session, "audit.read") || hasPermission(session, "individuals.view"),
    );
  }

  private readableActivity(
    rows: readonly Record<string, unknown>[],
    scope: ReturnType<typeof activityLogScope>,
    session: SessionUser,
    individualNames: ReadonlyMap<string, string> = new Map(),
  ): Activity[] {
    if (scope === "own") return [];
    const nameOf = (id: string) => individualNames.get(id) ?? null;
    return filterActivityRows(
      rows.map((event) => ({ ...event, action: String(event.action) })),
      scope,
      session.userId,
    ).map((event) => hostedActivity(event, nameOf));
  }

  /** The people and houses each kept answer of requirements was read with. */
  private readonly requirementsReadWith = new WeakMap<object, string>();

  /** The role list, for screens. Checks made before a save read it themselves. */
  private agencyRoles(agencyId: string) {
    return this.reference.read(agencyId, "roles", () =>
      this.client.from("agency_roles").select("*").eq("agency_id", agencyId));
  }

  async loadWorkspace(session: SessionUser): Promise<WorkspaceView> {
    const agencyId = session.agencyId;
    const readRequirements = () =>
      this.reference.read(agencyId, "requirements", () =>
        this.client.from("requirement_definitions").select("*").eq("agency_id", agencyId));
    // Every role's full permission map. Only Roles & access and the access
    // grants on Staff show it, and both are open to roles.manage alone.
    const showsRoles = hasPermission(session, "roles.manage");
    const [
      sitesRes,
      programsRes,
      individualsRes,
      profilesRes,
      membershipsRes,
      documentsRes,
      versionsRes,
      requirementsKept,
      packetsRes,
      rowsRes,
      auditRes,
      rolesRes,
      scoreRes,
      indProfilesRes,
      obligationsRes,
      obligationSigsRes,
      submissionsRes,
      renewalsRes,
      chartFilesRes,
      medsRes,
      checklistsRes,
      monthlyDueRes,
      equipmentRes,
      equipmentLogsRes,
      drillsRes,
      safetyRes,
      siteFactsRes,
      reviewsRes,
      brandingRes,
      assignmentsRes,
      appointmentsRes,
    ] = await Promise.all([
      this.client.from("sites").select(SITE_COLUMNS).eq("agency_id", agencyId),
      this.reference.read(agencyId, "programs", () => this.client.from("programs").select("*").eq("agency_id", agencyId)),
      this.client.from("individuals").select(INDIVIDUAL_COLUMNS).eq("agency_id", agencyId),
      this.client.from("profiles").select(PROFILE_COLUMNS),
      this.client.from("memberships").select("user_id, role, role_key, site_id, expires_on").eq("agency_id", agencyId),
      this.client.from("documents").select(DOCUMENT_COLUMNS).eq("agency_id", agencyId),
      this.client.from("document_versions").select("*").eq("agency_id", agencyId),
      readRequirements(),
      this.client.from("acknowledgment_packets").select("*").eq("agency_id", agencyId),
      this.client.from("acknowledgment_rows").select(ACK_ROW_COLUMNS).eq("agency_id", agencyId),
      this.activityRows(agencyId, {}, []),
      showsRoles ? this.agencyRoles(agencyId) : { data: [], error: null },
      this.client.rpc("agency_scorecard", { p_agency_id: agencyId }),
      this.client.from("individual_profiles").select("individual_id, profile").eq("agency_id", agencyId),
      this.client.from("obligations").select(OBLIGATION_COLUMNS).eq("agency_id", agencyId),
      this.client.from("obligation_signatures").select(OBLIGATION_SIGNATURE_COLUMNS).eq("agency_id", agencyId),
      this.client.from("packet_submissions").select("*").eq("agency_id", agencyId),
      this.client.from("clinical_renewals").select(CLINICAL_RENEWAL_COLUMNS).eq("agency_id", agencyId),
      this.client
        .from("chart_files")
        .select("*")
        .eq("agency_id", agencyId)
        .eq("kind", "renewal")
        .order("created_at", { ascending: true }),
      this.client.from("medications").select(MEDICATION_COLUMNS).eq("agency_id", agencyId),
      this.client.from("training_checklists").select(TRAINING_CHECKLIST_COLUMNS).eq("agency_id", agencyId),
      this.reference.read(agencyId, "monthlyDue", () =>
        this.client.from("agency_monthly_due").select("*").eq("agency_id", agencyId).maybeSingle()),
      this.client.from("adaptive_equipment").select("*").eq("agency_id", agencyId),
      this.client.from("equipment_month_logs").select(EQUIPMENT_MONTH_LOG_COLUMNS).eq("agency_id", agencyId),
      this.client.from("emergency_drills").select(EMERGENCY_DRILL_COLUMNS).eq("agency_id", agencyId),
      this.client.from("home_safety_reports").select(HOME_SAFETY_REPORT_COLUMNS).eq("agency_id", agencyId),
      this.client.from("site_facts").select("site_id, facts").eq("agency_id", agencyId),
      this.client.from("site_reviews").select("*").eq("agency_id", agencyId),
      this.reference.read(agencyId, "branding", () =>
        this.client.from("agency_branding").select("*").eq("agency_id", agencyId).maybeSingle()),
      this.client.from("staff_assignments").select("user_id, site_id, individual_id, starts_on, ends_on").eq("agency_id", agencyId),
      this.client.from("appointments").select("*").eq("agency_id", agencyId),
    ]);

    for (const result of [
      sitesRes,
      programsRes,
      individualsRes,
      profilesRes,
      membershipsRes,
      documentsRes,
      versionsRes,
      requirementsKept,
      packetsRes,
      rowsRes,
      auditRes,
      scoreRes,
      rolesRes,
      indProfilesRes,
      obligationsRes,
      obligationSigsRes,
      submissionsRes,
      renewalsRes,
      chartFilesRes,
      medsRes,
      checklistsRes,
      monthlyDueRes,
      equipmentRes,
      equipmentLogsRes,
      drillsRes,
      safetyRes,
      siteFactsRes,
      reviewsRes,
      brandingRes,
      assignmentsRes,
    ]) {
      throwIf(result.error, "Could not load the agency workspace.");
    }
    // A requirement is readable when its person (or, without one, its house)
    // is. When that changed since the kept copy was read (a move, a discharge,
    // access given or taken away), the copy is not this person's to see.
    const readable = JSON.stringify([individualsRes.data, sitesRes.data].map((rows) =>
      (rows ?? []).map((row: Record<string, unknown>) => `${row.id} ${row.site_id ?? ""} ${row.status ?? ""}`).sort()));
    let requirementsRes = requirementsKept;
    const readWith = this.requirementsReadWith.get(requirementsRes);
    if (readWith !== undefined && readWith !== readable) {
      this.reference.forget("requirements");
      requirementsRes = await readRequirements();
      throwIf(requirementsRes.error, "Could not load the agency workspace.");
    }
    this.requirementsReadWith.set(requirementsRes, readable);
    // Appointments ship with Health H1; ignore until the migration is applied.
    const appointmentRows = appointmentsRes.error ? [] : (appointmentsRes.data ?? []);

    const canViewPeople = hasPermission(session, "individuals.view");
    const activityScope = this.activityScope(session);
    const sites = (sitesRes.data ?? []).map(mapSite);
    const programs = programsRes.data ?? [];
    const readablePeople = canViewPeople
      ? (individualsRes.data ?? []).map(mapIndividual)
      : [];
    // T456: discharged people leave every active list, count and score. RLS
    // returns them only to agency-wide readers and holders of
    // individuals.discharge, who get them in dischargedIndividuals.
    const individuals = readablePeople.filter((person) => !isDischarged(person));
    const dischargedPeople = readablePeople.filter((person) => isDischarged(person));
    const dischargedIds = new Set(dischargedPeople.map((person) => person.id));
    // D68 retest: a person-level assignee reads one Individual but not their
    // house (sites_select stays closed, so no site filter entry). The house
    // NAME still labels that person — read through a definer RPC that only
    // answers for houses of Individuals the caller may read.
    const visibleSiteIds = new Set(sites.map((site) => site.id));
    const individualSiteLabels = new Map<string, string>();
    if (readablePeople.some((person) => person.siteId && !visibleSiteIds.has(person.siteId))) {
      const { data: labelRows, error: labelError } = await this.client.rpc("readable_individual_site_names");
      if (!labelError) {
        for (const row of (labelRows ?? []) as { id: string; name: string }[]) {
          individualSiteLabels.set(row.id, row.name);
        }
      }
    }
    const profiles = (profilesRes.data ?? []).map(mapProfile);
    const memberships = membershipsRes.data ?? [];
    const documents = canViewPeople
      ? (documentsRes.data ?? []).map(mapDocument)
      : [];
    const versions = canViewPeople
      ? (versionsRes.data ?? []).map(mapVersion)
      : [];
    const requirements = canViewPeople
      ? (requirementsRes.data ?? [])
          .map(mapRequirementRow)
          .filter((row) => !row.individualId || !dischargedIds.has(row.individualId))
      : [];
    const packets = canViewPeople
      ? (packetsRes.data ?? []).map(mapPacket)
      : [];
    const rows = canViewPeople ? (rowsRes.data ?? []).map(mapAckRow) : [];
    const profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));
    const membershipByUser = Object.fromEntries(
      memberships.map((m) => [m.user_id as string, m]),
    );
    const siteById = Object.fromEntries(sites.map((s) => [s.id, s]));
    const programById = Object.fromEntries(
      programs.map((p) => [p.id as string, p.name as string]),
    );
    const documentById = Object.fromEntries(documents.map((d) => [d.id, d]));
    const versionById = Object.fromEntries(versions.map((v) => [v.id, v]));
    const individualById = Object.fromEntries(individuals.map((p) => [p.id, p]));
    // T664: people whose account is deactivated leave the roster (deactivatedStaff).
    const isDeactivated = (userId: unknown) =>
      profileById[userId as string]?.accountStatus === "deactivated";
    const managerBySite = Object.fromEntries(
      memberships
        .filter((m) => m.role === "manager" && m.site_id && !isDeactivated(m.user_id))
        .map((m) => {
          const profile = profileById[m.user_id as string];
          return [m.site_id as string, profile?.fullName ?? "Unassigned"];
        }),
    );
    const fallbackManager =
      profiles.find((p) => !isDeactivated(p.id) && membershipByUser[p.id]?.role === "administrator")?.fullName ??
      session.fullName;
    const colors = ["purple", "green", "peach", "blue"];

    const individualProfiles = new Map<string, IndividualProfile>();
    const readableById = Object.fromEntries(readablePeople.map((p) => [p.id, p]));
    for (const row of (indProfilesRes.data ?? []) as Record<string, unknown>[]) {
      const person = readableById[row.individual_id as string];
      if (person) individualProfiles.set(person.id, normalizeProfile(person, profileFromRow(person, row)));
    }
    // Idempotent per-load collection setup (monthly cycles, renewal rows,
    // training rosters), then re-read the tables it may have added rows to,
    // unless the reads above already held every row setup looks for.
    const mayHaveAddedRows = canViewPeople &&
      await this.ensureHostedCollections(session, {
        sites,
        individuals,
        individualProfiles,
        // T456: active people only — no month logs for a discharged
        // person's equipment (renewals and checklists already use the
        // active list above).
        equipment: (equipmentRes.data ?? [])
          .map(mapAdaptiveEquipment)
          .filter((item) => !dischargedIds.has(item.individualId)),
        firstRead: {
          clinical_renewals: renewalsRes.data ?? [],
          training_checklists: checklistsRes.data ?? [],
          equipment_month_logs: equipmentLogsRes.data ?? [],
          emergency_drills: drillsRes.data ?? [],
          home_safety_reports: safetyRes.data ?? [],
          site_reviews: reviewsRes.data ?? [],
        },
        staffing: { assignments: assignmentsRes.data ?? [], memberships },
      });
    if (mayHaveAddedRows) {
      const [renewalsFresh, checklistsFresh, equipmentLogsFresh, drillsFresh, safetyFresh, reviewsFresh] =
        await Promise.all([
          this.client.from("clinical_renewals").select(CLINICAL_RENEWAL_COLUMNS).eq("agency_id", agencyId),
          this.client.from("training_checklists").select(TRAINING_CHECKLIST_COLUMNS).eq("agency_id", agencyId),
          this.client.from("equipment_month_logs").select(EQUIPMENT_MONTH_LOG_COLUMNS).eq("agency_id", agencyId),
          this.client.from("emergency_drills").select(EMERGENCY_DRILL_COLUMNS).eq("agency_id", agencyId),
          this.client.from("home_safety_reports").select(HOME_SAFETY_REPORT_COLUMNS).eq("agency_id", agencyId),
          this.client.from("site_reviews").select("*").eq("agency_id", agencyId),
        ]);
      for (const result of [
        renewalsFresh,
        checklistsFresh,
        equipmentLogsFresh,
        drillsFresh,
        safetyFresh,
        reviewsFresh,
      ]) {
        throwIf(result.error, "Could not load the agency workspace.");
      }
      renewalsRes.data = renewalsFresh.data;
      checklistsRes.data = checklistsFresh.data;
      equipmentLogsRes.data = equipmentLogsFresh.data;
      drillsRes.data = drillsFresh.data;
      safetyRes.data = safetyFresh.data;
      reviewsRes.data = reviewsFresh.data;
    }

    const orderReminderDays = canViewPeople
      ? (await this.operatingRulesOnScreen(session)).orderReminderDays
      : undefined;
    // The MAR medication list derives from active orders: a medication fed by a
    // discontinued order drops off the board.
    const marMedications = (medsRes.data ?? []).map(mapMedication);
    const activeMedications = canViewPeople
      ? (await this.medicationsOnMar(agencyId, marMedications)).meds
      : marMedications;
    // T455: who works at each house now (readiness counts only their
    // training sheets, so it follows a person to a new house).
    const houseStaff = {
      memberships: (memberships as Record<string, unknown>[]).map((row) => ({
        userId: String(row.user_id),
        siteId: (row.site_id as string | null) ?? null,
        expiresOn: (row.expires_on as string | null) ?? null,
      })),
      assignments: ((assignmentsRes.data ?? []) as Record<string, unknown>[]).map((row) => ({
        userId: String(row.user_id),
        siteId: (row.site_id as string | null) ?? null,
        individualId: (row.individual_id as string | null) ?? null,
        startsOn: String(row.starts_on),
        endsOn: (row.ends_on as string | null) ?? null,
      })),
    };
    const stackFor = (person: IndividualRecord) =>
          this.hostedPlanStack(session, person, {
            orderReminderDays,
            profileRow:
              ((indProfilesRes.data ?? []) as Record<string, unknown>[]).find(
                (row) => row.individual_id === person.id,
              ) ?? null,
            obligations: (obligationsRes.data ?? []).map(mapObligation),
            signatures: (obligationSigsRes.data ?? []).map(mapObligationSignature),
            submissions: (submissionsRes.data ?? []).map((row) => ({
              individualId: row.individual_id as string,
              userId: row.user_id as string,
              submittedAt: (row.submitted_at as string | null) ?? null,
            })),
            renewals: (renewalsRes.data ?? []).map(mapClinicalRenewal),
            chartFiles: (chartFilesRes.data ?? []).map(mapChartFile),
            medications: activeMedications,
            appointments: appointmentRows.map(mapAppointment),
            checklists: (checklistsRes.data ?? []).map(mapTrainingChecklist),
            documents,
            versions,
            packets,
            rows,
            houseStaff,
          });
    const planStacks = canViewPeople ? individuals.map(stackFor) : [];
    // T456: the read-only chart of a discharged person.
    const dischargedPlanStacks = canViewPeople ? dischargedPeople.map(stackFor) : [];
    const monthly = {
      equipment: (equipmentRes.data ?? []).map(mapAdaptiveEquipment),
      equipmentLogs: (equipmentLogsRes.data ?? []).map(mapEquipmentMonthLog),
      drills: (drillsRes.data ?? []).map(mapEmergencyDrill),
      safetyReports: (safetyRes.data ?? []).map(mapHomeSafetyReport),
    };
    const monthlyDue = normalizeMonthlyDue(
      monthlyDueRes.data
        ? {
            equipmentDay: monthlyDueRes.data.equipment_day as number,
            drillDay: monthlyDueRes.data.drill_day as number,
            safetyDay: monthlyDueRes.data.safety_day as number,
          }
        : undefined,
    );
    const factsBySite = new Map<string, SiteFacts>();
    for (const row of (siteFactsRes.data ?? []) as Record<string, unknown>[]) {
      factsBySite.set(
        row.site_id as string,
        normalizeSiteFacts((row.facts as Partial<SiteFacts> | null) ?? {}),
      );
    }
    const siteReviews = (reviewsRes.data ?? []).map((row) =>
      normalizeSiteReview(
        applyWellWaterDefault(
          mapSiteReview(row),
          factsBySite.get(row.site_id as string) ?? normalizeSiteFacts(),
        ),
      ),
    );
    const [logoUrl, photos] = await Promise.all([
      this.hostedLogoDataUrl(agencyId),
      this.currentPhotos(agencyId),
    ]);

    // Pass 3 (simulation Phase D): the session user's own active
    // assignment site ids — site assignments directly, plus the site of
    // any Individual they are assigned to (active = starts_on <= today
    // and (ends_on null or >= today), mirroring the assignment branch of
    // private.can_read_site). RLS already scoped assignmentsRes to rows
    // this caller may read; filter to their own rows here.
    // D68 retest (access scope): HOUSE-level rows only. A person-level row
    // opens one Individual, never their house (no site filter entry).
    const assignmentToday = todayIso();
    const assignmentSiteIds = [...new Set(
      ((assignmentsRes.data ?? []) as Record<string, unknown>[])
        .filter((row) => row.user_id === session.userId &&
          !row.individual_id &&
          (row.starts_on as string) <= assignmentToday &&
          (!row.ends_on || (row.ends_on as string) >= assignmentToday))
        .map((row) => row.site_id as string | null)
        .filter((id): id is string => Boolean(id)),
    )];
    // D68 retest: the people a person-level row opens (their house stays out
    // of `sites`); only those the caller's RLS actually returned.
    const readableIndividualIds = new Set(individuals.map((person) => person.id));
    const assignedIndividualIds = [...new Set(
      ((assignmentsRes.data ?? []) as Record<string, unknown>[])
        .filter((row) => row.user_id === session.userId &&
          Boolean(row.individual_id) &&
          (row.starts_on as string) <= assignmentToday &&
          (!row.ends_on || (row.ends_on as string) >= assignmentToday))
        .map((row) => row.individual_id as string)
        .filter((id) => readableIndividualIds.has(id)),
    )];

    // One person as the people views read them (active list and the T456
    // discharged archive share it).
    const personView = (person: IndividualRecord, i: number) => {
        const site = siteById[person.siteId];
        return {
          id: person.id,
          name: person.fullName,
          site: site?.name ?? individualSiteLabels.get(person.siteId) ?? "Unknown site",
          siteId: person.siteId,
          dateOfBirth: person.dateOfBirth,
          manager: managerBySite[person.siteId] ?? fallbackManager,
          initials: person.fullName
            .split(" ")
            .map((part) => part[0])
            .join(""),
          color: colors[i % 4],
          profile: individualProfiles.get(person.id) ?? null,
          photoUrl: photos.get(person.id)?.url ?? null,
          photoTakenOn: photos.get(person.id)?.takenOn ?? null,
        };
    };
    // T456: the latest discharge row per discharged person (newest first).
    let dischargeRows: Record<string, unknown>[] = [];
    if (dischargedPeople.length > 0) {
      const { data: historyRows } = await this.client
        .from("individual_discharges")
        .select("individual_id, kind, reason_label, note, acted_by_name, created_at")
        .eq("agency_id", agencyId)
        .eq("kind", "discharged")
        .in("individual_id", dischargedPeople.map((person) => person.id))
        .order("created_at", { ascending: false });
      dischargeRows = (historyRows ?? []) as Record<string, unknown>[];
    }

    const staffRow = (membership: (typeof memberships)[number]) => {
      const profile = profileById[membership.user_id as string];
      const site = membership.site_id
        ? siteById[membership.site_id as string]
        : undefined;
      return {
        id: membership.user_id as string,
        name: profile?.fullName ?? "Unknown",
        role: roleLabel(
          String(membership.role_key ?? membership.role),
          profile?.jobTitle,
        ),
        site: site?.name ?? "Agency-wide",
        email: profile?.email ?? "",
        username: profile?.username ?? "",
        appRole: asRole(membership.role as string),
        roleKey: String(membership.role_key ?? membership.role),
        siteId: (membership.site_id as string | null) ?? null,
        siteName: membership.site_id
          ? (siteById[membership.site_id as string]?.name ?? null)
          : null,
        assignedSiteIds: assignedHouseIds(houseStaff.assignments, membership.user_id as string, assignmentToday),
        expiresOn: membership.expires_on
          ? String(membership.expires_on).slice(0, 10)
          : null,
        hiredOn: profile?.hiredOn ?? null,
        supervisorId: profile?.supervisorId ?? null,
        accountStatus: profile?.accountStatus ?? ("active" as const),
      };
    };
    return {
      session,
      assignmentSiteIds,
      assignedIndividualIds,
      houseStaffIds: houseStaffIdsBySite(sites.map((site) => site.id), houseStaff.memberships, houseStaff.assignments, todayIso()),
      sites: sites.map((site, i) => ({
        id: site.id,
        name: site.name,
        address: site.address,
        program: programById[site.programId] ?? "",
        manager: managerBySite[site.id] ?? fallbackManager,
        color: ["purple", "green", "peach", "blue", "pink", "green"][i % 6],
        initials: (managerBySite[site.id] ?? fallbackManager)
          .split(" ")
          .map((part) => part[0])
          .join(""),
        ...normalizeSiteFacts(factsBySite.get(site.id)),
      })),
      individuals: individuals.map((person, i) => personView(person, i)),
      dischargedIndividuals: dischargedPeople.map((person, i): DischargedIndividualView => {
        const last = dischargeRows.find((row) => row.individual_id === person.id);
        return {
          ...personView(person, i),
          status: "discharged",
          reasonLabel: String(last?.reason_label ?? ""),
          note: String(last?.note ?? ""),
          dischargedByName: String(last?.acted_by_name ?? ""),
        };
      }),
      dischargedPlanStacks,
      staff: memberships.filter((m) => !isDeactivated(m.user_id)).map(staffRow),
      deactivatedStaff: memberships.filter((m) => isDeactivated(m.user_id)).map(staffRow),
      requirements: requirements.map((row) => {
        const owner = row.ownerUserId ? profileById[row.ownerUserId] : undefined;
        const ownerMembership = row.ownerUserId
          ? membershipByUser[row.ownerUserId]
          : undefined;
        const version = row.documentVersionId
          ? versionById[row.documentVersionId]
          : undefined;
        const document = version ? documentById[version.documentId] : undefined;
        return {
          id: row.id,
          title: row.title,
          person: row.individualId
            ? (individualById[row.individualId]?.fullName ?? "Unknown")
            : "Site-wide",
          individualId: row.individualId,
          site: siteById[row.siteId]?.name ?? individualSiteLabels.get(row.siteId) ?? "Unknown site",
          category: row.category,
          owner: owner?.fullName ?? "Unassigned",
          ownerUserId: row.ownerUserId,
          role: roleLabel(asRole((ownerMembership?.role as string) ?? "dsp"), owner?.jobTitle),
          due: row.dueOn,
          status: row.status === "Compliant" || row.status === "Pending review" ? row.status : computeRequirementStatus(row.dueOn, row.category),
          source:
            document && version
              ? `${document.title} · ${version.versionLabel}`
              : "Agency requirement",
          page: row.sourcePage,
          frequency: row.frequency,
          evidence: row.evidenceNote,
          completedAt: row.completedAt,
        } satisfies Requirement;
      }),
      plans: versions.flatMap((version) => {
        const document = documentById[version.documentId];
        const individual = document ? individualById[document.individualId] : undefined;
        if (!document || !individual) return [];
        return [
          {
            id: version.id,
            name: document.title,
            person: individual.fullName,
            site: siteById[individual.siteId]?.name ?? individualSiteLabels.get(individual.siteId) ?? "Unknown site",
            version: version.versionLabel,
            effective: version.effectiveOn,
            status: reviewStatusLabel(version.status),
            pages: version.pageCount,
            individualId: individual.id,
            uploadedAt: version.createdAt ?? null,
            hasFile: Boolean(version.storagePath),
            kind: document.kind,
            ...planExpiry(version, document.kind, individualProfiles.get(individual.id)),
          } satisfies Plan,
        ];
      }),
      // The workspace's individuals are already the caller's RLS-scoped set.
      activity: this.readableActivity(auditRes.data ?? [], activityScope, session,
        new Map(individuals.map((person) => [person.id, person.fullName]))),
      packets: packets.flatMap((packet) => {
        const individual = individualById[packet.individualId];
        const version = versionById[packet.documentVersionId];
        const document = version ? documentById[version.documentId] : undefined;
        if (!individual || !version || !document) return [];
        const site: SiteRecord = siteById[individual.siteId] ?? {
          id: individual.siteId,
          agencyId: individual.agencyId,
          programId: "",
          name: individualSiteLabels.get(individual.siteId) ?? "Unknown site",
          address: "",
        };
        const packetRows = rows
          .filter((row) => row.packetId === packet.id)
          .sort((a, b) => {
            if (a.signedAt && b.signedAt) return a.signedAt.localeCompare(b.signedAt);
            if (a.signedAt) return -1;
            if (b.signedAt) return 1;
            return a.staffName.localeCompare(b.staffName);
          });
        return [
          {
            packet,
            individual,
            site,
            version,
            document,
            rows: packetRows,
          } satisfies PacketDetail,
        ];
      }),
      roles: showsRoles ? mapAgencyRoles(agencyId, rolesRes.data ?? []) : [],
      planStacks,
      scorecard: parseRequirementScorecard(scoreRes.data),
      monthly,
      monthlyDue,
      siteReviews,
      branding: { logoUrl },
    };
  }

  async createRequirementDraft(input: Parameters<ComplyraApi["createRequirementDraft"]>[0]) {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.upload");
    if (!input.title.trim()) throw new Error("Enter a title for the requirement.");
    assertCalendarDate(input.dueOn, "Use a valid due date.");
    if (!Number.isInteger(input.sourcePage) || input.sourcePage < 1) throw new Error("Source page must be a positive whole number.");
    const { data: individual, error: personError } = await this.client
      .from("individuals")
      .select("id, site_id, full_name")
      .eq("id", input.individualId)
      .single();
    throwIf(personError, "Individual not found.");
    const versionId = await this.versionIdFromSource(input.source);
    const { error } = await this.changing(["requirements"], this.client.from("requirement_definitions").insert({
      agency_id: session.agencyId,
      document_version_id: versionId,
      individual_id: individual!.id,
      site_id: individual!.site_id,
      title: input.title.trim(),
      category: input.category,
      owner_user_id: input.ownerUserId,
      due_on: input.dueOn,
      frequency: input.frequency,
      source_page: input.sourcePage,
      status: "pending_review",
    }));
    throwIf(error, "Could not save the draft requirement.");
    await this.audit(
      session,
      "requirement.drafted",
      `${input.title} · ${individual!.full_name} · Pending manager approval`,
      "requirement",
    );
  }

  async approveRequirement(id: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "requirements.approve");
    const { data: item, error } = await this.client
      .from("requirement_definitions")
      .select("*")
      .eq("id", id)
      .single();
    throwIf(error, "Requirement not found.");
    if (item!.status !== "pending_review") {
      throw new Error("Only draft requirements can be approved.");
    }
    const nextStatus = requirementStatusToDb(
      computeRequirementStatus(item!.due_on as string, item!.category as string),
    );
    const { error: updateError } = await this.changing(["requirements"], this.client
      .from("requirement_definitions")
      .update({ status: nextStatus })
      .eq("id", id));
    throwIf(updateError, "Could not approve that requirement.");

    if (item!.document_version_id) {
      const { data: pending } = await this.client
        .from("requirement_definitions")
        .select("id")
        .eq("document_version_id", item!.document_version_id)
        .eq("status", "pending_review");
      const { data: version } = await this.client
        .from("document_versions")
        .select("id, status")
        .eq("id", item!.document_version_id)
        .maybeSingle();
      if (version?.status === "pending_review" && (pending ?? []).length === 0) {
        const { error: activateError } = await this.client.rpc(
          "activate_document_version",
          { p_version_id: version.id },
        );
        throwIf(activateError, "Requirement approved, but the plan could not be activated.");
        // LIFEPATH-P2 hook: targeted retraining for staff assigned to this individual.
        const person = await this.individualRecord(String(item!.individual_id));
        if (person) {
          await this.p2GeneratePlanRetraining(
            session,
            person.id,
            person.siteId,
            person.fullName,
            String(version.id),
          );
        }
      }
    }

    const ownerName = await this.profileName(item!.owner_user_id as string | null);
    await this.audit(
      session,
      "requirement.approved",
      `${item!.title} · Approved by ${session.fullName} · Assigned to ${ownerName}`,
      "requirement",
      id,
    );
  }

  async getPcspAcknowledgmentApproval(individualId: string): Promise<PcspAcknowledgmentApproval | null> {
    const { data, error } = await this.client
      .rpc("get_pcsp_acknowledgment_approval", { p_individual_id: individualId })
      .maybeSingle<{ approved_by: string | null; approved_at: string }>();
    throwIf(error, "Could not load PCSP acknowledgment approval.");
    return data ? { approvedBy: data.approved_by, approvedAt: data.approved_at } : null;
  }

  async completeRequirement(id: string, evidence: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "requirements.complete");
    if (!evidence.trim()) throw new Error("A completion record is required.");
    const { data: item, error } = await this.client
      .from("requirement_definitions")
      .select("*")
      .eq("id", id)
      .single();
    throwIf(error, "Requirement not found.");
    if (item!.status === "pending_review") {
      throw new Error("Approve this requirement before recording completion.");
    }
    if (
      session.role === "dsp" &&
      item!.owner_user_id !== session.userId
    ) {
      throw new Error("You can only complete requirements assigned to you.");
    }
    const { error: updateError } = await this.changing(["requirements"], this.client
      .from("requirement_definitions")
      .update({
        status: "compliant",
        evidence_note: evidence.trim(),
        completed_at: new Date().toISOString(),
      })
      .eq("id", id));
    throwIf(updateError, "Could not record completion.");
    const siteName = await this.siteName(item!.site_id as string);
    await this.audit(
      session,
      "requirement.completed",
      `${session.fullName} · ${item!.title} · ${siteName}`,
      "requirement",
      id,
    );
  }

  async reassignRequirement(id: string, ownerUserId: string) {
    await this.updateRequirement(id, { ownerUserId });
  }

  async updateRequirement(
    id: string,
    patch: {
      title?: string;
      dueOn?: string;
      frequency?: string;
      ownerUserId?: string;
    },
  ) {
    const session = await this.requireSession();
    this.requirePermission(session, "requirements.approve");
    const { data: item, error } = await this.client
      .from("requirement_definitions")
      .select("id, title, due_on, frequency, owner_user_id, status, category")
      .eq("id", id)
      .single();
    throwIf(error, "Requirement not found.");
    const update: Record<string, string> = {};
    const changes: string[] = [];
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new Error("Enter a title for the requirement.");
      if (title !== item!.title) {
        update.title = title;
        changes.push(`title → "${title}"`);
      }
    }
    if (patch.dueOn !== undefined) {
      assertCalendarDate(patch.dueOn, "Use a valid due date.");
      if (patch.dueOn !== item!.due_on) {
        update.due_on = patch.dueOn;
        changes.push(`due ${item!.due_on} → ${patch.dueOn}`);
      }
    }
    if (patch.frequency !== undefined && patch.frequency !== item!.frequency) {
      update.frequency = patch.frequency;
      changes.push(`frequency → ${patch.frequency}`);
    }
    if (
      patch.ownerUserId !== undefined &&
      patch.ownerUserId !== item!.owner_user_id
    ) {
      update.owner_user_id = patch.ownerUserId;
      changes.push(`owner → ${await this.profileName(patch.ownerUserId)}`);
    }
    if (!changes.length) return;
    if (item!.status !== "pending_review" && item!.status !== "compliant") {
      update.status = requirementStatusToDb(
        computeRequirementStatus(
          update.due_on ?? (item!.due_on as string),
          item!.category as string,
        ),
      );
    }
    const { error: updateError } = await this.changing(["requirements"], this.client
      .from("requirement_definitions")
      .update(update)
      .eq("id", id));
    throwIf(updateError, "Could not correct that requirement.");
    await this.audit(
      session,
      "requirement.corrected",
      `${session.fullName} corrected ${update.title ?? item!.title} · ${changes.join(" · ")}`,
      "requirement",
      id,
    );
  }

  async uploadDocument(input: UploadDocumentInput) {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.upload");
    assertChartPdf(input.file);
    const { data: individual, error: personError } = await this.client
      .from("individuals")
      .select("*")
      .eq("id", input.individualId)
      .single();
    throwIf(personError, "Individual not found.");
    const filed = filedDocumentAs(input, individual!.full_name);
    const title = filed.title;
    const kind = hostedDocumentKind(filed.kind);
    assertExpiryAfterStart(input.effectiveOn, input.expiresOn);
    let documentId: string;
    const { data: existing } = await this.client
      .from("documents")
      .select("id, title, kind")
      .eq("individual_id", individual!.id)
      .eq("title", title)
      .maybeSingle();
    if (existing?.id) {
      assertSameKind(existing as Pick<DocumentRecord, "title" | "kind">, kind);
      documentId = existing.id;
    } else {
      const { data: created, error: createError } = await this.client
        .from("documents")
        .insert({
          agency_id: session.agencyId,
          individual_id: individual!.id,
          title,
          kind,
        })
        .select("id")
        .single();
      throwIf(createError, "Could not create the document record.");
      documentId = created!.id;
    }

    const { data: prior } = await this.client
      .from("document_versions")
      .select("version_label")
      .eq("document_id", documentId);
    const nextNumber =
      Math.max(
        0,
        ...(prior ?? []).map(
          (row) => parseInt(String(row.version_label).replace("v", ""), 10) || 0,
        ),
      ) + 1;
    const versionId = crypto.randomUUID();
    const storagePath = `${session.agencyId}/${individual!.id}/${versionId}/source.pdf`;
    const bytes = await input.file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
    const contentHash = [...new Uint8Array(hashBuffer)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const { error: uploadError } = await this.client.storage
      .from(BUCKET)
      .upload(storagePath, input.file, { contentType: "application/pdf", upsert: false });
    throwIf(uploadError, "Could not store the PDF.");
    const { error: versionError } = await this.client.from("document_versions").insert({
      id: versionId,
      agency_id: session.agencyId,
      document_id: documentId,
      version_label: `v${nextNumber} draft`,
      status: "pending_review",
      storage_path: storagePath,
      content_hash: contentHash,
      page_count: input.pageCount,
      effective_on: input.effectiveOn,
      expires_on: input.expiresOn ?? null,
      created_by: session.userId,
    });
    throwIf(versionError, "Could not save the document version.");
    if (input.requirementTitle?.trim()) {
      if ((input.sourcePage ?? 1) > input.pageCount) {
        throw new Error("The source page cannot exceed the document’s page count.");
      }
      const { error: reqError } = await this.changing(["requirements"], this.client.from("requirement_definitions").insert({
        agency_id: session.agencyId,
        document_version_id: versionId,
        individual_id: individual!.id,
        site_id: individual!.site_id,
        title: input.requirementTitle.trim(),
        category: input.category ?? "PCSP acknowledgments",
        owner_user_id: input.ownerUserId ?? session.userId,
        due_on: input.dueOn ?? input.effectiveOn,
        frequency: input.frequency ?? "On plan update",
        source_page: input.sourcePage ?? 1,
        status: "pending_review",
      }));
      throwIf(reqError, "Document saved, but the draft requirement could not be created.");
    }
    await this.audit(
      session,
      "document.uploaded",
      `${title} · v${nextNumber} draft · File retained (${input.file.name})`,
      "document_version",
      versionId,
    );
  }

  async getDocumentFile(versionId: string) {
    const { data: version, error } = await this.client
      .from("document_versions")
      .select("storage_path")
      .eq("id", versionId)
      .maybeSingle();
    throwIf(error, "Document version not found.");
    if (!version?.storage_path) return null;
    const { data, error: signedError } = await this.client.storage
      .from(BUCKET)
      .createSignedUrl(version.storage_path, 60);
    throwIf(signedError, "Could not open that document.");
    if (!data?.signedUrl) return null;
    const response = await fetch(data.signedUrl);
    if (!response.ok) return null;
    return response.blob();
  }

  async assignStaff(individualId: string, userId: string) {
    const session = await this.requirePrivileged();
    const { data: individual, error } = await this.client
      .from("individuals")
      .select("id, site_id, full_name")
      .eq("id", individualId)
      .single();
    throwIf(error, "Individual not found.");
    // D68: assignments are on/off — one row per staffer + person (unique
    // index), no dates (the database guard sets the internal start).
    // Assigning someone who already has this person is a no-op.
    const { error: assignError } = await this.client.from("staff_assignments").insert({
      agency_id: session.agencyId,
      user_id: userId,
      individual_id: individualId,
      site_id: individual!.site_id,
    });
    if (assignError?.code === "23505") return;
    throwIf(assignError, "Could not assign that staff member.");
    const { data: packets } = await this.client
      .from("acknowledgment_packets")
      .select("id")
      .eq("individual_id", individualId)
      .eq("status", "open");
    for (const packet of packets ?? []) {
      const { error: syncError } = await this.client.rpc("sync_packet_roster", {
        p_packet_id: packet.id,
      });
      throwIf(syncError, "Staff assigned, but the acknowledgment sheet could not be updated.");
    }
    const staffName = await this.profileName(userId);
    // LIFEPATH-P2 hook: auto-generate the full in-home checklist for the newly assigned staff.
    await this.p2GenerateForNewAssignment(session, userId, individual!);
    await this.audit(
      session,
      "staff.assigned",
      `${staffName} assigned to ${individual!.full_name}`,
      "staff_assignment",
    );
  }

  async addPacketSigner(packetId: string, userId: string, reason: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "acknowledgments.manage");
    if (!reason.trim()) throw new Error("Add a reason for this one-off signer.");
    const { data: packet, error } = await this.client
      .from("acknowledgment_packets")
      .select("*")
      .eq("id", packetId)
      .single();
    throwIf(error, "Packet not found.");
    if (packet!.status !== "open") throw new Error("Packet not found.");
    const { data: existing } = await this.client
      .from("acknowledgment_rows")
      .select("id")
      .eq("packet_id", packetId)
      .eq("user_id", userId)
      .maybeSingle();
    if (existing) throw new Error("That staff member is already on this sheet.");
    const staffName = await this.profileName(userId);
    if (staffName === "Unassigned") throw new Error("Staff member not found.");
    const { error: insertError } = await this.client.from("acknowledgment_rows").insert({
      agency_id: packet!.agency_id,
      packet_id: packetId,
      user_id: userId,
      staff_name: staffName,
      added_manually: true,
      add_reason: reason.trim(),
    });
    throwIf(insertError, "Could not add that signer.");
    await this.audit(
      session,
      "acknowledgment.signer_added",
      `${staffName} added to acknowledgment sheet · ${reason.trim()}`,
      "acknowledgment_row",
    );
  }

  async markOpened(rowId: string) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("acknowledgment_rows")
      .select("*")
      .eq("id", rowId)
      .single();
    throwIf(error, "Acknowledgment row not found.");
    if (row!.user_id !== session.userId && !isPrivileged(session.role)) {
      throw new Error("You can only open your assigned acknowledgments.");
    }
    if (!row!.opened_at) {
      const { error: updateError } = await this.client
        .from("acknowledgment_rows")
        .update({ opened_at: new Date().toISOString() })
        .eq("id", rowId);
      throwIf(updateError, "Could not record that the document was opened.");
    }
    await this.audit(
      session,
      "document.opened",
      `${session.fullName} opened the source document for acknowledgment`,
      "acknowledgment_row",
      rowId,
    );
  }

  async signRow(rowId: string, signatureName: string, signatureMark: string) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("acknowledgment_rows")
      .select("*")
      .eq("id", rowId)
      .single();
    throwIf(error, "Acknowledgment row not found.");
    if (row!.user_id !== session.userId) {
      throw new Error("Staff must sign their own acknowledgment row.");
    }
    const { data: packet } = await this.client
      .from("acknowledgment_packets")
      .select("*")
      .eq("id", row!.packet_id)
      .maybeSingle();
    if (!packet || packet.status !== "open") {
      throw new Error("This acknowledgment sheet is locked.");
    }
    if (!row!.opened_at) {
      throw new Error("Open and review the PCSP before signing.");
    }
    if (row!.signed_at) throw new Error("This row is already signed.");
    if (!signatureName.trim() || !signatureMark) {
      throw new Error("Type your legal name and add a signature mark.");
    }
    const { error: updateError } = await this.client
      .from("acknowledgment_rows")
      .update({
        signature_name: signatureName.trim(),
        signature_mark: signatureMark,
        signed_at: new Date().toISOString(),
      })
      .eq("id", rowId);
    throwIf(updateError, "Could not save the signature.");
    await this.audit(
      session,
      "acknowledgment.signed",
      `${session.fullName} signed ${packet.what_acknowledging}`,
      "acknowledgment_row",
      rowId,
    );
  }

  // ---- Individual chart (plan stack) ----

  async updateIndividualProfile(individualId: string, profile: IndividualProfile, options: CoverSaveOptions = {}) {
    const session = await this.requireSession();
    if (!canEditCover(session.roleKey)) {
      throw new Error("Only a PM or administrator can edit cover-page fields.");
    }
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("*")
      .eq("id", individualId)
      .single();
    throwIf(personError, "Individual not found.");
    const record = mapIndividual(person!);
    // T524: write only the fields this editor changed (never the whole stale
    // form), refuse to save over someone else's newer change to the same
    // field, write with a compare-and-set on updated_at so a save that lands
    // in between is never overwritten, and read the stored row back.
    const patch: Partial<IndividualProfile> = options.baseline ? coverPatch(profile, options.baseline) : profile;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data: storedRow, error: readError } = await this.client
        .from("individual_profiles")
        .select("profile, updated_at")
        .eq("individual_id", record.id)
        .maybeSingle();
      // A failed read must not be mistaken for "no profile yet" (that would
      // write the cover over a blank).
      throwIf(readError, "Not saved: the cover page on file could not be read. Try again.");
      if (options.baseline) {
        const stored = normalizeProfile(record, profileFromRow(record, storedRow ?? null));
        const conflicts = coverConflicts(stored, options.baseline, patch);
        if (conflicts.length) throw new CoverSaveConflictError(conflicts, stored);
      }
      const normalized = coverProfileForSave(record, storedRow?.profile ?? null, patch as IndividualProfile);
      let written: { profile: unknown; updated_at: string } | null = null;
      if (storedRow) {
        const { data, error } = await this.client
          .from("individual_profiles")
          .update({ profile: normalized })
          .eq("individual_id", record.id)
          .eq("updated_at", storedRow.updated_at)
          .select("profile, updated_at")
          .maybeSingle();
        throwIf(error, "Could not save the cover page.");
        written = data;
      } else {
        const { data, error } = await this.client
          .from("individual_profiles")
          .insert({ agency_id: session.agencyId, individual_id: record.id, profile: normalized })
          .select("profile, updated_at")
          .maybeSingle();
        // Created by someone else a moment ago: go round again as an update.
        if (error?.code === "23505") continue;
        throwIf(error, "Could not save the cover page.");
        written = data;
      }
      // No row back: another save landed between the read and the write
      // (go round again against it), or row-level security filtered the
      // write to nothing. Either way nothing of ours was stored.
      if (!written) continue;
      const readBack = normalizeProfile(record, profileFromRow(record, written as Record<string, unknown>));
      const mismatched = coverMismatches(readBack, normalizeProfile(record, normalized), patch);
      if (mismatched.length) {
        throw new Error(
          `Not saved: ${coverFieldList(mismatched)} did not match what is on file after saving. Show the latest and try again.`,
        );
      }
      const legalName = readBack.legalName.trim();
      if (legalName && legalName !== record.fullName && (!options.baseline || "legalName" in patch)) {
        const { data: renamed, error: nameError } = await this.client
          .from("individuals")
          .update({ full_name: legalName })
          .eq("id", record.id)
          .select("id");
        if (nameError || !renamed?.length) {
          throw new ChartChangeIncompleteError("Cover page saved, but the legal name could not be updated.");
        }
      }
      return readBack;
    }
    throw new Error(
      "Not saved: the cover page on file kept changing or could not be updated with your access. Show the latest and try again.",
    );
  }

  /**
   * Issue #81 — narrowly scoped contact update. Reads the stored profile,
   * patches only guardians + providerContacts, and upserts the merged row so
   * one role cannot overwrite fields outside its permission.
   */
  async updateIndividualContacts(
    individualId: string,
    patch: { guardians: GuardianContact[]; providerContacts: ProviderContact[] },
  ) {
    const session = await this.requireSession();
    if (!canEditIndividualContacts(session.roleKey)) {
      throw new Error("Only a house manager, PM, or administrator can edit contacts.");
    }
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("*")
      .eq("id", individualId)
      .single();
    throwIf(personError, "Individual not found.");
    const record = mapIndividual(person!);
    const { data: profileRow } = await this.client
      .from("individual_profiles")
      .select("profile")
      .eq("individual_id", record.id)
      .maybeSingle();
    const current = normalizeProfile(record, profileRow?.profile ?? null);
    current.guardians = normalizeGuardianContacts(patch.guardians);
    current.providerContacts = normalizeProviderContacts(patch.providerContacts);
    const { error: profileError } = await this.client.from("individual_profiles").upsert(
      {
        agency_id: session.agencyId,
        individual_id: record.id,
        profile: current,
      },
      { onConflict: "individual_id" },
    );
    throwIf(profileError, "Could not save the contacts.");
  }

  /** D63 — Not applicable (with a reason) for one readiness item, or clear it. Only that field is written. */
  async setReadinessExclusion(individualId: string, itemKey: string, reason: string | null) {
    const session = await this.requireSession();
    if (!canEditCover(session.roleKey)) {
      throw new Error("Only a PM or administrator can mark a required item not applicable.");
    }
    // Shape check only: the trigger private.guard_readiness_exclusions
    // (20261217230000) is the authority — it refuses a non-PM/admin seat, a
    // missing reason and an unknown key, stamps who and when, and writes the
    // Activity log entry.
    assertReadinessItemKey(itemKey, null);
    if (reason !== null) validateReadinessExclusion({ itemKey, reason });
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("*")
      .eq("id", individualId)
      .single();
    throwIf(personError, "Individual not found.");
    const record = mapIndividual(person!);
    const { data: profileRow } = await this.client
      .from("individual_profiles")
      .select("profile")
      .eq("individual_id", record.id)
      .maybeSingle();
    const current = normalizeProfile(record, profileRow?.profile ?? null);
    current.readinessExclusions =
      reason === null
        ? withoutReadinessExclusion(current.readinessExclusions ?? [], itemKey)
        : withReadinessExclusion(current.readinessExclusions ?? [], { itemKey, reason }, { userId: session.userId, name: session.fullName });
    const { data: written, error: profileError } = await this.client
      .from("individual_profiles")
      .upsert(
        {
          agency_id: session.agencyId,
          individual_id: record.id,
          profile: current,
        },
        { onConflict: "individual_id" },
      )
      .select("profile")
      .maybeSingle();
    throwIf(profileError, "Could not save the not-applicable reason.");
    // T524: confirm from the stored row, never from what was sent.
    const stored = normalizeReadinessExclusions(
      ((written?.profile ?? null) as Partial<IndividualProfile> | null)?.readinessExclusions,
    ).find((row) => row.itemKey === itemKey.trim());
    const landed = reason === null ? !stored : stored?.reason === reason.trim();
    if (!written || !landed) {
      throw new Error(
        reason === null
          ? "Not saved: the item is still marked not applicable on file. Reload the chart and try again."
          : "Not saved: the not-applicable reason is not on file after saving. Reload the chart and try again.",
      );
    }
  }

  /** Issue #81 — narrowly scoped diagnosis update; only the diagnosis field is written. */
  async updateIndividualDiagnosis(individualId: string, diagnosis: string) {
    const session = await this.requireSession();
    if (!canEditDiagnoses(session.roleKey)) {
      throw new Error("Only a nurse, PM, or administrator can edit diagnoses.");
    }
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("*")
      .eq("id", individualId)
      .single();
    throwIf(personError, "Individual not found.");
    const record = mapIndividual(person!);
    const { data: profileRow } = await this.client
      .from("individual_profiles")
      .select("profile")
      .eq("individual_id", record.id)
      .maybeSingle();
    const current = normalizeProfile(record, profileRow?.profile ?? null);
    current.diagnosis = diagnosis.trim();
    const { error: profileError } = await this.client.from("individual_profiles").upsert(
      {
        agency_id: session.agencyId,
        individual_id: record.id,
        profile: current,
      },
      { onConflict: "individual_id" },
    );
    throwIf(profileError, "Could not save the diagnosis.");
  }

  // ------------------------------------------------------------------
  // Issue #80 — ISP programs + shift notes (Therap-informed).
  // ------------------------------------------------------------------

  private mapIspScoringMethod(row: Record<string, unknown>): IspScoringMethod {
    const levels = Array.isArray(row.levels) ? row.levels : [];
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      name: String(row.name ?? ""),
      levels: levels.map((level: Record<string, unknown>, i: number) => ({
        id: String(level.id ?? `${row.id}-l${i}`),
        caption: String(level.caption ?? ""),
        shortLabel: String(level.short_label ?? level.shortLabel ?? ""),
        reportable: level.reportable !== false,
        sortOrder: Number(level.sort_order ?? level.sortOrder ?? i),
      })),
      createdBy: String(row.created_by ?? ""),
      createdByName: String(row.created_by_name ?? ""),
      createdAt: String(row.created_at ?? ""),
      scaleKey: (row.scale_key as IspScoringMethod["scaleKey"]) ?? null,
    };
  }

  private mapIspProgram(row: Record<string, unknown>): IspProgram {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      individualId: String(row.individual_id),
      planYear: String(row.plan_year ?? ""),
      name: String(row.name ?? ""),
      effectiveOn: String(row.effective_on ?? "").slice(0, 10),
      expiresOn: String(row.expires_on ?? "").slice(0, 10),
      schedule: (row.schedule as IspProgram["schedule"]) ?? "per_shift",
      maxEntriesPerDay: Number(row.max_entries_per_day ?? 1),
      scoringMethodId: String(row.scoring_method_id ?? ""),
      status: (row.status as IspProgram["status"]) ?? "draft",
      approvedBy: String(row.approved_by ?? ""),
      approvedByName: String(row.approved_by_name ?? ""),
      approvedAt: String(row.approved_at ?? ""),
      createdBy: String(row.created_by ?? ""),
      createdByName: String(row.created_by_name ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      goalService: String(row.goal_service ?? ""),
      completionCriteria: String(row.completion_criteria ?? ""),
      scheduleComment: String(row.schedule_comment ?? ""),
      sourceUploadId: row.source_upload_id ? String(row.source_upload_id) : null,
      siteId: row.site_id ? String(row.site_id) : null,
      requiresAcknowledgement: Boolean(row.requires_acknowledgement),
      discardedBy: row.discarded_by ? String(row.discarded_by) : null,
      discardedByName: String(row.discarded_by_name ?? ""),
      discardedAt: row.discarded_at ? String(row.discarded_at) : null,
      discardReason: String(row.discard_reason ?? ""),
    };
  }

  /** ISP workflow P1: a task row with its configuration fields. */
  private mapIspProgramTask(row: Record<string, unknown>): IspProgramTask {
    return {
      id: String(row.id),
      programId: String(row.program_id),
      title: String(row.title ?? ""),
      instructions: String(row.instructions ?? ""),
      sortOrder: Number(row.sort_order ?? 0),
      section: (row.section as IspProgramTask["section"]) ?? "outcome",
      groupTitle: String(row.group_title ?? ""),
      scoringMethodId: row.scoring_method_id ? String(row.scoring_method_id) : null,
      frequency: (row.frequency as IspProgramTask["frequency"]) ?? "per_shift",
      measureTarget: String(row.measure_target ?? ""),
      checkSchedule: String(row.check_schedule ?? ""),
      sourceItemId: row.source_item_id ? String(row.source_item_id) : null,
    };
  }

  private mapIspAcknowledgement(row: Record<string, unknown>): IspAcknowledgement {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      programId: String(row.program_id),
      staffUserId: String(row.staff_user_id),
      staffName: String(row.staff_name ?? ""),
      acknowledgedAt: String(row.acknowledged_at ?? ""),
      publishedAt: String(row.published_at ?? ""),
    };
  }

  async getIspData(individualId: string, range?: { from: string; to: string }): Promise<{
    programs: IspProgramView[];
    scoringMethods: IspScoringMethod[];
    notes: ShiftNoteView[];
  }> {
    const session = await this.requireSession();
    if (!canSeeShiftNotes(session.roleKey) && !canConfigureIspTasks(session.roleKey)) {
      throw new Error("You do not have access to shift notes.");
    }
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("id")
      .eq("id", individualId)
      .single();
    throwIf(personError, "Individual not found.");
    void person;
    // ISP workflow P1: drafts stay with whoever can configure ISP data
    // (role default or per-person grant); RLS enforces the same.
    const staffSeesAll = canConfigureIspData(session);
    let programQuery = this.client
      .from("isp_programs")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("plan_year", { ascending: false });
    if (!staffSeesAll) programQuery = programQuery.eq("status", "approved");
    // T135: a discarded draft is history, never one of the Individual's plans.
    else programQuery = programQuery.neq("status", "discarded");
    const { data: programRows, error: programError } = await programQuery;
    throwIf(programError, "Could not load ISP programs.");
    const programs = (programRows ?? []).map((row) => this.mapIspProgram(row));
    const programIds = programs.map((program) => program.id);
    const { data: taskRows, error: taskError } = programIds.length
      ? await this.client
          .from("isp_program_tasks")
          .select("*")
          .in("program_id", programIds)
          .order("sort_order", { ascending: true })
      : { data: [], error: null };
    throwIf(taskError, "Could not load ISP tasks.");
    const { data: methodRows, error: methodError } = await this.client
      .from("isp_scoring_methods")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("name", { ascending: true });
    throwIf(methodError, "Could not load scoring methods.");
    const scoringMethods = (methodRows ?? []).map((row) => this.mapIspScoringMethod(row));
    const noteQuery = () => this.client
      .from("shift_notes")
      .select("*", range ? { count: "exact" } : undefined)
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .is("deleted_at", null)
      .order("note_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: true });
    let noteRows: Record<string, unknown>[];
    if (range) {
      // T690: a printed month holds every note in it, not the newest 30.
      noteRows = await readAllRows(
        (first, last) => noteQuery().gte("note_date", range.from).lte("note_date", range.to).range(first, last),
        "Could not load every shift note in those dates. Try again.",
      );
    } else {
      const { data, error } = await noteQuery().limit(30);
      throwIf(error, "Could not load shift notes.");
      noteRows = data ?? [];
    }
    const noteIds = noteRows.map((row) => String(row.id));
    // A few notes at a time: up to 60 scored tasks each, and one read returns 1,000 rows at most.
    const scorePages = await Promise.all(
      Array.from({ length: Math.ceil(noteIds.length / 15) }, (_, page) =>
        this.client.from("shift_note_task_scores").select("*").in("note_id", noteIds.slice(page * 15, page * 15 + 15))),
    );
    for (const page of scorePages) throwIf(page.error, "Could not load note scores.");
    const scoreRows = scorePages.flatMap((page) => page.data ?? []);
    const tasksByProgram = new Map<string, IspProgramTask[]>();
    for (const row of taskRows ?? []) {
      const list = tasksByProgram.get(String(row.program_id)) ?? [];
      list.push(this.mapIspProgramTask(row as Record<string, unknown>));
      tasksByProgram.set(String(row.program_id), list);
    }
    const { data: ackRows, error: ackError } = programIds.length
      ? await this.client.from("isp_program_acknowledgements").select("*").in("program_id", programIds)
      : { data: [], error: null };
    throwIf(ackError, "Could not load plan acknowledgements.");
    const acknowledgements = (ackRows ?? []).map((row) =>
      this.mapIspAcknowledgement(row as Record<string, unknown>),
    );
    const taskTitleById = new Map<string, string>();
    for (const tasks of tasksByProgram.values()) {
      for (const task of tasks) taskTitleById.set(task.id, task.title);
    }
    const scoresByNote = new Map<string, ShiftNoteView["scores"]>();
    for (const row of scoreRows) {
      const list = scoresByNote.get(String(row.note_id)) ?? [];
      list.push({
        id: String(row.id),
        noteId: String(row.note_id),
        taskId: String(row.task_id),
        taskTitle: taskTitleById.get(String(row.task_id)) ?? "",
        levelId: String(row.level_id),
        comment: String(row.comment ?? ""),
      });
      scoresByNote.set(String(row.note_id), list);
    }
    const methodById = new Map(scoringMethods.map((method) => [method.id, method]));
    return {
      programs: programs.map((program) => ({
        ...program,
        tasks: tasksByProgram.get(program.id) ?? [],
        scoringMethod: methodById.get(program.scoringMethodId) ?? null,
        acknowledgements: acknowledgements.filter((ack) => ack.programId === program.id),
      })),
      scoringMethods,
      notes: noteRows.map((row) => {
        const program = programs.find((item) => item.id === String(row.program_id));
        return {
          id: String(row.id),
          agencyId: String(row.agency_id),
          individualId: String(row.individual_id),
          programId: String(row.program_id),
          noteDate: String(row.note_date ?? "").slice(0, 10),
          shift: String(row.shift ?? ""),
          beginTime: String(row.begin_time ?? ""),
          endTime: String(row.end_time ?? ""),
          location: String(row.location ?? ""),
          staffTitle: String(row.staff_title ?? ""),
          waiverService: String(row.waiver_service ?? ""),
          signatureDataUrl: String(row.signature_data_url ?? ""),
          summary: String(row.summary ?? ""),
          timeSpentMinutes: row.time_spent_minutes === null ? null : Number(row.time_spent_minutes),
          staffUserId: String(row.staff_user_id ?? ""),
          staffName: String(row.staff_name ?? ""),
          hrShiftId: row.hr_shift_id ? String(row.hr_shift_id) : null,
          aiDraftId: row.ai_draft_id ? String(row.ai_draft_id) : null,
          createdAt: String(row.created_at ?? ""),
          updatedAt: String(row.updated_at ?? ""),
          deletedAt: row.deleted_at ? String(row.deleted_at) : null,
          programName: program?.name ?? "ISP program",
          scoringMethodName:
            methodById.get(program?.scoringMethodId ?? "")?.name ?? "",
          scores: scoresByNote.get(String(row.id)) ?? [],
        };
      }),
    };
  }

  private async requireIspProgram(programId: string) {
    const session = await this.requireSession();
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    const { data, error } = await this.client
      .from("isp_programs")
      .select("*")
      .eq("id", programId)
      .eq("agency_id", session.agencyId)
      .single();
    throwIf(error, "ISP program not found.");
    const program = this.mapIspProgram(data as Record<string, unknown>);
    // T146: a discarded draft is history (the database refuses the write too).
    if (program.status === "discarded") {
      throw new Error("This ISP draft was discarded. It is kept as history and cannot be changed or approved.");
    }
    return { session, program };
  }

  async createIspProgram(
    individualId: string,
    input: Parameters<ComplyraApi["createIspProgram"]>[1],
  ) {
    const session = await this.requireSession();
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("id")
      .eq("id", individualId)
      .single();
    throwIf(personError, "Individual not found.");
    void person;
    const name = input.name.trim();
    if (!name) throw new Error("Give the ISP program a name.");
    if (!/^\d{4}$/.test(input.planYear.trim())) {
      throw new Error("Plan year must be a four-digit year.");
    }
    if (input.expiresOn < input.effectiveOn) {
      throw new Error("The expiry date must be on or after the effective date.");
    }
    const { data: method, error: methodError } = await this.client
      .from("isp_scoring_methods")
      .select("id")
      .eq("id", input.scoringMethodId)
      .eq("agency_id", session.agencyId)
      .single();
    throwIf(methodError, "Choose a scoring method for the program.");
    void method;
    const maxEntries = Math.trunc(input.maxEntriesPerDay);
    if (!Number.isFinite(maxEntries) || maxEntries < 1 || maxEntries > 10) {
      throw new Error("Max entries per day must be between 1 and 10.");
    }
    const { data, error } = await this.client
      .from("isp_programs")
      .insert({
        agency_id: session.agencyId,
        individual_id: individualId,
        plan_year: input.planYear.trim(),
        name,
        effective_on: input.effectiveOn,
        expires_on: input.expiresOn,
        schedule: input.schedule,
        max_entries_per_day: maxEntries,
        scoring_method_id: input.scoringMethodId,
        goal_service: input.goalService?.trim().slice(0, 4000) ?? "",
        completion_criteria: input.completionCriteria?.trim().slice(0, 4000) ?? "",
        schedule_comment: input.scheduleComment?.trim().slice(0, 4000) ?? "",
        status: "draft",
        created_by: session.userId,
        created_by_name: session.fullName,
      })
      .select("id")
      .single();
    throwIf(error, "Could not create the ISP program.");
    const id = String((data as { id: string }).id);
    // T151: every Issue #80 program mutation is in the Activity log.
    await this.audit(
      session,
      "isp.program_created",
      `${session.fullName} created the draft ISP program "${name}" (plan year ${input.planYear.trim()}).`,
      "isp_program",
      id,
    );
    return id;
  }

  async updateIspProgram(
    programId: string,
    patch: Parameters<ComplyraApi["updateIspProgram"]>[1],
  ) {
    const { session, program } = await this.requireIspProgram(programId);
    const update: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new Error("Give the ISP program a name.");
      update.name = name;
    }
    if (patch.effectiveOn !== undefined) update.effective_on = patch.effectiveOn;
    if (patch.expiresOn !== undefined) update.expires_on = patch.expiresOn;
    if (patch.schedule !== undefined) update.schedule = patch.schedule;
    if (patch.maxEntriesPerDay !== undefined) {
      const maxEntries = Math.trunc(patch.maxEntriesPerDay);
      if (!Number.isFinite(maxEntries) || maxEntries < 1 || maxEntries > 10) {
        throw new Error("Max entries per day must be between 1 and 10.");
      }
      update.max_entries_per_day = maxEntries;
    }
    if (patch.scoringMethodId !== undefined) {
      const { data: method, error: methodError } = await this.client
        .from("isp_scoring_methods")
        .select("id")
        .eq("id", patch.scoringMethodId)
        .eq("agency_id", session.agencyId)
        .single();
      throwIf(methodError, "Choose a scoring method for the program.");
      void method;
      update.scoring_method_id = patch.scoringMethodId;
    }
    if (patch.goalService !== undefined) update.goal_service = patch.goalService.trim().slice(0, 4000);
    if (patch.completionCriteria !== undefined) {
      update.completion_criteria = patch.completionCriteria.trim().slice(0, 4000);
    }
    if (patch.scheduleComment !== undefined) {
      update.schedule_comment = patch.scheduleComment.trim().slice(0, 4000);
    }
    const { error } = await this.client.from("isp_programs").update(update).eq("id", programId);
    throwIf(error, "Could not update the ISP program.");
    const changed = Object.keys(update).filter((key) => key !== "updated_at");
    if (changed.length) {
      await this.audit(
        session,
        "isp.program_updated",
        `${session.fullName} updated the ${program.status === "draft" ? "draft " : ""}ISP program "${program.name}" (${changed
          .map((key) => key.replace(/_/g, " "))
          .join(", ")}).`,
        "isp_program",
        programId,
      );
    }
  }

  /**
   * Issue #80 Approve (T146): through approve_isp_program(), which refuses a
   * discarded or orphaned draft at the data layer (a table trigger refuses the
   * same for any direct UPDATE), supersedes the prior approval and writes the
   * Activity entry in one transaction.
   */
  async approveIspProgram(programId: string) {
    await this.requireIspProgram(programId);
    const { error } = await this.client.rpc("approve_isp_program", { p_program_id: programId });
    throwIf(error, "Could not approve the ISP program.");
  }

  /**
   * Issue #80 task editor (T151): through save_isp_program_tasks(), which
   * keeps tasks by id (edits in place, adds new, removes the rest) and logs
   * every removed / added / edited task. Discarded programs are refused.
   */
  async saveIspProgramTasks(
    programId: string,
    tasks: Parameters<ComplyraApi["saveIspProgramTasks"]>[1],
  ) {
    await this.requireIspProgram(programId);
    const clean = tasks
      .map((task) => ({
        id: task.id ?? null,
        title: normalizeTaskTitle(task.title),
        instructions: task.instructions.trim().slice(0, 500),
      }))
      .filter((task) => task.title.length > 0);
    if (clean.length > 60) throw new Error("An ISP program holds at most 60 tasks.");
    const { error } = await this.client.rpc("save_isp_program_tasks", {
      p_program_id: programId,
      p_tasks: clean,
    });
    throwIf(error, "Could not save the tasks.");
  }

  async createIspScoringMethod(
    input: Parameters<ComplyraApi["createIspScoringMethod"]>[0],
  ) {
    const session = await this.requireSession();
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    const name = input.name.trim();
    if (!name) throw new Error("Give the scoring method a name.");
    const levels = input.levels
      .map((level) => ({
        caption: level.caption.trim(),
        short_label: level.shortLabel.trim().slice(0, 8),
        reportable: level.reportable,
      }))
      .filter((level) => level.caption.length > 0 && level.short_label.length > 0);
    if (levels.length < 2) throw new Error("A scoring method needs at least two levels.");
    if (levels.length > 10) throw new Error("A scoring method holds at most 10 levels.");
    const { data, error } = await this.client
      .from("isp_scoring_methods")
      .insert({
        agency_id: session.agencyId,
        name,
        levels: levels.map((level, i) => ({ id: crypto.randomUUID(), ...level, sort_order: i })),
        created_by: session.userId,
        created_by_name: session.fullName,
      })
      .select("id")
      .single();
    throwIf(error, "Could not create the scoring method.");
    const id = String((data as { id: string }).id);
    await this.audit(
      session,
      "isp.scoring_method_created",
      `${session.fullName} created the ISP scoring method "${name}" (${levels.length} levels).`,
      "isp_scoring_method",
      id,
    );
    return id;
  }

  /** The published staff shift this note belongs to, or null when the house has no schedule. */
  private async linkedHrShiftId(input: {
    agencyId: string;
    individualId: string;
    staffUserId: string;
    noteDate: string;
    beginTime: string;
    endTime: string;
    shift: string;
  }): Promise<string | null> {
    const { data: person } = await this.client
      .from("individuals")
      .select("site_id")
      .eq("id", input.individualId)
      .eq("agency_id", input.agencyId)
      .maybeSingle();
    const siteId = person?.site_id ? String(person.site_id) : "";
    if (!siteId) return null;
    const clock = dueItemClock();
    const dayStart = new Date(zonedWallTimeMs(input.noteDate, 0, clock.timeZone)).toISOString();
    const dayEnd = new Date(zonedWallTimeMs(input.noteDate, 36 * 60, clock.timeZone)).toISOString();
    const { data: shiftRows } = await this.client
      .from("hr_shifts")
      .select("id, staff_id, starts_at, ends_at")
      .eq("agency_id", input.agencyId)
      .eq("site_id", siteId)
      .eq("staff_id", input.staffUserId)
      .in("status", ["scheduled", "published"])
      .lt("starts_at", dayEnd)
      .gt("ends_at", dayStart);
    if (!shiftRows?.length) return null;
    const blocks = shiftBlocksForSite(await this.siteFacts(siteId));
    const blockId = blockForShiftLabel(input.shift);
    return matchingShiftId({
      shifts: shiftRows.map((row) => ({
        id: String(row.id),
        staffUserId: String(row.staff_id),
        startsAt: String(row.starts_at),
        endsAt: String(row.ends_at),
      })),
      staffUserId: input.staffUserId,
      noteDate: input.noteDate,
      beginTime: input.beginTime,
      endTime: input.endTime,
      block: blockId ? blocks[blockId] : null,
    });
  }

  async saveShiftNote(input: Parameters<ComplyraApi["saveShiftNote"]>[0]) {
    const session = await this.requireSession();
    if (!canEnterShiftNotes(session.roleKey)) {
      throw new Error("Your role cannot enter shift notes.");
    }
    const { data: programRow, error: programError } = await this.client
      .from("isp_programs")
      .select("*")
      .eq("id", input.programId)
      .eq("agency_id", session.agencyId)
      .eq("individual_id", input.individualId)
      .single();
    throwIf(programError, "ISP program not found.");
    const program = this.mapIspProgram(programRow as Record<string, unknown>);
    if (!ispProgramVisibleToStaff(program)) {
      throw new Error("Notes can only be entered against an approved ISP program.");
    }
    // ISP workflow P1: an acknowledgement-required publish unlocks entry only
    // after this person acknowledged it (the DB trigger enforces the same).
    if (!input.noteId && program.requiresAcknowledgement) {
      const { data: ackRow, error: ackError } = await this.client
        .from("isp_program_acknowledgements")
        .select("id")
        .eq("program_id", program.id)
        .eq("staff_user_id", session.userId)
        .eq("published_at", program.approvedAt)
        .maybeSingle();
      throwIf(ackError, "Could not check the plan acknowledgement.");
      if (!ackRow) {
        throw new Error("Acknowledge this Individual's plan and tasks before entering data.");
      }
    }
    assertCalendarDate(input.noteDate, "Use a valid note date.");
    const shift = input.shift.trim().slice(0, 80);
    if (!shift) throw new Error("Choose the shift for this note.");
    const beginTime = input.beginTime?.trim().slice(0, 5) ?? "";
    const endTime = input.endTime?.trim().slice(0, 5) ?? "";
    if ((beginTime && !endTime) || (!beginTime && endTime)) {
      throw new Error("Use a begin time and an end time.");
    }
    const clockDuration = beginTime && endTime ? shiftDurationMinutes(beginTime, endTime) : null;
    if (beginTime && endTime && clockDuration === null) {
      throw new Error("Use a clock time for the begin and end.");
    }
    const location = input.location?.trim().slice(0, 160) ?? "";
    const staffTitle = displayStaffTitle(input.staffTitle || session.jobTitle, session.roleKey);
    const waiverService = input.waiverService?.trim().slice(0, 80) ?? "";
    let signatureDataUrl = input.signatureDataUrl?.trim() ?? "";
    if (!input.noteId && !signatureDataUrl) {
      const adopted = await this.getMySignature();
      if (adopted) {
        try {
          signatureDataUrl = await this.getSignatureImageUrl(adopted.signaturePath);
        } catch {
          signatureDataUrl = "";
        }
      }
    }
    if (!input.noteId) {
      if (signatureDataUrl) assertAdoptableSignature("Signature", signatureDataUrl);
      const problem = progressNoteProblem({
        goalService: program.goalService ?? "",
        beginTime,
        endTime,
        waiverService,
        summary: input.summary,
        staffTitle,
        signatureDataUrl,
      });
      if (problem) throw new Error(problem);
      const timingProblem = shiftNoteTimingProblem({ noteDate: input.noteDate, beginTime });
      if (timingProblem) throw new Error(timingProblem);
    }
    const { data: taskRows, error: taskError } = await this.client
      .from("isp_program_tasks")
      .select("id, scoring_method_id")
      .eq("program_id", program.id);
    throwIf(taskError, "Could not load ISP tasks.");
    const taskIds = new Set((taskRows ?? []).map((row) => String(row.id)));
    // Each task scores on its own scale when it has one (ISP workflow P1),
    // else on the program's method.
    const methodIds = [
      ...new Set([
        program.scoringMethodId,
        ...(taskRows ?? []).map((row) => String(row.scoring_method_id ?? "")).filter(Boolean),
      ]),
    ].filter(Boolean);
    const { data: methodRows, error: methodError } = await this.client
      .from("isp_scoring_methods")
      .select("id, levels")
      .in("id", methodIds);
    throwIf(methodError, "Could not load the scoring method.");
    const levelsByMethod = new Map(
      (methodRows ?? []).map((row) => [
        String(row.id),
        new Set(
          (Array.isArray(row.levels) ? row.levels : []).map((level: { id: string }) => String(level.id)),
        ),
      ]),
    );
    const methodByTask = new Map(
      (taskRows ?? []).map((row) => [String(row.id), String(row.scoring_method_id ?? "") || program.scoringMethodId]),
    );
    const cleanScores = input.scores
      .map((score) => ({
        taskId: score.taskId,
        levelId: score.levelId,
        comment: score.comment.trim().slice(0, 1000),
      }))
      .filter((score) => taskIds.has(score.taskId));
    for (const score of cleanScores) {
      if (!levelsByMethod.get(methodByTask.get(score.taskId) ?? "")?.has(score.levelId)) {
        throw new Error("Choose a valid score for every scored task.");
      }
    }
    const now = new Date().toISOString();
    const summary = input.summary.trim().slice(0, 4000);
    const timeSpent =
      clockDuration !== null
        ? clockDuration
        : input.timeSpentMinutes === null
          ? null
          : Math.max(0, Math.trunc(input.timeSpentMinutes));
    let noteId = input.noteId ?? "";
    if (noteId) {
      const { data: existing, error: existingError } = await this.client
        .from("shift_notes")
        .select("*")
        .eq("id", noteId)
        .eq("agency_id", session.agencyId)
        .eq("individual_id", input.individualId)
        .eq("program_id", program.id)
        .is("deleted_at", null)
        .single();
      throwIf(existingError, "Shift note not found.");
      const existingUserId = String(
        (existing as Record<string, unknown>).staff_user_id ?? "",
      );
      if (!canEditShiftNoteRow(session.roleKey, session.userId, { staffUserId: existingUserId })) {
        throw new Error("You can only edit your own shift notes.");
      }
      // An edit re-saves the note, so it must meet the same integrity
      // rules as a new note (batch 37): a body, a timeframe that is not
      // in the future, and a signature on the finished record.
      if (!input.summary.trim()) {
        throw new Error(
          "Describe what the person did and how you supported a goal in the current PCSP.",
        );
      }
      const timingProblem = shiftNoteTimingProblem({ noteDate: input.noteDate, beginTime });
      if (timingProblem) throw new Error(timingProblem);
      const existingSignature = String(
        (existing as Record<string, unknown>).signature_data_url ?? "",
      );
      if (!existingSignature && !signatureDataUrl) {
        const adopted = await this.getMySignature();
        if (adopted) {
          try {
            signatureDataUrl = await this.getSignatureImageUrl(adopted.signaturePath);
          } catch {
            signatureDataUrl = "";
          }
        }
      }
      if (!existingSignature && !signatureDataUrl) {
        throw new Error(
          "Adopt your signature before saving a progress note. A printed name is not a signature.",
        );
      }
      const hrShiftId = await this.linkedHrShiftId({
        agencyId: session.agencyId,
        individualId: input.individualId,
        staffUserId: existingUserId,
        noteDate: input.noteDate,
        beginTime,
        endTime,
        shift,
      });
      const { error } = await this.client
        .from("shift_notes")
        .update({
          note_date: input.noteDate,
          shift,
          hr_shift_id: hrShiftId,
          begin_time: beginTime,
          end_time: endTime,
          location,
          ...(staffTitle ? { staff_title: staffTitle } : {}),
          ...(waiverService ? { waiver_service: waiverService } : {}),
          ...(signatureDataUrl ? { signature_data_url: signatureDataUrl } : {}),
          summary,
          time_spent_minutes: timeSpent,
          updated_at: now,
        })
        .eq("id", noteId);
      throwIf(error, "Could not update the shift note.");
      const { error: scoreDeleteError } = await this.client
        .from("shift_note_task_scores")
        .delete()
        .eq("note_id", noteId);
      throwIf(scoreDeleteError, "Could not replace the note scores.");
    } else {
      const hrShiftId = await this.linkedHrShiftId({
        agencyId: session.agencyId,
        individualId: input.individualId,
        staffUserId: session.userId,
        noteDate: input.noteDate,
        beginTime,
        endTime,
        shift,
      });
      const noteRow = {
        agency_id: session.agencyId,
        individual_id: input.individualId,
        program_id: program.id,
        note_date: input.noteDate,
        shift,
        hr_shift_id: hrShiftId,
        begin_time: beginTime,
        end_time: endTime,
        location,
        staff_title: staffTitle,
        waiver_service: waiverService,
        signature_data_url: signatureDataUrl,
        summary,
        time_spent_minutes: timeSpent,
        staff_user_id: session.userId,
        staff_name: session.fullName,
      };
      const insertNote = (row: Record<string, unknown>) =>
        this.client.from("shift_notes").insert(row).select("id").single();
      let { data, error } = await insertNote(
        input.aiDraftId ? { ...noteRow, ai_draft_id: input.aiDraftId } : noteRow,
      );
      // AI Phase 2 deploy order: an app ahead of its migration has no
      // ai_draft_id column yet. The note itself must still save.
      if (error && input.aiDraftId && aiDraftColumnMissing(error)) {
        ({ data, error } = await insertNote(noteRow));
      }
      throwIf(error, "Could not save the shift note.");
      noteId = String((data as { id: string }).id);
    }
    if (cleanScores.length) {
      const { error } = await this.client.from("shift_note_task_scores").insert(
        cleanScores.map((score) => ({
          note_id: noteId,
          task_id: score.taskId,
          level_id: score.levelId,
          comment: score.comment,
        })),
      );
      throwIf(error, "Could not save the task scores.");
    }
    const block = blockForShiftLabel(shift);
    if (block) {
      // The note is already saved. A missing function, or a database that
      // has not had this migration, must not fail the save.
      await this.client.rpc("resolve_missing_note_notices", {
        p_individual_id: input.individualId,
        p_note_date: input.noteDate,
        p_block: block,
      });
    }
    return noteId;
  }

  async deleteShiftNote(noteId: string) {
    const session = await this.requireSession();
    if (!canEnterShiftNotes(session.roleKey)) {
      throw new Error("Your role cannot enter shift notes.");
    }
    const { data, error } = await this.client
      .from("shift_notes")
      .select("*")
      .eq("id", noteId)
      .eq("agency_id", session.agencyId)
      .is("deleted_at", null)
      .single();
    throwIf(error, "Shift note not found.");
    const noteUserId = String((data as Record<string, unknown>).staff_user_id ?? "");
    if (!canEditShiftNoteRow(session.roleKey, session.userId, { staffUserId: noteUserId })) {
      throw new Error("You can only delete your own shift notes.");
    }
    const now = new Date().toISOString();
    const { error: updateError } = await this.client
      .from("shift_notes")
      .update({ deleted_at: now, updated_at: now })
      .eq("id", noteId);
    throwIf(updateError, "Could not delete the shift note.");
  }

  /**
   * Issue #96 — the monthly summary of an Individual's shift notes. The
   * database decides who reads and writes it, stamps the signer, and refuses
   * any change to a signed one except re-opening it.
   */
  private mapShiftNoteMonthlyReport(row: Record<string, unknown>): ShiftNoteMonthlyReport {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      individualId: String(row.individual_id),
      programId: String(row.program_id ?? ""),
      month: String(row.month ?? ""),
      narrative: String(row.narrative ?? ""),
      signedBy: String(row.signed_by ?? ""),
      signedByName: String(row.signed_by_name ?? ""),
      signedByTitle: String(row.signed_by_title ?? ""),
      signedAt: String(row.signed_at ?? ""),
      createdBy: String(row.created_by ?? ""),
      createdByName: String(row.created_by_name ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      signedVersions: (row.signed_versions as SignedMonthlySummary[] | null) ?? [],
    };
  }

  async getShiftNoteMonthlyReport(individualId: string, monthKey: string) {
    const session = await this.requireSession();
    if (!canSeeShiftNotes(session.roleKey) && !canConfigureIspTasks(session.roleKey)) {
      throw new Error("You do not have access to shift notes.");
    }
    const { data, error } = await this.client
      .from("shift_note_monthly_reports")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .eq("month", monthKey)
      .maybeSingle();
    throwIf(error, "Could not load the monthly report.");
    return data ? this.mapShiftNoteMonthlyReport(data as Record<string, unknown>) : null;
  }

  /** Writes only over the copy the person was looking at; no row back means it had moved on. */
  private async updateMonthlyReport(
    id: string,
    basedOn: string,
    patch: Record<string, unknown>,
    failed: string,
  ): Promise<ShiftNoteMonthlyReport> {
    const { data, error } = await this.client
      .from("shift_note_monthly_reports")
      .update(patch)
      .eq("id", id)
      .eq("updated_at", basedOn)
      .select("*")
      .maybeSingle();
    throwIf(error, failed);
    if (!data) throw new Error(MONTHLY_SUMMARY_CHANGED);
    return this.mapShiftNoteMonthlyReport(data as Record<string, unknown>);
  }

  async saveShiftNoteMonthlyReport(input: Parameters<ComplyraApi["saveShiftNoteMonthlyReport"]>[0]) {
    const session = await this.requireSession();
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can write the monthly summary.");
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.monthKey)) throw new Error("Choose a valid month.");
    const narrative = input.narrative.trim().slice(0, 20000);
    const existing = await this.getShiftNoteMonthlyReport(input.individualId, input.monthKey);
    if (existing?.signedAt) throw new Error("This summary is signed. Re-open it before editing.");
    if ((existing?.updatedAt ?? null) !== input.basedOn) throw new Error(MONTHLY_SUMMARY_CHANGED);
    if (existing) {
      return this.updateMonthlyReport(
        existing.id,
        existing.updatedAt,
        { program_id: input.programId, narrative },
        "Could not save the monthly summary.",
      );
    }
    const { data, error } = await this.client
      .from("shift_note_monthly_reports")
      .insert({
        agency_id: session.agencyId,
        individual_id: input.individualId,
        program_id: input.programId,
        month: input.monthKey,
        narrative,
      })
      .select("*")
      .single();
    // 23505: someone else started this month's summary a moment ago.
    if ((error as { code?: string } | null)?.code === "23505") throw new Error(MONTHLY_SUMMARY_CHANGED);
    throwIf(error, "Could not save the monthly summary.");
    return this.mapShiftNoteMonthlyReport(data as Record<string, unknown>);
  }

  private async monthlyReportToSign(reportId: string, action: string) {
    const session = await this.requireSession();
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error(`Only a PM or administrator can ${action} the monthly summary.`);
    }
    const { data, error } = await this.client
      .from("shift_note_monthly_reports")
      .select("*")
      .eq("id", reportId)
      .eq("agency_id", session.agencyId)
      .single();
    throwIf(error, "Monthly report not found.");
    return { session, report: this.mapShiftNoteMonthlyReport(data as Record<string, unknown>) };
  }

  async signShiftNoteMonthlyReport(reportId: string, basedOn: string) {
    const { session, report } = await this.monthlyReportToSign(reportId, "sign");
    if (report.signedAt) throw new Error("This summary is already signed.");
    if (!report.narrative.trim()) throw new Error("Write the monthly summary before signing it.");
    // The database puts its own clock and the signer's own name on the signature.
    return this.updateMonthlyReport(
      reportId,
      basedOn,
      { signed_at: new Date().toISOString(), signed_by_title: session.jobTitle || roleLabel(session.roleKey) },
      "Could not sign the monthly summary.",
    );
  }

  async reopenShiftNoteMonthlyReport(reportId: string) {
    const { report } = await this.monthlyReportToSign(reportId, "re-open");
    if (!report.signedAt) throw new Error("This summary is not signed.");
    return this.updateMonthlyReport(
      reportId,
      report.updatedAt,
      { signed_at: null },
      "Could not re-open the monthly summary.",
    );
  }

  // ─────────── Menu records (per-Individual food record) ───────────

  private mapMenuEntry(row: Record<string, unknown>): MenuEntryView {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      siteId: String(row.site_id ?? ""),
      individualId: String(row.individual_id),
      entryDate: String(row.entry_date ?? "").slice(0, 10),
      mealSlot: (row.meal_slot as MenuEntryView["mealSlot"]) ?? "snack",
      foodText: String(row.food_text ?? ""),
      amountEaten: (row.amount_eaten as MenuEntryView["amountEaten"]) ?? "all",
      note: String(row.note ?? ""),
      recordedBy: String(row.recorded_by ?? ""),
      recordedByName: String(row.recorded_by_name ?? ""),
      recordedByRole: String(row.recorded_by_role ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      voidedBy: row.voided_by ? String(row.voided_by) : null,
      voidReason: String(row.void_reason ?? ""),
    };
  }

  async getMenuEntries(
    individualId: string,
    from: string,
    to: string,
  ): Promise<MenuEntryView[]> {
    const session = await this.requireSession();
    if (!canSeeMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot view menu records.");
    }
    const { data, error } = await this.client
      .from("menu_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .is("deleted_at", null)
      .gte("entry_date", from)
      .lte("entry_date", to)
      .order("entry_date", { ascending: true })
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load menu records.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) =>
      this.mapMenuEntry(row),
    );
  }

  async saveMenuEntry(input: Parameters<ComplyraApi["saveMenuEntry"]>[0]) {
    const session = await this.requireSession();
    if (!canEnterMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot record menu entries.");
    }
    if (!MEAL_SLOTS.includes(input.mealSlot)) {
      throw new Error("Choose the meal.");
    }
    if (!AMOUNT_EATEN_OPTIONS.includes(input.amountEaten)) {
      throw new Error("Choose how much was eaten.");
    }
    const foodText = input.foodText.trim().slice(0, 500);
    if (!foodText) throw new Error("Record what was eaten.");
    const note = (input.note ?? "").trim().slice(0, 1000);
    const now = new Date().toISOString();
    if (input.entryId) {
      const { data: existing, error: loadError } = await this.client
        .from("menu_entries")
        .select("recorded_by, individual_id")
        .eq("id", input.entryId)
        .eq("agency_id", session.agencyId)
        .is("deleted_at", null)
        .single();
      throwIf(loadError, "Menu entry not found.");
      const row = existing as Record<string, unknown>;
      if (String(row.individual_id) !== input.individualId) {
        throw new Error("Menu entry not found.");
      }
      if (
        !canEditMenuEntryRow(session.roleKey, session.userId, {
          recordedBy: String(row.recorded_by ?? ""),
        })
      ) {
        throw new Error("You can only edit your own menu entries.");
      }
      const { error } = await this.client
        .from("menu_entries")
        .update({
          entry_date: input.entryDate,
          meal_slot: input.mealSlot,
          food_text: foodText,
          amount_eaten: input.amountEaten,
          note,
          updated_at: now,
        })
        .eq("id", input.entryId)
        .eq("agency_id", session.agencyId);
      throwIf(error, "Could not save the menu entry.");
      await this.audit(session, "menu_entry.updated", `${session.fullName} corrected a menu entry`, "menu_entry", input.entryId);
      return input.entryId;
    }
    // The Individual row is RLS-scoped: if the caller cannot read this
    // person, the row simply does not come back.
    const { data: person, error: personError } = await this.client
      .from("individuals")
      .select("id, site_id")
      .eq("id", input.individualId)
      .eq("agency_id", session.agencyId)
      .single();
    throwIf(personError, "Individual not found or outside your assigned access.");
    const { data, error } = await this.client
      .from("menu_entries")
      .insert({
        agency_id: session.agencyId,
        site_id: String((person as Record<string, unknown>).site_id ?? ""),
        individual_id: input.individualId,
        entry_date: input.entryDate,
        meal_slot: input.mealSlot,
        food_text: foodText,
        amount_eaten: input.amountEaten,
        note,
        recorded_by: session.userId,
        recorded_by_name: session.fullName,
        recorded_by_role: session.roleKey,
        created_at: now,
        updated_at: now,
      })
      .select("id")
      .single();
    throwIf(error, "Could not save the menu entry.");
    const id = String((data as { id: string } | null)?.id ?? "");
    await this.audit(session, "menu_entry.created", `${session.fullName} recorded a menu entry`, "menu_entry", id);
    return id;
  }

  async voidMenuEntry(entryId: string, reason: string) {
    const session = await this.requireSession();
    if (!canEnterMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot record menu entries.");
    }
    const cleanReason = reason.trim().slice(0, 500);
    if (!cleanReason) throw new Error("Give a reason for voiding this entry.");
    const { data, error } = await this.client
      .from("menu_entries")
      .select("recorded_by")
      .eq("id", entryId)
      .eq("agency_id", session.agencyId)
      .is("deleted_at", null)
      .single();
    throwIf(error, "Menu entry not found.");
    const recordedBy = String((data as Record<string, unknown>).recorded_by ?? "");
    if (!canEditMenuEntryRow(session.roleKey, session.userId, { recordedBy })) {
      throw new Error("You can only void your own menu entries.");
    }
    const now = new Date().toISOString();
    const { error: updateError } = await this.client
      .from("menu_entries")
      .update({
        deleted_at: now,
        void_reason: cleanReason,
        updated_at: now,
      })
      .eq("id", entryId)
      .eq("agency_id", session.agencyId);
    throwIf(updateError, "Could not void the menu entry.");
    await this.audit(session, "menu_entry.voided", `${session.fullName} voided a menu entry`, "menu_entry", entryId);
  }

  async getMenuEntryHistory(individualId: string): Promise<MenuEntryHistory> {
    const session = await this.requireSession();
    if (!canSeeMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot view menu records.");
    }
    // Both reads ride the same can_read_individual scope as the entries
    // themselves (menu_entry_history's select policy is identical), so a
    // reader sees exactly the history of the Individuals they can read —
    // auditors included — and nobody else's.
    const { data: versionRows, error } = await this.client
      .from("menu_entry_history")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("replaced_at", { ascending: false });
    throwIf(error, "Could not load menu record history.");
    const { data: voidedRows, error: voidedError } = await this.client
      .from("menu_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .not("deleted_at", "is", null)
      .order("deleted_at", { ascending: false });
    throwIf(voidedError, "Could not load menu record history.");
    const versionsRaw = (versionRows ?? []) as Array<Record<string, unknown>>;
    const voidedRaw = (voidedRows ?? []) as Array<Record<string, unknown>>;
    const names = await this.profileNames([
      ...versionsRaw
        .map((row) => String(row.replaced_by ?? ""))
        .filter(Boolean),
      ...voidedRaw.map((row) => String(row.voided_by ?? "")).filter(Boolean),
    ]);
    return {
      versions: versionsRaw.map((row) => {
        const replacedBy = row.replaced_by ? String(row.replaced_by) : null;
        return {
          id: String(row.id),
          entryId: String(row.entry_id),
          entryDate: String(row.entry_date ?? "").slice(0, 10),
          mealSlot: (row.meal_slot as MenuEntryView["mealSlot"]) ?? "snack",
          foodText: String(row.food_text ?? ""),
          amountEaten:
            (row.amount_eaten as MenuEntryView["amountEaten"]) ?? "all",
          note: String(row.note ?? ""),
          versionSavedAt: String(row.version_saved_at ?? ""),
          replacedBy,
          replacedByName:
            (replacedBy && names.get(replacedBy)) || "Staff member",
          replacedAt: String(row.replaced_at ?? ""),
        };
      }),
      voided: voidedRaw.map((row) => {
        const voidedBy = row.voided_by ? String(row.voided_by) : null;
        return {
          ...this.mapMenuEntry(row),
          voidedByName: (voidedBy && names.get(voidedBy)) || "Staff member",
        };
      }),
    };
  }

  async getSiteShiftNotes(siteId: string): Promise<SiteShiftNoteView[]> {
    const session = await this.requireSession();
    if (!canSeeShiftNotes(session.roleKey)) {
      throw new Error("You do not have access to shift notes.");
    }
    const { data: individualRows, error: individualError } = await this.client
      .from("individuals")
      .select("id, full_name")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      // T456: discharged people hold no place at the house.
      .eq("status", "active");
    throwIf(individualError, "Could not load shift notes.");
    const individualIds = (individualRows ?? []).map((row) => String(row.id));
    if (individualIds.length === 0) return [];
    const { data: noteRows, error: noteError } = await this.client
      .from("shift_notes")
      .select("*")
      .eq("agency_id", session.agencyId)
      .in("individual_id", individualIds)
      .is("deleted_at", null)
      .order("note_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(100);
    throwIf(noteError, "Could not load shift notes.");
    const noteIds = (noteRows ?? []).map((row) => String(row.id));
    const programIds = [...new Set((noteRows ?? []).map((row) => String(row.program_id)))];
    const { data: scoreRows, error: scoreError } = noteIds.length
      ? await this.client.from("shift_note_task_scores").select("*").in("note_id", noteIds)
      : { data: [], error: null };
    throwIf(scoreError, "Could not load note scores.");
    const { data: programRows, error: programError } = programIds.length
      ? await this.client.from("isp_programs").select("id, name").in("id", programIds)
      : { data: [], error: null };
    throwIf(programError, "Could not load shift notes.");
    const nameById = new Map(
      (individualRows ?? []).map((row) => [String(row.id), String(row.full_name ?? "")]),
    );
    const programById = new Map(
      (programRows ?? []).map((row) => [String(row.id), String(row.name ?? "ISP program")]),
    );
    const scoresByNote = new Map<string, ShiftNoteView["scores"]>();
    for (const row of scoreRows ?? []) {
      const list = scoresByNote.get(String(row.note_id)) ?? [];
      list.push({
        id: String(row.id),
        noteId: String(row.note_id),
        taskId: String(row.task_id),
        taskTitle: "",
        levelId: String(row.level_id),
        comment: String(row.comment ?? ""),
      });
      scoresByNote.set(String(row.note_id), list);
    }
    return (noteRows ?? []).map((row) => ({
      id: String(row.id),
      agencyId: String(row.agency_id),
      individualId: String(row.individual_id),
      programId: String(row.program_id),
      noteDate: String(row.note_date ?? "").slice(0, 10),
      shift: String(row.shift ?? ""),
      beginTime: String(row.begin_time ?? ""),
      endTime: String(row.end_time ?? ""),
      location: String(row.location ?? ""),
      staffTitle: String(row.staff_title ?? ""),
      waiverService: String(row.waiver_service ?? ""),
      signatureDataUrl: String(row.signature_data_url ?? ""),
      summary: String(row.summary ?? ""),
      timeSpentMinutes: row.time_spent_minutes === null ? null : Number(row.time_spent_minutes),
      staffUserId: String(row.staff_user_id ?? ""),
      staffName: String(row.staff_name ?? ""),
      hrShiftId: row.hr_shift_id ? String(row.hr_shift_id) : null,
      aiDraftId: row.ai_draft_id ? String(row.ai_draft_id) : null,
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
      programName: programById.get(String(row.program_id)) ?? "ISP program",
      scoringMethodName: "",
      scores: scoresByNote.get(String(row.id)) ?? [],
      individualName: nameById.get(String(row.individual_id)) ?? "",
    }));
  }

  async updateObligation(
    obligationId: string,
    patch: Parameters<ComplyraApi["updateObligation"]>[1],
  ) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("obligations")
      .select("*")
      .eq("id", obligationId)
      .single();
    throwIf(error, "Item not found.");
    const item = mapObligation(row!);
    const turningOnDelegation = item.kind === "delegation" && patch.enabled === true;
    const turningOffDelegation = item.kind === "delegation" && patch.enabled === false;
    if (turningOffDelegation) {
      throw new Error("Upload a discontinuation order before turning a delegation off.");
    }
    const canApprove = hasPermission(session, "requirements.approve");
    if (turningOnDelegation) {
      if (!canToggleDelegation(session.roleKey, session.role, canApprove)) {
        throw new Error("Only a PM or nurse can turn a delegation on.");
      }
    } else if (!canEditExtraction(session.roleKey, canApprove)) {
      throw new Error("Only a PM can edit extracted items.");
    }
    const update = obligationPatch(patch);
    if (turningOnDelegation) {
      Object.assign(update, {
        delegating_rn_user_id: null,
        rn_signed_at: null,
        rn_signature_name: null,
        rn_signature_mark: null,
        discontinued_at: null,
        discontinue_file_id: null,
        discontinue_title: null,
      });
    }
    const enabled = patch.enabled ?? item.enabled;
    const mode = patch.mode ?? item.mode;
    if (enabled && mode === "required") {
      update.proposed = false;
    }
    if (Object.keys(update).length > 0) {
      const { error: updateError } = await this.client
        .from("obligations")
        .update(update)
        .eq("id", obligationId);
      throwIf(updateError, "Could not update that item.");
    }
    if (enabled && mode === "required") {
      await this.syncObligationRoster(session, {
        id: item.id,
        agencyId: item.agencyId,
        individualId: item.individualId,
        mode,
        enabled,
        expiresOn: item.expiresOn,
        kind: item.kind,
      });
    }
  }

  async addProtocol(individualId: string, title: string, detail = "") {
    const session = await this.requireSession();
    if (!canEditExtraction(session.roleKey, hasPermission(session, "requirements.approve"))) {
      throw new Error("Only a PM can add a protocol.");
    }
    if (!title.trim()) throw new Error("Name the protocol.");
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) throw new Error("Individual not found.");
    const { data: created, error: insertError } = await this.client
      .from("obligations")
      .insert({
        agency_id: session.agencyId,
        individual_id: person.id,
        kind: "protocol",
        mode: "required",
        title: title.trim(),
        detail: detail.trim() || "Staff acknowledge this protocol.",
        source_page: null,
        document_version_id: null,
        enabled: true,
        frequency: "On protocol update",
        shift_periods: [],
        expires_on: null,
        created_from: "manual",
        inventory_state: "present",
        proposed: false,
      })
      .select("id")
      .single();
    throwIf(insertError, "Could not add that protocol.");
    await this.syncObligationRoster(session, {
      id: created!.id as string,
      agencyId: session.agencyId,
      individualId: person.id,
      mode: "required",
      enabled: true,
      expiresOn: null,
    });
  }

  async promoteToShiftTask(obligationId: string, shiftPeriods: string[]) {
    const session = await this.requireSession();
    if (!canEditExtraction(session.roleKey, hasPermission(session, "requirements.approve"))) {
      throw new Error("Only a PM can add a daily shift requirement.");
    }
    const { data: row, error } = await this.client
      .from("obligations")
      .select("id, agency_id, individual_id, mode, enabled, expires_on")
      .eq("id", obligationId)
      .single();
    throwIf(error, "Item not found.");
    const { error: updateError } = await this.client
      .from("obligations")
      .update({
        kind: "shift_task",
        mode: "required",
        enabled: true,
        proposed: false,
        frequency: "Daily",
        shift_periods: shiftPeriods.map((part) => part.trim()).filter(Boolean),
      })
      .eq("id", obligationId);
    throwIf(updateError, "Could not update that item.");
    await this.syncObligationRoster(session, {
      id: row!.id as string,
      agencyId: row!.agency_id as string,
      individualId: row!.individual_id as string,
      mode: "required",
      enabled: true,
      expiresOn: (row!.expires_on as string | null) ?? null,
    });
  }

  async markObligationOpened(signatureId: string) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("obligation_signatures")
      .select("*")
      .eq("id", signatureId)
      .single();
    throwIf(error, "Signature row not found.");
    if (row!.user_id !== session.userId && !isPrivileged(session.role)) {
      throw new Error("You can only open your assigned documents.");
    }
    if (!row!.opened_at) {
      const { error: updateError } = await this.client
        .from("obligation_signatures")
        .update({ opened_at: new Date().toISOString() })
        .eq("id", signatureId);
      throwIf(updateError, "Could not record that the document was opened.");
    }
  }

  async signObligation(signatureId: string, signatureName: string, signatureMark: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "acknowledgments.sign_own");
    const { data: row, error } = await this.client
      .from("obligation_signatures")
      .select("*")
      .eq("id", signatureId)
      .single();
    throwIf(error, "Signature row not found.");
    if (row!.user_id !== session.userId) throw new Error("Staff must sign their own row.");
    const { data: itemRow } = await this.client
      .from("obligations")
      .select("*")
      .eq("id", row!.obligation_id)
      .maybeSingle();
    const item = itemRow ? mapObligation(itemRow) : null;
    const rules = await this.loadOperatingRules(session);
    if (!item || !isObligationActive(item, undefined, { delegationsExpire: rules.delegationsExpire })) {
      throw new Error("This document is not open for signature.");
    }
    if (!staffCanSignDelegation(item)) {
      throw new Error("The delegating RN must sign this form before staff can sign.");
    }
    if (!row!.opened_at) throw new Error("Open and review the document before signing.");
    if (row!.signed_at) throw new Error("Already signed.");
    if (!signatureName.trim() || !signatureMark) {
      throw new Error("Type your legal name and add a signature mark.");
    }
    const signature = {
      signature_name: signatureName.trim(),
      signature_mark: signatureMark,
      signed_at: new Date().toISOString(),
    };
    const { error: updateError } = await this.client
      .from("obligation_signatures")
      .update(signature)
      .eq("id", signatureId);
    throwIf(updateError, "Could not save the signature.");
    await this.audit(
      session,
      "obligation.signed",
      `${session.fullName} signed ${item.title}`,
      "obligation_signature",
      row!.id as string,
    );
    if (item.kind === "pcsp" && item.documentVersionId) {
      await this.signOwnSheetRow(session, item.documentVersionId, { ...signature, opened_at: String(row!.opened_at) });
    }
  }

  /** T742: the plan signed on the chart has a signature sheet too; one signature files on both. */
  private async signOwnSheetRow(
    session: SessionUser,
    documentVersionId: string,
    signature: { signature_name: string; signature_mark: string; signed_at: string; opened_at: string },
  ) {
    const failed = "Your signature is saved on the chart, but not on the PCSP signature sheet. Open the sheet in Acknowledgments and sign it there.";
    const { data: sheets, error: sheetError } = await this.client
      .from("acknowledgment_packets")
      .select("id, what_acknowledging")
      .eq("document_version_id", documentVersionId)
      .eq("status", "open");
    if (sheetError) throw new Error(failed);
    for (const sheet of sheets ?? []) {
      const { data: filed, error } = await this.client
        .from("acknowledgment_rows")
        .update(signature)
        .eq("packet_id", sheet.id)
        .eq("user_id", session.userId)
        .is("signed_at", null)
        .select("id");
      if (error) throw new Error(failed);
      for (const row of filed ?? []) {
        await this.audit(
          session,
          "acknowledgment.signed",
          `${session.fullName} signed ${sheet.what_acknowledging} from the chart`,
          "acknowledgment_row",
          row.id as string,
        );
      }
    }
  }

  async submitPlanPacket(individualId: string) {
    const session = await this.requireSession();
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) throw new Error("Individual not found.");
    if (!(await this.planPacketCanSubmit(session, individualId))) {
      throw new Error("Sign every required document before submitting.");
    }
    const { error } = await this.client.from("packet_submissions").insert({
      agency_id: session.agencyId,
      individual_id: individualId,
      user_id: session.userId,
    });
    throwIf(error, "Could not submit the packet.");
    await this.audit(
      session,
      "plan_packet.submitted",
      `${session.fullName} submitted the required-document packet`,
      "individual",
      individualId,
    );
  }

  async signDelegationRn(obligationId: string, signatureName: string, signatureMark: string) {
    const session = await this.requireSession();
    if (!canSignAsDelegatingRn(session.roleKey, session.role)) {
      throw new Error("Only a nurse can sign as the delegating RN.");
    }
    const { data: row, error } = await this.client
      .from("obligations")
      .select("*")
      .eq("id", obligationId)
      .single();
    throwIf(error, "Delegation not found.");
    const item = mapObligation(row!);
    if (item.kind !== "delegation") throw new Error("Delegation not found.");
    if (!item.enabled || item.mode !== "required") {
      throw new Error("Delegation not found.");
    }
    if (item.delegatingRnUserId) {
      throw new Error("This delegation already has an RN signature.");
    }
    if (!signatureName.trim() || !signatureMark) {
      throw new Error("Type your name and add a signature mark.");
    }
    const { error: updateError } = await this.client
      .from("obligations")
      .update({
        delegating_rn_user_id: session.userId,
        rn_signed_at: new Date().toISOString(),
        rn_signature_name: signatureName.trim(),
        rn_signature_mark: signatureMark,
      })
      .eq("id", obligationId);
    throwIf(updateError, "Could not save the RN signature.");
    // Keep the form JSON's delegatingRn in sync so renders/PDFs show the sign date.
    {
      const { item: freshItem, form } = await this.delegationRow(session, obligationId);
      form.delegatingRn.signatureName = signatureName.trim();
      form.delegatingRn.dateSigned = centralTodayIso();
      if (!form.delegatingRn.name.trim()) {
        form.delegatingRn.name = signatureName.trim();
      }
      const { error: formError } = await this.client
        .from("obligations")
        .update({ delegation_form: JSON.parse(JSON.stringify(form)) })
        .eq("id", freshItem.id);
      throwIf(formError, "Could not save the RN signature.");
    }
    await this.audit(
      session,
      "delegation.signed_rn",
      `${session.fullName} signed delegation ${item.title} as the delegating RN`,
      "obligation",
      item.id,
    );
  }

  async uploadRenewalEvidence(input: {
    renewalId: string;
    evidenceKind: ClinicalEvidenceKind;
    documentTitle: string;
    uploadedOn?: string;
    file?: File;
    mode?: RenewalUploadMode;
  }) {
    const session = await this.requireSession();
    if (!canUploadRenewal(session.roleKey)) {
      throw new Error("RN, PM, or House Manager can upload renewal evidence.");
    }
    const { data: row, error } = await this.client
      .from("clinical_renewals")
      .select("*")
      .eq("id", input.renewalId)
      .single();
    throwIf(error, "Renewal not found.");
    const renewal = mapClinicalRenewal(row!);
    const title = input.documentTitle.trim() || input.file?.name || "Clinical evidence";
    const renewing = input.mode === "renewal";
    // Validate every input BEFORE anything is stored: a rejected renewal
    // leaves no stored object and no chart record behind.
    const uploadedOn = validateRenewalUpload(
      { mode: input.mode, uploadedOn: input.uploadedOn ?? new Date().toISOString() },
      todayIso(),
    );
    if (input.file) this.requirePdfFile(input.file, "Upload a PDF for renewal evidence.");
    let saved: { id: string; storagePath: string } | null = null;
    if (input.file) {
      saved = await this.saveChartFileRecord(session, renewal.individualId, "renewal", input.file, {
        renewalId: renewal.id,
        evidenceKind: input.evidenceKind,
        title,
      });
    }
    const fileId = saved?.id ?? renewal.fileId;
    // Evidence (the default) never touches the requirement's dates — an
    // upload is not an exam. Only the explicit renewal flow resets them,
    // so the evidence write does not even send the date columns.
    const next = renewing
      ? applyRenewalUpload(renewal, {
          uploadedOn,
          documentTitle: title,
          evidenceKind: input.evidenceKind,
          fileId,
        })
      : applyRenewalEvidence(renewal, {
          documentTitle: title,
          evidenceKind: input.evidenceKind,
          fileId,
        });
    const { data: updated, error: updateError } = await this.client
      .from("clinical_renewals")
      .update({
        ...(renewing
          ? { last_uploaded_on: next.lastUploadedOn, next_due_on: next.nextDueOn }
          : {}),
        last_document_title: next.lastDocumentTitle,
        last_evidence_kind: next.lastEvidenceKind,
        file_id: next.fileId,
      })
      .eq("id", renewal.id)
      .select("id");
    if (updateError || !updated || updated.length === 0) {
      const reason = updateError
        ? "Could not save the renewal evidence."
        : "Could not save the renewal evidence — your role cannot change this chart item.";
      // The chart item never pointed at the new file: take it back out so
      // a refused save leaves nothing stored.
      if (saved) {
        try {
          await this.purgeChartFile({ id: saved.id, storagePath: saved.storagePath });
        } catch (cleanupError) {
          await this.recordChartFileCleanupPending(session, saved, (cleanupError as Error).message);
          throw new Error(
            `${reason} The uploaded copy could not be deleted either (${(cleanupError as Error).message}); this is recorded in the activity log so it can be cleared.`,
          );
        }
      }
      throw new Error(reason);
    }
    await this.audit(
      session,
      renewing ? "renewal.renewed" : "renewal.evidence_uploaded",
      renewing
        ? `${session.fullName} renewed ${renewal.title} (completed ${uploadedOn}) with ${title}`
        : `${session.fullName} uploaded ${title} for ${renewal.title}`,
      "clinical_renewal",
      renewal.id,
    );
    // Wave 4E: the previous file STAYS on the renewal — every attached
    // file is listed on the card and removed one by one. (Before, a
    // replacement quietly retired it, stranding anything it pointed at
    // with no surface able to reach it.)
  }

  /**
   * Remove ONE attached file from a clinical renewal (Wave 4E: a
   * renewal can hold several files; without a fileId the target is the
   * file the renewal currently points at). Every step is checked and
   * ordered so a failure leaves a state the user can retry from:
   *   1. if the target is the pointed-at file, re-point the renewal to
   *      the newest remaining attached file (or clear the pointer);
   *   2. delete the stored object — refused/failed: the pointer is
   *      restored (nothing changed, Remove can be tried again);
   *   3. delete the chart record — failed: the stored object is already
   *      gone, so the leftover record is logged for cleanup.
   * The due date and status never move. "renewal.file_removed" is
   * recorded only when every step succeeded.
   */
  async removeRenewalFile(renewalId: string, fileId?: string) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("clinical_renewals")
      .select("*")
      .eq("id", renewalId)
      .single();
    throwIf(error, "Renewal not found.");
    const renewal = mapClinicalRenewal(row!);
    const targetId = fileId ?? renewal.fileId;
    if (!targetId) throw new Error("There is no uploaded file on this item to remove.");
    // Hosted chart_files carries no uploader column yet, so removal is
    // gated by role here (every role that may upload a renewal file is a
    // manager role that may remove one). RLS (20261105100000) backs it.
    if (!canRemoveRenewalFile(session.roleKey, { userId: session.userId, uploadedBy: null })) {
      throw new Error(
        "Only an administrator, PM, RN, House Manager, or the person who uploaded the file can remove it.",
      );
    }
    const { data: fileRow, error: fileError } = await this.client
      .from("chart_files")
      .select("id, name, kind, storage_path, renewal_id")
      .eq("id", targetId)
      .maybeSingle();
    throwIf(fileError, "Could not load the file to remove. Nothing was changed.");
    if (
      fileId &&
      fileRow &&
      (fileRow.renewal_id as string | null) !== renewal.id &&
      renewal.fileId !== targetId
    ) {
      throw new Error("That file is not attached to this item.");
    }
    const { data: attachedRows, error: attachedError } = await this.client
      .from("chart_files")
      .select("id, name, title, evidence_kind, created_at")
      .eq("renewal_id", renewal.id);
    throwIf(attachedError, "Could not load the files on this item. Nothing was changed.");
    const remaining = (attachedRows ?? [])
      .sort((a, b) =>
        String((a as Record<string, unknown>).created_at ?? "").localeCompare(
          String((b as Record<string, unknown>).created_at ?? ""),
        ),
      )
      .filter((attached) => (attached.id as string) !== targetId)
      .map((attached) => ({
        id: attached.id as string,
        title: chartFileDisplayTitle({
          title: (attached.title as string | null) ?? null,
          name: (attached.name as string) ?? "Uploaded file",
        }),
        evidenceKind: (attached.evidence_kind as ClinicalEvidenceKind | null) ?? null,
      }));
    const next = applyRenewalFileRemovalFromList(renewal, targetId, remaining);
    const repointed = next.fileId !== renewal.fileId;
    if (repointed) {
      const { data: updated, error: updateError } = await this.client
        .from("clinical_renewals")
        .update({
          file_id: next.fileId,
          last_document_title: next.lastDocumentTitle,
          last_evidence_kind: next.lastEvidenceKind,
        })
        .eq("id", renewal.id)
        .select("id");
      throwIf(updateError, "Could not remove the file. Nothing was changed.");
      if (!updated || updated.length === 0) {
        throw new Error("Could not remove the file — your role cannot change this chart item. Nothing was changed.");
      }
    }
    const fileName =
      (fileRow?.name as string | undefined) ?? renewal.lastDocumentTitle ?? "the uploaded file";
    if (fileRow && (fileRow.kind as string | undefined) !== "other") {
      const file = {
        id: fileRow.id as string,
        storagePath: (fileRow.storage_path as string | null) ?? null,
      };
      const stillUsed = await this.renewalFileReferenceCount(file.id).catch(async (err: Error) => {
        if (repointed) await this.reattachRenewalFile(renewal, err.message);
        throw new Error(`Could not remove the file (${err.message}). It is still on ${renewal.title}.`);
      });
      if (stillUsed === 0) {
        try {
          await this.removeChartObject(file.storagePath);
        } catch (storageError) {
          if (repointed) await this.reattachRenewalFile(renewal, (storageError as Error).message);
          throw new Error(
            `Could not remove the file: ${(storageError as Error).message} It is still on ${renewal.title}.`,
          );
        }
        try {
          await this.deleteChartFileRow(file.id);
        } catch (rowError) {
          await this.recordChartFileCleanupPending(session, file, (rowError as Error).message);
          throw new ChartChangeIncompleteError(
            `${fileName} was taken off ${renewal.title} and its stored copy was deleted, but its file record could not be cleared (${(rowError as Error).message}). This is recorded in the activity log so it can be finished.`,
          );
        }
      }
    }
    await this.audit(
      session,
      "renewal.file_removed",
      `${session.fullName} removed ${fileName} from ${renewal.title}`,
      "clinical_renewal",
      renewal.id,
    );
  }

  async discontinueDelegation(input: { obligationId: string; title: string; file: File }) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("obligations")
      .select("*")
      .eq("id", input.obligationId)
      .single();
    throwIf(error, "Delegation not found.");
    const item = mapObligation(row!);
    if (item.kind !== "delegation") throw new Error("Delegation not found.");
    if (
      !canToggleDelegation(session.roleKey, session.role, hasPermission(session, "requirements.approve"))
    ) {
      throw new Error("Only a PM or nurse can discontinue a delegation.");
    }
    if (!input.file) throw new Error("Upload the discontinuation order first.");
    this.requirePdfFile(input.file, "Upload the discontinuation order as a PDF.");
    const title = input.title.trim() || input.file.name;
    const fileId = await this.saveChartFile(session, item.individualId, "discontinue", input.file);
    const { error: updateError } = await this.client
      .from("obligations")
      .update({
        enabled: false,
        discontinued_at: new Date().toISOString(),
        discontinue_file_id: fileId,
        discontinue_title: title,
      })
      .eq("id", item.id);
    throwIf(updateError, "Could not discontinue that delegation.");
    await this.audit(
      session,
      "delegation.discontinued",
      `${session.fullName} discontinued ${item.title} · ${title}`,
      "obligation",
      item.id,
    );
  }

  async getChartFile(input: {
    type: "renewal" | "discontinue" | "training" | "version" | "consultation" | "prescription";
    id: string;
  }): Promise<{ blob: Blob; name: string } | null> {
    const session = await this.requireSession();
    const logoDataUrl = await this.hostedLogoDataUrl(session.agencyId);
    if (input.type === "training") {
      const { data: row, error } = await this.client
        .from("training_checklists")
        .select("*")
        .eq("id", input.id)
        .maybeSingle();
      throwIf(error, "Training checklist not found.");
      if (!row) return null;
      const checklist = mapTrainingChecklist(row);
      if (!canSeeRenewals(session.roleKey) && checklist.staffUserId !== session.userId) {
        throw new Error("You can only open your own training sheet.");
      }
      const person = await this.individualRecord(checklist.individualId);
      if (!person || person.agencyId !== session.agencyId) return null;
      const { buildTrainingChecklistPdf, trainingFileName } = await import("../pdf/trainingChecklistPdf");
    const pdf = buildTrainingChecklistPdf({
        agencyName: session.agencyName,
        individualName: person.fullName,
        siteName: await this.siteName(person.siteId),
        checklist,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl,
        siteLocation: await this.siteLocationParts(person.siteId),
      });
      return { blob: pdf.output("blob"), name: trainingFileName(checklist.staffName, person.fullName) };
    }
    if (input.type === "version") {
      const { data: version, error } = await this.client
        .from("document_versions")
        .select("*")
        .eq("id", input.id)
        .maybeSingle();
      throwIf(error, "Document version not found.");
      if (!version) return null;
      const { data: document } = await this.client
        .from("documents")
        .select("id, individual_id, title")
        .eq("id", version.document_id)
        .maybeSingle();
      if (version.storage_path) {
        const { data: stored, error: downloadError } = await this.client.storage
          .from(BUCKET)
          .download(version.storage_path as string);
        if (!downloadError && stored && stored.size > 0) {
          return {
            blob: stored,
            name: `${(document?.title as string) ?? "care-plan"}-${version.version_label as string}.pdf`,
          };
        }
      }
      const person = document
        ? await this.individualRecord(document.individual_id as string)
        : null;
      const { buildCarePlanPdf } = await import("../pdf/carePlanPdf");
    const pdf = buildCarePlanPdf({
        agencyName: session.agencyName,
        individualName: person?.fullName ?? "Individual",
        title: (document?.title as string) ?? "Care plan",
        versionLabel: version.version_label as string,
        effectiveOn: String(version.effective_on).slice(0, 10),
        agencyIdentity: session.agencyIdentity,
        logoDataUrl,
      });
      return {
        blob: pdf.output("blob"),
        name: `complyrer-care-plan-${(person?.fullName ?? "individual").toLowerCase().replaceAll(" ", "-")}.pdf`,
      };
    }
    const { data: fileRow, error: fileError } = await this.client
      .from("chart_files")
      .select("*")
      .eq("id", input.id)
      .maybeSingle();
    throwIf(fileError, "Chart file not found.");
    if (!fileRow) return null;
    const file = mapChartFile(fileRow);
    if (input.type === "consultation" && !canSeeAppointments(session.roleKey)) {
      throw new Error("You cannot view Health records.");
    }
    // D61: a medication's script opens for anyone who sees the medication
    // board / MAR; the row and the stored object were only readable at all
    // because chart_files_select / care_plan_docs_storage_select passed
    // private.can_read_individual (the caseload).
    if (input.type === "prescription") {
      if (!canSeeMeds(session.roleKey)) {
        throw new Error("You cannot view medication scripts.");
      }
      if (file.kind !== "prescription") return null;
    }
    const { data: blob, error: downloadError } = await this.client.storage
      .from(CHART_BUCKET)
      .download(file.storagePath);
    throwIf(downloadError, "Could not open that chart file.");
    if (!blob) return null;
    return { blob, name: file.name };
  }
  // ---- Medications ----

  async recordMedDelivery(input: {
    medicationId: string;
    remainingPills: number;
    pillsPerDay: number;
    countedOn?: string;
    varianceReason?: string;
  }) {
    const session = await this.requireSession();
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM records a medication delivery.");
    }
    const { data: row, error } = await this.client
      .from("medications")
      .select("*")
      .eq("id", input.medicationId)
      .single();
    throwIf(error, "Medication not found.");
    const med = mapMedication(row!);
    if (med.agencyId !== session.agencyId) throw new Error("Medication not found.");
    if (!Number.isFinite(input.remainingPills) || input.remainingPills < 0) {
      throw new Error("Enter a finite, nonnegative remaining pill count.");
    }
    if (med.kind === "scheduled" && (!Number.isFinite(input.pillsPerDay) || input.pillsPerDay <= 0)) {
      throw new Error("Set pills per day for a scheduled medication.");
    }
    const countedOn = input.countedOn ?? todayIso();
    assertCalendarDate(countedOn, "Use a valid count date.");
    const nextPillsPerDay = med.kind === "prn" ? 0 : input.pillsPerDay;
    // Variance guard: a count that disagrees with the expected on-hand
    // figure must carry an explanation — never a silent overwrite. The
    // RPC is the enforcement point: it recomputes the authoritative
    // expected figure from the persisted baseline, MAR marks, PRN doses,
    // and dose exceptions, rejects a supplied figure that disagrees with
    // its own (stale or spoofed), and persists its server-computed
    // figure as evidence. The client-side figure computed here is
    // advisory only — it is passed so the server can detect a stale
    // snapshot, and the user's note is forwarded whenever one was given
    // (the server stores it only when a real variance exists). Server
    // refusals surface verbatim through throwIf below.
    const { expectedCountNow } = await this.p6lib();
    const today = todayIso();
    const views = await this.p6inventoryViews(session, med.individualId, today);
    const view = views.find((row) => row.medicationId === med.id);
    const { data: markRows } = await this.client
      .from("med_dose_marks")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("medication_id", med.id);
    const marks = ((markRows ?? []) as Array<Record<string, unknown>>).map(
      (markRow) => this.mapMedDoseMark(markRow),
    );
    const expected = view ? expectedCountNow(view, marks, today) : null;
    const { error: saveError } = await this.client.rpc("record_medication_delivery", {
      p_medication_id: med.id, p_remaining: input.remainingPills,
      p_daily: nextPillsPerDay, p_counted_on: countedOn,
      p_expected: expected,
      p_variance_reason: input.varianceReason?.trim() ? input.varianceReason.trim() : null,
    });
    throwIf(saveError, "Could not record the medication count.");
  }

  async markMedCountUnknown(input: { medicationId: string; reason: string }) {
    const { session, med } = await this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM marks a medication count unknown.");
    }
    const reason = input.reason.trim();
    if (!reason) throw new Error("Say why the count is unknown.");
    // The database checks the role and reason again, and writes the audit row.
    const { error } = await this.client.rpc("mark_medication_count_unknown", {
      p_medication_id: med.id,
      p_reason: reason,
    });
    throwIf(error, "Could not mark the count unknown.");
  }

  async logPrnDose(
    medicationId: string,
    input: { pills?: number; reason: string; followUp?: string; allergyConfirmed?: boolean },
  ) {
    const session = await this.requireSession();
    if (!canLogPrnDose(session.roleKey)) {
      throw new Error("You cannot log a PRN dose.");
    }
    await this.assertMedAdministrationCleared(session);
    const { data: row, error } = await this.client
      .from("medications")
      .select("*")
      .eq("id", medicationId)
      .single();
    throwIf(error, "PRN medication not found.");
    const med = mapMedication(row!);
    if (med.agencyId !== session.agencyId || med.kind !== "prn") {
      throw new Error("PRN medication not found.");
    }
    await this.assertGivenOverAllergy(med, input.allergyConfirmed);
    const pills = input.pills ?? 1;
    if (!Number.isFinite(pills) || pills <= 0) throw new Error("Enter how many pills were given.");
    const reason = (input.reason ?? "").trim();
    if (!reason) throw new Error("Say why the PRN was given.");
    if (pills > med.remainingPills) {
      // The message names the fix the caller's role can actually take:
      // counters reconcile it themselves; everyone else asks a counter.
      let neverCounted = med.lastDeliveryOn === null;
      if (neverCounted) {
        const { data: deliveries } = await this.client
          .from("medication_deliveries")
          .select("id")
          .eq("medication_id", med.id)
          .limit(1);
        neverCounted = (deliveries ?? []).length === 0;
      }
      if (neverCounted) {
        throw new Error(
          canRecordDelivery(session.roleKey)
            ? "No count has been recorded for this medication yet. Record the first count before logging a dose."
            : "No count has been recorded for this medication yet. Ask your house manager, RN, or PM to record the first count.",
        );
      }
      throw new Error(
        canRecordDelivery(session.roleKey)
          ? "The dose exceeds the recorded stock. Reconcile the count first."
          : "The dose exceeds the recorded stock. Ask your house manager, RN, or PM to record the count first.",
      );
    }
    const { error: saveError } = await this.client.rpc("record_prn_dose", {
      p_medication_id: med.id, p_pills: pills,
      p_reason: reason,
      p_follow_up: input.followUp?.trim() ? input.followUp.trim() : null,
    });
    throwIf(saveError, "Could not record the PRN dose.");
    const rules = await this.loadOperatingRules(session);
    await this.audit(
      session,
      "medication.prn_followup",
      `Effectiveness follow-up for ${med.name} is due in ${rules.prnFollowupMinutes} minutes. Remind the house every ${rules.prnReminderRepeatMinutes} minutes until it is recorded.`,
      "medication",
      med.id,
    );
    const givenAt = new Date().toISOString();
    await this.queueOperatingNotice(session, {
      agencyId: session.agencyId,
      userId: null,
      roleKey: "nurse",
      type: "med.prn_followup",
      title: "PRN follow-up",
      body: `${session.fullName} gave ${med.name}. Effectiveness follow-up is due in ${rules.prnFollowupMinutes} minutes.`,
      deepLink: "/meds",
      entityId: med.id,
      dedupeKey: `med.prn_followup:${med.id}:${givenAt}`,
    });
    await this.raisePrnFrequencyReview(session, med, rules.prnFrequencyReviewCount);
  }

  /** Tell the nurse when uses in the last 7 days reach the agency's line. The dose is already saved, so a failed count is skipped. */
  private async raisePrnFrequencyReview(
    session: SessionUser,
    med: { id: string; agencyId: string; name: string },
    line: number,
  ) {
    const { count, error } = await this.client
      .from("prn_dose_logs")
      .select("id", { count: "exact", head: true })
      .eq("agency_id", med.agencyId)
      .eq("medication_id", med.id)
      .gte("logged_at", new Date(Date.now() - 7 * 86_400_000).toISOString());
    if (error || count === null || count < line) return;
    await this.queueOperatingNotice(session, {
      agencyId: med.agencyId,
      userId: null,
      roleKey: "nurse",
      type: "med.prn_frequency",
      title: "PRN frequency review",
      body: `${med.name} has been given ${count} times in the last 7 days. The nurse review line is ${line}.`,
      deepLink: "/meds",
      entityId: med.id,
      dedupeKey: `med.prn_frequency:${med.id}:${centralTodayIso()}`,
    });
  }

  async recordPrnFollowup(
    medicationId: string,
    input: { indication: string; result: string },
  ) {
    const session = await this.requireSession();
    if (!canLogPrnDose(session.roleKey)) throw new Error("You cannot log a PRN dose.");
    await this.assertMedAdministrationCleared(session);
    const { data: row, error } = await this.client.from("medications").select("*").eq("id", medicationId).single();
    throwIf(error, "PRN medication not found.");
    const med = mapMedication(row!);
    if (med.agencyId !== session.agencyId || med.kind !== "prn") throw new Error("PRN medication not found.");
    const indication = input.indication.trim();
    const result = input.result.trim();
    if (!indication) throw new Error("Say why the PRN was given.");
    if (!result) throw new Error("Record what you saw at follow-up.");
    await this.audit(
      session,
      "medication.prn_effectiveness",
      `Indication: ${indication.slice(0, 240)}. Result: ${result.slice(0, 240)}.`,
      "medication",
      med.id,
    );
  }

  async listPrnDoses(
    individualId: string,
  ): Promise<import("./types").PrnDoseLog[]> {
    const session = await this.requireSession();
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view the medication record.");
    }
    const { data: person, error } = await this.client
      .from("individuals")
      .select("id,agency_id")
      .eq("id", individualId)
      .single();
    throwIf(error, "Individual not found.");
    if ((person!.agency_id as string) !== session.agencyId) {
      throw new Error("Individual not found.");
    }
    const { data: medRows, error: medError } = await this.client
      .from("medications")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .eq("kind", "prn");
    throwIf(medError, "Could not load PRN dose records.");
    const medIds = ((medRows ?? []) as Array<Record<string, unknown>>).map(
      (medRow) => String(medRow.id),
    );
    if (medIds.length === 0) return [];
    const { data, error: logError } = await this.client
      .from("prn_dose_logs")
      .select("*")
      .eq("agency_id", session.agencyId)
      .in("medication_id", medIds)
      .order("logged_at", { ascending: false });
    throwIf(logError, "Could not load PRN dose records.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((logRow) => ({
      id: String(logRow.id),
      agencyId: String(logRow.agency_id),
      individualId,
      medicationId: String(logRow.medication_id),
      givenAt: String(logRow.logged_at ?? ""),
      givenOn: String(logRow.logged_on ?? "").slice(0, 10),
      pills: Number(logRow.pills_used ?? 0),
      reason: String(logRow.reason ?? ""),
      followUp: logRow.follow_up ? String(logRow.follow_up) : null,
      givenByName: String(logRow.logged_by ?? ""),
      givenByUserId: logRow.logged_by_user_id
        ? String(logRow.logged_by_user_id)
        : null,
      remainingAfter: Number(logRow.remaining_after ?? 0),
    }));
  }

  /** The database adds the point when the punch is saved. */
  async noteLateClockIn() {}

  async getLatenessLedger(): Promise<LatenessLedger> {
    const session = await this.requireSession();
    const [rules, balances, events, writeups] = await Promise.all([
      this.operatingRulesOnScreen(session),
      this.client.rpc("lateness_balances", { p_agency_id: session.agencyId }),
      this.client
        .from("lateness_events")
        .select("*")
        .eq("agency_id", session.agencyId)
        .order("occurred_at", { ascending: false }),
      this.client
        .from("lateness_writeups")
        .select("*")
        .eq("agency_id", session.agencyId)
        .order("flagged_at", { ascending: false }),
    ]);
    throwIf(balances.error ?? events.error ?? writeups.error, "Could not load points.");
    type Row = Record<string, unknown>;
    const text = (value: unknown) => (value == null ? null : String(value));
    return {
      writeupThreshold: rules.writeupThreshold,
      resetAfterWriteup: rules.resetAfterWriteup,
      balances: ((balances.data ?? []) as Row[]).map((row) => ({
        userId: String(row.user_id),
        name: String(row.full_name),
        balance: Number(row.balance),
      })),
      entries: ((events.data ?? []) as Row[]).map((row) => ({
        id: String(row.id),
        agencyId: String(row.agency_id),
        userId: String(row.user_id),
        kind: row.kind as LatenessEntry["kind"],
        points: Number(row.points),
        occurredAt: String(row.occurred_at),
        sourceKey: String(row.source_key),
        disputeUntil: String(row.dispute_until),
        disputedAt: text(row.disputed_at),
        disputeReason: text(row.dispute_reason),
        decision: (row.decision ?? null) as LatenessEntry["decision"],
        decisionReason: text(row.decision_reason),
        decidedByName: text(row.decided_by_name),
        writeupId: text(row.writeup_id),
        cleared: row.cleared === true,
      })),
      writeups: ((writeups.data ?? []) as Row[]).map((row) => ({
        id: String(row.id),
        agencyId: String(row.agency_id),
        userId: String(row.user_id),
        status: row.status as LatenessWriteup["status"],
        balance: Number(row.balance),
        level: text(row.level),
        reason: text(row.reason),
        decidedByName: text(row.decided_by_name),
        decidedAt: text(row.decided_at),
        correctiveActionId: text(row.corrective_action_id),
        flaggedAt: String(row.flagged_at),
      })),
    };
  }

  async disputeLatenessPoint(entryId: string, reason: string) {
    await this.requireSession();
    const { error } = await this.client.rpc("dispute_lateness_event", { p_event_id: entryId, p_reason: reason });
    throwIf(error, "Could not send the dispute.");
  }

  async decideLatenessPoint(entryId: string, remove: boolean, reason: string) {
    await this.requireSession();
    const { error } = await this.client.rpc("decide_lateness_event", {
      p_event_id: entryId,
      p_remove: remove,
      p_reason: reason,
    });
    throwIf(error, "Could not save the decision.");
  }

  async decideLatenessWriteup(writeupId: string, decision: WriteupDecision) {
    await this.requireSession();
    const { error } = await this.client.rpc("decide_lateness_writeup", {
      p_writeup_id: writeupId,
      p_issue: decision.issue,
      p_level: decision.issue ? decision.level : null,
      p_reason: decision.reason,
      p_expectations: decision.issue ? decision.expectations ?? "" : "",
      p_follow_up_date: (decision.issue && decision.followUpDate) || null,
    });
    throwIf(error, "Could not save the decision.");
  }

  async awardRecognitionPoints(input: {
    recipientId: string;
    points: number;
    reason: string;
  }): Promise<{ usedThisMonth: number; cap: number }> {
    const session = await this.requireSession();
    if (
      !hasPermission(session, "recognition.manage") &&
      !hasPermission(session, "recognition.review_dsp")
    ) {
      throw new Error("You cannot award recognition points.");
    }
    if (input.recipientId === session.userId) throw new Error("You cannot award points to yourself.");
    const reason = input.reason.trim();
    if (!reason) throw new Error("Say why you are awarding the points.");
    const points = Math.trunc(input.points);
    const rules = await this.loadOperatingRules(session);
    const month = centralTodayIso().slice(0, 7);
    const { data, error } = await this.client
      .from("audit_events")
      .select("detail, created_at")
      .eq("agency_id", session.agencyId)
      .eq("actor_id", session.userId)
      .eq("action", "recognition.award")
      // Midnight UTC falls before midnight Central, so no award of this month
      // is missed; the Central month is still checked below.
      .gte("created_at", `${month}-01T00:00:00Z`);
    throwIf(error, "Could not check this month's recognition points.");
    const used = ((data ?? []) as Array<{ detail?: string; created_at?: string }>)
      // created_at is a UTC instant; compare its Central calendar month so the
      // cap matches the agency month even for evening awards near a boundary.
      .filter((row) => {
        const createdAt = String(row.created_at ?? "");
        return createdAt !== "" && centralTodayIso(new Date(createdAt)).slice(0, 7) === month;
      })
      .reduce((sum, row) => {
        const match = /^points=(\d+)/.exec(String(row.detail ?? ""));
        return sum + (match ? Number(match[1]) : 0);
      }, 0);
    const problem = recognitionAwardProblem(used, points, rules.recognitionMonthlyCap);
    if (problem) throw new Error(problem);
    await this.audit(
      session,
      "recognition.award",
      `points=${points};recipient=${input.recipientId};reason=${reason.slice(0, 240)}`,
      "profile",
      input.recipientId,
    );
    await this.queueOperatingNotice(session, {
      agencyId: session.agencyId,
      userId: input.recipientId,
      roleKey: null,
      type: "recognition.awarded",
      title: "Recognition points",
      body: `${session.fullName} awarded you ${points} point${points === 1 ? "" : "s"}. ${reason.slice(0, 240)}`,
      deepLink: "/recognition",
      entityId: input.recipientId,
      dedupeKey: `recognition.award:${crypto.randomUUID()}`,
    });
    return { usedThisMonth: used + points, cap: rules.recognitionMonthlyCap };
  }

  // ---- Training ----

  async signTrainingChecklist(
    checklistId: string,
    role: "staff" | "hm",
    signatureName: string,
    // LIFEPATH-P2: optional signature mark (SignaturePad pattern); omitted = legacy behavior.
    opts?: { signatureMark?: string },
  ) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("training_checklists")
      .select("*")
      .eq("id", checklistId)
      .single();
    throwIf(error, "Training checklist not found.");
    const checklist = mapTrainingChecklist(row!);
    if (!signatureName.trim()) throw new Error("Type your name to sign.");
    const now = new Date().toISOString();
    if (role === "staff") {
      if (checklist.staffUserId !== session.userId) {
        throw new Error("Staff must sign their own training sheet.");
      }
      if (checklist.staffSignedAt) throw new Error("This sheet is already signed by staff.");
      if (!allLinesInitialed(checklist)) {
        throw new Error("Check off every training item before you sign.");
      }
      const { error: updateError } = await this.client
        .from("training_checklists")
        .update({
          staff_signed_at: now,
          staff_signature_name: signatureName.trim(),
          // LIFEPATH-P2: signature mark column added by the P2 migration.
          staff_signature_mark: opts?.signatureMark ?? null,
        })
        .eq("id", checklistId);
      throwIf(updateError, "Could not save the signature.");
    } else {
      if (!canSignTrainingAsHm(session.roleKey)) {
        throw new Error("Only a house manager can counter-sign training.");
      }
      // Attribution discipline: the checklist owner can never countersign
      // their own checklist (simulation batch 24).
      if (checklist.staffUserId === session.userId) {
        throw new Error("You can't countersign your own checklist.");
      }
      if (!checklist.staffSignedAt) {
        throw new Error("Staff must sign this sheet before the house manager.");
      }
      if (checklist.hmSignedAt) throw new Error("House manager already signed.");
      const { error: updateError } = await this.client
        .from("training_checklists")
        .update({
          hm_signed_at: now,
          hm_signature_name: signatureName.trim(),
          // LIFEPATH-P2: signature mark column added by the P2 migration.
          hm_signature_mark: opts?.signatureMark ?? null,
        })
        .eq("id", checklistId);
      throwIf(updateError, "Could not save the signature.");
    }
    await this.audit(
      session,
      "training.signed",
      `${session.fullName} signed training for ${checklist.staffName}`,
      "training_checklist",
      checklist.id,
    );
  }

  async initialTrainingLine(
    checklistId: string,
    lineId: string,
    // LIFEPATH-P2: optional full sign-off detail; omitted = legacy title+date behavior.
    signoff?: LegacyLineSignoffInput,
  ) {
    const session = await this.requireSession();
    const { data: row, error } = await this.client
      .from("training_checklists")
      .select("*")
      .eq("id", checklistId)
      .single();
    throwIf(error, "Training checklist not found.");
    const checklist = mapTrainingChecklist(row!);
    if (checklist.staffUserId !== session.userId) {
      throw new Error("Staff must check off their own training items.");
    }
    if (checklist.staffSignedAt) throw new Error("This sheet is already signed.");
    const line = checklist.items.find((item) => item.id === lineId);
    if (!line) throw new Error("Training item not found.");
    if (line.initialedAt) return;
    await this.assertDocumentUnlocked(
      session,
      "training_checklist",
      legacyTrainingDocId(checklistId),
    );
    const items = checklist.items.map((item) =>
      item.id === lineId
        ? {
            ...item,
            initialedAt: new Date().toISOString(),
            // LIFEPATH-P2: extended sign-off detail kept inside the line JSON.
            ...(signoff && (signoff.initials || signoff.trainerName) ? { signoffDetail: signoff } : {}),
          }
        : item,
    );
    const { error: updateError } = await this.client
      .from("training_checklists")
      .update({ items })
      .eq("id", checklistId);
    throwIf(updateError, "Could not check off that item.");
  }

  // ---- Monthly checks ----

  async updateMonthlyDueSettings(input: { equipmentDay: number; drillDay: number; safetyDay: number }) {
    const session = await this.requireSession();
    if (!canConfigureMonthlyDue(session.roleKey)) {
      throw new Error("Only a PM or administrator can set monthly due dates.");
    }
    const due = normalizeMonthlyDue(input);
    const { error } = await this.changing(["monthlyDue"], this.client.from("agency_monthly_due").upsert(
      {
        agency_id: session.agencyId,
        equipment_day: due.equipmentDay,
        drill_day: due.drillDay,
        safety_day: due.safetyDay,
      },
      { onConflict: "agency_id" },
    ));
    throwIf(error, "Could not save the monthly due dates.");
    await this.audit(
      session,
      "monthly_due.updated",
      `Monthly checks due by day ${due.equipmentDay}/${due.drillDay}/${due.safetyDay}`,
      "agency",
      session.agencyId,
    );
  }

  async addAdaptiveEquipment(individualId: string, name: string) {
    const session = await this.requireSession();
    if (!canManageEquipment(session.roleKey)) {
      throw new Error("Only a PM or house manager can add adaptive equipment.");
    }
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) throw new Error("Individual not found.");
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Name the adaptive equipment.");
    const { data: existing } = await this.client
      .from("adaptive_equipment")
      .select("id, name")
      .eq("individual_id", individualId)
      .eq("active", true);
    if (
      (existing ?? []).some(
        (row) => String(row.name).toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      throw new Error("That equipment is already on this chart.");
    }
    const { data: created, error } = await this.client
      .from("adaptive_equipment")
      .insert({
        agency_id: session.agencyId,
        individual_id: individualId,
        name: trimmed,
        source: "manual",
        active: true,
      })
      .select("id")
      .single();
    throwIf(error, "Could not add that equipment.");
    const equipmentId = created!.id as string;
    await this.client.from("equipment_month_logs").upsert(
      {
        agency_id: session.agencyId,
        equipment_id: equipmentId,
        month_key: monthKeyFrom(todayIso()),
        checked_on: null,
        initials: null,
        checked_by_user_id: null,
        comments: "",
      },
      { onConflict: "equipment_id,month_key", ignoreDuplicates: true },
    );
    await this.audit(
      session,
      "equipment.added",
      `${trimmed} added for ${person.fullName}`,
      "adaptive_equipment",
      equipmentId,
    );
  }

  async removeAdaptiveEquipment(equipmentId: string) {
    const session = await this.requireSession();
    if (!canManageEquipment(session.roleKey)) {
      throw new Error("Only a PM or house manager can remove adaptive equipment.");
    }
    const { data: row, error } = await this.client
      .from("adaptive_equipment")
      .select("id, agency_id, name")
      .eq("id", equipmentId)
      .single();
    throwIf(error, "Equipment not found.");
    if (row!.agency_id !== session.agencyId) throw new Error("Equipment not found.");
    const { error: updateError } = await this.client
      .from("adaptive_equipment")
      .update({ active: false })
      .eq("id", equipmentId);
    throwIf(updateError, "Could not remove that equipment.");
    await this.audit(
      session,
      "equipment.removed",
      `${row!.name as string} removed`,
      "adaptive_equipment",
      equipmentId,
    );
  }

  async checkEquipmentLog(input: {
    equipmentId: string;
    monthKey: string;
    checkedOn: string;
    initials: string;
    comments?: string;
  }) {
    const session = await this.requireSession();
    if (!canCompleteMonthly(session.roleKey)) {
      throw new Error("You cannot complete monthly equipment checks.");
    }
    const { data: itemRow, error: itemError } = await this.client
      .from("adaptive_equipment")
      .select("*")
      .eq("id", input.equipmentId)
      .single();
    throwIf(itemError, "Equipment not found.");
    const item = mapAdaptiveEquipment(itemRow!);
    if (!item.active || item.agencyId !== session.agencyId) throw new Error("Equipment not found.");
    const initials = input.initials.trim();
    if (!input.checkedOn || !initials) {
      throw new Error("Enter the date checked and your initials.");
    }
    const { error } = await this.client.from("equipment_month_logs").upsert(
      {
        agency_id: session.agencyId,
        equipment_id: item.id,
        month_key: input.monthKey,
        checked_on: input.checkedOn,
        initials,
        checked_by_user_id: session.userId,
        comments: input.comments?.trim() ?? "",
      },
      { onConflict: "equipment_id,month_key" },
    );
    throwIf(error, "Could not save that equipment check.");
    const person = await this.individualRecord(item.individualId);
    await this.audit(
      session,
      "equipment.checked",
      `${item.name} checked for ${person?.fullName ?? "individual"} · ${input.monthKey}`,
      "equipment_log",
      item.id,
    );
  }

  async recordEmergencyDrill(input: {
    id: string;
    date: string;
    time: string;
    evacTime?: string;
    leaderName: string;
    participants: string;
    awakeOrSleep?: "awake" | "sleep" | "";
  }) {
    const session = await this.requireSession();
    if (!canCompleteMonthly(session.roleKey)) {
      throw new Error("You cannot record emergency drills.");
    }
    const { data: drillRow, error } = await this.client
      .from("emergency_drills")
      .select("*")
      .eq("id", input.id)
      .single();
    throwIf(error, "Drill not found.");
    const drill = mapEmergencyDrill(drillRow!);
    if (drill.agencyId !== session.agencyId) throw new Error("Drill not found.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== drill.siteId) {
      throw new Error("House managers record drills at their own site.");
    }
    if (!input.date || !input.time || !input.leaderName.trim() || !input.participants.trim()) {
      throw new Error("Enter the date, time, drill leader, and participants.");
    }
    const { data: clash } = await this.client
      .from("emergency_drills")
      .select("id, drill_type, date")
      .eq("site_id", drill.siteId)
      .eq("date", input.date)
      .neq("id", input.id)
      .limit(1)
      .maybeSingle();
    if (clash) {
      throw new Error(
        drillDateConflictMessage({
          drillType: clash.drill_type as DrillType,
          date: clash.date as string | null,
        }),
      );
    }
    const { error: updateError } = await this.client
      .from("emergency_drills")
      .update({
        date: input.date,
        time: input.time,
        evac_time: input.evacTime?.trim() || null,
        leader_name: input.leaderName.trim(),
        participants: input.participants.trim(),
        awake_or_sleep: input.awakeOrSleep ?? "",
      })
      .eq("id", input.id);
    throwIf(updateError, "Could not save that drill.");
    const site = await this.siteRecord(drill.siteId);
    await this.audit(
      session,
      "drill.recorded",
      `${drill.drillType} drill recorded at ${site?.name ?? "site"} · ${drill.monthKey}`,
      "emergency_drill",
      drill.id,
    );
  }

  async recordHomeSafety(input: { id: string; lines: SafetyLine[] }) {
    const session = await this.requireSession();
    if (!canCompleteMonthly(session.roleKey)) {
      throw new Error("Only a PM, nurse, or house manager can record safety checks.");
    }
    const { data: report, error } = await this.client
      .from("home_safety_reports")
      .select("id, agency_id, site_id, month_key")
      .eq("id", input.id)
      .single();
    throwIf(error, "Safety report not found.");
    if (report!.agency_id !== session.agencyId) throw new Error("Safety report not found.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== report!.site_id) {
      throw new Error("House managers record safety at their own site.");
    }
    const { error: updateError } = await this.client
      .from("home_safety_reports")
      .update({ lines: input.lines })
      .eq("id", input.id);
    throwIf(updateError, "Could not save that safety check.");
    const site = await this.siteRecord(report!.site_id as string);
    await this.audit(
      session,
      "safety.recorded",
      `Home safety report updated for ${site?.name ?? "site"} · ${report!.month_key as string}`,
      "home_safety",
      input.id,
    );
  }

  async downloadMonthlyCheck(input: {
    kind: "equipment" | "drills" | "safety";
    id: string;
    monthKey: string;
  }): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const logoDataUrl = await this.hostedLogoDataUrl(session.agencyId);
    if (input.kind === "equipment") {
      const person = await this.individualRecord(input.id);
      if (!person || person.agencyId !== session.agencyId) throw new Error("Individual not found.");
      const { data: equipmentRows } = await this.client
        .from("adaptive_equipment")
        .select("*")
        .eq("individual_id", person.id);
      const { data: logRows } = await this.client
        .from("equipment_month_logs")
        .select("*")
        .eq("month_key", input.monthKey);
      const collections = {
        adaptiveEquipment: (equipmentRows ?? []).map(mapAdaptiveEquipment),
        equipmentMonthLogs: (logRows ?? []).map(mapEquipmentMonthLog),
        emergencyDrills: [],
        homeSafetyReports: [],
      };
      const view = equipmentViewForPerson(collections, person.id, input.monthKey, todayIso());
      if (!view.items.length) throw new Error("This person has no adaptive equipment on file.");
      if (!view.complete) {
        throw new Error("Check every piece of equipment before downloading this month.");
      }
      const profile = await this.individualProfile(person);
      const pdf = buildEquipmentMonthPdf({
        agencyName: session.agencyName,
        individualName: person.fullName,
        dmhId: profile.dmhId,
        monthKey: input.monthKey,
        items: view.items,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl,
      });
      return { blob: pdf.output("blob"), name: equipmentFileName(person.fullName, input.monthKey) };
    }
    const site = await this.siteRecord(input.id);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    if (input.kind === "drills") {
      const { data: drillRows } = await this.client
        .from("emergency_drills")
        .select("*")
        .eq("site_id", site.id)
        .eq("month_key", input.monthKey);
      const drills = (drillRows ?? [])
        .map(mapEmergencyDrill)
        .sort((a, b) => a.drillType.localeCompare(b.drillType));
      if (!drills.length || !drills.every(drillComplete)) {
        throw new Error("Finish every required drill before downloading this month.");
      }
      const pdf = buildDrillsMonthPdf({
        agencyName: session.agencyName,
        siteName: site.name,
        monthKey: input.monthKey,
        drills,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl,
        siteLocation: await this.siteLocationParts(site.id),
      });
      return { blob: pdf.output("blob"), name: drillsFileName(site.name, input.monthKey) };
    }
    const { data: reportRow } = await this.client
      .from("home_safety_reports")
      .select("*")
      .eq("site_id", site.id)
      .eq("month_key", input.monthKey)
      .maybeSingle();
    const report = reportRow ? mapHomeSafetyReport(reportRow) : undefined;
    if (!report || !safetyComplete(report)) {
      throw new Error("Finish every safety line before downloading this month.");
    }
    const pdf = buildSafetyMonthPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      monthKey: input.monthKey,
      report,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl,
      siteLocation: await this.siteLocationParts(site.id),
    });
    return { blob: pdf.output("blob"), name: safetyFileName(site.name, input.monthKey) };
  }

  // Issue #94: printable/downloads for the rebuilt Checklists tab. No new
  // records are written — these only render existing data.
  async downloadDrillSchedule(input: {
    siteId: string;
    year: number;
    /** When set, the export is scoped to this 1-12 month. */
    month?: number | null;
  }): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const site = await this.siteRecord(input.siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    const { data: drillRows, error } = await this.client
      .from("emergency_drills")
      .select("*")
      .eq("site_id", site.id);
    throwIf(error, "Could not load drills.");
    const records = (drillRows ?? []).map(mapEmergencyDrill);
    const allMonths = drillScheduleYearSummary(input.year, records);
    const months = input.month
      ? allMonths.filter((m) => m.month.month === input.month)
      : allMonths;
    const scopeLabel = drillExportScopeLabel(input.year, input.month ?? "all");
    const pdf = buildDrillSchedulePdf({
      agencyName: session.agencyName,
      siteName: site.name,
      year: input.year,
      months,
      scopeLabel,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      siteLocation: await this.siteLocationParts(site.id),
    });
    return {
      blob: pdf.output("blob"),
      name: drillScheduleFileName(site.name, input.year, input.month ?? null),
    };
  }

  private async checklistsForDownload(
    session: SessionUser,
    siteId: string,
    monthKey: string | null,
  ): Promise<HmWeeklyChecklist[]> {
    let query = this.client
      .from("hm_weekly_checklists")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId);
    if (!this.checklistCanOversee(session)) {
      query = query.eq("assigned_to_user_id", session.userId);
    }
    query = query.order("week_of", { ascending: false });
    const { data, error } = await query;
    throwIf(error, "Could not load checklists.");
    return (data ?? [])
      .map((r) => this.mapChecklistRow(r as Record<string, unknown>))
      .filter((c) => !monthKey || c.weekOf.slice(0, 7) === monthKey);
  }

  async downloadHmChecklists(input: {
    siteId: string;
    monthKey: string | null;
  }): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const site = await this.siteRecord(input.siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    const checklists = await this.checklistsForDownload(session, site.id, input.monthKey);
    const scopeLabel = input.monthKey ? monthLabel(input.monthKey) : "All months";
    const pdf = buildHmChecklistsPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      scopeLabel,
      checklists,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      siteLocation: await this.siteLocationParts(site.id),
    });
    return { blob: pdf.output("blob"), name: hmChecklistsFileName(site.name, scopeLabel) };
  }

  async downloadServiceLogs(input: {
    siteId: string;
    monthKey: string | null;
  }): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const site = await this.siteRecord(input.siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    const checklists = await this.checklistsForDownload(session, site.id, input.monthKey);
    const logs = checklists
      .flatMap((c) => c.serviceLogs.map((log) => ({ ...log, weekOf: c.weekOf })))
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    const scopeLabel = input.monthKey ? monthLabel(input.monthKey) : "All months";
    const pdf = buildServiceLogsPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      scopeLabel,
      logs,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      siteLocation: await this.siteLocationParts(site.id),
    });
    return { blob: pdf.output("blob"), name: serviceLogsFileName(site.name, scopeLabel) };
  }
  // ---- Site reviews / branding ----

  async phoneClockAllowed() {
    const session = await this.requireSession();
    const { data, error } = await this.client.rpc("phone_clock_allowed", {
      p_agency_id: session.agencyId,
    });
    throwIf(error, "Could not check phone clock-in.");
    return data !== false;
  }

  async listHousePhoneClock(): Promise<HousePhoneClock[]> {
    const session = await this.requireSession();
    if (!seesHousePhoneClock(session)) return [];
    const { data, error } = await this.client.rpc("list_site_phone_clock", {
      p_agency_id: session.agencyId,
    });
    throwIf(error, "Could not load the homes.");
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      siteId: row.id as string,
      name: row.name as string,
      enabled: row.phone_clock_enabled !== false,
      canChange: canChangeHousePhoneClock(session, row.id as string),
    }));
  }

  async setHousePhoneClock(siteId: string, enabled: boolean) {
    const session = await this.requireSession();
    if (!canChangeHousePhoneClock(session, siteId)) {
      throw new Error(PHONE_CLOCK_REFUSED_MESSAGE);
    }
    // The database checks timeclock.manage_remote_punch again (role default
    // or per-person grant) and writes the audit row.
    const { error } = await this.client.rpc("set_site_phone_clock", {
      p_site_id: siteId,
      p_enabled: enabled,
    });
    throwIf(error, "Could not change phone clock-in.");
  }

  async clockLocationRequirement(): Promise<ClockLocationRequirement> {
    const session = await this.requireSession();
    const { data, error } = await this.client.rpc("clock_location_required", {
      p_agency_id: session.agencyId,
    });
    // Until the migration is applied there is no lock, so nobody is asked.
    if (error && isMissingRpc(error)) return { required: false, houses: [] };
    throwIf(error, "Could not check GPS clock-in.");
    // The database decides the punch itself (hr_punches_b_geofence), so the
    // house list stays on the server.
    return { required: data === true, houses: [] };
  }

  async listHouseGpsPins(): Promise<HouseGpsPin[]> {
    const session = await this.requireSession();
    if (!seesHousePhoneClock(session)) return [];
    const { data, error } = await this.client.rpc("list_site_gps_pins", {
      p_agency_id: session.agencyId,
    });
    throwIf(error, "Could not load the house pins.");
    return ((data ?? []) as Record<string, unknown>[]).map((row) => mapHouseGpsPin(row, session));
  }

  async setHouseGpsPin(siteId: string, input: HouseGpsPinInput) {
    const session = await this.requireSession();
    if (!canChangeHousePhoneClock(session, siteId)) throw new Error(GEOFENCE_PIN_REFUSED_MESSAGE);
    validateHousePin(input);
    // The database checks timeclock.manage_remote_punch again and writes the
    // audit row (site.gps_pin_changed).
    const { error } = await this.client.rpc("set_site_gps_pin", {
      p_site_id: siteId,
      p_latitude: input.latitude,
      p_longitude: input.longitude,
      p_radius_m: input.radiusM,
      p_gps_required: input.gpsRequired,
      p_source: input.source,
    });
    if (error && (error as { code?: string }).code === "P0001") throw new Error(error.message);
    throwIf(error, "Could not save the house pin.");
  }

  async geocodeHouseAddress(addressLine: string): Promise<GeocodeMatch | null> {
    await this.requireSession();
    const address = addressLine.trim();
    if (!address) return null;
    const result = await invokeEdgeFunction<{ match?: GeocodeMatch | null }>(this.client, "geocode-address", {
      address,
    });
    return result?.match ?? null;
  }

  async saveSiteFacts(siteId: string, facts: Partial<SiteFacts>) {
    const session = await this.requireSession();
    if (!canEditSiteReview(session.roleKey)) {
      throw new Error("Only a PM, house manager, or administrator can update site-review facts.");
    }
    const site = await this.siteRecord(siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== site.id) {
      throw new Error("House managers can update their own site.");
    }
    const current = await this.siteFacts(site.id);
    const merged = normalizeSiteFacts({ ...current, ...facts });
    const { error } = await this.client.from("site_facts").upsert(
      { site_id: site.id, agency_id: session.agencyId, facts: merged },
      { onConflict: "site_id" },
    );
    throwIf(error, "Could not save the site facts.");
    await this.audit(session, "site.facts_updated", `Site facts updated for ${site.name}`, "site", site.id);
  }

  async saveSiteReview(input: Parameters<ComplyraApi["saveSiteReview"]>[0]) {
    const session = await this.requireSession();
    if (!canEditSiteReview(session.roleKey)) {
      throw new Error("Only a PM, house manager, or administrator can mark site-review checks.");
    }
    const { data: reviewRow, error } = await this.client
      .from("site_reviews")
      .select("*")
      .eq("id", input.id)
      .single();
    throwIf(error, "Site review not found.");
    if (reviewRow!.agency_id !== session.agencyId) throw new Error("Site review not found.");
    const site = await this.siteRecord(reviewRow!.site_id as string);
    if (!site) throw new Error("Site not found.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== site.id) {
      throw new Error("House managers can update their own site.");
    }
    const review = mapSiteReview(reviewRow!);
    const normalized = normalizeSiteReview({
      ...review,
      lines: input.lines.map((line) => ({ id: line.id, status: line.status, comment: line.comment })),
    });
    const { error: updateError } = await this.client
      .from("site_reviews")
      .update({
        reviewer_name: input.reviewerName.trim(),
        support_coordinator: input.supportCoordinator.trim(),
        reviewed_on: input.reviewedOn || null,
        provider_owned_controlled: input.providerOwnedControlled,
        heightened_scrutiny: input.heightenedScrutiny,
        meets_individual_needs: input.meetsIndividualNeeds,
        part2_verified: input.part2Verified,
        lines: normalized.lines,
      })
      .eq("id", review.id);
    throwIf(updateError, "Could not save the site review.");
    await this.audit(session, "site_review.saved", `Site review saved for ${site.name}`, "site_review", review.id);
  }

  async downloadSiteReviewPdf(siteId: string): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const site = await this.siteRecord(siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    const { data: reviewRow } = await this.client
      .from("site_reviews")
      .select("*")
      .eq("site_id", site.id)
      .maybeSingle();
    if (!reviewRow) throw new Error("Site review not found.");
    const facts = await this.siteFacts(site.id);
    const { data: personRows } = await this.client
      .from("individuals")
      .select("id, full_name")
      .eq("site_id", site.id)
      // T456: discharged people hold no place at the house.
      .eq("status", "active");
    const { data: safetyRow } = await this.client
      .from("home_safety_reports")
      .select("*")
      .eq("site_id", site.id)
      .eq("month_key", monthKeyFrom(todayIso()))
      .maybeSingle();
    const safety = safetyRow ? mapHomeSafetyReport(safetyRow) : undefined;
    const pdf = buildSiteReviewPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      address: site.address,
      facts,
      residents: (personRows ?? []).map((row) => String(row.full_name)),
      review: normalizeSiteReview(applyWellWaterDefault(mapSiteReview(reviewRow), facts)),
      monthlySafetyOnFile: monthlySafetyOnFile(safety),
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      stateCode: await this.agencyState(session.agencyId),
    });
    return { blob: pdf.output("blob"), name: siteReviewFileName(site.name) };
  }

  async downloadPreSurveyPdf(siteId: string): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const site = await this.siteRecord(siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Site not found.");
    const facts = await this.siteFacts(site.id);
    const today = todayIso();
    const { data: personRows } = await this.client
      .from("individuals")
      .select("*")
      .eq("site_id", site.id)
      // T456: discharged people hold no place at the house.
      .eq("status", "active");
    const { data: equipmentRows } = await this.client
      .from("adaptive_equipment")
      .select("*")
      .eq("active", true);
    const { data: obligationRows } = await this.client.from("obligations").select("*");
    const { data: profileRows } = await this.client
      .from("individual_profiles")
      .select("individual_id, profile");
    const rows = (personRows ?? []).map((row) => {
      const person = mapIndividual(row);
      const profileRow = (profileRows ?? []).find((entry) => entry.individual_id === person.id);
      const profile = normalizeProfile(person, profileFromRow(person, profileRow ?? null));
      return buildPreSurveyRow({
        person: { fullName: person.fullName, dateOfBirth: person.dateOfBirth },
        profile,
        today,
        equipment: (equipmentRows ?? [])
          .filter((entry) => entry.individual_id === person.id)
          .map(mapAdaptiveEquipment),
        obligations: (obligationRows ?? [])
          .filter((entry) => entry.individual_id === person.id)
          .map(mapObligation),
      });
    });
    const pdf = buildPreSurveyPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      address: site.address,
      facts,
      rows,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      stateCode: await this.agencyState(session.agencyId),
    });
    return { blob: pdf.output("blob"), name: preSurveyFileName(site.name) };
  }

  async uploadAgencyLogo(file: File) {
    const session = await this.requireSession();
    if (!canManageAgencyLogo(session.roleKey)) {
      throw new Error("Only a PM or administrator can change the agency logo.");
    }
    validateLogoFile(file);
    const extension = file.type === "image/jpeg" ? "jpg" : "png";
    const path = `agency/${session.agencyId}/logo.${extension}`;
    const { error: uploadError } = await this.changing(["logo"], this.client.storage
      .from(ASSETS_BUCKET)
      .upload(path, file, { contentType: file.type, upsert: true }));
    throwIf(uploadError, "Could not upload the logo.");
    const { error: brandError } = await this.changing(["branding", "logo"], this.client.from("agency_branding").upsert(
      { agency_id: session.agencyId, logo_path: path },
      { onConflict: "agency_id" },
    ));
    throwIf(brandError, "Logo uploaded, but the agency record could not be updated.");
    await this.audit(
      session,
      "agency.logo_updated",
      `Logo uploaded for ${session.agencyName}`,
      "agency",
      session.agencyId,
    );
  }

  /** Current photos as short-lived links. Without them the app shows initials. */
  private async currentPhotos(agencyId: string) {
    const found = new Map<string, { url: string; takenOn: string }>();
    const { data: rows, error } = await this.client
      .from("individual_photos")
      .select("individual_id, storage_path, taken_on")
      .eq("agency_id", agencyId)
      .is("ended_at", null);
    if (error || !rows?.length) return found;
    const urlByPath = await this.reference.photoLinksFor(agencyId).read(
      rows.map((row) => row.storage_path as string),
      async (paths) => {
        const { data: links } = await this.client.storage.from(PHOTOS_BUCKET).createSignedUrls(paths, PHOTO_LINK_SECONDS);
        return new Map((links ?? []).flatMap((link) => (link.path && link.signedUrl ? [[link.path, link.signedUrl]] : [])));
      },
    );
    for (const row of rows) {
      const url = urlByPath.get(row.storage_path as string);
      if (url) found.set(row.individual_id as string, { url, takenOn: row.taken_on as string });
    }
    return found;
  }

  async listIndividualPhotos(individualId: string): Promise<IndividualPhoto[]> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("individual_photos")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load the photo record.");
    return (data ?? []).map((row) => ({
      id: row.id as string,
      agencyId: row.agency_id as string,
      individualId: row.individual_id as string,
      storagePath: row.storage_path as string,
      takenOn: row.taken_on as string,
      uploadedByName: row.uploaded_by_name as string,
      createdAt: row.created_at as string,
      endedAt: row.ended_at as string | null,
      endedByName: row.ended_by_name as string | null,
      endReason: row.end_reason as string | null,
    }));
  }

  async addIndividualPhoto(individualId: string, photo: Blob, takenOn: string) {
    const session = await this.requireSession();
    assertCalendarDate(takenOn, "Enter the date the photo was taken.");
    const id = crypto.randomUUID();
    const { error: uploadError } = await this.client.storage
      .from(PHOTOS_BUCKET)
      .upload(`${session.agencyId}/${individualId}/${id}.jpg`, photo, { contentType: "image/jpeg" });
    throwIf(uploadError, "Could not upload the photo.");
    const { error } = await this.client.rpc("add_individual_photo", {
      p_photo_id: id,
      p_individual_id: individualId,
      p_taken_on: takenOn,
    });
    throwIf(error, "Could not save the photo.");
  }

  async removeIndividualPhoto(photoId: string, reason: string) {
    await this.requireSession();
    const { error } = await this.client.rpc("remove_individual_photo", {
      p_photo_id: photoId,
      p_reason: reason,
    });
    throwIf(error, "Could not remove the photo.");
  }

  async removeAgencyLogo() {
    const session = await this.requireSession();
    if (!canManageAgencyLogo(session.roleKey)) {
      throw new Error("Only a PM or administrator can change the agency logo.");
    }
    const { data: branding } = await this.client
      .from("agency_branding")
      .select("logo_path")
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    const path = branding?.logo_path as string | null;
    if (path) {
      await this.changing(["logo"], this.client.storage.from(ASSETS_BUCKET).remove([path]));
    }
    const { error } = await this.changing(["branding", "logo"], this.client.from("agency_branding").upsert(
      { agency_id: session.agencyId, logo_path: null },
      { onConflict: "agency_id" },
    ));
    throwIf(error, "Could not remove the logo.");
    await this.audit(
      session,
      "agency.logo_removed",
      `Logo removed for ${session.agencyName}`,
      "agency",
      session.agencyId,
    );
  }

  // ---- Site / individual creation ----

  async createSite(input: {
    name: string;
    address: string;
    programName: string;
    managerUserId?: string | null;
  }): Promise<{ id: string }> {
    const session = await this.requireSession();
    this.requirePermission(session, "sites.create");
    const name = input.name.trim();
    const address = input.address.trim();
    const programName = input.programName.trim();
    if (!name || !address || !programName) {
      throw new Error("Name the site, its address, and the program.");
    }
    const { data: existingSites } = await this.client
      .from("sites")
      .select("id, name")
      .eq("agency_id", session.agencyId);
    if ((existingSites ?? []).some((row) => String(row.name).toLowerCase() === name.toLowerCase())) {
      throw new Error("A site with that name already exists.");
    }
    const { data: programs } = await this.client
      .from("programs")
      .select("id, name")
      .eq("agency_id", session.agencyId);
    const programMatch = (programs ?? []).find(
      (row) => String(row.name).toLowerCase() === programName.toLowerCase(),
    );
    let programId: string;
    if (programMatch) {
      programId = programMatch.id as string;
    } else {
      const { data: created, error: programError } = await this.changing(["programs"], this.client
        .from("programs")
        .insert({ agency_id: session.agencyId, name: programName })
        .select("id")
        .single());
      throwIf(programError, "Could not create the program.");
      programId = created!.id as string;
    }
    const { data: site, error: siteError } = await this.client
      .from("sites")
      .insert({ agency_id: session.agencyId, program_id: programId, name, address })
      .select("id")
      .single();
    throwIf(siteError, "Could not create the site.");
    const siteId = site!.id as string;
    await this.client.from("site_facts").upsert(
      {
        site_id: siteId,
        agency_id: session.agencyId,
        facts: normalizeSiteFacts({ contactName: session.fullName }),
      },
      { onConflict: "site_id", ignoreDuplicates: true },
    );
    const blank = blankSiteReview({ agencyId: session.agencyId, siteId });
    await this.client.from("site_reviews").upsert(
      {
        id: blank.id,
        agency_id: blank.agencyId,
        site_id: blank.siteId,
        reviewer_name: blank.reviewerName,
        support_coordinator: blank.supportCoordinator,
        reviewed_on: null,
        provider_owned_controlled: null,
        heightened_scrutiny: null,
        meets_individual_needs: null,
        part2_verified: false,
        lines: blank.lines,
      },
      { onConflict: "site_id", ignoreDuplicates: true },
    );
    const monthKey = monthKeyFrom(todayIso());
    await this.client.from("emergency_drills").upsert(
      drillsForMonth(monthKey).map((drillType) => ({
        agency_id: session.agencyId,
        site_id: siteId,
        month_key: monthKey,
        drill_type: drillType,
        date: null,
        time: null,
        evac_time: null,
        leader_name: null,
        participants: "",
        awake_or_sleep: "",
      })),
      { onConflict: "site_id,month_key,drill_type", ignoreDuplicates: true },
    );
    await this.client.from("home_safety_reports").upsert(
      {
        agency_id: session.agencyId,
        site_id: siteId,
        month_key: monthKey,
        lines: blankSafetyLines(),
      },
      { onConflict: "site_id,month_key", ignoreDuplicates: true },
    );
    if (input.managerUserId) {
      await this.client
        .from("memberships")
        .update({ site_id: siteId })
        .eq("agency_id", session.agencyId)
        .eq("user_id", input.managerUserId);
      // The new manager may be the signed-in person: their home changed.
      this.forgetSession();
    }
    await this.audit(session, "site.created", `${name} added to ${programName}`, "site", siteId);
    return { id: siteId };
  }

  async createIndividual(input: {
    fullName: string;
    dateOfBirth: string;
    siteId: string;
    goesBy?: string;
    dmhId?: string;
    file?: File;
    pageCount?: number;
    effectiveOn?: string;
    enrolledOn?: string;
    intakeDraftId?: string;
    intakeDraftUpdatedAt?: string;
    admission?: Partial<AdmissionDetails>;
    duplicateConfirmation?: string;
  }): Promise<{ id: string; name: string }> {
    const session = await this.requireSession();
    // D62: the live Individual is created by an intake.activate holder only.
    // UI-side mirror; the restrictive individuals INSERT policy and the
    // draft-activation trigger (20261218180000) are the enforcement.
    if (!hasPermission(session, "intake.activate")) {
      throw new Error("You do not have permission to activate an Individual.");
    }
    if (input.file) {
      this.requirePermission(session, "documents.upload");
      assertChartPdf(input.file);
    }
    // T523: plain spaces (the individuals_clean_full_name trigger does the same).
    const fullName = cleanPersonName(input.fullName);
    if (!fullName) throw new Error("Enter the individual’s legal name.");
    assertCalendarDate(input.dateOfBirth, "Enter a valid date of birth.");
    if (input.dateOfBirth > todayIso()) throw new Error("Date of birth cannot be in the future.");
    const site = await this.siteRecord(input.siteId);
    if (!site || site.agencyId !== session.agencyId) throw new Error("Choose a program site.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== site.id) {
      throw new Error("House managers can add individuals to their own site.");
    }
    // T503: the TRUE count at the site (site_individual_count), not the
    // RLS-filtered rows this caller happens to read.
    assertSiteHasCapacity({
      siteName: site.name,
      agencyCode: session.agencyCode,
      currentCount: await this.siteIndividualCount(site.id),
    });
    // Admission upgrade: a possible duplicate (same name + date of birth, or
    // same DMH ID) needs an explicit "different person" reason. UI-side
    // mirror; the individuals_admission_duplicate_guard trigger enforces it.
    const duplicateReason = input.duplicateConfirmation?.trim() ?? "";
    if (!duplicateReason) {
      const matches = await this.checkIndividualDuplicates({
        fullName,
        dateOfBirth: input.dateOfBirth,
        dmhId: input.dmhId,
        excludeDraftId: input.intakeDraftId ?? null,
      });
      if (matches.length > 0) throw new PossibleDuplicateError(matches);
    } else if (duplicateReason.length < DUPLICATE_REASON_MIN) {
      throw new Error("Say how you know this is a different person (at least 5 characters).");
    }
    const enrolledOn = input.enrolledOn?.trim() || todayIso();
    assertCalendarDate(enrolledOn, "Enter a valid enrollment date.");
    const baseRow = {
      agency_id: session.agencyId,
      site_id: site.id,
      full_name: fullName,
      date_of_birth: input.dateOfBirth,
      // D62: the activation trigger locks this draft, refuses a used or
      // foreign one, marks it activated and logs it — in this insert.
      // intake_draft_updated_at is the version the form showed; the trigger
      // refuses a stale one (passed through as the exact server string).
      ...(input.intakeDraftId
        ? {
            intake_draft_id: input.intakeDraftId,
            intake_draft_updated_at: input.intakeDraftUpdatedAt ?? null,
          }
        : {}),
    };
    // Admission upgrade: the duplicate gate reads these (sent only when set).
    const gateColumns = {
      ...(input.dmhId?.trim() ? { admission_dmh_id: input.dmhId.trim() } : {}),
      ...(duplicateReason ? { duplicate_confirmed_reason: duplicateReason } : {}),
    };
    let { data: person, error: personError } = await this.client
      .from("individuals")
      .insert({ ...baseRow, ...gateColumns })
      .select("*")
      .single();
    // Before 20261219120000 is applied the gate columns do not exist yet
    // (PostgREST PGRST204). The admission still goes through; there is no
    // gate to read them until the migration lands.
    if (personError && Object.keys(gateColumns).length > 0 && isMissingColumn(personError)) {
      ({ data: person, error: personError } = await this.client
        .from("individuals")
        .insert(baseRow)
        .select("*")
        .single());
    }
    if (personError && isPossibleDuplicateMessage(personError.message ?? "")) {
      throw new PossibleDuplicateError(
        await this.checkIndividualDuplicates({
          fullName,
          dateOfBirth: input.dateOfBirth,
          dmhId: input.dmhId,
          excludeDraftId: input.intakeDraftId ?? null,
        }).catch(() => []),
      );
    }
    throwIf(personError, "Could not add that individual.");
    const record = mapIndividual(person!);
    const { error: profileError } = await this.client.from("individual_profiles").upsert(
      {
        agency_id: session.agencyId,
        individual_id: record.id,
        // Admission details captured once at intake land in the profile the
        // cover page, contacts, consents and MAR already read.
        profile: profileWithAdmission(
          {
            ...emptyProfile(record),
            goesBy: input.goesBy?.trim() || fullName.split(" ")[0] || fullName,
            dmhId: input.dmhId?.trim() || "",
            enrolledOn,
          },
          input.admission,
        ),
      },
      { onConflict: "individual_id" },
    );
    throwIf(profileError, "Individual added, but the cover page could not be created.");
    await this.ensureClinicalRenewals(session, record.id, enrolledOn);
    await this.ensureTrainingChecklists(session, record.id);
    await this.audit(session, "individual.created", `${fullName} added at ${site.name}`, "individual", record.id);
    if (input.file) {
      try {
        await this.uploadDocument({
          individualId: record.id,
          file: input.file,
          title: `${fullName} · PCSP`,
          kind: "pcsp",
          pageCount: input.pageCount || 1,
          effectiveOn: input.effectiveOn || centralTodayIso(),
          requirementTitle: `Acknowledge PCSP for ${fullName}`,
          category: "PCSP acknowledgments",
          ownerUserId: session.userId,
          dueOn: input.effectiveOn || centralTodayIso(),
          frequency: "On plan update",
          sourcePage: 1,
        });
      } catch (error) {
        throw new Error(
          `Individual added, but PCSP filing did not finish. Check the chart, then use “File for an existing Individual” in Intake if the PCSP is missing. ${(error as Error).message}`,
          { cause: error },
        );
      }
    }
    return { id: record.id, name: fullName };
  }

  // ===== Admission upgrade (20261219120000).
  async checkIndividualDuplicates(input: {
    fullName: string;
    dateOfBirth: string;
    dmhId?: string;
    excludeDraftId?: string | null;
  }): Promise<DuplicateMatch[]> {
    await this.requireSession();
    if (!input.fullName.trim() && !input.dmhId?.trim()) return [];
    const identity = {
      p_full_name: input.fullName.trim(),
      p_date_of_birth: input.dateOfBirth || null,
      p_dmh_id: input.dmhId?.trim() || null,
    };
    // T565: live Individuals AND other open intake drafts
    // (check_intake_duplicates, 20261221120000). Before that migration is
    // applied, fall back to the live-Individual check.
    let { data, error } = await this.client.rpc("check_intake_duplicates", {
      ...identity,
      p_exclude_draft_id: input.excludeDraftId ?? null,
    });
    if (error && isMissingRpc(error)) {
      ({ data, error } = await this.client.rpc("check_individual_duplicates", identity));
    }
    // Before the migration is applied the RPC does not exist; the insert
    // trigger (once applied) is the enforcement either way.
    if (error && isMissingRpc(error)) return [];
    throwIf(error, "Could not check for duplicate Individuals.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapDuplicateMatch);
  }

  async siteIndividualCount(siteId: string): Promise<number> {
    const session = await this.requireSession();
    const { data, error } = await this.client.rpc("site_individual_count", { p_site_id: siteId });
    if (error && isMissingRpc(error)) {
      // Pre-migration fallback: the caller's readable rows (the old count).
      const { count, error: countError } = await this.client
        .from("individuals")
        .select("id", { count: "exact", head: true })
        .eq("agency_id", session.agencyId)
        .eq("site_id", siteId)
        // T533: a discharged person holds no place at the house.
        .eq("status", "active");
      throwIf(countError, "Could not check this site’s Individual limit.");
      return count ?? 0;
    }
    throwIf(error, "Could not check this site’s Individual limit.");
    return Number(data ?? 0);
  }

  // ===== D62: Intake drafts — the RPCs are the only door to
  // public.intake_drafts (no table privileges for clients).
  async listIntakeDrafts(): Promise<IntakeDraft[]> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("list_intake_drafts");
    throwIf(error, "Could not load intake drafts.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapIntakeDraft);
  }

  async saveIntakeDraft(input: {
    id?: string | null;
    fields: Partial<IntakeDraftFields>;
    expectedUpdatedAt?: string | null;
    duplicateConfirmation?: string;
  }): Promise<IntakeDraft> {
    const session = await this.requireSession();
    this.requirePermission(session, "intake.save_draft");
    const fields = normalizeIntakeDraftFields(input.fields as Record<string, unknown>);
    // T522: save_intake_draft (20261219150000) runs the duplicate gate; the
    // reason is sent only when given, so a save still works against a
    // database where that migration is not applied yet.
    const duplicateReason = input.duplicateConfirmation?.trim() ?? "";
    if (duplicateReason && duplicateReason.length < DUPLICATE_REASON_MIN) {
      throw new Error("Say how you know this is a different person (at least 5 characters).");
    }
    const args = {
      p_draft_id: input.id ?? null,
      p_fields: fields,
      p_expected_updated_at: input.id ? input.expectedUpdatedAt ?? null : null,
    };
    let { data, error } = await this.client.rpc(
      "save_intake_draft",
      duplicateReason ? { ...args, p_duplicate_confirmation: duplicateReason } : args,
    );
    if (error && duplicateReason && isMissingRpc(error)) {
      // Pre-migration database: no server gate to confirm against yet.
      ({ data, error } = await this.client.rpc("save_intake_draft", args));
    }
    if (error && isPossibleDuplicateMessage(error.message ?? "")) {
      throw new PossibleDuplicateError(
        intakeDuplicateCheckable(fields)
          ? await this.checkIndividualDuplicates({
              fullName: fields.fullName,
              dateOfBirth: fields.dateOfBirth,
              dmhId: fields.dmhId,
              excludeDraftId: input.id ?? null,
            }).catch(() => [])
          : [],
      );
    }
    throwIf(error, "Could not save the intake draft.");
    return mapIntakeDraft((data ?? {}) as Record<string, unknown>);
  }

  async discardIntakeDraft(id: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePermission(session, "intake.save_draft");
    const { error } = await this.client.rpc("discard_intake_draft", { p_draft_id: id });
    throwIf(error, "Could not discard the intake draft.");
  }

  /**
   * T455: the "Move to another house" preview. UI-side permission mirror;
   * public.preview_individual_transfer is the enforcement of record.
   */
  async previewIndividualTransfer(individualId: string): Promise<TransferPreview> {
    const session = await this.requireSession();
    if (!canTransferIndividual(session)) {
      throw new Error("You don't have permission to move people between houses.");
    }
    const { data, error } = await this.client.rpc("preview_individual_transfer", {
      p_individual_id: individualId,
    });
    throwIf(error, "Could not load the houses this person can move to.");
    return mapTransferPreview((data ?? {}) as Record<string, unknown>);
  }

  /**
   * T455: move an Individual to another house — one database transaction
   * (public.transfer_individual): capacity under a lock, reason required,
   * records re-stamped, Activity entry. The database's plain refusal (house
   * full, no permission, reason too short) is passed through as written.
   */
  async transferIndividual(input: TransferInput): Promise<TransferResult> {
    const session = await this.requireSession();
    if (!canTransferIndividual(session)) {
      throw new Error("You don't have permission to move people between houses.");
    }
    const reasonProblem = transferReasonProblem(input.reason);
    if (reasonProblem) throw new Error(reasonProblem);
    const { data, error } = await this.changing(["requirements"], this.client.rpc("transfer_individual", {
      p_individual_id: input.individualId,
      p_to_site_id: input.toSiteId,
      p_reason: cleanTransferReason(input.reason),
    }));
    throwIf(error, "Could not move this person.");
    return mapTransferResult((data ?? {}) as Record<string, unknown>);
  }

  /**
   * T456: the "Discharge" preview. UI-side permission mirror;
   * public.preview_individual_discharge is the enforcement of record.
   */
  async previewIndividualDischarge(individualId: string): Promise<DischargePreview> {
    const session = await this.requireSession();
    if (!canDischargeIndividual(session)) {
      throw new Error("You don't have permission to discharge or re-admit people.");
    }
    const { data, error } = await this.client.rpc("preview_individual_discharge", {
      p_individual_id: individualId,
    });
    throwIf(error, "Could not load what a discharge would close.");
    return mapDischargePreview((data ?? {}) as Record<string, unknown>);
  }

  /**
   * T456: discharge in one database transaction (public.discharge_individual).
   * The database's plain refusal is passed through as written.
   */
  async dischargeIndividual(input: DischargeInput): Promise<DischargeResult> {
    const session = await this.requireSession();
    if (!canDischargeIndividual(session)) {
      throw new Error("You don't have permission to discharge or re-admit people.");
    }
    const problem = dischargeReasonProblem(input.reasonKey, input.note);
    if (problem) throw new Error(problem);
    const { data, error } = await this.changing(["requirements"], this.client.rpc("discharge_individual", {
      p_individual_id: input.individualId,
      p_reason_key: input.reasonKey,
      p_note: cleanDischargeNote(input.note),
    }));
    throwIf(error, "Could not discharge this person.");
    return mapDischargeResult((data ?? {}) as Record<string, unknown>);
  }

  async previewIndividualReadmission(individualId: string): Promise<ReadmitPreview> {
    const session = await this.requireSession();
    if (!canDischargeIndividual(session)) {
      throw new Error("You don't have permission to discharge or re-admit people.");
    }
    const { data, error } = await this.client.rpc("preview_individual_readmission", {
      p_individual_id: individualId,
    });
    throwIf(error, "Could not load the houses this person can come back to.");
    return mapReadmitPreview((data ?? {}) as Record<string, unknown>);
  }

  /** T456: re-admit to a house with room (public.readmit_individual). */
  async readmitIndividual(input: ReadmitInput): Promise<ReadmitResult> {
    const session = await this.requireSession();
    if (!canDischargeIndividual(session)) {
      throw new Error("You don't have permission to discharge or re-admit people.");
    }
    const problem = readmitNoteProblem(input.note);
    if (problem) throw new Error(problem);
    const { data, error } = await this.changing(["requirements"], this.client.rpc("readmit_individual", {
      p_individual_id: input.individualId,
      p_site_id: input.siteId,
      p_note: cleanDischargeNote(input.note),
    }));
    throwIf(error, "Could not re-admit this person.");
    const row = (data ?? {}) as Record<string, unknown>;
    return {
      dischargeId: String(row.discharge_id ?? ""),
      individualId: String(row.individual_id ?? ""),
      siteId: String(row.site_id ?? ""),
      siteName: String(row.site_name ?? ""),
      note: String(row.note ?? ""),
    };
  }

  /** T456: discharge / re-admission history (RLS: whoever reads the person). */
  async listDischargeHistory(individualId: string): Promise<DischargeHistoryRow[]> {
    await this.requireSession();
    const { data, error } = await this.client
      .from("individual_discharges")
      .select("id, kind, reason_label, note, site_name, acted_by_name, created_at")
      .eq("individual_id", individualId)
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load the discharge history.");
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      kind: row.kind === "readmitted" ? "readmitted" : "discharged",
      reasonLabel: String(row.reason_label ?? ""),
      note: String(row.note ?? ""),
      siteName: String(row.site_name ?? ""),
      actedByName: String(row.acted_by_name ?? ""),
      createdAt: String(row.created_at ?? ""),
    }));
  }

  async listAppointments(individualId: string): Promise<Appointment[]> {
    const session = await this.requireSession();
    const rows = await readAllRows(
      (first, last) => this.client
        .from("appointments")
        .select("*", { count: "exact" })
        .eq("agency_id", session.agencyId)
        .eq("individual_id", individualId)
        .order("starts_on", { ascending: true })
        .order("id", { ascending: true })
        .range(first, last),
      "Could not load every appointment. Try again.",
    );
    return visibleAppointments(rows.map(mapAppointment), canManageAppointments(session.roleKey));
  }

  async createAppointment(input: AppointmentDraft & { individualId: string }) {
    const session = await this.requireSession();
    if (!canManageAppointments(session.roleKey)) {
      throw new Error("You cannot create or edit appointments.");
    }
    const person = await this.individualRecord(input.individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const draft = validateAppointmentDraft(input);
    const { data, error } = await this.client
      .from("appointments")
      .insert({
        ...this.appointmentRow(session.agencyId, person.id, session, draft),
        ...overlapConfirmation(input),
      })
      .select("id")
      .single();
    throwIfAppointmentOverlap(error);
    throwIf(error, "Could not save that appointment.");
    await this.audit(
      session,
      "appointment.created",
      `${draft.consultant} for ${person.fullName}`,
      "appointment",
      data!.id as string,
    );
    return { id: data!.id as string };
  }

  async updateAppointment(appointmentId: string, patch: AppointmentDraft) {
    const session = await this.requireSession();
    if (!canManageAppointments(session.roleKey)) {
      throw new Error("You cannot create or edit appointments.");
    }
    const existing = await this.appointmentRecord(session.agencyId, appointmentId);
    if (isAppointmentRemoved(existing)) throw new Error("That appointment was already removed.");
    const person = await this.individualRecord(existing.individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const draft = validateAppointmentDraft(patch);
    const dateProblem = completedVisitDateProblem(existing, draft.startsOn);
    if (dateProblem) throw new Error(dateProblem);
    const { error } = await this.client
      .from("appointments")
      .update({
        starts_on: draft.startsOn,
        start_time: `${draft.startTime}:00`,
        end_time: `${draft.endTime}:00`,
        timezone: draft.timezone,
        consultant: draft.consultant,
        specialty: draft.specialty ?? "",
        reason: draft.reason ?? "",
        visit_address: draft.visitAddress ?? "",
        reminders: draft.reminders ?? [],
        // X6: only when the edit set or cleared the follow-up link.
        ...followUpLinkColumn(draft, existing.followUpForFormId ?? null),
        updated_by: session.userId,
        updated_by_name: session.fullName,
        ...overlapConfirmation(patch),
      })
      .eq("id", appointmentId)
      .eq("agency_id", session.agencyId);
    throwIfAppointmentOverlap(error);
    throwIf(error, "Could not update that appointment.");
    await this.audit(
      session,
      "appointment.updated",
      appointmentChangeDetail(existing, draft),
      "appointment",
      appointmentId,
    );
  }

  async deleteAppointment(appointmentId: string) {
    const session = await this.requireSession();
    if (!canManageAppointments(session.roleKey)) {
      throw new Error("You cannot create or edit appointments.");
    }
    const existing = await this.appointmentRecord(session.agencyId, appointmentId);
    if (isAppointmentRemoved(existing)) throw new Error("That appointment was already removed.");
    const { error } = await this.client
      .from("appointments")
      .update({
        deleted_by: session.userId,
        deleted_by_name: session.fullName,
        deleted_at: new Date().toISOString(),
      })
      .eq("id", appointmentId)
      .eq("agency_id", session.agencyId)
      .is("deleted_at", null);
    throwIf(error, "Could not remove that appointment.");
    await this.audit(
      session,
      "appointment.deleted",
      `${existing.consultant} appointment removed`,
      "appointment",
      appointmentId,
    );
  }

  async completeAppointment(input: {
    appointmentId: string;
    file: File;
    comments?: string;
  }) {
    const session = await this.requireSession();
    if (!canCompleteAppointments(session.roleKey)) {
      throw new Error("You cannot complete this appointment.");
    }
    const existing = await this.appointmentRecord(session.agencyId, input.appointmentId);
    if (isAppointmentRemoved(existing)) throw new Error("That appointment was already removed.");
    if (existing.completedAt) throw new Error("That appointment is already completed.");
    assertVisitDayReached(existing);
    const person = await this.individualRecord(existing.individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    assertConsultationUpload(input.file);
    const fileId = await this.saveChartFile(session, person.id, "other", input.file);
    const now = new Date().toISOString();
    const { error } = await this.client
      .from("appointments")
      .update({
        consultation_file_id: fileId,
        visit_comments: input.comments?.trim() ?? "",
        completed_by: session.userId,
        completed_by_name: session.fullName,
        completed_at: now,
        updated_by: session.userId,
        updated_by_name: session.fullName,
      })
      .eq("id", input.appointmentId)
      .eq("agency_id", session.agencyId)
      .is("deleted_at", null)
      .is("completed_at", null);
    throwIf(error, "Could not complete that appointment.");
    await this.audit(
      session,
      "appointment.completed",
      `${existing.consultant} visit completed for ${person.fullName} · ${input.file.name}`,
      "appointment",
      input.appointmentId,
    );
  }

  async updateIndividualAllergies(
    individualId: string,
    allergies: Allergy[],
    options?: { confirmedMedicationIds?: string[] },
  ): Promise<AllergiesOnFile> {
    const session = await this.requireSession();
    if (!canEditAllergies(session.roleKey)) {
      throw new Error("You cannot edit allergies.");
    }
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const current = await this.individualProfile(person);
    const nextAllergies = normalizeAllergies(allergies);
    // T167: an untouched save records nothing — no stamp bump, no audit row.
    if (allergiesUnchanged(current.allergies, nextAllergies)) {
      return { allergies: current.allergies, allergiesStamp: current.allergiesStamp };
    }
    // The database refuses the same save (guard_allergy_medication_conflict)
    // and writes the Activity log entry; asking first names the medication ids
    // the person can confirm.
    const { data: medRows, error: medError } = await this.client
      .from("medications")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", person.id);
    throwIf(medError, "Could not check this allergy against the medications. Try again.");
    const onMar = await this.medicationsOnMar(session.agencyId, (medRows ?? []).map(mapMedication), person.id);
    const conflicts = allergySaveConflicts(current.allergies, nextAllergies, onMar.meds.map((med) => ({
      id: med.id,
      name: med.name,
      review: onMar.reviews.get(med.id) ?? null,
    })));
    const confirmed = options?.confirmedMedicationIds ?? [];
    if (conflicts.some((conflict) => !confirmed.includes(conflict.medicationId!))) {
      throw new AllergyConflictError("allergy", conflicts);
    }
    const now = new Date().toISOString();
    const onFile: AllergiesOnFile = {
      allergies: nextAllergies,
      allergiesStamp: nextAllergiesStamp(current.allergiesStamp, session, now),
    };
    const next = {
      ...current,
      ...onFile,
      // Read once by the database guard, which removes it before storing the row.
      ...(conflicts.length > 0 ? { allergyConflictConfirmed: confirmed } : {}),
    };
    const { error } = await this.client.from("individual_profiles").upsert(
      {
        agency_id: session.agencyId,
        individual_id: person.id,
        profile: next,
      },
      { onConflict: "individual_id" },
    );
    throwIf(error, "Could not save allergies.");
    await this.audit(
      session,
      "allergies.updated",
      allergiesChangeDetail(current.allergies, nextAllergies),
      "individual",
      person.id,
    );
    return onFile;
  }
  async getConsultationForm(appointmentId: string): Promise<ConsultationForm | null> {
    const session = await this.requireSession();
    if (!canSeeAppointments(session.roleKey)) {
      throw new Error("You cannot view Health records.");
    }
    const { data, error } = await this.client
      .from("appointment_consultations")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("appointment_id", appointmentId)
      .maybeSingle();
    throwIf(error, "Could not load the consultation form.");
    return data ? mapConsultationForm(data) : null;
  }

  async saveConsultationForm(input: SaveConsultationFormInput): Promise<ConsultationForm> {
    const session = await this.requireSession();
    if (!canCompleteAppointments(session.roleKey)) {
      throw new Error("You cannot fill in this consultation form.");
    }
    const appointment = await this.appointmentRecord(session.agencyId, input.appointmentId);
    if (isAppointmentRemoved(appointment)) throw new Error("That appointment was removed.");
    const person = await this.individualRecord(appointment.individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const clean = validateConsultationForm(input, await this.loadOperatingRules(session));
    if (clean.status === "signed" && !appointment.completedAt) assertVisitDayReached(appointment);
    // Who filled / signed and when are stamped by the database trigger.
    const fields = {
      reason_for_visit: clean.reasonForVisit,
      findings: clean.findings,
      orders_and_changes: clean.ordersAndChanges,
      medication_changes: clean.medicationChanges,
      comments: clean.comments,
      follow_up_required: clean.followUpRequired,
      follow_up_date: clean.followUpDate,
      follow_up_details: clean.followUpDetails,
      provider_name: clean.providerName,
      provider_signature: clean.providerSignature,
      signed_on: clean.signedOn,
      status: clean.status,
    };
    const { data: existing, error: readError } = await this.client
      .from("appointment_consultations")
      .select("id,status")
      .eq("agency_id", session.agencyId)
      .eq("appointment_id", appointment.id)
      .maybeSingle();
    throwIf(readError, "Could not load the consultation form.");
    if (existing && (existing as { status: string }).status === "signed") {
      throw new Error("This consultation form is signed and can no longer be changed.");
    }
    const query = existing
      ? this.client
          .from("appointment_consultations")
          .update(fields)
          .eq("id", (existing as { id: string }).id)
          .eq("agency_id", session.agencyId)
      : this.client.from("appointment_consultations").insert({
          ...fields,
          agency_id: session.agencyId,
          individual_id: appointment.individualId,
          appointment_id: appointment.id,
        });
    const { data, error } = await query.select("*").single();
    throwIf(error, "Could not save the consultation form.");
    await this.audit(
      session,
      clean.status === "signed" ? "consultation_form.signed" : "consultation_form.saved",
      consultationAuditDetail(appointment.consultant, person.fullName, clean.status),
      "appointment",
      appointment.id,
    );
    return mapConsultationForm(data!);
  }

  async listAppointmentFollowUps(
    individualId?: string,
    options: { includeBooked?: boolean } = {},
  ): Promise<AppointmentFollowUp[]> {
    const session = await this.requireSession();
    if (!canSeeAppointments(session.roleKey)) return [];
    // RLS: appointment_consultations_select / appointments follow chart
    // read access, so only Individuals the user can read come back.
    const formRows = await readAllRows((first, last) => {
      let query = this.client
        .from("appointment_consultations")
        .select("*", { count: "exact" })
        .eq("agency_id", session.agencyId)
        .eq("follow_up_required", true)
        .not("follow_up_date", "is", null);
      if (individualId) query = query.eq("individual_id", individualId);
      return query.order("id", { ascending: true }).range(first, last);
    }, "Could not load follow-ups.");
    const forms = formRows.map(mapConsultationForm);
    if (forms.length === 0) return [];
    // The Individuals' appointments: the visit each follow-up was recorded
    // on, and the visit linked to it (follow_up_for_form_id) that books it.
    // Every row is read: a list cut at 1,000 could miss the booking and show
    // it as still open.
    const individualIds = [...new Set(forms.map((form) => form.individualId))];
    const appointmentRows = await readAllRows(
      (first, last) => this.client
        .from("appointments")
        .select("*", { count: "exact" })
        .eq("agency_id", session.agencyId)
        .in("individual_id", individualIds)
        .order("id", { ascending: true })
        .range(first, last),
      "Could not load follow-ups.",
    );
    return appointmentFollowUps(forms, appointmentRows.map(mapAppointment), options);
  }

  async recordConsultationPacketGenerated(appointmentId: string) {
    const session = await this.requireSession();
    if (!canSeeAppointments(session.roleKey)) {
      throw new Error("You cannot view Health records.");
    }
    const existing = await this.appointmentRecord(session.agencyId, appointmentId);
    if (isAppointmentRemoved(existing) && !canManageAppointments(session.roleKey)) {
      throw new Error("Appointment not found.");
    }
    const person = await this.individualRecord(existing.individualId);
    await this.audit(
      session,
      "consultation_packet.generated",
      `${existing.consultant} packet for ${person?.fullName ?? "Individual"}`,
      "appointment",
      appointmentId,
    );
  }

  private appointmentRow(
    agencyId: string,
    individualId: string,
    actor: { userId: string; fullName: string },
    draft: AppointmentDraft,
  ) {
    return {
      agency_id: agencyId,
      individual_id: individualId,
      starts_on: draft.startsOn,
      start_time: `${draft.startTime}:00`,
      end_time: `${draft.endTime}:00`,
      timezone: draft.timezone,
      consultant: draft.consultant,
      specialty: draft.specialty ?? "",
      reason: draft.reason ?? "",
      visit_address: draft.visitAddress ?? "",
      reminders: draft.reminders ?? [],
      ...followUpLinkColumn(draft),
      created_by: actor.userId,
      created_by_name: actor.fullName,
    };
  }

  private async appointmentRecord(agencyId: string, appointmentId: string) {
    const { data, error } = await this.client
      .from("appointments")
      .select("*")
      .eq("agency_id", agencyId)
      .eq("id", appointmentId)
      .maybeSingle();
    throwIf(error, "Could not load that appointment.");
    if (!data) throw new Error("Appointment not found.");
    return mapAppointment(data);
  }

  // ---- Hosted plan-stack helpers ----

  private requirePdfFile(file: File, message: string) {
    const isPdf =
      file.name.toLowerCase().endsWith(".pdf") && (!file.type || file.type === "application/pdf");
    if (!isPdf) throw new Error(message);
  }

  private async saveChartFile(
    session: SessionUser,
    individualId: string,
    kind: "renewal" | "discontinue" | "other" | "prescription",
    file: File,
  ): Promise<string> {
    return (await this.saveChartFileRecord(session, individualId, kind, file)).id;
  }

  /**
   * Store a chart file, then its chart record. If the record cannot be
   * saved, the stored object is deleted again so nothing unreachable is
   * left in the bucket; a failed cleanup is reported, not swallowed.
   */
  private async saveChartFileRecord(
    session: SessionUser,
    individualId: string,
    kind: "renewal" | "discontinue" | "other" | "prescription",
    file: File,
    link?: { renewalId: string; evidenceKind: string; title?: string | null },
  ): Promise<{ id: string; storagePath: string }> {
    const fileId = crypto.randomUUID();
    const storagePath = `${session.agencyId}/${individualId}/chart/${fileId}/${file.name}`;
    const mime =
      file.type ||
      (kind === "other"
        ? "application/octet-stream"
        : kind === "prescription" && !/\.pdf$/i.test(file.name)
          ? /\.png$/i.test(file.name)
            ? "image/png"
            : "image/jpeg"
          : "application/pdf");
    const { error: uploadError } = await this.client.storage
      .from(CHART_BUCKET)
      .upload(storagePath, file, { contentType: mime, upsert: false });
    throwIf(uploadError, "Could not store the file.");
    const { error: insertError } = await this.client.from("chart_files").insert({
      id: fileId,
      agency_id: session.agencyId,
      individual_id: individualId,
      kind,
      name: file.name,
      mime,
      storage_path: storagePath,
      ...(link
        ? {
            renewal_id: link.renewalId,
            evidence_kind: link.evidenceKind,
            title: link.title ?? null,
          }
        : {}),
    });
    if (insertError) {
      try {
        await this.removeChartObject(storagePath);
      } catch (cleanupError) {
        await this.recordChartFileCleanupPending(
          session,
          { id: fileId, storagePath },
          (cleanupError as Error).message,
        ).catch(() => undefined);
        throw new Error(
          `The chart record could not be saved, and the stored copy could not be deleted (${(cleanupError as Error).message}).`,
        );
      }
      throw new Error("The chart record could not be saved, so the file was not kept.");
    }
    return { id: fileId, storagePath };
  }

  /**
   * Delete a stored chart object. Supabase reports a policy refusal as an
   * empty result rather than an error, so an empty result is confirmed by
   * looking the object up: already gone is success (a retry after a partial
   * removal), still present is a refusal.
   */
  private async removeChartObject(storagePath: string | null) {
    if (!storagePath) return;
    const bucket = this.client.storage.from(CHART_BUCKET);
    const { data, error } = await bucket.remove([storagePath]);
    if (error) throw new Error(`The stored copy could not be deleted: ${error.message}.`);
    if (data && data.length > 0) return;
    const slash = storagePath.lastIndexOf("/");
    const folder = storagePath.slice(0, slash);
    const name = storagePath.slice(slash + 1);
    const { data: listed, error: listError } = await bucket.list(folder, { search: name });
    if (listError) {
      throw new Error(`The stored copy could not be confirmed deleted: ${listError.message}.`);
    }
    if ((listed ?? []).some((entry) => entry.name === name)) {
      throw new Error("Your role cannot delete the stored copy.");
    }
  }

  /** Delete a chart_files row, confirming the delete was not silently refused. */
  private async deleteChartFileRow(fileId: string) {
    const { data, error } = await this.client
      .from("chart_files")
      .delete()
      .eq("id", fileId)
      .select("id");
    if (error) throw new Error(`the chart record could not be deleted: ${error.message}`);
    if (data && data.length > 0) return;
    const { data: still, error: lookupError } = await this.client
      .from("chart_files")
      .select("id")
      .eq("id", fileId)
      .maybeSingle();
    if (lookupError) {
      throw new Error(`the chart record could not be confirmed deleted: ${lookupError.message}`);
    }
    if (still) throw new Error("your role cannot delete the chart record");
  }

  /** Stored object first (the document itself), then the chart record. */
  private async purgeChartFile(file: { id: string; storagePath: string | null }) {
    await this.removeChartObject(file.storagePath);
    await this.deleteChartFileRow(file.id);
  }

  private async renewalFileReferenceCount(fileId: string): Promise<number> {
    const { count, error } = await this.client
      .from("clinical_renewals")
      .select("id", { count: "exact", head: true })
      .eq("file_id", fileId);
    if (error) throw new Error(`could not check where the file is used: ${error.message}`);
    return count ?? 0;
  }

  /** Put a renewal's file back after a removal step failed (no-op state). */
  private async reattachRenewalFile(renewal: ClinicalRenewal, reason: string) {
    const { data, error } = await this.client
      .from("clinical_renewals")
      .update({
        file_id: renewal.fileId,
        last_document_title: renewal.lastDocumentTitle,
        last_evidence_kind: renewal.lastEvidenceKind,
      })
      .eq("id", renewal.id)
      .select("id");
    if (error || !data || data.length === 0) {
      throw new ChartChangeIncompleteError(
        `Could not remove the file (${reason}), and it could not be put back on ${renewal.title}. The stored copy was not deleted; upload it again or ask an administrator to finish the removal.`,
      );
    }
  }

  /**
   * Durable record of a chart file that still needs deleting, so a partial
   * failure is visible in the activity log instead of silently orphaned.
   */
  private async recordChartFileCleanupPending(
    session: SessionUser,
    file: { id: string; storagePath: string | null },
    reason: string,
  ) {
    await this.audit(
      session,
      "chart_file.cleanup_pending",
      `Chart file ${file.id}${file.storagePath ? ` (${file.storagePath})` : ""} still needs deleting: ${reason}`,
      "chart_file",
      file.id,
    );
  }

  private async hostedLogoDataUrl(agencyId: string): Promise<string | null> {
    const { data: logo } = await this.reference.read(agencyId, "logo", async () => {
      const { data: branding, error: brandingError } = await this.client
        .from("agency_branding")
        .select("logo_path")
        .eq("agency_id", agencyId)
        .maybeSingle();
      const path = branding?.logo_path as string | null;
      if (!path) return { data: null, error: brandingError };
      const { data, error } = await this.client.storage.from(ASSETS_BUCKET).download(path);
      if (error || !data || data.size === 0) return { data: null, error: error ?? "empty file" };
      return { data: await blobToDataUrl(data), error: null };
    });
    return logo;
  }

  /** Roles whose RLS write policies permit clinical-renewal/training setup. */
  private canSetupChartRows(roleKey: string) {
    return [
      "administrator",
      "house_manager",
      "program_manager",
      "nurse",
      "program_manager",
    ].includes(roleKey);
  }

  /**
   * Idempotent per-load setup mirroring the local store's ensure* helpers:
   * monthly drill/safety cycles per site, equipment log rows for the current
   * month, one site review per site, default clinical renewals, and training
   * checklists for assigned staff. All writes use upserts/inserts guarded by
   * unique constraints, so repeat loads add nothing.
   *
   * Failures are swallowed: a PM/nurse can often SELECT every home but fail
   * WITH CHECK on a bulk upsert. That must not strand sign-in on
   * "Loading workspace…".
   *
   * Returns whether `firstRead` may now be out of date: it lacked a row setup
   * wants (added here, or by another load running at the same time), or setup
   * failed unexpectedly.
   */
  private async ensureHostedCollections(
    session: SessionUser,
    input: {
      sites: SiteRecord[];
      individuals: IndividualRecord[];
      individualProfiles: Map<string, IndividualProfile>;
      equipment: AdaptiveEquipment[];
      firstRead: SetupRows;
      staffing: StaffingRows;
    },
  ): Promise<boolean> {
    try {
      return await this.writeHostedCollections(session, input);
    } catch {
      /* best-effort — workspace reads already succeeded */
      return true;
    }
  }

  private async writeHostedCollections(
    session: SessionUser,
    input: {
      sites: SiteRecord[];
      individuals: IndividualRecord[];
      individualProfiles: Map<string, IndividualProfile>;
      equipment: AdaptiveEquipment[];
      firstRead: SetupRows;
      staffing: StaffingRows;
    },
  ): Promise<boolean> {
    let firstReadMissedRows = false;
    const holds = (table: keyof SetupRows, wanted: Record<string, unknown>[]) =>
      holdsEvery(input.firstRead[table], wanted, SETUP_KEYS[table]);
    const expect = (table: keyof SetupRows, wanted: Record<string, unknown>[]) => {
      if (!holds(table, wanted)) firstReadMissedRows = true;
    };
    // Monthly cycles open on the agency's Central date, never the UTC
    // date — a UTC-month cycle created at 7 p.m. Central would displace
    // the still-open previous month in the personal task queue.
    const monthKey = monthKeyFrom(centralTodayIso());
    const writableSites = input.sites.filter((site) => canAccessSite(session, site.id));
    // Each write below is sent only when the first read lacks a row it would add.
    if (canCompleteMonthly(session.roleKey)) {
      const drillsPayload = writableSites.flatMap((site) =>
        drillsForMonth(monthKey).map((drillType) => ({
          agency_id: session.agencyId,
          site_id: site.id,
          month_key: monthKey,
          drill_type: drillType,
          date: null,
          time: null,
          evac_time: null,
          leader_name: null,
          participants: "",
          awake_or_sleep: "",
        })),
      );
      expect("emergency_drills", drillsPayload);
      if (!holds("emergency_drills", drillsPayload)) {
        const { error } = await this.client
          .from("emergency_drills")
          .upsert(drillsPayload, { onConflict: SETUP_KEYS.emergency_drills, ignoreDuplicates: true });
        if (error) return firstReadMissedRows;
      }
      const safetyPayload = writableSites.map((site) => ({
        agency_id: session.agencyId,
        site_id: site.id,
        month_key: monthKey,
        lines: blankSafetyLines(),
      }));
      expect("home_safety_reports", safetyPayload);
      if (!holds("home_safety_reports", safetyPayload)) {
        const { error } = await this.client
          .from("home_safety_reports")
          .upsert(safetyPayload, { onConflict: SETUP_KEYS.home_safety_reports, ignoreDuplicates: true });
        if (error) return firstReadMissedRows;
      }
      const logsPayload = input.equipment
        .filter((item) => item.active)
        .map((item) => ({
          agency_id: session.agencyId,
          equipment_id: item.id,
          month_key: monthKey,
          checked_on: null,
          initials: null,
          checked_by_user_id: null,
          comments: "",
        }));
      expect("equipment_month_logs", logsPayload);
      if (!holds("equipment_month_logs", logsPayload)) {
        const { error } = await this.client
          .from("equipment_month_logs")
          .upsert(logsPayload, { onConflict: SETUP_KEYS.equipment_month_logs, ignoreDuplicates: true });
        if (error) return firstReadMissedRows;
      }
    }
    if (canEditSiteReview(session.roleKey)) {
      const reviewsPayload = writableSites.map((site) => {
        const blank = blankSiteReview({ agencyId: session.agencyId, siteId: site.id });
        return {
          id: blank.id,
          agency_id: blank.agencyId,
          site_id: blank.siteId,
          reviewer_name: blank.reviewerName,
          support_coordinator: blank.supportCoordinator,
          reviewed_on: null,
          provider_owned_controlled: null,
          heightened_scrutiny: null,
          meets_individual_needs: null,
          part2_verified: false,
          lines: blank.lines,
        };
      });
      expect("site_reviews", reviewsPayload);
      if (!holds("site_reviews", reviewsPayload)) {
        const { error } = await this.client
          .from("site_reviews")
          .upsert(reviewsPayload, { onConflict: SETUP_KEYS.site_reviews, ignoreDuplicates: true });
        if (error) return firstReadMissedRows;
      }
    }
    if (this.canSetupChartRows(session.roleKey)) {
      // Someone whose rows the first read already held needs no lookups of
      // their own. Anything it lacked is looked up and added as usual.
      // Each Individual is independent: set them up side by side, not one
      // after another (four Individuals took ~4 seconds serially).
      await Promise.all(
        input.individuals.map(async (person) => {
          if (!holds("clinical_renewals", renewalKeys(defaultRenewals(session.agencyId, person.id)))) {
            expect("clinical_renewals",
              await this.ensureClinicalRenewals(session, person.id, input.individualProfiles.get(person.id)?.enrolledOn));
          }
          if (!holds("training_checklists", checklistKeys(person.id, trainingRoster(input.staffing, person.id, person.siteId)))) {
            expect("training_checklists", await this.ensureTrainingChecklists(session, person.id));
          }
        }),
      );
    }
    return firstReadMissedRows;
  }

  /** Hosted equivalent of the local mapPlanStack. */
  private hostedPlanStack(
    session: SessionUser,
    person: IndividualRecord,
    input: {
      profileRow: Record<string, unknown> | null;
      obligations: ObligationItem[];
      signatures: ObligationSignature[];
      submissions: { individualId: string; userId: string; submittedAt: string | null }[];
      renewals: ClinicalRenewal[];
      chartFiles: ChartFile[];
      medications: Medication[];
      appointments: Appointment[];
      checklists: TrainingChecklist[];
      documents: DocumentRecord[];
      versions: DocumentVersion[];
      packets: AcknowledgmentPacket[];
      rows: AcknowledgmentRow[];
      orderReminderDays?: number[];
      /** T455: memberships + assignments for the current-house staff list. */
      houseStaff?: { memberships: HouseStaffMembership[]; assignments: HouseStaffAssignment[] };
    },
  ): PlanStackView {
    const items = input.obligations.filter((item) => item.individualId === person.id);
    const views = sortObligations(items).map((item) => {
      const itemSigs = input.signatures.filter((row) => row.obligationId === item.id);
      return withSheetCounts(
        { item, mySignature: itemSigs.find((row) => row.userId === session.userId) ?? null, ...countSignatures(itemSigs) },
        input,
      );
    });
    const required = views.filter((view) => view.item.mode === "required");
    const checked = views.filter((view) => view.item.mode === "checked");
    const mustSign = requiredForSigning(items);
    const myRequired = mustSign.map((item) =>
      input.signatures.find(
        (row) => row.obligationId === item.id && row.userId === session.userId,
      ),
    );
    const submission =
      input.submissions.find(
        (row) => row.individualId === person.id && row.userId === session.userId,
      ) ?? null;
    const checklistRows = input.checklists.filter((row) => row.individualId === person.id);
    const myChecklist =
      checklistRows.find((row) => row.staffUserId === session.userId) ?? null;
    return {
      individualId: person.id,
      individualName: person.fullName,
      profile: normalizeProfile(person, profileFromRow(person, input.profileRow)),
      required,
      checked,
      renewals: canSeeRenewals(session.roleKey)
        ? input.renewals
            .filter((row) => row.individualId === person.id)
            .map((row) => ({
              ...row,
              status: renewalStatus(row.nextDueOn, undefined, input.orderReminderDays),
              files: renewalFileViews(
                row,
                input.chartFiles
                  .filter((file) => file.renewalId === row.id)
                  .map((file) => ({
                    id: file.id,
                    title: chartFileDisplayTitle(file),
                    uploadedOn: file.uploadedOn ?? null,
                    uploadedBy: null,
                    evidenceKind: (file.evidenceKind as ClinicalEvidenceKind | null) ?? null,
                  })),
              ),
            }))
            .sort((a, b) => a.nextDueOn.localeCompare(b.nextDueOn))
        : [],
      // T665: approving a PCSP on hosted activates the document and writes no
      // obligation, so the document record answers, not the obligation.
      carePlan: chartCarePlan(person.id, {
        documents: input.documents,
        versions: input.versions,
        packets: input.packets,
        rows: input.rows,
        obligations: required.map((view) => ({ ...view.item, signedCount: view.signedCount, assignedCount: view.assignedCount })),
      }),
      carePlanWaiting: chartCarePlanWaiting(person.id, input),
      medications: canSeeMeds(session.roleKey)
        ? input.medications
            .filter((row) => row.individualId === person.id)
            .map((row) => toMedicationView(row))
        : [],
      staffTraining: checklistRows
        .filter((row) => canSeeRenewals(session.roleKey) || row.staffUserId === session.userId)
        .map((checklist) => ({ checklist, status: trainingStatus(checklist) })),
      currentHouseStaffIds: input.houseStaff
        ? currentHouseStaffIds(person, input.houseStaff.memberships, input.houseStaff.assignments, todayIso())
        : undefined,
      myTraining: myChecklist
        ? { checklist: myChecklist, status: trainingStatus(myChecklist) }
        : null,
      mySubmissionAt: submission?.submittedAt ?? null,
      canSubmit:
        mustSign.length > 0 &&
        myRequired.every((row) => row?.signedAt) &&
        !submission &&
        (!myChecklist || (allLinesInitialed(myChecklist) && Boolean(myChecklist.staffSignedAt))),
      appointments: visibleAppointments(
        input.appointments.filter((row) => row.individualId === person.id),
        canManageAppointments(session.roleKey),
      ),
    };
  }

  private async individualRecord(individualId: string): Promise<IndividualRecord | null> {
    const { data: row } = await this.client
      .from("individuals")
      .select(INDIVIDUAL_COLUMNS)
      .eq("id", individualId)
      .maybeSingle();
    return row ? mapIndividual(row) : null;
  }

  private async siteRecord(siteId: string): Promise<{ id: string; agencyId: string; name: string; address: string } | null> {
    const { data: row } = await this.client.from("sites").select("*").eq("id", siteId).maybeSingle();
    if (!row) return null;
    const site = mapSite(row);
    return { id: site.id, agencyId: site.agencyId, name: site.name, address: site.address };
  }

  private async agencyState(agencyId: string): Promise<string> {
    const { data } = await this.client
      .from("agencies")
      .select("state_code")
      .eq("id", agencyId)
      .maybeSingle();
    return agencyStateCode({ stateCode: data?.state_code as string | undefined });
  }

  private async siteLocationParts(siteId: string): Promise<SiteAddressParts> {
    const site = await this.siteRecord(siteId);
    const facts = site ? await this.siteFacts(site.id) : normalizeSiteFacts();
    const stateCode = site ? await this.agencyState(site.agencyId) : "";
    return siteLocationFrom(
      { name: site?.name ?? "Home", address: site?.address, city: facts.city, zip: facts.zip },
      stateCode,
    );
  }

  private async siteFacts(siteId: string): Promise<SiteFacts> {
    const { data: row } = await this.client
      .from("site_facts")
      .select("facts")
      .eq("site_id", siteId)
      .maybeSingle();
    return normalizeSiteFacts((row?.facts as Partial<SiteFacts> | null) ?? {});
  }

  private async individualProfile(person: IndividualRecord): Promise<IndividualProfile> {
    const { data: row } = await this.client
      .from("individual_profiles")
      .select("profile")
      .eq("individual_id", person.id)
      .maybeSingle();
    return normalizeProfile(person, profileFromRow(person, row ?? null));
  }

  private async obligationRosterUserIds(
    session: SessionUser,
    individualId: string,
    siteId: string,
  ): Promise<string[]> {
    const today = todayIso();
    const ids = new Set<string>();
    const { data: assignments } = await this.client
      .from("staff_assignments")
      .select("user_id, starts_on, ends_on")
      .eq("agency_id", session.agencyId)
      // T699: this person, or their whole house (D68).
      .or(`individual_id.eq.${individualId},and(individual_id.is.null,site_id.eq.${siteId})`);
    for (const assignment of assignments ?? []) {
      const active =
        String(assignment.starts_on).slice(0, 10) <= today &&
        (!assignment.ends_on || String(assignment.ends_on).slice(0, 10) >= today);
      if (active) ids.add(assignment.user_id as string);
    }
    const { data: memberships } = await this.client
      .from("memberships")
      .select("user_id, role_key, role, site_id, expires_on")
      .eq("agency_id", session.agencyId);
    // T664: someone whose access has ended signs nothing new, assigned or not.
    const left = new Set((memberships ?? [])
      .filter((row) => accessEnded(row.expires_on as string | null, centralTodayIso()))
      .map((row) => row.user_id as string));
    for (const membership of memberships ?? []) {
      if (!PLAN_SIGNER_ROLE_KEYS.includes(membership.role_key as never)) continue;
      if (membership.site_id && membership.site_id !== siteId) continue;
      ids.add(membership.user_id as string);
    }
    return [...ids].filter((id) => !left.has(id));
  }

  private async trainingRosterUserIds(
    session: SessionUser,
    individualId: string,
    siteId: string,
  ): Promise<string[]> {
    const { data: assignments } = await this.client
      .from("staff_assignments")
      .select("user_id, individual_id, site_id, starts_on, ends_on")
      .eq("agency_id", session.agencyId);
    const { data: memberships } = await this.client
      .from("memberships")
      .select("user_id, site_id, expires_on")
      .eq("agency_id", session.agencyId);
    return trainingRoster({ assignments: assignments ?? [], memberships: memberships ?? [] }, individualId, siteId);
  }

  private async syncObligationRoster(
    session: SessionUser,
    item: {
      id: string;
      agencyId: string;
      individualId: string;
      mode: string;
      enabled: boolean;
      expiresOn: string | null;
      kind?: string;
    },
  ) {
    if (item.mode !== "required") return;
    if (!item.enabled) return;
    if (item.kind !== "delegation" && item.expiresOn && item.expiresOn < todayIso()) return;
    const person = await this.individualRecord(item.individualId);
    if (!person) return;
    const userIds = await this.obligationRosterUserIds(session, item.individualId, person.siteId);
    if (!userIds.length) return;
    const { data: profiles } = await this.client.from("profiles").select("id, full_name").in("id", userIds);
    const rows = userIds
      .filter((userId) => (profiles ?? []).some((entry) => entry.id === userId))
      .map((userId) => ({
        agency_id: item.agencyId,
        obligation_id: item.id,
        user_id: userId,
        staff_name: (profiles ?? []).find((entry) => entry.id === userId)?.full_name as string,
      }));
    if (!rows.length) return;
    const { error } = await this.client
      .from("obligation_signatures")
      .upsert(rows, { onConflict: "obligation_id,user_id", ignoreDuplicates: true });
    throwIf(error, "Item saved, but the signature roster could not be synced.");
  }

  private async planPacketCanSubmit(session: SessionUser, individualId: string): Promise<boolean> {
    const { data: obligationRows } = await this.client
      .from("obligations")
      .select("*")
      .eq("individual_id", individualId);
    const items = (obligationRows ?? []).map(mapObligation);
    const mustSign = requiredForSigning(items);
    if (!mustSign.length) return false;
    const { data: signatureRows } = await this.client
      .from("obligation_signatures")
      .select("obligation_id, signed_at")
      .eq("user_id", session.userId)
      .in(
        "obligation_id",
        mustSign.map((item) => item.id),
      );
    const signed = new Set(
      (signatureRows ?? []).filter((row) => row.signed_at).map((row) => row.obligation_id as string),
    );
    if (!mustSign.every((item) => signed.has(item.id))) return false;
    const { data: submission } = await this.client
      .from("packet_submissions")
      .select("id")
      .eq("individual_id", individualId)
      .eq("user_id", session.userId)
      .maybeSingle();
    if (submission) return false;
    const { data: checklistRow } = await this.client
      .from("training_checklists")
      .select("*")
      .eq("individual_id", individualId)
      .eq("staff_user_id", session.userId)
      .maybeSingle();
    if (!checklistRow) return true;
    const checklist = mapTrainingChecklist(checklistRow);
    return allLinesInitialed(checklist) && Boolean(checklist.staffSignedAt);
  }

  /** Returns the key of every renewal this person should have. */
  private async ensureClinicalRenewals(session: SessionUser, individualId: string, enrolledOn?: string) {
    const { data: existing } = await this.client
      .from("clinical_renewals")
      .select("kind")
      .eq("individual_id", individualId);
    const have = new Set((existing ?? []).map((row) => String(row.kind)));
    const defaults = defaultRenewals(session.agencyId, individualId, enrolledOn || centralTodayIso());
    const wanted = renewalKeys(defaults);
    const missing = defaults.filter((row) => !have.has(row.kind));
    if (!missing.length) return wanted;
    const { error } = await this.client.from("clinical_renewals").upsert(
      missing.map((row) => ({
        agency_id: row.agencyId,
        individual_id: row.individualId,
        kind: row.kind,
        title: row.title,
        interval_months: row.intervalMonths,
        last_uploaded_on: row.lastUploadedOn,
        next_due_on: row.nextDueOn,
        last_document_title: row.lastDocumentTitle,
        last_evidence_kind: row.lastEvidenceKind,
        file_id: row.fileId,
      })),
      { onConflict: SETUP_KEYS.clinical_renewals, ignoreDuplicates: true },
    );
    throwIf(error, "Could not set up clinical renewals.");
    return wanted;
  }

  /** Returns the key of every training checklist this person should have. */
  private async ensureTrainingChecklists(session: SessionUser, individualId: string) {
    const person = await this.individualRecord(individualId);
    if (!person) return [];
    const userIds = await this.trainingRosterUserIds(session, individualId, person.siteId);
    if (!userIds.length) return [];
    const { data: obligationRows } = await this.client
      .from("obligations")
      .select("id, kind, mode, title, enabled")
      .eq("individual_id", individualId);
    const lines = trainingLinesFromObligations((obligationRows ?? []).map(mapObligation));
    const { data: existing } = await this.client
      .from("training_checklists")
      .select("staff_user_id")
      .eq("individual_id", individualId);
    const have = new Set((existing ?? []).map((row) => row.staff_user_id as string));
    const { data: profiles } = await this.client.from("profiles").select("id, full_name").in("id", userIds);
    const nameById = new Map((profiles ?? []).map((entry) => [entry.id as string, String(entry.full_name)]));
    const roster = userIds.filter((userId) => nameById.has(userId));
    const wanted = checklistKeys(individualId, roster);
    const toInsert = roster
      .filter((userId) => !have.has(userId))
      .map((userId) => ({
        agency_id: session.agencyId,
        individual_id: individualId,
        staff_user_id: userId,
        staff_name: nameById.get(userId)!,
        document_version_id: null,
        items: lines,
      }));
    if (!toInsert.length) return wanted;
    const { error } = await this.client.from("training_checklists").insert(toInsert);
    throwIf(error, "Could not set up training checklists.");
    return wanted;
  }

  async resetWorkspace() {
    throw new Error("Hosted workspaces cannot be reset from the browser.");
  }

  private async requireSession() {
    const session = await this.getSession();
    if (!session) throw new Error("Sign in to continue.");
    return session;
  }

  private async requirePrivileged() {
    const session = await this.requireSession();
    if (!isPrivileged(session.role)) {
      throw new Error("You do not have permission to do that.");
    }
    return session;
  }

  private requirePermission(session: SessionUser, key: PermissionKey) {
    if (!hasPermission(session, key)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private requirePlatformOperator(session: SessionUser) {
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can manage AI settings.");
    }
  }

  private async sessionFromUser(
    userId: string,
    email: string,
  ): Promise<SessionUser | null> {
    // SECURITY DEFINER so a valid Auth user is not told they have no agency
    // when memberships RLS cannot see their own row yet.
    const { data: context, error } = await this.client.rpc("login_context");
    if (isEndedSessionError(error)) return null;
    const ctx = (context ?? {}) as {
      profile?: Record<string, unknown> | null;
      membership?: Record<string, unknown> | null;
      agency?: Record<string, unknown> | null;
    };
    let profile = ctx.profile
      ? {
          id: String(ctx.profile.id),
          full_name: String(ctx.profile.full_name ?? ""),
          email: String(ctx.profile.email ?? email),
          job_title: String(ctx.profile.job_title ?? ""),
          username: String(ctx.profile.username ?? ""),
          must_change_password: Boolean(ctx.profile.must_change_password),
          platform_admin: Boolean(ctx.profile.platform_admin),
        }
      : null;
    let membership = ctx.membership
      ? {
          agency_id: String(ctx.membership.agency_id),
          role: String(ctx.membership.role),
          role_key: String(ctx.membership.role_key ?? ctx.membership.role),
          site_id: (ctx.membership.site_id as string | null) ?? null,
          expires_on: ctx.membership.expires_on,
        }
      : null;
    let agency = ctx.agency
      ? {
          id: String(ctx.agency.id),
          name: String(ctx.agency.name ?? "Agency"),
          agency_code: String(ctx.agency.agency_code ?? ""),
          status: String(ctx.agency.status ?? "active"),
          provisioned_by: ctx.agency.provisioned_by,
        }
      : null;

    if (!profile) {
      const { data } = await this.client
        .from("profiles")
        .select("id, full_name, email, job_title, username, must_change_password, home_agency_id, platform_admin")
        .eq("id", userId)
        .maybeSingle();
      profile = data
        ? {
            id: data.id,
            full_name: data.full_name,
            email: data.email,
            job_title: data.job_title,
            username: data.username ?? "",
            must_change_password: Boolean(data.must_change_password),
            platform_admin: Boolean(data.platform_admin),
          }
        : null;
    }
    if (!membership) {
      const { data } = await this.client
        .from("memberships")
        .select("agency_id, role, role_key, site_id, expires_on")
        .eq("user_id", userId)
        .limit(1)
        .maybeSingle();
      membership = data
        ? {
            agency_id: data.agency_id,
            role: String(data.role),
            role_key: String(data.role_key ?? data.role),
            site_id: data.site_id,
            expires_on: data.expires_on,
          }
        : null;
    }
    if (!profile || !membership) return null;
    if (
      membership.expires_on &&
      String(membership.expires_on).slice(0, 10) < centralTodayIso()
    ) {
      return null;
    }
    if (!agency) {
      const { data } = await this.client
        .from("agencies")
        .select("id, name, agency_code, status, provisioned_by")
        .eq("id", membership.agency_id)
        .maybeSingle();
      agency = data
        ? {
            id: data.id,
            name: data.name,
            agency_code: data.agency_code,
            status: data.status,
            provisioned_by: data.provisioned_by,
          }
        : null;
    }
    const agencyId = membership.agency_id;
    const roleKey = String(membership.role_key ?? membership.role);
    this.reference.belongTo({
      userId: profile.id,
      agencyId,
      as: [roleKey, membership.role, membership.site_id, profile.must_change_password, profile.platform_admin, agency?.status].join(" "),
    });
    const { data: identity } = await this.reference.read(agencyId, "identity", () => this.client
      .from("agencies")
      .select("address, phone, email, provider_type, license_number, timezone")
      .eq("id", agencyId)
      .maybeSingle());
    const { data: agencyRole } = await this.client
      .from("agency_roles")
      .select("permissions")
      .eq("agency_id", membership.agency_id)
      .eq("template_key", roleKey)
      .maybeSingle();
    // Per-person grants (hr_staff_permission_grants) join the session; the
    // database honours the same rows. One read covers every kind, and a
    // failed read simply leaves the grants off — it never widens access or
    // blocks sign-in.
    const personalGrants = await this.activePersonalGrants(membership.agency_id, profile.id);
    const grantedKeys = personalGrants.map((grant) => String(grant.permission_key));
    // QA AUDITOR GRANT: an administrator-given qa.audit grant (eligible roles only).
    const qaAuditorGrant =
      !qaAuditorGrantProblem(roleKey) && grantedKeys.includes("qa.audit");
    const permissions: PermissionMap = withQaAuditorGrant(
      {
        ...((agencyRole?.permissions as PermissionMap) ?? defaultPermissions(roleKey)),
        // ISP workflow P1: per-person grants of the pipeline permissions
        // (the staffer may read their own grants; has_permission() honors them).
        ...pipelineGrantOverlay(personalGrants),
      },
      roleKey,
      qaAuditorGrant,
    );
    // T110: capabilities an administrator grants to one person
    // (activity.read) open the same surfaces as a role grant
    // (private.can_read_activity_log honours the same rows).
    for (const key of grantedKeys) {
      if (isPersonGrantableKey(key)) permissions[key] = true;
    }
    return {
      userId: profile.id,
      email: profile.email || email,
      username: profile.username ?? "",
      fullName: profile.full_name,
      jobTitle: profile.job_title,
      role: asRole(membership.role),
      roleKey,
      agencyId: membership.agency_id,
      agencyName: agency?.name ?? "Agency",
      agencyIdentity: identity ? agencyIdentityFromRow(identity) : undefined,
      agencyCode: agency?.agency_code ?? "",
      siteId: membership.site_id,
      mustChangePassword: Boolean(profile.must_change_password),
      expiresOn: membership.expires_on ? String(membership.expires_on).slice(0, 10) : null,
      permissions,
      platformAdmin: Boolean(profile.platform_admin),
      agencyProvisionedBy: agency?.provisioned_by === "self" || agency?.provisioned_by === "platform"
        ? agency.provisioned_by
        : undefined,
      agencyStatus:
        agency?.status === "pending" || agency?.status === "rejected"
          ? agency.status
          : "active",
    };
  }

  /**
   * T110: this person's active per-person grants (hr_staff_permission_grants;
   * the select policy shows a person their own rows). A failed read never
   * blocks sign-in — it only withholds the extra surface; the database check
   * is the enforcement either way.
   */
  private async activePersonalGrants(
    agencyId: string,
    userId: string,
  ): Promise<{ permission_key: unknown }[]> {
    try {
      const { data, error } = await this.client
        .from("hr_staff_permission_grants")
        .select("permission_key")
        .eq("agency_id", agencyId)
        .eq("staff_id", userId)
        .is("revoked_at", null);
      return error ? [] : ((data ?? []) as { permission_key: unknown }[]);
    } catch {
      return [];
    }
  }

  private async audit(
    session: SessionUser,
    action: string,
    detail: string,
    targetType: string,
    targetId?: string,
  ) {
    const { error } = await this.client.from("audit_events").insert({
      agency_id: session.agencyId,
      actor_id: session.userId,
      action,
      target_type: targetType,
      target_id: targetId ?? null,
      detail,
    });
    throwIf(error, "Could not write the audit event.");
  }

  /**
   * An audit write that follows a record that is ALREADY saved. If it
   * fails, the save must not be reported as failed (the person would
   * re-enter it and create a duplicate); the failure is logged instead.
   * Used for the T555 health-log create/edit Activity rows.
   */
  private async auditAfterSave(
    session: SessionUser,
    action: string,
    detail: string,
    targetType: string,
    targetId?: string,
  ) {
    try {
      await this.audit(session, action, detail, targetType, targetId);
    } catch (err) {
      console.error("[audit] could not write", action, err);
    }
  }

  private async profileName(userId: string | null) {
    if (!userId) return "Unassigned";
    const { data } = await this.client
      .from("profiles")
      .select("full_name")
      .eq("id", userId)
      .maybeSingle();
    return data?.full_name ?? "Unassigned";
  }

  private async siteName(siteId: string) {
    const { data } = await this.client
      .from("sites")
      .select("name")
      .eq("id", siteId)
      .maybeSingle();
    return data?.name ?? "Unknown site";
  }

  private async versionIdFromSource(source: string) {
    const { data: versions } = await this.client
      .from("document_versions")
      .select("id, version_label, document_id");
    const { data: documents } = await this.client.from("documents").select("id, title");
    const match = (versions ?? []).find((version) => {
      const document = (documents ?? []).find((d) => d.id === version.document_id);
      return `${document?.title} · ${version.version_label}` === source;
    });
    return match?.id ?? null;
  }

  // ===== LIFEPATH-P2 HOSTED (training engine) =====
  private mapTrainingLine(row: Record<string, unknown>): TrainingLine {
    return {
      id: String(row.id),
      userId: String(row.user_id),
      topicId: String(row.topic_id),
      individualId: (row.individual_id as string | null) ?? null,
      siteId: (row.site_id as string | null) ?? null,
      source: row.source as TrainingLine["source"],
      status: row.status as TrainingLine["status"],
      dueOn: row.due_on ? String(row.due_on).slice(0, 10) : null,
      titleSnapshot: (row.title_snapshot as string | null) ?? null,
    };
  }

  /** The whole stored row (assignTraining returns it). */
  private mapTrainingRequirement(row: Record<string, unknown>): TrainingRequirement {
    return {
      ...this.mapTrainingLine(row),
      agencyId: String(row.agency_id),
      planVersionId: (row.plan_version_id as string | null) ?? null,
      delegationId: (row.delegation_id as string | null) ?? null,
      createdAt: String(row.created_at),
      templateVersion: row.template_version == null ? null : Number(row.template_version),
    };
  }

  private mapTrainingSignoff(row: Record<string, unknown>): TrainingSignoff {
    return {
      id: String(row.id),
      requirementId: String(row.requirement_id),
      initials: String(row.initials),
      signedOn: String(row.signed_on).slice(0, 10),
      na: Boolean(row.na),
      naReason: (row.na_reason as string | null) ?? null,
      // Rows written before per-line e-initials carry no version.
      signoffVersion: Number(row.signoff_version ?? 1),
      trainerName: String(row.trainer_name),
      trainerUserId: (row.trainer_user_id as string | null) ?? null,
      signedByUserId: (row.signed_by_user_id as string | null) ?? null,
      selfTraining: Boolean(row.self_training),
      method: (row.method as TrainingSignoff["method"]) ?? null,
      hoursTotal: Number(row.hours_total ?? 0),
      hoursWithHm: Number(row.hours_with_hm ?? 0),
      competencyText: (row.competency_text as string | null) ?? null,
      observerName: (row.observer_name as string | null) ?? null,
      observerSignature: (row.observer_signature as string | null) ?? null,
      evidenceRef: (row.evidence_ref as string | null) ?? null,
      renewalRule: (row.renewal_rule as string | null) ?? null,
      nextDueOn: row.next_due_on ? String(row.next_due_on).slice(0, 10) : null,
      createdAt: String(row.created_at),
    };
  }

  private mapTrainingCountersignature(row: Record<string, unknown>): TrainingCountersignature {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      userId: String(row.user_id),
      siteId: String(row.site_id),
      staffSignatureName: (row.staff_signature_name as string | null) ?? null,
      staffSignatureMark: (row.staff_signature_mark as string | null) ?? null,
      staffSignedAt: (row.staff_signed_at as string | null) ?? null,
      hmSignatureName: (row.hm_signature_name as string | null) ?? null,
      hmSignatureMark: (row.hm_signature_mark as string | null) ?? null,
      hmSignedAt: (row.hm_signed_at as string | null) ?? null,
      acknowledgmentText: (row.acknowledgment_text as string | null) ?? null,
      templateVersion: row.template_version == null ? null : Number(row.template_version),
    };
  }

  private mapTrainingSession(row: Record<string, unknown>): TrainingSession {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      userId: String(row.user_id),
      siteId: String(row.site_id),
      sessionDate: String(row.session_date).slice(0, 10),
      hours: Number(row.hours ?? 0),
      hoursWithHm: Number(row.hours_with_hm ?? 0),
      trainerUserId: String(row.trainer_user_id),
      trainerName: String(row.trainer_name ?? ""),
      sessionType: row.session_type as TrainingSession["sessionType"],
      notes: (row.notes as string | null) ?? null,
      recordedByUserId: String(row.recorded_by),
      createdAt: String(row.created_at),
      voidedAt: (row.voided_at as string | null) ?? null,
      voidReason: (row.void_reason as string | null) ?? null,
    };
  }

  /** T269: a training_courses row. */
  private mapTrainingCourse(row: Record<string, unknown>): TrainingCourse {
    const text = (value: unknown) => (value == null ? null : String(value));
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      title: String(row.title ?? ""),
      description: String(row.description ?? ""),
      category: String(row.category ?? "General"),
      creditHours: Number(row.credit_hours ?? 0),
      deliveryType: row.delivery_type as TrainingCourse["deliveryType"],
      status: row.status as TrainingCourse["status"],
      createdByUserId: String(row.created_by),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at ?? row.created_at),
      publishedAt: text(row.published_at),
      archivedAt: text(row.archived_at),
    };
  }

  /** T269: a training_course_assignments row. */
  private mapTrainingCourseAssignment(row: Record<string, unknown>): TrainingCourseAssignment {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      courseId: String(row.course_id),
      userId: String(row.user_id),
      dueOn: row.due_on == null ? null : String(row.due_on).slice(0, 10),
      assignedByUserId: String(row.assigned_by),
      assignedByName: String(row.assigned_by_name ?? ""),
      assignedAt: String(row.assigned_at),
    };
  }

  /** T269: a training_course_completions row. */
  private mapTrainingCourseCompletion(row: Record<string, unknown>): TrainingCourseCompletion {
    const text = (value: unknown) => (value == null ? null : String(value));
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      courseId: String(row.course_id),
      userId: String(row.user_id),
      completedOn: String(row.completed_on).slice(0, 10),
      courseTitle: String(row.course_title ?? ""),
      deliveryType: row.delivery_type as TrainingCourseCompletion["deliveryType"],
      hoursCredited: Number(row.hours_credited ?? 0),
      hoursWithHm: Number(row.hours_with_hm ?? 0),
      trainerUserId: text(row.trainer_user_id),
      trainerName: text(row.trainer_name),
      attestation: text(row.attestation),
      recordedByUserId: String(row.recorded_by),
      recordedByName: String(row.recorded_by_name ?? ""),
      recordedAt: String(row.recorded_at),
      voidedAt: text(row.voided_at),
      voidedByUserId: text(row.voided_by),
      voidReason: text(row.void_reason),
    };
  }

  /** D41: a training_hours_waivers row. */
  private mapTrainingHoursWaiver(row: Record<string, unknown>): TrainingHoursWaiver {
    const text = (value: unknown) => (value == null ? null : String(value));
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      userId: String(row.user_id),
      periodStart: String(row.period_start).slice(0, 10),
      periodEnd: String(row.period_end).slice(0, 10),
      reason: String(row.reason ?? ""),
      hoursTotalAtWaiver: Number(row.hours_total_at_waiver ?? 0),
      hoursWithHmAtWaiver: Number(row.hours_with_hm_at_waiver ?? 0),
      minHoursAtWaiver: Number(row.min_hours_at_waiver ?? 0),
      minHmHoursAtWaiver: Number(row.min_hm_hours_at_waiver ?? 0),
      waivedByUserId: String(row.waived_by),
      waivedByName: String(row.waived_by_name ?? ""),
      waivedAt: String(row.waived_at),
      revokedAt: text(row.revoked_at),
      revokedByUserId: text(row.revoked_by),
      revokedByName: text(row.revoked_by_name),
      revokeReason: text(row.revoke_reason),
    };
  }

  private mapTrainingReturn(row: Record<string, unknown>): TrainingSheetReturn {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      userId: String(row.user_id),
      siteId: String(row.site_id),
      reason: String(row.reason),
      requirementIds: ((row.requirement_ids as string[] | null) ?? []).map(String),
      returnedByUserId: String(row.returned_by),
      returnedByName: String(row.returned_by_name ?? ""),
      returnedAt: String(row.returned_at),
      resolvedAt: (row.resolved_at as string | null) ?? null,
    };
  }

  private mapTrainingRecord(row: Record<string, unknown>): TrainingSheetRecord {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      userId: String(row.user_id),
      siteId: String(row.site_id),
      version: Number(row.version),
      snapshot: row.snapshot as TrainingSheetSnapshot,
      contentHash: String(row.content_hash),
      approvedByUserId: String(row.approved_by),
      approvedAt: String(row.approved_at),
    };
  }

  private mapTrainingTemplate(row: Record<string, unknown>): TrainingTemplateSettings {
    return {
      agencyId: String(row.agency_id),
      version: Number(row.version),
      policyRefs: (row.policy_refs as Record<string, string> | null) ?? {},
      itemWording: (row.item_wording as Record<string, string> | null) ?? {},
      acknowledgmentText: String(row.acknowledgment_text),
      savedByName: (row.saved_by_name as string | null) ?? null,
      savedAt: (row.saved_at as string | null) ?? null,
    };
  }

  /** The agency's current checklist template (built-in when none saved). */
  private async p2Template(agencyId: string): Promise<TrainingTemplateSettings> {
    const { data, error } = await this.client
      .from("training_template_versions")
      .select("*")
      .eq("agency_id", agencyId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return builtInTemplate(agencyId);
    return this.mapTrainingTemplate(data as Record<string, unknown>);
  }

  /** The agency's in-ratio hour minimums (rule store; defaults 20 / 8). */
  private async p2ChecklistDueOn(session: SessionUser): Promise<string> {
    try {
      const store = createRulesStore({
        userId: session.userId,
        fullName: session.fullName,
        isOperator: Boolean(session.platformAdmin),
        adminOfAgencyId: session.roleKey === "administrator" ? session.agencyId : null,
        memberOfAgencyIds: [session.agencyId],
      });
      return trainingDueOnFrom(await store.effectiveRules(session.agencyId), centralTodayIso());
    } catch {
      return trainingDueOnFrom(null, centralTodayIso());
    }
  }

  /**
   * Internal generator — no permission check; callers gate access. Returns the
   * saved rows: their ids, or every column when `columns` asks for them. The
   * ids are still read back (not return=minimal) because the database refuses
   * an insert whose rows the caller may not read, and that must not change.
   */
  private async p2GenerateTraining(input: {
    agencyId: string;
    userId: string;
    siteId: string | null;
    individualId: string | null;
    source: TrainingRequirement["source"];
    planVersionId?: string | null;
    delegationId?: string | null;
    topicIds: string[];
    dueOn?: string | null;
  }, columns: "id" | "*" = "id"): Promise<Record<string, unknown>[]> {
    const { data: existing } = await this.client
      .from("training_requirements")
      .select("topic_id, site_id, individual_id")
      .eq("agency_id", input.agencyId)
      .eq("user_id", input.userId);
    const seen = new Set(
      (existing ?? []).map(
        (row) =>
          `${String(row.topic_id)}|${String(row.site_id ?? "")}|${String(row.individual_id ?? "")}`,
      ),
    );
    const template = await this.p2Template(input.agencyId);
    let individualName: string | null = null;
    if (input.individualId) {
      const { data: person } = await this.client
        .from("individuals")
        .select("full_name")
        .eq("id", input.individualId)
        .maybeSingle();
      individualName = (person as { full_name?: string } | null)?.full_name ?? null;
    }
    const rows = input.topicIds
      .filter((topicId) => TRAINING_TOPIC_BY_ID[topicId])
      .filter((topicId) => {
        const key = `${topicId}|${input.siteId ?? ""}|${input.individualId ?? ""}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((topicId) => ({
        agency_id: input.agencyId,
        user_id: input.userId,
        topic_id: topicId,
        individual_id: input.individualId,
        site_id: input.siteId,
        source: input.source,
        plan_version_id: input.planVersionId ?? null,
        delegation_id: input.delegationId ?? null,
        status: "pending",
        due_on: input.dueOn ?? null,
        // Frozen wording (the agency's template as of now). The DB trigger
        // training_lines_reopen_sheet reopens an approved sheet for new lines.
        title_snapshot: renderTemplateTitle(TRAINING_TOPIC_BY_ID[topicId], template, individualName),
        template_version: template.version,
      }));
    if (rows.length === 0) return [];
    const { data, error } = await this.client
      .from("training_requirements")
      .insert(rows)
      .select(columns);
    throwIf(error, "Could not generate training lines.");
    return (data ?? []) as unknown as Record<string, unknown>[];
  }

  /** LIFEPATH-P2 hook target: full checklist when a staff member is assigned. */
  private async p2GenerateForNewAssignment(
    session: SessionUser,
    userId: string,
    individual: { id: string; site_id: string; full_name: string },
  ) {
    const siteCreated = await this.p2GenerateTraining({
      agencyId: session.agencyId,
      userId,
      siteId: individual.site_id,
      individualId: null,
      source: "checklist",
      topicIds: siteChecklistTopics().map((topic) => topic.id),
    });
    const individualCreated = await this.p2GenerateTraining({
      agencyId: session.agencyId,
      userId,
      siteId: individual.site_id,
      individualId: individual.id,
      source: "checklist",
      topicIds: individualChecklistTopics().map((topic) => topic.id),
    });
    const total = siteCreated.length + individualCreated.length;
    if (total > 0) {
      await this.audit(
        session,
        "training.assigned",
        `${total} training lines generated for ${await this.profileName(userId)} at ${individual.full_name}`,
        "training_requirement",
      );
    }
  }

  /** LIFEPATH-P2 hook target: targeted retraining when a plan version goes active. */
  private async p2GeneratePlanRetraining(
    session: SessionUser,
    individualId: string,
    siteId: string,
    individualName: string,
    versionId: string,
  ) {
    const { data: assignments } = await this.client
      .from("staff_assignments")
      .select("user_id")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId);
    const userIds = [...new Set((assignments ?? []).map((row) => String(row.user_id)))];
    if (userIds.length === 0) return;
    let total = 0;
    for (const userId of userIds) {
      total += (
        await this.p2GenerateTraining({
          agencyId: session.agencyId,
          userId,
          siteId,
          individualId,
          source: "plan_version",
          planVersionId: versionId,
          topicIds: planUpdateRetrainingTopicIds(),
        })
      ).length;
    }
    if (total > 0) {
      await this.audit(
        session,
        "training.retraining_assigned",
        `${total} retraining lines generated for a new active plan version (${individualName})`,
        "document_version",
        versionId,
      );
    }
  }

  async listTrainingTopics(scope?: "agency" | "site"): Promise<TrainingTopic[]> {
    await this.requireSession();
    return scope ? TRAINING_TOPICS.filter((topic) => topic.scope === scope) : [...TRAINING_TOPICS];
  }

  async assignTraining(input: AssignTrainingInput): Promise<TrainingRequirement[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "hr.view_staff");
    const { data: membership, error: memberError } = await this.client
      .from("memberships")
      .select("user_id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", input.userId)
      .maybeSingle();
    throwIf(memberError, "Could not verify that staff member.");
    if (!membership) throw new Error("That staff member is not in this agency.");
    const siteId = input.siteId ?? null;
    const individualId = input.individualId ?? null;
    let created: Record<string, unknown>[];
    if (input.source === "checklist" && !input.topicIds) {
      // The agency's completion window sets the due date unless one was given.
      input = { ...input, dueOn: input.dueOn ?? (await this.p2ChecklistDueOn(session)) };
      // Sections 1–5 once per staff per site; section 6 once per staff per individual.
      created = await this.p2GenerateTraining({
        agencyId: session.agencyId,
        userId: input.userId,
        siteId,
        individualId: null,
        source: "checklist",
        topicIds: siteChecklistTopics().map((topic) => topic.id),
        dueOn: input.dueOn ?? null,
      }, "*");
      if (individualId) {
        created = created.concat(
          await this.p2GenerateTraining({
            agencyId: session.agencyId,
            userId: input.userId,
            siteId,
            individualId,
            source: "checklist",
            topicIds: individualChecklistTopics().map((topic) => topic.id),
            dueOn: input.dueOn ?? null,
          }, "*"),
        );
      }
    } else {
      const topicIds = input.topicIds ?? [];
      if (topicIds.length === 0) throw new Error("Choose at least one training topic.");
      created = await this.p2GenerateTraining({
        agencyId: session.agencyId,
        userId: input.userId,
        siteId,
        individualId,
        source: input.source,
        planVersionId: input.planVersionId ?? null,
        delegationId: input.delegationId ?? null,
        topicIds,
        dueOn: input.dueOn ?? null,
      }, "*");
    }
    await this.audit(
      session,
      "training.assigned",
      `${created.length} training lines assigned to ${await this.profileName(input.userId)} (${input.source})`,
      "training_requirement",
    );
    return created.map((row) => this.mapTrainingRequirement(row));
  }

  private async p2RequirementView(
    requirement: TrainingLine,
    signoffsByRequirement: Map<string, TrainingSignoff>,
    individualNames: Map<string, string>,
    today: string,
  ): Promise<TrainingRequirementView> {
    const topic = TRAINING_TOPIC_BY_ID[requirement.topicId];
    const individualName = requirement.individualId
      ? (individualNames.get(requirement.individualId) ?? null)
      : null;
    const signoff = signoffsByRequirement.get(requirement.id) ?? null;
    return {
      ...requirement,
      topicTitle: requirement.titleSnapshot ?? renderTopicTitle(topic, individualName),
      section: topic?.section ?? 5,
      perIndividual: topic?.perIndividual ?? false,
      individualName,
      signoff,
      // A saved non-N/A sign-off is the completion record: a DSP's own
      // status update is filtered by RLS (training_requirements_update is
      // manager-only), so the stored column alone can lag the sign-off.
      resolvedStatus: resolveRequirementStatus(
        lineStatusWithSignoff(requirement.status, signoff),
        requirement.dueOn,
        today,
      ),
    };
  }

  /**
   * Medication-administration clearance gate (see ./medClearance): a DSP
   * whose training is not cleared — including a hire with no training
   * record at all — cannot record doses. Keys off the same
   * staffTrainingProfileFor().clearedForInRatio that renders the Training
   * page's NOT CLEARED state. Oversight roles return at once.
   */
  private async assertMedAdministrationCleared(
    session: SessionUser,
  ): Promise<void> {
    if (!roleRequiresMedClearance(session.roleKey)) return;
    // Chart checklists never feed clearance, so the dose path skips them.
    const profile = await this.staffTrainingProfileFor(session, session.userId, {
      chartChecklists: false,
    });
    if (!profile.clearedForInRatio) {
      throw new Error(medAdminClearanceMessage(profile));
    }
  }

  async getStaffTrainingProfile(userId: string): Promise<StaffTrainingProfile> {
    const session = await this.requireSession();
    // Own profile is always readable; another staffer's needs
    // the roster rule: canViewTrainingRoster (hr.view_staff, the PM, the
    // auditor read path) or a training-oversight role (batch 25).
    // D41: an RN (training.waive_hours) must reach a shortfall to waive it.
    if (
      session.userId !== userId &&
      !canViewTrainingRoster(session) &&
      !canOverseeTraining(session.roleKey) &&
      !canWaiveTrainingHours(session)
    ) {
      this.requirePermission(session, "hr.view_staff");
    }
    return this.staffTrainingProfileFor(session, userId);
  }

  /**
   * The profile computation behind getStaffTrainingProfile, split out so
   * internal gates (medication-administration clearance) can evaluate the
   * CALLER's own clearance against an already-resolved session instead of
   * round-tripping requireSession().
   */
  private async staffTrainingProfileFor(
    session: SessionUser,
    userId: string,
    opts: { chartChecklists?: boolean } = {},
  ): Promise<StaffTrainingProfile> {
    const fullName = await this.profileName(userId);
    const today = centralTodayIso();
    const { data: reqRows, error: reqError } = await this.client
      .from("training_requirements")
      .select(TRAINING_LINE_COLUMNS)
      .eq("agency_id", session.agencyId)
      .eq("user_id", userId)
      .order("created_at", { ascending: true });
    throwIf(reqError, "Could not load training lines.");
    const requirements = (reqRows ?? []).map((row) => this.mapTrainingLine(row));
    const requirementIds = requirements.map((row) => row.id);
    const { data: signoffRows } = requirementIds.length
      ? await this.client.from("training_signoffs").select("*").in("requirement_id", requirementIds)
      : { data: [] as Record<string, unknown>[] };
    const signoffs = ((signoffRows ?? []) as Record<string, unknown>[]).map((row) =>
      this.mapTrainingSignoff(row),
    );
    const signoffsByRequirement = new Map(signoffs.map((row) => [row.requirementId, row]));
    // The in-home checklists on Individuals' charts — the same
    // training_checklists rows the chart's "Assigned staff" card shows and
    // the signing flow writes. Read here so the profile reflects them
    // (RLS: the staffer's own rows, hr.view_staff, or the Individual's
    // readers — the same audience allowed to open this profile).
    const { data: checklistRows, error: checklistError } =
      opts.chartChecklists === false
        ? { data: [] as Record<string, unknown>[], error: null }
        : await this.client
            .from("training_checklists")
            .select("*")
            .eq("agency_id", session.agencyId)
            .eq("staff_user_id", userId);
    throwIf(checklistError, "Could not load chart training checklists.");
    const chartRows = ((checklistRows ?? []) as Record<string, unknown>[]).map((row) =>
      mapTrainingChecklist(row),
    );
    const individualIds = [
      ...new Set(requirements.map((row) => row.individualId).filter(Boolean)),
    ] as string[];
    const lookupIds = [...new Set([...individualIds, ...chartRows.map((row) => row.individualId)])];
    const { data: people } = lookupIds.length
      ? await this.client.from("individuals").select("id, full_name, site_id").in("id", lookupIds)
      : { data: [] as { id: string; full_name: string; site_id: string | null }[] };
    const peopleRows = (people ?? []) as { id: string; full_name: string; site_id: string | null }[];
    const individualNames = new Map(peopleRows.map((row) => [row.id, row.full_name]));
    const chartChecklists = chartChecklistViews(
      chartRows,
      new Map(
        peopleRows.map((row) => [row.id, { fullName: row.full_name, siteId: row.site_id ?? null }]),
      ),
    );
    const views: TrainingRequirementView[] = [];
    for (const requirement of requirements) {
      views.push(
        await this.p2RequirementView(requirement, signoffsByRequirement, individualNames, today),
      );
    }
    const { data: counterRows } = await this.client
      .from("training_countersignatures")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("user_id", userId);
    const countersignatures = ((counterRows ?? []) as Record<string, unknown>[]).map((row) =>
      this.mapTrainingCountersignature(row),
    );
    const fetchRows = async (table: string) => {
      const { data } = await this.client
        .from(table)
        .select("*")
        .eq("agency_id", session.agencyId)
        .eq("user_id", userId);
      return (data ?? []) as Record<string, unknown>[];
    };
    const [sessionRows, returnRows, recordRows, waiverRows, completionRows] = await Promise.all([
      fetchRows("training_sessions"),
      fetchRows("training_sheet_returns"),
      fetchRows("training_sheet_records"),
      fetchRows("training_hours_waivers"),
      // T269: catalog completions — their hours join the recorded total, as
      // private.training_hours_of() counts them (D55: recorded, never gating).
      fetchRows("training_course_completions"),
    ]);
    const sessions = sessionRows.map((row) => this.mapTrainingSession(row));
    const siteIds = [
      ...new Set([
        ...requirements.map((row) => row.siteId).filter(Boolean),
        ...countersignatures.map((row) => row.siteId),
        ...sessions.map((row) => row.siteId),
        ...chartChecklists.map((row) => row.siteId).filter(Boolean),
      ]),
    ] as string[];
    const { data: siteRows } = siteIds.length
      ? await this.client.from("sites").select("id, name").in("id", siteIds)
      : { data: [] as { id: string; name: string }[] };
    const siteNameById = new Map(
      ((siteRows ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
    );
    return buildTrainingProfile({
      userId,
      fullName,
      requirements: views,
      countersignatures,
      siteNameById,
      individualNames: individualIds.map((id) => ({
        id,
        fullName: individualNames.get(id) ?? "Unknown",
      })),
      sessions,
      returns: returnRows.map((row) => this.mapTrainingReturn(row)),
      records: recordRows.map((row) => this.mapTrainingRecord(row)),
      chartChecklists,
      hoursWaivers: waiverRows.map((row) => this.mapTrainingHoursWaiver(row)),
      courseCompletions: completionRows.map((row) => this.mapTrainingCourseCompletion(row)),
    });
  }

  async listStaffNeedingClearance(siteId?: string): Promise<StaffClearanceRow[]> {
    const session = await this.requireSession();
    // Roster read: canViewTrainingRoster (hr.view_staff, the PM, the auditor
    // read path) or a training-oversight role (batch 25). Rows come from
    // staff memberships, scoped by trainingRosterEntries (batches 195-197).
    if (
      !canViewTrainingRoster(session) &&
      !canOverseeTraining(session.roleKey) &&
      !canWaiveTrainingHours(session)
    )
      this.requirePermission(session, "hr.view_staff");
    const { data: memberRows, error: memberError } = await this.client
      .from("memberships")
      .select("user_id, site_id, expires_on")
      .eq("agency_id", session.agencyId);
    throwIf(memberError, "Could not load staff training.");
    // Assignments only decide house membership for a site-scoped view; an
    // agency-wide viewer with no site filter gets everyone regardless.
    const needsAssignments = Boolean(siteId) || !isAgencyWideViewer(session);
    const [assignments, individualRefs] = needsAssignments
      ? await Promise.all([
          this.agencyAssignments(session.agencyId),
          this.agencyIndividualRefs(session.agencyId),
        ])
      : [[], []];
    const entries = trainingRosterEntries({
      session,
      memberships: ((memberRows ?? []) as Record<string, unknown>[]).map((row) => ({
        userId: String(row.user_id),
        siteId: (row.site_id as string | null) ?? null,
        expiresOn: (row.expires_on as string | null | undefined) ?? null,
      })),
      assignments,
      individualSiteById: new Map(individualRefs.map((row) => [row.id, row.siteId])),
      today: todayIso(),
      siteId,
    });
    const labelSiteIds = [...new Set(entries.flatMap((entry) => entry.siteIds))];
    const { data: siteRows } = labelSiteIds.length
      ? await this.client.from("sites").select("id, name").in("id", labelSiteIds)
      : { data: [] as { id: string; name: string }[] };
    const siteNameById = new Map(
      ((siteRows ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]),
    );
    // Read every staff member's training at once (each read is
    // independent); the list once took ~5 seconds one person at a time.
    const profiles = await Promise.all(
      entries.map(({ userId }) => this.getStaffTrainingProfile(userId)),
    );
    const rows: StaffClearanceRow[] = [];
    for (const [index, { userId, siteIds }] of entries.entries()) {
      const profile = profiles[index];
      rows.push({
        userId,
        fullName: profile.fullName,
        // Checklist sites first; a staffer with no training assigned yet is
        // labelled by their house so the row still says where they work.
        siteName: siteId
          ? (siteNameById.get(siteId) ?? "Unknown site")
          : profile.siteNames.length > 0
            ? profile.siteNames.join(", ")
            : siteIds.map((id) => siteNameById.get(id) ?? "Unknown site").join(", ") ||
              "No site assigned",
        clearedForInRatio: profile.clearedForInRatio,
        gateReasons: profile.gateReasons,
        pendingCount: profile.counts.pending,
        overdueCount: profile.counts.overdue,
        hoursTotal: profile.hoursTotal,
        hoursWithHm: profile.hoursWithHm,
      });
    }
    rows.sort((a, b) => Number(a.clearedForInRatio) - Number(b.clearedForInRatio));
    return rows;
  }

  /**
   * App-level locked-sheet check: a house-manager countersignature freezes
   * signoff writes for that staffer+site (the RLS update policy rejects them
   * too, but this gives a clear message instead of a database error).
   */
  private async assertTrainingUnlocked(requirement: {
    userId: string;
    siteId: string | null;
  }) {
    if (requirement.siteId == null) return;
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("training_countersignatures")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", requirement.userId)
      .eq("site_id", requirement.siteId)
      .not("hm_signed_at", "is", null)
      .limit(1);
    throwIf(error, "Could not check the training sheet lock.");
    if ((data ?? []).length > 0) throw new Error(LOCKED_TRAINING_SHEET_MESSAGE);
  }

  /** Resolve a trainer id against the agency staff roster (no free text). */
  private async trainerNameOrThrow(session: SessionUser, trainerUserId: string) {
    const { data, error } = await this.client
      .from("profiles")
      .select("full_name,home_agency_id")
      .eq("id", trainerUserId)
      .maybeSingle();
    throwIf(error, "Could not verify the trainer.");
    if (!data || (data.home_agency_id as string) !== session.agencyId) {
      throw new Error("Choose the trainer from the staff roster.");
    }
    return String(data.full_name);
  }

  /** Map a lock-shaped database error to the friendly locked-sheet message. */
  private throwLockAware(error: { message: string } | null, fallback: string): never {
    if (error && /row-level security/i.test(error.message ?? "")) {
      throw new Error(LOCKED_TRAINING_SHEET_MESSAGE);
    }
    if (error) throwIf(error, fallback);
    throw new Error(fallback);
  }

  async initialRequirementLine(
    requirementId: string,
    input: RequirementLineSignoffInput,
  ): Promise<void> {
    const session = await this.requireSession();
    const { data: requirement, error } = await this.client
      .from("training_requirements")
      .select(TRAINING_LINE_COLUMNS)
      .eq("id", requirementId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(error, "Training line not found.");
    if (!requirement) throw new Error("Training line not found.");
    const mapped = this.mapTrainingLine(requirement);
    if (session.userId !== mapped.userId) this.requirePermission(session, "hr.view_staff");
    await this.assertTrainingUnlocked(mapped);
    await this.assertDocumentUnlocked(
      session,
      "training_checklist",
      trainingChecklistDocId(mapped.userId, mapped.siteId ?? ""),
    );
    const validated = validateTrainingLineInput(input);
    const trainerName = await this.trainerNameOrThrow(session, validated.trainerUserId);
    const selfTraining = validated.trainerUserId === mapped.userId;
    const payload = {
      initials: validated.initials,
      signed_on: validated.signedOn,
      na: false,
      na_reason: null,
      trainer_name: trainerName,
      trainer_user_id: validated.trainerUserId,
      signed_by_user_id: session.userId,
      self_training: selfTraining,
      method: input.method ?? null,
      hours_total: validated.hoursTotal,
      hours_with_hm: validated.hoursWithHm,
      competency_text: input.competencyText?.trim() || null,
      observer_name: input.observerName?.trim() || null,
      observer_signature: input.observerSignature?.trim() || null,
      evidence_ref: input.evidenceRef?.trim() || null,
      renewal_rule: input.renewalRule?.trim() || null,
      next_due_on:
        input.nextDueOn?.slice(0, 10) ??
        computeNextDueOn(input.renewalRule?.trim() ?? null, validated.signedOn),
    };
    const { data: existingSignoff } = await this.client
      .from("training_signoffs")
      .select("id, signoff_version")
      .eq("requirement_id", requirementId)
      .maybeSingle();
    if (existingSignoff) {
      // Correction edit of a completed line: allowed only on unlocked sheets
      // and only by roles that may update signoffs (mirrors RLS) — plus the
      // assigned trainee, who must be able to re-save their own line in order
      // to re-initial it. 13 CSR 65-3.050 attribution requires that only the
      // trainee initials their own lines, so the save path cannot lock them
      // out of the re-initial the stamp path demands.
      if (!canEditTrainingLine(session.roleKey) && session.userId !== mapped.userId) {
        throw new Error(
          "Only the assigned staff member, an administrator, house manager, or PM can edit a completed training line.",
        );
      }
      // Void-and-redo: the edit voids the previous initialing — the line must
      // be re-initialed, stamping a fresh versioned signature event. The old
      // version's event stays as history.
      const nextVersion = Number((existingSignoff as { signoff_version?: unknown }).signoff_version ?? 1) + 1;
      const { error: updateError } = await this.client
        .from("training_signoffs")
        .update({ ...payload, signoff_version: nextVersion })
        .eq("id", (existingSignoff as { id: string }).id);
      if (updateError) this.throwLockAware(updateError, "Could not save the sign-off.");
      const { error: updateStatusError } = await this.client
        .from("training_requirements")
        .update({ status: "complete" })
        .eq("id", requirementId);
      throwIf(updateStatusError, "Sign-off saved, but the line status could not be updated.");
      await this.audit(
        session,
        "training.line_edited",
        `${validated.initials} edited “${renderTopicTitle(TRAINING_TOPIC_BY_ID[mapped.topicId])}” for ${await this.profileName(mapped.userId)}`,
        "training_requirement",
        requirementId,
      );
      return;
    }
    const { error: insertError } = await this.client.from("training_signoffs").insert({
      agency_id: session.agencyId,
      requirement_id: requirementId,
      signoff_version: 1,
      ...payload,
    });
    throwIf(insertError, "Could not save the sign-off.");
    const { error: updateError } = await this.client
      .from("training_requirements")
      .update({ status: "complete" })
      .eq("id", requirementId);
    throwIf(updateError, "Sign-off saved, but the line status could not be updated.");
    await this.audit(
      session,
      "training.line_initialed",
      `${validated.initials} initialed “${renderTopicTitle(TRAINING_TOPIC_BY_ID[mapped.topicId])}” for ${await this.profileName(mapped.userId)}`,
      "training_requirement",
      requirementId,
    );
  }

  async waiveRequirementLine(requirementId: string, reason: string): Promise<void> {
    const session = await this.requireSession();
    const { data: requirement, error } = await this.client
      .from("training_requirements")
      .select(TRAINING_LINE_COLUMNS)
      .eq("id", requirementId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(error, "Training line not found.");
    if (!requirement) throw new Error("Training line not found.");
    const mapped = this.mapTrainingLine(requirement);
    // The staff member may mark their own line N/A with a reason; the House
    // Manager reviews it before countersigning.
    const ownLine = mapped.userId === session.userId;
    if (!ownLine) this.requirePermission(session, "hr.view_staff");
    await this.assertTrainingUnlocked(mapped);
    await this.assertDocumentUnlocked(
      session,
      "training_checklist",
      trainingChecklistDocId(mapped.userId, mapped.siteId ?? ""),
    );
    const { data: existingSignoff } = await this.client
      .from("training_signoffs")
      .select("id")
      .eq("requirement_id", requirementId)
      .maybeSingle();
    if (existingSignoff) throw new Error("This training line is already initialed.");
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Write the reason this line is N/A.");
    const { error: insertError } = await this.client.from("training_signoffs").insert({
      agency_id: session.agencyId,
      requirement_id: requirementId,
      initials: "N/A",
      signed_on: centralTodayIso(),
      na: true,
      na_reason: trimmed,
      signoff_version: 1,
      trainer_name: session.fullName,
      trainer_user_id: session.userId,
      signed_by_user_id: session.userId,
      self_training: false,
      method: null,
      hours_total: 0,
      hours_with_hm: 0,
      competency_text: null,
      observer_name: null,
      observer_signature: null,
      evidence_ref: null,
      renewal_rule: null,
      next_due_on: null,
    });
    throwIf(insertError, "Could not save the N/A.");
    // training_signoff_completes_line marks the line waived_na server-side
    // (staff cannot update requirement rows under RLS); managers set it too.
    if (!ownLine) {
      const { error: updateError } = await this.client
        .from("training_requirements")
        .update({ status: "waived_na" })
        .eq("id", requirementId);
      throwIf(updateError, "N/A saved, but the line status could not be updated.");
    }
    await this.audit(
      session,
      "training.line_waived",
      `N/A: “${renderTopicTitle(TRAINING_TOPIC_BY_ID[mapped.topicId])}” for ${await this.profileName(mapped.userId)} — ${trimmed}`,
      "training_requirement",
      requirementId,
    );
  }

  async requestTrainingCorrection(input: RequestTrainingCorrectionInput): Promise<void> {
    const session = await this.requireSession();
    if (!canRequestTrainingCorrection(session.roleKey)) {
      throw new Error(
        "Only an administrator or PM can request a training correction.",
      );
    }
    const reason = input.reason.trim();
    if (!reason) throw new Error("Write the reason for this correction.");
    const { data: counter, error: fetchError } = await this.client
      .from("training_countersignatures")
      .select("id, user_id, site_id")
      .eq("id", input.countersignatureId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(fetchError, "Training sheet not found.");
    if (!counter) throw new Error("Training sheet not found.");
    // Clearing the end-signature events unlocks the sheet: with no sheet
    // signatures the same document id can be signed again with the corrected
    // content. Per-line versioned initials stamps stay as audit history —
    // a line edit already bumps its version and requires re-initialing.
    const counterRow = counter as { user_id: string; site_id: string };
    const { error: eventError } = await this.client
      .from("signature_events")
      .delete()
      .eq("agency_id", session.agencyId)
      .eq("document_type", "training_checklist")
      .eq("document_id", trainingChecklistDocId(counterRow.user_id, counterRow.site_id))
      .in("field_name", ["staff_sign", "hm_countersign"]);
    throwIf(eventError, "Could not clear the sheet's signatures.");
    // Deleting the countersignature unlocks the sheet: completed lines can be
    // edited, and the sheet must be re-signed and re-countersigned.
    const { error: deleteError } = await this.client
      .from("training_countersignatures")
      .delete()
      .eq("id", input.countersignatureId);
    if (deleteError) this.throwLockAware(deleteError, "Could not request the correction.");
    await this.audit(
      session,
      "training.correction_requested",
      `Correction requested for ${await this.profileName((counter as { user_id: string }).user_id)}'s training sheet: ${reason}`,
      "training_countersignature",
      input.countersignatureId,
    );
  }

  // ===== IN-HOME TRAINING & SITE READINESS =====
  async getTrainingTemplate(): Promise<TrainingTemplateSettings> {
    const session = await this.requireSession();
    return this.p2Template(session.agencyId);
  }

  async listTrainingTemplateVersions(): Promise<TrainingTemplateSettings[]> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("training_template_versions")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("version", { ascending: false });
    throwIf(error, "Could not load the checklist template history.");
    return ((data ?? []) as Record<string, unknown>[]).map((row) => this.mapTrainingTemplate(row));
  }

  async saveTrainingTemplate(input: SaveTrainingTemplateInput): Promise<TrainingTemplateSettings> {
    const session = await this.requireSession();
    if (!["administrator", "compliance_admin"].includes(session.roleKey)) {
      throw new Error("Only an agency administrator can change the training checklist template.");
    }
    const clean = normalizeTemplateInput(input);
    const current = await this.p2Template(session.agencyId);
    const { data, error } = await this.client
      .from("training_template_versions")
      .insert({
        agency_id: session.agencyId,
        version: current.version + 1,
        policy_refs: clean.policyRefs,
        item_wording: clean.itemWording,
        acknowledgment_text: clean.acknowledgmentText,
        saved_by: session.userId,
        saved_by_name: session.fullName,
      })
      .select("*")
      .single();
    throwIf(error, "Could not save the checklist template.");
    await this.audit(
      session,
      "training.template_saved",
      `In-home training checklist template saved as version ${current.version + 1}`,
      "training_template",
    );
    return this.mapTrainingTemplate(data as Record<string, unknown>);
  }

  async recordTrainingSession(input: RecordTrainingSessionInput): Promise<TrainingSession> {
    const session = await this.requireSession();
    if (session.userId !== input.userId) this.requirePermission(session, "hr.view_staff");
    validateSessionInput(input, centralTodayIso());
    const { data, error } = await this.client
      .from("training_sessions")
      .insert({
        agency_id: session.agencyId,
        user_id: input.userId,
        site_id: input.siteId,
        session_date: input.sessionDate,
        hours: input.hours,
        hours_with_hm: input.hoursWithHm,
        trainer_user_id: input.trainerUserId,
        // Resolved from the roster by the training_sessions_guard trigger.
        trainer_name: "",
        session_type: input.sessionType,
        notes: input.notes?.trim() || null,
        recorded_by: session.userId,
      })
      .select("*")
      .single();
    if (error) this.throwLockAware(error, "Could not log the training session.");
    const row = this.mapTrainingSession(data as Record<string, unknown>);
    await this.audit(
      session,
      "training.session_logged",
      `${row.hours}h ${row.sessionType} session with ${row.trainerName} logged for ${await this.profileName(row.userId)}`,
      "training_session",
      row.id,
    );
    return row;
  }

  async voidTrainingSession(sessionId: string, reason: string): Promise<void> {
    const session = await this.requireSession();
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Write why this session is being voided.");
    const { data, error } = await this.client
      .from("training_sessions")
      .update({ voided_at: new Date().toISOString(), void_reason: trimmed })
      .eq("id", sessionId)
      .eq("agency_id", session.agencyId)
      .is("voided_at", null)
      .select("id, user_id, session_date");
    if (error) this.throwLockAware(error, "Could not void the training session.");
    const row = (data ?? [])[0] as { user_id: string; session_date: string } | undefined;
    if (!row) {
      throw new Error(
        "Only the person who logged a session, a House Manager, PM or administrator can void it.",
      );
    }
    await this.audit(
      session,
      "training.session_voided",
      `Training session on ${row.session_date} voided for ${await this.profileName(row.user_id)}: ${trimmed}`,
      "training_session",
      sessionId,
    );
  }

  async returnTrainingSheet(input: ReturnTrainingSheetInput): Promise<void> {
    await this.requireSession();
    const reason = input.reason.trim();
    if (!reason) throw new Error("Write what needs to be corrected.");
    const { error } = await this.client.rpc("return_training_sheet", {
      p_user_id: input.userId,
      p_site_id: input.siteId,
      p_reason: reason,
      p_requirement_ids: input.requirementIds ?? [],
    });
    if (error) throw new Error(error.message || "Could not return the training sheet.");
  }

  /**
   * D41 — public.waive_training_hours() enforces every rule (training.waive_hours
   * read live, scope, not your own, reason, period, overlap, hours short) and
   * writes the Activity entry; the client check only fails fast.
   */
  async waiveTrainingHours(input: WaiveTrainingHoursInput): Promise<TrainingHoursWaiver> {
    await this.requireSession();
    const valid = validateHoursWaiverInput(input);
    const { data, error } = await this.client.rpc("waive_training_hours", {
      p_user_id: input.userId,
      p_period_start: valid.periodStart,
      p_period_end: valid.periodEnd,
      p_reason: valid.reason,
    });
    if (error) throw new Error(error.message || "Could not waive the training hours.");
    return this.mapTrainingHoursWaiver(data as Record<string, unknown>);
  }

  /** D41 — public.revoke_training_hours_waiver() (same roles; reason required). */
  async revokeTrainingHoursWaiver(waiverId: string, reason: string): Promise<void> {
    await this.requireSession();
    const trimmed = (reason ?? "").trim();
    if (!trimmed) throw new Error("Give a reason for revoking this waiver.");
    const { error } = await this.client.rpc("revoke_training_hours_waiver", {
      p_waiver_id: waiverId,
      p_reason: trimmed,
    });
    if (error) throw new Error(error.message || "Could not revoke the waiver.");
  }

  // ===== T269 TRAINING COURSE CATALOG =====
  // The RPCs (20261214090000) enforce every rule — the capability read live,
  // scope, who may record which delivery type, one standing completion per
  // course, archived courses closed — and write the Activity entries. The
  // client checks here only fail fast with the same words.

  async getTrainingCatalog(userId?: string): Promise<TrainingCatalog> {
    const session = await this.requireSession();
    const target = userId ?? session.userId;
    if (
      target !== session.userId &&
      !canViewTrainingRoster(session) &&
      !canOverseeTraining(session.roleKey) &&
      !canAssignTrainingCourses(session)
    ) {
      this.requirePermission(session, "hr.view_staff");
    }
    const [courses, assignments, completions] = await Promise.all([
      this.client
        .from("training_courses")
        .select("*")
        .eq("agency_id", session.agencyId)
        .order("title", { ascending: true }),
      this.client
        .from("training_course_assignments")
        .select("*")
        .eq("agency_id", session.agencyId)
        .eq("user_id", target),
      this.client
        .from("training_course_completions")
        .select("*")
        .eq("agency_id", session.agencyId)
        .eq("user_id", target)
        .order("completed_on", { ascending: false }),
    ]);
    throwIf(courses.error, "Could not load the course catalog.");
    throwIf(assignments.error, "Could not load course assignments.");
    throwIf(completions.error, "Could not load course completions.");
    return {
      courses: ((courses.data ?? []) as Record<string, unknown>[]).map((row) => this.mapTrainingCourse(row)),
      assignments: ((assignments.data ?? []) as Record<string, unknown>[]).map((row) =>
        this.mapTrainingCourseAssignment(row),
      ),
      completions: ((completions.data ?? []) as Record<string, unknown>[]).map((row) =>
        this.mapTrainingCourseCompletion(row),
      ),
    };
  }

  async saveTrainingCourse(input: SaveTrainingCourseInput): Promise<TrainingCourse> {
    const session = await this.requireSession();
    if (!canManageTrainingCourses(session)) {
      throw new Error("You don't have permission to manage the course catalog.");
    }
    const valid = validateCourseInput(input);
    const { data, error } = await this.client.rpc("save_training_course", {
      p_agency_id: session.agencyId,
      p_course_id: valid.id ?? null,
      p_title: valid.title,
      p_description: valid.description,
      p_category: valid.category,
      p_credit_hours: valid.creditHours,
      p_delivery_type: valid.deliveryType,
    });
    if (error) throw new Error(error.message || "Could not save the course.");
    return this.mapTrainingCourse(data as Record<string, unknown>);
  }

  async setTrainingCourseStatus(
    courseId: string,
    status: "published" | "archived",
  ): Promise<TrainingCourse> {
    const session = await this.requireSession();
    if (!canManageTrainingCourses(session)) {
      throw new Error("You don't have permission to manage the course catalog.");
    }
    const { data, error } = await this.client.rpc("set_training_course_status", {
      p_course_id: courseId,
      p_status: status,
    });
    if (error) throw new Error(error.message || "Could not update the course.");
    return this.mapTrainingCourse(data as Record<string, unknown>);
  }

  async assignTrainingCourse(input: AssignTrainingCourseInput): Promise<TrainingCourseAssignment> {
    const session = await this.requireSession();
    if (!canAssignTrainingCourses(session)) {
      throw new Error("You don't have permission to assign courses.");
    }
    const { data, error } = await this.client.rpc("assign_training_course", {
      p_course_id: input.courseId,
      p_user_id: input.userId,
      p_due_on: input.dueOn ? input.dueOn.slice(0, 10) : null,
    });
    if (error) throw new Error(error.message || "Could not assign the course.");
    return this.mapTrainingCourseAssignment(data as Record<string, unknown>);
  }

  async recordTrainingCourseCompletion(
    input: RecordCourseCompletionInput,
  ): Promise<TrainingCourseCompletion> {
    const session = await this.requireSession();
    const completedOn = validateCompletionDate(input.completedOn, centralTodayIso());
    const { data: courseRow, error: courseError } = await this.client
      .from("training_courses")
      .select("*")
      .eq("id", input.courseId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(courseError, "Could not load the course.");
    if (!courseRow) throw new Error("Course not found.");
    const refusal = completionRefusal({
      course: this.mapTrainingCourse(courseRow as Record<string, unknown>),
      actorUserId: session.userId,
      actorRoleKey: session.roleKey,
      actorCanRecordAttendance: canRecordCourseAttendance(session),
      staffUserId: input.userId,
    });
    if (refusal) throw new Error(refusal);
    const { data, error } = await this.client.rpc("record_training_course_completion", {
      p_course_id: input.courseId,
      p_user_id: input.userId,
      p_completed_on: completedOn,
      p_attestation: input.attestation?.trim() || null,
    });
    if (error) throw new Error(error.message || "Could not record the completion.");
    return this.mapTrainingCourseCompletion(data as Record<string, unknown>);
  }

  async voidTrainingCourseCompletion(completionId: string, reason: string): Promise<void> {
    await this.requireSession();
    const trimmed = (reason ?? "").trim();
    if (!trimmed) throw new Error("Write why this completion is being voided.");
    const { error } = await this.client.rpc("void_training_course_completion", {
      p_completion_id: completionId,
      p_reason: trimmed,
    });
    if (error) throw new Error(error.message || "Could not void the completion.");
  }

  async finalizeTrainingSheet(userId: string, siteId: string): Promise<TrainingSheetRecord | null> {
    const session = await this.requireSession();
    if (!canReviewTrainingSheet(session.roleKey)) return null;
    const profile = await this.staffTrainingProfileFor(session, userId);
    const counter = profile.countersignatures.find((row) => row.siteId === siteId);
    if (!counter?.hmSignedAt) return null;
    const existing = (profile.records ?? []).find(
      (row) => row.siteId === siteId && Date.parse(row.approvedAt) === Date.parse(counter.hmSignedAt as string),
    );
    if (existing) return existing;
    const { data: siteRow } = await this.client.from("sites").select("name").eq("id", siteId).maybeSingle();
    const siteName = (siteRow as { name?: string } | null)?.name ?? "Program site";
    const sheet = summarizeSheet(profile, siteId, siteName, centralTodayIso());
    const { data: events } = await this.client
      .from("signature_events")
      .select("field_name, signed_at")
      .eq("agency_id", session.agencyId)
      .eq("document_type", "training_checklist")
      .eq("document_id", trainingChecklistDocId(userId, siteId))
      .like("field_name", "line:%");
    const acknowledgedAt: Record<string, string> = {};
    for (const event of (events ?? []) as { field_name: string; signed_at: string }[]) {
      const match = /^line:(.+):v(\d+)$/.exec(event.field_name);
      if (match) acknowledgedAt[match[1]] = event.signed_at;
    }
    const template = await this.p2Template(session.agencyId);
    const snapshot = buildSheetSnapshot({
      sheet,
      agencyName: session.agencyName ?? "Agency",
      templateVersion: counter.templateVersion ?? template.version,
      acknowledgmentText: counter.acknowledgmentText ?? template.acknowledgmentText,
      acknowledgedAt,
    });
    const version = (profile.records ?? []).filter((row) => row.siteId === siteId).length + 1;
    const { data, error } = await this.client
      .from("training_sheet_records")
      .insert({
        agency_id: session.agencyId,
        user_id: userId,
        site_id: siteId,
        version,
        snapshot,
        content_hash: await snapshotHash(snapshot),
        approved_by: session.userId,
        approved_at: counter.hmSignedAt,
      })
      .select("*")
      .single();
    if (error) {
      // A concurrent finalize already wrote this approval's record.
      if (/duplicate|unique/i.test(error.message)) return null;
      throw new Error("Could not preserve the approved training record.");
    }
    await this.audit(
      session,
      "training.sheet_recorded",
      `Approved training record v${version} preserved for ${profile.fullName} at ${siteName}`,
      "training_sheet",
      String((data as { id: string }).id),
    );
    return this.mapTrainingRecord(data as Record<string, unknown>);
  }

  async signStaffChecklist(input: {
    userId: string;
    siteId: string;
    role: "staff" | "hm";
    signatureName: string;
    signatureMark?: string;
  }): Promise<void> {
    const session = await this.requireSession();
    const { data: reqRows, error: reqError } = await this.client
      .from("training_requirements")
      .select("id, status, due_on")
      .eq("agency_id", session.agencyId)
      .eq("user_id", input.userId)
      .eq("site_id", input.siteId);
    throwIf(reqError, "Could not load training lines.");
    const lines = reqRows ?? [];
    if (lines.length === 0) throw new Error("No training lines assigned for this site yet.");
    const today = centralTodayIso();
    const requirementIds = lines.map((row) => String(row.id));
    const { data: signoffRows } = await this.client
      .from("training_signoffs")
      .select("requirement_id")
      .in("requirement_id", requirementIds);
    const signedIds = new Set((signoffRows ?? []).map((row) => String(row.requirement_id)));
    const { data: counterRow } = await this.client
      .from("training_countersignatures")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("user_id", input.userId)
      .eq("site_id", input.siteId)
      .maybeSingle();
    let counter = counterRow ? this.mapTrainingCountersignature(counterRow) : null;
    if (!counter) {
      const { data: inserted, error: insertError } = await this.client
        .from("training_countersignatures")
        .insert({ agency_id: session.agencyId, user_id: input.userId, site_id: input.siteId })
        .select("*")
        .single();
      throwIf(insertError, "Could not start the signature sheet.");
      counter = this.mapTrainingCountersignature(inserted!);
    }
    const name = input.signatureName.trim();
    if (!name) throw new Error("Type your name to sign.");
    const now = new Date().toISOString();
    if (input.role === "staff") {
      if (session.userId !== input.userId) {
        throw new Error("Staff must sign their own training sheet.");
      }
      if (counter.staffSignedAt) throw new Error("This sheet is already signed by staff.");
      const open = lines.filter((row) => !signedIds.has(String(row.id)));
      if (open.length > 0) {
        throw new Error(
          `Initial or N/A every training line before signing (${open.length} still open).`,
        );
      }
      const { error: updateError } = await this.client
        .from("training_countersignatures")
        .update({
          staff_signed_at: now,
          staff_signature_name: name,
          staff_signature_mark: input.signatureMark ?? null,
        })
        .eq("id", counter.id);
      throwIf(updateError, "Could not save the signature.");
    } else {
      if (!canSignTrainingAsHm(session.roleKey)) {
        throw new Error("Only a house manager can counter-sign training.");
      }
      // Attribution discipline: a countersignature is a second person's
      // attestation — the sheet's owner can never countersign their own
      // sheet, even when they hold a manager role (simulation batch 24:
      // an HM countersigned her own checklist).
      if (session.userId === input.userId) {
        throw new Error("You can't countersign your own checklist.");
      }
      if (!counter.staffSignedAt) {
        throw new Error("Staff must sign this sheet before the house manager.");
      }
      if (counter.hmSignedAt) throw new Error("House manager already signed.");
      const { error: updateError } = await this.client
        .from("training_countersignatures")
        .update({
          hm_signed_at: now,
          hm_signature_name: name,
          hm_signature_mark: input.signatureMark ?? null,
        })
        .eq("id", counter.id);
      throwIf(updateError, "Could not save the signature.");
    }
    await this.audit(
      session,
      "training.checklist_signed",
      `${name} signed the training checklist for ${await this.profileName(input.userId)} at ${await this.siteName(input.siteId)} (${input.role})`,
      "training_requirement",
      counter.id,
    );
  }
  // ===== LIFEPATH-P3 HOSTED (delegation forms) =====

  /** Load the delegation obligation + its form, scoped to the caller's agency. */
  private async delegationRow(session: SessionUser, obligationId: string) {
    const { data: row, error } = await this.client
      .from("obligations")
      .select("*")
      .eq("id", obligationId)
      .eq("agency_id", session.agencyId)
      .single();
    throwIf(error, "Delegation not found.");
    const item = mapObligation(row!);
    if (item.kind !== "delegation") throw new Error("Delegation not found.");
    return { item, form: item.delegationForm ?? blankDelegationForm() };
  }

  private assertDelegationEditor(session: SessionUser) {
    if (
      !canToggleDelegation(
        session.roleKey,
        session.role,
        hasPermission(session, "requirements.approve"),
      )
    ) {
      throw new Error("Only a PM or nurse can manage a delegation form.");
    }
  }

  /**
   * DSPs who may receive a delegation for this Individual: active agency
   * DSP memberships who are at the Individual's site NOW — membership
   * home site, or an ACTIVE assignment to them or their site
   * (dspRecipientCoversIndividual). Deliberately stricter than the read
   * rule (dspScopeCoversIndividual ignores assignment endsOn so former
   * DSPs can correct their own notes): a NEW delegation never goes to
   * someone whose assignment has ended or not yet started.
   */
  private async delegationRecipientsFor(
    session: SessionUser,
    person: IndividualRecord,
    assignments: StaffAssignment[],
    individuals: { id: string; siteId: string }[],
  ): Promise<DelegationRecipient[]> {
    const today = centralTodayIso();
    const { data: memberships } = await this.client
      .from("memberships")
      .select("user_id, site_id, expires_on")
      .eq("agency_id", session.agencyId)
      .eq("role_key", "dsp");
    const dspRows = (memberships ?? []).filter((row) => {
      const expiresOn = ((row as Record<string, unknown>).expires_on as string | null) ?? null;
      return !expiresOn || expiresOn >= today;
    });
    if (dspRows.length === 0) return [];
    const userIds = dspRows.map(
      (row) => (row as Record<string, unknown>).user_id as string,
    );
    const { data: profiles } = await this.client
      .from("profiles")
      .select("id, full_name, job_title")
      .eq("home_agency_id", session.agencyId)
      .in("id", userIds);
    const profileById = new Map(
      (profiles ?? []).map((row) => {
        const r = row as Record<string, unknown>;
        return [
          r.id as string,
          { name: r.full_name as string, title: (r.job_title as string) || "DSP" },
        ] as const;
      }),
    );
    const rows: DelegationRecipient[] = [];
    for (const row of dspRows) {
      const r = row as Record<string, unknown>;
      const userId = r.user_id as string;
      const profile = profileById.get(userId);
      if (!profile) continue;
      if (
        !dspRecipientCoversIndividual(
          {
            userId,
            agencyId: session.agencyId,
            siteId: (r.site_id as string | null) ?? null,
          },
          person,
          assignments,
          individuals,
        )
      ) {
        continue;
      }
      rows.push({ userId, name: profile.name, title: profile.title });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Validate picker selections against the eligible recipient list. */
  private async resolveDelegationRecipients(
    session: SessionUser,
    person: IndividualRecord,
    assignments: StaffAssignment[],
    individuals: { id: string; siteId: string }[],
    recipientUserIds: string[] | undefined,
  ): Promise<DelegationRecipient[]> {
    if (!recipientUserIds || recipientUserIds.length === 0) return [];
    if (recipientUserIds.length > DELEGATION_ROSTER_ROWS) {
      throw new Error("A delegation form holds at most 12 staff.");
    }
    const eligible = await this.delegationRecipientsFor(
      session,
      person,
      assignments,
      individuals,
    );
    return recipientUserIds.map((userId) => {
      const found = eligible.find((row) => row.userId === userId);
      if (!found) {
        throw new Error(
          "Choose recipients from the staff who work at this individual's site.",
        );
      }
      return found;
    });
  }

  async listDelegationRecipients(individualId: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "clinical.view");
    this.assertDelegationEditor(session);
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found.");
    }
    const [assignments, individuals] = await Promise.all([
      this.agencyAssignments(session.agencyId),
      this.agencyIndividualRefs(session.agencyId),
    ]);
    if (!canActAtSite(session, person.siteId, assignments, individuals)) {
      throw new Error("Choose an individual at a site you can manage.");
    }
    return this.delegationRecipientsFor(session, person, assignments, individuals);
  }

  async createDelegation(input: {
    individualId: string;
    taskTitle: string;
    purpose: string;
    /** Optional for data compat; new forms default to the Complyrer version. */
    templateVersion?: DelegationTemplateVersion;
    procedures?: string;
    observeReportDo?: string;
    /** DSPs who receive the delegation; seeded onto the form roster. */
    recipientUserIds?: string[];
  }) {
    const session = await this.requireSession();
    this.requirePermission(session, "clinical.view");
    this.assertDelegationEditor(session);
    const person = await this.individualRecord(input.individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found.");
    }
    // Site scope honors staff assignments, not just the membership home
    // site (simulation batch 10: an agency-wide nurse whose homes come
    // from assignments was refused at both of her assigned sites).
    // Mirrors private.can_read_site via canActAtSite.
    const [assignments, individuals] = await Promise.all([
      this.agencyAssignments(session.agencyId),
      this.agencyIndividualRefs(session.agencyId),
    ]);
    if (!canActAtSite(session, person.siteId, assignments, individuals)) {
      throw new Error("Choose an individual at a site you can manage.");
    }
    const taskTitle = input.taskTitle.trim();
    if (!taskTitle) throw new Error("Name the delegated task.");
    if (!input.purpose.trim()) throw new Error("Describe the purpose of the task.");
    const recipients = await this.resolveDelegationRecipients(
      session,
      person,
      assignments,
      individuals,
      input.recipientUserIds,
    );
    const form = blankDelegationForm(input.templateVersion ?? "complyrer_improved");
    form.purpose = input.purpose.trim();
    form.procedures = input.procedures?.trim() ?? "";
    form.observeReportDo = input.observeReportDo?.trim() ?? "";
    recipients.forEach((recipient, i) => {
      form.roster[i] = {
        ...form.roster[i],
        printName: recipient.name,
        title: recipient.title,
        staffUserId: recipient.userId,
      };
    });
    const { data, error } = await this.client
      .from("obligations")
      .insert({
        agency_id: session.agencyId,
        individual_id: person.id,
        kind: "delegation",
        mode: "required",
        title: taskTitle,
        detail: form.purpose,
        created_from: "manual",
        delegation_form: JSON.parse(JSON.stringify(form)),
      })
      .select("id")
      .single();
    throwIf(error, "Could not create the delegation.");
    await this.audit(
      session,
      "delegation.created",
      `${session.fullName} created delegation "${taskTitle}" for ${person.fullName}`,
      "obligation",
      data!.id as string,
    );
    return { id: data!.id as string };
  }

  async updateDelegationForm(input: {
    obligationId: string;
    patch: DelegationFormPatch;
  }) {
    const session = await this.requireSession();
    this.requirePermission(session, "clinical.view");
    this.assertDelegationEditor(session);
    const { item, form } = await this.delegationRow(session, input.obligationId);
    await this.assertDocumentUnlocked(session, "delegation_form", input.obligationId);
    const { instructingProfessional, delegatingRn, roster, ...rest } = input.patch;
    Object.assign(form, rest);
    if (instructingProfessional) Object.assign(form.instructingProfessional, instructingProfessional);
    if (delegatingRn) Object.assign(form.delegatingRn, delegatingRn);
    if (roster) form.roster = roster.slice(0, 12);
    const { error } = await this.client
      .from("obligations")
      .update({ delegation_form: JSON.parse(JSON.stringify(form)) })
      .eq("id", item.id);
    throwIf(error, "Could not update the delegation form.");
    await this.audit(
      session,
      "delegation.form_updated",
      `${session.fullName} updated the delegation form for ${item.title}`,
      "obligation",
      item.id,
    );
  }

  async signDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    signatureName: string;
    signatureMark: string;
    initials: string;
  }) {
    const session = await this.requireSession();
    this.requirePermission(session, "clinical.view");
    const { item, form } = await this.delegationRow(session, input.obligationId);
    if (!item.enabled) throw new Error("This delegation is turned off.");
    // Signing order: RN first, then staff — matches the real workflow.
    if (!item.rnSignedAt) {
      throw new Error("The delegating RN must sign before staff sign their rows.");
    }
    const row = form.roster[input.rowIndex];
    if (!row) throw new Error("Roster row not found.");
    if (!row.printName.trim()) throw new Error("Name the staff member on that row first.");
    if (row.signedAt) throw new Error("That row is already signed.");
    if (!input.signatureName.trim() || !input.signatureMark) {
      throw new Error("Type your legal name and add a signature mark.");
    }
    if (!input.initials.trim()) throw new Error("Add your initials.");
    row.signatureName = input.signatureName.trim();
    row.staffSignature = input.signatureMark;
    row.initials = input.initials.trim().toUpperCase();
    row.signedAt = new Date().toISOString();
    const { error } = await this.client
      .from("obligations")
      .update({ delegation_form: JSON.parse(JSON.stringify(form)) })
      .eq("id", item.id);
    throwIf(error, "Could not save the signature.");
    await this.audit(
      session,
      "delegation.row_signed",
      `${input.signatureName.trim()} signed the delegation roster for ${item.title}`,
      "obligation",
      item.id,
    );
  }

  async rescindDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    rescindedDate: string;
  }) {
    const session = await this.requireSession();
    this.requirePermission(session, "clinical.view");
    this.assertDelegationEditor(session);
    const { item, form } = await this.delegationRow(session, input.obligationId);
    await this.assertDocumentUnlocked(session, "delegation_form", input.obligationId);
    const row = form.roster[input.rowIndex];
    if (!row) throw new Error("Roster row not found.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.rescindedDate)) {
      throw new Error("Use a valid rescinded date.");
    }
    row.rescindedDate = input.rescindedDate;
    const { error } = await this.client
      .from("obligations")
      .update({ delegation_form: JSON.parse(JSON.stringify(form)) })
      .eq("id", item.id);
    throwIf(error, "Could not rescind that roster row.");
    await this.audit(
      session,
      "delegation.row_rescinded",
      `${session.fullName} rescinded ${row.printName || "a roster row"} on ${item.title}`,
      "obligation",
      item.id,
    );
  }

  async getDelegationPdf(input: { obligationId: string }) {
    const session = await this.requireSession();
    this.requirePermission(session, "clinical.view");
    const { item, form } = await this.delegationRow(session, input.obligationId);
    const person = await this.individualRecord(item.individualId);
    if (!person || person.agencyId !== session.agencyId) throw new Error("Delegation not found.");
    const logoDataUrl = await this.hostedLogoDataUrl(session.agencyId);
    const { buildDelegationPdf, delegationFileName } = await import("../pdf/delegationPdf");
    const pdf = buildDelegationPdf({
      agencyName: session.agencyName,
      individualName: person.fullName,
      dmhId: "",
      individualLocation: await this.siteName(person.siteId),
      taskTitle: item.title,
      form,
      documentId: input.obligationId,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl,
    });
    return {
      blob: pdf.output("blob"),
      name: delegationFileName(item.title, person.fullName),
    };
  }

  /* ------------------------------------------------------------------ */
  /* Delegation template workflow (hosted): templates → site activation  */
  /* → assignment → training review → publish → staff acknowledgment.   */
  /* Reads go straight at the tables (RLS scopes them to the caller's  */
  /* site); every write flows through a SECURITY DEFINER RPC that       */
  /* re-checks permissions server-side.                                 */
  /* ------------------------------------------------------------------ */

  async listDelegationTemplates(): Promise<DelegationTemplate[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.view");
    const { data, error } = await this.client
      .from("delegation_templates")
      .select(
        "id, agency_id, name, category, sections, individualization_note, active",
      )
      .eq("active", true)
      .order("name");
    throwIf(error, "Could not load delegation templates.");
    // RLS already serves the common library + the caller's agency rows;
    // keep the local parity filter as a second check.
    return ((data ?? []) as Record<string, unknown>[])
      .filter(
        (row) =>
          row.agency_id === null || row.agency_id === session.agencyId,
      )
      .map(mapDelegationTemplate);
  }

  async createDelegationTemplate(input: {
    name: string;
    category: DelegationTemplateCategory;
    sections: TemplateSections;
    individualizationNote: string;
  }): Promise<DelegationTemplate> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.manage");
    // The migration ships no INSERT policy on delegation_templates: writes go
    // through this SECURITY DEFINER RPC, which re-checks the permission.
    // Returns a single JSON object (the template row).
    const { data, error } = await this.client.rpc(
      "create_delegation_template",
      {
        p_agency_id: session.agencyId,
        p_name: input.name,
        p_category: input.category,
        p_sections: JSON.parse(JSON.stringify(input.sections)),
        p_individualization_note: input.individualizationNote,
      },
    );
    throwIf(error, "Could not create the delegation template.");
    if (!data) throw new Error("Could not create the delegation template.");
    return mapDelegationTemplate(data as Record<string, unknown>);
  }

  async updateDelegationTemplate(
    id: string,
    patch: {
      name?: string;
      category?: DelegationTemplateCategory;
      active?: boolean;
    },
  ): Promise<DelegationTemplate> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.manage");
    // The migration ships no UPDATE policy on delegation_templates: writes go
    // through this SECURITY DEFINER RPC, which re-checks the permission.
    // Returns a single JSON object (the template row).
    const { data, error } = await this.client.rpc(
      "update_delegation_template",
      {
        p_template_id: id,
        p_name: patch.name ?? null,
        p_category: patch.category ?? null,
        p_active: patch.active ?? null,
      },
    );
    throwIf(error, "Could not update the delegation template.");
    if (!data) throw new Error("Delegation template not found.");
    return mapDelegationTemplate(data as Record<string, unknown>);
  }

  async activateDelegationTemplate(
    templateId: string,
    siteId: string,
  ): Promise<SiteDelegationActivation> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.activate");
    // Returns a single JSON object (the activation row).
    const { data, error } = await this.client.rpc(
      "activate_delegation_template",
      { p_template_id: templateId, p_site_id: siteId },
    );
    throwIf(error, "Could not activate that template.");
    const activation = (await this.mapDelegationActivations([
      data as Record<string, unknown>,
    ]))[0];
    if (!activation) throw new Error("Could not activate that template.");
    return activation;
  }

  async deactivateDelegationActivation(
    id: string,
  ): Promise<SiteDelegationActivation> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.activate");
    // Returns a single JSON object (the updated activation row).
    const { data, error } = await this.client.rpc(
      "deactivate_delegation_activation",
      { p_activation_id: id },
    );
    throwIf(error, "Could not deactivate that activation.");
    const activation = (await this.mapDelegationActivations([
      data as Record<string, unknown>,
    ]))[0];
    if (!activation) throw new Error("Delegation activation not found.");
    return activation;
  }

  async listSiteDelegationActivations(filter?: {
    siteId?: string;
  }): Promise<SiteDelegationActivation[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.view");
    let query = this.client
      .from("site_delegation_activations")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("activated_at", { ascending: false });
    if (filter?.siteId) query = query.eq("site_id", filter.siteId);
    const { data, error } = await query;
    throwIf(error, "Could not load delegation activations.");
    return this.mapDelegationActivations(
      (data ?? []) as Record<string, unknown>[],
    );
  }

  async assignDelegationToIndividual(
    activationId: string,
    individualId: string,
  ): Promise<IndividualDelegationAssignment> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.assign");
    // Returns {assignment, material}: the material is created by the RPC
    // and read through the training-material methods below.
    const { data, error } = await this.client.rpc("assign_delegation", {
      p_activation_id: activationId,
      p_individual_id: individualId,
    });
    throwIf(error, "Could not assign that delegation.");
    const result = data as {
      assignment?: Record<string, unknown>;
    } | null;
    if (!result?.assignment) throw new Error("Could not assign that delegation.");
    const assignment = (
      await this.mapDelegationAssignments([result.assignment])
    )[0];
    if (!assignment) throw new Error("Could not assign that delegation.");
    return assignment;
  }

  async endDelegationAssignment(
    id: string,
  ): Promise<IndividualDelegationAssignment> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.assign");
    // Returns a single JSON object (the updated assignment row).
    const { data, error } = await this.client.rpc("end_delegation_assignment", {
      p_assignment_id: id,
    });
    throwIf(error, "Could not end that delegation assignment.");
    const assignment = (
      await this.mapDelegationAssignments([data as Record<string, unknown>])
    )[0];
    if (!assignment) throw new Error("Delegation assignment not found.");
    return assignment;
  }

  async listDelegationAssignments(filter?: {
    siteId?: string;
  }): Promise<IndividualDelegationAssignment[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.view");
    let query = this.client
      .from("individual_delegation_assignments")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("assigned_at", { ascending: false });
    if (filter?.siteId) query = query.eq("site_id", filter.siteId);
    const { data, error } = await query;
    throwIf(error, "Could not load delegation assignments.");
    return this.mapDelegationAssignments(
      (data ?? []) as Record<string, unknown>[],
    );
  }

  async getDelegationTrainingMaterial(
    assignmentId: string,
  ): Promise<DelegationTrainingMaterial | null> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.view");
    const canReview =
      hasPermission(session, "delegation.training.review") ||
      hasPermission(session, "delegation.training.approve");
    if (canReview) {
      // Reviewers may read the full row (draft included) — RLS permits them.
      const { data, error } = await this.client
        .from("delegation_training_materials")
        .select("*")
        .eq("assignment_id", assignmentId)
        .maybeSingle();
      throwIf(error, "Could not load the training material.");
      return data
        ? mapDelegationTrainingMaterial(data as Record<string, unknown>)
        : null;
    }
    // Ordinary staff only ever see published content — the RPC returns
    // published_content only, never draft_content.
    const { data, error } = await this.client.rpc(
      "get_published_training_material",
      { p_assignment_id: assignmentId },
    );
    throwIf(error, "Could not load the training material.");
    if (!data) return null;
    const published = data as Record<string, unknown>;
    const content = published.content as TrainingMaterialContent;
    // One material per assignment; the RPC does not return the material's
    // own id, so the assignment id stands in as the material key.
    return {
      id: assignmentId,
      agencyId: session.agencyId,
      assignmentId,
      status: "published",
      draftContent: content,
      publishedContent: content,
      submittedAt: null,
      approvedAt: (published.approvedAt as string) ?? null,
      approvedBy: null,
    };
  }

  async updateDelegationTrainingDraft(
    assignmentId: string,
    draft: TrainingMaterialContent,
  ): Promise<DelegationTrainingMaterial> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.training.review");
    // The migration ships no UPDATE policy on delegation_training_materials:
    // writes go through this SECURITY DEFINER RPC, which re-checks the
    // permission and only allows editing draft/in-review material.
    // Returns a single JSON object (the material row).
    const { data, error } = await this.client.rpc(
      "save_delegation_training_draft",
      {
        p_assignment_id: assignmentId,
        p_draft_content: JSON.parse(
          JSON.stringify({ ...draft, generatedMark: DIGITAL_RECORD_MARK }),
        ),
      },
    );
    throwIf(error, "Could not update the training draft.");
    if (!data) throw new Error("Training material not found.");
    return mapDelegationTrainingMaterial(data as Record<string, unknown>);
  }

  async submitDelegationForReview(
    assignmentId: string,
  ): Promise<DelegationTrainingMaterial> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.training.review");
    // Returns a single JSON object (the material row).
    const { data, error } = await this.client.rpc("submit_delegation_review", {
      p_assignment_id: assignmentId,
    });
    throwIf(error, "Could not submit that training draft.");
    if (!data) throw new Error("Training material not found.");
    return mapDelegationTrainingMaterial(data as Record<string, unknown>);
  }

  async approveDelegationTrainingMaterial(
    assignmentId: string,
    content: TrainingMaterialContent,
  ): Promise<DelegationTrainingMaterial> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.training.approve");
    // Returns a single JSON object (the published material row).
    const { data, error } = await this.client.rpc(
      "approve_delegation_material",
      {
        p_assignment_id: assignmentId,
        p_content: JSON.parse(
          JSON.stringify({ ...content, generatedMark: DIGITAL_RECORD_MARK }),
        ),
      },
    );
    throwIf(error, "Could not approve that training material.");
    if (!data) throw new Error("Training material not found.");
    const material = mapDelegationTrainingMaterial(
      data as Record<string, unknown>,
    );
    const contentName =
      material.publishedContent?.templateName ?? "delegation training";
    await this.audit(
      session,
      "delegation.published",
      `${session.fullName} published ${contentName}.`,
      "delegation_assignment",
      assignmentId,
    );
    return material;
  }

  async openDelegationMaterial(
    assignmentId: string,
  ): Promise<DelegationAcknowledgment> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.acknowledge");
    const { error } = await this.client.rpc("open_delegation_material", {
      p_assignment_id: assignmentId,
    });
    throwIf(error, "Could not open the training material.");
    const row = await this.myDelegationAckRow(session, assignmentId);
    if (!row) throw new Error("Could not open the training material.");
    return { ...mapDelegationAcknowledgment(row), staffName: session.fullName };
  }

  async getMyDelegationAck(
    assignmentId: string,
  ): Promise<DelegationAcknowledgment | null> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.acknowledge");
    const row = await this.myDelegationAckRow(session, assignmentId);
    if (!row) return null;
    return { ...mapDelegationAcknowledgment(row), staffName: session.fullName };
  }

  async signDelegationAcknowledgment(
    assignmentId: string,
    signatureName: string,
    signatureMark: string,
  ): Promise<DelegationAcknowledgment> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.acknowledge");
    // Returns a single JSON object (the caller's acknowledgment row).
    const { data, error } = await this.client.rpc("sign_delegation_ack", {
      p_assignment_id: assignmentId,
      p_signature_name: signatureName,
      p_signature_mark: signatureMark,
    });
    throwIf(error, "Could not sign that acknowledgment.");
    if (!data) throw new Error("Acknowledgment not found.");
    const ack = {
      ...mapDelegationAcknowledgment(data as Record<string, unknown>),
      staffName: session.fullName,
    };
    await this.audit(
      session,
      "delegation.signed",
      `${session.fullName} signed a delegation acknowledgment.`,
      "delegation_acknowledgment",
      ack.id,
    );
    return ack;
  }

  async listDelegationAckStatus(
    assignmentId: string,
  ): Promise<DelegationAckStatusRow[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "delegation.templates.view");
    // Assignment lookup (RLS scopes to the caller's own sites).
    const { data: assignmentData, error: assignmentError } = await this.client
      .from("individual_delegation_assignments")
      .select("id, agency_id, site_id")
      .eq("id", assignmentId)
      .maybeSingle();
    throwIf(assignmentError, "Could not load the delegation assignment.");
    if (!assignmentData) throw new Error("Delegation assignment not found.");
    const siteId = (assignmentData as Record<string, unknown>)
      .site_id as string;
    // Roster rule (mirrors the local layer): reviewers, approvers, or
    // activators may view; otherwise only a house manager of the site.
    const mayView =
      hasPermission(session, "delegation.training.review") ||
      hasPermission(session, "delegation.training.approve") ||
      hasPermission(session, "delegation.activate") ||
      (await this.isHouseManagerAtSite(session, siteId));
    if (!mayView) {
      throw new Error("You do not have permission to do that.");
    }
    // Publication timestamp drives overdue. Reviewers can read the row;
    // everyone else goes through the published-only RPC.
    let approvedAt: string | null = null;
    const canReview =
      hasPermission(session, "delegation.training.review") ||
      hasPermission(session, "delegation.training.approve");
    if (canReview) {
      const { data, error } = await this.client
        .from("delegation_training_materials")
        .select("approved_at")
        .eq("assignment_id", assignmentId)
        .maybeSingle();
      throwIf(error, "Could not load the training material.");
      approvedAt =
        ((data as Record<string, unknown> | null)?.approved_at as string) ??
        null;
    } else {
      const { data, error } = await this.client.rpc(
        "get_published_training_material",
        { p_assignment_id: assignmentId },
      );
      throwIf(error, "Could not load the training material.");
      approvedAt =
        ((data as Record<string, unknown> | null)?.approvedAt as string) ??
        null;
    }
    // Roster: active memberships at the site (agency-wide members included),
    // acknowledgments read through the RLS roster-viewer policy.
    const today = centralTodayIso();
    const { data: membershipData, error: membershipError } = await this.client
      .from("memberships")
      .select("user_id")
      .eq("agency_id", session.agencyId)
      .or(`site_id.eq.${siteId},site_id.is.null`)
      .or(`expires_on.is.null,expires_on.gte.${today}`);
    throwIf(membershipError, "Could not load the site roster.");
    const userIds = [
      ...new Set(
        ((membershipData ?? []) as Record<string, unknown>[]).map(
          (m) => m.user_id as string,
        ),
      ),
    ];
    const { data: ackData, error: ackError } = await this.client
      .from("delegation_acknowledgments")
      .select(
        "staff_id, opened_at, signed_at, signature_name, signature_mark",
      )
      .eq("assignment_id", assignmentId);
    throwIf(ackError, "Could not load acknowledgments.");
    const ackByStaff = new Map(
      ((ackData ?? []) as Record<string, unknown>[]).map((r) => [
        r.staff_id as string,
        r,
      ]),
    );
    const names = await this.profileNames(userIds);
    return userIds.map((userId) => {
      const ack = ackByStaff.get(userId);
      return {
        staffId: userId,
        staffName: names.get(userId) ?? "Staff member",
        openedAt: (ack?.opened_at as string) ?? null,
        signedAt: (ack?.signed_at as string) ?? null,
        overdue: isAcknowledgmentOverdue(
          (ack?.signed_at as string) ?? null,
          approvedAt,
        ),
      };
    });
  }

  async sweepDelegationAckOverdue(): Promise<number> {
    const session = await this.requireSession();
    if (
      !hasPermission(session, "delegation.training.review") &&
      !hasPermission(session, "delegation.activate")
    ) {
      throw new Error("You do not have permission to do that.");
    }
    const { data, error } = await this.client.rpc(
      "sweep_delegation_ack_overdue",
    );
    throwIf(error, "Could not sweep overdue acknowledgments.");
    return Number(data ?? 0);
  }

  // ================= QA audits (hosted) =================

  /** HMs are scoped to their own site; admins/auditors/PMs see the agency. */
  private qaSiteFilter<T>(
    session: SessionUser,
    query: T,
    siteColumn: string,
  ): T {
    if (session.roleKey === "house_manager" && session.siteId) {
      // Supabase query builder: narrow via eq on the site column.
      return (query as { eq: (c: string, v: string) => T }).eq(
        siteColumn,
        session.siteId,
      );
    }
    return query;
  }

  /** Proof context for the five approved auto-verification mappings (hosted). */
  private async qaAutoContext(
    session: SessionUser,
    siteId: string,
    year: number,
    quarter: number,
  ): Promise<QaAutoVerifyContext> {
    const months = qaQuarterMonths(year, quarter);
    const agencyId = session.agencyId;
    const [
      drillsRes,
      tripsRes,
      packetsRes,
      rowsRes,
      assignmentsRes,
      acksRes,
      reportsRes,
    ] = await Promise.all([
      this.client
        .from("emergency_drills")
        .select("id, agency_id, site_id, month_key, drill_type, date, time, evac_time, leader_name, participants, awake_or_sleep")
        .eq("agency_id", agencyId)
        .eq("site_id", siteId)
        .in("month_key", months),
      this.client
        .from("mileage_trips")
        .select("site_id, trip_date")
        .eq("agency_id", agencyId)
        .eq("site_id", siteId)
        .gte("trip_date", `${months[0]}-01`)
        .lt("trip_date", new Date(Date.UTC(year, quarter * 3, 1)).toISOString().slice(0, 10)),
      this.client
        .from("acknowledgment_packets")
        .select("id, individual_id, starts_on")
        .eq("agency_id", agencyId)
        .gte("starts_on", `${year}-01-01`)
        .lt("starts_on", `${year + 1}-01-01`),
      this.client
        .from("acknowledgment_rows")
        .select("packet_id, staff_name, signed_at")
        .eq("agency_id", agencyId),
      this.client
        .from("individual_delegation_assignments")
        .select("id, individual_id, status")
        .eq("agency_id", agencyId)
        .eq("status", "assigned"),
      this.client
        .from("delegation_acknowledgments")
        .select("assignment_id, signed_at")
        .eq("agency_id", agencyId),
      this.client
        .from("home_safety_reports")
        .select("site_id, month_key, lines")
        .eq("agency_id", agencyId)
        .eq("site_id", siteId)
        .in("month_key", months),
    ]);
    for (const [res, label] of [
      [drillsRes, "drills"],
      [tripsRes, "trips"],
      [packetsRes, "packets"],
      [rowsRes, "rows"],
      [assignmentsRes, "assignments"],
      [acksRes, "acks"],
      [reportsRes, "reports"],
    ] as const) {
      throwIf(res.error, `Could not load ${label} for auto-verification.`);
    }
    const drills = ((drillsRes.data ?? []) as Record<string, unknown>[]).map((d) => ({
      id: String(d.id),
      agencyId: String(d.agency_id),
      siteId: String(d.site_id),
      monthKey: String(d.month_key),
      drillType: String(d.drill_type) as QaAutoVerifyContext["drills"][number]["drillType"],
      date: (d.date as string) ?? null,
      time: (d.time as string) ?? null,
      evacTime: (d.evac_time as string) ?? null,
      leaderName: (d.leader_name as string) ?? null,
      participants: String(d.participants ?? ""),
      awakeOrSleep: (d.awake_or_sleep as "awake" | "sleep" | "") ?? "",
    }));
    const rowsByPacket = new Map<string, { staffName: string; signedAt: string | null }[]>();
    for (const r of (rowsRes.data ?? []) as Record<string, unknown>[]) {
      const list = rowsByPacket.get(String(r.packet_id)) ?? [];
      list.push({ staffName: String(r.staff_name), signedAt: (r.signed_at as string) ?? null });
      rowsByPacket.set(String(r.packet_id), list);
    }
    const acksByAssignment = new Map<string, { signedAt: string | null }[]>();
    for (const k of (acksRes.data ?? []) as Record<string, unknown>[]) {
      const list = acksByAssignment.get(String(k.assignment_id)) ?? [];
      list.push({ signedAt: (k.signed_at as string) ?? null });
      acksByAssignment.set(String(k.assignment_id), list);
    }
    return {
      siteId,
      months,
      auditYear: year,
      drills,
      trips: ((tripsRes.data ?? []) as Record<string, unknown>[]).map((t) => ({
        siteId: String(t.site_id),
        date: String(t.trip_date),
      })),
      packets: ((packetsRes.data ?? []) as Record<string, unknown>[]).map((p) => ({
        individualId: String(p.individual_id),
        startsOn: String(p.starts_on),
        rows: rowsByPacket.get(String(p.id)) ?? [],
      })),
      assignments: ((assignmentsRes.data ?? []) as Record<string, unknown>[]).map((a) => ({
        individualId: String(a.individual_id),
        status: String(a.status),
        acks: acksByAssignment.get(String(a.id)) ?? [],
      })),
      safetyReports: ((reportsRes.data ?? []) as Record<string, unknown>[]).map((r) => ({
        siteId: String(r.site_id),
        monthKey: String(r.month_key),
        lines: (Array.isArray(r.lines) ? (r.lines as Record<string, unknown>[]) : []).map((l) => ({
          dateChecked: (l.dateChecked as string) ?? (l.date_checked as string) ?? null,
        })),
      })),
    };
  }

  private async qaAuditRowOrThrow(
    session: SessionUser,
    auditId: string,
  ): Promise<QaAudit> {
    let query = this.client.from("qa_audits").select("*").eq("id", auditId);
    query = this.qaSiteFilter(session, query, "site_id");
    const { data, error } = await query.maybeSingle();
    throwIf(error, "Could not load that QA audit.");
    if (!data) throw new Error("QA audit not found.");
    const audit = mapQaAuditRow(data as Record<string, unknown>);
    if (audit.agencyId !== session.agencyId) throw new Error("QA audit not found.");
    return audit;
  }

  private async qaItemRowOrThrow(
    audit: QaAudit,
    itemKey: string,
  ): Promise<Record<string, unknown>> {
    const { data, error } = await this.client
      .from("qa_audit_items")
      .select("*")
      .eq("audit_id", audit.id)
      .eq("item_key", itemKey)
      .maybeSingle();
    throwIf(error, "Could not load that QA audit item.");
    if (!data) throw new Error("QA audit item not found.");
    return data as Record<string, unknown>;
  }

  async createQaAudit(siteId: string, year: number, quarter: number): Promise<QaAudit> {
    const session = await this.requireSession();
    // Starting a review is a program-management act (qa.schedule — the
    // Program Manager / administrator side of the QA program). Scoring and
    // finalizing an existing review stay on qa.audit; gating creation on
    // qa.audit left the read-only auditor as the only non-admin role that
    // could start a review while PMs could not (simulation wave 4A).
    this.requirePermission(session, "qa.schedule");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== siteId) {
      throw new Error("You do not have permission to do that.");
    }
    if (!Number.isInteger(year) || !Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      throw new Error("That quarter is not valid.");
    }
    const { data: existing, error: existingError } = await this.client
      .from("qa_audits")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .eq("year", year)
      .eq("quarter", quarter)
      .maybeSingle();
    throwIf(existingError, "Could not load existing QA audits.");
    if (existing) return mapQaAuditRow(existing as Record<string, unknown>);

    const { data: individuals, error: individualsError } = await this.client
      .from("individuals")
      .select("id, full_name")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      // T456: discharged people hold no place at the house.
      .eq("status", "active");
    throwIf(individualsError, "Could not load individuals for that site.");

    const ctx = await this.qaAutoContext(session, siteId, year, quarter);
    const items = expandAndVerifyQaItems(
      ((individuals ?? []) as Record<string, unknown>[]).map((p) => ({
        id: String(p.id),
        fullName: String(p.full_name),
      })),
      ctx,
    );

    const { data: auditRow, error: auditError } = await this.client
      .from("qa_audits")
      .insert({
        agency_id: session.agencyId,
        site_id: siteId,
        year,
        quarter,
        status: "in_progress",
        auditor_id: session.userId,
        auditor_name: session.fullName,
      })
      .select("*")
      .single();
    throwIf(auditError, "Could not create that QA audit.");
    const audit = mapQaAuditRow(auditRow as Record<string, unknown>);

    const { error: itemsError } = await this.client.from("qa_audit_items").insert(
      items.map((item) => qaAuditItemToRow(audit.id, session.agencyId, item)),
    );
    throwIf(itemsError, "Could not create the QA audit items.");
    return audit;
  }

  async listQaAudits(filter?: { siteId?: string; year?: number; quarter?: number }): Promise<QaAudit[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    let query = this.client
      .from("qa_audits")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("year", { ascending: false })
      .order("quarter", { ascending: false });
    if (filter?.siteId) query = query.eq("site_id", filter.siteId);
    if (filter?.year) query = query.eq("year", filter.year);
    if (filter?.quarter) query = query.eq("quarter", filter.quarter);
    query = this.qaSiteFilter(session, query, "site_id");
    const { data, error } = await query;
    throwIf(error, "Could not load QA audits.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapQaAuditRow);
  }

  async getQaAudit(id: string): Promise<QaAudit | null> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    let query = this.client.from("qa_audits").select("*").eq("id", id);
    query = this.qaSiteFilter(session, query, "site_id");
    const { data, error } = await query.maybeSingle();
    throwIf(error, "Could not load that QA audit.");
    if (!data) return null;
    const audit = mapQaAuditRow(data as Record<string, unknown>);
    return audit.agencyId === session.agencyId ? audit : null;
  }

  async getQaAuditItems(auditId: string): Promise<QaAuditItemState[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    const audit = await this.qaAuditRowOrThrow(session, auditId);
    const { data, error } = await this.client
      .from("qa_audit_items")
      .select("*")
      .eq("audit_id", audit.id)
      .order("item_key");
    throwIf(error, "Could not load QA audit items.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapQaAuditItemRow);
  }

  private async qaRefreshFinalizedScore(audit: QaAudit): Promise<QaAudit> {
    const items = await this.getQaAuditItems(audit.id);
    const score = scoreQaAudit(items);
    const { data, error } = await this.client
      .from("qa_audits")
      .update({ score })
      .eq("id", audit.id)
      .select("*")
      .single();
    throwIf(error, "Could not update the QA audit score.");
    return mapQaAuditRow(data as Record<string, unknown>);
  }

  async scoreQaItem(
    auditId: string,
    itemKey: string,
    result: "yes" | "no" | "na" | "skipped",
    comment: string,
  ): Promise<QaAuditItemState> {
    const session = await this.requireSession();
    this.requirePermission(session, "qa.audit");
    const audit = await this.qaAuditRowOrThrow(session, auditId);
    if (audit.status === "finalized") {
      throw new Error("That audit is finalized — it can no longer be scored.");
    }
    const row = await this.qaItemRowOrThrow(audit, itemKey);
    // Client-side precheck gives the clear error; RLS + state machine enforce it.
    if (result === "no") recheckQaItemForScoring(mapQaAuditItemRow(row), await this.qaAutoContext(session, audit.siteId, audit.year, audit.quarter));
    const updated = scoreQaItemState(
      mapQaAuditItemRow(row),
      result,
      comment,
      session.userId,
      session.fullName || "Auditor",
    );
    const { data, error } = await this.client
      .from("qa_audit_items")
      .update(qaAuditItemToRow(audit.id, session.agencyId, updated))
      .eq("id", row.id)
      .select("*")
      .single();
    throwIf(error, "Could not save that score.");
    return mapQaAuditItemRow(data as Record<string, unknown>);
  }

  async finalizeQaAudit(
    auditId: string,
    signature: { name: string; mark: string },
  ): Promise<QaAudit> {
    const session = await this.requireSession();
    this.requirePermission(session, "qa.audit");
    const audit = await this.qaAuditRowOrThrow(session, auditId);
    if (audit.status === "finalized") {
      throw new Error("That audit is already finalized.");
    }
    const items = await this.getQaAuditItems(audit.id);
    const undecided = qaUndecidedItems(items);
    if (undecided.length > 0) {
      throw new Error(
        `${undecided.length} item${undecided.length === 1 ? " is" : "s are"} still undecided. Score or skip every item before finalizing.`,
      );
    }
    if (!signature.name.trim() || !signature.mark.trim()) {
      throw new Error("An adopted signature is required to finalize.");
    }
    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from("qa_audits")
      .update({
        status: "finalized",
        auditor_signature_name: signature.name.trim(),
        auditor_signature_mark: signature.mark.trim(),
        signed_at: now,
        score: scoreQaAudit(items),
      })
      .eq("id", audit.id)
      .select("*")
      .single();
    throwIf(error, "Could not finalize that QA audit.");
    const finalized = mapQaAuditRow(data as Record<string, unknown>);
    // Roll the site's schedule forward one quarter.
    const { data: schedule } = await this.client
      .from("qa_schedules")
      .select("id, next_due")
      .eq("agency_id", session.agencyId)
      .eq("site_id", audit.siteId)
      .eq("active", true)
      .maybeSingle();
    if (schedule) {
      await this.client
        .from("qa_schedules")
        .update({ next_due: nextQaDueDate(String((schedule as Record<string, unknown>).next_due)) })
        .eq("id", String((schedule as Record<string, unknown>).id));
    }
    return finalized;
  }

  async listQaAuditorGrants(): Promise<QaAuditorGrant[]> {
    const session = await this.requireSession();
    if (!canManageQaAuditorGrants(session)) throw new Error("Only an administrator can manage QA auditors.");
    const { data, error } = await this.client
      .from("hr_staff_permission_grants")
      .select("id, agency_id, staff_id, granted_by, granted_at, revoked_at, revoked_by")
      .eq("agency_id", session.agencyId)
      .eq("permission_key", "qa.audit")
      .order("granted_at", { ascending: false });
    if (error) throw new Error("Could not load QA auditors.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapQaAuditorGrantRow);
  }

  async grantQaAuditor(staffId: string): Promise<QaAuditorGrant> {
    const session = await this.requireSession();
    if (!canManageQaAuditorGrants(session)) throw new Error("Only an administrator can grant QA auditing.");
    const { data: member, error: memberError } = await this.client
      .from("memberships")
      .select("id, role_key, role")
      .eq("agency_id", session.agencyId)
      .eq("user_id", staffId)
      .maybeSingle();
    if (memberError || !member) throw new Error("Staff member not found.");
    const problem = qaAuditorGrantProblem(String(member.role_key ?? member.role));
    if (problem) throw new Error(problem);
    const existing = activeQaAuditorGrant(await this.listQaAuditorGrants(), staffId);
    if (existing) return existing;
    // The database re-checks: administrator only, eligible role,
    // granted_by = the caller (qa_auditor_grant migration).
    const { data, error } = await this.client
      .from("hr_staff_permission_grants")
      .insert({
        agency_id: session.agencyId,
        staff_id: staffId,
        permission_key: "qa.audit",
        granted_by: session.userId,
      })
      .select("id, agency_id, staff_id, granted_by, granted_at, revoked_at, revoked_by")
      .single();
    if (error || !data) throw new Error("Could not grant QA auditing.");
    await this.audit(session, "member.qa_auditor_granted", "QA auditing granted", "membership", String(member.id));
    return mapQaAuditorGrantRow(data as Record<string, unknown>);
  }

  async revokeQaAuditor(staffId: string): Promise<void> {
    const session = await this.requireSession();
    if (!canManageQaAuditorGrants(session)) throw new Error("Only an administrator can revoke QA auditing.");
    const { data, error } = await this.client
      .from("hr_staff_permission_grants")
      .update({ revoked_at: new Date().toISOString(), revoked_by: session.userId })
      .eq("agency_id", session.agencyId)
      .eq("staff_id", staffId)
      .eq("permission_key", "qa.audit")
      .is("revoked_at", null)
      .select("id");
    if (error) throw new Error("Could not revoke QA auditing.");
    if ((data ?? []).length) {
      await this.audit(session, "member.qa_auditor_revoked", "QA auditing revoked", "membership", staffId);
    }
  }

  async raiseQaDispute(
    auditId: string,
    itemKey: string,
    note: string,
    photos: QaPhotoInput[],
  ): Promise<QaAuditItemState> {
    const session = await this.requireSession();
    this.requirePermission(session, "qa.dispute");
    const audit = await this.qaAuditRowOrThrow(session, auditId);
    const row = await this.qaItemRowOrThrow(audit, itemKey);
    // Client prechecks give clear errors; the RPC re-validates + notifies.
    raiseQaDisputeState(
      mapQaAuditItemRow(row),
      note,
      photos,
      session.userId,
      session.fullName || "Staff",
    );
    const { data, error } = await this.client.rpc("raise_qa_dispute", {
      p_item_id: row.id,
      p_note: note,
      p_photos: photos,
    });
    throwIf(error, "Could not raise that dispute.");
    return mapQaAuditItemRow(data as Record<string, unknown>);
  }

  async resolveQaDispute(
    auditId: string,
    itemKey: string,
    approved: boolean,
    reason: string,
  ): Promise<QaAuditItemState> {
    const session = await this.requireSession();
    this.requirePermission(session, "qa.audit");
    const audit = await this.qaAuditRowOrThrow(session, auditId);
    const row = await this.qaItemRowOrThrow(audit, itemKey);
    resolveQaDisputeState(
      mapQaAuditItemRow(row),
      approved,
      reason,
      session.userId,
      session.fullName || "Auditor",
    );
    const { data, error } = await this.client.rpc("resolve_qa_dispute", {
      p_item_id: row.id,
      p_approved: approved,
      p_reason: reason,
    });
    throwIf(error, "Could not resolve that dispute.");
    const resolved = mapQaAuditItemRow(data as Record<string, unknown>);
    if (audit.status === "finalized") {
      await this.qaRefreshFinalizedScore(audit);
    }
    return resolved;
  }

  async listQaSchedules(filter?: { siteId?: string }): Promise<QaAuditSchedule[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    let query = this.client
      .from("qa_schedules")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("next_due", { ascending: true });
    if (filter?.siteId) query = query.eq("site_id", filter.siteId);
    query = this.qaSiteFilter(session, query, "site_id");
    const { data, error } = await query;
    throwIf(error, "Could not load QA schedules.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapQaScheduleRow);
  }

  async upsertQaSchedule(input: {
    siteId: string;
    nextDue: string;
    assignedAuditorId?: string | null;
    assignedAuditorName?: string | null;
  }): Promise<QaAuditSchedule> {
    const session = await this.requireSession();
    this.requirePermission(session, "qa.schedule");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== input.siteId) {
      throw new Error("You do not have permission to do that.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.nextDue)) {
      throw new Error("The due date must be a calendar date.");
    }
    const { data, error } = await this.client
      .from("qa_schedules")
      .upsert(
        {
          agency_id: session.agencyId,
          site_id: input.siteId,
          next_due: input.nextDue,
          assigned_auditor_id: input.assignedAuditorId ?? null,
          assigned_auditor_name: input.assignedAuditorName ?? null,
          active: true,
        },
        { onConflict: "agency_id,site_id" },
      )
      .select("*")
      .single();
    throwIf(error, "Could not save that QA schedule.");
    return mapQaScheduleRow(data as Record<string, unknown>);
  }

  async sweepQaScheduleReminders(): Promise<number> {
    const session = await this.requireSession();
    this.requirePermission(session, "qa.schedule");
    const { data, error } = await this.client.rpc("sweep_qa_schedule_reminders");
    throwIf(error, "Could not sweep QA schedule reminders.");
    return Number(data ?? 0);
  }

  async getQaSiteRanking(): Promise<QaRankedSite[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    let sitesQuery = this.client
      .from("sites")
      .select("id, name")
      .eq("agency_id", session.agencyId)
      .order("name");
    sitesQuery = this.qaSiteFilter(session, sitesQuery, "id");
    const { data: sites, error: sitesError } = await sitesQuery;
    throwIf(sitesError, "Could not load program sites.");
    let auditsQuery = this.client
      .from("qa_audits")
      .select("id, site_id, year, quarter, status, signed_at, score")
      .eq("agency_id", session.agencyId)
      .eq("status", "finalized");
    auditsQuery = this.qaSiteFilter(session, auditsQuery, "site_id");
    const { data: audits, error: auditsError } = await auditsQuery;
    throwIf(auditsError, "Could not load QA audits.");
    const bySite = new Map<string, QaAudit[]>();
    for (const row of (audits ?? []) as Record<string, unknown>[]) {
      const audit = mapQaAuditRow(row);
      const list = bySite.get(audit.siteId) ?? [];
      list.push(audit);
      bySite.set(audit.siteId, list);
    }
    const inputs = ((sites ?? []) as Record<string, unknown>[]).map((s) => {
      const siteAudits = (bySite.get(String(s.id)) ?? []).sort(
        (a, b) => b.year - a.year || b.quarter - a.quarter,
      );
      const latest = siteAudits[0] ?? null;
      const previous = siteAudits[1] ?? null;
      return {
        siteId: String(s.id),
        siteName: String(s.name),
        score: latest?.score?.pct ?? null,
        previousScore: previous?.score?.pct ?? null,
        trend:
          latest?.score?.pct != null && previous?.score?.pct != null
            ? latest.score.pct - previous.score.pct
            : null,
        criticalFails: latest?.score?.criticalFails.length ?? 0,
        auditId: latest?.id ?? null,
        finalizedAt: latest?.signedAt ?? null,
      };
    });
    return rankQaSites(inputs);
  }

  async getQaSiteHistory(siteId: string, includeOpen = false): Promise<QaAudit[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== siteId) {
      throw new Error("You do not have permission to do that.");
    }
    let query = this.client
      .from("qa_audits")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .order("year", { ascending: false })
      .order("quarter", { ascending: false });
    if (!includeOpen) query = query.eq("status", "finalized");
    const { data, error } = await query;
    throwIf(error, "Could not load QA audit history.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapQaAuditRow);
  }

  /** The caller's own acknowledgment row for one assignment (or null). */
  private async myDelegationAckRow(
    session: SessionUser,
    assignmentId: string,
  ): Promise<Record<string, unknown> | null> {
    const { data, error } = await this.client
      .from("delegation_acknowledgments")
      .select(
        "id, agency_id, assignment_id, staff_id, opened_at, signed_at, signature_name, signature_mark",
      )
      .eq("assignment_id", assignmentId)
      .eq("staff_id", session.userId)
      .maybeSingle();
    throwIf(error, "Could not load your acknowledgment.");
    return data ? (data as Record<string, unknown>) : null;
  }

  /** True when the caller holds a house_manager membership at the site. */
  private async isHouseManagerAtSite(
    session: SessionUser,
    siteId: string,
  ): Promise<boolean> {
    const { data } = await this.client
      .from("memberships")
      .select("role_key, role")
      .eq("user_id", session.userId)
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId);
    return ((data ?? []) as Record<string, unknown>[]).some(
      (m) => String(m.role_key ?? m.role) === "house_manager",
    );
  }

  /** Batch full_name lookup for a set of user ids. */
  private async profileNames(userIds: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(userIds)];
    const names = new Map<string, string>();
    if (!unique.length) return names;
    const { data, error } = await this.client
      .from("profiles")
      .select("id, full_name")
      .in("id", unique);
    throwIf(error, "Could not load staff names.");
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      names.set(row.id as string, (row.full_name as string) ?? "Staff member");
    }
    return names;
  }

  /** Activation rows -> domain, enriched with template + site names. */
  private async mapDelegationActivations(
    rows: Record<string, unknown>[],
  ): Promise<SiteDelegationActivation[]> {
    const templateIds = rows.map((r) => r.template_id as string);
    const siteIds = rows.map((r) => r.site_id as string);
    const templates = await this.delegationTemplateNames(templateIds);
    const sites = await this.delegationSiteNames(siteIds);
    return rows.map((row) => {
      const template = templates.get(row.template_id as string);
      return {
        id: row.id as string,
        agencyId: row.agency_id as string,
        templateId: row.template_id as string,
        templateName: template?.name ?? "Unknown template",
        templateCategory: (template?.category ??
          "Health monitoring") as DelegationTemplateCategory,
        siteId: row.site_id as string,
        siteName: sites.get(row.site_id as string) ?? "Unknown site",
        status: row.status as SiteDelegationActivation["status"],
        activatedAt: row.activated_at as string,
        activatedBy: (row.activated_by as string) ?? "",
      };
    });
  }

  /** Assignment rows -> domain, enriched with template/individual/site names. */
  private async mapDelegationAssignments(
    rows: Record<string, unknown>[],
  ): Promise<IndividualDelegationAssignment[]> {
    const templateIds = rows.map((r) => r.template_id as string);
    const individualIds = rows.map((r) => r.individual_id as string);
    const siteIds = rows.map((r) => r.site_id as string);
    const templates = await this.delegationTemplateNames(templateIds);
    const individuals = await this.delegationIndividualNames(individualIds);
    const sites = await this.delegationSiteNames(siteIds);
    return rows.map((row) => {
      const template = templates.get(row.template_id as string);
      return {
        id: row.id as string,
        agencyId: row.agency_id as string,
        activationId: row.activation_id as string,
        templateId: row.template_id as string,
        templateName: template?.name ?? "Unknown template",
        individualId: row.individual_id as string,
        individualName:
          individuals.get(row.individual_id as string) ?? "Unknown individual",
        siteId: row.site_id as string,
        siteName: sites.get(row.site_id as string) ?? "Unknown site",
        status: row.status as IndividualDelegationAssignment["status"],
        assignedAt: row.assigned_at as string,
        assignedBy: (row.assigned_by as string) ?? "",
      };
    });
  }

  private async delegationTemplateNames(
    templateIds: string[],
  ): Promise<Map<string, { name: string; category: string }>> {
    const unique = [...new Set(templateIds)].filter(Boolean);
    const map = new Map<string, { name: string; category: string }>();
    if (!unique.length) return map;
    const { data, error } = await this.client
      .from("delegation_templates")
      .select("id, name, category")
      .in("id", unique);
    throwIf(error, "Could not load delegation templates.");
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      map.set(row.id as string, {
        name: row.name as string,
        category: row.category as string,
      });
    }
    return map;
  }

  private async delegationIndividualNames(
    individualIds: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(individualIds)].filter(Boolean);
    const map = new Map<string, string>();
    if (!unique.length) return map;
    const { data, error } = await this.client
      .from("individuals")
      .select("id, full_name")
      .in("id", unique);
    throwIf(error, "Could not load individual names.");
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      map.set(row.id as string, (row.full_name as string) ?? "Unknown");
    }
    return map;
  }

  private async delegationSiteNames(
    siteIds: string[],
  ): Promise<Map<string, string>> {
    const unique = [...new Set(siteIds)].filter(Boolean);
    const map = new Map<string, string>();
    if (!unique.length) return map;
    const { data, error } = await this.client
      .from("sites")
      .select("id, name")
      .in("id", unique);
    throwIf(error, "Could not load site names.");
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      map.set(row.id as string, (row.name as string) ?? "Unknown site");
    }
    return map;
  }
  // ===== LIFEPATH-P4 HOSTED (certificates) =====
  // LIFEPATH-P4 (certificates): HR certificate tracking (HostedApi, Supabase).
  // Storage bucket is `staff-certificates` (created by the Phase 4 migration);
  // file paths look like `agency/<agencyId>/certs/<certId>/<file>`.

  private requireCertificateWrite(session: SessionUser) {
    this.requirePermission(session, "certificates.manage");
  }

  private requireCertificateRead(session: SessionUser) {
    if (
      !hasPermission(session, "certificates.manage") &&
      !hasPermission(session, "hr.view_staff") &&
      // AUDITOR-NAV (wave 7U): the auditor reads certificates read-only;
      // writes stay behind the certificates.manage write gate.
      !canReadAsAuditor(session)
    ) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private mapCertificate(row: Record<string, unknown>): StaffCertificate {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      userId: row.user_id as string,
      certName: row.cert_name as string,
      issuedOn: String(row.issued_on).slice(0, 10),
      expiresOn: String(row.expires_on).slice(0, 10),
      filePath: (row.storage_path as string) ?? null,
      fileName: (row.file_name as string) ?? null,
      enteredBy: row.entered_by as string,
      createdAt: row.created_at as string,
      requirementId: (row.requirement_id as string) ?? null,
      issuer: (row.issuer as string) ?? null,
    };
  }

  private async fetchCertificateRow(session: SessionUser, id: string) {
    const { data, error } = await this.client
      .from("staff_certificates")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    throwIf(error, "Could not load the certificate.");
    if (!data || (data as Record<string, unknown>).agency_id !== session.agencyId) {
      throw new Error("Certificate not found.");
    }
    return data as Record<string, unknown>;
  }

  async listCertificates(userId: string): Promise<StaffCertificate[]> {
    const session = await this.requireSession();
    // H-19 (HR P0, 2026-12-05): a staff member always reads their OWN
    // certificate records (RLS: staff_certificates_select_self), so the
    // self-view shows exactly the record HR entered.
    if (userId !== session.userId) this.requireCertificateRead(session);
    const { data, error } = await this.client
      .from("staff_certificates")
      .select("*")
      .eq("user_id", userId)
      .order("expires_on", { ascending: true });
    throwIf(error, "Could not load certificates.");
    return (data ?? []).map((row) => this.mapCertificate(row as Record<string, unknown>));
  }

  async addCertificate(input: AddCertificateInput): Promise<StaffCertificate> {
    const session = await this.requireSession();
    this.requireCertificateWrite(session);
    const certName = input.certName.trim();
    if (!certName) throw new Error("Enter the certificate name.");
    validateCertificateDates(input.issuedOn, input.expiresOn);
    const { data: profile, error: profileError } = await this.client
      .from("profiles")
      .select("id")
      .eq("id", input.userId)
      .eq("home_agency_id", session.agencyId)
      .maybeSingle();
    throwIf(profileError, "Could not verify the staff member.");
    if (!profile) throw new Error("Staff member not found.");
    const { data, error } = await this.client
      .from("staff_certificates")
      .insert({
        agency_id: session.agencyId,
        user_id: input.userId,
        cert_name: certName,
        issued_on: input.issuedOn,
        expires_on: input.expiresOn,
        entered_by: session.userId,
      })
      .select("*")
      .single();
    throwIf(error, "Could not save the certificate.");
    const cert = this.mapCertificate(data as Record<string, unknown>);
    await this.audit(
      session,
      "certificate.added",
      `${cert.certName} recorded (renews ${cert.expiresOn})`,
      "certificate",
      cert.id,
    );
    notifyReadinessChanged();
    return cert;
  }

  async uploadCertificateFile(
    input: UploadCertificateFileInput,
  ): Promise<StaffCertificate> {
    const session = await this.requireSession();
    this.requireCertificateWrite(session);
    validateCertificateFile(input.file);
    const cert = await this.addCertificate({
      userId: input.userId,
      certName: input.certName,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
    });
    const safeName = input.file.name.replace(/[^\w.\-]+/g, "_") || "certificate.pdf";
    const storagePath = `agency/${session.agencyId}/certs/${cert.id}/${safeName}`;
    const { error: uploadError } = await this.client.storage
      .from("staff-certificates")
      .upload(storagePath, input.file, {
        contentType: input.file.type || "application/pdf",
        upsert: false,
      });
    if (uploadError) {
      await this.client.from("staff_certificates").delete().eq("id", cert.id);
      throw new Error(uploadError.message || "Could not store the certificate file.");
    }
    const { data, error } = await this.client
      .from("staff_certificates")
      .update({ storage_path: storagePath, file_name: input.file.name })
      .eq("id", cert.id)
      .select("*")
      .single();
    throwIf(error, "Could not link the certificate file.");
    const linked = this.mapCertificate(data as Record<string, unknown>);
    await this.audit(
      session,
      "certificate.uploaded",
      `Certificate file uploaded for ${linked.certName}`,
      "certificate",
      linked.id,
    );
    return linked;
  }

  async updateCertificate(
    id: string,
    input: UpdateCertificateInput,
  ): Promise<StaffCertificate> {
    const session = await this.requireSession();
    this.requireCertificateWrite(session);
    const current = this.mapCertificate(await this.fetchCertificateRow(session, id));
    const certName = input.certName?.trim() ?? current.certName;
    if (!certName) throw new Error("Enter the certificate name.");
    const issuedOn = input.issuedOn ?? current.issuedOn;
    const expiresOn = input.expiresOn ?? current.expiresOn;
    validateCertificateDates(issuedOn, expiresOn);
    const { data, error } = await this.client
      .from("staff_certificates")
      .update({ cert_name: certName, issued_on: issuedOn, expires_on: expiresOn })
      .eq("id", id)
      .select("*")
      .single();
    throwIf(error, "Could not update the certificate.");
    const updated = this.mapCertificate(data as Record<string, unknown>);
    await this.audit(
      session,
      "certificate.updated",
      `${updated.certName} updated (renews ${updated.expiresOn})`,
      "certificate",
      updated.id,
    );
    notifyReadinessChanged();
    return updated;
  }

  async deleteCertificate(id: string): Promise<void> {
    const session = await this.requireSession();
    this.requireCertificateWrite(session);
    const row = await this.fetchCertificateRow(session, id);
    const cert = this.mapCertificate(row);
    // A file the staff member sent stays with their submission.
    if (cert.filePath && !isSubmissionPath(cert.filePath)) {
      await this.client.storage.from("staff-certificates").remove([cert.filePath]);
    }
    const { error } = await this.client.from("staff_certificates").delete().eq("id", id);
    throwIf(error, "Could not delete the certificate.");
    await this.audit(
      session,
      "certificate.deleted",
      `${cert.certName} removed`,
      "certificate",
      cert.id,
    );
    notifyReadinessChanged();
  }

  async certificatesExpiringSoon(days: number): Promise<ExpiringCertificate[]> {
    const session = await this.requireSession();
    this.requireCertificateRead(session);
    const today = todayIso();
    const { data, error } = await this.client
      .from("staff_certificates")
      .select("*, profiles!staff_certificates_user_id_fkey(full_name)")
      .eq("agency_id", session.agencyId)
      .order("expires_on", { ascending: true });
    throwIf(error, "Could not load certificates.");
    const out: ExpiringCertificate[] = [];
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const cert = this.mapCertificate(row);
      const remaining = daysRemaining(cert.expiresOn, today);
      if (remaining > days) continue;
      const profile = row.profiles as { full_name?: string } | null;
      out.push({
        ...cert,
        staffName: profile?.full_name ?? "Unknown staff",
        daysRemaining: remaining,
      });
    }
    return out.sort((a, b) => a.daysRemaining - b.daysRemaining);
  }

  async certificateFileUrl(id: string): Promise<string> {
    const session = await this.requireSession();
    this.requireCertificateRead(session);
    const cert = this.mapCertificate(await this.fetchCertificateRow(session, id));
    if (!cert.filePath) throw new Error("This certificate has no file attached.");
    const { data, error } = await this.client.storage
      .from("staff-certificates")
      .createSignedUrl(cert.filePath, 300);
    throwIf(error, "Could not open the certificate file.");
    return data!.signedUrl;
  }

  // Staff-sent certificates (20261224150000). Both writes are one database
  // call each: the record, its audit entry and its notices land together.
  private mapSubmission(row: Record<string, unknown>): CertificateSubmission {
    const text = (key: string) => (row[key] == null ? null : String(row[key]));
    const day = (key: string) => text(key)?.slice(0, 10) ?? null;
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      userId: String(row.user_id),
      staffName: (row.staff as { full_name?: string } | null)?.full_name ?? "Unknown staff",
      status: row.status as CertificateSubmission["status"],
      certName: String(row.cert_name),
      requirementId: text("requirement_id"),
      typeLabel: text("type_label"),
      issuedOn: day("issued_on") ?? "",
      expiresOn: day("expires_on"),
      issuer: text("issuer"),
      filePath: String(row.storage_path),
      fileName: String(row.file_name),
      fileSha256: String(row.file_sha256),
      sameFileAsOther: row.same_file_as_other === true,
      submittedAt: String(row.submitted_at),
      decidedBy: text("decided_by"),
      decidedAt: text("decided_at"),
      decisionReason: text("decision_reason"),
      certificateId: text("certificate_id"),
    };
  }

  private submissionRows() {
    return this.client
      .from("staff_certificate_submissions")
      .select("*, staff:profiles!staff_certificate_submissions_user_id_agency_id_fkey(full_name)");
  }

  async submitCertificate(input: SubmitCertificateInput): Promise<void> {
    const session = await this.requireSession();
    this.requirePermission(session, "hub.access");
    validateSubmission(input, centralTodayIso());
    const id = crypto.randomUUID();
    const path = submissionPath(session.agencyId, session.userId, id, input.file.name);
    const sha = await fileSha256(await input.file.arrayBuffer());
    const files = this.client.storage.from("staff-certificates");
    const { error: uploadError } = await files.upload(path, input.file, {
      contentType: input.file.type || "application/pdf",
      upsert: false,
    });
    if (uploadError) throw new Error("Could not send the file. Check your connection and try again.");
    const { error } = await this.client.rpc("submit_staff_certificate", {
      p_id: id,
      p_agency_id: session.agencyId,
      p_cert_name: input.certName.trim(),
      p_issued_on: input.issuedOn,
      p_expires_on: input.expiresOn,
      p_issuer: input.issuer,
      p_requirement_id: input.requirementId,
      p_type_label: input.typeLabel,
      p_storage_path: path,
      p_file_name: input.file.name.slice(-255),
      p_file_sha256: sha,
    });
    if (error) {
      // Refused (e.g. already sent). The database lets the sender remove only
      // a file that never became a submission.
      await files.remove([path]).catch(() => undefined);
      throwIf(error, "Could not send the certificate.");
    }
  }

  async listMyCertificateSubmissions(): Promise<CertificateSubmission[]> {
    const session = await this.requireSession();
    const { data, error } = await this.submissionRows()
      .eq("agency_id", session.agencyId)
      .eq("user_id", session.userId)
      .order("submitted_at", { ascending: false });
    throwIf(error, "Could not load the certificates you sent.");
    return (data ?? []).map((row) => this.mapSubmission(row as Record<string, unknown>));
  }

  async listCertificateSubmissions(): Promise<CertificateSubmission[]> {
    const session = await this.requireSession();
    this.requireCertificateWrite(session);
    const [waiting, decided] = await Promise.all([
      this.submissionRows().eq("agency_id", session.agencyId).eq("status", "pending")
        .order("submitted_at", { ascending: true }),
      this.submissionRows().eq("agency_id", session.agencyId).neq("status", "pending")
        .order("decided_at", { ascending: false }).limit(30),
    ]);
    throwIf(waiting.error ?? decided.error, "Could not load certificates to review.");
    return [...(waiting.data ?? []), ...(decided.data ?? [])]
      .map((row) => this.mapSubmission(row as Record<string, unknown>));
  }

  async decideCertificateSubmission(input: DecideCertificateInput): Promise<void> {
    const session = await this.requireSession();
    this.requireCertificateWrite(session);
    validateDecision(input, centralTodayIso());
    const { error } = await this.client.rpc("decide_staff_certificate", input.approve
      ? {
          p_id: input.submissionId,
          p_approve: true,
          p_cert_name: input.certName.trim(),
          p_issued_on: input.issuedOn,
          p_expires_on: input.expiresOn,
          p_issuer: input.issuer,
          p_requirement_id: input.requirementId,
          p_replace_id: input.replaceCertificateId,
        }
      : { p_id: input.submissionId, p_approve: false, p_reason: input.reason.trim() });
    throwIf(error, "Could not save your decision.");
    notifyReadinessChanged();
  }

  async certificateSubmissionFile(id: string): Promise<CertificateFile> {
    await this.requireSession();
    const { data: row, error } = await this.client
      .from("staff_certificate_submissions")
      .select("storage_path, file_name")
      .eq("id", id)
      .maybeSingle();
    throwIf(error, "Could not open the certificate file.");
    if (!row) throw new Error("You do not have permission to do that.");
    const file = row as { storage_path: string; file_name: string };
    // Downloaded with the caller's own session: no shareable link is made.
    const { data, error: fileError } = await this.client.storage.from("staff-certificates").download(file.storage_path);
    if (fileError || !data) throw new Error("Could not open the certificate file.");
    return {
      bytes: new Uint8Array(await data.arrayBuffer()),
      contentType: data.type || "application/pdf",
      fileName: file.file_name,
    };
  }
  // ===== AUDIT-READINESS HOSTED (corrective actions) =====
  // AUDIT-READINESS: corrective-action workflow (HostedApi, Supabase).
  // Table: public.corrective_actions (migration 20260914070000_audit_readiness.sql).
  // Site scope (reviewer HOLD fix-up, PR #199): every action belongs to
  // a home. Reads and writes follow correctiveActionInScope — agency
  // management and auditors see the whole agency; everyone else reaches
  // an action only through its site (membership home or an active
  // assignment there); a site-less action is agency-level, management
  // only. The same rule is enforced by RLS
  // (private.corrective_action_in_scope in
  // 20261031170000_hm_corrective_actions_seed.sql); this layer mirrors
  // it so callers get the app's own errors, not raw RLS failures.

  private requireCorrectiveActionWrite(session: SessionUser) {
    this.requirePermission(session, "correctiveActions.manage");
  }

  /** Agency-management tier: a record's site never narrows these users. */
  private isCorrectiveActionManager(session: SessionUser): boolean {
    return (
      session.platformAdmin ||
      (CORRECTIVE_ACTION_AGENCY_ROLES as readonly string[]).includes(session.roleKey)
    );
  }

  /** Assignments + Individual site refs the scope predicates resolve against. */
  private async correctiveActionScopeData(session: SessionUser) {
    const [assignments, individuals] = await Promise.all([
      this.agencyAssignments(session.agencyId),
      this.agencyIndividualRefs(session.agencyId),
    ]);
    return { assignments, individuals };
  }

  private async correctiveActionMembership(session: SessionUser, userId: string) {
    const { data } = await this.client
      .from("memberships")
      .select("user_id, site_id, expires_on")
      .eq("agency_id", session.agencyId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!data) return null;
    const r = data as Record<string, unknown>;
    return {
      userId: r.user_id as string,
      siteId: (r.site_id as string | null) ?? null,
      expiresOn: (r.expires_on as string | null) ?? null,
    };
  }

  /** The assignee must currently work at the action's home: membership
   *  home site there, or an ACTIVE staff assignment that places them
   *  there — never an assignment that has ended or not yet started. */
  private async assertCorrectiveActionPlacement(
    session: SessionUser,
    siteId: string | null,
    assigneeId: string | null,
    scope: {
      assignments: StaffAssignment[];
      individuals: { id: string; siteId: string }[];
    },
  ) {
    if (!siteId) return;
    const { data: site } = await this.client
      .from("sites")
      .select("id")
      .eq("id", siteId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    if (!site) throw new Error("Choose a home in this agency.");
    if (
      !this.isCorrectiveActionManager(session) &&
      !canActAtSite(session, siteId, scope.assignments, scope.individuals)
    ) {
      throw new Error("Choose a home you manage.");
    }
    if (assigneeId) {
      const member = await this.correctiveActionMembership(session, assigneeId);
      const today = centralTodayIso();
      if (
        !member ||
        (member.expiresOn && member.expiresOn < today) ||
        !staffActiveAtSite(
          { userId: member.userId, agencyId: session.agencyId, siteId: member.siteId },
          siteId,
          scope.assignments,
          scope.individuals,
        )
      ) {
        throw new Error("Assign corrective actions to staff who work at that home.");
      }
    }
  }

  /**
   * Resolve the home a NEW corrective action belongs to, in order: the
   * QA audit that raised it, the explicit site, the creator's home
   * (site-scoped creators' actions belong to their home), then the
   * assignee's home (so a manager's assignment lands in the assignee's
   * house). Null survives only for agency-level actions.
   */
  private async resolveNewCorrectiveActionSite(
    session: SessionUser,
    input: {
      siteId?: string | null;
      qaAuditId?: string | null;
      assignedToUserId?: string | null;
    },
    scope: {
      assignments: StaffAssignment[];
      individuals: { id: string; siteId: string }[];
    },
  ): Promise<{ siteId: string | null; qaAuditId: string | null }> {
    let siteId = input.siteId ?? null;
    const qaAuditId = input.qaAuditId ?? null;
    if (qaAuditId) {
      const { data: audit } = await this.client
        .from("qa_audits")
        .select("id, site_id")
        .eq("id", qaAuditId)
        .eq("agency_id", session.agencyId)
        .maybeSingle();
      if (!audit) throw new Error("QA review not found.");
      const auditSite = (audit as Record<string, unknown>).site_id as string;
      if (siteId && siteId !== auditSite) {
        throw new Error("The corrective action's home must match its QA review.");
      }
      siteId = auditSite;
    }
    if (!siteId && !this.isCorrectiveActionManager(session) && session.siteId) {
      siteId = session.siteId;
    }
    if (!siteId && input.assignedToUserId) {
      const member = await this.correctiveActionMembership(session, input.assignedToUserId);
      if (member?.siteId) siteId = member.siteId;
    }
    await this.assertCorrectiveActionPlacement(
      session,
      siteId,
      input.assignedToUserId ?? null,
      scope,
    );
    return { siteId, qaAuditId };
  }

  private mapCorrectiveActionRow(row: Record<string, unknown>): CorrectiveAction {
    const action = correctiveActionFromRow(row);
    const profile = row.profiles as { full_name?: string } | null;
    if (profile?.full_name) action.assignedToName = profile.full_name;
    return action;
  }

  private async fetchCorrectiveActionRow(session: SessionUser, id: string) {
    const { data, error } = await this.client
      .from("corrective_actions")
      .select("*, profiles!corrective_actions_assigned_to_user_id_fkey(full_name)")
      .eq("id", id)
      .maybeSingle();
    throwIf(error, "Could not load the corrective action.");
    if (!data || (data as Record<string, unknown>).agency_id !== session.agencyId) {
      throw new Error("Corrective action not found.");
    }
    const row = data as Record<string, unknown>;
    const scope = await this.correctiveActionScopeData(session);
    if (
      !correctiveActionInScope(
        session,
        {
          agencyId: row.agency_id as string,
          siteId: (row.site_id as string | null) ?? null,
        },
        scope.assignments,
        scope.individuals,
      )
    ) {
      throw new Error("Corrective action not found.");
    }
    return row;
  }

  async getReadinessSources(): Promise<ReadinessSources> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    const { data, error } = await this.client.rpc("readiness_evidence", {
      p_agency_id: session.agencyId,
    });
    throwIf(error, "Could not load readiness evidence.");
    return mapReadinessSources(data);
  }

  async listCorrectiveActions(input?: {
    status?: "open" | "in_progress" | "resolved" | "overdue";
    assignedToUserId?: string;
  }): Promise<CorrectiveAction[]> {
    const session = await this.requireSession();
    const now = new Date();
    let query = this.client
      .from("corrective_actions")
      .select("*, profiles!corrective_actions_assigned_to_user_id_fkey(full_name)")
      .eq("agency_id", session.agencyId);
    if (input?.assignedToUserId) {
      query = query.eq("assigned_to_user_id", input.assignedToUserId);
    }
    const { data, error } = await query;
    throwIf(error, "Could not load corrective actions.");
    const scope = await this.correctiveActionScopeData(session);
    let rows = (data ?? [])
      .map((row) => this.mapCorrectiveActionRow(row as Record<string, unknown>))
      .filter((row) =>
        correctiveActionInScope(session, row, scope.assignments, scope.individuals),
      );
    if (input?.status) {
      rows = rows.filter(
        (row) => deriveCorrectiveActionStatus(row, now) === input.status,
      );
    }
    return sortCorrectiveActions(rows, now);
  }

  async addCorrectiveAction(input: AddCorrectiveActionInput): Promise<CorrectiveAction> {
    const session = await this.requireSession();
    this.requireCorrectiveActionWrite(session);
    const errors = validateCorrectiveActionInput(input);
    if (errors.length > 0) throw new Error(errors[0]);
    if (input.assignedToUserId) {
      const { data: profile, error: profileError } = await this.client
        .from("profiles")
        .select("id")
        .eq("id", input.assignedToUserId)
        .eq("home_agency_id", session.agencyId)
        .maybeSingle();
      throwIf(profileError, "Could not verify the staff member.");
      if (!profile) throw new Error("Staff member not found.");
    }
    const scope = await this.correctiveActionScopeData(session);
    const placement = await this.resolveNewCorrectiveActionSite(session, input, scope);
    const { data, error } = await this.client
      .from("corrective_actions")
      .insert(
        buildCorrectiveActionRow({
          agencyId: session.agencyId,
          createdByUserId: session.userId,
          data: { ...input, siteId: placement.siteId, qaAuditId: placement.qaAuditId },
        }),
      )
      .select("*, profiles!corrective_actions_assigned_to_user_id_fkey(full_name)")
      .single();
    throwIf(error, "Could not save the corrective action.");
    const action = this.mapCorrectiveActionRow(data as Record<string, unknown>);
    await this.audit(
      session,
      "corrective_action.added",
      `Corrective action "${action.title}" created${action.assignedToName ? `, assigned to ${action.assignedToName}` : ""}`,
      "corrective_action",
      action.id,
    );
    return action;
  }

  async updateCorrectiveAction(
    id: string,
    input: UpdateCorrectiveActionInput,
  ): Promise<CorrectiveAction> {
    const session = await this.requireSession();
    this.requireCorrectiveActionWrite(session);
    const current = this.mapCorrectiveActionRow(await this.fetchCorrectiveActionRow(session, id));
    const title = input.title?.trim() ?? current.title;
    const dueOn = input.dueOn !== undefined ? input.dueOn?.trim() || null : current.dueOn;
    const errors = validateCorrectiveActionInput({ title, dueOn });
    if (errors.length > 0) throw new Error(errors[0]);
    if (input.assignedToUserId !== undefined && input.assignedToUserId) {
      const { data: profile, error: profileError } = await this.client
        .from("profiles")
        .select("id")
        .eq("id", input.assignedToUserId)
        .eq("home_agency_id", session.agencyId)
        .maybeSingle();
      throwIf(profileError, "Could not verify the staff member.");
      if (!profile) throw new Error("Staff member not found.");
    }
    if (input.siteId !== undefined || input.assignedToUserId !== undefined) {
      const scope = await this.correctiveActionScopeData(session);
      const nextSiteId = input.siteId !== undefined ? input.siteId : current.siteId;
      const nextAssigneeId =
        input.assignedToUserId !== undefined ? input.assignedToUserId : current.assignedToUserId;
      if (input.siteId === null && current.siteId && !this.isCorrectiveActionManager(session)) {
        throw new Error("Only agency management can move an action agency-wide.");
      }
      await this.assertCorrectiveActionPlacement(session, nextSiteId, nextAssigneeId, scope);
    }
    const patch: Record<string, unknown> = {};
    if (input.title !== undefined) patch.title = title;
    if (input.description !== undefined)
      patch.description = input.description?.trim() ?? "";
    if (input.assignedToUserId !== undefined)
      patch.assigned_to_user_id = input.assignedToUserId;
    if (input.siteId !== undefined) patch.site_id = input.siteId;
    if (input.dueOn !== undefined) patch.due_on = dueOn;
    if (input.storedStatus !== undefined) patch.status = input.storedStatus;
    if (input.linkedRiskId !== undefined) patch.linked_risk_id = input.linkedRiskId;
    if (input.linkedRiskSource !== undefined)
      patch.linked_risk_source = input.linkedRiskSource;
    const { data, error } = await this.client
      .from("corrective_actions")
      .update(patch)
      .eq("id", id)
      .select("*, profiles!corrective_actions_assigned_to_user_id_fkey(full_name)")
      .single();
    throwIf(error, "Could not update the corrective action.");
    const updated = this.mapCorrectiveActionRow(data as Record<string, unknown>);
    await this.audit(
      session,
      "corrective_action.updated",
      `Corrective action "${updated.title}" updated`,
      "corrective_action",
      updated.id,
    );
    return updated;
  }

  async resolveCorrectiveAction(id: string): Promise<CorrectiveAction> {
    return this.updateCorrectiveAction(id, { storedStatus: "resolved" });
  }

  // ===== THERAP-CORE-GAPS-1 HOSTED (event reports, behavior, health) =====
  // Tables: public.ger_reports, public.behavior_plans,
  // public.health_track_entries (migration 20261027120000_therap_core_gaps_1.sql).

  /** Emit one incident.followup alert via notify-event; never breaks a mutation. */
  private async emitFollowupAlert(input: {
    session: SessionUser;
    userId: string | null;
    roleKey: string | null;
    title: string;
    body: string;
    individualId: string;
    entityId: string;
    entityType: string;
    dedupeKey: string;
  }): Promise<void> {
    try {
      const { error } = await this.client.functions.invoke("notify-event", {
        body: {
          agency_id: input.session.agencyId,
          user_id: input.userId,
          role_key: input.roleKey,
          type: "incident.followup",
          title: input.title,
          body: input.body,
          deep_link: `/plans/${input.individualId}`,
          entity_type: input.entityType,
          entity_id: input.entityId,
          dedupe_key: input.dedupeKey,
        },
      });
      if (error) {
        console.warn("[notifications] notify-event failed:", error.message);
      }
    } catch (err) {
      console.warn("[notifications] notify-event threw:", err);
    }
  }

  private async houseManagerIdsForSite(
    session: SessionUser,
    siteId: string,
  ): Promise<string[]> {
    const { data, error } = await this.client
      .from("memberships")
      .select("user_id, expires_on")
      .eq("agency_id", session.agencyId)
      .eq("role_key", "house_manager")
      .eq("site_id", siteId);
    if (error) return [];
    const today = centralTodayIso();
    return (data ?? [])
      .filter((row) => {
        const expires = (row as { expires_on?: string | null }).expires_on;
        return !expires || expires >= today;
      })
      .map((row) => (row as { user_id: string }).user_id);
  }

  private async fetchGerReportRow(session: SessionUser, id: string) {
    const { data, error } = await this.client
      .from("ger_reports")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    throwIf(error, "Could not load the event report.");
    if (!data || (data as Record<string, unknown>).agency_id !== session.agencyId) {
      throw new Error("Event report not found.");
    }
    const report = gerReportFromRow(data as Record<string, unknown>);
    // Nurses review across the agency's homes (clinical oversight).
    if (!canAccessSite(session, report.siteId) && session.roleKey !== "nurse") {
      throw new Error("Event report not found.");
    }
    // Reporter-only read for DSPs: a report they did not author is
    // indistinguishable from one that does not exist.
    if (!canReadGerReport(report, session)) {
      throw new Error("Event report not found.");
    }
    return report;
  }

  async listGerReports(input: GerReportFilter): Promise<GerReport[]> {
    const session = await this.requireSession();
    if (!canViewGerReports(session)) return [];
    if (!canAccessSite(session, input.siteId) && session.roleKey !== "nurse") return [];
    const { individualId, from, to } = input;
    const found = await readAllRows((first, last) => {
      let query = this.client
        .from("ger_reports")
        .select("*", { count: "exact" })
        .eq("agency_id", session.agencyId)
        .eq("site_id", input.siteId);
      if (individualId) query = query.or(`individual_id.eq.${individualId},linked_individual_ids.cs.{${individualId}}`);
      if (from) query = query.gte("event_date", from);
      if (to) query = query.lte("event_date", to);
      return query.order("event_date", { ascending: false }).order("id", { ascending: true }).range(first, last);
    }, "Could not load every event report. Try again.");
    const rows = found.map((row) => gerReportFromRow(row)).filter((row) => canReadGerReport(row, session));
    // Overdue alerts go out when the home's list is opened, not when one person's month is printed.
    if (!individualId) await this.queueGerOverdueAlerts(session, rows);
    return sortGerReports(rows);
  }

  async listGerReportsAbout(input: Required<GerReportFilter>): Promise<GerReport[]> {
    const session = await this.requireSession();
    const { siteId, individualId, from, to } = input;
    // Asked before the reports, so a reader without access to this home pulls nothing down.
    wholeGerListAbout(session, siteId, [], []);
    const [moves, found] = await Promise.all([
      this.client
        .from("individual_transfers")
        .select("from_site_id, created_at")
        .eq("agency_id", session.agencyId)
        .eq("individual_id", individualId),
      readAllRows((first, last) => this.client
        .from("ger_reports")
        .select("*", { count: "exact" })
        .eq("agency_id", session.agencyId)
        .or(`individual_id.eq.${individualId},linked_individual_ids.cs.{${individualId}}`)
        .gte("event_date", from)
        .lte("event_date", to)
        .order("event_date", { ascending: false })
        .order("id", { ascending: true })
        .range(first, last), "Could not load every event report. Try again."),
    ]);
    throwIf(moves.error, "Could not load where this Individual lived.");
    const homesLeft = ((moves.data ?? []) as { from_site_id: string | null; created_at: string }[])
      .filter((move) => centralTodayIso(new Date(move.created_at)) >= from)
      .map((move) => move.from_site_id);
    return wholeGerListAbout(session, siteId, homesLeft, found.map((row) => gerReportFromRow(row)));
  }

  /** T663: one report by id; null when it is gone or outside this person's access. */
  async getGerReport(id: string): Promise<GerReport | null> {
    const session = await this.requireSession();
    if (!canViewGerReports(session)) return null;
    // A mistyped address is a missing report, not a database error.
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    try {
      return await this.fetchGerReportRow(session, id);
    } catch (err) {
      // A failed read must not look like a missing report.
      if (err instanceof Error && err.message === "Event report not found.") return null;
      throw err;
    }
  }

  async listAgencyGerReports(): Promise<GerReport[]> {
    const session = await this.requireSession();
    if (!canViewGerReports(session)) return [];
    const { data, error } = await this.client
      .from("ger_reports")
      .select("*")
      .eq("agency_id", session.agencyId)
      .in("status", ["submitted", "approved"]);
    throwIf(error, "Could not load event reports.");
    const rows = (data ?? [])
      .map((row) => gerReportFromRow(row as Record<string, unknown>))
      .filter(
        (row) =>
          (canAccessSite(session, row.siteId) || session.roleKey === "nurse") &&
          canReadGerReport(row, session),
      );
    await this.queueGerOverdueAlerts(session, rows);
    return sortGerReports(rows);
  }

  /** Overdue follow-ups alert the assigned manager (or HM/PM/nurse set). */
  private async queueGerOverdueAlerts(session: SessionUser, rows: GerReport[]) {
    const today = centralTodayIso();
    for (const report of rows) {
      if (!gerNeedsFollowUp(report)) continue;
      if (!report.resolutionDueOn || report.resolutionDueOn >= today) continue;
      const person = await this.individualRecord(report.individualId);
      const targets = gerSubmitNotificationTargets({
        gerId: `${report.id}:overdue:${report.resolutionDueOn}`,
        houseManagerUserIds: report.assignedManagerUserId
          ? [report.assignedManagerUserId]
          : await this.houseManagerIdsForSite(session, report.siteId),
      });
      await Promise.allSettled(
        targets.map((target) =>
          this.emitFollowupAlert({
            session,
            userId: target.userId,
            roleKey: target.roleKey,
            title: `Event follow-up overdue — ${person?.fullName ?? "An Individual"}`,
            body: `Follow-up on the ${report.eventType} of ${report.eventDate} was due ${report.resolutionDueOn} and is still open.`,
            individualId: report.individualId,
            entityType: "ger_report",
            entityId: report.id,
            dedupeKey: target.dedupeKey,
          }),
        ),
      );
    }
  }

  /**
   * GER site integrity: a report belongs to the home its Individual lives
   * at. Resolve every Individual on the draft to their home so validation
   * can reject a report filed under the wrong home — and its alerts and
   * review queue can never route to the wrong home's managers. The stored
   * row's site always comes from the Individual, never from the caller.
   */
  private async gerSiteContext(session: SessionUser, draft: GerReportDraft) {
    const person = await this.individualRecord(draft.individualId);
    const linkedSiteIds: Record<string, string | null> = {};
    for (const linkedId of draft.linkedIndividualIds ?? []) {
      const linked = await this.individualRecord(linkedId);
      linkedSiteIds[linkedId] =
        linked && linked.agencyId === session.agencyId ? linked.siteId : null;
    }
    return {
      person,
      context: {
        individualSiteId:
          person && person.agencyId === session.agencyId ? person.siteId : null,
        linkedSiteIds,
      },
    };
  }

  async createGerReport(draft: GerReportDraft): Promise<GerReport> {
    const session = await this.requireSession();
    this.requirePermission(session, "ger.create");
    const { person, context } = await this.gerSiteContext(session, draft);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const errors = validateGerDraft(draft, context);
    if (errors.length > 0) throw new Error(errors[0]);
    if (!canAccessSite(session, person.siteId) && session.roleKey !== "nurse") {
      throw new Error("You do not have permission to do that.");
    }
    const { data, error } = await this.client
      .from("ger_reports")
      .insert(
        buildGerReportRow({
          agencyId: session.agencyId,
          createdByUserId: session.userId,
          draft: { ...draft, siteId: person.siteId },
          status: "draft",
        }),
      )
      .select("*")
      .single();
    throwIf(error, "Could not save the event report.");
    const report = gerReportFromRow(data as Record<string, unknown>);
    await this.audit(
      session,
      "ger.created",
      `Event report (${report.eventType}) drafted for ${person.fullName}`,
      "ger_report",
      report.id,
    );
    return report;
  }

  async updateGerReport(id: string, draft: GerReportDraft): Promise<GerReport> {
    const session = await this.requireSession();
    this.requirePermission(session, "ger.create");
    const report = await this.fetchGerReportRow(session, id);
    if (!canEditGerReportBody(report, session)) {
      throw new Error("Only a draft or returned report can be edited.");
    }
    // Changing the Individual re-derives the home in the same update: the
    // report, its dashboard rows, and its alerts can never point at two
    // different homes.
    const { person, context } = await this.gerSiteContext(session, draft);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const effectiveDraft = { ...draft, siteId: person.siteId };
    const errors = validateGerDraft(effectiveDraft, context);
    if (errors.length > 0) throw new Error(errors[0]);
    if (!canAccessSite(session, person.siteId) && session.roleKey !== "nurse") {
      throw new Error("You do not have permission to do that.");
    }
    const row = buildGerReportRow({
      agencyId: session.agencyId,
      createdByUserId: report.createdByUserId,
      draft: effectiveDraft,
      status: report.status,
    });
    delete row.agency_id;
    delete row.status;
    delete row.created_by_user_id;
    // The type changed: its old answers go with it.
    if (Object.keys(report.typeDetails ?? {}).length > 0) row.type_details ??= {};
    const { data, error } = await this.client
      .from("ger_reports")
      .update(row)
      .eq("id", id)
      .select("*")
      .single();
    throwIf(error, "Could not update the event report.");
    return gerReportFromRow(data as Record<string, unknown>);
  }

  async submitGerReport(id: string): Promise<GerReport> {
    const session = await this.requireSession();
    this.requirePermission(session, "ger.create");
    const report = await this.fetchGerReportRow(session, id);
    if (report.status === "submitted" || report.status === "approved") {
      throw new Error("This report has already been submitted.");
    }
    if (
      report.createdByUserId !== session.userId &&
      session.permissions["ger.review"] !== true
    ) {
      throw new Error("Only the author or a reviewer can submit this report.");
    }
    const errors = gerSubmitErrors(report);
    if (errors.length > 0) throw new Error(errors[0]);
    const patch: Record<string, unknown> = { status: "submitted" };
    if (report.resolutionStatus === "resolved") {
      patch.resolution_status = "unaddressed";
      patch.resolved_at = null;
      patch.resolved_by_user_id = null;
    }
    const { data, error } = await this.client
      .from("ger_reports")
      .update(patch)
      .eq("id", id)
      .select("*")
      .single();
    throwIf(error, "Could not submit the event report.");
    const submitted = gerReportFromRow(data as Record<string, unknown>);
    // Alert the home's HM directly + PM/nurse broadcasts (all severities).
    const person = await this.individualRecord(submitted.individualId);
    const targets = gerSubmitNotificationTargets({
      gerId: submitted.id,
      houseManagerUserIds: await this.houseManagerIdsForSite(
        session,
        submitted.siteId,
      ),
    });
    await Promise.allSettled(
      targets.map((target) =>
        this.emitFollowupAlert({
          session,
          userId: target.userId,
          roleKey: target.roleKey,
          title: `${submitted.severity} event report — ${person?.fullName ?? "An Individual"}`,
          body: `${submitted.eventType} on ${submitted.eventDate} was submitted and needs review and follow-up.`,
          individualId: submitted.individualId,
          entityType: "ger_report",
          entityId: submitted.id,
          dedupeKey: target.dedupeKey,
        }),
      ),
    );
    await this.audit(
      session,
      "ger.submitted",
      `Event report (${submitted.eventType}, ${submitted.severity}) submitted for ${person?.fullName ?? "an Individual"}`,
      "ger_report",
      submitted.id,
    );
    return submitted;
  }

  async reviewGerReport(
    id: string,
    decision: "approved" | "returned",
    note?: string,
  ): Promise<GerReport> {
    const session = await this.requireSession();
    this.requirePermission(session, "ger.review");
    const report = await this.fetchGerReportRow(session, id);
    if (!canDecideGerReport(report, session)) {
      throw new Error("Only a submitted report can be reviewed.");
    }
    // The database refuses these too; this only saves the round trip.
    const refusal = gerDecisionRefusal(report, session, decision, note ?? "");
    if (refusal) throw new Error(refusal);
    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from("ger_reports")
      .update({
        status: decision,
        review_note: (note ?? "").trim(),
        reviewed_by_user_id: session.userId,
        reviewed_at: now,
      })
      .eq("id", id)
      .select("*")
      .single();
    throwIf(error, "Could not save the review.");
    const reviewed = gerReportFromRow(data as Record<string, unknown>);
    await this.audit(
      session,
      decision === "approved" ? "ger.approved" : "ger.returned",
      `Event report (${reviewed.eventType}) ${decision === "approved" ? "approved" : "returned for corrections"}`,
      "ger_report",
      reviewed.id,
    );
    return reviewed;
  }

  async updateGerResolution(
    id: string,
    patch: GerResolutionPatch,
  ): Promise<GerReport> {
    const session = await this.requireSession();
    this.requirePermission(session, "ger.resolve");
    const report = await this.fetchGerReportRow(session, id);
    if (report.status !== "submitted" && report.status !== "approved") {
      throw new Error("Follow-up starts once a report is submitted.");
    }
    if (isGerReporter(report, session) && (patch.resolutionStatus ?? report.resolutionStatus) === "resolved") {
      throw new Error(GER_OWN_REPORT.close);
    }
    const errors = validateGerResolution(patch, report);
    if (errors.length > 0) throw new Error(errors[0]);
    const dbPatch: Record<string, unknown> = {};
    if (patch.resolutionStatus !== undefined) {
      dbPatch.resolution_status = patch.resolutionStatus;
    }
    if (patch.investigationRequired !== undefined) {
      dbPatch.investigation_required = patch.investigationRequired;
    }
    if (patch.investigationNotes !== undefined) {
      dbPatch.investigation_notes = patch.investigationNotes;
    }
    if (patch.assignedManagerUserId !== undefined) {
      dbPatch.assigned_manager_user_id = patch.assignedManagerUserId;
    }
    if (patch.resolutionDueOn !== undefined) {
      dbPatch.resolution_due_on = patch.resolutionDueOn || null;
    }
    if (patch.closureNote !== undefined) dbPatch.closure_note = patch.closureNote;
    const nextStatus = patch.resolutionStatus ?? report.resolutionStatus;
    if (nextStatus === "resolved") {
      dbPatch.resolved_by_user_id = session.userId;
      dbPatch.resolved_at = new Date().toISOString();
    }
    const { data, error } = await this.client
      .from("ger_reports")
      .update(dbPatch)
      .eq("id", id)
      .select("*")
      .single();
    throwIf(error, "Could not update the follow-up.");
    const updated = gerReportFromRow(data as Record<string, unknown>);
    await this.audit(
      session,
      "ger.resolution_updated",
      `Event follow-up updated (${updated.resolutionStatus.replace("_", " ")})`,
      "ger_report",
      updated.id,
    );
    return updated;
  }

  // T791: the database opens, closes and escalates these; the app reads them
  // and sends a reason. An app ahead of its migration has no table yet.
  async listFallPrompts(): Promise<FallPrompt[]> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("fall_report_prompts")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("status", "open")
      .order("due_at", { ascending: true });
    if (fallPromptTableMissing(error)) return [];
    throwIf(error, "Could not check for falls that need an event report.");
    return (data ?? []).map((row) => fallPromptFromRow(row as Record<string, unknown>));
  }

  async getFallPrompt(id: string): Promise<FallPrompt | null> {
    await this.requireSession();
    if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
    const { data, error } = await this.client.from("fall_report_prompts").select("*").eq("id", id).maybeSingle();
    if (fallPromptTableMissing(error)) return null;
    throwIf(error, "Could not load this reminder.");
    return data ? fallPromptFromRow(data as Record<string, unknown>) : null;
  }

  async dismissFallPrompt(id: string, reason: string): Promise<void> {
    await this.requireSession();
    const { error } = await this.client.rpc("dismiss_fall_prompt", { p_prompt_id: id, p_reason: reason });
    if (error) throw new Error(error.message || "Could not close this reminder.");
  }

  // T777: the database holds the rules, the record and the notices
  // (20261224170000); its plain refusals are passed through as written.
  async getGerHandoff(id: string): Promise<GerHandoffView> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("ger_handoff", { p_ger_id: id });
    throwIf(error, "Could not load who was told about this report.");
    return gerHandoffFromRow((data ?? {}) as Record<string, unknown>);
  }

  async getGerOverdueNotices(ids: string[]): Promise<GerOverdueNotice[]> {
    await this.requireSession();
    if (ids.length === 0) return [];
    const { data, error } = await this.client.rpc("ger_overdue_notices", { p_ger_ids: ids });
    throwIf(error, "Could not load who was told about overdue reports.");
    return gerOverdueNoticesFromRows(data);
  }

  async notifyGerOverdue(id: string): Promise<GerHandoffView> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("notify_ger_overdue", { p_ger_id: id });
    throwIf(error, "Could not send the overdue notices.");
    return gerHandoffFromRow((data ?? {}) as Record<string, unknown>);
  }

  async getAdmissionOwner(individualId: string): Promise<AdmissionOwnerView> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("admission_owner", { p_individual_id: individualId });
    throwIf(error, "Could not load the ISP admission owner.");
    return admissionOwnerFromRow((data ?? {}) as Record<string, unknown>);
  }

  async setAdmissionOwner(individualId: string, ownerUserId: string): Promise<AdmissionOwnerView> {
    const session = await this.requireSession();
    if (!canChooseAdmissionOwner(session.roleKey)) {
      throw new Error("Only a program manager or administrator can choose the ISP admission owner.");
    }
    const { data, error } = await this.client.rpc("set_admission_owner", {
      p_individual_id: individualId,
      p_owner_user_id: ownerUserId,
    });
    throwIf(error, "Could not save the ISP admission owner.");
    return admissionOwnerFromRow((data ?? {}) as Record<string, unknown>);
  }

  async deleteGerReport(id: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePermission(session, "ger.create");
    const report = await this.fetchGerReportRow(session, id);
    if (report.status !== "draft" || report.createdByUserId !== session.userId) {
      throw new Error("Only your own draft reports can be deleted.");
    }
    const { error } = await this.client.from("ger_reports").delete().eq("id", id);
    throwIf(error, "Could not delete the event report.");
  }

  // ----- Behavior supports (hosted) -----

  private async assertBehaviorIndividual(session: SessionUser, individualId: string) {
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    return person;
  }

  async getBehaviorPlan(individualId: string): Promise<BehaviorPlan | null> {
    const session = await this.requireSession();
    if (!canViewBehavior(session)) return null;
    await this.assertBehaviorIndividual(session, individualId);
    const { data, error } = await this.client
      .from("behavior_plans")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .eq("active", true)
      .maybeSingle();
    throwIf(error, "Could not load the behavior plan.");
    return data ? behaviorPlanFromRow(data as Record<string, unknown>) : null;
  }

  async saveBehaviorPlan(
    individualId: string,
    draft: BehaviorPlanDraft,
  ): Promise<BehaviorPlan> {
    const session = await this.requireSession();
    this.requirePermission(session, "behavior.plan");
    if (!canManageBehaviorPlan(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    await this.assertBehaviorIndividual(session, individualId);
    const errors = validateBehaviorPlanDraft(draft);
    if (errors.length > 0) throw new Error(errors[0]);
    const existing = await this.getBehaviorPlan(individualId);
    if (existing) {
      const { data, error } = await this.client
        .from("behavior_plans")
        .update({
          target_behaviors: draft.targetBehaviors.trim(),
          interventions: draft.interventions.trim(),
          crisis_steps: draft.crisisSteps.trim(),
        })
        .eq("id", existing.id)
        .select("*")
        .single();
      throwIf(error, "Could not save the behavior plan.");
      return behaviorPlanFromRow(data as Record<string, unknown>);
    }
    const { data, error } = await this.client
      .from("behavior_plans")
      .insert(
        buildBehaviorPlanRow({
          agencyId: session.agencyId,
          individualId,
          createdByUserId: session.userId,
          draft,
        }),
      )
      .select("*")
      .single();
    throwIf(error, "Could not save the behavior plan.");
    return behaviorPlanFromRow(data as Record<string, unknown>);
  }

  // D69 (2026-12-18): the behavior log (public.behavior_entries) is retired
  // from the app — no list/add/remove/correct path remains. Existing rows are
  // retained in the database, untouched, and are no longer surfaced.

  // ----- Health trackers (hosted) -----

  private async emitHealthAlert(session: SessionUser, entry: HealthTrackEntry) {
    const person = await this.individualRecord(entry.individualId);
    const targets = healthAlertTargets({
      entryId: entry.id,
      houseManagerUserIds: person
        ? await this.houseManagerIdsForSite(session, person.siteId)
        : [],
    });
    await Promise.allSettled(
      targets.map((target) =>
        this.emitFollowupAlert({
          session,
          userId: target.userId,
          roleKey: target.roleKey,
          title:
            entry.kind === "immunization"
              ? `Immunization overdue — ${person?.fullName ?? "An Individual"}`
              : `Health alert — ${person?.fullName ?? "An Individual"}`,
          body:
            entry.kind === "immunization"
              ? `${entry.title} was due ${entry.details.nextDueOn ?? ""} and has not been recorded as given.`
              : `${entry.title} on ${entry.occurredOn} needs a manager's attention.`,
          individualId: entry.individualId,
          entityType: "health_track_entry",
          entityId: entry.id,
          dedupeKey: target.dedupeKey,
        }),
      ),
    );
  }

  /** Time-based alert: a finished day with very little fluid alerts once. */
  private async emitLowFluidAlerts(session: SessionUser, individualId: string) {
    const { data, error } = await this.client
      .from("health_track_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .eq("kind", "intake");
    if (error) return;
    const entries = (data ?? [])
      .map((row) => healthTrackEntryFromRow(row as Record<string, unknown>))
      .filter((entry) => !entry.voidedAt);
    const days = lowFluidDays(entries);
    if (days.length === 0) return;
    const person = await this.individualRecord(individualId);
    const houseManagerUserIds = person
      ? await this.houseManagerIdsForSite(session, person.siteId)
      : [];
    await Promise.allSettled(
      days.flatMap((day) =>
        lowFluidAlertTargets({
          individualId,
          date: day.date,
          houseManagerUserIds,
        }).map((target) =>
          this.emitFollowupAlert({
            session,
            userId: target.userId,
            roleKey: target.roleKey,
            title: `Low fluid intake — ${person?.fullName ?? "An Individual"}`,
            body: `Only ${day.fluidOz} oz of fluids were recorded on ${day.date}. Check in and encourage fluids.`,
            individualId,
            entityType: "health_track_entry",
            entityId: `low-fluid:${individualId}:${day.date}`,
            dedupeKey: target.dedupeKey,
          }),
        ),
      ),
    );
  }

  async listHealthTrackEntries(input: {
    individualId: string;
    kind?: HealthTrackKind;
    range?: { from: string; to: string };
  }): Promise<HealthTrackEntry[]> {
    const session = await this.requireSession();
    if (!canViewHealthTrack(session)) return [];
    await this.assertBehaviorIndividual(session, input.individualId);
    const { range } = input;
    const newestFirst = () => {
      let query = this.client
        .from("health_track_entries")
        .select("*", range ? { count: "exact" } : undefined)
        .eq("agency_id", session.agencyId)
        .eq("individual_id", input.individualId);
      if (input.kind) query = query.eq("kind", input.kind);
      if (range) query = query.gte("occurred_on", range.from).lte("occurred_on", range.to);
      return query.order("occurred_on", { ascending: false });
    };
    let data: unknown[] | null;
    if (range) {
      // T690: voided rows are dropped below, so the caller could not tell a full list from one cut at 1,000.
      data = await readAllRows(
        (first, last) => newestFirst().order("id", { ascending: true }).range(first, last),
        "Could not load every health record in those dates. Try again.",
      );
    } else {
      const read = await newestFirst();
      throwIf(read.error, "Could not load health records.");
      data = read.data;
    }
    // T493: voided entries stay on the record but leave the active list.
    // Filtered here (not in SQL) so the read works before and after the
    // void columns land on a database.
    const active = (data ?? [])
      .map((row) => healthTrackEntryFromRow(row as Record<string, unknown>))
      .filter((entry) => !entry.voidedAt);
    const names = await this.profileNames(
      active.map((row) => row.recordedByUserId).filter(Boolean),
    );
    const rows = active.map((row) => ({
      ...row,
      recordedByName: names.get(row.recordedByUserId) || "Staff member",
    }));
    // Printing one month raises no alerts; opening the records does.
    if (range) return rows;
    for (const row of rows) {
      if (isImmunizationOverdue(row, rows)) await this.emitHealthAlert(session, row);
    }
    // Time-based alert: a finished day with very low fluids alerts once.
    await this.emitLowFluidAlerts(session, input.individualId);
    return rows;
  }

  async addHealthTrackEntry(
    individualId: string,
    draft: HealthTrackEntryDraft,
  ): Promise<HealthTrackEntry> {
    const session = await this.requireSession();
    this.requirePermission(session, "health.record");
    if (!canRecordHealthEntry(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    await this.assertBehaviorIndividual(session, individualId);
    const errors = validateHealthTrackDraft(draft);
    if (errors.length > 0) throw new Error(errors[0]);
    const { data, error } = await this.client
      .from("health_track_entries")
      .insert(
        buildHealthTrackRow({
          agencyId: session.agencyId,
          individualId,
          recordedByUserId: session.userId,
          draft,
        }),
      )
      .select("*")
      .single();
    throwIf(error, "Could not save the health record.");
    const entry: HealthTrackEntry = {
      ...healthTrackEntryFromRow(data as Record<string, unknown>),
      recordedByName: session.fullName,
    };
    // T555: the create lands in Activity (who, what; the row's time).
    await this.auditAfterSave(
      session,
      HEALTH_TRACK_ACTIVITY_ACTIONS.recorded,
      healthTrackActivityDetail({
        actorName: session.fullName,
        change: "recorded",
        kind: entry.kind,
        occurredOn: entry.occurredOn,
      }),
      "health_track_entry",
      entry.id,
    );
    if (healthEntryNeedsAlert(entry)) await this.emitHealthAlert(session, entry);
    // A backdated intake entry can complete a low-fluid day.
    if (entry.kind === "intake") {
      await this.emitLowFluidAlerts(session, individualId);
    }
    return entry;
  }

  /**
   * T493: void-with-reason replaces hard Remove. The database RPC is the
   * enforcement point (same authorization as the correction path; stamps
   * the voider and time server-side; voided rows become immutable).
   */
  async voidHealthTrackEntry(id: string, reason: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePermission(session, "health.record");
    const errors = validateHealthVoidReason(reason);
    if (errors.length > 0) throw new Error(errors[0]);
    // What is being voided, for the Activity sentence (T555). A failed
    // read only means a less specific sentence; the RPC still decides.
    const { data: before } = await this.client
      .from("health_track_entries")
      .select("kind, occurred_on")
      .eq("id", id)
      .maybeSingle();
    const { error } = await this.client.rpc("void_health_track_entry", {
      p_entry_id: id,
      p_reason: reason.trim(),
    });
    throwIf(error, "Could not void the health record.");
    const beforeRow = (before ?? null) as { kind?: string; occurred_on?: string } | null;
    await this.audit(
      session,
      HEALTH_TRACK_ACTIVITY_ACTIONS.voided,
      beforeRow?.kind
        ? healthTrackActivityDetail({
            actorName: session.fullName,
            change: "voided",
            kind: beforeRow.kind as HealthTrackKind,
            occurredOn: String(beforeRow.occurred_on ?? ""),
            reason,
          })
        : `${session.fullName} voided a health record — reason: ${reason.trim()}`,
      "health_track_entry",
      id,
    );
  }

  async getHealthTrackAudit(input: {
    individualId: string;
    kind?: HealthTrackKind;
  }): Promise<HealthTrackAudit> {
    const session = await this.requireSession();
    if (!canViewHealthTrack(session)) return { versions: [], voided: [] };
    await this.assertBehaviorIndividual(session, input.individualId);
    let versionQuery = this.client
      .from("health_track_entry_history")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", input.individualId);
    if (input.kind) versionQuery = versionQuery.eq("kind", input.kind);
    const { data: versionRows, error } = await versionQuery.order("replaced_at", {
      ascending: false,
    });
    throwIf(error, "Could not load health record history.");
    let entryQuery = this.client
      .from("health_track_entries")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", input.individualId);
    if (input.kind) entryQuery = entryQuery.eq("kind", input.kind);
    const { data: entryRows, error: entryError } = await entryQuery;
    throwIf(entryError, "Could not load health record history.");
    const versions = (versionRows ?? []).map((row) =>
      healthTrackHistoryFromRow(row as Record<string, unknown>),
    );
    const voided = (entryRows ?? [])
      .map((row) => healthTrackEntryFromRow(row as Record<string, unknown>))
      .filter((entry) => Boolean(entry.voidedAt))
      .sort((a, b) => (b.voidedAt ?? "").localeCompare(a.voidedAt ?? ""));
    const names = await this.profileNames(
      [
        ...versions.map((row) => row.replacedByUserId ?? ""),
        ...voided.map((row) => row.voidedByUserId ?? ""),
        ...voided.map((row) => row.recordedByUserId ?? ""),
      ].filter(Boolean),
    );
    const nameOf = (id: string | null | undefined) =>
      (id && names.get(id)) || "Staff member";
    return {
      versions: versions.map((row) => ({
        ...row,
        replacedByName: nameOf(row.replacedByUserId),
      })),
      voided: voided.map((row) => ({
        ...row,
        recordedByName: nameOf(row.recordedByUserId),
        voidedByName: nameOf(row.voidedByUserId),
      })),
    };
  }

  async correctHealthTrackEntry(
    id: string,
    draft: HealthTrackEntryDraft,
    rationale: string,
  ): Promise<HealthTrackEntry> {
    const session = await this.requireSession();
    this.requirePermission(session, "health.record");
    const { data, error } = await this.client
      .from("health_track_entries")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    throwIf(error, "Could not load the health record.");
    if (!data || (data as Record<string, unknown>).agency_id !== session.agencyId) {
      throw new Error("Health record not found.");
    }
    const existing = healthTrackEntryFromRow(data as Record<string, unknown>);
    if (existing.voidedAt) {
      throw new Error("A voided health record cannot be changed.");
    }
    if (
      existing.recordedByUserId !== session.userId &&
      !canCorrectHealthTrackEntry(session.roleKey)
    ) {
      throw new Error("You can only correct health records you recorded.");
    }
    const errors = validateHealthCorrection(draft, rationale);
    if (errors.length > 0) throw new Error(errors[0]);
    // The database correction path is the enforcement point: it re-checks
    // the caller's scope, requires the rationale, preserves the replaced
    // version, and writes the immutable history record.
    const { error: rpcError } = await this.client.rpc(
      "correct_health_track_entry",
      {
        p_entry_id: id,
        p_rationale: rationale.trim(),
        p_kind: draft.kind,
        p_occurred_on: draft.occurredOn,
        p_title: healthTrackTitle(draft.kind, draft.details ?? {}),
        p_details: draft.details ?? {},
        p_flagged_abnormal: draft.flaggedAbnormal === true,
        p_note: draft.note ?? "",
      },
    );
    throwIf(rpcError, "Could not save the correction.");
    // T555: the edit lands in Activity with who and why.
    await this.auditAfterSave(
      session,
      HEALTH_TRACK_ACTIVITY_ACTIONS.edited,
      healthTrackActivityDetail({
        actorName: session.fullName,
        change: "edited",
        kind: draft.kind,
        occurredOn: draft.occurredOn,
        reason: rationale,
      }),
      "health_track_entry",
      id,
    );
    const { data: updated, error: reloadError } = await this.client
      .from("health_track_entries")
      .select("*")
      .eq("id", id)
      .single();
    throwIf(reloadError, "Could not load the corrected record.");
    const reloaded = healthTrackEntryFromRow(updated as Record<string, unknown>);
    const authorNames = await this.profileNames(
      [reloaded.recordedByUserId].filter(Boolean),
    );
    const entry: HealthTrackEntry = {
      ...reloaded,
      recordedByName: authorNames.get(reloaded.recordedByUserId) || "Staff member",
    };
    if (healthEntryNeedsAlert(entry)) await this.emitHealthAlert(session, entry);
    return entry;
  }
  // ===== AUDIT-READINESS HOSTED (score snapshots) =====
  // Table: public.compliance_score_snapshots
  // (migration 20260914070000_audit_readiness.sql).

  private mapScoreSnapshot(row: Record<string, unknown>): ScoreSnapshot {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: (row.site_id as string | null) ?? null,
      score: row.score as number,
      band: row.band as ScoreSnapshot["band"],
      breakdown: (row.breakdown as ScoreSnapshot["breakdown"]) ?? {},
      factCount: (row.fact_count as number) ?? 0,
      computedAt: row.computed_at as string,
    };
  }

  async saveComplianceSnapshot(input: {
    siteId?: string | null;
    result: ComplianceScore;
  }): Promise<ScoreSnapshot> {
    const session = await this.requireSession();
    this.requireCorrectiveActionWrite(session);
    const siteId = input.siteId ?? null;
    const today = centralTodayIso();
    // One snapshot per day per scope — replace today's if it exists.
    // computed_at is a UTC instant, so bound the fetch to a window that fully
    // covers the Central day and compare its Central calendar day precisely;
    // a raw UTC prefix would miss evening snapshots near a day boundary.
    let existingQuery = this.client
      .from("compliance_score_snapshots")
      .select("id, computed_at")
      .eq("agency_id", session.agencyId)
      .gte("computed_at", `${today}T00:00:00`)
      .lt("computed_at", `${addDaysIso(today, 1)}T12:00:00`);
    existingQuery = siteId
      ? existingQuery.eq("site_id", siteId)
      : existingQuery.is("site_id", null);
    const { data: candidates, error: existingError } = await existingQuery;
    throwIf(existingError, "Could not check today's snapshot.");
    const existing = ((candidates ?? []) as Array<{ id: string; computed_at?: string }>).find(
      (snap) =>
        snap.computed_at != null &&
        centralTodayIso(new Date(String(snap.computed_at))) === today,
    );
    const row = buildScoreSnapshotRow({
      agencyId: session.agencyId,
      siteId,
      result: input.result,
    });
    let saved: Record<string, unknown>;
    if (existing) {
      const { data, error } = await this.client
        .from("compliance_score_snapshots")
        .update(row)
        .eq("id", (existing as Record<string, unknown>).id)
        .select("*")
        .single();
      throwIf(error, "Could not update today's snapshot.");
      saved = data as Record<string, unknown>;
    } else {
      const { data, error } = await this.client
        .from("compliance_score_snapshots")
        .insert(row)
        .select("*")
        .single();
      throwIf(error, "Could not save the snapshot.");
      saved = data as Record<string, unknown>;
    }
    return this.mapScoreSnapshot(saved);
  }

  async listComplianceSnapshots(
    siteId?: string | null,
    limit = 30,
  ): Promise<ScoreSnapshot[]> {
    const session = await this.requireSession();
    const scope = siteId ?? null;
    let query = this.client
      .from("compliance_score_snapshots")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("computed_at", { ascending: true })
      .limit(Math.max(limit, 1));
    query = scope ? query.eq("site_id", scope) : query.is("site_id", null);
    const { data, error } = await query;
    throwIf(error, "Could not load score snapshots.");
    return (data ?? []).map((row) =>
      this.mapScoreSnapshot(row as Record<string, unknown>),
    );
  }
  // ===== LIFEPATH-P5 HOSTED (HM weekly checklist) =====

  private checklistCanAssign(session: SessionUser): boolean {
    return (
      session.roleKey === "program_manager" ||
      session.role === "administrator" ||
      session.platformAdmin
    );
  }

  private checklistCanOversee(session: SessionUser): boolean {
    return this.checklistCanAssign(session);
  }

  private mapChecklistRow(row: Record<string, unknown>): HmWeeklyChecklist {
    const isoOrNull = (value: unknown): string | null => {
      if (value == null) return null;
      const d = new Date(value as string);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    };
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      weekOf: (row.week_of as string).slice(0, 10),
      weekStart:
        row.week_start == null
          ? null
          : String(row.week_start).slice(0, 10),
      dueAt: isoOrNull(row.due_at),
      late: row.late === true,
      lateFlaggedAt: isoOrNull(row.late_flagged_at),
      assignedToUserId: row.assigned_to_user_id as string,
      assignedByUserId: (row.assigned_by_user_id as string | null) ?? null,
      status: row.status as WeeklyChecklistStatus,
      submittedAt: isoOrNull(row.submitted_at),
      items: (row.items as ChecklistItem[]) ?? [],
      serviceLogs: (row.service_logs as ServiceLogEntry[]) ?? [],
      attestation: (row.attestation as ChecklistAttestation | null) ?? null,
      createdAt: isoOrNull(row.created_at) ?? "",
      updatedAt: isoOrNull(row.updated_at) ?? "",
    };
  }

  private async checklistRow(
    session: SessionUser,
    checklistId: string,
  ): Promise<HmWeeklyChecklist> {
    const { data, error } = await this.client
      .from("hm_weekly_checklists")
      .select("*")
      .eq("id", checklistId)
      .maybeSingle();
    throwIf(error, "Could not load the checklist.");
    if (!data || (data as Record<string, unknown>).agency_id !== session.agencyId) {
      throw new Error("Checklist not found.");
    }
    const row = this.mapChecklistRow(data as Record<string, unknown>);
    if (
      row.assignedToUserId !== session.userId &&
      !this.checklistCanOversee(session)
    ) {
      throw new Error("This checklist is assigned to another house manager.");
    }
    return row;
  }

  /**
   * LIFEPATH-P5 → P2 HOOK: pre-Phase-2 training readiness feed, built from the
   * legacy training_checklists table (mirrors LocalApi.trainingReadinessForSite).
   * When the Phase 2 training engine merges, replace this with the engine's
   * per-staff readiness feed (including delegation sign-offs). The
   * TrainingReadiness shape and computeItem21 stay the same.
   */
  private async trainingReadinessHosted(
    session: SessionUser,
    siteId: string,
  ): Promise<TrainingReadiness[]> {
    const today = centralTodayIso();
    const { data: memberships, error: memberError } = await this.client
      .from("memberships")
      .select("user_id, role_key, expires_on")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .not(
        "role_key",
        "in",
        "(administrator,program_manager)",
      );
    throwIf(memberError, "Could not load site staff.");
    const active = (memberships ?? []).filter(
      (m) => !(m.expires_on as string | null) || (m.expires_on as string) >= today,
    );
    if (active.length === 0) return [];
    const userIds = active.map((m) => m.user_id as string);
    const { data: profiles } = await this.client
      .from("profiles")
      .select("id, full_name")
      .in("id", userIds);
    const names = new Map(
      (profiles ?? []).map((p) => [p.id as string, p.full_name as string]),
    );
    const { data: sheets, error: sheetError } = await this.client
      .from("training_checklists")
      .select("staff_user_id, staff_signed_at, hm_signed_at, items")
      .eq("agency_id", session.agencyId)
      .in("staff_user_id", userIds);
    throwIf(sheetError, "Could not load training records.");
    return active.map((m) => {
      const userId = m.user_id as string;
      const rows = (sheets ?? []).filter(
        (s) => (s.staff_user_id as string) === userId,
      );
      const fullySignedOff =
        rows.length > 0 &&
        rows.every(
          (s) =>
            Boolean(s.staff_signed_at) &&
            Boolean(s.hm_signed_at) &&
            Array.isArray(s.items) &&
            (s.items as Array<{ initialedAt?: string | null }>).every((line) =>
              Boolean(line.initialedAt),
            ),
        );
      return {
        staffId: userId,
        staffName: names.get(userId) ?? "Staff",
        fullySignedOff,
      };
    });
  }

  private async stampItem21Hosted(
    session: SessionUser,
    row: HmWeeklyChecklist,
  ): Promise<ChecklistAnswer> {
    const readiness = await this.trainingReadinessHosted(session, row.siteId);
    const items = applyItem21(row.items, computeItem21(readiness));
    const { error } = await this.client
      .from("hm_weekly_checklists")
      .update({ items })
      .eq("id", row.id);
    throwIf(error, "Could not update item 21.");
    row.items = items;
    return (items.find((i) => i.key === ITEM_21_KEY)?.answer ?? "N") as ChecklistAnswer;
  }

  async assignWeeklyChecklist(input: {
    siteId: string;
    hmUserId: string;
    weekOf: string;
  }): Promise<HmWeeklyChecklist> {
    const session = await this.requireSession();
    if (!this.checklistCanAssign(session)) {
      throw new Error(
        "Only a PM or agency administrator can assign weekly checklists.",
      );
    }
    const weekOf = weekOfSundayIso(input.weekOf);
    const site = await this.siteRecord(input.siteId);
    if (!site || site.agencyId !== session.agencyId) {
      throw new Error("Home not found.");
    }
    const { data: hmRow } = await this.client
      .from("memberships")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", input.hmUserId)
      .eq("role_key", "house_manager")
      .or(`expires_on.is.null,expires_on.gte.${centralTodayIso()}`)
      .maybeSingle();
    if (!hmRow) {
      throw new Error("Checklists can only be assigned to a house manager.");
    }
    const { data: existing } = await this.client
      .from("hm_weekly_checklists")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", input.siteId)
      .eq("week_of", weekOf)
      .maybeSingle();
    if (existing) {
      const row = this.mapChecklistRow(existing as Record<string, unknown>);
      let items = row.items;
      if (row.status === "open") {
        const readiness = await this.trainingReadinessHosted(session, row.siteId);
        items = applyItem21(items, computeItem21(readiness));
      }
      const { error } = await this.client
        .from("hm_weekly_checklists")
        .update({
          assigned_to_user_id: input.hmUserId,
          assigned_by_user_id: session.userId,
          items,
        })
        .eq("id", row.id);
      throwIf(error, "Could not reassign the checklist.");
      await this.audit(
        session,
        "checklist.assigned",
        `Weekly checklist reassigned for ${site.name} · week of ${weekOf}`,
        "hm_weekly_checklist",
        row.id,
      );
      return { ...row, assignedToUserId: input.hmUserId, assignedByUserId: session.userId, items };
    }
    const readiness = await this.trainingReadinessHosted(session, input.siteId);
    const items = applyItem21(buildChecklistItems(), computeItem21(readiness));
    const { data, error } = await this.client
      .from("hm_weekly_checklists")
      .insert({
        agency_id: session.agencyId,
        site_id: input.siteId,
        week_of: weekOf,
        assigned_to_user_id: input.hmUserId,
        assigned_by_user_id: session.userId,
        status: "open",
        items,
        service_logs: [],
      })
      .select("*")
      .single();
    throwIf(error, "Could not assign the checklist.");
    await this.audit(
      session,
      "checklist.assigned",
      `Weekly checklist assigned for ${site.name} · week of ${weekOf}`,
      "hm_weekly_checklist",
      (data as Record<string, unknown>).id as string,
    );
    return this.mapChecklistRow(data as Record<string, unknown>);
  }

  async listWeeklyChecklists(input?: {
    siteId?: string;
    weekOf?: string;
  }): Promise<HmWeeklyChecklist[]> {
    const session = await this.requireSession();
    let query = this.client
      .from("hm_weekly_checklists")
      .select("*")
      .eq("agency_id", session.agencyId);
    if (!this.checklistCanOversee(session)) {
      query = query.eq("assigned_to_user_id", session.userId);
    }
    if (input?.siteId) query = query.eq("site_id", input.siteId);
    if (input?.weekOf) query = query.eq("week_of", weekOfSundayIso(input.weekOf));
    query = query.order("week_of", { ascending: false });
    const { data, error } = await query;
    throwIf(error, "Could not load checklists.");
    return (data ?? []).map((r) =>
      this.mapChecklistRow(r as Record<string, unknown>),
    );
  }

  async answerChecklistItem(
    checklistId: string,
    itemKey: string,
    answer: ChecklistAnswer,
    note?: string,
  ): Promise<void> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    if (row.assignedToUserId !== session.userId) {
      throw new Error("Only the assigned house manager can fill in this checklist.");
    }
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open for edits.");
    }
    if (itemKey === ITEM_21_KEY) {
      throw new Error(
        "Item 21 is auto-checked from training records and cannot be answered by hand.",
      );
    }
    if (!row.items.some((item) => item.key === itemKey)) {
      throw new Error("Checklist item not found.");
    }
    await this.assertDocumentUnlocked(session, "hm_checklist", checklistId);
    const items = applyItemAnswer(row.items, itemKey, answer, note);
    const { error } = await this.client
      .from("hm_weekly_checklists")
      .update({ items })
      .eq("id", row.id);
    throwIf(error, "Could not save the answer.");
  }

  async addServiceLogEntry(
    checklistId: string,
    input: {
      kind: ServiceLogKind;
      detail: string;
      staffName?: string;
      dateTime?: string;
    },
  ): Promise<ServiceLogEntry> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    if (row.assignedToUserId !== session.userId) {
      throw new Error("Only the assigned house manager can fill in this checklist.");
    }
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open for edits.");
    }
    if (!input.detail.trim()) throw new Error("Describe the log entry.");
    await this.assertDocumentUnlocked(session, "hm_checklist", checklistId);
    const entry: ServiceLogEntry = {
      id: crypto.randomUUID(),
      kind: input.kind,
      detail: input.detail.trim(),
      staffName: input.staffName?.trim() || null,
      dateTime: input.dateTime?.trim() || null,
      createdAt: new Date().toISOString(),
    };
    const serviceLogs = [...row.serviceLogs, entry];
    const { error } = await this.client
      .from("hm_weekly_checklists")
      .update({ service_logs: serviceLogs })
      .eq("id", row.id);
    throwIf(error, "Could not add the log entry.");
    return entry;
  }

  async removeServiceLogEntry(
    checklistId: string,
    entryId: string,
  ): Promise<void> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    if (row.assignedToUserId !== session.userId) {
      throw new Error("Only the assigned house manager can fill in this checklist.");
    }
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open for edits.");
    }
    await this.assertDocumentUnlocked(session, "hm_checklist", checklistId);
    const serviceLogs = row.serviceLogs.filter((e) => e.id !== entryId);
    const { error } = await this.client
      .from("hm_weekly_checklists")
      .update({ service_logs: serviceLogs })
      .eq("id", row.id);
    throwIf(error, "Could not remove the log entry.");
  }

  async refreshChecklistItem21(
    checklistId: string,
  ): Promise<ChecklistAnswer> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    if (row.status !== "open") return "N";
    return this.stampItem21Hosted(session, row);
  }

  async submitWeeklyChecklist(
    checklistId: string,
    signatureName: string,
  ): Promise<void> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    if (row.assignedToUserId !== session.userId) {
      throw new Error("Only the assigned house manager can fill in this checklist.");
    }
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open.");
    }
    // Item 21 reflects the latest training data at submit time.
    const readiness = await this.trainingReadinessHosted(session, row.siteId);
    const items = applyItem21(row.items, computeItem21(readiness));
    const blanks = blankItemNumbers(items);
    if (blanks.length > 0) {
      throw new Error(
        `Answer every item before submitting (do not leave blanks). Blank: ${blanks
          .map((n) => `#${n}`)
          .join(", ")}.`,
      );
    }
    const signedBy = signatureName.trim();
    if (!signedBy) throw new Error("Type your name to sign the attestation.");
    const now = new Date().toISOString();
    const attestation: ChecklistAttestation = {
      signedBy,
      signedAt: now,
      signatureMark: signedBy,
    };
    const { error } = await this.client
      .from("hm_weekly_checklists")
      .update({
        items,
        attestation,
        status: "submitted",
        submitted_at: now,
      })
      .eq("id", row.id);
    throwIf(error, "Could not submit the checklist.");
    const site = await this.siteRecord(row.siteId);
    await this.audit(
      session,
      "checklist.submitted",
      `Weekly checklist submitted for ${site?.name ?? "home"} · week of ${row.weekOf}`,
      "hm_weekly_checklist",
      row.id,
    );
  }

  async rolloverWeeklyChecklists(): Promise<{
    created: number;
    locked: number;
  }> {
    const session = await this.requireSession();
    const today = centralTodayIso();
    const currentWeek = weekOfSundayIso(today);
    // The checklist page runs this under every viewer's own session,
    // including the assigned HM's. Creation/update scope mirrors the RLS
    // policies (20261031200000): oversight roles work agency-wide, anyone
    // else only on rows assigned to themselves — otherwise the loop would
    // attempt inserts the insert policy rightly refuses and surface a raw
    // row-level-security error on the HM's own page (batch 19).
    const canOversee = this.checklistCanOversee(session);
    let staleQuery = this.client
      .from("hm_weekly_checklists")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("status", "open")
      .lt("week_of", currentWeek);
    if (!canOversee) {
      staleQuery = staleQuery.eq("assigned_to_user_id", session.userId);
    }
    const { data: stale, error: staleError } = await staleQuery;
    throwIf(staleError, "Could not find stale checklists.");
    let locked = 0;
    if (stale && stale.length > 0) {
      const { error } = await this.client
        .from("hm_weekly_checklists")
        .update({ status: "overdue" })
        .in(
          "id",
          stale.map((r) => (r as Record<string, unknown>).id as string),
        );
      throwIf(error, "Could not lock prior weeks.");
      locked = stale.length;
    }
    const { data: assignments, error: assignError } = await this.client
      .from("memberships")
      .select("user_id, site_id, expires_on")
      .eq("agency_id", session.agencyId)
      .eq("role_key", "house_manager")
      .not("site_id", "is", null);
    throwIf(assignError, "Could not load HM assignments.");
    const { data: have, error: haveError } = await this.client
      .from("hm_weekly_checklists")
      .select("site_id")
      .eq("agency_id", session.agencyId)
      .eq("week_of", currentWeek);
    throwIf(haveError, "Could not load this week's checklists.");
    const haveSites = new Set(
      (have ?? []).map((r) => (r as Record<string, unknown>).site_id as string),
    );
    let created = 0;
    for (const m of (assignments ?? []) as Array<Record<string, unknown>>) {
      const expiresOn = m.expires_on as string | null;
      if (expiresOn && expiresOn < today) continue;
      // Non-oversight callers may only open their own row (see above).
      if (!canOversee && (m.user_id as string) !== session.userId) continue;
      const siteId = m.site_id as string;
      if (haveSites.has(siteId)) continue;
      const readiness = await this.trainingReadinessHosted(session, siteId);
      const items = applyItem21(buildChecklistItems(), computeItem21(readiness));
      const { error } = await this.client.from("hm_weekly_checklists").insert({
        agency_id: session.agencyId,
        site_id: siteId,
        week_of: currentWeek,
        assigned_to_user_id: m.user_id as string,
        assigned_by_user_id: null,
        status: "open",
        items,
        service_logs: [],
      });
      if (error) {
        // Idempotent: another concurrent run may have created this row.
        if (!/duplicate|unique/i.test(error.message)) {
          throwIf(error, "Could not open this week's checklist.");
        }
        continue;
      }
      created += 1;
      haveSites.add(siteId);
    }
    if (created > 0 || locked > 0) {
      await this.audit(
        session,
        "checklist.rollover",
        `Weekly rollover: ${created} opened · ${locked} locked overdue`,
        "hm_weekly_checklist",
      );
    }
    return { created, locked };
  }

  async exportWeeklyChecklistPdf(
    checklistId: string,
  ): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    const site = await this.siteRecord(row.siteId);
    const hmName = await this.profileName(row.assignedToUserId);
    const doc = buildWeeklyChecklistPdf({
      agencyName: session.agencyName,
      siteName: site?.name ?? "Home",
      weekOf: row.weekOf,
      checklist: row,
      hmName,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      siteLocation: site ? await this.siteLocationParts(site.id) : { name: "Home" },
    });
    return {
      blob: doc.output("blob"),
      name: weeklyChecklistPdfName(site?.name ?? "home", row.weekOf),
    };
  }

  async exportWeeklyServiceLogPdf(
    checklistId: string,
  ): Promise<{ blob: Blob; name: string }> {
    const session = await this.requireSession();
    const row = await this.checklistRow(session, checklistId);
    const site = await this.siteRecord(row.siteId);
    const hmName = await this.profileName(row.assignedToUserId);
    const doc = buildWeeklyServiceLogPdf({
      agencyName: session.agencyName,
      siteName: site?.name ?? "Home",
      weekOf: row.weekOf,
      checklist: row,
      hmName,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await this.hostedLogoDataUrl(session.agencyId),
      siteLocation: site ? await this.siteLocationParts(site.id) : { name: "Home" },
    });
    return {
      blob: doc.output("blob"),
      name: weeklyServiceLogPdfName(site?.name ?? "home", row.weekOf),
    };
  }
  // ===== LIFEPATH-P6 HOSTED (med inventory) =====
  private async p6lib(): Promise<typeof import("./medInventory")> {
    return await import("./medInventory");
  }

  /**
   * T119: each med's dose times plus its activation first dose. Falls back to
   * the pre-T119 columns if the hosted migration has not landed yet, so a
   * code deploy ahead of the migration never drops the unmarked-dose checks.
   */
  private async medScheduleRows(
    agencyId: string,
    medIds: string[],
  ): Promise<Array<Record<string, unknown>>> {
    const withFirst = await this.client
      .from("med_inventory")
      .select("medication_id, dose_times, first_dose_date, first_dose_time")
      .eq("agency_id", agencyId)
      .in("medication_id", medIds);
    if (!withFirst.error) return (withFirst.data ?? []) as Array<Record<string, unknown>>;
    const legacy = await this.client
      .from("med_inventory")
      .select("medication_id, dose_times")
      .eq("agency_id", agencyId)
      .in("medication_id", medIds);
    return (legacy.data ?? []) as Array<Record<string, unknown>>;
  }

  private mapMedInventoryRecord(
    row: Record<string, unknown>,
  ): import("./types").MedInventoryRecord {
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      individualId: row.individual_id as string,
      medicationId: row.medication_id as string,
      lowThresholdDays: Number(row.low_threshold_days ?? 7),
      doseTimes: Array.isArray(row.dose_times)
        ? (row.dose_times as string[])
        : [],
      firstDoseDate: (row.first_dose_date as string | null) ?? null,
      firstDoseTime: (row.first_dose_time as string | null) ?? null,
      reorderAcknowledgedOn: (row.reorder_acknowledged_on as string | null) ?? null,
      updatedAt: (row.updated_at as string | null) ?? new Date().toISOString(),
    };
  }

  private async p6medicationOrThrow(medicationId: string) {
    const session = await this.requireSession();
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view medication inventory.");
    }
    const { data: row, error } = await this.client
      .from("medications")
      .select("*")
      .eq("id", medicationId)
      .single();
    throwIf(error, "Medication not found.");
    const med = mapMedication(row!);
    if (med.agencyId !== session.agencyId) throw new Error("Medication not found.");
    return { session, med };
  }

  /** The chart's allergies. A failed read is an error, never "no allergies". */
  private async chartAllergies(individualId: string): Promise<Allergy[]> {
    const { data, error } = await this.client
      .from("individual_profiles")
      .select("profile")
      .eq("individual_id", individualId)
      .maybeSingle();
    throwIf(error, "Could not load the allergies for this chart. Try again.");
    const profile = (data as { profile?: { allergies?: unknown } | null } | null)?.profile;
    return normalizeAllergies(profile?.allergies);
  }

  /**
   * The medications still on the MAR, and the RN's allergy review of each.
   * DSPs cannot read medication_orders, so asking that table told them every
   * medication was active, discontinued ones included. The server answers for
   * everyone instead, without showing them the order.
   */
  private async medicationsOnMar(
    agencyId: string,
    all: Medication[],
    individualId?: string,
  ): Promise<{ meds: Medication[]; reviews: Map<string, AllergyReview> }> {
    const reviews = new Map<string, AllergyReview>();
    const { data, error } = await this.client.rpc("medication_mar_status", {
      p_agency_id: agencyId,
      ...(individualId ? { p_individual_id: individualId } : {}),
    });
    if (error?.code === "PGRST202") {
      // The migration is not applied yet: read the orders as before.
      let query = this.client.from("medication_orders").select("*").eq("agency_id", agencyId);
      if (individualId) query = query.eq("individual_id", individualId);
      const orderRows = await query;
      throwIf(orderRows.error, "Could not load medication orders.");
      const orders = ((orderRows.data ?? []) as Record<string, unknown>[]).map(mapMedicationOrder);
      for (const med of all) {
        const review = orderAllergyReview(activeOrderFor(med, orders));
        if (review) reviews.set(med.id, review);
      }
      return { meds: all.filter((med) => medicationStaysOnMar(med, orders)), reviews };
    }
    throwIf(error, "Could not load which medications are active.");
    const offMar = new Set<string>();
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      const id = String(row.medication_id);
      if (row.on_mar === false) offMar.add(id);
      const review = orderAllergyReview({
        allergyOverrideReason: String(row.allergy_override_reason ?? ""),
        allergyOverrideByName: String(row.allergy_override_by_name ?? ""),
        allergyOverrideAt: (row.allergy_override_at as string | null) ?? null,
        allergyOverrideAllergens: (row.allergy_override_allergens as string[] | null) ?? [],
      });
      if (review) reviews.set(id, review);
    }
    return { meds: all.filter((med) => !offMar.has(med.id)), reviews };
  }

  /** A dose is not recorded as given over an unreviewed allergy without a deliberate confirmation. */
  private async assertGivenOverAllergy(med: Medication, confirmed: boolean | undefined) {
    if (confirmed) return;
    const allergies = await this.chartAllergies(med.individualId);
    if (!medicationAllergyAlert(med.name, allergies)) return;
    const { reviews } = await this.medicationsOnMar(med.agencyId, [med], med.individualId);
    if (medicationAllergyAlert(med.name, allergies, reviews.get(med.id))?.review) return;
    throw new AllergyConflictError("administration", findAllergyConflicts(med.name, allergies));
  }

  private async p6inventoryViews(
    session: SessionUser,
    individualId: string,
    today: string,
  ): Promise<import("./types").MedInventoryView[]> {
    const { projectMedInventory, compareMedInventory } = await this.p6lib();
    const medsRes = await this.client
      .from("medications")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId);
    throwIf(medsRes.error, "Could not load medications.");
    const { meds, reviews } = await this.medicationsOnMar(
      session.agencyId,
      (medsRes.data ?? []).map(mapMedication),
      individualId,
    );
    const allergies = await this.chartAllergies(individualId);
    const medIds = meds.map((med) => med.id);
    const prnIds = meds.filter((med) => med.kind === "prn").map((med) => med.id);
    const [invRes, delRes, prnRes, excRes] = await Promise.all([
      medIds.length
        ? this.client
            .from("med_inventory")
            .select("*")
            .eq("agency_id", session.agencyId)
            .eq("individual_id", individualId)
        : { data: [], error: null },
      medIds.length
        ? this.client
            .from("medication_deliveries")
            .select("*")
            .eq("agency_id", session.agencyId)
            .in("medication_id", medIds)
            .order("counted_on", { ascending: false })
        : { data: [], error: null },
      prnIds.length
        ? this.client
            .from("prn_dose_logs")
            .select("medication_id,logged_on,pills_used")
            .eq("agency_id", session.agencyId)
            .in("medication_id", prnIds)
        : { data: [], error: null },
      medIds.length
        ? this.client
            .from("med_dose_exceptions")
            .select("*")
            .eq("agency_id", session.agencyId)
            .in("medication_id", medIds)
            .order("occurred_on", { ascending: false })
        : { data: [], error: null },
    ]);
    throwIf(invRes.error, "Could not load medication inventory.");
    throwIf(delRes.error, "Could not load delivery records.");
    throwIf(prnRes.error, "Could not load PRN dose logs.");
    throwIf(excRes.error, "Could not load dose exceptions.");
    const invByMed = new Map(
      ((invRes.data ?? []) as Record<string, unknown>[]).map((row) => {
        const record = this.mapMedInventoryRecord(row);
        return [record.medicationId, record] as const;
      }),
    );
    const { mapMedicationDelivery } = await import("./hostedMappers");
    const rawDeliveries = (
      (delRes.data ?? []) as Record<string, unknown>[]
    ).map((row) => mapMedicationDelivery(row));
    // Delivery rows store only the recorder's user id; resolve display
    // names from profiles so count history never prints a raw id.
    const recorderNames = await this.lifeEventNames([
      ...rawDeliveries.map((row) => row.recordedBy),
      ...meds.flatMap((med) => (med.countUnknownBy ? [med.countUnknownBy] : [])),
    ]);
    const deliveries = rawDeliveries.map((row) => ({
      ...row,
      recordedByName: recorderNames.get(row.recordedBy) ?? null,
    }));
    const prnByMed = new Map<string, Array<{ date: string; pills: number }>>();
    for (const row of (prnRes.data ?? []) as Record<string, unknown>[]) {
      const medId = row.medication_id as string;
      const list = prnByMed.get(medId) ?? [];
      list.push({
        date: (row.logged_on as string) ?? "",
        pills: Number(row.pills_used ?? 0),
      });
      prnByMed.set(medId, list);
    }
    const excByMed = new Map<string, MedDoseException[]>();
    for (const row of (excRes.data ?? []) as Record<string, unknown>[]) {
      const medId = row.medication_id as string;
      const list = excByMed.get(medId) ?? [];
      list.push({
        id: String(row.id),
        agencyId: String(row.agency_id),
        individualId: String(row.individual_id),
        medicationId: medId,
        occurredOn: String(row.occurred_on).slice(0, 10),
        kind: row.kind as MedDoseException["kind"],
        pillsAffected: Number(row.pills_affected ?? 0),
        reason: String(row.reason ?? ""),
        createdBy: (row.created_by as string | null) ?? null,
        createdAt: String(row.created_at),
      });
      excByMed.set(medId, list);
    }
    return meds
      .map((med) =>
        projectMedInventory({
          med: {
            ...med,
            countUnknownByName: recorderNames.get(med.countUnknownBy ?? "") ?? null,
          },
          inventory: invByMed.get(med.id) ?? null,
          deliveries: deliveries.filter((row) => row.medicationId === med.id),
          prnDoses: prnByMed.get(med.id) ?? [],
          doseExceptions: excByMed.get(med.id) ?? [],
          allergyAlert: medicationAllergyAlert(med.name, allergies, reviews.get(med.id)),
          today,
        }),
      )
      .sort(compareMedInventory);
  }

  async getMedInventory(
    individualId: string,
  ): Promise<import("./types").MedInventoryView[]> {
    const session = await this.requireSession();
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view medication inventory.");
    }
    const { data: person, error } = await this.client
      .from("individuals")
      .select("id,agency_id")
      .eq("id", individualId)
      .single();
    throwIf(error, "Individual not found.");
    if ((person!.agency_id as string) !== session.agencyId) {
      throw new Error("Individual not found.");
    }
    return this.p6inventoryViews(session, individualId, todayIso());
  }

  // ===== Controlled medication count at shift change =====
  /** The rules and both signatures are enforced by the database functions. */
  private async controlledCountRpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    await this.requireSession();
    const { data, error } = await this.client.rpc(name, args);
    if (isMissingRpc(error)) throw new Error("The controlled count is not available yet. Ask your administrator.");
    if ((error as { hint?: string } | null)?.hint === "reauth_required") throw new ReauthRequiredError(error!.message);
    if (error?.hint === "explanation_required") {
      throw new CountUnexplainedError(error.message, JSON.parse(error.details) as string[]);
    }
    throwIf(error, "The controlled count is unavailable.");
    return data as T;
  }

  getControlledCount(siteId: string) {
    return this.controlledCountRpc<ControlledCountView>("controlled_med_count_status", { p_site_id: siteId });
  }

  async submitControlledCount(input: SubmitControlledCountInput): Promise<void> {
    await this.controlledCountRpc("submit_controlled_med_count", {
      p_site_id: input.siteId, p_count_date: input.countDate, p_shift_block: input.shiftBlock, p_lines: input.lines,
    });
  }

  async signControlledCount(countId: string): Promise<void> {
    await this.controlledCountRpc("sign_controlled_med_count", { p_count_id: countId });
  }

  async resolveControlledDiscrepancy(lineId: string, finding: string): Promise<void> {
    await this.controlledCountRpc("resolve_controlled_med_discrepancy", { p_line_id: lineId, p_finding: finding });
  }

  async setMedicationControlled(medicationId: string, controlled: boolean, reason?: string): Promise<void> {
    await this.controlledCountRpc("set_medication_controlled", {
      p_medication_id: medicationId, p_controlled: controlled, p_reason: reason?.trim() || null,
    });
  }

  async getMedicationSupplyStatus(
    siteId: string,
  ): Promise<import("./types").MedSupplyStatus> {
    const { summarizeMedSupply, medOnHand, medHasCountOnFile } = await this.p6lib();
    const session = await this.requireSession();
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view medication inventory.");
    }
    const { data: site, error: siteError } = await this.client
      .from("sites")
      .select("id,name,agency_id")
      .eq("id", siteId)
      .single();
    throwIf(siteError, "Site not found.");
    if ((site!.agency_id as string) !== session.agencyId) {
      throw new Error("Site not found.");
    }
    const { data: people, error: peopleError } = await this.client
      .from("individuals")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      // T533: a discharged person's medicines are not the house's supply.
      .eq("status", "active");
    throwIf(peopleError, "Could not load individuals.");
    // PR #261: the site tally classifies by the on-hand countdown, so
    // dose marks load per person (from their oldest count baseline
    // through today) and every view gets its medOnHand figure. A marks
    // load failure fails the whole status — the panels render their
    // unavailable state rather than a projection-based claim.
    const today = todayIso();
    const views: import("./types").MedInventoryView[] = [];
    const onHandByMed = new Map<string, ReturnType<typeof medOnHand>>();
    for (const person of (people ?? []) as Array<{ id: string }>) {
      const personViews = await this.p6inventoryViews(session, person.id, today);
      views.push(...personViews);
      const countedViews = personViews.filter((view) => medHasCountOnFile(view));
      if (countedViews.length === 0) continue;
      const from = countedViews
        .map((view) => (view.lastCountedOn ?? today).slice(0, 10))
        .sort()[0]!;
      const marks = await this.getMedDoseMarksInRange(person.id, from, today);
      for (const view of personViews) {
        onHandByMed.set(view.medicationId, medOnHand(view, marks, today));
      }
    }
    return summarizeMedSupply(
      siteId,
      (site!.name as string) ?? "Site",
      views,
      today,
      onHandByMed,
    );
  }

  async adjustMedInventory(input: {
    medicationId: string;
    quantityDelta: number;
    reason: string;
    countedOn?: string;
  }) {
    const { session, med } = await this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM adjusts medication inventory.");
    }
    if (med.countUnknownAt) throw new Error(CORRECT_UNKNOWN_COUNT_MESSAGE);
    const reason = input.reason.trim();
    if (!reason) throw new Error("Give a reason for the count correction.");
    if (!Number.isFinite(input.quantityDelta) || input.quantityDelta === 0) {
      throw new Error("Enter a non-zero correction.");
    }
    const countedOn = input.countedOn ?? todayIso();
    assertCalendarDate(countedOn, "Use a valid count date.");
    const next =
      Math.max(0, Math.round((med.remainingPills + input.quantityDelta) * 100) / 100);
    const { error: updateError } = await this.client
      .from("medications")
      .update({
        remaining_pills: next,
        last_delivery_on: countedOn,
        last_countdown_on: countedOn,
      })
      .eq("id", med.id);
    throwIf(updateError, "Could not correct the count.");
    const { error: deliveryError } = await this.client
      .from("medication_deliveries")
      .insert({
        agency_id: session.agencyId,
        medication_id: med.id,
        counted_on: countedOn,
        remaining_pills: next,
        pills_per_day: med.pillsPerDay,
        recorded_by: session.userId,
        expected_pills: med.remainingPills,
        variance_reason: reason,
      });
    throwIf(deliveryError, "Correction saved, but the count record could not be written.");
    await this.audit(
      session,
      "medication.inventory_adjusted",
      `${session.fullName} corrected ${med.name} by ${input.quantityDelta > 0 ? "+" : ""}${input.quantityDelta} pills: ${reason}`,
      "medication",
      med.id,
    );
  }

  async setReorderThreshold(input: {
    medicationId: string;
    lowThresholdDays: number;
  }) {
    const { session, med } = await this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM sets the reorder threshold.");
    }
    const days = Math.floor(input.lowThresholdDays);
    if (!Number.isFinite(days) || days < 1 || days > 90) {
      throw new Error("Set the reorder threshold to 1–90 days of doses.");
    }
    const { error } = await this.client.from("med_inventory").upsert(
      {
        agency_id: session.agencyId,
        individual_id: med.individualId,
        medication_id: med.id,
        low_threshold_days: days,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "agency_id,medication_id" },
    );
    throwIf(error, "Could not save the reorder threshold.");
    await this.audit(
      session,
      "medication.threshold_updated",
      `${session.fullName} set the ${med.name} reorder threshold to ${days} days`,
      "medication",
      med.id,
    );
  }

  async acknowledgeReorderAlert(medicationId: string) {
    const { session, med } = await this.p6medicationOrThrow(medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM acknowledges a reorder alert.");
    }
    const { error } = await this.client.from("med_inventory").upsert(
      {
        agency_id: session.agencyId,
        individual_id: med.individualId,
        medication_id: med.id,
        reorder_acknowledged_on: todayIso(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "agency_id,medication_id" },
    );
    throwIf(error, "Could not acknowledge the reorder alert.");
    await this.audit(
      session,
      "medication.reorder_acknowledged",
      `${session.fullName} acknowledged the ${med.name} reorder alert`,
      "medication",
      med.id,
    );
  }

  async addMedDoseException(input: AddMedDoseExceptionInput) {
    const { validateDoseExceptionInput } = await import("./medInventory");
    const { session, med } = await this.p6medicationOrThrow(input.medicationId);
    if (!canLogDoseException(session.roleKey)) {
      throw new Error("You cannot log a dose exception.");
    }
    await this.assertMedAdministrationCleared(session);
    const validated = validateDoseExceptionInput(input);
    // Insert-only: corrections are new rows, never edits — there is no
    // update/delete path for med_dose_exceptions on this API.
    const { data, error } = await this.client
      .from("med_dose_exceptions")
      .insert({
        agency_id: session.agencyId,
        individual_id: med.individualId,
        medication_id: med.id,
        occurred_on: validated.occurredOn,
        kind: validated.kind,
        pills_affected: validated.pillsAffected,
        reason: validated.reason,
        created_by: session.userId,
      })
      .select("id")
      .single();
    throwIf(error, "Could not log the dose exception.");
    await this.audit(
      session,
      "medication.dose_exception",
      `${session.fullName} logged a ${validated.kind} dose exception for ${med.name} (${validated.pillsAffected} pill${validated.pillsAffected === 1 ? "" : "s"}): ${validated.reason}`,
      "med_dose_exception",
      (data as { id: string } | null)?.id,
    );
    if (validated.kind === "refused") {
      const rules = await this.loadOperatingRules(session);
      const { data: recent } = await this.client
        .from("med_dose_exceptions")
        .select("kind, created_at")
        .eq("agency_id", session.agencyId)
        .eq("medication_id", med.id)
        .order("created_at", { ascending: false })
        .limit(20);
      const streak = consecutiveRefusals(
        ((recent ?? []) as Array<{ kind: string; created_at: string }>).map((row) => ({
          medicationId: med.id,
          kind: String(row.kind),
          createdAt: String(row.created_at ?? ""),
        })),
        med.id,
      );
      if (streak >= rules.refusalsBeforeRn) {
        await this.audit(
          session,
          "medication.refusal_review",
          `Nurse review: ${med.name} has been refused ${streak} times in a row.`,
          "medication",
          med.id,
        );
        await this.queueOperatingNotice(session, {
          agencyId: session.agencyId,
          userId: null,
          roleKey: "nurse",
          type: "med.refusal_review",
          title: "Nurse review — refusals",
          body: `${med.name} has been refused ${streak} times in a row.`,
          deepLink: "/meds",
          entityId: med.id,
          dedupeKey: `med.refusal_review:${med.id}:${streak}`,
        });
      }
    }
  }

  // ===== ISSUE #75 alone time + #76 MAR marks + Overview due items =====

  private mapAloneTimeWindow(
    row: Record<string, unknown>,
  ): import("./types").AloneTimeWindow {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      individualId: String(row.individual_id),
      recurrence: (row.recurrence as import("./types").AloneTimeRecurrence) ?? "once",
      weekday: row.weekday === null || row.weekday === undefined ? null : Number(row.weekday),
      onDate: row.on_date ? String(row.on_date).slice(0, 10) : null,
      startTime: String(row.start_time ?? "").slice(0, 5),
      endTime: String(row.end_time ?? "").slice(0, 5),
      note: String(row.note ?? ""),
      createdBy: row.created_by ? String(row.created_by) : null,
      createdByName: String(row.created_by_name ?? ""),
      createdAt: String(row.created_at ?? ""),
      updatedAt: String(row.updated_at ?? ""),
      deletedAt: row.deleted_at ? String(row.deleted_at) : null,
    };
  }

  private mapMedDoseMark(
    row: Record<string, unknown>,
  ): import("./types").MedDoseMark {
    return {
      id: String(row.id),
      agencyId: String(row.agency_id),
      individualId: String(row.individual_id),
      medicationId: String(row.medication_id),
      doseDate: String(row.dose_date ?? "").slice(0, 10),
      doseTime: String(row.dose_time ?? "").slice(0, 5),
      status: (row.status as import("./types").MedDoseMarkStatus) ?? "given",
      markedBy: row.marked_by ? String(row.marked_by) : null,
      markedByName: String(row.marked_by_name ?? ""),
      markedAt: String(row.marked_at ?? ""),
      late: row.late === true,
      lateReason: row.late_reason ? String(row.late_reason) : null,
      correctionReason: row.correction_reason ? String(row.correction_reason) : null,
    };
  }

  /**
   * Saved settings from effective_rules. Catalog defaults apply when the
   * migration is not on this database yet, so due items keep working.
   */
  private loadOperatingRules(session: SessionUser) {
    return this.operatingRulesFromRead(session, () => this.client.rpc("effective_rules", {
      p_agency_id: session.agencyId,
      p_site_id: null,
    }));
  }

  /** The same for lists and reminders. What decides whether a save is allowed uses loadOperatingRules. */
  private operatingRulesOnScreen(session: SessionUser) {
    return this.operatingRulesFromRead(session, () => readAgencyRules(this.client, session.agencyId));
  }

  private async operatingRulesFromRead(
    session: SessionUser,
    read: () => PromiseLike<{ data: unknown; error: unknown }>,
  ) {
    // private.has_agency is false until the first-sign-in password change
    // completes, so effective_rules raises 42501 (HTTP 403) for exactly the
    // sessions that cannot act yet. Serve the catalog defaults quietly
    // instead of logging a console error on every page load.
    if (session.mustChangePassword) return operatingRulesFrom(null);
    const { data, error } = await read();
    if (error || !data) return operatingRulesFrom(null);
    return operatingRulesFrom(
      (data as Array<Record<string, unknown>>).map(
        (row): EffectiveRule => ({
          key: String(row.key),
          value: row.value as EffectiveRule["value"],
          lock: (row.lock as EffectiveRule["lock"]) ?? "agency",
          source: (row.source as EffectiveRule["source"]) ?? "default",
        }),
      ),
    );
  }

  async getSiteDueItems(
    siteId: string,
  ): Promise<import("./dueItems").SiteDueItemsResult> {
    const session = await this.requireSession();
    if (!canAccessSite(session, siteId)) {
      throw new Error("Site not found or outside your assigned access.");
    }
    const { data: site, error: siteError } = await this.client
      .from("sites")
      .select("id,name,agency_id")
      .eq("id", siteId)
      .single();
    throwIf(siteError, "Site not found.");
    if ((site!.agency_id as string) !== session.agencyId) {
      throw new Error("Site not found.");
    }
    const siteFacts = await this.siteFacts(siteId);
    const { data: peopleRows, error: peopleError } = await this.client
      .from("individuals")
      .select("id, full_name")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      // T533: nothing is due for a discharged person (their chart is read-only).
      .eq("status", "active");
    throwIf(peopleError, "Could not load the due-items list.");
    const people = ((peopleRows ?? []) as Array<{ id: string; full_name: string }>).map(
      (row) => ({ id: String(row.id), name: String(row.full_name ?? "") }),
    );
    const peopleIds = people.map((p) => p.id);
    const rules = await this.operatingRulesOnScreen(session);
    const clock = dueItemClock();
    const today = clock.doseDate;
    const serviceDate = clock.serviceDate;
    const now = clock.now;

    // On-duty writers = assigned house DSPs (no clock-in v1).
    const { data: writerRows } = await this.client
      .from("memberships")
      .select("user_id, role_key")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .eq("role_key", "dsp")
      .or(`expires_on.is.null,expires_on.gte.${centralTodayIso()}`);
    const writerIds = [
      ...new Set(((writerRows ?? []) as Array<{ user_id: string }>).map((r) => String(r.user_id))),
    ];
    const writerNames = new Map<string, string>();
    if (writerIds.length) {
      const { data: profs } = await this.client
        .from("profiles")
        .select("id, full_name")
        .in("id", writerIds);
      for (const p of (profs ?? []) as Array<{ id: string; full_name: string }>) {
        writerNames.set(String(p.id), String(p.full_name ?? "Staff"));
      }
    }
    const requiredWriters = writerIds
      .map((id) => ({ userId: id, name: writerNames.get(id) ?? "Staff" }))
      .sort((a, b) => a.name.localeCompare(b.name));

    let shiftNoteItems: ReturnType<typeof computeShiftNoteDueItems> = [];
    let noShiftsScheduled = false;
    // T558: writers come from assignments only on a house never scheduled.
    let writersFromSchedule = false;
    if (canSeeShiftNotes(session.roleKey) && peopleIds.length) {
      const { data: noteRows } = await this.client
        .from("shift_notes")
        .select("individual_id, staff_user_id, shift, note_date, hr_shift_id")
        .eq("agency_id", session.agencyId)
        .in("individual_id", peopleIds)
        .is("deleted_at", null)
        .eq("note_date", serviceDate);
      const notes = ((noteRows ?? []) as Array<Record<string, unknown>>).map((row) => ({
        individualId: String(row.individual_id),
        staffUserId: String(row.staff_user_id ?? ""),
        blockId: blockForShiftLabel(String(row.shift ?? "")) as ShiftBlockId | null,
        noteDate: String(row.note_date ?? "").slice(0, 10),
        hrShiftId: row.hr_shift_id ? String(row.hr_shift_id) : null,
      }));
      const dayStart = new Date(zonedWallTimeMs(serviceDate, 0, clock.timeZone)).toISOString();
      const dayEnd = new Date(zonedWallTimeMs(serviceDate, 36 * 60, clock.timeZone)).toISOString();
      const { data: shiftRows } = await this.client
        .from("hr_shifts")
        .select("id, staff_id, title, starts_at, ends_at, status")
        .eq("agency_id", session.agencyId)
        .eq("site_id", siteId)
        .in("status", ["scheduled", "published"])
        .not("staff_id", "is", null)
        .lt("starts_at", dayEnd)
        .gt("ends_at", dayStart);
      const shiftStaffIds = [...new Set((shiftRows ?? []).map((row) => String(row.staff_id)))];
      const { data: shiftProfiles } = shiftStaffIds.length
        ? await this.client.from("profiles").select("id, full_name").in("id", shiftStaffIds)
        : { data: [] };
      const shiftNames = new Map((shiftProfiles ?? []).map((row) => [String(row.id), String(row.full_name ?? "Staff")]));
      const scheduledShifts = (shiftRows ?? []).map((row) => ({
        id: String(row.id),
        staffUserId: String(row.staff_id),
        staffName: shiftNames.get(String(row.staff_id)) ?? "Staff",
        startsAt: String(row.starts_at),
        endsAt: String(row.ends_at),
      }));
      const { data: openRows } = await this.client
        .from("hr_open_shifts")
        .select("id, starts_at, ends_at, status, kind")
        .eq("agency_id", session.agencyId)
        .eq("site_id", siteId)
        .eq("kind", "temporary")
        .eq("status", "open")
        .lt("starts_at", dayEnd)
        .gt("ends_at", dayStart);
      for (const row of openRows ?? []) {
        if (!row.starts_at || !row.ends_at) continue;
        scheduledShifts.push({
          id: String(row.id),
          staffUserId: "",
          staffName: "Open",
          startsAt: String(row.starts_at),
          endsAt: String(row.ends_at),
        });
      }
      const { data: aloneRows } = await this.client
        .from("alone_time_windows")
        .select("*")
        .eq("agency_id", session.agencyId)
        .is("deleted_at", null)
        .in("individual_id", peopleIds);
      // T558: a house "runs on a schedule" once it has ever had a shift.
      // There, a day with no shift means nobody was on duty, so nobody owes
      // a note. A house that has never been scheduled keeps the assigned-DSP
      // fallback (scheduledShifts left undefined below).
      const { data: anyShift } = await this.client
        .from("hr_shifts")
        .select("id")
        .eq("agency_id", session.agencyId)
        .eq("site_id", siteId)
        .neq("status", "cancelled")
        .limit(1);
      const houseOnSchedule = (anyShift ?? []).length > 0 || scheduledShifts.length > 0;
      writersFromSchedule = houseOnSchedule;
      noShiftsScheduled =
        houseOnSchedule &&
        siteFacts.staffed24h !== false &&
        !serviceDayHasShifts(scheduledShifts, serviceDate);
      shiftNoteItems = computeShiftNoteDueItems({
        serviceDate,
        now,
        graceMinutes: rules.noteGraceMinutes,
        timeZone: clock.timeZone,
        blocks: shiftBlocksForSite(siteFacts),
        staffed24h: siteFacts.staffed24h !== false,
        individuals: people,
        requiredWriters,
        notes,
        scheduledShifts: houseOnSchedule ? scheduledShifts : undefined,
        aloneTime: ((aloneRows ?? []) as Array<Record<string, unknown>>).map((r) =>
          this.mapAloneTimeWindow(r),
        ),
      });
    }

    let medItems: ReturnType<typeof computeMedDueItems> = [];
    if (canSeeMeds(session.roleKey) && peopleIds.length) {
      const nameById = new Map(people.map((p) => [p.id, p.name]));
      const { data: medRows } = await this.client
        .from("medications")
        .select("id, individual_id, name, strength, kind")
        .eq("agency_id", session.agencyId)
        .eq("kind", "scheduled")
        .in("individual_id", peopleIds);
      const meds = (medRows ?? []) as Array<Record<string, unknown>>;
      const medIds = meds.map((m) => String(m.id));
      const doseByMed = new Map<string, string[]>();
      // T119: each med's first scheduled dose (activation cutoff).
      const firstDoseByMed = new Map<string, { firstDoseDate: string | null; firstDoseTime: string | null }>();
      if (medIds.length) {
        const invRows = await this.medScheduleRows(session.agencyId, medIds);
        for (const inv of invRows) {
          doseByMed.set(
            String(inv.medication_id),
            Array.isArray(inv.dose_times) ? (inv.dose_times as string[]) : [],
          );
          firstDoseByMed.set(String(inv.medication_id), {
            firstDoseDate: (inv.first_dose_date as string | null) ?? null,
            firstDoseTime: (inv.first_dose_time as string | null) ?? null,
          });
        }
      }
      const scheduledDoses: ScheduledDose[] = meds
        .map((m) => ({
          individualId: String(m.individual_id),
          individualName: nameById.get(String(m.individual_id)) ?? "",
          medicationId: String(m.id),
          medName: String(m.name ?? ""),
          strength: String(m.strength ?? ""),
          doseTimes: doseByMed.get(String(m.id)) ?? [],
          ...firstDoseByMed.get(String(m.id)),
        }))
        .filter((d) => d.doseTimes.length > 0);
      const { data: markRows } = medIds.length
        ? await this.client
            .from("med_dose_marks")
            .select("medication_id, dose_date, dose_time, status")
            .eq("agency_id", session.agencyId)
            .eq("dose_date", today)
            .in("medication_id", medIds)
        : { data: [] };
      medItems = computeMedDueItems({
        doseDate: today,
        nowMinutes: clock.nowMinutes,
        windowBeforeMinutes: rules.medWindowBeforeMinutes,
        windowAfterMinutes: rules.medWindowAfterMinutes,
        scheduledDoses,
        marks: ((markRows ?? []) as Array<Record<string, unknown>>).map((row) => ({
          medicationId: String(row.medication_id),
          doseDate: String(row.dose_date ?? "").slice(0, 10),
          doseTime: String(row.dose_time ?? "").slice(0, 5),
          status: String(row.status ?? "") as import("./types").MedDoseMarkStatus,
        })),
      });
    }

    // A failed read is reported, never taken for "nothing is due".
    const controlledCount = canSeeControlledCounts(session.roleKey)
      ? await this.getControlledCount(siteId).then((view) => controlledCountDueItems(view), () => null)
      : [];

    return {
      items: buildSiteDueItems(shiftNoteItems, medItems, controlledCount ?? []),
      controlledCountUnavailable: controlledCount === null,
      shiftNoteCount: shiftNoteItems.length,
      medCount: medItems.length,
      // T558: see LocalApi — only a never-scheduled house names its staff.
      basedOnAssignedStaff: requiredWriters.length > 0 && !writersFromSchedule,
      noShiftsScheduled,
      serviceDate,
      doseDate: today,
    };
  }

  async getShiftAccountability(
    siteId: string,
    fromIso: string,
    toIso: string,
  ): Promise<import("./shiftAccountability").ShiftAccountability[]> {
    const session = await this.requireSession();
    if (!canAccessSite(session, siteId)) {
      throw new Error("Site not found or outside your assigned access.");
    }
    const { data: site, error: siteError } = await this.client
      .from("sites")
      .select("id,name,agency_id")
      .eq("id", siteId)
      .single();
    throwIf(siteError, "Site not found.");
    if ((site!.agency_id as string) !== session.agencyId) {
      throw new Error("Site not found.");
    }
    const siteFacts = await this.siteFacts(siteId);
    const { data: peopleRows, error: peopleError } = await this.client
      .from("individuals")
      .select("id, full_name")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      // T533: no notes can be filed for a discharged person, so none are owed.
      .eq("status", "active");
    throwIf(peopleError, "Could not load shift accountability.");
    const people = ((peopleRows ?? []) as Array<{ id: string; full_name: string }>).map(
      (row) => ({ id: String(row.id), name: String(row.full_name ?? "") }),
    );
    const peopleIds = people.map((p) => p.id);
    const peopleSet = new Set(peopleIds);
    const nameById = new Map(people.map((p) => [p.id, p.name]));
    // Central dates covering the requested instants, padded a day each way
    // so an overnight shift at either edge still sees its whole window.
    const fromDate = addDaysIso(agencyClock(new Date(fromIso)).today, -1);
    const toDate = addDaysIso(agencyClock(new Date(toIso)).today, 1);
    const dates = accountabilityDates(fromDate, toDate);

    const { data: shiftRows, error: shiftError } = await this.client
      .from("hr_shifts")
      .select("id, staff_id, starts_at, ends_at, status")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .in("status", ["scheduled", "published"])
      .lt("starts_at", toIso)
      .gt("ends_at", fromIso)
      .order("starts_at", { ascending: true });
    throwIf(shiftError, "Could not load shift accountability.");
    const shifts: AccountabilityShift[] = ((shiftRows ?? []) as Array<Record<string, unknown>>).map(
      (row) => ({
        id: String(row.id),
        staffId: row.staff_id ? String(row.staff_id) : null,
        startsAt: String(row.starts_at),
        endsAt: String(row.ends_at),
        status: String(row.status ?? "published"),
      }),
    );
    const staffIds = [...new Set(shifts.map((s) => s.staffId).filter(Boolean))] as string[];
    const ownerNameById = new Map<string, string>();
    if (staffIds.length) {
      const { data: profs } = await this.client
        .from("profiles")
        .select("id, full_name")
        .in("id", staffIds);
      for (const p of (profs ?? []) as Array<{ id: string; full_name: string }>) {
        ownerNameById.set(String(p.id), String(p.full_name ?? "Staff"));
      }
    }

    const items: AccountabilityDueItem[] = [];

    if (canSeeMeds(session.roleKey) && peopleIds.length) {
      const { data: medRows } = await this.client
        .from("medications")
        .select("id, individual_id, name, strength, kind")
        .eq("agency_id", session.agencyId)
        .eq("kind", "scheduled")
        .in("individual_id", peopleIds);
      const meds = (medRows ?? []) as Array<Record<string, unknown>>;
      const medIds = meds.map((m) => String(m.id));
      const doseByMed = new Map<string, string[]>();
      // T119: each med's first scheduled dose (activation cutoff).
      const firstDoseByMed = new Map<string, { firstDoseDate: string | null; firstDoseTime: string | null }>();
      if (medIds.length) {
        const invRows = await this.medScheduleRows(session.agencyId, medIds);
        for (const inv of invRows) {
          doseByMed.set(
            String(inv.medication_id),
            Array.isArray(inv.dose_times) ? (inv.dose_times as string[]) : [],
          );
          firstDoseByMed.set(String(inv.medication_id), {
            firstDoseDate: (inv.first_dose_date as string | null) ?? null,
            firstDoseTime: (inv.first_dose_time as string | null) ?? null,
          });
        }
      }
      const scheduledDoses: ScheduledDose[] = meds
        .map((m) => ({
          individualId: String(m.individual_id),
          individualName: nameById.get(String(m.individual_id)) ?? "",
          medicationId: String(m.id),
          medName: String(m.name ?? ""),
          strength: String(m.strength ?? ""),
          doseTimes: doseByMed.get(String(m.id)) ?? [],
          ...firstDoseByMed.get(String(m.id)),
        }))
        .filter((d) => d.doseTimes.length > 0);
      const { data: markRows } = medIds.length
        ? await this.client
            .from("med_dose_marks")
            .select("medication_id, dose_date, dose_time")
            .eq("agency_id", session.agencyId)
            .gte("dose_date", fromDate)
            .lte("dose_date", toDate)
            .in("medication_id", medIds)
        : { data: [] };
      items.push(
        ...medicationAccountabilityItems({
          scheduledDoses,
          marks: ((markRows ?? []) as Array<Record<string, unknown>>).map((row) => ({
            medicationId: String(row.medication_id),
            doseDate: String(row.dose_date ?? "").slice(0, 10),
            doseTime: String(row.dose_time ?? "").slice(0, 5),
          })),
          dates,
        }),
      );
    }

    if (canSeeShiftNotes(session.roleKey) && peopleIds.length) {
      const { data: noteRows } = await this.client
        .from("shift_notes")
        .select("individual_id, staff_user_id, shift, note_date, hr_shift_id, program_id, begin_time, end_time")
        .eq("agency_id", session.agencyId)
        .in("individual_id", peopleIds)
        .is("deleted_at", null)
        .gte("note_date", fromDate)
        .lte("note_date", toDate);
      const notes = ((noteRows ?? []) as Array<Record<string, unknown>>).map((row) => ({
        individualId: String(row.individual_id),
        staffUserId: String(row.staff_user_id ?? ""),
        noteDate: String(row.note_date ?? "").slice(0, 10),
        shift: String(row.shift ?? ""),
        beginTime: String(row.begin_time ?? ""),
        endTime: String(row.end_time ?? ""),
        hrShiftId: row.hr_shift_id ? String(row.hr_shift_id) : null,
        programId: String(row.program_id ?? ""),
      }));
      const { data: programRows } = await this.client
        .from("isp_programs")
        .select("id, individual_id, name, status, effective_on, expires_on")
        .eq("agency_id", session.agencyId)
        .in("individual_id", peopleIds);
      items.push(
        ...ispAccountabilityItems({
          people,
          programs: ((programRows ?? []) as Array<Record<string, unknown>>)
            .filter((row) => peopleSet.has(String(row.individual_id)))
            .map((row) => ({
              id: String(row.id),
              individualId: String(row.individual_id),
              name: String(row.name ?? ""),
              status: String(row.status ?? "draft"),
              effectiveOn: String(row.effective_on ?? "").slice(0, 10),
              expiresOn: String(row.expires_on ?? "").slice(0, 10),
            })),
          notes,
          dates,
        }),
        ...shiftNoteAccountabilityItems({
          shifts,
          people,
          notes,
          blocks: shiftBlocksForSite(siteFacts),
        }),
      );
    }

    if (canSeeMenuEntries(session.roleKey) && peopleIds.length) {
      const { data: menuRows } = await this.client
        .from("menu_entries")
        .select("individual_id, entry_date, meal_slot")
        .eq("agency_id", session.agencyId)
        .in("individual_id", peopleIds)
        .is("deleted_at", null)
        .gte("entry_date", fromDate)
        .lte("entry_date", toDate);
      items.push(
        ...menuAccountabilityItems({
          people,
          entries: ((menuRows ?? []) as Array<Record<string, unknown>>).map((row) => ({
            individualId: String(row.individual_id),
            entryDate: String(row.entry_date ?? "").slice(0, 10),
            mealSlot: String(row.meal_slot ?? ""),
          })),
          dates,
        }),
      );
    }

    if (this.checklistCanOversee(session)) {
      const { data: checklistRows } = await this.client
        .from("hm_weekly_checklists")
        .select("*")
        .eq("agency_id", session.agencyId)
        .eq("site_id", siteId)
        .gte("week_of", addDaysIso(fromDate, -7))
        .lte("week_of", toDate);
      items.push(
        ...checklistAccountabilityItems({
          checklists: ((checklistRows ?? []) as Array<Record<string, unknown>>).map((row) =>
            this.mapChecklistRow(row),
          ),
        }),
      );
    }

    return computeShiftAccountability({
      shifts,
      ownerNameById,
      items,
      now: new Date(),
    });
  }

  async listAloneTime(
    individualId: string,
  ): Promise<import("./types").AloneTimeWindow[]> {
    const session = await this.requireSession();
    if (!canSeeShiftNotes(session.roleKey)) {
      throw new Error("You do not have access to alone-time windows.");
    }
    const { data, error } = await this.client
      .from("alone_time_windows")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .is("deleted_at", null)
      .order("start_time", { ascending: true });
    throwIf(error, "Could not load alone-time windows.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) =>
      this.mapAloneTimeWindow(row),
    );
  }

  async getSiteAloneTime(
    siteId: string,
  ): Promise<import("./types").AloneTimeWindowView[]> {
    const session = await this.requireSession();
    if (!canSeeShiftNotes(session.roleKey)) {
      throw new Error("You do not have access to alone-time windows.");
    }
    if (!canAccessSite(session, siteId)) {
      throw new Error("Site not found or outside your assigned access.");
    }
    const { data: peopleRows, error: peopleError } = await this.client
      .from("individuals")
      .select("id, full_name")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      // T533: alone-time windows are for people living at the house.
      .eq("status", "active");
    throwIf(peopleError, "Could not load alone-time windows.");
    const names = new Map(
      ((peopleRows ?? []) as Array<{ id: string; full_name: string }>).map((p) => [
        String(p.id),
        String(p.full_name ?? ""),
      ]),
    );
    const ids = [...names.keys()];
    if (!ids.length) return [];
    const { data, error } = await this.client
      .from("alone_time_windows")
      .select("*")
      .eq("agency_id", session.agencyId)
      .is("deleted_at", null)
      .in("individual_id", ids)
      .order("start_time", { ascending: true });
    throwIf(error, "Could not load alone-time windows.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      ...this.mapAloneTimeWindow(row),
      individualName: names.get(String(row.individual_id)) ?? "",
    }));
  }

  async saveAloneTimeWindow(
    input: Parameters<ComplyraApi["saveAloneTimeWindow"]>[0],
  ): Promise<string> {
    const session = await this.requireSession();
    if (!canEditAloneTime(session.roleKey)) {
      throw new Error("Only a house manager or administrator can set alone time.");
    }
    if (!/^\d{2}:\d{2}$/.test(input.startTime) || !/^\d{2}:\d{2}$/.test(input.endTime)) {
      throw new Error("Use HH:MM start and end times.");
    }
    if (input.startTime === input.endTime) {
      throw new Error("Start and end times cannot match.");
    }
    if (input.recurrence === "weekly") {
      if (input.weekday == null || input.weekday < 0 || input.weekday > 6) {
        throw new Error("Choose a weekday for a recurring window.");
      }
    } else if (!input.onDate) {
      throw new Error("Choose a date for a one-off window.");
    }
    const payload = {
      agency_id: session.agencyId,
      individual_id: input.individualId,
      recurrence: input.recurrence,
      weekday: input.recurrence === "weekly" ? input.weekday ?? null : null,
      on_date: input.recurrence === "once" ? input.onDate ?? null : null,
      start_time: input.startTime,
      end_time: input.endTime,
      note: (input.note ?? "").trim(),
      updated_at: new Date().toISOString(),
    };
    if (input.id) {
      const { error } = await this.client
        .from("alone_time_windows")
        .update(payload)
        .eq("id", input.id)
        .eq("agency_id", session.agencyId);
      throwIf(error, "Could not save the alone-time window.");
      await this.audit(session, "alone_time.updated", `${session.fullName} updated an alone-time window`, "alone_time_window", input.id);
      return input.id;
    }
    const { data, error } = await this.client
      .from("alone_time_windows")
      .insert({
        ...payload,
        created_by: session.userId,
        created_by_name: session.fullName,
      })
      .select("id")
      .single();
    throwIf(error, "Could not save the alone-time window.");
    const id = (data as { id: string } | null)?.id ?? "";
    await this.audit(session, "alone_time.created", `${session.fullName} set an alone-time window`, "alone_time_window", id);
    return id;
  }

  async deleteAloneTimeWindow(id: string): Promise<void> {
    const session = await this.requireSession();
    if (!canEditAloneTime(session.roleKey)) {
      throw new Error("Only a house manager or administrator can set alone time.");
    }
    const { error } = await this.client
      .from("alone_time_windows")
      .update({ deleted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("agency_id", session.agencyId);
    throwIf(error, "Could not remove the alone-time window.");
    await this.audit(session, "alone_time.deleted", `${session.fullName} removed an alone-time window`, "alone_time_window", id);
  }

  async setMedDoseTimes(
    input: Parameters<ComplyraApi["setMedDoseTimes"]>[0],
  ): Promise<void> {
    const { session, med } = await this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM sets the dose schedule.");
    }
    if (med.kind !== "scheduled") {
      throw new Error("Only scheduled medications carry dose times.");
    }
    const times = [...new Set(input.doseTimes.map((t) => t.trim()))]
      .filter((t) => /^\d{2}:\d{2}$/.test(t))
      .sort();
    const { error } = await this.client.from("med_inventory").upsert(
      {
        agency_id: session.agencyId,
        individual_id: med.individualId,
        medication_id: med.id,
        dose_times: times,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "agency_id,medication_id" },
    );
    throwIf(error, "Could not save the dose schedule.");
  }

  async getMedDoseMarks(
    individualId: string,
    doseDate: string,
  ): Promise<import("./types").MedDoseMark[]> {
    const session = await this.requireSession();
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view the medication record.");
    }
    const { data, error } = await this.client
      .from("med_dose_marks")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .eq("dose_date", doseDate.slice(0, 10))
      .order("dose_time", { ascending: true });
    throwIf(error, "Could not load the medication record.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) =>
      this.mapMedDoseMark(row),
    );
  }

  async getMedDoseMarksInRange(
    individualId: string,
    fromDate: string,
    toDate: string,
  ): Promise<import("./types").MedDoseMark[]> {
    const session = await this.requireSession();
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view the medication record.");
    }
    // T690: every mark, or an error. A short list would count given doses as having no record.
    const rows = await readAllRows(
      (first, last) => this.client
        .from("med_dose_marks")
        .select("*", { count: "exact" })
        .eq("agency_id", session.agencyId)
        .eq("individual_id", individualId)
        .gte("dose_date", fromDate.slice(0, 10))
        .lte("dose_date", toDate.slice(0, 10))
        .order("dose_date", { ascending: true })
        .order("dose_time", { ascending: true })
        .order("id", { ascending: true })
        .range(first, last),
      "Could not load the whole medication record. Try again.",
    );
    return rows.map((row) => this.mapMedDoseMark(row));
  }

  async markMedDose(
    input: Parameters<ComplyraApi["markMedDose"]>[0],
  ): Promise<void> {
    const { session, med } = await this.p6medicationOrThrow(input.medicationId);
    if (!canLogDoseException(session.roleKey)) {
      throw new Error("Your role cannot mark medications.");
    }
    await this.assertMedAdministrationCleared(session);
    if (med.kind !== "scheduled") {
      throw new Error("Only scheduled medications are marked on the MAR.");
    }
    if (!/^\d{2}:\d{2}$/.test(input.doseTime)) {
      throw new Error("Use an HH:MM dose time.");
    }
    const rules = await this.loadOperatingRules(session);
    const clock = dueItemClock();
    const early = marRecordingProblem({
      doseDate: input.doseDate,
      doseTime: input.doseTime,
      now: clock.now,
      windowBeforeMinutes: rules.medWindowBeforeMinutes,
      blockEarly: rules.blockEarlyRecording,
      timeZone: clock.timeZone,
    });
    if (early) throw new Error(early);
    if (input.status === "given") await this.assertGivenOverAllergy(med, input.allergyConfirmed);
    const { data: existingMark, error: existingError } = await this.client
      .from("med_dose_marks")
      .select("id,marked_by,marked_by_name,marked_at,status,late,late_reason")
      .eq("agency_id", session.agencyId)
      .eq("medication_id", med.id)
      .eq("dose_date", input.doseDate.slice(0, 10))
      .eq("dose_time", input.doseTime)
      .maybeSingle();
    throwIf(existingError, "Could not load the MAR entry.");
    if (existingMark) {
      // Wave 7M: a mark attempt that is not based on the stored mark (no
      // base, or a base from a mark that has since changed) is a stale
      // second attempt, not a correction — refuse it gracefully instead
      // of silently overwriting the original giver and time via upsert.
      // Only a caller who passes the exact markedAt they saw is
      // correcting deliberately.
      const stored = existingMark as {
        id: string;
        marked_by: string | null;
        marked_by_name: string | null;
        marked_at: string;
        status: string;
      };
      if (!input.baseMarkedAt || input.baseMarkedAt !== String(stored.marked_at)) {
        throw new Error(
          alreadyMarkedDoseMessage({
            status: stored.status as import("./types").MedDoseMarkStatus,
            markedByName: String(stored.marked_by_name ?? ""),
            markedAt: String(stored.marked_at),
          }),
        );
      }
      if (
        !canCorrectDoseMark(session.roleKey, session.userId, {
          markedBy: stored.marked_by,
        })
      ) {
        throw new Error("You can correct only MAR entries you recorded. Ask your house manager or nurse.");
      }
      // T616: a recorded dose is final; a correction says why. The
      // database refuses a reason-less correction too.
      if (!(input.correctionReason ?? "").trim()) {
        throw new Error(MAR_CORRECTION_REASON_MESSAGE);
      }
    }
    // A first mark recorded after the dose window ended is stamped Late
    // and must carry a brief reason; corrections keep the original stamp
    // (a fresh reason on a correction updates it).
    const isLate = !existingMark && marLateRecording({
      doseDate: input.doseDate.slice(0, 10),
      doseTime: input.doseTime,
      now: clock.now,
      windowAfterMinutes: rules.medWindowAfterMinutes,
      timeZone: clock.timeZone,
    });
    const lateReason = (input.lateReason ?? "").trim();
    if (isLate && !lateReason) {
      throw new Error("This dose is past its recording window. Add a brief reason for the late entry.");
    }
    const existingLate = existingMark
      ? ((existingMark as { late: boolean | null }).late ?? false)
      : false;
    const existingReason = existingMark
      ? ((existingMark as { late_reason: string | null }).late_reason ?? null)
      : null;
    const correctedLate = lateReason ? true : existingLate;
    const correctedLateReason = lateReason || existingReason;
    if (existingMark) {
      // Deliberate correction (base verified above): the write goes
      // through the correct_med_dose_mark RPC, which re-checks the base
      // inside the UPDATE statement itself — an atomic compare-and-set
      // at the database boundary (PR #228 reviewer HOLD fix). The
      // browser-side check above is only a fast path: if another
      // corrector writes between that read and this call, the RPC
      // updates zero rows and raises DOSE_MARK_CONFLICT instead of
      // letting this correction silently overwrite theirs. The
      // identity-guard trigger archives the prior version in
      // med_dose_mark_history and re-stamps marked_by/marked_at.
      const { error } = await this.client.rpc("correct_med_dose_mark", {
        p_mark_id: (existingMark as { id: string }).id,
        p_base_marked_at: input.baseMarkedAt,
        p_status: input.status,
        p_late: correctedLate,
        p_late_reason: correctedLateReason,
        p_correction_reason: (input.correctionReason ?? "").trim(),
      });
      if (error && isDoseMarkConflict(error)) {
        // The race was lost: name the mark that is stored now.
        const { data: current } = await this.client
          .from("med_dose_marks")
          .select("marked_by_name,marked_at,status")
          .eq("agency_id", session.agencyId)
          .eq("medication_id", med.id)
          .eq("dose_date", input.doseDate.slice(0, 10))
          .eq("dose_time", input.doseTime)
          .maybeSingle();
        if (current) {
          const row = current as { marked_by_name: string | null; marked_at: string; status: string };
          throw new Error(
            alreadyMarkedDoseMessage({
              status: row.status as import("./types").MedDoseMarkStatus,
              markedByName: String(row.marked_by_name ?? ""),
              markedAt: String(row.marked_at),
            }),
          );
        }
      }
      throwIf(error, "Could not mark the dose.");
    } else {
      const markRow = {
        agency_id: session.agencyId,
        individual_id: med.individualId,
        medication_id: med.id,
        dose_date: input.doseDate.slice(0, 10),
        dose_time: input.doseTime,
        status: input.status,
        marked_by: session.userId,
        marked_by_name: session.fullName,
        marked_at: new Date().toISOString(),
        late: lateReason ? true : isLate,
        late_reason: lateReason || null,
      };
      // First mark: a plain INSERT, never an upsert — if another session
      // marked the dose after the check above, the unique index refuses
      // (23505) and the winner's mark is what the refusal names.
      const { error } = await this.client.from("med_dose_marks").insert(markRow);
      if (error && (error as { code?: string }).code === "23505") {
        const { data: winner } = await this.client
          .from("med_dose_marks")
          .select("marked_by_name,marked_at,status")
          .eq("agency_id", session.agencyId)
          .eq("medication_id", med.id)
          .eq("dose_date", input.doseDate.slice(0, 10))
          .eq("dose_time", input.doseTime)
          .maybeSingle();
        if (winner) {
          const row = winner as { marked_by_name: string | null; marked_at: string; status: string };
          throw new Error(
            alreadyMarkedDoseMessage({
              status: row.status as import("./types").MedDoseMarkStatus,
              markedByName: String(row.marked_by_name ?? ""),
              markedAt: String(row.marked_at),
            }),
          );
        }
      }
      throwIf(error, "Could not mark the dose.");
    }
    await this.audit(
      session,
      "medication.dose_marked",
      `${session.fullName} marked ${med.name} ${input.doseTime} as ${input.status}`,
      "medication",
      med.id,
    );
  }

  // ===== MEDICATION ORDERS + RECONCILIATION (hosted) =====

  private async medOrderOrThrow(orderId: string) {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("medication_orders")
      .select("*")
      .eq("id", orderId)
      .maybeSingle();
    throwIf(error, "Medication order not found.");
    if (!data) throw new Error("Medication order not found.");
    const order = mapMedicationOrder(data as Record<string, unknown>);
    if (order.agencyId !== session.agencyId) {
      throw new Error("Medication order not found.");
    }
    return { session, order };
  }

  private async reconciliationOrThrow(reconciliationId: string) {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("medication_reconciliations")
      .select("*")
      .eq("id", reconciliationId)
      .maybeSingle();
    throwIf(error, "Reconciliation not found.");
    if (!data) throw new Error("Reconciliation not found.");
    const recon = mapMedicationReconciliation(data as Record<string, unknown>);
    if (recon.agencyId !== session.agencyId) {
      throw new Error("Reconciliation not found.");
    }
    return { session, recon };
  }

  private async orderNameMaps(agencyId: string) {
    const [indRes, siteRes] = await Promise.all([
      this.client
        .from("individuals")
        .select("id,full_name,site_id,status")
        .eq("agency_id", agencyId),
      this.client.from("sites").select("id,name").eq("agency_id", agencyId),
    ]);
    const siteName = new Map(
      ((siteRes.data ?? []) as Record<string, unknown>[]).map((row) => [
        String(row.id),
        String(row.name ?? ""),
      ]),
    );
    const personName = new Map<string, string>();
    const personSite = new Map<string, string>();
    const personSiteId = new Map<string, string>();
    // T533: people whose orders still need attention (not discharged).
    const activeIds = new Set<string>();
    for (const row of (indRes.data ?? []) as Record<string, unknown>[]) {
      if (row.status !== "discharged") activeIds.add(String(row.id));
      personName.set(String(row.id), String(row.full_name ?? ""));
      personSite.set(String(row.id), siteName.get(String(row.site_id)) ?? "");
      if (row.site_id) personSiteId.set(String(row.id), String(row.site_id));
    }
    return { personName, personSite, personSiteId, activeIds };
  }

  private async reconciliationView(
    recon: MedicationReconciliation,
  ): Promise<MedicationReconciliationView> {
    const [itemRes, personRes] = await Promise.all([
      this.client
        .from("medication_reconciliation_items")
        .select("*")
        .eq("agency_id", recon.agencyId)
        .eq("reconciliation_id", recon.id),
      this.client
        .from("individuals")
        .select("full_name")
        .eq("id", recon.individualId)
        .maybeSingle(),
    ]);
    throwIf(itemRes.error, "Could not load reconciliation items.");
    const items = ((itemRes.data ?? []) as Record<string, unknown>[])
      .map(mapMedicationReconciliationItem)
      .sort((a, b) => a.medicationLabel.localeCompare(b.medicationLabel));
    const individualName = personRes.data
      ? String((personRes.data as Record<string, unknown>).full_name ?? "")
      : "";
    return { ...recon, items, individualName };
  }

  async listMedicationOrders(individualId: string): Promise<MedicationOrder[]> {
    const session = await this.requireSession();
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication orders.");
    }
    const { data, error } = await this.client
      .from("medication_orders")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load medication orders.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapMedicationOrder);
  }

  async hasActiveMedicationOrder(): Promise<boolean> {
    const session = await this.requireSession();
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication orders.");
    }
    const { data, error } = await this.client
      .from("medication_orders")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("status", "active")
      .limit(1);
    throwIf(error, "Could not check medication orders.");
    return (data ?? []).length > 0;
  }

  async listMedicationOrderWorklist(): Promise<MedicationOrderView[]> {
    const session = await this.requireSession();
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication orders.");
    }
    const today = todayIso();
    const thresholds = (await this.operatingRulesOnScreen(session)).orderReminderDays;
    const { data, error } = await this.client
      .from("medication_orders")
      .select("*")
      .eq("agency_id", session.agencyId)
      .in("status", ["draft", "active"]);
    throwIf(error, "Could not load medication orders.");
    const { personName, personSite, personSiteId, activeIds } = await this.orderNameMaps(session.agencyId);
    const views: MedicationOrderView[] = (
      (data ?? []) as Record<string, unknown>[]
    )
      // T533: a discharged person's orders leave the worklist (and its
      // review reminders); they stay on the archived chart.
      .filter((row) => activeIds.has(String(row.individual_id)))
      .map((row) => {
      const order = mapMedicationOrder(row);
      return {
        ...order,
        expiry: orderExpiry(order, today, Math.max(-1, ...thresholds)),
        daysUntilReview: daysUntilReview(order, today),
        individualName: personName.get(order.individualId) ?? "",
        siteName: personSite.get(order.individualId) ?? "",
      };
    });
    let memberships: ReminderMembership[] = [];
    if (views.some((view) => view.expiry !== "ok")) {
      const { data: membershipRows } = await this.client
        .from("memberships")
        .select("user_id, role_key, role, site_id, expires_on")
        .eq("agency_id", session.agencyId);
      memberships = (membershipRows ?? []).map((membership) => ({
        userId: String(membership.user_id),
        role: String(membership.role_key ?? membership.role ?? ""),
        siteId: membership.site_id ? String(membership.site_id) : null,
        expiresOn: membership.expires_on ? String(membership.expires_on).slice(0, 10) : null,
      }));
    }
    for (const view of views) {
      const person = { name: view.individualName, siteId: personSiteId.get(view.individualId) ?? null };
      for (const reminder of medicationOrderReminders(view, person, memberships, today, thresholds)) {
        await this.queueOperatingNotice(session, reminder);
      }
    }
    return views.sort(
      (a, b) =>
        compareOrderExpiry(a, b) ||
        a.individualName.localeCompare(b.individualName),
    );
  }

  /**
   * T94: the ACTIVE chart allergies (individual_profiles.profile.allergies,
   * read fresh) that an order's medication name matches. The hosted
   * medication_orders workflow trigger repeats this check at activation.
   */
  private async orderAllergyConflicts(
    session: SessionUser,
    individualId: string,
    medicationName: string,
  ): Promise<AllergyConflict[]> {
    const person = await this.individualRecord(individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found or outside your assigned access.");
    }
    const profile = await this.individualProfile(person);
    return findAllergyConflicts(medicationName, profile.allergies);
  }

  async createMedicationOrder(
    input: CreateMedicationOrderInput,
  ): Promise<MedicationOrder> {
    const session = await this.requireSession();
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can add a medication order.");
    }
    const draft = validateOrderInput(input);
    const scriptFile = input.prescriptionFile ?? null;
    if (scriptFile) assertPrescriptionUpload(scriptFile);
    // T94 entry gate: a medication matching an active chart allergy is not
    // saved until the person entering it has seen the warning.
    const conflicts = await this.orderAllergyConflicts(
      session,
      input.individualId,
      draft.medicationName,
    );
    if (conflicts.length > 0 && !input.allergyWarningAcknowledged) {
      throw new AllergyConflictError("entry", conflicts);
    }
    // D61: the script is filed on the chart first so the order row can
    // point at it; if the order then fails, the filed script is removed.
    const script = scriptFile
      ? await this.saveChartFileRecord(session, input.individualId, "prescription", scriptFile)
      : null;
    const { data, error } = await this.client
      .from("medication_orders")
      .insert({
        agency_id: session.agencyId,
        individual_id: input.individualId,
        medication_name: draft.medicationName,
        dose: draft.dose,
        route: draft.route,
        schedule: draft.schedule,
        schedule_times: draft.scheduleTimes,
        is_prn: draft.isPrn,
        start_date: draft.startDate,
        end_review_date: draft.endReviewDate,
        prescriber_name: draft.prescriberName,
        reason: draft.reason,
        status: "draft",
        created_by: session.userId,
        created_by_name: session.fullName,
        prescription_file_id: script?.id ?? null,
      })
      .select("*")
      .single();
    if (error && script) {
      await this.discardFiledScript(session, script);
    }
    throwIf(error, "Could not create the medication order.");
    const order = mapMedicationOrder(data as Record<string, unknown>);
    if (script && scriptFile) {
      await this.audit(
        session,
        "medication.prescription_uploaded",
        `${session.fullName} uploaded the prescription (script) for ${draft.medicationName}: ${scriptFile.name}`,
        "medication_order",
        order.id,
      );
    }
    await this.audit(
      session,
      "medication.order_created",
      `${session.fullName} drafted an order for ${draft.medicationName}`,
      "medication_order",
      order.id,
    );
    if (conflicts.length > 0) {
      await this.audit(
        session,
        "medication.order_allergy_warning",
        allergyWarningLogDetail(session.fullName, draft.medicationName, conflicts),
        "medication_order",
        order.id,
      );
    }
    return order;
  }

  async updateMedicationOrder(
    orderId: string,
    patch: UpdateMedicationOrderInput,
  ): Promise<MedicationOrder> {
    const { session, order } = await this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can edit a medication order.");
    }
    if (order.status !== "draft") {
      throw new Error("Only a draft order can be edited. Discontinue and reorder instead.");
    }
    const draft = validateOrderInput({
      individualId: order.individualId,
      medicationName: patch.medicationName ?? order.medicationName,
      dose: patch.dose ?? order.dose,
      route: patch.route ?? order.route,
      schedule: patch.schedule ?? order.schedule,
      scheduleTimes: patch.scheduleTimes ?? order.scheduleTimes,
      isPrn: patch.isPrn ?? order.isPrn,
      startDate: patch.startDate ?? order.startDate,
      endReviewDate:
        patch.endReviewDate !== undefined ? patch.endReviewDate : order.endReviewDate,
      prescriberName: patch.prescriberName ?? order.prescriberName,
      reason: patch.reason ?? order.reason,
    });
    const conflicts = await this.orderAllergyConflicts(
      session,
      order.individualId,
      draft.medicationName,
    );
    if (conflicts.length > 0 && !patch.allergyWarningAcknowledged) {
      throw new AllergyConflictError("entry", conflicts);
    }
    const { data, error } = await this.client
      .from("medication_orders")
      .update({
        medication_name: draft.medicationName,
        dose: draft.dose,
        route: draft.route,
        schedule: draft.schedule,
        schedule_times: draft.scheduleTimes,
        is_prn: draft.isPrn,
        start_date: draft.startDate,
        end_review_date: draft.endReviewDate,
        prescriber_name: draft.prescriberName,
        reason: draft.reason,
      })
      .eq("id", orderId)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(error, "Could not update the medication order.");
    if (conflicts.length > 0) {
      await this.audit(
        session,
        "medication.order_allergy_warning",
        allergyWarningLogDetail(session.fullName, draft.medicationName, conflicts),
        "medication_order",
        orderId,
      );
    }
    return mapMedicationOrder(data as Record<string, unknown>);
  }

  async activateMedicationOrder(
    orderId: string,
    input?: { initialCount?: number; allergyOverrideReason?: string },
  ): Promise<MedicationOrder> {
    const { session, order } = await this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can activate a medication order.");
    }
    if (order.status !== "draft") {
      throw new Error("Only a draft order can be activated.");
    }
    // D61: no script, no activation — refused before any MAR write. The
    // database trigger refuses the same flip.
    if (!order.prescriptionFileId) {
      throw new Error(missingScriptMessage(order.medicationName));
    }
    // T94 activation gate: re-read the chart's allergies NOW and refuse a
    // matching order without an override reason — before any MAR write.
    // The database trigger re-checks the same rule on the status flip.
    const conflicts = await this.orderAllergyConflicts(
      session,
      order.individualId,
      order.medicationName,
    );
    const overrideReason = (input?.allergyOverrideReason ?? "").trim();
    if (conflicts.length > 0 && !overrideReason) {
      throw new AllergyConflictError("activation", conflicts);
    }
    const fields = projectOrderToMedication(order);
    const now = new Date().toISOString();
    let medicationId = order.medicationId;
    // First count at setup: a medication with no count on file cannot go
    // live at an invented zero — the activator records the pills on hand,
    // which becomes the first delivery/count record (the existing path,
    // not a bypass).
    let hasCount = false;
    if (medicationId) {
      const { data: countRows } = await this.client
        .from("medication_deliveries")
        .select("id")
        .eq("medication_id", medicationId)
        .limit(1);
      const { data: medRow } = await this.client
        .from("medications")
        .select("last_delivery_on")
        .eq("id", medicationId)
        .single();
      hasCount =
        (countRows ?? []).length > 0 ||
        (medRow as { last_delivery_on: string | null } | null)
          ?.last_delivery_on != null;
    }
    const initialCount = input?.initialCount;
    if (initialCount !== undefined) {
      if (!Number.isFinite(initialCount) || initialCount < 0) {
        throw new Error("Enter the initial count (pills on hand).");
      }
    } else if (!hasCount) {
      throw new Error("Record the initial count (pills on hand) to activate this medication.");
    }
    if (medicationId) {
      const { error } = await this.client
        .from("medications")
        .update({
          name: fields.name,
          strength: fields.strength,
          kind: fields.kind,
          pills_per_day: fields.pillsPerDay,
          source_order_id: order.id,
        })
        .eq("id", medicationId)
        .eq("agency_id", session.agencyId);
      throwIf(error, "Could not update the medication.");
    } else {
      const { data, error } = await this.client
        .from("medications")
        .insert({
          agency_id: session.agencyId,
          individual_id: order.individualId,
          name: fields.name,
          strength: fields.strength,
          kind: fields.kind,
          controlled: false,
          pills_per_day: fields.pillsPerDay,
          remaining_pills: 0,
          source_order_id: order.id,
        })
        .select("id")
        .single();
      throwIf(error, "Could not create the medication.");
      medicationId = String((data as Record<string, unknown>).id);
    }
    const { error: invError } = await this.client.from("med_inventory").upsert(
      {
        agency_id: session.agencyId,
        individual_id: order.individualId,
        medication_id: medicationId,
        dose_times: fields.kind === "scheduled" ? fields.doseTimes : [],
      },
      { onConflict: "agency_id,medication_id" },
    );
    throwIf(invError, "Could not set the dose schedule.");
    if (initialCount !== undefined) {
      const countedOn = todayIso();
      const { error: countError } = await this.client
        .from("medications")
        .update({
          remaining_pills: initialCount,
          last_delivery_on: countedOn,
          last_countdown_on: countedOn,
        })
        .eq("id", medicationId)
        .eq("agency_id", session.agencyId);
      throwIf(countError, "Could not record the initial count.");
      const { error: deliveryError } = await this.client
        .from("medication_deliveries")
        .insert({
          agency_id: session.agencyId,
          medication_id: medicationId,
          counted_on: countedOn,
          remaining_pills: initialCount,
          pills_per_day: fields.kind === "prn" ? 0 : fields.pillsPerDay,
          recorded_by: session.userId,
          expected_pills: null,
          variance_reason: null,
        });
      throwIf(deliveryError, "Could not record the initial count.");
    }
    const { data: updated, error: upError } = await this.client
      .from("medication_orders")
      .update({
        status: "active",
        medication_id: medicationId,
        activated_by: session.userId,
        activated_by_name: session.fullName,
        activated_at: now,
        ...(conflicts.length > 0
          ? {
              allergy_override_reason: overrideReason,
              allergy_override_by: session.userId,
              allergy_override_by_name: session.fullName,
              allergy_override_at: now,
              allergy_override_allergens: conflictAllergens(conflicts),
            }
          : {}),
      })
      .eq("id", orderId)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(upError, "Could not activate the order.");
    const activated = mapMedicationOrder(updated as Record<string, unknown>);
    if (conflicts.length > 0) {
      await this.audit(
        session,
        "medication.order_allergy_override",
        allergyOverrideLogDetail(
          session.fullName,
          activated.medicationName,
          conflicts,
          overrideReason,
        ),
        "medication_order",
        activated.id,
      );
    }
    await this.audit(
      session,
      "medication.order_activated",
      `${session.fullName} activated the order for ${activated.medicationName}`,
      "medication_order",
      activated.id,
    );
    return activated;
  }

  async discardMedicationOrder(orderId: string, reason?: string): Promise<MedicationOrder> {
    const { session, order } = await this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can discard a medication order.");
    }
    if (order.status !== "draft") {
      throw new Error("Only a draft order can be discarded. Discontinue an active order instead.");
    }
    const trimmed = (reason ?? "").trim();
    const { data, error } = await this.client
      .from("medication_orders")
      .update({
        status: "discarded",
        discarded_by: session.userId,
        discarded_by_name: session.fullName,
        discarded_at: new Date().toISOString(),
        discard_reason: trimmed,
      })
      .eq("id", orderId)
      .eq("agency_id", session.agencyId)
      .eq("status", "draft")
      .select("*")
      .single();
    throwIf(error, "Could not discard the draft order.");
    const discarded = mapMedicationOrder(data as Record<string, unknown>);
    await this.audit(
      session,
      "medication.order_discarded",
      `${session.fullName} discarded the draft order for ${discarded.medicationName}${
        trimmed ? `: ${trimmed}` : ""
      }`,
      "medication_order",
      discarded.id,
    );
    return discarded;
  }

  async discontinueMedicationOrder(
    orderId: string,
    reason: string,
  ): Promise<MedicationOrder> {
    const { session, order } = await this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can discontinue a medication order.");
    }
    if (order.status !== "active") {
      throw new Error("Only an active order can be discontinued.");
    }
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Enter a reason for discontinuing the order.");
    const now = new Date().toISOString();
    if (order.medicationId) {
      // Clear the fed medication's MAR dose schedule so the dose leaves the MAR.
      const { error: invError } = await this.client
        .from("med_inventory")
        .update({ dose_times: [] })
        .eq("agency_id", session.agencyId)
        .eq("medication_id", order.medicationId);
      throwIf(invError, "Could not clear the MAR dose schedule.");
    }
    const { data, error } = await this.client
      .from("medication_orders")
      .update({
        status: "discontinued",
        discontinued_by: session.userId,
        discontinued_by_name: session.fullName,
        discontinued_at: now,
        discontinue_reason: trimmed,
      })
      .eq("id", orderId)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(error, "Could not discontinue the order.");
    const discontinued = mapMedicationOrder(data as Record<string, unknown>);
    await this.audit(
      session,
      "medication.order_discontinued",
      `${session.fullName} discontinued the order for ${discontinued.medicationName}: ${trimmed}`,
      "medication_order",
      discontinued.id,
    );
    return discontinued;
  }

  /**
   * D61: attach (or replace) the prescription (script) on a draft or active
   * order. The RN only. The file is filed on the chart as a "prescription"
   * chart file; the order points at it, and on an active order the database
   * carries the new script onto the MAR medication. Earlier scripts stay on
   * file as history.
   */
  async attachMedicationOrderScript(orderId: string, file: File): Promise<MedicationOrder> {
    const { session, order } = await this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can upload a medication order's script.");
    }
    if (order.status !== "draft" && order.status !== "active") {
      throw new Error("A script can only be attached to a draft or active order.");
    }
    assertPrescriptionUpload(file);
    const script = await this.saveChartFileRecord(session, order.individualId, "prescription", file);
    const { data, error } = await this.client
      .from("medication_orders")
      .update({ prescription_file_id: script.id })
      .eq("id", orderId)
      .eq("agency_id", session.agencyId)
      .select("*")
      .maybeSingle();
    if (error || !data) {
      await this.discardFiledScript(session, script);
      throwIf(error, "Could not attach the script to the order.");
      throw new Error("Could not attach the script to the order.");
    }
    const updated = mapMedicationOrder(data as Record<string, unknown>);
    await this.audit(
      session,
      order.prescriptionFileId
        ? "medication.prescription_replaced"
        : "medication.prescription_uploaded",
      `${session.fullName} ${order.prescriptionFileId ? "replaced" : "uploaded"} the prescription (script) for ${order.medicationName}: ${file.name}`,
      "medication_order",
      orderId,
    );
    return updated;
  }

  /** D61: undo a script filed for an order write that then failed. */
  private async discardFiledScript(
    session: SessionUser,
    script: { id: string; storagePath: string },
  ) {
    try {
      await this.client.from("chart_files").delete().eq("id", script.id);
      await this.removeChartObject(script.storagePath);
    } catch (cleanupError) {
      await this.recordChartFileCleanupPending(
        session,
        script,
        (cleanupError as Error).message,
      ).catch(() => undefined);
    }
  }

  async listReconciliations(
    individualId: string,
  ): Promise<MedicationReconciliationView[]> {
    const session = await this.requireSession();
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication reconciliations.");
    }
    const { data, error } = await this.client
      .from("medication_reconciliations")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("individual_id", individualId)
      .order("started_at", { ascending: false });
    throwIf(error, "Could not load reconciliations.");
    const recons = ((data ?? []) as Record<string, unknown>[]).map(
      mapMedicationReconciliation,
    );
    if (recons.length === 0) return [];
    const [itemRes, personRes] = await Promise.all([
      this.client
        .from("medication_reconciliation_items")
        .select("*")
        .eq("agency_id", session.agencyId)
        .in(
          "reconciliation_id",
          recons.map((row) => row.id),
        ),
      this.client
        .from("individuals")
        .select("full_name")
        .eq("id", individualId)
        .maybeSingle(),
    ]);
    throwIf(itemRes.error, "Could not load reconciliation items.");
    const items = ((itemRes.data ?? []) as Record<string, unknown>[]).map(
      mapMedicationReconciliationItem,
    );
    const individualName = personRes.data
      ? String((personRes.data as Record<string, unknown>).full_name ?? "")
      : "";
    return recons.map((recon) => ({
      ...recon,
      items: items
        .filter((item) => item.reconciliationId === recon.id)
        .sort((a, b) => a.medicationLabel.localeCompare(b.medicationLabel)),
      individualName,
    }));
  }

  async startReconciliation(input: {
    individualId: string;
    trigger: ReconciliationTrigger;
  }): Promise<MedicationReconciliationView> {
    const session = await this.requireSession();
    if (!canStartReconciliation(session.roleKey)) {
      throw new Error("Only a nurse, Program Manager, or house manager starts a reconciliation.");
    }
    if (!isReconciliationTrigger(input.trigger)) {
      throw new Error("Choose a valid reconciliation trigger.");
    }
    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from("medication_reconciliations")
      .insert({
        agency_id: session.agencyId,
        individual_id: input.individualId,
        trigger: input.trigger,
        status: "in_progress",
        started_by: session.userId,
        started_by_name: session.fullName,
        started_at: now,
      })
      .select("*")
      .single();
    throwIf(error, "Could not start the reconciliation.");
    const recon = mapMedicationReconciliation(data as Record<string, unknown>);
    const [ordersRes, medsRes] = await Promise.all([
      this.client
        .from("medication_orders")
        .select("*")
        .eq("agency_id", session.agencyId)
        .eq("individual_id", input.individualId),
      this.client
        .from("medications")
        .select("*")
        .eq("agency_id", session.agencyId)
        .eq("individual_id", input.individualId),
    ]);
    throwIf(ordersRes.error, "Could not load orders.");
    throwIf(medsRes.error, "Could not load medications.");
    const orders = ((ordersRes.data ?? []) as Record<string, unknown>[]).map(
      mapMedicationOrder,
    );
    const allMeds = ((medsRes.data ?? []) as Record<string, unknown>[]).map(
      mapMedication,
    );
    const suggested = buildReconciliationChecklist({
      activeOrders: orders.filter((row) => row.status === "active"),
      marMedications: allMeds.filter((med) => medicationStaysOnMar(med, orders)),
    });
    if (suggested.length) {
      const { error: insError } = await this.client
        .from("medication_reconciliation_items")
        .insert(
          suggested.map((item) => ({
            agency_id: session.agencyId,
            reconciliation_id: recon.id,
            order_id: item.orderId ?? null,
            medication_id: item.medicationId ?? null,
            medication_label: item.medicationLabel,
            decision: item.decision,
            discrepancy: Boolean(item.discrepancy),
            note: item.note ?? "",
          })),
        );
      throwIf(insError, "Could not seed the reconciliation checklist.");
    }
    return this.reconciliationView(recon);
  }

  async saveReconciliationItems(
    reconciliationId: string,
    items: ReconciliationItemInput[],
  ): Promise<MedicationReconciliationView> {
    const { session, recon } = await this.reconciliationOrThrow(reconciliationId);
    if (!canStartReconciliation(session.roleKey)) {
      throw new Error("Only a nurse, Program Manager, or house manager edits a reconciliation.");
    }
    if (recon.status !== "in_progress") {
      throw new Error("This reconciliation is already signed off.");
    }
    const validated = validateReconciliationItems(items);
    const { error: delError } = await this.client
      .from("medication_reconciliation_items")
      .delete()
      .eq("agency_id", session.agencyId)
      .eq("reconciliation_id", recon.id);
    throwIf(delError, "Could not update the reconciliation.");
    const { error: insError } = await this.client
      .from("medication_reconciliation_items")
      .insert(
        validated.map((item) => ({
          agency_id: session.agencyId,
          reconciliation_id: recon.id,
          order_id: item.orderId ?? null,
          medication_id: item.medicationId ?? null,
          medication_label: item.medicationLabel,
          decision: item.decision,
          discrepancy: item.discrepancy,
          note: item.note,
        })),
      );
    throwIf(insError, "Could not save the reconciliation decisions.");
    await this.client
      .from("medication_reconciliations")
      .update({ updated_at: new Date().toISOString() })
      .eq("id", recon.id)
      .eq("agency_id", session.agencyId);
    return this.reconciliationView(recon);
  }

  async signOffReconciliation(
    reconciliationId: string,
    input: { note: string; signatureName?: string },
  ): Promise<MedicationReconciliationView> {
    const { session, recon } = await this.reconciliationOrThrow(reconciliationId);
    if (!canSignReconciliation(session.roleKey)) {
      throw new Error("A nurse or Program Manager signs off a reconciliation.");
    }
    if (recon.status !== "in_progress") {
      throw new Error("This reconciliation is already signed off.");
    }
    const trimmed = input.note.trim();
    if (!trimmed) throw new Error("Add a sign-off note.");
    const { data: itemRows, error: itemError } = await this.client
      .from("medication_reconciliation_items")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("reconciliation_id", recon.id);
    throwIf(itemError, "Could not load reconciliation items.");
    if (((itemRows ?? []) as unknown[]).length === 0) {
      throw new Error("Record the medication decisions before signing off.");
    }
    const now = new Date().toISOString();
    const { data, error } = await this.client
      .from("medication_reconciliations")
      .update({
        status: "completed",
        signed_off_by: session.userId,
        signed_off_by_name: input.signatureName?.trim() || session.fullName,
        signed_off_at: now,
        sign_off_note: trimmed,
      })
      .eq("id", recon.id)
      .eq("agency_id", session.agencyId)
      .select("*")
      .single();
    throwIf(error, "Could not sign off the reconciliation.");
    const completed = mapMedicationReconciliation(data as Record<string, unknown>);
    await this.audit(
      session,
      "medication.reconciliation_signed",
      `${completed.signedOffByName} signed off a medication reconciliation`,
      "medication_reconciliation",
      completed.id,
    );
    return this.reconciliationView(completed);
  }

  /**
   * Opening the bell queues the same gaps the unattended sweep writes.
   * A failure leaves the existing notices readable.
   */
  /** Returns the ids of sites this pass verified clear of overdue
   * unmarked doses (Wave 7M bell retirement); unloaded sites are absent. */
  private async sweepOperatingReminders(session: SessionUser): Promise<Set<string>> {
    const medClearSiteIds = new Set<string>();
    // Until the first-sign-in password change completes, the notice and
    // rules RPCs refuse this session by design (private.has_agency is
    // false), so the sweep would only log 4xx noise. It runs again on the
    // first bell open after the change.
    if (session.mustChangePassword) return medClearSiteIds;
    try {
      const rules = await this.operatingRulesOnScreen(session);
      const { data: siteRows, error: siteError } = await this.client
        .from("sites")
        .select("id, name")
        .eq("agency_id", session.agencyId);
      if (siteError || !siteRows) return medClearSiteIds;
      const { data: membershipRows } = await this.client
        .from("memberships")
        .select("user_id, role_key, role, site_id, expires_on")
        .eq("agency_id", session.agencyId);
      const clock = dueItemClock();
      const today = clock.doseDate;
      const memberships = (membershipRows ?? []).map((membership) => ({
        userId: String(membership.user_id),
        role: String(membership.role_key ?? membership.role ?? ""),
        siteId: membership.site_id ? String(membership.site_id) : null,
        expiresOn: membership.expires_on ? String(membership.expires_on).slice(0, 10) : null,
      }));
      const now = clock.now;
      const sites = [];
      for (const site of siteRows) {
        const siteId = String(site.id);
        if (!canAccessSite(session, siteId)) continue;
        try {
          const due = await this.getSiteDueItems(siteId);
          if (!siteHasOverdueMedDose(due.items)) medClearSiteIds.add(siteId);
          sites.push({
            id: siteId,
            name: String(site.name),
            items: due.items,
            medRecipients: reminderRecipientIds(memberships, siteId, ["dsp", "house_manager", "administrator", "nurse"], today),
            noteManagers: reminderRecipientIds(memberships, siteId, ["house_manager", "administrator"], today),
          });
        } catch {
          continue;
        }
      }
      const { data: events } = await this.client
        .from("audit_events")
        .select("action, target_id, actor_id, created_at")
        .eq("agency_id", session.agencyId)
        .in("action", ["medication.prn", "medication.prn_followup", "medication.prn_effectiveness"])
        .order("created_at", { ascending: false })
        .limit(500);
      const mapped = (events ?? []).map((event) => ({
        action: String(event.action),
        targetId: event.target_id ? String(event.target_id) : null,
        actorId: event.actor_id ? String(event.actor_id) : null,
        createdAt: String(event.created_at),
      }));
      const latestGiven = new Map<string, { createdAt: string; actorId: string | null }>();
      for (const event of mapped) {
        if (!event.targetId || (event.action !== "medication.prn" && event.action !== "medication.prn_followup")) continue;
        const prev = latestGiven.get(event.targetId);
        if (!prev || event.createdAt > prev.createdAt) {
          latestGiven.set(event.targetId, { createdAt: event.createdAt, actorId: event.actorId });
        }
      }
      const openIds = [...latestGiven.keys()];
      const { data: medRows } = openIds.length
        ? await this.client.from("medications").select("id, name, individual_id").in("id", openIds)
        : { data: [] };
      const individualIds = [...new Set((medRows ?? []).map((row) => String(row.individual_id)))];
      const { data: people } = individualIds.length
        ? await this.client.from("individuals").select("id, site_id, status").in("id", individualIds)
        : { data: [] };
      // T533: no PRN follow-up is chased for a discharged person (their
      // MAR is closed, so it could never be recorded).
      const dischargedPeople = new Set((people ?? [])
        .filter((row) => (row as { status?: string | null }).status === "discharged")
        .map((row) => String(row.id)));
      const siteByPerson = new Map((people ?? []).map((row) => [String(row.id), row.site_id ? String(row.site_id) : null]));
      const medById = new Map((medRows ?? []).map((row) => [String(row.id), row]));
      const reminderNotices = operatingReminderNotices({
        now,
        noteDay: clock.noteDay,
        prnReminderRepeatMinutes: rules.prnReminderRepeatMinutes,
        prnFollowupMinutes: rules.prnFollowupMinutes,
        sites,
        prnFollowups: [...latestGiven].flatMap(([medicationId, given]) => {
          const med = medById.get(medicationId);
          if (!med || dischargedPeople.has(String(med.individual_id))) return [];
          const homeId = siteByPerson.get(String(med.individual_id)) ?? null;
          return [{
            medicationId,
            medName: String(med.name),
            createdAt: given.createdAt,
            stillOpen: prnFollowupStillOpen(mapped, medicationId, given.createdAt),
            actorId: given.actorId,
            homeRecipients: homeId
              ? reminderRecipientIds(memberships, homeId, ["house_manager", "administrator", "nurse"], today)
              : [],
          }];
        }),
      });
      for (const notice of reminderNotices) {
        if (!notice.userId) continue;
        await this.queueOperatingNotice(session, {
          agencyId: session.agencyId,
          userId: notice.userId,
          roleKey: null,
          type: notice.type,
          title: notice.title,
          body: notice.body,
          deepLink: notice.deepLink,
          entityId: notice.entityId,
          dedupeKey: notice.dedupeKey,
        });
      }
      const unmarkedRefreshes = unmarkedDoseRefreshes(reminderNotices);
      if (unmarkedRefreshes.length && !session.mustChangePassword) {
        await this.client.rpc("rearm_unmarked_dose_notices", {
          p_agency_id: session.agencyId,
          p_notices: unmarkedRefreshes,
          p_repeat_minutes: rules.unrecordedReminderMinutes,
        });
      }
      const prnKeys = prnNoticeKeys(reminderNotices);
      if (prnKeys.length && !session.mustChangePassword) {
        await this.client.rpc("rearm_prn_repeat_notices", {
          p_agency_id: session.agencyId,
          p_dedupe_keys: prnKeys,
          p_repeat_minutes: rules.prnReminderRepeatMinutes,
        });
      }
      const loadedSiteIds = sites.map((site) => site.id);
      const liveIds = sites.flatMap((site) =>
        site.items.filter((item) => item.kind === "shift_note").map((item) => item.id),
      );
      if (loadedSiteIds.length && canRetireStaleMissingNoteNotices(session)) {
        const { data: loadedPeople } = await this.client
          .from("individuals")
          .select("id")
          .eq("agency_id", session.agencyId)
          .in("site_id", loadedSiteIds);
        await this.client.rpc("retire_stale_missing_note_notices", {
          p_agency_id: session.agencyId,
          p_service_date: clock.serviceDate,
          p_individual_ids: (loadedPeople ?? []).map((row) => String(row.id)),
          p_live_ids: liveIds,
        });
      }
    } catch {
      // The bell still opens if a reminder cannot be queued.
    }
    return medClearSiteIds;
  }

  /**
   * Best-effort notice. A missing database function must not undo the action.
   * Calls the notice ACL would refuse are skipped client-side (see
   * operatingNoticeGate): the RPC's P0001 only ever surfaced as console
   * noise, and a skipped call delivers exactly what the refused call did —
   * nothing.
   */
  private async queueOperatingNotice(
    session: SessionUser,
    input: {
      agencyId: string;
      userId: string | null;
      roleKey: string | null;
      type: string;
      title: string;
      body: string;
      deepLink: string;
      entityId: string;
      dedupeKey: string;
    },
  ) {
    if (operatingNoticeBlockReason(session, input)) return;
    const { error } = await this.client.rpc("queue_operating_notice", {
      p_agency_id: input.agencyId,
      p_user_id: input.userId,
      p_role_key: input.roleKey,
      p_type: input.type,
      p_title: input.title,
      p_body: input.body,
      p_deep_link: input.deepLink,
      p_entity_id: input.entityId,
      p_dedupe_key: input.dedupeKey,
    });
    void error;
  }
  // ===== LIFEPATH-P7 HOSTED (mileage tracking) =====
  // LIFEPATH-P7 (mileage): vehicle mileage log (HostedApi, Supabase).

  private async p7lib(): Promise<typeof import("./mileage")> {
    return await import("./mileage");
  }

  private requireMileageAccess(session: SessionUser) {
    this.requirePermission(session, "mileage.manage");
  }

  private mapMileageTrip(row: Record<string, unknown>): import("./types").MileageTrip {
    // Backfilled trips are flagged via a "[backfill]" marker on the stored
    // reason (no schema change); the mapper strips it back into `backfilled`.
    const rawReason = (row.reason as string) ?? "";
    return {
      id: row.id as string,
      agencyId: row.agency_id as string,
      siteId: row.site_id as string,
      tripDate: String(row.trip_date).slice(0, 10),
      odometerStart: Number(row.odometer_start),
      odometerEnd: Number(row.odometer_end),
      miles: Number(row.miles),
      riderIds: (row.rider_ids as string[]) ?? [],
      reason: stripBackfillMarker(rawReason),
      backfilled: hasBackfillMarker(rawReason),
      driverName: (row.driver_name as string) ?? "",
      signatureName: (row.signature_name as string) ?? "",
      createdBy: (row.created_by as string) ?? "",
      createdAt: row.created_at as string,
    };
  }

  private async fetchMileageTrip(session: SessionUser, tripId: string) {
    const { data, error } = await this.client
      .from("mileage_trips")
      .select("*")
      .eq("id", tripId)
      .maybeSingle();
    throwIf(error, "Could not load the mileage trip.");
    if (!data || (data as Record<string, unknown>).agency_id !== session.agencyId) {
      throw new Error("Mileage trip not found.");
    }
    return data as Record<string, unknown>;
  }

  private async assertSiteInAgency(session: SessionUser, siteId: string) {
    const { data, error } = await this.client
      .from("sites")
      .select("id")
      .eq("id", siteId)
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(error, "Could not verify the home.");
    if (!data) throw new Error("Home not found.");
  }

  private async assertRidersInSite(session: SessionUser, siteId: string, riderIds: string[]) {
    const { data, error } = await this.client
      .from("individuals")
      .select("id")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId);
    throwIf(error, "Could not verify the riders.");
    const ids = new Set((data ?? []).map((row) => (row as Record<string, unknown>).id as string));
    for (const riderId of riderIds) {
      if (!ids.has(riderId)) throw new Error("A rider is not part of this home.");
    }
  }

  private async validatedTripInput(
    input:
      | import("./types").AddMileageTripInput
      | import("./types").UpdateMileageTripInput,
    existing?: import("./types").MileageTrip,
  ) {
    const { validateTripInput, computeTripMiles } = await this.p7lib();
    const merged = {
      tripDate: input.tripDate ?? existing?.tripDate ?? "",
      odometerStart: input.odometerStart ?? existing?.odometerStart ?? NaN,
      odometerEnd: input.odometerEnd ?? existing?.odometerEnd ?? NaN,
      riderIds: input.riderIds ?? existing?.riderIds ?? [],
      reason: input.reason ?? existing?.reason ?? "",
      driverName: input.driverName ?? existing?.driverName ?? "",
    };
    const errors = validateTripInput(merged);
    if (errors.length > 0) throw new Error(errors[0].message);
    return { ...merged, miles: computeTripMiles(merged.odometerStart, merged.odometerEnd) };
  }

  async listMileageTrips(
    siteId: string,
    month: string,
  ): Promise<import("./types").MileageTripView[]> {
    const { compareMileageTrips, splitMilesAmongRiders, nextMonthStart } =
      await this.p7lib();
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    await this.assertSiteInAgency(session, siteId);
    const { data, error } = await this.client
      .from("mileage_trips")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .gte("trip_date", `${month}-01`)
      .lt("trip_date", nextMonthStart(month))
      .order("trip_date", { ascending: true })
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load the mileage log.");
    return (data ?? [])
      .map((row) => this.mapMileageTrip(row as Record<string, unknown>))
      .sort(compareMileageTrips)
      .map((trip) => ({
        ...trip,
        riderShares: [...splitMilesAmongRiders(trip.miles, trip.riderIds)].map(
          ([individualId, miles]) => ({ individualId, miles }),
        ),
      }));
  }

  async getMileageMonthlySummary(
    siteId: string,
    month: string,
    individualIds: string[],
  ): Promise<import("./mileage").MileageMonthlySummary> {
    const { summarizeMonthlyMileage } = await this.p7lib();
    const trips = await this.listMileageTrips(siteId, month);
    return summarizeMonthlyMileage(trips, individualIds);
  }

  /** All trips for one home, oldest first, for continuity checks and yearly rollups. */
  private async siteMileageTripsOrdered(session: SessionUser, siteId: string) {
    const { compareMileageTrips } = await this.p7lib();
    await this.assertSiteInAgency(session, siteId);
    const { data, error } = await this.client
      .from("mileage_trips")
      .select("id,trip_date,created_at,odometer_start,odometer_end,miles")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId);
    throwIf(error, "Could not load the mileage log.");
    return (data ?? [])
      .map((row) => this.mapMileageTrip(row as Record<string, unknown>))
      .sort(compareMileageTrips);
  }

  async getLastMileageOdometerEnd(siteId: string): Promise<number | null> {
    const { getLastOdometerEnd } = await this.p7lib();
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    return getLastOdometerEnd(
      await this.siteMileageTripsOrdered(session, siteId),
    );
  }

  async getPreviousMileageOdometerEnd(
    siteId: string,
    tripId: string,
  ): Promise<number | null> {
    const { getPreviousOdometerEnd } = await this.p7lib();
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    return getPreviousOdometerEnd(
      await this.siteMileageTripsOrdered(session, siteId),
      tripId,
    );
  }

  async getMileageYearlySummary(
    siteId: string,
    year: number,
    individualIds: string[],
  ): Promise<import("./mileage").MileageYearlySummary> {
    const { summarizeYearlyMileage, assertCanViewMileageYearlySummary } = await this.p7lib();
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    assertCanViewMileageYearlySummary(session);
    await this.assertSiteInAgency(session, siteId);
    const { data, error } = await this.client
      .from("mileage_trips")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .gte("trip_date", `${year}-01-01`)
      .lt("trip_date", `${year + 1}-01-01`);
    throwIf(error, "Could not load the yearly mileage summary.");
    const trips = (data ?? []).map((row) =>
      this.mapMileageTrip(row as Record<string, unknown>),
    );
    return summarizeYearlyMileage(trips, individualIds, year);
  }

  async getMileageYearlySummaryAllSites(
    year: number,
    sites: Array<{ siteId: string; siteName: string; individualIds: string[] }>,
  ): Promise<import("./mileage").MileageAgencyYearlySummary> {
    const { summarizeAgencyYearlyMileage, assertCanViewMileageYearlySummary } =
      await this.p7lib();
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    assertCanViewMileageYearlySummary(session);
    for (const site of sites) {
      await this.assertSiteInAgency(session, site.siteId);
    }
    const { data, error } = await this.client
      .from("mileage_trips")
      .select("*")
      .eq("agency_id", session.agencyId)
      .gte("trip_date", `${year}-01-01`)
      .lt("trip_date", `${year + 1}-01-01`);
    throwIf(error, "Could not load the agency-wide yearly mileage summary.");
    const trips = (data ?? []).map((row) =>
      this.mapMileageTrip(row as Record<string, unknown>),
    );
    const tripsBySite = new Map<string, import("./types").MileageTrip[]>();
    for (const site of sites) {
      tripsBySite.set(
        site.siteId,
        trips.filter((trip) => trip.siteId === site.siteId),
      );
    }
    return summarizeAgencyYearlyMileage(tripsBySite, sites, year);
  }

  // ===== SITE DETAIL API (program-site detail view, read-focused) =====
  /**
   * QA audit history for one program site, newest first. Read-only; the
   * audit workflow itself lives elsewhere. RLS on qa_audits already scopes
   * rows to the caller's agency; we additionally enforce site access and
   * the audit.read permission here.
   */
  async listQaAuditHistory(siteId: string): Promise<QaAuditSummary[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "audit.read");
    if (!canAccessSite(session, siteId)) return [];
    await this.assertSiteInAgency(session, siteId);
    const { data, error } = await this.client
      .from("qa_audits")
      .select("id, year, quarter, status, auditor_name, signed_at, created_at, score")
      .eq("agency_id", session.agencyId)
      .eq("site_id", siteId)
      .order("year", { ascending: false })
      .order("quarter", { ascending: false });
    throwIf(error, "Could not load QA audit history.");
    return (data ?? []).map((row) => {
      const r = row as Record<string, unknown>;
      return {
        id: String(r.id),
        year: Number(r.year),
        quarter: Number(r.quarter),
        status: (r.status === "finalized" || r.status === "in_progress" ? r.status : "draft") as QaAuditSummary["status"],
        auditorName: String(r.auditor_name ?? ""),
        signedAt: (r.signed_at as string | null) ?? null,
        createdAt: String(r.created_at ?? ""),
        scoreJson: (r.score as unknown) ?? null,
      };
    });
  }

  /** The log is one unbroken chain: a trip's start must continue the previous end. */
  private async assertOdometerContinuity(
    session: SessionUser,
    siteId: string,
    odometerStart: number,
    excludeTripId?: string,
  ) {
    const {
      validateOdometerContinuity,
      getLastOdometerEnd,
      getPreviousOdometerEnd,
    } = await this.p7lib();
    const trips = await this.siteMileageTripsOrdered(session, siteId);
    const expected =
      excludeTripId === undefined
        ? getLastOdometerEnd(trips)
        : getPreviousOdometerEnd(trips, excludeTripId);
    const problem = validateOdometerContinuity(odometerStart, expected);
    if (problem) throw new Error(problem);
  }

  /**
   * Resolve the backfill request on a trip write: only administrators and
   * house managers may bypass continuity.
   * Returns whether this write is a backfill.
   */
  private async resolveBackfill(
    session: SessionUser,
    backfill: boolean | undefined,
  ): Promise<boolean> {
    if (backfill !== true) return false;
    const { assertCanBackfillMileage } = await this.p7lib();
    assertCanBackfillMileage(session);
    return true;
  }

  async addMileageTrip(
    input: import("./types").AddMileageTripInput,
  ): Promise<import("./types").MileageTrip> {
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    await this.assertSiteInAgency(session, input.siteId);
    await this.assertRidersInSite(session, input.siteId, input.riderIds);
    const valid = await this.validatedTripInput(input);
    const backfill = await this.resolveBackfill(session, input.backfill);
    if (!backfill) {
      await this.assertOdometerContinuity(session, input.siteId, valid.odometerStart);
    }
    const storedReason = backfill
      ? withBackfillMarker(valid.reason.trim())
      : valid.reason.trim();
    const { data, error } = await this.client
      .from("mileage_trips")
      .insert({
        agency_id: session.agencyId,
        site_id: input.siteId,
        trip_date: valid.tripDate,
        odometer_start: valid.odometerStart,
        odometer_end: valid.odometerEnd,
        miles: valid.miles,
        rider_ids: [...new Set(valid.riderIds)],
        reason: storedReason,
        driver_name: valid.driverName.trim(),
        signature_name: input.signatureName.trim(),
        created_by: session.userId,
      })
      .select("*")
      .single();
    throwIf(error, "Could not save the mileage trip.");
    const trip = this.mapMileageTrip(data as Record<string, unknown>);
    await this.audit(
      session,
      "mileage.trip_added",
      `${session.fullName} logged a ${trip.miles}-mile trip on ${trip.tripDate}${backfill ? " [backfilled]" : ""}`,
      "mileage_trip",
      trip.id,
    );
    return trip;
  }

  async updateMileageTrip(
    tripId: string,
    patch: import("./types").UpdateMileageTripInput,
  ): Promise<import("./types").MileageTrip> {
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    const row = await this.fetchMileageTrip(session, tripId);
    const existing = this.mapMileageTrip(row);
    const nextRiders = patch.riderIds ?? existing.riderIds;
    await this.assertRidersInSite(session, existing.siteId, nextRiders);
    const valid = await this.validatedTripInput(patch, existing);
    const backfill = (await this.resolveBackfill(session, patch.backfill)) || existing.backfilled;
    // A trip already marked backfilled stays exempt from the chain: it was
    // knowingly logged out of sequence by an authorized backfiller, so later
    // edits (reason, driver, …) must not be forced back into continuity.
    if (!backfill) {
      await this.assertOdometerContinuity(
        session,
        existing.siteId,
        valid.odometerStart,
        existing.id,
      );
    }
    const storedReason = backfill
      ? withBackfillMarker(valid.reason.trim())
      : stripBackfillMarker(valid.reason.trim());
    const { data, error } = await this.client
      .from("mileage_trips")
      .update({
        trip_date: valid.tripDate,
        odometer_start: valid.odometerStart,
        odometer_end: valid.odometerEnd,
        miles: valid.miles,
        rider_ids: [...new Set(valid.riderIds)],
        reason: storedReason,
        driver_name: valid.driverName.trim(),
        signature_name: (patch.signatureName ?? existing.signatureName).trim(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", tripId)
      .select("*")
      .single();
    throwIf(error, "Could not update the mileage trip.");
    const trip = this.mapMileageTrip(data as Record<string, unknown>);
    await this.audit(
      session,
      "mileage.trip_updated",
      `${session.fullName} updated the ${trip.tripDate} mileage trip (${trip.miles} miles)`,
      "mileage_trip",
      trip.id,
    );
    return trip;
  }

  async deleteMileageTrip(tripId: string): Promise<void> {
    const session = await this.requireSession();
    this.requireMileageAccess(session);
    const row = await this.fetchMileageTrip(session, tripId);
    const trip = this.mapMileageTrip(row);
    const { error } = await this.client.from("mileage_trips").delete().eq("id", tripId);
    throwIf(error, "Could not delete the mileage trip.");
    await this.audit(
      session,
      "mileage.trip_deleted",
      `${session.fullName} removed the ${trip.tripDate} mileage trip (${trip.miles} miles)`,
      "mileage_trip",
      trip.id,
    );
  }

  // ===== E-SIGNATURES (hosted) =====

  /**
   * Document lock for hosted writes: a document is locked once ANY signature
   * event exists for it. Racy by nature (two concurrent writers) — the
   * authoritative gate is the sibling-owned RLS/trigger layer; this gives the
   * same user-facing error before we send the write.
   */
  private async assertDocumentUnlocked(
    session: SessionUser,
    documentType: SignableDocumentType,
    documentId: string,
  ): Promise<void> {
    const events = await this.getSignatureEvents(documentType, documentId);
    // Per-line training initials (`line:<requirementId>:v<n>`) never lock the
    // sheet — only whole-document signature events do.
    const locking = events.filter((event) => !event.fieldName.startsWith("line:"));
    if (locking.length > 0) {
      const first = [...locking].sort((a, b) =>
        a.signedAt.localeCompare(b.signedAt),
      )[0];
      throw new Error(
        `Document is locked — signed on ${formatSignatureDate(first.signedAt)}. Request a correction to amend.`,
      );
    }
  }

  async getMySignature(): Promise<AdoptedSignature | null> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("user_signatures")
      .select(
        "signature_path, initials_path, adopted_at, consent_at, consent_text_version",
      )
      .eq("user_id", session.userId)
      .maybeSingle();
    throwIf(error, "Could not load your signature.");
    if (!data) return null;
    const row = data as Record<string, unknown>;
    return {
      signaturePath: row.signature_path as string,
      initialsPath: row.initials_path as string,
      adoptedAt: row.adopted_at as string,
      consentAt: row.consent_at as string,
      consentTextVersion: row.consent_text_version as string,
    };
  }

  async adoptSignature(input: AdoptSignatureInput): Promise<AdoptedSignature> {
    const session = await this.requireSession();
    if (!input.consentGiven) {
      throw new Error(
        "You must consent to electronic records and signatures before adopting.",
      );
    }
    if (!input.consentTextVersion?.trim()) {
      throw new Error("A consent text version is required.");
    }
    assertAdoptableSignature("Signature", input.signatureDataUrl);
    assertAdoptableSignature("Initials", input.initialsDataUrl);
    // Upload the PNG bytes first; the service reads user_signatures from the
    // session JWT.
    const uploads: Array<[dataUrl: string, path: string]> = [
      [input.signatureDataUrl, `${session.userId}/signature.png`],
      [input.initialsDataUrl, `${session.userId}/initials.png`],
    ];
    for (const [dataUrl, path] of uploads) {
      const { error } = await this.client.storage
        .from("user-signatures")
        .upload(path, dataUrlToBlob(dataUrl), {
          upsert: true,
          contentType: "image/png",
        });
      throwIf(error, "Could not save your signature images.");
    }
    const now = new Date().toISOString();
    const consentTextVersion = input.consentTextVersion.trim();
    const { error: upsertError } = await this.client
      .from("user_signatures")
      .upsert(
        {
          user_id: session.userId,
          signature_path: `${session.userId}/signature.png`,
          initials_path: `${session.userId}/initials.png`,
          adopted_at: now,
          consent_at: now,
          consent_text_version: consentTextVersion,
        },
        { onConflict: "user_id" },
      );
    throwIf(upsertError, "Could not save your signature.");
    await this.audit(
      session,
      "signature.adopted",
      `${session.fullName} adopted an electronic signature (consent ${consentTextVersion})`,
      "user_signature",
      session.userId,
    );
    return {
      signaturePath: `${session.userId}/signature.png`,
      initialsPath: `${session.userId}/initials.png`,
      adoptedAt: now,
      consentAt: now,
      consentTextVersion,
    };
  }

  async applySignature(
    input: ApplySignatureInput,
  ): Promise<ApplySignatureResult> {
    const session = await this.requireSession();
    // The edge function re-validates everything against the session JWT; this
    // just rejects malformed input early.
    if (
      !input ||
      typeof input.documentType !== "string" ||
      !input.documentType.trim() ||
      typeof input.documentId !== "string" ||
      !input.documentId.trim() ||
      typeof input.fieldName !== "string" ||
      !input.fieldName.trim() ||
      (input.kind !== "signature" && input.kind !== "initials") ||
      !input.documentPayload ||
      typeof input.documentPayload !== "object" ||
      Array.isArray(input.documentPayload)
    ) {
      throw new Error("A valid signature request is required.");
    }
    // The edge-function contract is snake_case (see
    // supabase/functions/apply-signature/index.ts). 4xx bodies carry
    // {error, code}; code "reauth_required" opens the password sheet.
    const result = await invokeEdgeFunction<{
      event_id?: string;
      signed_at?: string;
      document_hash?: string;
    }>(this.client, "apply-signature", {
      document_type: input.documentType.trim(),
      document_id: input.documentId.trim(),
      field_name: input.fieldName.trim(),
      signature_kind: input.kind,
      document_payload: input.documentPayload,
      agency_id: session.agencyId,
      device_id: getDeviceId(),
    });
    if (!result.event_id || !result.signed_at || !result.document_hash) {
      throw new Error("The signature service returned an unexpected response.");
    }
    return {
      eventId: result.event_id,
      signedAt: result.signed_at,
      documentHash: result.document_hash,
    };
  }

  /**
   * 13 CSR 65-3.050 second identification component (hosted): the password is
   * verified inside the apply-signature edge function against the Auth API —
   * never trusted from a client-side claim, never stored. A success covers
   * REAUTH_WINDOW_MS of signing; 401 means the password was wrong, 429 means
   * the attempt budget is spent for now.
   */
  async verifySigningPassword(password: string): Promise<{ reauthAt: string }> {
    await this.requireSession();
    const result = await invokeEdgeFunction<{ reauth_at?: string }>(
      this.client,
      "apply-signature",
      { action: "reauth", password, device_id: getDeviceId() },
    );
    if (!result.reauth_at) {
      throw new Error("The signature service returned an unexpected response.");
    }
    return { reauthAt: result.reauth_at };
  }

  /**
   * Asks apply-signature to stamp signoff version 0, which never exists
   * (versions start at 1). The function runs every identity check first
   * (adoption, password re-entry, line ownership), so those refusals surface
   * here as they would on a real stamp, and then always stops at no_signoff or
   * stale_version, before any write. Those two codes therefore mean "ready".
   * Static pins in trainingLineSigning.test.ts keep that check order in place.
   */
  async checkTrainingLineSignable(input: {
    staffUserId: string;
    siteId: string;
    requirementId: string;
  }): Promise<void> {
    const session = await this.requireSession();
    let result: { event_id?: string };
    try {
      result = await invokeEdgeFunction<{ event_id?: string }>(
        this.client,
        "apply-signature",
        {
          document_type: "training_checklist",
          document_id: trainingChecklistDocId(input.staffUserId, input.siteId),
          field_name: trainingLineFieldName(input.requirementId, 0),
          signature_kind: "initials",
          document_payload: { readiness_check: true },
          agency_id: session.agencyId,
          device_id: getDeviceId(),
        },
      );
    } catch (err) {
      if (
        err instanceof EdgeFunctionError &&
        (err.code === "no_signoff" || err.code === "stale_version")
      ) {
        return;
      }
      throw err;
    }
    throw new Error(
      `The signature service returned an unexpected response${result.event_id ? ` (event ${result.event_id})` : ""}.`,
    );
  }

  /**
   * 13 CSR 65-3.050: report a client-observed audit event (login, logout, or
   * a signed-document view). The edge function records it with the
   * server-observed IP; failures are swallowed so audit logging can never
   * break the login/logout/view it is observing.
   */
  async logSignatureAudit(input: LogSignatureAuditInput): Promise<void> {
    try {
      await this.requireSession();
      await invokeEdgeFunction<{ ok?: boolean }>(this.client, "apply-signature", {
        action: "log",
        log_action: input.action,
        document_type: input.documentType ?? null,
        document_id: input.documentId ?? null,
        field_name: input.fieldName ?? null,
        device_id: getDeviceId(),
        details: input.details ?? null,
      });
    } catch {
      // Audit logging must never break the action it observes.
    }
  }

  async getSignatureAuditLog(input?: {
    documentType?: SignableDocumentType;
    documentId?: string;
  }): Promise<SignatureAuditRecord[]> {
    const session = await this.requireSession();
    let query = this.client
      .from("signature_audit_log")
      .select("*")
      .eq("user_id", session.userId)
      .order("created_at", { ascending: true });
    if (input?.documentType) query = query.eq("document_type", input.documentType);
    if (input?.documentId) query = query.eq("document_id", input.documentId);
    const { data, error } = await query;
    throwIf(error, "Could not load the signature audit log.");
    return (data ?? []).map((row) => ({
      id: String(row.id),
      userId: String(row.user_id),
      agencyId: String(row.agency_id ?? ""),
      action: String(row.action),
      documentType: (row.document_type as string | null) ?? null,
      documentId: (row.document_id as string | null) ?? null,
      fieldName: (row.field_name as string | null) ?? null,
      createdAt: String(row.created_at),
      deviceId: (row.device_id as string | null) ?? null,
      ipAddress: (row.ip_address as string | null) ?? null,
      userAgent: (row.user_agent as string | null) ?? null,
      details: (row.details as Record<string, unknown> | null) ?? null,
    }));
  }

  async getSignatureEvents(
    documentType: SignableDocumentType,
    documentId: string,
  ): Promise<SignatureEvent[]> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("signature_events")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("document_type", documentType)
      .eq("document_id", documentId)
      .order("signed_at", { ascending: true });
    throwIf(error, "Could not load signature events.");
    const rows = (data ?? []) as Record<string, unknown>[];
    // Resolve signer display names in one batch (signature_events stores only
    // the signer_user_id by design).
    const signerIds = [
      ...new Set(
        rows.map((r) => r.signer_user_id as string).filter(Boolean),
      ),
    ];
    const names = new Map<string, string>();
    if (signerIds.length > 0) {
      const { data: profiles } = await this.client
        .from("profiles")
        .select("id, full_name")
        .in("id", signerIds);
      for (const p of (profiles ?? []) as Array<{
        id: string;
        full_name: string;
      }>) {
        names.set(p.id, p.full_name);
      }
    }
    return rows.map((row) =>
      this.mapSignatureEvent(
        row,
        names.get(row.signer_user_id as string) ?? "Unknown signer",
      ),
    );
  }

  private mapSignatureEvent(
    row: Record<string, unknown>,
    signerName: string,
  ): SignatureEvent {
    return {
      id: row.id as string,
      agencyId: (row.agency_id as string) ?? "",
      userId: row.signer_user_id as string,
      signerName,
      documentType: row.document_type as SignableDocumentType,
      documentId: row.document_id as string,
      fieldName: row.field_name as string,
      kind: (row.kind as "signature" | "initials") ?? "signature",
      documentHash: row.document_hash as string,
      signedAt: row.signed_at as string,
    };
  }

  async getSignatureImageUrl(path: string): Promise<string> {
    await this.requireSession();
    // Download the object and return a PNG data URL, exactly like LocalApi.
    // A storage signed URL is NOT interchangeable here: the shift-note save
    // path validates the adopted signature with assertAdoptableSignature,
    // which only accepts PNG data URLs, so handing back a signed URL made
    // every hosted shift-note save throw "Signature must be a PNG image."
    // (simulation batch 9, Finding 1). Display callers use the value as an
    // <img> src, which a data URL serves equally well. Failure contract
    // matches LocalApi: throw.
    const { data, error } = await this.client.storage
      .from("user-signatures")
      .download(path);
    throwIf(error, "Could not load the signature image.");
    if (!data || data.size === 0) throw new Error("Could not load the signature image.");
    return blobToDataUrl(data);
  }

  async getSignatureSettings(): Promise<SignatureSettings> {
    const session = await this.requireSession();
    const { data, error } = await this.reference.read(session.agencyId, "signatureSettings", () => this.client
      .from("agency_signature_settings")
      .select("allow_draw, allow_type, allow_upload")
      .eq("agency_id", session.agencyId)
      .maybeSingle());
    throwIf(error, "Could not load signature settings.");
    const row = data as Record<string, unknown> | null;
    if (!row) return { allowDraw: true, allowType: true, allowUpload: true };
    return {
      allowDraw: Boolean(row.allow_draw),
      allowType: Boolean(row.allow_type),
      allowUpload: Boolean(row.allow_upload),
    };
  }

  async updateSignatureSettings(
    input: SignatureSettings,
  ): Promise<SignatureSettings> {
    const session = await this.requireSession();
    if (
      session.roleKey !== "administrator" &&
      session.role !== "administrator"
    ) {
      throw new Error("Only an administrator can change signature settings.");
    }
    const next: SignatureSettings = {
      allowDraw: Boolean(input.allowDraw),
      allowType: Boolean(input.allowType),
      allowUpload: Boolean(input.allowUpload),
    };
    if (!next.allowDraw && !next.allowType && !next.allowUpload) {
      throw new Error("Keep at least one adoption method on.");
    }
    const { error } = await this.changing(["signatureSettings"], this.client.from("agency_signature_settings").upsert(
      {
        agency_id: session.agencyId,
        allow_draw: next.allowDraw,
        allow_type: next.allowType,
        allow_upload: next.allowUpload,
      },
      { onConflict: "agency_id" },
    ));
    throwIf(error, "Could not save signature settings.");
    await this.audit(
      session,
      "signature.settings_updated",
      `${session.fullName} updated the signature adoption methods`,
      "agency",
      session.agencyId,
    );
    return next;
  }

  // ======================================================================
  // RECOGNITION (winners-only)
  // ======================================================================

  private async recognitionNames(ids: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return names;
    const { data } = await this.client
      .from("profiles")
      .select("id, full_name")
      .in("id", unique);
    for (const row of (data ?? []) as Record<string, unknown>[]) {
      names.set(row.id as string, (row.full_name as string) || "Staff member");
    }
    return names;
  }

  private async activeMemberInRole(
    agencyId: string,
    userId: string,
    roleKey: string,
  ): Promise<boolean> {
    const today = centralTodayIso();
    const { data } = await this.client
      .from("memberships")
      .select("user_id")
      .eq("agency_id", agencyId)
      .eq("user_id", userId)
      .eq("role_key", roleKey)
      .or(`expires_on.is.null,expires_on.gte.${today}`)
      .limit(1);
    return (data?.length ?? 0) > 0;
  }

  private canSeeRecognitionFeedback(session: SessionUser): boolean {
    return hasPermission(session, "recognition.manage");
  }

  /**
   * Manager feedback scope: administrators
   * see the whole agency (null); other recognition.manage holders see only
   * pairs at sites they are actively assigned to. Mirrors
   * private.recognition_manager_view in the recognition migration.
   */
  private async recognitionManagerScope(
    session: SessionUser,
  ): Promise<Set<string> | null> {
    if (
      session.roleKey === "administrator"
    ) {
      return null;
    }
    const today = centralTodayIso();
    const { data: m } = await this.client
      .from("memberships")
      .select("site_id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", session.userId)
      .not("site_id", "is", null)
      .or(`expires_on.is.null,expires_on.gte.${today}`);
    const { data: a } = await this.client
      .from("staff_assignments")
      .select("site_id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", session.userId)
      .not("site_id", "is", null)
      .lte("starts_on", today)
      .or(`ends_on.is.null,ends_on.gte.${today}`);
    const sites = new Set<string>();
    for (const r of ((m ?? []) as Record<string, unknown>[]).concat(
      (a ?? []) as Record<string, unknown>[],
    )) {
      if (r.site_id) sites.add(r.site_id as string);
    }
    return sites;
  }

  /** Active site ids (memberships + staff_assignments) for each user. */
  private async sitesOfUsers(
    agencyId: string,
    userIds: string[],
  ): Promise<Map<string, Set<string>>> {
    const map = new Map<string, Set<string>>();
    if (userIds.length === 0) return map;
    const today = centralTodayIso();
    const add = (userId: string, siteId: unknown) => {
      if (!siteId) return;
      let set = map.get(userId);
      if (!set) {
        set = new Set<string>();
        map.set(userId, set);
      }
      set.add(siteId as string);
    };
    const { data: m } = await this.client
      .from("memberships")
      .select("user_id, site_id")
      .eq("agency_id", agencyId)
      .in("user_id", userIds)
      .not("site_id", "is", null)
      .or(`expires_on.is.null,expires_on.gte.${today}`);
    const { data: a } = await this.client
      .from("staff_assignments")
      .select("user_id, site_id")
      .eq("agency_id", agencyId)
      .in("user_id", userIds)
      .not("site_id", "is", null)
      .lte("starts_on", today)
      .or(`ends_on.is.null,ends_on.gte.${today}`);
    for (const r of ((m ?? []) as Record<string, unknown>[]).concat(
      (a ?? []) as Record<string, unknown>[],
    )) {
      add(r.user_id as string, r.site_id);
    }
    return map;
  }

  /** Whether two members share an active site (assigned together). */
  private async shareActiveSite(
    agencyId: string,
    userA: string,
    userB: string,
  ): Promise<boolean> {
    const today = centralTodayIso();
    const { data } = await this.client
      .from("memberships")
      .select("user_id, site_id")
      .eq("agency_id", agencyId)
      .in("user_id", [userA, userB])
      .or(`expires_on.is.null,expires_on.gte.${today}`);
    const rows = (data ?? []) as Record<string, unknown>[];
    const sitesA = new Set(
      rows
        .filter((r) => r.user_id === userA && r.site_id)
        .map((r) => r.site_id as string),
    );
    // Active staff_assignments also count as a shared assignment
    // (mirrors the SQL shared_active_site() helper).
    const { data: asg } = await this.client
      .from("staff_assignments")
      .select("user_id, site_id")
      .eq("agency_id", agencyId)
      .in("user_id", [userA, userB])
      .lte("starts_on", today)
      .or(`ends_on.is.null,ends_on.gte.${today}`);
    for (const r of ((asg ?? []) as Record<string, unknown>[])) {
      if (r.user_id === userA && r.site_id) sitesA.add(r.site_id as string);
    }
    if (sitesA.size === 0) return false;
    const inB = (r: Record<string, unknown>) =>
      r.user_id === userB && r.site_id && sitesA.has(r.site_id as string);
    return (
      rows.some(inB) ||
      ((asg ?? []) as Record<string, unknown>[]).some(inB)
    );
  }

  async submitDspHmRating(input: {
    hmUserId: string;
    rating: number;
  }): Promise<import("../recognition/recognition").DspHmRating> {
    const session = await this.requireSession();
    this.requirePermission(session, "recognition.rate_hm");
    if (session.roleKey !== "dsp") {
      throw new Error(
        "Only direct support professionals rate house managers.",
      );
    }
    if (!isValidRating(input.rating)) {
      throw new Error("Rating must be a whole number from 1 to 5.");
    }
    if (input.hmUserId === session.userId) {
      throw new Error("You cannot rate yourself.");
    }
    const isHm = await this.activeMemberInRole(
      session.agencyId,
      input.hmUserId,
      "house_manager",
    );
    if (!isHm) throw new Error("That house manager was not found.");
    const sharesSite = await this.shareActiveSite(
      session.agencyId,
      session.userId,
      input.hmUserId,
    );
    if (!sharesSite) {
      throw new Error("You can only rate the house manager of your assigned site.");
    }
    // Atomic submission: the submit_dsp_hm_rating RPC upserts the current
    // value, lets the trigger append history, and queues the reviewed HM's
    // notification in ONE transaction — a change can never succeed while its
    // notification fails. The client prechecks above give clear errors; the
    // RPC re-validates authoritatively.
    const { data: rpc, error: rpcError } = await this.client.rpc(
      "submit_dsp_hm_rating",
      { p_hm_id: input.hmUserId, p_rating: input.rating },
    );
    throwIf(rpcError, "Could not save your rating.");
    const result = rpc as { changed: boolean; rating: number } | null;
    const { data: saved, error: readError } = await this.client
      .from("dsp_hm_ratings")
      .select("id, agency_id, dsp_id, hm_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("dsp_id", session.userId)
      .eq("hm_id", input.hmUserId)
      .single();
    throwIf(readError, "Could not save your rating.");
    void result?.changed;
    return mapDspHmRating(saved as Record<string, unknown>);
  }

  async getMyDspHmRating(
    hmUserId: string,
  ): Promise<import("../recognition/recognition").DspHmRating | null> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("dsp_hm_ratings")
      .select("id, agency_id, dsp_id, hm_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("dsp_id", session.userId)
      .eq("hm_id", hmUserId)
      .maybeSingle();
    throwIf(error, "Could not load your rating.");
    return data ? mapDspHmRating(data as Record<string, unknown>) : null;
  }

  async listDspHmRatingsAboutMe(): Promise<
    import("../recognition/recognition").DspHmRatingWithHistory[]
  > {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("dsp_hm_ratings")
      .select("id, agency_id, dsp_id, hm_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("hm_id", session.userId)
      .order("updated_at", { ascending: false });
    throwIf(error, "Could not load ratings about you.");
    const rows = (data ?? []) as Record<string, unknown>[];
    const names = await this.recognitionNames(
      rows.flatMap((r) => [r.dsp_id as string, r.hm_id as string]),
    );
    const history = await this.recognitionHistory(
      "dsp_hm_rating_history",
      "rating_id",
      rows.map((r) => r.id as string),
    );
    return rows.map((r) => ({
      ...mapDspHmRating(r),
      hmName: names.get(r.hm_id as string) ?? "Staff member",
      dspName: names.get(r.dsp_id as string) ?? "Staff member",
      history: history.get(r.id as string) ?? [],
    }));
  }

  async submitHmDspReview(input: {
    dspUserId: string;
    rating: number;
  }): Promise<import("../recognition/recognition").HmDspReview> {
    const session = await this.requireSession();
    this.requirePermission(session, "recognition.review_dsp");
    if (session.roleKey !== "house_manager") {
      throw new Error("Only house managers review DSPs.");
    }
    if (!isValidRating(input.rating)) {
      throw new Error("Rating must be a whole number from 1 to 5.");
    }
    if (input.dspUserId === session.userId) {
      throw new Error("You cannot review yourself.");
    }
    const isDsp = await this.activeMemberInRole(
      session.agencyId,
      input.dspUserId,
      "dsp",
    );
    if (!isDsp) throw new Error("That DSP was not found.");
    const sharesSite = await this.shareActiveSite(
      session.agencyId,
      session.userId,
      input.dspUserId,
    );
    if (!sharesSite) {
      throw new Error("You can only review DSPs at your assigned site.");
    }
    const { data: existing } = await this.client
      .from("hm_dsp_reviews")
      .select("id, agency_id, hm_id, dsp_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("hm_id", session.userId)
      .eq("dsp_id", input.dspUserId)
      .maybeSingle();
    const current = existing as Record<string, unknown> | null;
    if (current && Number(current.rating) === input.rating) {
      return mapHmDspReview(current);
    }
    // Atomic submission: the submit_hm_dsp_review RPC upserts the current
    // value, lets the trigger append history, and queues the reviewed DSP's
    // notification in ONE transaction. The client prechecks above give clear
    // errors; the RPC re-validates authoritatively.
    const { error: rpcError } = await this.client.rpc("submit_hm_dsp_review", {
      p_dsp_id: input.dspUserId,
      p_rating: input.rating,
    });
    throwIf(rpcError, "Could not save your review.");
    const { data: saved, error: readError } = await this.client
      .from("hm_dsp_reviews")
      .select("id, agency_id, hm_id, dsp_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("hm_id", session.userId)
      .eq("dsp_id", input.dspUserId)
      .single();
    throwIf(readError, "Could not save your review.");
    return mapHmDspReview(saved as Record<string, unknown>);
  }

  async getMyHmDspReview(
    dspUserId: string,
  ): Promise<import("../recognition/recognition").HmDspReview | null> {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("hm_dsp_reviews")
      .select("id, agency_id, hm_id, dsp_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("hm_id", session.userId)
      .eq("dsp_id", dspUserId)
      .maybeSingle();
    throwIf(error, "Could not load your review.");
    return data ? mapHmDspReview(data as Record<string, unknown>) : null;
  }

  async listHmDspReviewsAboutMe(): Promise<
    import("../recognition/recognition").HmDspReviewWithHistory[]
  > {
    const session = await this.requireSession();
    const { data, error } = await this.client
      .from("hm_dsp_reviews")
      .select("id, agency_id, hm_id, dsp_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .eq("dsp_id", session.userId)
      .order("updated_at", { ascending: false });
    throwIf(error, "Could not load reviews about you.");
    const rows = (data ?? []) as Record<string, unknown>[];
    const names = await this.recognitionNames(
      rows.flatMap((r) => [r.hm_id as string, r.dsp_id as string]),
    );
    const history = await this.recognitionHistory(
      "hm_dsp_review_history",
      "review_id",
      rows.map((r) => r.id as string),
    );
    return rows.map((r) => ({
      ...mapHmDspReview(r),
      hmName: names.get(r.hm_id as string) ?? "Staff member",
      dspName: names.get(r.dsp_id as string) ?? "Staff member",
      history: history.get(r.id as string) ?? [],
    }));
  }

  private async recognitionHistory(
    table: string,
    parentColumn: string,
    parentIds: string[],
  ): Promise<
    Map<string, import("../recognition/recognition").RatingHistoryEntry[]>
  > {
    const grouped = new Map<
      string,
      import("../recognition/recognition").RatingHistoryEntry[]
    >();
    if (parentIds.length === 0) return grouped;
    const columns =
      `id, agency_id, ${parentColumn}, old_rating, new_rating, changed_by, created_at` as "*";
    const { data, error } = await this.client
      .from(table)
      .select(columns)
      .in(parentColumn, parentIds)
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load change history.");
    const rows = (data ?? []) as Record<string, unknown>[];
    const names = await this.recognitionNames(
      rows.map((r) => r.changed_by as string),
    );
    for (const r of rows) {
      const key = r[parentColumn] as string;
      const list = grouped.get(key) ?? [];
      list.push({
        id: r.id as string,
        oldRating: r.old_rating == null ? null : Number(r.old_rating),
        newRating: Number(r.new_rating),
        changedBy: r.changed_by as string,
        changedByName: names.get(r.changed_by as string) ?? null,
        createdAt: r.created_at as string,
      });
      grouped.set(key, list);
    }
    return grouped;
  }

  async listRecognitionFeedback(): Promise<
    import("../recognition/recognition").RecognitionFeedback
  > {
    const session = await this.requireSession();
    if (!this.canSeeRecognitionFeedback(session)) {
      throw new Error("You do not have permission to do that.");
    }
    const { data: ratings, error: ratingsError } = await this.client
      .from("dsp_hm_ratings")
      .select("id, agency_id, dsp_id, hm_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .order("updated_at", { ascending: false });
    throwIf(ratingsError, "Could not load ratings.");
    const { data: reviews, error: reviewsError } = await this.client
      .from("hm_dsp_reviews")
      .select("id, agency_id, hm_id, dsp_id, rating, updated_at")
      .eq("agency_id", session.agencyId)
      .order("updated_at", { ascending: false });
    throwIf(reviewsError, "Could not load reviews.");
    let ratingRows = (ratings ?? []) as Record<string, unknown>[];
    let reviewRows = (reviews ?? []) as Record<string, unknown>[];
    // "Appropriate managers": administrators see the whole agency; other
    // recognition.manage holders (PM) see only pairs they
    // share an active site with. Mirrors private.recognition_manager_view.
    const scope = await this.recognitionManagerScope(session);
    if (scope) {
      const partyIds = [
        ...new Set([
          ...ratingRows.flatMap((r) => [r.dsp_id as string, r.hm_id as string]),
          ...reviewRows.flatMap((r) => [r.hm_id as string, r.dsp_id as string]),
        ]),
      ];
      const sitesByUser = await this.sitesOfUsers(
        session.agencyId,
        partyIds,
      );
      const visible = (a: string, b: string) => {
        for (const id of [a, b]) {
          for (const s of sitesByUser.get(id) ?? []) {
            if (scope.has(s)) return true;
          }
        }
        return false;
      };
      ratingRows = ratingRows.filter((r) =>
        visible(r.dsp_id as string, r.hm_id as string),
      );
      reviewRows = reviewRows.filter((r) =>
        visible(r.hm_id as string, r.dsp_id as string),
      );
    }
    const names = await this.recognitionNames([
      ...ratingRows.flatMap((r) => [r.dsp_id as string, r.hm_id as string]),
      ...reviewRows.flatMap((r) => [r.hm_id as string, r.dsp_id as string]),
    ]);
    const ratingHistory = await this.recognitionHistory(
      "dsp_hm_rating_history",
      "rating_id",
      ratingRows.map((r) => r.id as string),
    );
    const reviewHistory = await this.recognitionHistory(
      "hm_dsp_review_history",
      "review_id",
      reviewRows.map((r) => r.id as string),
    );
    return {
      dspRatings: ratingRows.map((r) => ({
        ...mapDspHmRating(r),
        hmName: names.get(r.hm_id as string) ?? "Staff member",
        dspName: names.get(r.dsp_id as string) ?? "Staff member",
        history: ratingHistory.get(r.id as string) ?? [],
      })),
      hmReviews: reviewRows.map((r) => ({
        ...mapHmDspReview(r),
        hmName: names.get(r.hm_id as string) ?? "Staff member",
        dspName: names.get(r.dsp_id as string) ?? "Staff member",
        history: reviewHistory.get(r.id as string) ?? [],
      })),
    };
  }

  async listRecognitionPartners(): Promise<
    Array<{ userId: string; fullName: string; roleKey: string }>
  > {
    const session = await this.requireSession();
    const counterpart =
      session.roleKey === "dsp"
        ? "house_manager"
        : session.roleKey === "house_manager"
          ? "dsp"
          : null;
    if (!counterpart) return [];
    const today = centralTodayIso();
    const active = `expires_on.is.null,expires_on.gte.${today}`;
    const asgActive = `ends_on.is.null,ends_on.gte.${today}`;
    const { data: mySites } = await this.client
      .from("memberships")
      .select("site_id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", session.userId)
      .not("site_id", "is", null)
      .or(active);
    const { data: myAsg } = await this.client
      .from("staff_assignments")
      .select("site_id")
      .eq("agency_id", session.agencyId)
      .eq("user_id", session.userId)
      .not("site_id", "is", null)
      .lte("starts_on", today)
      .or(asgActive);
    const siteIds = [
      ...new Set(
        ((((mySites ?? []) as Record<string, unknown>[]).concat(
          (myAsg ?? []) as Record<string, unknown>[],
        ) as Record<string, unknown>[]).map((r) => r.site_id as string)),
      ),
    ];
    if (siteIds.length === 0) return [];
    // Counterparts via active memberships at those sites…
    const { data: partners } = await this.client
      .from("memberships")
      .select("user_id")
      .eq("agency_id", session.agencyId)
      .eq("role_key", counterpart)
      .in("site_id", siteIds)
      .neq("user_id", session.userId)
      .or(active);
    // …plus counterparts whose active staff_assignments place them there.
    const { data: asgPartners } = await this.client
      .from("staff_assignments")
      .select("user_id")
      .eq("agency_id", session.agencyId)
      .in("site_id", siteIds)
      .neq("user_id", session.userId)
      .lte("starts_on", today)
      .or(asgActive);
    const asgIds = [
      ...new Set(
        ((asgPartners ?? []) as Record<string, unknown>[]).map(
          (r) => r.user_id as string,
        ),
      ),
    ];
    let asgCounterparts: string[] = [];
    if (asgIds.length > 0) {
      const { data: roles } = await this.client
        .from("memberships")
        .select("user_id")
        .eq("agency_id", session.agencyId)
        .eq("role_key", counterpart)
        .in("user_id", asgIds)
        .or(active);
      asgCounterparts = ((roles ?? []) as Record<string, unknown>[]).map(
        (r) => r.user_id as string,
      );
    }
    const ids = [
      ...new Set(
        ((partners ?? []) as Record<string, unknown>[])
          .map((r) => r.user_id as string)
          .concat(asgCounterparts),
      ),
    ];
    const names = await this.recognitionNames(ids);
    return ids
      .map((userId) => ({
        userId,
        fullName: names.get(userId) ?? "Staff member",
        roleKey: counterpart,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async listRecognitionWinners(input?: {
    limit?: number;
  }): Promise<import("../recognition/recognition").PublicRecognitionWinner[]> {
    const session = await this.requireSession();
    const limit = Math.max(1, Math.min(52, input?.limit ?? 12));
    const { data, error } = await this.client
      .from("recognition_winners")
      .select("id, week_start, category, winner_id, highlights, decided_at")
      .eq("agency_id", session.agencyId)
      .order("week_start", { ascending: false })
      .limit(limit);
    throwIf(error, "Could not load winners.");
    const rows = (data ?? []) as Record<string, unknown>[];
    const names = await this.recognitionNames(
      rows.map((r) => r.winner_id as string),
    );
    return rows.map((r) => ({
      id: r.id as string,
      weekStart: r.week_start as string,
      category: r.category as "hm_of_the_week" | "dsp_of_the_week",
      winnerName: names.get(r.winner_id as string) ?? "Staff member",
      highlights: Array.isArray(r.highlights) ? (r.highlights as string[]) : [],
      decidedAt: r.decided_at as string,
    }));
  }

  async runWeeklyRecognition(input?: {
    weekStart?: string;
  }): Promise<import("../recognition/recognition").WeeklyRecognitionResult> {
    const session = await this.requireSession();
    if (!this.canSeeRecognitionFeedback(session)) {
      throw new Error("You do not have permission to do that.");
    }
    const result = await invokeEdgeFunction<{
      week_start: string;
      agencies: Array<{
        agency_id: string;
        hm_winner: { id: string; full_name: string } | null;
        dsp_winner: { id: string; full_name: string } | null;
        already_decided?: boolean;
      }>;
    }>(this.client, "select-weekly-winners", {
      ...(input?.weekStart ? { week_start: input.weekStart } : {}),
      agency_id: session.agencyId,
    });
    const agency = result.agencies.find(
      (a) => a.agency_id === session.agencyId,
    );
    return {
      weekStart: result.week_start,
      hmWinner: agency?.hm_winner
        ? { id: agency.hm_winner.id, fullName: agency.hm_winner.full_name }
        : null,
      dspWinner: agency?.dsp_winner
        ? { id: agency.dsp_winner.id, fullName: agency.dsp_winner.full_name }
        : null,
      alreadyDecided: Boolean(agency?.already_decided),
    };
  }

  // ================= PCSP document-extraction pipeline (hosted) =================

  async registerDocumentUpload(input: {
    individualId: string;
    /** Optional — the server falls back to the individual's site when omitted. */
    siteId?: string;
    documentType: DocumentType;
    originalFilename: string;
    mimeType?: string;
    file?: Blob | null;
  }): Promise<DocumentUpload> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.upload");
    const uploadId = crypto.randomUUID();
    const filename = input.originalFilename.trim();
    const storagePath = `${session.agencyId}/${uploadId}/${filename}`;
    // Storage write first (path convention matches the bucket policy); the
    // metadata row is registered after, so a failed upload leaves nothing
    // behind.
    if (input.file) {
      const { error: storageError } = await this.client.storage
        .from("pcsp-documents")
        .upload(storagePath, input.file, {
          contentType: input.mimeType ?? "application/pdf",
          upsert: false,
        });
      throwIf(storageError, "Could not upload the document file.");
    }
    // The migration ships no INSERT policy on document_uploads: writes go
    // through this SECURITY DEFINER RPC, which re-checks documents.upload.
    const { data, error } = await this.client.rpc("register_document_upload", {
      p_agency_id: session.agencyId,
      p_individual_id: input.individualId,
      p_site_id: input.siteId ?? null,
      p_document_type: input.documentType,
      p_original_filename: filename,
      p_storage_path: storagePath,
      p_mime_type: input.mimeType ?? "application/pdf",
      p_id: uploadId,
    });
    throwIf(error, "Could not register the document upload.");
    if (!data) throw new Error("Could not register the document upload.");
    return mapDocumentUpload(data as Record<string, unknown>);
  }

  async listDocumentUploads(filter?: {
    individualId?: string;
    status?: DocumentStatus;
  }): Promise<DocumentUpload[]> {
    const session = await this.requireSession();
    let query = this.client
      .from("document_uploads")
      .select("*")
      .eq("agency_id", session.agencyId)
      .order("uploaded_at", { ascending: false });
    if (filter?.individualId) query = query.eq("individual_id", filter.individualId);
    if (filter?.status) query = query.eq("status", filter.status);
    // RLS: reviewers see everything in the agency; ordinary staff see only
    // approved/activated uploads at their own site(s) — enforced server-side.
    const { data, error } = await query;
    throwIf(error, "Could not load document uploads.");
    return (data ?? []).map((row) =>
      mapDocumentUpload(row as Record<string, unknown>),
    );
  }

  async getDocumentExtraction(uploadId: string): Promise<{
    extraction: LocalDocumentExtraction;
    items: TrackableItem[];
  } | null> {
    await this.requireSession();
    // RLS enforces documents.review-only reads on document_extractions.
    const { data: extractionRow, error: extractionError } = await this.client
      .from("document_extractions")
      .select("*")
      .eq("upload_id", uploadId)
      .maybeSingle();
    throwIf(extractionError, "Could not load the extraction.");
    if (!extractionRow) return null;
    const { data: itemRows, error: itemsError } = await this.client
      .from("document_trackable_items")
      .select("*")
      .eq("extraction_id", (extractionRow as Record<string, unknown>).id)
      .order("created_at", { ascending: true });
    throwIf(itemsError, "Could not load the trackable items.");
    const row = extractionRow as Record<string, unknown>;
    return {
      extraction: {
        id: row.id as string,
        agencyId: row.agency_id as string,
        uploadId: row.upload_id as string,
        schemaVersion: Number(row.schema_version ?? 1),
        extractedData: row.extracted_data as LocalDocumentExtraction["extractedData"],
        confidence: (row.confidence as Record<string, unknown>) ?? {},
        model: String(row.model ?? "gemini-2.5-flash"),
        createdAt: row.created_at as string,
      },
      items: ((itemRows ?? []) as Record<string, unknown>[]).map(mapTrackableItem),
    };
  }

  async simulatePcspExtraction(
    _uploadId: string,
  ): Promise<{
    extraction: LocalDocumentExtraction;
    items: TrackableItem[];
  }> {
    // The hosted path runs the real extract-pcsp edge function.
    throw new Error(
      "Real AI extraction is hosted-only. Use extractDocumentUpload() to invoke the extract-pcsp edge function.",
    );
  }

  /**
   * Invoke the extract-pcsp edge function: Gemini extracts the document
   * text into the v1 schema, records the extraction + proposed items via
   * mark_extraction_complete (service role), and returns the result.
   * documents.review is re-checked inside the function along with the
   * agency's ai_processing_enabled BAA gate.
   */
  async extractDocumentUpload(
    uploadId: string,
    documentText: string,
    pages?: ExtractionPage[] | null,
  ): Promise<{ ok: boolean; fallbackUsed: boolean; needsAttention?: boolean }> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const result = await invokeEdgeFunction<{
      ok?: boolean;
      fallback_used?: boolean;
      needs_attention?: boolean;
      error?: string;
    }>(this.client, "extract-pcsp", {
      upload_id: uploadId,
      document_type: (
        await this.listDocumentUploads()
      ).find((u) => u.id === uploadId)?.documentType,
      document_text: documentText,
      // The document page by page, in order: typed pages as text, scanned
      // pages as page images (read by the AI under the Google Cloud BAA).
      ...(pages && pages.length > 0 ? { document_pages: toDocumentPagesPayload(pages) } : {}),
    });
    return {
      ok: result.ok !== false,
      fallbackUsed: Boolean(result.fallback_used),
      needsAttention: Boolean(result.needs_attention),
    };
  }

  async updateTrackableItem(
    itemId: string,
    patch: {
      title: string;
      detail?: Record<string, unknown>;
      dueDate?: string | null;
      needsHumanCheck?: boolean;
    },
  ): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("update_trackable_item", {
      p_item_id: itemId,
      p_title: patch.title,
      p_detail: patch.detail ?? {},
      p_due_date: patch.dueDate ?? null,
      p_needs_human_check: patch.needsHumanCheck ?? false,
    });
    throwIf(error, "Could not update the trackable item.");
    if (!data) throw new Error("Could not update the trackable item.");
    return mapTrackableItem(data as Record<string, unknown>);
  }

  async approveDocumentExtraction(uploadId: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    // THE gate: nothing becomes tracked before this RPC runs.
    const { error } = await this.client.rpc("approve_extraction", {
      p_upload_id: uploadId,
    });
    throwIf(error, "Could not approve the extraction.");
  }

  async activateTrackableItem(itemId: string): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    // protocol_needs_delegation items hand off into the delegation system
    // (template → activation → assignment → training draft) inside the RPC.
    const { data, error } = await this.client.rpc("activate_trackable_item", {
      p_item_id: itemId,
    });
    throwIf(error, "Could not activate the trackable item.");
    const result = data as { item?: Record<string, unknown> } | null;
    if (!result?.item) throw new Error("Could not activate the trackable item.");
    return mapTrackableItem(result.item);
  }

  // ------------------------------------------------------------------
  // ISP workflow P1 — one-tap Add, undo, configuration workspace,
  // publish / acknowledge, readiness, pipeline grants. Every gate is
  // re-checked inside the RPCs (capability checks, not role checks).
  // ------------------------------------------------------------------

  async acceptTrackableItem(itemId: string): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("accept_trackable_item", { p_item_id: itemId });
    throwIf(error, "Could not add the item.");
    const result = data as { item?: Record<string, unknown> } | null;
    if (!result?.item) throw new Error("Could not add the item.");
    return mapTrackableItem(result.item);
  }

  async placeTrackableItemOnChart(itemId: string): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("place_trackable_item_on_chart", { p_item_id: itemId });
    throwIf(error, "Could not put this on the chart.");
    if (!data) throw new Error("Could not put this on the chart.");
    return mapTrackableItem(data as Record<string, unknown>);
  }

  async placePlanDates(uploadId: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("place_plan_dates", { p_upload_id: uploadId });
    throwIf(error, "Could not add the plan dates to the cover page.");
    return (data ?? {}) as { implementationStart?: string; implementationEnd?: string };
  }

  async updatePacketRoster(packetId: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "acknowledgments.manage");
    const { error } = await this.client.rpc("sync_packet_roster", { p_packet_id: packetId });
    throwIf(error, "Could not update the staff list.");
  }

  async removePlacedRecord(itemId: string): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("remove_placed_record", { p_item_id: itemId });
    throwIf(error, "Could not remove what this item placed.");
    if (!data) throw new Error("Could not remove what this item placed.");
    return mapTrackableItem(data as Record<string, unknown>);
  }

  async getIspConfiguration(uploadId: string): Promise<IspConfigurationView | null> {
    const session = await this.requireSession();
    const configure = canConfigureIspData(session);
    if (!configure && !hasPermission(session, "documents.review")) {
      throw new Error("You do not have permission to do that.");
    }
    // RLS hides drafts from anyone without isp.configure.
    const { data: programRows, error } = await this.client
      .from("isp_programs")
      .select("*")
      .eq("agency_id", session.agencyId)
      .eq("source_upload_id", uploadId);
    throwIf(error, "Could not load the ISP data configuration.");
    const programs = (programRows ?? []).map((row) => this.mapIspProgram(row as Record<string, unknown>));
    // T135: the open draft, else the live published version; discarded
    // drafts are history and never shown as the configuration.
    const { program, published } = pickConfigurationPrograms(programs);
    if (!program) return null;
    const [{ data: taskRows, error: taskError }, { data: methodRows, error: methodError }, { data: ackRows, error: ackError }] =
      await Promise.all([
        this.client.from("isp_program_tasks").select("*").eq("program_id", program.id).order("sort_order", { ascending: true }),
        this.client.from("isp_scoring_methods").select("*").eq("agency_id", session.agencyId).order("name", { ascending: true }),
        this.client.from("isp_program_acknowledgements").select("*").eq("program_id", program.id),
      ]);
    throwIf(taskError, "Could not load ISP tasks.");
    throwIf(methodError, "Could not load scoring methods.");
    throwIf(ackError, "Could not load plan acknowledgements.");
    const scoringMethods = (methodRows ?? []).map((row) => this.mapIspScoringMethod(row as Record<string, unknown>));
    return {
      program: {
        ...program,
        tasks: (taskRows ?? []).map((row) => this.mapIspProgramTask(row as Record<string, unknown>)),
        scoringMethod: scoringMethods.find((m) => m.id === program.scoringMethodId) ?? null,
        acknowledgements: (ackRows ?? []).map((row) => this.mapIspAcknowledgement(row as Record<string, unknown>)),
      },
      scoringMethods,
      isDraft: program.status === "draft",
      published: publishedSummary(published),
    };
  }

  private ispTaskPayload(tasks: ConfigTaskInput[]) {
    return tasks.map((task) => ({
      id: task.id ?? null,
      title: task.title,
      instructions: task.instructions,
      section: task.section,
      group_title: task.groupTitle,
      scale_key: task.scaleKey,
      frequency: task.frequency,
      measure_target: task.measureTarget,
      check_schedule: task.checkSchedule,
      source_item_id: task.sourceItemId ?? null,
    }));
  }

  async saveIspConfigurationTasks(programId: string, tasks: ConfigTaskInput[]) {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to edit ISP data.");
    const { error } = await this.client.rpc("save_isp_configuration_tasks", {
      p_program_id: programId,
      p_tasks: this.ispTaskPayload(tasks),
    });
    throwIf(error, "Could not save the ISP data tasks.");
  }

  async updateIspConfiguration(
    programId: string,
    patch: { name: string; effectiveOn: string; expiresOn: string },
  ) {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to edit ISP data.");
    const { error } = await this.client.rpc("update_isp_configuration", {
      p_program_id: programId,
      p_name: patch.name,
      p_effective_on: patch.effectiveOn,
      p_expires_on: patch.expiresOn,
    });
    throwIf(error, "Could not update the ISP data configuration.");
  }

  async publishIspConfiguration(programId: string) {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to publish ISP data.");
    const { error } = await this.client.rpc("publish_isp_configuration", { p_program_id: programId });
    throwIf(error, "Could not publish the ISP data.");
  }

  // T134: the chart entry reads through a security-definer RPC gated on
  // isp.configure (live has_permission, so a revoked grant stops here even
  // with a stale session) — not document_uploads, which RLS opens only to
  // documents.review / documents.view.
  async listIspConfigurationSources(individualId: string): Promise<IspConfigurationSource[]> {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to edit ISP data.");
    const { data, error } = await this.client.rpc("list_isp_configuration_sources", {
      p_individual_id: individualId,
    });
    throwIf(error, "Could not load the ISP data configurations.");
    return (Array.isArray(data) ? data : []).map((raw) => {
      const row = raw as Record<string, unknown>;
      const state = row.state === "draft" || row.state === "published" ? row.state : "none";
      return {
        uploadId: String(row.upload_id),
        fileName: String(row.file_name ?? ""),
        uploadedAt: String(row.uploaded_at ?? ""),
        state,
        programId: row.program_id ? String(row.program_id) : null,
        programName: row.program_name ? String(row.program_name) : null,
        publishedProgramId: row.published_program_id ? String(row.published_program_id) : null,
        draftProgramId: row.draft_program_id ? String(row.draft_program_id) : null,
        revisionInProgress: row.revision_in_progress === true,
      };
    });
  }

  async openIspConfigurationDraft(uploadId: string): Promise<string> {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to edit ISP data.");
    const { data, error } = await this.client.rpc("open_isp_configuration_draft", { p_upload_id: uploadId });
    throwIf(error, "Could not open the ISP data draft.");
    return String(data);
  }

  // T135: the first save of an edit to a published configuration creates the
  // draft revision and applies the edit in ONE transaction (opening the
  // editor creates nothing).
  async startIspConfigurationRevision(uploadId: string, input: ConfigRevisionInput): Promise<string> {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to edit ISP data.");
    const { data, error } = await this.client.rpc("start_isp_configuration_revision", {
      p_upload_id: uploadId,
      p_name: input.name,
      p_effective_on: input.effectiveOn,
      p_expires_on: input.expiresOn,
      p_tasks: this.ispTaskPayload(input.tasks),
    });
    throwIf(error, "Could not save the draft revision.");
    return String(data);
  }

  // T135: discard a draft (terminal status + who / when / why, logged).
  async discardIspConfigurationDraft(programId: string, reason: string): Promise<void> {
    const session = await this.requireSession();
    if (!canConfigureIspData(session)) throw new Error("You do not have permission to edit ISP data.");
    if (!reason.trim()) throw new Error("Give a reason for discarding this draft.");
    const { error } = await this.client.rpc("discard_isp_configuration_draft", {
      p_program_id: programId,
      p_reason: reason.trim(),
    });
    throwIf(error, "Could not discard the draft.");
  }

  async acknowledgeIspProgram(programId: string) {
    await this.requireSession();
    const { error } = await this.client.rpc("acknowledge_isp_program", { p_program_id: programId });
    throwIf(error, "Could not record the acknowledgement.");
  }

  async getIspReadiness(programId: string): Promise<IspReadiness> {
    await this.requireSession();
    const { data, error } = await this.client.rpc("isp_configuration_readiness", { p_program_id: programId });
    throwIf(error, "Could not load readiness.");
    return mapIspReadiness((data ?? {}) as Record<string, unknown>);
  }

  async listPipelinePermissionGrants(): Promise<StaffPermissionGrant[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "roles.manage");
    const { data, error } = await this.client.rpc("list_pipeline_permission_grants");
    throwIf(error, "Could not load access grants.");
    return ((data ?? []) as Record<string, unknown>[]).map((row) => ({
      id: String(row.id),
      agencyId: String(row.agency_id),
      staffId: String(row.staff_id),
      permissionKey: String(row.permission_key),
      grantedBy: row.granted_by ? String(row.granted_by) : null,
      grantedByName: String(row.granted_by_name ?? ""),
      grantedAt: String(row.granted_at ?? ""),
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
      revokedBy: row.revoked_by ? String(row.revoked_by) : null,
    }));
  }

  async setPipelinePermissionGrant(staffId: string, permissionKey: PipelineGrantableKey, granted: boolean) {
    const session = await this.requireSession();
    this.requirePermission(session, "roles.manage");
    const { error } = await this.client.rpc("set_pipeline_permission_grant", {
      p_staff_id: staffId,
      p_permission_key: permissionKey,
      p_granted: granted,
    });
    throwIf(error, "Could not change access.");
  }

  /* T454 / D68 — staff assignment management, on/off
     (20261218140000_d68_assignment_on_off). The RPCs re-check
     private.can_manage_staff_assignments(); the client guard only avoids a
     pointless round trip. No dates are sent or read. */

  async listStaffAssignments(userId: string): Promise<StaffAssignmentView[]> {
    const session = await this.requireSession();
    this.requirePermission(session, "members.manage_assignments");
    const { data, error } = await this.client.rpc("list_staff_assignments", { p_user_id: userId });
    throwIf(error, "Could not load assignments.");
    return ((data ?? []) as Record<string, unknown>[]).map(mapStaffAssignmentView);
  }

  /** T478: picker options from the data layer — not the viewer's RLS-scoped workspace. */
  async listStaffAssignmentOptions(userId: string): Promise<StaffAssignmentOptions> {
    const session = await this.requireSession();
    this.requirePermission(session, "members.manage_assignments");
    const { data, error } = await this.client.rpc("list_staff_assignment_options", { p_user_id: userId });
    throwIf(error, "Could not load the houses and people to choose from.");
    return mapStaffAssignmentOptions((data ?? {}) as Record<string, unknown>);
  }

  async addStaffAssignment(input: AddStaffAssignmentInput): Promise<StaffAssignmentView> {
    const session = await this.requireSession();
    this.requirePermission(session, "members.manage_assignments");
    checkAddStaffAssignment(input);
    const { data, error } = await this.client.rpc("add_staff_assignment", {
      p_user_id: input.userId,
      p_site_id: input.siteId || null,
      p_individual_id: input.individualId || null,
    });
    throwIf(error, "Could not add that assignment.");
    return mapStaffAssignmentView((data ?? {}) as Record<string, unknown>);
  }

  async removeStaffAssignment(assignmentId: string): Promise<StaffAssignmentView> {
    const session = await this.requireSession();
    this.requirePermission(session, "members.manage_assignments");
    const { data, error } = await this.client.rpc("remove_staff_assignment", {
      p_assignment_id: assignmentId,
    });
    throwIf(error, "Could not remove that assignment.");
    return mapStaffAssignmentView((data ?? {}) as Record<string, unknown>);
  }

  async listPhysicianOrders(individualId: string): Promise<PhysicianOrderLine[]> {
    await this.requireSession();
    // RLS: individual_physician_orders_select follows chart read access.
    const { data, error } = await this.client
      .from("individual_physician_orders")
      .select("*")
      .eq("individual_id", individualId)
      .order("created_at", { ascending: true });
    throwIf(error, "Could not load physician orders.");
    return (data ?? []).map((row) => mapPhysicianOrder(row as Record<string, unknown>));
  }

  async addPhysicianOrder(input: AddPhysicianOrderInput): Promise<PhysicianOrderLine> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("add_physician_order", {
      p_individual_id: input.individualId,
      p_category: input.category,
      p_description: input.description,
      p_frequency: input.frequency ?? null,
      p_quantity: input.quantity ?? null,
    });
    throwIf(error, "Could not add the order.");
    return mapPhysicianOrder(data as Record<string, unknown>);
  }

  async discontinuePhysicianOrder(orderId: string, reason?: string): Promise<PhysicianOrderLine> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("discontinue_physician_order", {
      p_order_id: orderId,
      p_reason: reason ?? null,
    });
    throwIf(error, "Could not discontinue the order.");
    return mapPhysicianOrder(data as Record<string, unknown>);
  }

  async listPhysicianOrderRequests(individualId: string): Promise<PhysicianOrderRequest[]> {
    await this.requireSession();
    const { data, error } = await this.client
      .from("physician_order_requests")
      .select("*")
      .eq("individual_id", individualId)
      .order("created_at", { ascending: false });
    throwIf(error, "Could not load physician order letters.");
    return (data ?? []).map((row) => mapOrderRequest(row as Record<string, unknown>));
  }

  async latestPhysicianOrderLetterText(): Promise<LetterText | null> {
    await this.requireSession();
    // Best effort: RLS limits this to letters the user can read.
    const { data, error } = await this.client
      .from("physician_order_requests")
      .select("letter")
      .neq("status", "void")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data) return null;
    return mapLetterText((data as { letter: unknown }).letter);
  }

  async listOpenPhysicianOrderLetters(): Promise<OpenPhysicianOrderLetter[]> {
    const session = await this.requireSession();
    const { data, error } = await this.client.rpc("list_open_physician_order_letters", {
      p_agency_id: session.agencyId,
    });
    throwIf(error, "Could not load physician order letters.");
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      individualId: String(row.individual_id),
      printedOn: String(row.printed_on),
      followUpOn: String(row.follow_up_on),
    }));
  }

  private async orderRequestRpc(fn: string, args: Record<string, unknown>, failure: string) {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc(fn, args);
    throwIf(error, failure);
    return mapOrderRequest(data as Record<string, unknown>);
  }

  async savePhysicianOrderRequest(input: SaveOrderRequestInput): Promise<PhysicianOrderRequest> {
    return this.orderRequestRpc(
      "save_physician_order_request",
      {
        p_request_id: input.requestId,
        p_individual_id: input.individualId,
        p_physician: input.physician,
        p_letter: input.letter,
        p_items: itemsToRow(input.items),
      },
      "Could not save the letter.",
    );
  }

  async markPhysicianOrderRequestPrinted(requestId: string): Promise<PhysicianOrderRequest> {
    return this.orderRequestRpc(
      "mark_physician_order_request_printed",
      { p_request_id: requestId },
      "Could not mark the letter as printed.",
    );
  }

  async recordPhysicianOrderSigned(
    requestId: string,
    signedOn: string,
    signedBy?: string,
  ): Promise<PhysicianOrderRequest> {
    return this.orderRequestRpc(
      "record_physician_order_signed",
      { p_request_id: requestId, p_signed_on: signedOn, p_signed_by_physician: signedBy ?? null },
      "Could not record the signed letter.",
    );
  }

  async voidPhysicianOrderRequest(requestId: string): Promise<PhysicianOrderRequest> {
    return this.orderRequestRpc(
      "void_physician_order_request",
      { p_request_id: requestId },
      "Could not void the letter.",
    );
  }

  async rejectDocumentUpload(uploadId: string, reason?: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { error } = await this.client.rpc("reject_upload", {
      p_upload_id: uploadId,
      p_reason: reason ?? null,
    });
    throwIf(error, "Could not reject the upload.");
  }

  async getAgencyAiSettings(): Promise<LocalAgencyAiSettings> {
    const session = await this.requireSession();
    // Carries no secrets — RLS allows any agency member to read.
    const { data, error } = await this.client
      .from("agency_ai_settings")
      .select("*")
      .eq("agency_id", session.agencyId)
      .maybeSingle();
    throwIf(error, "Could not load the AI settings.");
    const row = data as Record<string, unknown> | null;
    return {
      agencyId: session.agencyId,
      aiProcessingEnabled: Boolean(row?.ai_processing_enabled),
      model: String(row?.model ?? "gemini-2.5-flash"),
      serviceAccountVerifiedAt: (row?.service_account_verified_at as string) ?? null,
      vertexProjectId: (row?.vertex_project_id as string) ?? null,
    };
  }

  async operatorAiSetup(): Promise<OperatorAiSetup> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    const { data, error } = await this.client.rpc("operator_ai_setup");
    throwIf(error, "Could not load the AI setup.");
    return mapOperatorAiSetup(data);
  }

  async operatorSetPlatformAi(defaultModel: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    const model = validateAiModel(defaultModel);
    if (!model) throw new Error("Enter the default model.");
    const { error } = await this.client.rpc("operator_set_platform_ai", { p_default_model: model });
    throwIf(error, "Could not save the default model.");
  }

  async operatorSetAgencyAi(input: OperatorAgencyAiInput): Promise<void> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    const { error } = await this.client.rpc("operator_set_agency_ai", {
      p_agency_id: input.agencyId,
      p_enabled: input.enabled,
      p_model: validateAiModel(input.model),
      p_authorization_confirmed: input.authorizationConfirmed,
    });
    throwIf(error, "Could not save the agency's AI settings.");
  }

  async operatorCheckAiConnection(): Promise<AiConnectionCheck> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    try {
      const result = await invokeEdgeFunction<{
        ok?: boolean;
        error?: string;
        project_id?: string;
        location?: string;
        model?: string;
      }>(this.client, "extract-pcsp", { action: "verify" });
      return {
        ok: result.ok === true,
        error: result.error,
        projectId: result.project_id,
        location: result.location,
        model: result.model,
      };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async operatorSetAgencyNoteDrafting(input: OperatorNoteDraftingInput): Promise<void> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    const { error } = await this.client.rpc("operator_set_agency_note_drafting", {
      p_agency_id: input.agencyId,
      p_enabled: input.enabled,
      p_monthly_cap_cents: Math.round(input.monthlyCapCents),
    });
    throwIf(error, "Could not save the agency's note drafting settings.");
  }

  async operatorSetDraftingModel(model: string): Promise<void> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    const valid = validateAiModel(model);
    if (!valid) throw new Error("Enter the drafting model.");
    const { error } = await this.client.rpc("operator_set_drafting_model", { p_model: valid });
    throwIf(error, "Could not save the drafting model.");
  }

  async getNoteDraftingStatus(): Promise<NoteDraftingStatus> {
    const session = await this.requireSession();
    if (!canEnterShiftNotes(session.roleKey)) return { enabled: false, capReached: false, reason: "role" };
    const { data, error } = await this.client.rpc("ai_note_drafting_status", { p_agency_id: session.agencyId });
    // A database without this migration simply has drafting off. Any other
    // failure is reported as one: "off" would be a wrong answer about the agency.
    if (isMissingRpc(error)) return { enabled: false, capReached: false };
    throwIf(error, "Could not check AI drafting.");
    if (!data) throw new Error("Could not check AI drafting.");
    const row = data as { enabled?: unknown; cap_reached?: unknown };
    return { enabled: row.enabled === true, capReached: row.cap_reached === true };
  }

  async draftShiftNote(input: DraftShiftNoteInput): Promise<ShiftNoteDraft> {
    const session = await this.requireSession();
    if (!canEnterShiftNotes(session.roleKey)) throw new Error(AI_DRAFT_MESSAGES.notAllowed);
    const result = await invokeEdgeFunction<{ ok?: boolean; draft?: ShiftNoteDraft }>(this.client, "draft-shift-note", {
      individual_id: input.individualId,
      program_id: input.programId,
      input_text: input.inputText,
      input_mode: input.inputMode,
    });
    if (!result?.draft) throw new Error(AI_DRAFT_MESSAGES.failed);
    return result.draft;
  }

  async checkNoteNames(input: NoteNameCheckInput): Promise<NameRole[]> {
    const session = await this.requireSession();
    if (!canEnterShiftNotes(session.roleKey)) return [];
    const result = await invokeEdgeFunction<{ ok?: boolean; roles?: NameRole[] }>(this.client, "draft-shift-note", {
      action: "name_check",
      individual_id: input.individualId,
      program_id: input.programId,
      text: input.text.slice(0, 8000),
    });
    return Array.isArray(result?.roles) ? result.roles : [];
  }

  async setAgencyAiSettings(input: {
    enabled: boolean;
    model: string;
  }): Promise<LocalAgencyAiSettings> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    // Model + enabled flag only — no credential is EVER stored.
    const { data, error } = await this.client.rpc("set_agency_ai_settings", {
      p_agency_id: session.agencyId,
      p_enabled: input.enabled,
      p_model: input.model,
    });
    throwIf(error, "Could not save the AI settings.");
    const row = data as Record<string, unknown> | null;
    return {
      agencyId: session.agencyId,
      aiProcessingEnabled: Boolean(row?.ai_processing_enabled),
      model: String(row?.model ?? input.model),
      serviceAccountVerifiedAt: (row?.service_account_verified_at as string) ?? null,
      vertexProjectId: (row?.vertex_project_id as string) ?? null,
    };
  }

  async verifyAiServiceAccount(): Promise<{
    ok: boolean;
    projectId?: string;
    error?: string;
  }> {
    const session = await this.requireSession();
    this.requirePlatformOperator(session);
    // Minimal generateContent call inside the edge function — the
    // service-account JSON never leaves the server and is never returned.
    const result = await invokeEdgeFunction<{
      ok?: boolean;
      project_id?: string;
      error?: string;
    }>(this.client, "extract-pcsp", {
      action: "verify",
      agency_id: session.agencyId,
    });
    return {
      ok: result.ok === true,
      projectId:
        typeof result.project_id === "string" ? result.project_id : undefined,
      error: result.error,
    };
  }

  async addTrackableItem(input: {
    extractionId: string;
    itemType: TrackableItemType;
    title: string;
    detail?: Record<string, unknown>;
    dueDate?: string | null;
    needsHumanCheck?: boolean;
  }): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("add_trackable_item", {
      p_extraction_id: input.extractionId,
      p_item_type: input.itemType,
      p_title: input.title,
      p_detail: input.detail ?? {},
      p_due_date: input.dueDate ?? null,
      p_needs_human_check: input.needsHumanCheck ?? false,
    });
    throwIf(error, "Could not add the trackable item.");
    if (!data) throw new Error("Could not add the trackable item.");
    return mapTrackableItem(data as Record<string, unknown>);
  }

  async removeTrackableItem(itemId: string): Promise<TrackableItem> {
    const session = await this.requireSession();
    this.requirePermission(session, "documents.review");
    const { data, error } = await this.client.rpc("remove_trackable_item", {
      p_item_id: itemId,
    });
    throwIf(error, "Could not remove the trackable item.");
    if (!data) throw new Error("Could not remove the trackable item.");
    return mapTrackableItem(data as Record<string, unknown>);
  }
}

function mapDspHmRating(
  row: Record<string, unknown>,
): import("../recognition/recognition").DspHmRating {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    dspId: row.dsp_id as string,
    hmId: row.hm_id as string,
    rating: Number(row.rating) as 1 | 2 | 3 | 4 | 5,
    updatedAt: row.updated_at as string,
  };
}

function mapHmDspReview(
  row: Record<string, unknown>,
): import("../recognition/recognition").HmDspReview {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    hmId: row.hm_id as string,
    dspId: row.dsp_id as string,
    rating: Number(row.rating) as 1 | 2 | 3 | 4 | 5,
    updatedAt: row.updated_at as string,
  };
}

/** The unique key of each table per-load setup can add rows to. */
const SETUP_KEYS = {
  clinical_renewals: "individual_id,kind",
  training_checklists: "individual_id,staff_user_id",
  equipment_month_logs: "equipment_id,month_key",
  emergency_drills: "site_id,month_key,drill_type",
  home_safety_reports: "site_id,month_key",
  site_reviews: "site_id",
} as const;
type SetupRows = Record<keyof typeof SETUP_KEYS, Record<string, unknown>[]>;

/** Whether `rows` already has a row for each one in `wanted`, matched on `key`. */
function holdsEvery(rows: Record<string, unknown>[], wanted: Record<string, unknown>[], key: string) {
  const keyOf = (row: Record<string, unknown>) => key.split(",").map((column) => String(row[column])).join("|");
  const held = new Set(rows.map(keyOf));
  return wanted.every((row) => held.has(keyOf(row)));
}

const renewalKeys = (renewals: ClinicalRenewal[]) =>
  renewals.map((row) => ({ individual_id: row.individualId, kind: row.kind }));
const checklistKeys = (individualId: string, userIds: string[]) =>
  userIds.map((userId) => ({ individual_id: individualId, staff_user_id: userId }));

interface StaffingRows {
  assignments: Record<string, unknown>[];
  memberships: Record<string, unknown>[];
}

/** Everyone who should have a training checklist for this person today. */
function trainingRoster({ assignments, memberships }: StaffingRows, individualId: string, siteId: string): string[] {
  const today = todayIso();
  const ids = new Set<string>();
  for (const assignment of assignments) {
    const active =
      String(assignment.starts_on).slice(0, 10) <= today &&
      (!assignment.ends_on || String(assignment.ends_on).slice(0, 10) >= today);
    if (!active) continue;
    if (assignment.individual_id === individualId || assignment.site_id === siteId) {
      ids.add(assignment.user_id as string);
    }
  }
  const left = new Set<string>();
  for (const membership of memberships) {
    if (accessEnded(membership.expires_on as string | null, centralTodayIso())) left.add(membership.user_id as string);
    else if (membership.site_id === siteId) ids.add(membership.user_id as string);
  }
  // T664: an open house assignment does not outlive the person's access.
  return [...ids].filter((id) => !left.has(id));
}

/** D71: one row of public.list_site_gps_pins. */
function mapHouseGpsPin(
  row: Record<string, unknown>,
  session: Parameters<typeof canChangeHousePhoneClock>[0],
): HouseGpsPin {
  const source = row.pin_source;
  return {
    siteId: row.id as string,
    name: row.name as string,
    addressLine: formatSiteAddressLine({
      address: row.address as string | null,
      city: row.city as string | null,
      zip: row.zip as string | null,
      stateCode: row.state_code as string | null,
    }),
    latitude: row.latitude == null ? null : Number(row.latitude),
    longitude: row.longitude == null ? null : Number(row.longitude),
    radiusM: row.geofence_radius_m == null ? DEFAULT_GEOFENCE_RADIUS_M : Number(row.geofence_radius_m),
    gpsRequired: row.gps_required !== false,
    pinSource: source === "geocoded" || source === "device" || source === "manual" ? source : null,
    pinSetAt: row.pin_set_at == null ? null : String(row.pin_set_at),
    canChange: canChangeHousePhoneClock(session, row.id as string),
  };
}

const SITE_COLUMNS = "id, agency_id, program_id, name, address, phone_clock_enabled";
function mapSite(row: Record<string, unknown>): SiteRecord {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    programId: row.program_id as string,
    name: row.name as string,
    address: (row.address as string) ?? "",
    ...(row.phone_clock_enabled === false ? { phoneClockEnabled: false } : {}),
  };
}

const INDIVIDUAL_COLUMNS = "id, agency_id, site_id, full_name, date_of_birth, status";
function mapIndividual(row: Record<string, unknown>): IndividualRecord {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    siteId: row.site_id as string,
    fullName: row.full_name as string,
    dateOfBirth: String(row.date_of_birth).slice(0, 10),
    // T456: a row without the column (older select lists) is active.
    status: row.status === "discharged" ? "discharged" : "active",
  };
}

const PROFILE_COLUMNS =
  "id, full_name, email, job_title, username, hired_on, supervisor_id, active, deactivated_at";
function mapProfile(row: Record<string, unknown>) {
  return {
    id: row.id as string,
    fullName: row.full_name as string,
    email: row.email as string,
    jobTitle: (row.job_title as string) ?? "DSP",
    username: (row.username as string) ?? "",
    hiredOn: row.hired_on ? String(row.hired_on).slice(0, 10) : null,
    supervisorId: (row.supervisor_id as string | null | undefined) ?? null,
    // T664: a row without these columns (older select lists) is active.
    accountStatus: row.deactivated_at
      ? ("deactivated" as const)
      : row.active === false
        ? ("not_started" as const)
        : ("active" as const),
  };
}

const DOCUMENT_COLUMNS = "id, agency_id, individual_id, title, kind";
function mapDocument(row: Record<string, unknown>): DocumentRecord {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    individualId: row.individual_id as string,
    title: row.title as string,
    kind: row.kind as DocumentRecord["kind"],
  };
}

function mapVersion(row: Record<string, unknown>): DocumentVersion {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    documentId: row.document_id as string,
    versionLabel: row.version_label as string,
    status: row.status as DocumentVersion["status"],
    storagePath: (row.storage_path as string) ?? null,
    contentHash: (row.content_hash as string) ?? null,
    pageCount: Number(row.page_count ?? 1),
    effectiveOn: row.effective_on ? String(row.effective_on).slice(0, 10) : "",
    expiresOn: row.expires_on ? String(row.expires_on).slice(0, 10) : null,
    createdBy: (row.created_by as string) ?? null,
    createdAt: row.created_at ? String(row.created_at) : null,
  };
}

function mapRequirementRow(row: Record<string, unknown>): RequirementRecord {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    documentVersionId: (row.document_version_id as string) ?? null,
    individualId: (row.individual_id as string) ?? null,
    siteId: row.site_id as string,
    title: row.title as string,
    category: row.category as RequirementRecord["category"],
    ownerUserId: (row.owner_user_id as string) ?? null,
    dueOn: String(row.due_on).slice(0, 10),
    frequency: row.frequency as string,
    sourcePage: Number(row.source_page ?? 1),
    status: requirementStatusFromDb(row.status as string),
    evidenceNote: (row.evidence_note as string) ?? "",
    completedAt: (row.completed_at as string) ?? undefined,
  };
}

/* ---------------------------------------------------------------------- */
/* PCSP document-extraction pipeline mappers: snake_case table/RPC rows  */
/* to the domain types in src/data/documents.ts.                        */
/* ---------------------------------------------------------------------- */

function mapDocumentUpload(row: Record<string, unknown>): DocumentUpload {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    individualId: row.individual_id as string,
    siteId: row.site_id as string,
    documentType: row.document_type as DocumentType,
    originalFilename: row.original_filename as string,
    mimeType: (row.mime_type as string) ?? "application/pdf",
    storagePath: row.storage_path as string,
    uploadedBy: (row.uploaded_by as string) ?? null,
    uploadedAt: row.uploaded_at as string,
    status: row.status as DocumentStatus,
  };
}

/** ISP workflow P1: isp_configuration_readiness() → the shared readiness view. */
function mapIspReadiness(row: Record<string, unknown>): IspReadiness {
  const programId = String(row.program_id ?? "");
  const approvedAt = String(row.approved_at ?? "");
  const staff = Array.isArray(row.staff) ? (row.staff as Record<string, unknown>[]) : [];
  return computeReadiness(
    {
      id: programId,
      status: (row.status as IspProgram["status"]) ?? "draft",
      approvedAt,
      requiresAcknowledgement: Boolean(row.requires_acknowledgement),
    },
    staff.map((s) => ({ userId: String(s.user_id), name: String(s.name ?? ""), roleKey: String(s.role_key ?? "") })),
    staff
      .filter((s) => s.acknowledged_at)
      .map((s) => ({
        id: `${programId}-${String(s.user_id)}`,
        agencyId: "",
        programId,
        staffUserId: String(s.user_id),
        staffName: String(s.name ?? ""),
        acknowledgedAt: String(s.acknowledged_at),
        publishedAt: approvedAt,
      })),
  );
}

/** ISP workflow P1: active pipeline grants → a permission overlay. */
/** T454 / D68: one list_staff_assignments / add / remove row in the app shape (no dates). */
export function mapStaffAssignmentView(row: Record<string, unknown>): StaffAssignmentView {
  const text = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));
  return {
    id: String(row.id ?? ""),
    agencyId: String(row.agency_id ?? ""),
    userId: String(row.user_id ?? ""),
    kind: row.kind === "person" || (row.kind === undefined && row.individual_id) ? "person" : "house",
    siteId: text(row.site_id),
    siteName: text(row.site_name),
    individualId: text(row.individual_id),
    individualName: text(row.individual_name),
    createdAt: String(row.created_at ?? ""),
  };
}

/** T478: one list_staff_assignment_options reply in the app shape. */
export function mapStaffAssignmentOptions(reply: Record<string, unknown>): StaffAssignmentOptions {
  const list = (value: unknown) => (Array.isArray(value) ? (value as Record<string, unknown>[]) : []);
  const text = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));
  return {
    houses: list(reply.houses).map((h) => ({ id: String(h.id ?? ""), name: String(h.name ?? "") })),
    people: list(reply.people).map((p) => ({
      id: String(p.id ?? ""),
      name: String(p.name ?? ""),
      siteId: text(p.site_id),
      siteName: text(p.site_name),
    })),
  };
}

function pipelineGrantOverlay(rows: { permission_key?: unknown }[]): Partial<PermissionMap> {
  const overlay: Partial<PermissionMap> = {};
  for (const row of rows) {
    const key = String(row.permission_key ?? "");
    if (isPipelineGrantableKey(key)) overlay[key] = true;
  }
  return overlay;
}

function mapTrackableItem(row: Record<string, unknown>): TrackableItem {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    extractionId: row.extraction_id as string,
    itemType: row.item_type as TrackableItem["itemType"],
    title: row.title as string,
    detail: (row.detail as Record<string, unknown>) ?? {},
    dueDate: (row.due_date as string) ?? null,
    confidence:
      row.confidence === null || row.confidence === undefined
        ? null
        : Number(row.confidence),
    needsHumanCheck: Boolean(row.needs_human_check),
    status: row.status as TrackableItem["status"],
  };
}

/* ---------------------------------------------------------------------- */
/* Delegation template workflow mappers: snake_case RPC/table rows to     */
/* the domain types in src/delegation/delegation.ts.                     */
/* ---------------------------------------------------------------------- */

function mapDelegationTemplate(row: Record<string, unknown>): DelegationTemplate {
  return {
    id: row.id as string,
    agencyId: (row.agency_id as string) ?? null,
    name: row.name as string,
    category: row.category as DelegationTemplateCategory,
    sections: row.sections as TemplateSections,
    individualizationNote: (row.individualization_note as string) ?? "",
    active: Boolean(row.active),
  };
}

function mapDelegationTrainingMaterial(
  row: Record<string, unknown>,
): DelegationTrainingMaterial {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    assignmentId: row.assignment_id as string,
    status: row.status as DelegationTrainingMaterial["status"],
    draftContent: row.draft_content as TrainingMaterialContent,
    publishedContent: (row.published_content as TrainingMaterialContent) ?? null,
    submittedAt: (row.submitted_at as string) ?? null,
    approvedAt: (row.approved_at as string) ?? null,
    approvedBy: (row.approved_by as string) ?? null,
  };
}

function mapDelegationAcknowledgment(
  row: Record<string, unknown>,
): DelegationAcknowledgment {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    assignmentId: row.assignment_id as string,
    staffId: row.staff_id as string,
    staffName: (row.staff_name as string) ?? "",
    openedAt: (row.opened_at as string) ?? null,
    signedAt: (row.signed_at as string) ?? null,
    signatureName: (row.signature_name as string) ?? null,
    signatureMark: (row.signature_mark as string) ?? null,
  };
}

function mapPacket(row: Record<string, unknown>): AcknowledgmentPacket {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    individualId: row.individual_id as string,
    documentVersionId: row.document_version_id as string,
    whatAcknowledging: row.what_acknowledging as string,
    startsOn: String(row.starts_on).slice(0, 10),
    endsOn: row.ends_on ? String(row.ends_on).slice(0, 10) : null,
    status: row.status as AcknowledgmentPacket["status"],
  };
}

function mapAgencyRoles(agencyId: string, rows: Record<string, unknown>[]): AgencyRole[] {
  if (!rows.length) {
    return ROLE_TEMPLATES.map((template) => ({ ...template, agencyId }));
  }
  return rows.map((row) => {
    const key = String(row.template_key);
    const template = ROLE_TEMPLATES.find((item) => item.key === key);
    return {
      agencyId,
      key: (template?.key ?? key) as AgencyRole["key"],
      name: String(row.name ?? template?.name ?? key),
      shortCode: String(row.short_code ?? template?.shortCode ?? ""),
      description: template?.description ?? "",
      defaultScope: (row.scope as AgencyRole["defaultScope"]) ?? template?.defaultScope ?? "assigned",
      capability: template?.capability ?? "dsp",
      permissions: (row.permissions as PermissionMap) ?? defaultPermissions(key),
    };
  });
}

const ACK_ROW_COLUMNS =
  "id, agency_id, packet_id, user_id, staff_name, added_manually, add_reason, opened_at, signed_at, signature_name, signature_mark";
function mapAckRow(row: Record<string, unknown>): AcknowledgmentRow {
  return {
    id: row.id as string,
    agencyId: row.agency_id as string,
    packetId: row.packet_id as string,
    userId: row.user_id as string,
    staffName: row.staff_name as string,
    addedManually: Boolean(row.added_manually),
    addReason: (row.add_reason as string) ?? null,
    openedAt: (row.opened_at as string) ?? null,
    signedAt: (row.signed_at as string) ?? null,
    signatureName: (row.signature_name as string) ?? null,
    signatureMark: (row.signature_mark as string) ?? null,
  };
}

/** The sign-in function's message for a failed attempt, safe to show. */
/** A sign-in check that failed in transit (network, 5xx, timeout), not an ended session. */
function isTransientAuthError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { name, status } = error as { name?: string; status?: number };
  if (name === "AuthRetryableFetchError") return true;
  return typeof status === "number" && (status === 0 || status >= 500);
}

function isEndedSessionError(error: { code?: string } | null) {
  return error?.code === "PT401" || error?.code === "PGRST301";
}

async function passwordRecoveryError(error: unknown, fallback: string) {
  if (error instanceof FunctionsHttpError) {
    const body = await error.context.json().catch(() => null);
    if (typeof body?.error === "string") return body.error;
  }
  return fallback;
}

async function signInErrorMessage(error: unknown): Promise<string> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = JSON.parse(await (error.context as Response).text()) as { code?: string; error?: string };
      if (body.code === "throttled" && body.error) return body.error;
      if (body.code === "server_error") return LOGIN_RETRY_MESSAGE;
      // T495: the server's wrong-password answer carries a plain warning
      // when the lockout is close ("2 more tries…"). Trust only that shape.
      if (body.code === "not_recognized" && body.error?.startsWith(LOGIN_FAILED_MESSAGE)) {
        return body.error;
      }
      if (body.code === "not_recognized" || body.code === "invalid_input") return LOGIN_FAILED_MESSAGE;
    } catch {
      /* fall through to the retry message */
    }
  }
  // Anything else did not come from the function: the platform answers for it
  // when it cannot start (BOOT_ERROR). That says nothing about the password.
  return LOGIN_RETRY_MESSAGE;
}
