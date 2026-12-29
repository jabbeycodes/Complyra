import { DEFAULT_IDLE_TIMEOUT_MINUTES, validIdleTimeout } from "../security/inactivity";
import { filedDocumentAs, planExpiry, assertExpiryAfterStart, assertSameKind } from "./documentFiling";
import { agencyDay } from "./agencyDay";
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
  registerLocalShiftAuditLog,
  shiftAuditEntries,
  type LocalShiftAuditLog,
  type ShiftAuditNames,
} from "./localShiftAudit";
import {
  canChangeHousePhoneClock,
  PHONE_CLOCK_REFUSED_MESSAGE,
  seesHousePhoneClock,
  type HousePhoneClock,
} from "./housePhoneClock";
import { chartCarePlan, chartCarePlanWaiting } from "./chartCarePlan";
import { countSignatures, withSheetCounts } from "./planSignatures";
import {
  intakeDraftSaveProblem,
  normalizeIntakeDraftFields,
  type IntakeDraft,
  type IntakeDraftFields,
  type LocalIntakeDraftRow,
} from "./intakeDrafts";
import { notifyReadinessChanged } from "./readinessSignal";
import {
  cleanPersonName,
  DUPLICATE_REASON_MIN,
  findDuplicateMatches,
  findDraftDuplicateMatches,
  INTAKE_DRAFT_DUPLICATE_CONFIRMED_ACTION,
  intakeDuplicateCheckable,
  intakeDuplicateKey,
  PossibleDuplicateError,
  profileWithAdmission,
  type AdmissionDetails,
  type DuplicateMatch,
} from "./admission";
import { normalizeAgencyIdentity, type AgencyIdentity } from "./agencyIdentity";
import { buildConsentPacketPdf } from '../pdf/consentPacketPdf';
import { PACKET_ITEMS, PACKET_SECTIONS, PACKET_COPY_VERSION, itemSignature, packetSignedOn, HEALTH_SCOPE, newPacketToken, tokenHash, assertPacketDates, assertPacketTypes, validatePacketSubmission, packetSignerDate, packetFile, packetOutstanding, type ConsentPacket, type PacketCreateInput, type PacketPublicView, type PacketEvidence, type PacketChoices, type PacketSignature } from './consentPackets';
import { DEFAULT_CONSENT_TYPES, consentOnFile, assertSingleConsentActivation, consentDraftFields, assertConsentRole, canConfigureConsentTypes, canManageConsents, consentAlertEntityIds, consentAlertPairs, consentAlerts, consentStatus, isConsentInForce, isStaleConsentNotification, splitConsentPeople, validateConsentDraft, validateConsentTypes, type ConsentDraft, type ConsentRegister, type ConsentType } from "./consents";
import { RIGHTS_PACKET_COPY_VERSION, rightsCompletionFields, rightsPacketAlerts, rightsTrackingFor, validateRightsCompletion, validateRightsPacketStart, type RightsPacket, type RightsPacketCompletion } from "./rightsPackets";
import { emptyCareData, canViewCare, canViewScreening, canManageCare, canApproveCare, canAcknowledgeCare, validateCareDraft, validateScreening, overdueCare, screeningStatus, type CareAction, type CareScreeningData } from "./careScreening";
import { recheckQaItemForScoring } from "./qaAudit";
import type { Activity, Plan, Requirement } from "../domain";
import { addMarMonthHistory, SHOWCASE_REVISION } from "./demoShowcase";
import {
  activeQaAuditorGrant,
  canManageQaAuditorGrants,
  qaAuditorGrantProblem,
  withQaAuditorGrant,
  type QaAuditorGrant,
} from "./qaAuditorGrant";
import { AGENCY_ID, createEvergreenSeed, DEMO_AGENCY_CODE, type LocalDatabase } from "./seed";
import { assertChartPdf } from "./documentLimits";
import {
  AI_CONFIRM_REQUIRED,
  DEFAULT_AI_MODEL,
  validateAiModel,
  type AiConnectionCheck,
  type OperatorAgencyAiInput,
  type OperatorAiSetup,
  type OperatorNoteDraftingInput,
  DEFAULT_DRAFTING_MODEL,
  DEFAULT_MONTHLY_AI_CAP_CENTS,
} from "./operatorAi";
import {
  AI_DRAFT_MESSAGES,
  MIN_DRAFT_INPUT_WORDS,
  deterministicRawDraft,
  findNames,
  planDraft,
  pronounFromSexCode,
  verifyDraft,
  wordCount,
  type DraftContext,
  type NameEntry,
  type NameRole,
} from "./aiShiftNoteDraft";
import { LOCAL_DEMO_MODEL, type DraftShiftNoteInput, type NoteDraftingStatus, type NoteNameCheckInput, type ShiftNoteDraft } from "./aiShiftNote";
import type {
  LocalAiNoteDraft,
  LocalAgencyAiSettings,
  LocalDocumentAuditEntry,
  LocalDocumentExtraction,
} from "./seed";
import type {
  DocumentStatus,
  DocumentType,
  DocumentUpload,
  PcspBehavioralSupport,
  PcspExtraction,
  TrackableItem,
  TrackableItemType,
  AddPhysicianOrderInput,
  PhysicianOrderCategory,
  PhysicianOrderLine,
  ExtractionPage,
} from "./documents";
import {
  itemsToRow,
  mapLetterItems,
  mapLetterPhysician,
  mapLetterText,
  type LetterText,
  type PhysicianOrderRequest,
  type SaveOrderRequestInput,
  type OpenPhysicianOrderLetter,
} from "./physicianOrderLetter";
import {
  normalizeOrderCategory,
  PHYSICIAN_ORDER_CATEGORIES,
  canTransitionTrackableItem,
  canTransitionUpload,
  DOCUMENT_DIGITAL_MARK,
  DOCUMENT_TYPES,
  validateExtraction,
} from "./documents";
import {
  agencyLogoPath,
  blobToDataUrl,
  canManageAgencyLogo,
  evergreenDemoLogoBytes,
  evergreenDemoLogoDataUrl,
  validateLogoFile,
} from "./branding";
import { canEditIndividualPhoto, PHOTOGRAPH_CONSENT_TYPE, photoConsentGate, type IndividualPhoto, type PhotographConsent } from "./individualPhotos";
import { metrics } from "../domain";
import {
  appointmentChangeDetail,
  assertConsultationUpload,
  blankAppointmentStamps,
  canCompleteAppointments,
  canEditAllergies,
  canManageAppointments,
  canSeeAppointments,
  isAppointmentRemoved,
  validateAppointmentDraft,
  visibleAppointments,
  type Appointment,
  type AppointmentDraft,
} from "./appointments";
import {
  appointmentFollowUps,
  consultationAuditDetail,
  validateConsultationForm,
  type AppointmentFollowUp,
  type ConsultationForm,
  type SaveConsultationFormInput,
} from "./consultationForms";
import {
  GROUP_NAME_NEEDS_GROUP,
  SITE_GROUP_NAME_MESSAGE,
  canRenameThread,
  threadRenamedBody,
  unreadTotal,
  validateGroupName,
  SITE_GROUP_MANAGED_MESSAGE,
  assembleMessageViews,
  assembleThreadView,
  firstUnreadMessageId,
  isSiteGroup,
  siteGroupJoinedBody,
  siteGroupLeftBody,
  siteGroupMemberReasons,
  siteGroupReasonLabel,
  messageDedupeKey,
  messagePreview,
  messageSearchHits,
  MESSAGE_SEARCH_MIN,
  normalizeSearchQuery,
  sortThreads,
  systemAddedBody,
  isMessagingRole,
  validateMessageBody,
  validateRecipientIds,
  validateThreadSubject,
} from "./messaging";
import {
  computeRequirementStatus,
  isPrivileged,
  requirementStatusFromDb,
  reviewStatusLabel,
  roleLabel,
} from "./status";
import {
  PLAN_SIGNER_ROLE_KEYS,
  ROLE_TEMPLATES,
  canConfigureIspTasks,
  canConfigureIspData,
  canCreateIndividual,
  canTransferIndividual,
  canDischargeIndividual,
  canCreateSite,
  canEnterShiftNotes,
  canRecordLifeEvents,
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
  canVoidTrainingCourseCompletion,
  COURSE_COMPLETION_VOID_ROLE_KEYS,
  canAssignTrainingCourses,
  canRecordCourseAttendance,
  canRecordPersonalSpending,
  canClosePersonalSpendingMonth,
  canOfferPersonalSpendingEntryForm,
  canVoidPersonalSpendingEntry as sessionCanVoidPersonalSpendingEntry,
  capabilityForRoleKey,
  canGrantRole,
  canReadAsAuditor,
  checkRoleTemplateUpdate,
  defaultPermissions,
  hasPermission,
  hasHubTeamPermission,
  isRoleKey,
  type AgencyRole,
  type PermissionKey,
  type PermissionMap,
} from "./permissions";
import { activityLogScope, filterActivityRows } from "./activityAccess";
import { CHART_VIEW_WINDOW_MINUTES, canReadChartViews, type ChartView } from "./chartViews";
import { nativePlatform } from "../mobile/native";
import {
  ACTIVITY_LATEST_LIMIT,
  ACTIVITY_SEARCH_LIMIT,
  activityMatchesQuery,
  activityMatchesTerms,
  activitySearchNamesPerson,
  activitySearchTerms,
  activityWithholdsPerson,
  type ActivityQuery,
} from "./activityQuery";
import {
  sortLifeEvents,
  toLifeEventView,
  validateLifeEventDraft,
  validateVoidReason,
  type LifeEventDraft,
  type LifeEventRow,
} from "./lifeEvents";
import {
  canEditShiftNoteRow,
  displayStaffTitle,
  ispProgramVisibleToStaff,
  normalizeTaskTitle,
  progressNoteProblem,
  shiftDurationMinutes,
  shiftNoteTimingProblem,
  type IspProgram,
  type IspProgramView,
  type IspScoringMethod,
  type ShiftNote,
  type ShiftNoteTaskScore,
  type ShiftNoteView,
  type SiteShiftNoteView,
} from "./shiftNotes";
import {
  canEditMenuEntryRow,
  centralTodayIso,
  MEAL_SLOTS,
  AMOUNT_EATEN_OPTIONS,
  type MenuEntry,
  type MenuEntryHistory,
  type MenuEntryVersion,
} from "./menuRecords";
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
  type PersonalSpendingEntryView,
  type PersonalSpendingMonthClose,
} from "./personalSpending";
import { canResetStaffPassword, passwordResetLink, validRecoveryPassword } from "./passwordRecovery";
import {
  SIGN_IN_FAILURE_LIMIT,
  SIGN_IN_LOCK_MINUTES,
  SIGN_IN_LOCKED_MESSAGE,
  canUnlockSignIn,
  signInFailedMessage,
  type SignInLockStatus,
} from "./signInLockout";
import { accessEnded, canDeactivateStaff, type StaffAccountView, type StaffReactivation } from "./staffDeactivation";
import { assignedSiteIds, canAccessSite, isAgencyWideViewer } from "./dashboard";
import { trainingRosterEntries } from "./trainingRosterScope";
import {
  completionRefusal,
  creditFor,
  validateCompletionDate,
  validateCourseInput,
} from "../features/training/courseCatalog";
import type { ReadinessRecord, ReadinessSources } from "./readinessEvidence";
import {
  canActAtSite,
  canReadDischarged,
  canReadIndividual,
  assertCalendarDate,
  correctiveActionInScope,
  CORRECTIVE_ACTION_AGENCY_ROLES,
  dspRecipientCoversIndividual,
  staffActiveAtSite,
} from "./access";
import { assertSiteHasCapacity, countIndividualsAtSite, siteIndividualCap } from "./siteCapacity";
import {
  cleanDischargeNote,
  dischargeReasonLabel,
  dischargeReasonProblem,
  isDischarged,
  isNoticeAboutDischargedPerson,
  rowIdsForPerson,
  readmitNoteProblem,
  readmitSiteOption,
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
  houseFullMessage,
  assignedHouseIds,
  transferReasonProblem,
  transferSiteOption,
  type TransferInput,
  type TransferPreview,
  type TransferResult,
} from "./individualTransfer";
import {
  checkAddStaffAssignment,
  staffAssignmentActivityDetail,
  type AddStaffAssignmentInput,
  type StaffAssignmentOptions,
  type StaffAssignmentView,
} from "./staffAssignments";
import type {
  AcknowledgmentPacket,
  AddCertificateInput,
  AddMedDoseExceptionInput,
  AppRole,
  AssignTrainingInput,
  ChecklistAnswer,
  DelegationFormPatch,
  DelegationRecipient,
  DelegationTemplateVersion,
  DocumentVersion,
  DoseExceptionKind,
  ExpiringCertificate,
  HmWeeklyChecklist,
  IndividualRecord,
  Membership,
  CreateAgencyInput,
  CreateAgencyResult,
  AgencyStatus,
  InviteMemberInput,
  InviteMemberResult,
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
  StaffAssignment,
  StaffCertificate,
  StaffClearanceRow,
  StaffTrainingProfile,
  TrainingCountersignature,
  TrainingRequirement,
  TrainingRequirementView,
  TrainingSignoff,
  TrainingTopic,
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
  TrainingTemplateSettings,
  UpdateCertificateInput,
  UploadCertificateFileInput,
  UploadDocumentInput,
  AdoptedSignature,
  AdoptSignatureInput,
  ApplySignatureInput,
  ApplySignatureResult,
  LogSignatureAuditInput,
  SignableDocumentType,
  SignatureAuditRecord,
  SignatureEvent,
  SignatureSettings,
  UserSignature,
} from "./types";
import { blankDelegationForm, DELEGATION_ROSTER_ROWS } from "./types";
import { DEFAULT_MONTHLY_DUE } from "./monthlyChecks";
import {
  dspRatingChangedPayload,
  dspWinnerBroadcastPayload,
  dspWinnerSelfPayload,
  hmReviewChangedPayload,
  hmWinnerBroadcastPayload,
  hmWinnerSelfPayload,
  delegationReviewReadyPayload,
  delegationPublishedPayload,
  delegationAckOverduePayload,
  messageThreadDeepLink,
  shiftNoteDeepLink,
  NOTIFICATION_RECENT_WINDOW,
} from "../features/notifications/notify";
import {
  addDaysIso,
  buildHighlights,
  checklistDeadlineUtc,
  defaultRecognitionWeekStart,
  isValidRating,
  pickWinner,
  ratingLabel,
  rollingAverage,
  scoreDspWeek,
  scoreHmWeek,
} from "../recognition/scoring";
import {
  applyRenewalEvidence,
  applyRenewalFileRemovalFromList,
  applyRenewalUpload,
  canRemoveRenewalFile,
  chartFileDisplayTitle,
  renewalFileViews,
  type RenewalUploadMode,
  validateRenewalUpload,
  blankRnFields,
  allergiesChangeDetail,
  allergiesUnchanged,
  canEditCover,
  canEditExtraction,
  canSeeRenewals,
  canSignAsDelegatingRn,
  canToggleDelegation,
  canUploadRenewal,
  addMonths,
  defaultRenewals,
  emptyProfile,
  nextAllergiesStamp,
  normalizeAllergies,
  normalizeGuardianContacts,
  normalizeProfile,
  coverProfileForSave,
  coverConflicts,
  coverPatch,
  CoverSaveConflictError,
  type CoverSaveOptions,
  normalizeProviderContacts,
  isObligationActive,
  proposeFromPcsp,
  requiredForSigning,
  renewalStatus,
  sortObligations,
  staffCanSignDelegation,
  type Allergy,
  type ClinicalEvidenceKind,
  type GuardianContact,
  type IndividualProfile,
  type ObligationItem,
  type PlanStackView,
  type ProviderContact,
} from "./planStack";
import { withReadinessExclusion, withoutReadinessExclusion } from "./readinessExclusions";
import { assertReadinessItemKey, readinessItemLabel } from "./individualReadiness";
import {
  ACKNOWLEDGING_ROLE_KEYS,
  ISP_SCALES,
  computeReadiness,
  configurationGoalSummary,
  distributionStatus,
  grantOverlay,
  hasCurrentAcknowledgement,
  isPipelineGrantableKey,
  medicationsMatch,
  normalizeConfigTasks,
  planIspTasks,
  provenanceNote,
  providersMatch,
  PIPELINE_GRANT_LABELS,
  type ConfigTaskInput,
  type IspAcknowledgement,
  type IspConfigurationSource,
  type IspConfigurationView,
  type IspReadiness,
  type IspScaleKey,
  type PipelineGrantableKey,
  type StaffPermissionGrant,
  isIspConfigSourceStatus,
  configurationSourceState,
  pickConfigurationPrograms,
  publishedSummary,
  type ConfigRevisionInput,
} from "./ispConfiguration";
import {
  addDiagnosis, allergyEntry, allergyKey, blankCoverDates, diagnosisEntry, planDates, removeDiagnosis,
} from "./planPlacement";
import {
  canManageFamilyAccess,
  validateFamilyAccessGrant,
  type FamilyAccessGrant,
  type FamilyAccessGrantInput,
  type FamilyAccessLink,
  type LocalFamilyAccessRow,
  type RelationshipKind,
  type ViewerHome,
} from "./familyAccess";
import {
  DIGITAL_RECORD_MARK,
  acknowledgmentDueAt,
  instantiateDraft,
  isAcknowledgmentOverdue,
  visibleMaterialForStaff,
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
// QA-AUDIT (2026-09-14): pure checklist/scoring module + API helpers.
import {
  QA_ITEM_MAP,
  nextQaDueDate,
  qaQuarterMonths,
  qaUndecidedItems,
  raiseQaDisputeState,
  qaEvidenceCountText,
  rankQaSites,
  resolveQaDisputeState,
  scoreQaAudit,
  scoreQaItemState,
  type QaAudit,
  type QaAuditItemState,
  type QaAuditSchedule,
  type StoredQaAuditItem,
  type QaAutoVerifyContext,
  type QaRankedSite,
  type QaPhotoInput,
} from "./qaAudit";
import { expandAndVerifyQaItems } from "./qaAuditApi";
import {
  buildReconciliationChecklist,
  compareOrderExpiry,
  daysUntilReview,
  isReconciliationTrigger,
  EMPTY_ORDER_SAFETY_FIELDS,
  assertPrescriptionUpload,
  medicationStaysOnMar,
  missingScriptMessage,
  orderExpiry,
  projectOrderToMedication,
  validateOrderInput,
  validateReconciliationItems,
} from "./medicationOrders";
import { firstDueDose } from "./doseSchedule";
import {
  AllergyConflictError,
  allergyOverrideLogDetail,
  allergyWarningLogDetail,
  conflictAllergens,
  findAllergyConflicts,
} from "./medicationAllergy";
import { medicationOrderReminders } from "./medicationOrderReminders";
import {
  ALREADY_ON_RECORD,
  ALREADY_SENT,
  OWN_CERTIFICATE,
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
import { latestCertificateReminders } from "./certificateReminders";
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
  trainingHourRulesFrom,
  trainingDueOnFrom,
  validateHoursWaiverInput,
  validateTrainingLineInput,
} from "../features/training/gate";
import {
  buildSheetSnapshot,
  buildTrainingProfile,
  chartChecklistViews,
  snapshotHash,
  summarizeSheet,
  validateSessionInput,
} from "../features/training/inHomeSheet";
import {
  builtInTemplate,
  normalizeTemplateInput,
  renderTemplateTitle,
} from "../features/training/inHomeTemplate";
import {
  allLinesInitialed,
  applyDailyMedDrop,
  canEditDiagnoses,
  canEditIndividualContacts,
  canEditTrainingLine,
  canCorrectDoseMark,
  canLogDoseException,
  canLogPrnDose,
  canOverseeTraining,
  CORRECT_UNKNOWN_COUNT_MESSAGE,
  canRecordDelivery,
  canRequestTrainingCorrection,
  canSeeMeds,
  canSignTrainingAsHm,
  canReviewTrainingSheet,
  mergeTrainingLines,
  toMedicationView,
  todayIso,
  trainingLinesFromObligations,
  trainingStatus,
  type ChartFileKind,
  type Medication,
} from "./chart";
import {
  buildSiteDueItems,
  canEditAloneTime,
  computeMedDueItems,
  computeShiftNoteDueItems,
  serviceDayHasShifts,
  blockForShiftLabel,
  shiftBlocksForSite,
  consecutiveRefusals,
  alreadyMarkedDoseMessage,
  MAR_CORRECTION_REASON_MESSAGE,
  marLateRecording,
  marRecordingProblem,
  recordingCostsAPoint,
  type ScheduledDose,
  type ShiftBlockId,
} from "./dueItems";
import {
  canManageControlledCounts,
  canRemoveFromControlledCount,
  canSeeControlledCounts,
  canSignControlledCount,
  controlledCountDueItems,
  controlledCountSlots,
  controlledCountsLink,
  countDiffers,
  CountUnexplainedError,
  openControlledCountSlot,
  type ControlledCountMedication,
  type ControlledCountView,
  type StoredControlledCount,
  type SubmitControlledCountInput,
} from "./controlledCounts";
import { formatPillCount } from "../features/mobile/medcount";
import { readLocalCoverage, siteHasLocalSchedule } from "./localSchedule";
import {
  medAdminClearanceMessage,
  roleRequiresMedClearance,
} from "./medClearance";
import {
  applyLatenessPoint,
  decidePoint,
  decideWriteup,
  disputePoint,
  formatPointDate,
  latenessBalance,
  roleIsCharged,
  type LatenessBook,
  type LatenessLedger,
  type WriteupDecision,
  clockInIsLate,
  notePastGrace,
  prnFollowupStillOpen,
  recognitionAwardProblem,
  recognitionUsedThisMonth,
  type LatenessKind,
  type RecognitionAward,
} from "./lateness";
import { agencyClock, dueItemClock, medUnrecordedRowRetired, operatingReminderNotices, prnNoticeRearmDue, refreshUnmarkedDoseRows, siteHasOverdueMedDose, type ReminderMembership } from "./operatingReminders";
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
import { operatingRulesFrom, reminderBand } from "./rules";
import { canFilePerformanceRecords, canViewPerformanceRecords } from "./performanceRecords";
import { LocalRulesStore } from "./rulesStore";
import {
  daysRemaining,
  validateCertificateDates,
  validateCertificateFile,
} from "./certificates";
import {
  deriveCorrectiveActionStatus,
  sortCorrectiveActions,
  validateCorrectiveActionInput,
  type AddCorrectiveActionInput,
  type CorrectiveAction,
  type UpdateCorrectiveActionInput,
} from "./correctiveActions";
import {
  canDecideGerReport,
  formatGerDue,
  gerDeadlines,
  gerDeadlineStamps,
  canEditGerReportBody,
  canReadGerReport,
  canViewGerReports,
  gerNeedsFollowUp,
  gerSubmitNotificationTargets,
  sortGerReports,
  validateGerDraft,
  validateGerResolution,
  GER_OWN_REPORT,
  gerDecisionRefusal,
  gerOverdueKinds,
  isGerReporter,
  type GerDeadlineKind,
  type GerReport,
  type GerReportFilter,
  type GerReportDraft,
  type GerResolutionPatch,
} from "./ger";
import {
  canDismissFallPrompt,
  fallPromptDue,
  fallPromptOverdue,
  noteFallParts,
  reportCoversFall,
  sameFallDay,
  FALL_DISMISS_NEEDS_REASON,
  FALL_DISMISS_REASON_MAX,
  type FallPrompt,
} from "./fallPrompts";
import {
  ADMISSION_OWNER_SECTION,
  admissionOwnerNotice,
  canChooseAdmissionOwner,
  canOwnAdmission,
  canOwnGer,
  defaultAdmissionOwner,
  gerAssignedNotice,
  gerOverdueNotice,
  type AdmissionOwnerView,
  type GerHandoffView,
  type GerOverdueNotice,
  type OwnerCandidate,
  type OwnershipAssignment,
} from "./ownership";
import {
  canManageBehaviorPlan,
  canViewBehavior,
  validateBehaviorPlanDraft,
  type BehaviorPlan,
  type BehaviorPlanDraft,
} from "./behavior";
import {
  canCorrectHealthTrackEntry,
  canRecordHealthEntry,
  canViewHealthTrack,
  healthAlertTargets,
  healthEntryNeedsAlert,
  healthTrackTitle,
  HEALTH_TRACK_ACTIVITY_ACTIONS,
  healthTrackActivityDetail,
  isImmunizationOverdue,
  validateHealthCorrection,
  lowFluidAlertTargets,
  lowFluidDays,
  validateHealthTrackDraft,
  validateHealthVoidReason,
  type HealthTrackEntry,
  type HealthTrackEntryDraft,
  type HealthTrackAudit,
  type HealthTrackEntryHistory,
  type HealthTrackKind,
} from "./healthTrack";
import {
  sortSnapshotsOldestFirst,
  type ComplianceScore,
  type ScoreSnapshot,
} from "./complianceScore";
import {
  canCompleteMonthly,
  canConfigureMonthlyDue,
  canManageEquipment,
  drillComplete,
  ensureMonthlyCycles,
  equipmentViewForPerson,
  monthKeyFrom,
  monthLabel,
  safetyComplete,
  siteSafetyView,
  drillDateConflict,
  drillDateConflictMessage,
  normalizeMonthlyDue,
  type AdaptiveEquipment,
  type EmergencyDrill,
  type EquipmentMonthLog,
  type HomeSafetyReport,
  type SafetyLine,
} from "./monthlyChecks";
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
  applyWellWaterDefault,
  blankSiteReview,
  buildPreSurveyRow,
  canEditSiteReview,
  ensureSiteReviews,
  monthlySafetyOnFile,
  normalizeSiteFacts,
  normalizeSiteReview,
  siteFactsFrom,
  type SiteFacts,
  type SiteReview,
  type SiteReviewLineStatus,
} from "./siteReview";
import { agencyStateCode, formatSiteAddressLine, siteLocationFrom } from "./siteAddress";
import {
  buildPreSurveyPdf,
  buildSiteReviewPdf,
  preSurveyFileName,
  siteReviewFileName,
} from "../pdf/siteReviewPdf";
import {
  LOGIN_FAILED_MESSAGE,
  LOGIN_NO_MEMBERSHIP_MESSAGE,
  USERNAME_PATTERN,
  normalizeAgencyCode,
  normalizeUsername,
} from "./types";
import {
  buildAgencyCode,
  validateAgencyCodeParts,
} from "./agencyCode";
import { AgencySetupError } from "./agencySetupErrors";
import {
  ADOPTED_SIGNATURE_MARK,
  assertAdoptableSignature,
  dataUrlToBlob,
  delegationRosterRowKey,
  formatSignatureDate,
  getDeviceId,
  REAUTH_WINDOW_MS,
  ReauthRequiredError,
  signatureDocumentHash,
  suggestInitials,
} from "../features/signatures/signatureUtils";
import {
  legacyTrainingDocId,
  trainingChecklistDocId,
} from "../features/signatures/documentPayloads";

const META_KEY = "complyra-v2-meta";
const FILE_PREFIX = "complyra-v2-file:";

export interface NotificationListOptions {
  /** false = read only, skip the sweeps (default true). */
  sweep?: boolean;
}

export interface ComplyraApi {
  listConsentPackets(): Promise<ConsentPacket[]>;
  createConsentPacket(input: PacketCreateInput): Promise<string>;
  generateConsentPacket(id: string): Promise<void>;
  sendConsentPacket(id: string, expiresInDays: number): Promise<string>;
  filePaperConsentPacket(id: string, choices: PacketChoices, signer: PacketSignature, file: File): Promise<void>;
  getConsentPacketEvidence(id: string): Promise<PacketEvidence>;
  openConsentPacket(token: string): Promise<PacketPublicView>;
  signConsentPacket(token: string, choices: PacketChoices, signer: PacketSignature): Promise<PacketEvidence>;
  listRightsPackets(): Promise<import("./rightsPackets").RightsPacket[]>;
  createRightsPacket(input: { individualId: string; signerName: string }): Promise<string>;
  signRightsPacket(id: string, input: import("./rightsPackets").RightsPacketCompletion): Promise<void>;
  filePaperRightsPacket(id: string, input: import("./rightsPackets").RightsPacketCompletion, file: File): Promise<void>;
  getRightsPacketEvidence(id: string): Promise<PacketEvidence>;
  getConsents(): Promise<ConsentRegister>;
  saveConsent(draft: ConsentDraft, id?: string): Promise<string>;
  activateConsent(id: string): Promise<void>;
  revokeConsent(id: string, revokedOn: string, reason: string): Promise<void>;
  saveConsentTypes(types: ConsentType[]): Promise<void>;
  getCareScreeningData(individualId?: string): Promise<CareScreeningData>;
  mutateCareScreening(input: CareAction): Promise<void>;
  sweepCareScreening(): Promise<void>;
  /**
   * T562/T577: `{ sweep: false }` is the fast read — the stored list only,
   * without the reminder/consent sweeps that raise and retire notices. The
   * bell and the phone badge paint from it at once; the full (swept) read
   * follows on its own cadence. Omitted options keep the full read.
   */
  listNotifications(options?: NotificationListOptions): Promise<import("../features/notifications/notify").NotificationRow[]>;
  markNotificationsRead(ids: string[]): Promise<void>;
  // LIFE EVENTS — per-Individual timeline (context, not compliance: no
  // alerts; editors record/edit/void, everyone who can read the
  // Individual can view — see src/data/lifeEvents.ts).
  listLifeEvents(
    individualId: string,
  ): Promise<import("./lifeEvents").LifeEventView[]>;
  createLifeEvent(input: {
    individualId: string;
    eventDate: string;
    category: string;
    title: string;
    note?: string;
    relatedGerId?: string | null;
  }): Promise<import("./lifeEvents").LifeEventView>;
  updateLifeEvent(
    lifeEventId: string,
    patch: import("./lifeEvents").LifeEventDraft,
  ): Promise<import("./lifeEvents").LifeEventView>;
  voidLifeEvent(
    lifeEventId: string,
    reason: string,
  ): Promise<import("./lifeEvents").LifeEventView>;
  getSession(): Promise<SessionUser | null>;
  signIn(input: LoginInput): Promise<SessionUser>;
  signOut(): Promise<void>;
  // MESSAGING — staff-to-staff internal messaging (participants only;
  // auditors have no access — see src/data/messaging.ts).
  listMessageThreads(): Promise<import("./messaging").MessageThreadView[]>;
  getMessageThread(threadId: string): Promise<import("./messaging").MessageThreadDetail>;
  createMessageThread(input: {
    recipientUserIds: string[];
    subject?: string;
    body: string;
    individualId?: string | null;
  }): Promise<string>;
  sendMessage(threadId: string, body: string): Promise<import("./messaging").MessageView>;
  markThreadRead(threadId: string): Promise<void>;
  addThreadParticipant(threadId: string, userId: string): Promise<void>;
  /** T783: name a staff-started group (blank = show people's names). */
  renameMessageThread(threadId: string, name: string): Promise<void>;
  hideMessageThread(threadId: string): Promise<void>;
  listMessageContacts(): Promise<import("./messaging").MessageContact[]>;
  listIndividualMessageThreads(
    individualId: string,
  ): Promise<import("./messaging").MessageThreadView[]>;
  getMessageUnreadTotal(): Promise<number>;
  /** T594: messages in the viewer's visible conversations that contain the text. */
  searchMessages(query: string): Promise<import("./messaging").MessageSearchHit[]>;
  getSession(): Promise<SessionUser | null>;
  signIn(input: LoginInput): Promise<SessionUser>;
  signOut(): Promise<void>;
  /**
   * The signed-in person deletes their own account (Apple 5.1.1(v)): signed
   * out, sign-in removed, memberships end, contact details and saved
   * signature cleared. Records they signed are kept.
   */
  deleteMyAccount(): Promise<void>;
  // PHASE 8 FAMILY ACCESS — staff (administrator / house manager) manage a
  // read-only family view for ONE Individual; the viewer reads it through
  // getViewerHome(). Enforcement is in the database (viewer_home and the
  // viewer_account_guard policies); these calls only carry it.
  listFamilyAccess(individualId: string): Promise<import("./familyAccess").FamilyAccessGrant[]>;
  grantFamilyAccess(input: import("./familyAccess").FamilyAccessGrantInput): Promise<import("./familyAccess").FamilyAccessLink>;
  updateFamilyAccess(id: string, patch: { personName?: string; relationshipKind?: import("./familyAccess").RelationshipKind }): Promise<void>;
  renewFamilyAccessLink(id: string): Promise<import("./familyAccess").FamilyAccessLink>;
  revokeFamilyAccess(id: string, reason: string): Promise<void>;
  /** The signed-in family viewer's read-only view, or null for anyone else. */
  getViewerHome(): Promise<import("./familyAccess").ViewerHome | null>;
  changePassword(currentPassword: string, nextPassword: string): Promise<void>;
  createAgency(input: CreateAgencyInput): Promise<CreateAgencyResult>;
  assignMemberRole(
    userId: string,
    roleKey: string,
    siteId?: string | null,
    expiresOn?: string | null,
  ): Promise<void>;
  updateAgencyRole(roleKey: string, permissions: PermissionMap): Promise<void>;
  resetMemberPassword(userId: string, reason: string, confirmed: boolean): Promise<{ link: string }>;
  listStaffPasswordResets(userId: string): Promise<{ detail: string; createdAt: string }[]>;
  requestPasswordRecovery(input: Pick<LoginInput, "agencyCode" | "username">): Promise<void>;
  redeemPasswordRecovery(token: string, password: string): Promise<string>;
  /** T495: can this set-password link still be used? (Does not use it up.) */
  checkPasswordRecovery?(token: string): Promise<"ready" | "unavailable">;
  /** T495: is this staff member's sign-in locked after too many failed tries? */
  getStaffSignInLock?(userId: string): Promise<import("./signInLockout").SignInLockStatus>;
  /** T495: clear a sign-in lockout early (members.unlock_sign_in; Activity-logged). */
  unlockStaffSignIn?(userId: string): Promise<void>;
  /** T664: account status, history and what deactivating would change (members.deactivate). */
  getStaffAccountStatus(userId: string): Promise<import("./staffDeactivation").StaffAccountView>;
  /** T664: turn a leaver's sign-in off now; every record is kept (members.deactivate; Activity-logged). */
  deactivateStaff(userId: string, reason: string, confirmed: boolean): Promise<{ releasedShifts: number }>;
  /** T664: turn sign-in back on. accessEnded = their own access end date has passed. */
  reactivateStaff(userId: string, reason: string, confirmed: boolean): Promise<import("./staffDeactivation").StaffReactivation>;
  watchSessionLoss?(onLoss: () => void): () => void;
  listPendingAgencies(): Promise<PendingAgency[]>;
  /** Operator only: every agency, any status (for the Rules console). */
  listAgencies(): Promise<PendingAgency[]>;
  updateAgencyIdentity(identity: AgencyIdentity): Promise<void>;
  getIdleTimeout(agencyId: string): Promise<number | null>;
  setIdleTimeout(agencyId: string, minutes: number | null): Promise<void>;
  setAgencyStatus(agencyId: string, status: AgencyStatus): Promise<void>;
  loadWorkspace(session: SessionUser): Promise<WorkspaceView>;
  /**
   * Search the Activity log the caller may read (same scope as the
   * workspace's activity list), newest first, at most 100 entries. The
   * workspace lists only the newest entries; this finds older ones.
   */
  searchActivity?(session: SessionUser, text: string): Promise<Activity[]>;
  /**
   * The Activity log's one reader (T148/T149): the latest entries, a word
   * search, or one target's entries (e.g. a person's permission changes) —
   * always under the caller's Activity-log scope.
   */
  listActivity?(session: SessionUser, query?: ActivityQuery): Promise<Activity[]>;
  /** Records that the signed-in person opened this chart (at most once per 15 minutes). */
  recordChartView?(individualId: string): Promise<void>;
  /** Who opened which chart, newest first; administrators and auditors only. */
  listChartViews?(session: SessionUser, text?: string): Promise<ChartView[]>;
  createRequirementDraft(input: {
    individualId: string;
    title: string;
    category: Requirement["category"];
    ownerUserId: string;
    source: string;
    sourcePage: number;
    dueOn: string;
    frequency: string;
  }): Promise<void>;
  approveRequirement(id: string): Promise<void>;
  getPcspAcknowledgmentApproval(individualId: string): Promise<PcspAcknowledgmentApproval | null>;
  completeRequirement(id: string, evidence: string): Promise<void>;
  reassignRequirement(id: string, ownerUserId: string): Promise<void>;
  updateRequirement(
    id: string,
    patch: {
      title?: string;
      dueOn?: string;
      frequency?: string;
      ownerUserId?: string;
    },
  ): Promise<void>;
  uploadDocument(input: UploadDocumentInput): Promise<void>;
  getDocumentFile(versionId: string): Promise<Blob | null>;
  assignStaff(individualId: string, userId: string): Promise<void>;
  addPacketSigner(
    packetId: string,
    userId: string,
    reason: string,
  ): Promise<void>;
  markOpened(rowId: string): Promise<void>;
  signRow(
    rowId: string,
    signatureName: string,
    signatureMark: string,
  ): Promise<void>;
  /**
   * Save the cover page. With `options.baseline` (the copy the editor was
   * opened from) only the changed fields are written and the save is
   * refused with CoverSaveConflictError if someone else changed one of them
   * meanwhile (T524). Resolves with the profile as stored after the save,
   * read back from the server — never the local draft.
   */
  updateIndividualProfile(
    individualId: string,
    profile: IndividualProfile,
    options?: CoverSaveOptions,
  ): Promise<IndividualProfile>;
  /**
   * Issue #81 — narrowly scoped contact update. Only guardians (personal
   * contacts) and provider contacts are written; the rest of the profile is
   * untouched. Gated by canEditIndividualContacts (HM / PM / administrator).
   */
  updateIndividualContacts(
    individualId: string,
    patch: { guardians: GuardianContact[]; providerContacts: ProviderContact[] },
  ): Promise<void>;
  /**
   * Issue #81 — narrowly scoped diagnosis update. Only the diagnosis field is
   * written. Gated by canEditDiagnoses (nurse / PM / administrator).
   */
  updateIndividualDiagnosis(
    individualId: string,
    diagnosis: string,
  ): Promise<void>;
  /**
   * D63 — mark one required readiness item Not applicable for an
   * Individual, with a recorded reason (refused without one), or clear it
   * (`reason: null`) so the item counts again. PM / administrator only.
   */
  setReadinessExclusion(
    individualId: string,
    itemKey: string,
    reason: string | null,
  ): Promise<void>;
  /**
   * Issue #80 — ISP program + shift-note data for one Individual's chart.
   * Staff only ever receive approved programs (approve gate); DPM/admin
   * receive drafts too. Notes are the caller's visible slice.
   */
  getIspData(
    individualId: string,
    /** T690: every note in these days, for a printed record. Without it, the newest 30. */
    range?: { from: string; to: string },
  ): Promise<{
    programs: import("./shiftNotes").IspProgramView[];
    scoringMethods: import("./shiftNotes").IspScoringMethod[];
    notes: import("./shiftNotes").ShiftNoteView[];
  }>;
  /** Site-level shift-note list across the site's Individuals. */
  getSiteShiftNotes(siteId: string): Promise<SiteShiftNoteView[]>;
  /**
   * Issue #80 — create an ISP program (draft). Gated by canConfigureIspTasks
   * (PM / administrator).
   */
  createIspProgram(
    individualId: string,
    input: {
      name: string;
      planYear: string;
      effectiveOn: string;
      expiresOn: string;
      schedule: import("./shiftNotes").IspSchedule;
      maxEntriesPerDay: number;
      scoringMethodId: string;
      goalService?: string;
      completionCriteria?: string;
      scheduleComment?: string;
    },
  ): Promise<string>;
  /** Issue #80 — edit a program's header fields. Gated by canConfigureIspTasks. */
  updateIspProgram(
    programId: string,
    patch: {
      name?: string;
      effectiveOn?: string;
      expiresOn?: string;
      schedule?: import("./shiftNotes").IspSchedule;
      maxEntriesPerDay?: number;
      scoringMethodId?: string;
      goalService?: string;
      completionCriteria?: string;
      scheduleComment?: string;
    },
  ): Promise<void>;
  /**
   * Issue #80 — approve a draft program (stamps who/when). Any other approved
   * program for the same Individual + plan year is superseded so exactly one
   * program stays active. Gated by canConfigureIspTasks.
   */
  approveIspProgram(programId: string): Promise<void>;
  /**
   * Issue #80 — replace a program's task list. Gated by canConfigureIspTasks.
   * T151: tasks are kept by id (edited in place), new ones added, the rest
   * removed — every removed / added / edited task is in the Activity log.
   * A discarded program is refused (T146).
   */
  saveIspProgramTasks(
    programId: string,
    tasks: { id?: string; title: string; instructions: string }[],
  ): Promise<void>;
  /**
   * Issue #80 — create an agency ISP scoring method. Gated by
   * canConfigureIspTasks.
   */
  createIspScoringMethod(input: {
    name: string;
    levels: { caption: string; shortLabel: string; reportable: boolean }[];
  }): Promise<string>;
  /**
   * Issue #80 — create or update a shift note (noteId set = update). The
   * program must be approved. Updates are limited by canEditShiftNoteRow:
   * authors always, HM/PM/admin within scope, DSP/nurse own-only.
   * Soft-delete goes through deleteShiftNote.
   */
  saveShiftNote(input: {
    noteId?: string;
    individualId: string;
    programId: string;
    noteDate: string;
    shift: string;
    beginTime?: string;
    endTime?: string;
    location?: string;
    staffTitle?: string;
    waiverService?: string;
    signatureDataUrl?: string;
    summary: string;
    timeSpentMinutes: number | null;
    scores: { taskId: string; levelId: string; comment: string }[];
    /** AI Phase 2: the draft this new note was written from. */
    aiDraftId?: string;
  }): Promise<string>;
  /** Issue #80 — soft-delete a shift note. Same edit gate as saveShiftNote. */
  deleteShiftNote(noteId: string): Promise<void>;
  /** AI Phase 2: whether shift-note drafting is on for this agency, and under its cap. */
  getNoteDraftingStatus(): Promise<import("./aiShiftNote").NoteDraftingStatus>;
  /**
   * AI Phase 2: a checked shift-note draft from what the DSP said or typed.
   * Saves nothing as a note — the DSP edits and signs through saveShiftNote.
   */
  draftShiftNote(input: import("./aiShiftNote").DraftShiftNoteInput): Promise<import("./aiShiftNote").ShiftNoteDraft>;
  /**
   * AI Phase 2: the kinds of people (role words, never names) that text the DSP
   * is about to sign names, checked against the drafting scrubber's full name
   * list for this Individual's agency. No AI, no spend.
   */
  checkNoteNames(input: import("./aiShiftNote").NoteNameCheckInput): Promise<import("./aiShiftNoteDraft").NameRole[]>;
  /**
   * Menu records — one Individual's food entries between two dates
   * (inclusive). Live entries only: voided entries stay in the record's
   * history, not in the week view.
   */
  getMenuEntries(
    individualId: string,
    from: string,
    to: string,
  ): Promise<import("./menuRecords").MenuEntryView[]>;
  /**
   * Menu records — create or update a food entry (entryId set = update).
   * Updates are limited by canEditMenuEntryRow: the author always; house
   * managers / PMs / administrators within their scope.
   */
  saveMenuEntry(input: {
    entryId?: string;
    individualId: string;
    entryDate: string;
    mealSlot: import("./menuRecords").MealSlot;
    foodText: string;
    amountEaten: import("./menuRecords").AmountEaten;
    note?: string;
  }): Promise<string>;
  /**
   * Menu records — void an entry with a reason. A void keeps the entry and
   * its reason on the record; nothing is hard-deleted. Same edit gate as
   * saveMenuEntry.
   */
  voidMenuEntry(entryId: string, reason: string): Promise<void>;
  /**
   * Menu records — the audit read for one Individual: every preserved
   * prior version of their entries (written on each correction and void),
   * plus the voided entries themselves with their reason and voider.
   * Read-gated exactly like getMenuEntries (auditors included, read-only).
   */
  getMenuEntryHistory(
    individualId: string,
  ): Promise<import("./menuRecords").MenuEntryHistory>;
  /**
   * Issue #75 + #76 — the site Overview due-items list: typed rows for missing
   * Shift notes and unmarked scheduled meds, plus the counts the hero mirrors.
   */
  getSiteDueItems(
    siteId: string,
  ): Promise<import("./dueItems").SiteDueItemsResult>;
  /**
   * Shift accountability — per-shift rollups for one site across an ISO
   * instant range: the published shift is the accountability unit, and
   * every tracked obligation due inside its window (MAR med passes, ISP
   * data, the Shift note, menu records, checklist items) is attributed to
   * the assignee of record. Open shifts come back unowned. See
   * shiftAccountability.ts for the attribution contract.
   */
  getShiftAccountability(
    siteId: string,
    fromIso: string,
    toIso: string,
  ): Promise<import("./shiftAccountability").ShiftAccountability[]>;
  /** Issue #75 — HM alone-time windows for one Individual (read). */
  listAloneTime(
    individualId: string,
  ): Promise<import("./types").AloneTimeWindow[]>;
  /** Issue #75 — alone-time windows for every Individual at a site (read). */
  getSiteAloneTime(
    siteId: string,
  ): Promise<import("./types").AloneTimeWindowView[]>;
  /** Issue #75 — create or update an alone-time window. HM + Admin only. */
  saveAloneTimeWindow(input: {
    id?: string;
    individualId: string;
    recurrence: import("./types").AloneTimeRecurrence;
    weekday?: number | null;
    onDate?: string | null;
    startTime: string;
    endTime: string;
    note?: string;
  }): Promise<string>;
  /** Issue #75 — soft-delete an alone-time window. HM + Admin only. */
  deleteAloneTimeWindow(id: string): Promise<void>;
  /** Issue #76 — set a scheduled medication's dose times (MAR schedule). */
  setMedDoseTimes(input: {
    medicationId: string;
    doseTimes: string[];
  }): Promise<void>;
  /** Issue #76 — MAR check-off marks for one Individual on a date. */
  getMedDoseMarks(
    individualId: string,
    doseDate: string,
  ): Promise<import("./types").MedDoseMark[]>;
  /** MAR check-off marks for one Individual across an inclusive date range
   * (used by the mobile med-count countdown to burn down from a count
   * baseline). Sorted by date, then dose time. */
  getMedDoseMarksInRange(
    individualId: string,
    fromDate: string,
    toDate: string,
  ): Promise<import("./types").MedDoseMark[]>;
  /** Issue #76 — mark a scheduled dose Given / Missed / LOA / On hold.
   * A first mark recorded after the dose window ends is stamped Late and
   * requires a brief lateReason.
   * Wave 7M: a dose that already has a mark refuses a further mark attempt
   * ("Already given by …") unless the caller passes baseMarkedAt equal to
   * the stored mark's markedAt — the deliberate-correction signal that the
   * caller saw the current mark and means to change it. */
  markMedDose(input: {
    medicationId: string;
    doseDate: string;
    doseTime: string;
    status: import("./types").MedDoseMarkStatus;
    lateReason?: string;
    baseMarkedAt?: string;
    /** T616: required when correcting a recorded dose (baseMarkedAt set). */
    correctionReason?: string;
  }): Promise<void>;
  // ===== MEDICATION ORDERS + RECONCILIATION =====
  /** Prescriber orders for one Individual, newest first. */
  listMedicationOrders(
    individualId: string,
  ): Promise<import("./types").MedicationOrder[]>;
  /** T645: whether any order is active in the agency (the new-agency list's last step). */
  hasActiveMedicationOrder(): Promise<boolean>;
  /** Draft + active orders across every Individual the caller may read (review worklist + expiring report). */
  listMedicationOrderWorklist(): Promise<
    import("./types").MedicationOrderView[]
  >;
  /** Create a draft order. RN only (D61); the script may come now or later. */
  createMedicationOrder(
    input: import("./types").CreateMedicationOrderInput,
  ): Promise<import("./types").MedicationOrder>;
  /** Edit a draft order (active + discontinued orders are frozen). */
  updateMedicationOrder(
    orderId: string,
    patch: import("./types").UpdateMedicationOrderInput,
  ): Promise<import("./types").MedicationOrder>;
  /** Activate a draft order: project it onto the MAR medication list.
   * When the medication has no count on file yet, an initial count (pills
   * on hand) is required and is recorded as its first delivery/count
   * record; when a count already exists the initial count is optional.
   * T94: the chart's ACTIVE allergies are re-checked at this moment; a
   * matching order throws AllergyConflictError unless
   * `allergyOverrideReason` is given, and the override is written to the
   * order and the Activity log. */
  activateMedicationOrder(
    orderId: string,
    input?: { initialCount?: number; allergyOverrideReason?: string },
  ): Promise<import("./types").MedicationOrder>;
  /** T94: discard a DRAFT order (with an optional reason). The order stays
   * on the chart as discarded history, is logged, and never reaches the MAR. */
  discardMedicationOrder(
    orderId: string,
    reason?: string,
  ): Promise<import("./types").MedicationOrder>;
  /** Discontinue an active order and clear its dose from the MAR. */
  discontinueMedicationOrder(
    orderId: string,
    reason: string,
  ): Promise<import("./types").MedicationOrder>;
  /** D61: attach or replace the prescription (script) on a draft or active
   * order. RN only. On an active order the MAR medication links the new
   * script too; earlier scripts stay on file. */
  attachMedicationOrderScript(
    orderId: string,
    file: File,
  ): Promise<import("./types").MedicationOrder>;
  /** Completed + in-progress reconciliations for one Individual, newest first. */
  listReconciliations(
    individualId: string,
  ): Promise<import("./types").MedicationReconciliationView[]>;
  /** Start a reconciliation; seeds the checklist from active orders vs the MAR list. */
  startReconciliation(input: {
    individualId: string;
    trigger: import("./types").ReconciliationTrigger;
  }): Promise<import("./types").MedicationReconciliationView>;
  /** Replace the checklist decisions on an in-progress reconciliation. */
  saveReconciliationItems(
    reconciliationId: string,
    items: import("./types").ReconciliationItemInput[],
  ): Promise<import("./types").MedicationReconciliationView>;
  /** Nurse / PM sign-off: records the signature + note and completes the reconciliation. */
  signOffReconciliation(
    reconciliationId: string,
    input: { note: string; signatureName?: string },
  ): Promise<import("./types").MedicationReconciliationView>;
  updateObligation(
    obligationId: string,
    patch: Partial<
      Pick<
        ObligationItem,
        | "title"
        | "detail"
        | "mode"
        | "enabled"
        | "frequency"
        | "shiftPeriods"
        | "inventoryState"
        | "proposed"
      >
    >,
  ): Promise<void>;
  addProtocol(individualId: string, title: string, detail?: string): Promise<void>;
  promoteToShiftTask(
    obligationId: string,
    shiftPeriods: string[],
  ): Promise<void>;
  markObligationOpened(signatureId: string): Promise<void>;
  signObligation(
    signatureId: string,
    signatureName: string,
    signatureMark: string,
  ): Promise<void>;
  submitPlanPacket(individualId: string): Promise<void>;
  signDelegationRn(
    obligationId: string,
    signatureName: string,
    signatureMark: string,
  ): Promise<void>;
  /**
   * File evidence for a clinical renewal. `mode` defaults to "evidence":
   * the file is filed against the existing requirement and the due date
   * / overdue state do NOT change. Only `mode: "renewal"` (an explicit
   * renewal: the exam was completed on `uploadedOn`) moves the date done
   * and recomputes the next due date.
   */
  uploadRenewalEvidence(input: {
    renewalId: string;
    evidenceKind: ClinicalEvidenceKind;
    documentTitle: string;
    uploadedOn?: string;
    file?: File;
    mode?: RenewalUploadMode;
  }): Promise<void>;
  /**
   * Remove the uploaded file from a clinical renewal (manager roles or
   * the file's uploader). The renewal's dates and due state are untouched.
   */
  removeRenewalFile(renewalId: string, fileId?: string): Promise<void>;
  discontinueDelegation(input: {
    obligationId: string;
    title: string;
    file: File;
  }): Promise<void>;
  getChartFile(input: {
    type: "renewal" | "discontinue" | "training" | "version" | "consultation" | "prescription";
    id: string;
  }): Promise<{ blob: Blob; name: string } | null>;
  recordMedDelivery(input: {
    medicationId: string;
    remainingPills: number;
    pillsPerDay: number;
    countedOn?: string;
    /** Required when the count differs from the expected on-hand figure. */
    varianceReason?: string;
  }): Promise<void>;
  /** The count cannot be relied on; the next recorded count clears this. */
  markMedCountUnknown(input: { medicationId: string; reason: string }): Promise<void>;
  logPrnDose(
    medicationId: string,
    input: { pills?: number; reason: string; followUp?: string },
  ): Promise<void>;
  /** Per-dose PRN administration records for one Individual, newest first. */
  listPrnDoses(
    individualId: string,
  ): Promise<import("./types").PrnDoseLog[]>;
  /** Closes the open PRN follow-up so the repeat reminder stops. */
  recordPrnFollowup(
    medicationId: string,
    input: { indication: string; result: string },
  ): Promise<void>;
  /**
   * Adds a lateness point when this clock-in is past the saved minutes.
   * On time, or already recorded, does nothing.
   */
  noteLateClockIn(input: {
    staffId: string;
    scheduledStart: string;
    punchedAt: string;
    sourceKey: string;
  }): Promise<void>;
  /** Balances for the agency, and the details this person may see. */
  getLatenessLedger(): Promise<LatenessLedger>;
  disputeLatenessPoint(entryId: string, reason: string): Promise<void>;
  /** Keep or remove a point. Managers only, never their own. */
  decideLatenessPoint(entryId: string, remove: boolean, reason: string): Promise<void>;
  /** Issue (files the record to sign) or waive a flagged write-up. */
  decideLatenessWriteup(writeupId: string, decision: WriteupDecision): Promise<void>;
  /** Manager award. Refuses when this month's cap would be exceeded. */
  awardRecognitionPoints(input: {
    recipientId: string;
    points: number;
    reason: string;
  }): Promise<{ usedThisMonth: number; cap: number }>;
  signTrainingChecklist(
    checklistId: string,
    role: "staff" | "hm",
    signatureName: string,
    // LIFEPATH-P2: optional signature mark captured by the SignaturePad pattern (backward compat).
    opts?: { signatureMark?: string },
  ): Promise<void>;
  initialTrainingLine(
    checklistId: string,
    lineId: string,
    // LIFEPATH-P2: optional full sign-off detail for the line (backward compat).
    signoff?: LegacyLineSignoffInput,
  ): Promise<void>;
  addAdaptiveEquipment(individualId: string, name: string): Promise<void>;
  removeAdaptiveEquipment(equipmentId: string): Promise<void>;
  checkEquipmentLog(input: {
    equipmentId: string;
    monthKey: string;
    checkedOn: string;
    initials: string;
    comments?: string;
  }): Promise<void>;
  recordEmergencyDrill(input: {
    id: string;
    date: string;
    time: string;
    evacTime?: string;
    leaderName: string;
    participants: string;
    awakeOrSleep?: "awake" | "sleep" | "";
  }): Promise<void>;
  recordHomeSafety(input: { id: string; lines: SafetyLine[] }): Promise<void>;
  updateMonthlyDueSettings(input: {
    equipmentDay: number;
    drillDay: number;
    safetyDay: number;
  }): Promise<void>;
  downloadMonthlyCheck(input: {
    kind: "equipment" | "drills" | "safety";
    id: string;
    monthKey: string;
  }): Promise<{ blob: Blob; name: string }>;
  /**
   * Issue #94: printable/downloads for the rebuilt Checklists tab.
   * monthKey null = all months on file.
   */
  downloadDrillSchedule(input: {
    siteId: string;
    year: number;
    /** When set, the export is scoped to this 1-12 month. */
    month?: number | null;
  }): Promise<{ blob: Blob; name: string }>;
  downloadHmChecklists(input: {
    siteId: string;
    monthKey: string | null;
  }): Promise<{ blob: Blob; name: string }>;
  downloadServiceLogs(input: {
    siteId: string;
    monthKey: string | null;
  }): Promise<{ blob: Blob; name: string }>;
  saveSiteFacts(siteId: string, facts: Partial<SiteFacts>): Promise<void>;
  /** House phone clock: may the signed-in person clock in from their phone? */
  phoneClockAllowed(): Promise<boolean>;
  /** House phone clock switches, for Settings → Homes. */
  listHousePhoneClock(): Promise<HousePhoneClock[]>;
  setHousePhoneClock(siteId: string, enabled: boolean): Promise<void>;
  /**
   * D71 GPS clock-in: does the signed-in person's next phone punch need a
   * location (every house they work at is pinned and locked)?
   */
  clockLocationRequirement(): Promise<ClockLocationRequirement>;
  /** D71: house pins for Settings → Homes (timeclock.manage_remote_punch). */
  listHouseGpsPins(): Promise<HouseGpsPin[]>;
  setHouseGpsPin(siteId: string, input: HouseGpsPinInput): Promise<void>;
  /** D71: look an address up (free US Census geocoder); null when no match. */
  geocodeHouseAddress(addressLine: string): Promise<GeocodeMatch | null>;
  saveSiteReview(input: {
    id: string;
    reviewerName: string;
    supportCoordinator: string;
    reviewedOn: string;
    providerOwnedControlled: boolean | null;
    heightenedScrutiny: boolean | null;
    meetsIndividualNeeds: boolean | null;
    part2Verified: boolean;
    lines: Array<{ id: string; status: SiteReviewLineStatus; comment: string }>;
  }): Promise<void>;
  downloadSiteReviewPdf(siteId: string): Promise<{ blob: Blob; name: string }>;
  downloadPreSurveyPdf(siteId: string): Promise<{ blob: Blob; name: string }>;
  uploadAgencyLogo(file: File): Promise<void>;
  removeAgencyLogo(): Promise<void>;
  /** The current profile photo and the record of earlier ones, newest first. */
  listIndividualPhotos(individualId: string): Promise<IndividualPhoto[]>;
  /** Make `photo` (a square JPEG) the Individual's current profile photo. */
  addIndividualPhoto(individualId: string, photo: Blob, takenOn: string): Promise<void>;
  removeIndividualPhoto(photoId: string, reason: string): Promise<void>;
  resetWorkspace(): Promise<void>;
  createSite(input: {
    name: string;
    address: string;
    programName: string;
    managerUserId?: string | null;
  }): Promise<{ id: string }>;
  createIndividual(input: {
    fullName: string;
    dateOfBirth: string;
    siteId: string;
    goesBy?: string;
    dmhId?: string;
    file?: File;
    pageCount?: number;
    effectiveOn?: string;
    enrolledOn?: string;
    /**
     * D62: activate from this Intake draft. The draft must still be a draft;
     * on success it is marked activated (one draft, one Individual).
     */
    intakeDraftId?: string;
    /**
     * D62: the draft version (its updatedAt) the form was showing. Activation
     * is refused if the draft was saved again since, so an old copy never
     * scrubs a newer save.
     */
    intakeDraftUpdatedAt?: string;
    /**
     * Admission upgrade: the admission details captured once at intake,
     * written into the profile (cover page, contacts, consents, MAR read it).
     */
    admission?: Partial<AdmissionDetails>;
    /**
     * Admission upgrade: the "this is a different person" reason when a
     * possible duplicate (same name + date of birth, or same DMH ID) exists.
     * Without it such an admission is refused (PossibleDuplicateError).
     */
    duplicateConfirmation?: string;
  }): Promise<{ id: string; name: string }>;
  /**
   * Admission upgrade: people already in the agency with the same legal name
   * and date of birth, or the same DMH ID. Details only for people the
   * caller can read.
   */
  checkIndividualDuplicates(input: {
    fullName: string;
    dateOfBirth: string;
    dmhId?: string;
    /** T565: the draft being edited, never its own match. */
    excludeDraftId?: string | null;
  }): Promise<DuplicateMatch[]>;
  /**
   * T503: the true number of Individuals living at a site the caller can
   * reach (not just the ones the caller reads), for the capacity message.
   */
  siteIndividualCount(siteId: string): Promise<number>;
  /** D62: Intake drafts the signed-in person may see, newest first. */
  listIntakeDrafts(): Promise<IntakeDraft[]>;
  /**
   * D62: save a new draft (no id) or save changes to one. Partial details
   * are allowed; nothing here creates or touches a live Individual. Saving
   * changes needs expectedUpdatedAt (the version that was loaded); a save
   * over a newer save is refused rather than silently overwriting it.
   */
  saveIntakeDraft(input: {
    id?: string | null;
    fields: Partial<IntakeDraftFields>;
    expectedUpdatedAt?: string | null;
    /**
     * T522: the "this is a different person" reason when the draft names
     * someone already in the agency (same name + date of birth, or same
     * DMH ID). Without it such a save is refused (PossibleDuplicateError),
     * unless this draft was already confirmed for the same identity.
     */
    duplicateConfirmation?: string;
  }): Promise<IntakeDraft>;
  /** D62: discard a draft (its details are removed; the Activity entry stays). */
  discardIntakeDraft(id: string): Promise<void>;
  /**
   * T455: what the "Move to another house" screen shows before anything
   * changes — every other house (count / cap / full / staff) and counts of
   * what goes with the person and what stays (public.preview_individual_transfer).
   */
  previewIndividualTransfer(individualId: string): Promise<TransferPreview>;
  /**
   * T455: move an Individual to another house in one step
   * (public.transfer_individual): capacity checked, a reason required, the
   * person's house-stamped records re-stamped, access following the new
   * house at once, and an Activity entry naming actor / from / to / reason.
   * No dates (D68).
   */
  transferIndividual(input: TransferInput): Promise<TransferResult>;
  /**
   * T456: what the "Discharge" screen shows before anything changes — the
   * house seat, what stops (MAR, notes, assignments, delegations), what is
   * kept, and the open items by name (public.preview_individual_discharge).
   */
  previewIndividualDischarge(individualId: string): Promise<DischargePreview>;
  /**
   * T456: discharge in one step (public.discharge_individual): reason from
   * the plain list (+ note), person-level assignments off, delegations
   * ended, chart read-only, Activity entry naming actor / house / reason.
   * No dates (D68).
   */
  dischargeIndividual(input: DischargeInput): Promise<DischargeResult>;
  /** T456: houses (count / cap / full) a discharged person can come back to. */
  previewIndividualReadmission(individualId: string): Promise<ReadmitPreview>;
  /** T456: re-admit to a house with room (public.readmit_individual). */
  readmitIndividual(input: ReadmitInput): Promise<ReadmitResult>;
  /** T456: the person's discharge / re-admission history (newest first). */
  listDischargeHistory(individualId: string): Promise<DischargeHistoryRow[]>;
  /** T690: every appointment on one Individual's chart, for a printed record. Fails rather than come back short. */
  listAppointments(individualId: string): Promise<Appointment[]>;
  createAppointment(
    input: AppointmentDraft & { individualId: string },
  ): Promise<{ id: string }>;
  updateAppointment(
    appointmentId: string,
    patch: AppointmentDraft,
  ): Promise<void>;
  deleteAppointment(appointmentId: string): Promise<void>;
  completeAppointment(input: {
    appointmentId: string;
    file: File;
    comments?: string;
  }): Promise<void>;
  updateIndividualAllergies(individualId: string, allergies: Allergy[]): Promise<void>;
  recordConsultationPacketGenerated(appointmentId: string): Promise<void>;
  /** The filled consultation packet for an appointment; null when not started. */
  getConsultationForm(appointmentId: string): Promise<ConsultationForm | null>;
  /** Save a draft, or sign (final). Signing checks the agency's consultation rules. */
  saveConsultationForm(input: SaveConsultationFormInput): Promise<ConsultationForm>;
  /**
   * Follow-ups recorded on consultation forms and not yet booked, across
   * the Individuals the user can read (or one Individual's chart). Empty
   * for roles that cannot see Health. A follow-up is booked only by a live
   * appointment linked to its form (followUpForFormId). includeBooked also
   * returns the booked ones (bookedAppointmentId set).
   */
  listAppointmentFollowUps(
    individualId?: string,
    options?: { includeBooked?: boolean },
  ): Promise<AppointmentFollowUp[]>;
  // ===== LIFEPATH-P2 API (training engine) =====
  /** All training topics (checklist verbatim + A1–A6 supplemental sets). */
  listTrainingTopics(scope?: "agency" | "site"): Promise<TrainingTopic[]>;
  /**
   * Bulk-generate training requirements for a staff member (checklist per site,
   * section 6 per individual, plan-version retraining, corrective or delegation sets).
   * Idempotent: existing open requirements for the same topic/user/individual are skipped.
   */
  assignTraining(input: AssignTrainingInput): Promise<TrainingRequirement[]>;
  /** Per-staff compliance profile incl. hours, gate status, and countersignatures. */
  getStaffTrainingProfile(userId: string): Promise<StaffTrainingProfile>;
  /** "Not cleared to work alone" list across the agency (optionally filtered to a site). */
  listStaffNeedingClearance(siteId?: string): Promise<StaffClearanceRow[]>;
  /** Initial a single requirement line with the full sign-off payload (typed initials, not a checkmark). */
  initialRequirementLine(requirementId: string, input: RequirementLineSignoffInput): Promise<void>;
  /** Mark a requirement line N/A with a written reason (no blanks allowed). */
  waiveRequirementLine(requirementId: string, reason: string): Promise<void>;
  /**
   * Correction flow: an administrator or PM deletes the
   * house manager's countersignature (with a written reason) to unlock a
   * signed sheet so bad lines can be fixed. The reason is written to the
   * audit trail. The sheet must be re-signed and re-countersigned after.
   */
  requestTrainingCorrection(input: RequestTrainingCorrectionInput): Promise<void>;
  /** Whole-checklist countersignature: staff signs own sheet, then the house manager countersigns. */
  signStaffChecklist(input: {
    userId: string;
    siteId: string;
    role: "staff" | "hm";
    signatureName: string;
    signatureMark?: string;
  }): Promise<void>;
  // ===== IN-HOME TRAINING & SITE READINESS API =====
  /** The agency's current in-home checklist template (version 0 = built-in). */
  getTrainingTemplate(): Promise<TrainingTemplateSettings>;
  /** Every saved template version, newest first (history is never rewritten). */
  listTrainingTemplateVersions(): Promise<TrainingTemplateSettings[]>;
  /** Administrators save a new template version; signed sheets keep theirs. */
  saveTrainingTemplate(input: SaveTrainingTemplateInput): Promise<TrainingTemplateSettings>;
  /** Log a dated training session (staff for themselves; managers for anyone). */
  recordTrainingSession(input: RecordTrainingSessionInput): Promise<TrainingSession>;
  /** Void a session logged in error (kept for audit, no longer counted). */
  voidTrainingSession(sessionId: string, reason: string): Promise<void>;
  /**
   * House Manager (or PM/admin) returns a submitted sheet for correction:
   * clears the staff signature, reopens the flagged lines, notifies the staff member.
   */
  returnTrainingSheet(input: ReturnTrainingSheetInput): Promise<void>;
  /**
   * D41: a House Manager or RN (training.waive_hours) waives a staff member's
   * in-ratio training-hours shortfall for a period, with a required reason
   * (Activity-logged). Refused when the hours are not short.
   */
  waiveTrainingHours(input: WaiveTrainingHoursInput): Promise<TrainingHoursWaiver>;
  /** D41: revoke a waiver (same roles; reason required; Activity-logged). */
  revokeTrainingHoursWaiver(waiverId: string, reason: string): Promise<void>;
  // ===== T269 TRAINING COURSE CATALOG =====
  /**
   * The catalog as `userId` (default: the caller) sees it: visible courses
   * (drafts only for training.manage_courses holders) plus that staff
   * member's assignments and completions. Another staff member's records
   * follow the training roster read rule.
   */
  getTrainingCatalog(userId?: string): Promise<TrainingCatalog>;
  /** training.manage_courses: add (as a draft) or edit a course. Activity-logged. */
  saveTrainingCourse(input: SaveTrainingCourseInput): Promise<TrainingCourse>;
  /** training.manage_courses: publish a draft or archive a course. Activity-logged. */
  setTrainingCourseStatus(courseId: string, status: "published" | "archived"): Promise<TrainingCourse>;
  /** training.assign_courses: assign a published course to a staff member in scope. */
  assignTrainingCourse(input: AssignTrainingCourseInput): Promise<TrainingCourseAssignment>;
  /**
   * Record a completion (self-paced: by the staff member, attested;
   * in-person / HM-led: attendance by the person who led it). Its hours
   * join the in-ratio total. One standing completion per course.
   */
  recordTrainingCourseCompletion(input: RecordCourseCompletionInput): Promise<TrainingCourseCompletion>;
  /** Void a completion recorded in error (recorder or catalog manager; reason required). */
  voidTrainingCourseCompletion(completionId: string, reason: string): Promise<void>;
  /**
   * Freeze an approved sheet into an append-only record (idempotent: one
   * record per approval). Returns null while the sheet is not approved.
   */
  finalizeTrainingSheet(userId: string, siteId: string): Promise<TrainingSheetRecord | null>;
  // ===== LIFEPATH-P3 API (delegation forms) =====
  /** Create a new RN delegation of a specified nursing task (one form per individual per task). */
  createDelegation(input: {
    individualId: string;
    taskTitle: string;
    purpose: string;
    /** Optional for data compat; new forms default to the Complyrer version. */
    templateVersion?: DelegationTemplateVersion;
    procedures?: string;
    observeReportDo?: string;
    /** DSPs who receive the delegation; seeded onto the form roster. */
    recipientUserIds?: string[];
  }): Promise<{ id: string }>;
  /** DSPs whose own scope covers this Individual — the delegation recipient picker. */
  listDelegationRecipients(individualId: string): Promise<DelegationRecipient[]>;
  /** Patch fields on the delegation form (purpose, procedures, instructing RN, rescind state, …). */
  updateDelegationForm(input: {
    obligationId: string;
    patch: DelegationFormPatch;
  }): Promise<void>;
  /** A rostered staff member signs their row. The delegating RN must sign first. */
  signDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    signatureName: string;
    signatureMark: string;
    initials: string;
  }): Promise<void>;
  /** Record a per-row rescinded date on the employee roster. */
  rescindDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    rescindedDate: string;
  }): Promise<void>;
  /** Render the delegation form to PDF (Complyrer view). */
  getDelegationPdf(input: {
    obligationId: string;
  }): Promise<{ blob: Blob; name: string }>;
  // ===== LIFEPATH-P4 API (certificates) =====
  // LIFEPATH-P4 (certificates): HR certificate tracking.
  listCertificates(userId: string): Promise<StaffCertificate[]>;
  addCertificate(input: AddCertificateInput): Promise<StaffCertificate>;
  uploadCertificateFile(
    input: UploadCertificateFileInput,
  ): Promise<StaffCertificate>;
  updateCertificate(
    id: string,
    input: UpdateCertificateInput,
  ): Promise<StaffCertificate>;
  deleteCertificate(id: string): Promise<void>;
  certificatesExpiringSoon(days: number): Promise<ExpiringCertificate[]>;
  certificateFileUrl(id: string): Promise<string>;
  /** Staff send their own certificate; it changes no record until HR approves. */
  submitCertificate(input: SubmitCertificateInput): Promise<void>;
  listMyCertificateSubmissions(): Promise<CertificateSubmission[]>;
  /** HR's queue: everything waiting, plus the 30 most recent decisions. */
  listCertificateSubmissions(): Promise<CertificateSubmission[]>;
  decideCertificateSubmission(input: DecideCertificateInput): Promise<void>;
  certificateSubmissionFile(id: string): Promise<CertificateFile>;
  // ===== AUDIT-READINESS API (corrective actions) =====
  /** List the agency's corrective actions (any agency member may read). */
  /** Records behind the DMH readiness checks, limited to the viewer's homes (audit.read). */
  getReadinessSources(): Promise<ReadinessSources>;
  listCorrectiveActions(input?: {
    status?: "open" | "in_progress" | "resolved" | "overdue";
    assignedToUserId?: string;
  }): Promise<CorrectiveAction[]>;
  /** Create a corrective action (correctiveActions.manage). */
  addCorrectiveAction(input: AddCorrectiveActionInput): Promise<CorrectiveAction>;
  /** Update title/owner/due date/status (correctiveActions.manage). */
  updateCorrectiveAction(
    id: string,
    input: UpdateCorrectiveActionInput,
  ): Promise<CorrectiveAction>;
  /** Resolve an action: stamps resolved_at (correctiveActions.manage). */
  resolveCorrectiveAction(id: string): Promise<CorrectiveAction>;
  // ===== THERAP-CORE-GAPS-1 API (event reports / GER) =====
  /** Reports at one site the session may read (site scope enforced). Every match, or an error. */
  listGerReports(input: GerReportFilter): Promise<GerReport[]>;
  /** Submitted/approved reports across the session's sites (dashboard). */
  listAgencyGerReports(): Promise<GerReport[]>;
  getGerReport(id: string): Promise<GerReport | null>;
  createGerReport(draft: GerReportDraft): Promise<GerReport>;
  updateGerReport(id: string, draft: GerReportDraft): Promise<GerReport>;
  submitGerReport(id: string): Promise<GerReport>;
  reviewGerReport(
    id: string,
    decision: "approved" | "returned",
    note?: string,
  ): Promise<GerReport>;
  updateGerResolution(id: string, patch: GerResolutionPatch): Promise<GerReport>;
  /** T791: falls with an injury found in shift notes that still need an event report. */
  listFallPrompts(): Promise<FallPrompt[]>;
  /** One of them, open or closed; null when it is gone or not this person's to see. */
  getFallPrompt(id: string): Promise<FallPrompt | null>;
  /** Set one aside. A reason is required and kept. */
  dismissFallPrompt(id: string, reason: string): Promise<void>;
  /** T777: who can own the follow-up, who was told and when, and the admission owner. */
  getGerHandoff(id: string): Promise<GerHandoffView>;
  /** Overdue notices already sent about these reports; ones the caller cannot read are left out. */
  getGerOverdueNotices(ids: string[]): Promise<GerOverdueNotice[]>;
  /** Send the overdue notices for one report now. Nobody is told twice. */
  notifyGerOverdue(id: string): Promise<GerHandoffView>;
  /** T777: the Individual's named ISP admission owner, and who may be chosen. */
  getAdmissionOwner(individualId: string): Promise<AdmissionOwnerView>;
  /** T777: name the owner (program manager or administrator). Notified and logged. */
  setAdmissionOwner(individualId: string, ownerUserId: string): Promise<AdmissionOwnerView>;
  deleteGerReport(id: string): Promise<void>;
  // ===== THERAP-CORE-GAPS-1 API (behavior supports) =====
  getBehaviorPlan(individualId: string): Promise<BehaviorPlan | null>;
  saveBehaviorPlan(
    individualId: string,
    draft: BehaviorPlanDraft,
  ): Promise<BehaviorPlan>;
  // D69 (2026-12-18): the behavior log was removed — no entry methods.
  // ===== THERAP-CORE-GAPS-1 API (health trackers) =====
  /** With `range` (T690, a printed record): every entry in those days, or an error. */
  listHealthTrackEntries(input: {
    individualId: string;
    kind?: HealthTrackKind;
    range?: { from: string; to: string };
  }): Promise<HealthTrackEntry[]>;
  addHealthTrackEntry(
    individualId: string,
    draft: HealthTrackEntryDraft,
  ): Promise<HealthTrackEntry>;
  /**
   * T493: void an entry with a reason. The entry stays on the record
   * (never a hard delete) and leaves the active list and every rollup.
   */
  voidHealthTrackEntry(id: string, reason: string): Promise<void>;
  /** T493: earlier versions + voided entries for one person's tracker. */
  getHealthTrackAudit(input: {
    individualId: string;
    kind?: HealthTrackKind;
  }): Promise<HealthTrackAudit>;
  /** Correct an entry with a stated reason; the replaced version is kept. */
  correctHealthTrackEntry(
    id: string,
    draft: HealthTrackEntryDraft,
    rationale: string,
  ): Promise<HealthTrackEntry>;
  // ===== AUDIT-READINESS API (compliance score snapshots) =====
  /**
   * Record today's compliance score snapshot (agency-wide when siteId is
   * null). One snapshot per day per scope — re-saving replaces today's.
   */
  saveComplianceSnapshot(input: {
    siteId?: string | null;
    result: ComplianceScore;
  }): Promise<ScoreSnapshot>;
  /** Newest-first snapshots for the trend chart. */
  listComplianceSnapshots(
    siteId?: string | null,
    limit?: number,
  ): Promise<ScoreSnapshot[]>;
  // ===== LIFEPATH-P5 API (HM weekly checklist) =====
  /**
   * PM-only: assign this week's checklist to an HM for a home.
   * weekOf is normalized to the Sunday that opens the week.
   */
  assignWeeklyChecklist(input: {
    siteId: string;
    hmUserId: string;
    weekOf: string;
  }): Promise<HmWeeklyChecklist>;
  listWeeklyChecklists(input?: {
    siteId?: string;
    weekOf?: string;
  }): Promise<HmWeeklyChecklist[]>;
  answerChecklistItem(
    checklistId: string,
    itemKey: string,
    answer: ChecklistAnswer,
    note?: string,
  ): Promise<void>;
  addServiceLogEntry(
    checklistId: string,
    input: {
      kind: ServiceLogKind;
      detail: string;
      staffName?: string;
      dateTime?: string;
    },
  ): Promise<ServiceLogEntry>;
  removeServiceLogEntry(checklistId: string, entryId: string): Promise<void>;
  /** Recompute item 21 from training data. Called on load so the HM sees a live check. */
  refreshChecklistItem21(checklistId: string): Promise<ChecklistAnswer>;
  /** HM-only: sign the attestation and turn the checklist in (no blank items). */
  submitWeeklyChecklist(
    checklistId: string,
    signatureName: string,
  ): Promise<void>;
  /**
   * Idempotent Sunday rollover: lock prior open weeks as overdue and open a
   * fresh instance for each active HM↔site assignment. Safe to run on app
   * load (no backend cron exists); PMs can also trigger it manually.
   */
  rolloverWeeklyChecklists(): Promise<{ created: number; locked: number }>;
  exportWeeklyChecklistPdf(
    checklistId: string,
  ): Promise<{ blob: Blob; name: string }>;
  exportWeeklyServiceLogPdf(
    checklistId: string,
  ): Promise<{ blob: Blob; name: string }>;
  // ===== Controlled medication count at shift change =====
  /** The home's count: what is due now, open discrepancies, missed and recent counts. */
  getControlledCount(siteId: string): Promise<import("./controlledCounts").ControlledCountView>;
  /** First signature. Needs a fresh password check (ReauthRequiredError otherwise). */
  submitControlledCount(input: import("./controlledCounts").SubmitControlledCountInput): Promise<void>;
  /** Second signature, by a different person. */
  signControlledCount(countId: string): Promise<void>;
  resolveControlledDiscrepancy(lineId: string, finding: string): Promise<void>;
  setMedicationControlled(medicationId: string, controlled: boolean, reason?: string): Promise<void>;
  // ===== LIFEPATH-P6 API (med inventory) =====
  getMedInventory(
    individualId: string,
  ): Promise<import("./types").MedInventoryView[]>;
  getMedicationSupplyStatus(
    siteId: string,
  ): Promise<import("./types").MedSupplyStatus>;
  adjustMedInventory(input: {
    medicationId: string;
    quantityDelta: number;
    reason: string;
    countedOn?: string;
  }): Promise<void>;
  setReorderThreshold(input: {
    medicationId: string;
    lowThresholdDays: number;
  }): Promise<void>;
  acknowledgeReorderAlert(medicationId: string): Promise<void>;
  /**
   * Log a refused / held / wasted dose exception during the med pass. The
   * forecast subtracts the affected pills; the row is insert-only (corrections
   * are new rows, never edits) and the reason is written to the audit trail.
   */
  addMedDoseException(input: AddMedDoseExceptionInput): Promise<void>;
  // ===== LIFEPATH-P7 API (mileage tracking) =====
  /** Monthly mileage log for one house (month as "YYYY-MM"). */
  listMileageTrips(
    siteId: string,
    month: string,
  ): Promise<import("./types").MileageTripView[]>;
  /** Monthly totals: total miles + per-individual equal-share totals. */
  getMileageMonthlySummary(
    siteId: string,
    month: string,
    individualIds: string[],
  ): Promise<import("./mileage").MileageMonthlySummary>;
  addMileageTrip(
    input: import("./types").AddMileageTripInput,
  ): Promise<import("./types").MileageTrip>;
  updateMileageTrip(
    tripId: string,
    patch: import("./types").UpdateMileageTripInput,
  ): Promise<import("./types").MileageTrip>;
  deleteMileageTrip(tripId: string): Promise<void>;
  /** Odometer end of the most recent trip for a home (continuity prefill); null when no trips exist. */
  getLastMileageOdometerEnd(siteId: string): Promise<number | null>;
  /** Odometer end of the trip just before this one in log order; null when none (for edit validation). */
  getPreviousMileageOdometerEnd(
    siteId: string,
    tripId: string,
  ): Promise<number | null>;
  /** Yearly administrator summary: per-individual Jan–Dec totals + grand total row. */
  getMileageYearlySummary(
    siteId: string,
    year: number,
    individualIds: string[],
  ): Promise<import("./mileage").MileageYearlySummary>;
  /**
   * Agency-wide yearly summary: every program site in one table, grouped by
   * site. Same role gate as the per-site yearly summary (administrator, PM,
   * platform owner only).
   */
  getMileageYearlySummaryAllSites(
    year: number,
    sites: Array<{ siteId: string; siteName: string; individualIds: string[] }>,
  ): Promise<import("./mileage").MileageAgencyYearlySummary>;
  // ===== HOUSE CARD API (per-home petty cash ledger) =====
  /**
   * Every entry ever recorded for one home (all months, voided included),
   * in ledger order. The balance and month totals are derived client-side
   * from these rows (src/data/houseCard.ts) — the API never serves a
   * stored balance.
   */
  listHouseCardEntries(
    siteId: string,
  ): Promise<import("./houseCard").HouseCardEntryView[]>;
  /** Record one entry (credit / purchase / refund) for a home. */
  createHouseCardEntry(
    input: { siteId: string } & import("./houseCard").HouseCardEntryDraft,
  ): Promise<import("./houseCard").HouseCardEntryView>;
  /**
   * Void an entry with a reason, optionally recording its replacement in
   * the same call. Corrections stay possible after the entry's month is
   * signed closed and are marked post-close corrections.
   */
  voidHouseCardEntry(
    entryId: string,
    reason: string,
    replacement?:
      | ({ siteId: string } & import("./houseCard").HouseCardEntryDraft)
      | null,
  ): Promise<{
    voided: import("./houseCard").HouseCardEntryView;
    replacement: import("./houseCard").HouseCardEntryView | null;
  }>;
  /** Signed month closes for one home (newest month first). */
  listHouseCardMonthCloses(
    siteId: string,
  ): Promise<import("./houseCard").HouseCardMonthClose[]>;
  /** Sign a month closed with the closer's typed signature. */
  closeHouseCardMonth(input: {
    siteId: string;
    month: string;
    signatureText: string;
  }): Promise<import("./houseCard").HouseCardMonthClose>;
  // ===== PERSONAL SPENDING API (one Individual's own money) =====
  /**
   * Every entry ever recorded for one Individual (all months, voided
   * included), in ledger order with running balances, over-balance
   * marks, and post-close markers derived from the full history. The
   * balance and month totals are derived client-side from these views —
   * the API never serves a stored balance. SEPARATE from the house
   * card: no house-card entry ever appears here.
   */
  listPersonalSpendingEntries(
    individualId: string,
  ): Promise<import("./personalSpending").PersonalSpendingEntryView[]>;
  /** Record one entry (spend / deposit) in an Individual's ledger. */
  createPersonalSpendingEntry(
    input: { individualId: string } & import("./personalSpending").PersonalSpendingEntryDraft,
  ): Promise<import("./personalSpending").PersonalSpendingEntryView>;
  /**
   * Void an entry with a reason, optionally recording its replacement
   * in the same call. Corrections stay possible after the entry's month
   * is signed closed and are marked post-close corrections.
   */
  voidPersonalSpendingEntry(
    entryId: string,
    reason: string,
    replacement?:
      | ({ individualId: string } & import("./personalSpending").PersonalSpendingEntryDraft)
      | null,
  ): Promise<{
    voided: import("./personalSpending").PersonalSpendingEntryView;
    replacement: import("./personalSpending").PersonalSpendingEntryView | null;
  }>;
  /** Signed month closes for one Individual (newest month first). */
  listPersonalSpendingMonthCloses(
    individualId: string,
  ): Promise<import("./personalSpending").PersonalSpendingMonthClose[]>;
  /**
   * Sign a month closed: the closer's attestation PLUS the Individual's
   * sign-off state — either the Individual signed, or the Individual
   * was unable to sign and a second staff member signed instead (that
   * member is resolved and named on the close).
   */
  closePersonalSpendingMonth(
    input: { individualId: string } & import("./personalSpending").PersonalSpendingCloseDraft,
  ): Promise<import("./personalSpending").PersonalSpendingMonthClose>;
  // ===== SITE DETAIL API (program-site detail view, read-focused) =====
  /**
   * QA audit history for one program site (newest first). Read-only: the
   * full audit workflow lives elsewhere; the detail view shows past audits
   * and their score snapshots.
   */
  listQaAuditHistory(siteId: string): Promise<QaAuditSummary[]>;
  // ===== E-SIGNATURE API (adopt-once signatures, DocuSign-style) =====
  /**
   * The session user's adopted signature + ESIGN/UETA consent, if any.
   * The signer is ALWAYS the session user — impersonation is structurally
   * impossible because no name is ever accepted from the client at signing.
   */
  getMySignature(): Promise<AdoptedSignature | null>;
  /**
   * Adopt the session user's signature + initials. Rejects when consent is
   * not confirmed (defense in depth; the DB NOT NULL is the real gate),
   * when either image is missing, not a PNG, or over 200 KB.
   */
  adoptSignature(input: AdoptSignatureInput): Promise<AdoptedSignature>;
  /**
   * Sign one field of a document as the session user. Records a
   * tamper-evident event (hash of the canonical document content) and
   * applies the domain state change. Rejects double-signs of the same field.
   */
  applySignature(input: ApplySignatureInput): Promise<ApplySignatureResult>;
  /** Signature events recorded for one document (agency-scoped). */
  getSignatureEvents(
    documentType: SignableDocumentType,
    documentId: string,
  ): Promise<SignatureEvent[]>;
  /** Signed URL (hosted) or data URL (local) for an adopted signature image. */
  getSignatureImageUrl(path: string): Promise<string>;
  /** Which adoption methods the agency allows (default: all on). */
  getSignatureSettings(): Promise<SignatureSettings>;
  /** Administrator-only: persist the agency's adoption-method toggles. */
  updateSignatureSettings(input: SignatureSettings): Promise<SignatureSettings>;
  /**
   * 13 CSR 65-3.050 second identification component: verify the session user's
   * password and record a fresh re-auth covering REAUTH_WINDOW_MS of signing.
   * The password is verified server-side (never trusted from a client claim)
   * and never stored.
   */
  verifySigningPassword(password: string): Promise<{ reauthAt: string }>;
  /**
   * Would this session's e-initials be accepted on this training line? Throws
   * what a real stamp would throw, ReauthRequiredError included, and writes
   * nothing. Lets a caller refuse before saving the line.
   */
  checkTrainingLineSignable(input: {
    staffUserId: string;
    siteId: string;
    requirementId: string;
  }): Promise<void>;
  /**
   * Record a client-observed 13 CSR 65-3.050 audit event (login, logout, or a
   * signed-document view). Re-auth outcomes and applied signatures are logged
   * automatically; the client only reports what it alone can observe.
   */
  logSignatureAudit(input: LogSignatureAuditInput): Promise<void>;
  /**
   * 13 CSR 65-3.050 audit rows visible to the session user (their own rows;
   * hosted additionally exposes them to administrator
   * verifiers via RLS).
   */
  getSignatureAuditLog(input?: {
    documentType?: SignableDocumentType;
    documentId?: string;
  }): Promise<SignatureAuditRecord[]>;
  /**
   * RECOGNITION (winners-only). Bidirectional 1–5 ratings/reviews: exactly
   * one current record per reviewer/subject pair and direction, append-only
   * history, and the reviewed person is notified on every change.
   */
  /** DSP rates an HM (1–5). Creates or updates the single current rating. */
  submitDspHmRating(input: {
    hmUserId: string;
    rating: number;
  }): Promise<import("../recognition/recognition").DspHmRating>;
  /** The session DSP's current rating of one HM, if any. */
  getMyDspHmRating(
    hmUserId: string,
  ): Promise<import("../recognition/recognition").DspHmRating | null>;
  /** Ratings about the session HM, each with its full change history. */
  listDspHmRatingsAboutMe(): Promise<
    import("../recognition/recognition").DspHmRatingWithHistory[]
  >;
  /** HM reviews a DSP (1–5). Creates or updates the single current review. */
  submitHmDspReview(input: {
    dspUserId: string;
    rating: number;
  }): Promise<import("../recognition/recognition").HmDspReview>;
  /** The session HM's current review of one DSP, if any. */
  getMyHmDspReview(
    dspUserId: string,
  ): Promise<import("../recognition/recognition").HmDspReview | null>;
  /** Reviews about the session DSP, each with its full change history. */
  listHmDspReviewsAboutMe(): Promise<
    import("../recognition/recognition").HmDspReviewWithHistory[]
  >;
  /**
   * The session user's recognition partners: for a DSP, the HMs at their
   * shared active sites; for a house manager, the DSPs at theirs. These are
   * the only people the user can rate or review. Empty for other roles.
   */
  listRecognitionPartners(): Promise<
    Array<{ userId: string; fullName: string; roleKey: string }>
  >;
  /**
   * Managers/admins: every current rating/review pair in the agency
   * (current values only — history stays with the pair).
   */
  listRecognitionFeedback(): Promise<
    import("../recognition/recognition").RecognitionFeedback
  >;
  /** Public celebration surface: winners + highlights only. No rankings. */
  listRecognitionWinners(input?: {
    limit?: number;
  }): Promise<import("../recognition/recognition").PublicRecognitionWinner[]>;
  /**
   * Run the weekly winner selection now (idempotent; skips already-decided
   * weeks). Managers/admins only.
   */
  runWeeklyRecognition(input?: {
    weekStart?: string;
  }): Promise<import("../recognition/recognition").WeeklyRecognitionResult>;
  /* ------------------------------------------------------------------ */
  /* Delegation template workflow (local): templates → site activation →  */
  /* assignment → training review → publish → staff acknowledgment.      */
  /* ------------------------------------------------------------------ */
  /** All active common templates (+ agency-specific, if any). */
  listDelegationTemplates(): Promise<DelegationTemplate[]>;
  /** Create an agency-specific template (starts active). */
  createDelegationTemplate(input: {
    name: string;
    category: DelegationTemplateCategory;
    sections: TemplateSections;
    individualizationNote: string;
  }): Promise<DelegationTemplate>;
  /** Rename / recategorize / activate-deactivate a template. */
  updateDelegationTemplate(
    id: string,
    patch: { name?: string; category?: DelegationTemplateCategory; active?: boolean },
  ): Promise<DelegationTemplate>;
  /** Activate a template for one site. Sends no notifications. */
  activateDelegationTemplate(templateId: string, siteId: string): Promise<SiteDelegationActivation>;
  /** Deactivate a site activation (status -> "deactivated"). */
  deactivateDelegationActivation(id: string): Promise<SiteDelegationActivation>;
  /** Activations at the session user's sites (admins see all). */
  listSiteDelegationActivations(filter?: { siteId?: string }): Promise<SiteDelegationActivation[]>;
  /**
   * Assign an activation to an individual. The individual must belong to the
   * activation's site. Creates the assignment plus a draft training
   * material and notifies reviewers at the site (not all staff).
   */
  assignDelegationToIndividual(
    activationId: string,
    individualId: string,
  ): Promise<IndividualDelegationAssignment>;
  /** End an assignment (status -> "ended"). */
  endDelegationAssignment(id: string): Promise<IndividualDelegationAssignment>;
  /** Assignments at the session user's sites (admins see all). */
  listDelegationAssignments(filter?: { siteId?: string }): Promise<IndividualDelegationAssignment[]>;
  /**
   * The training material for an assignment. Reviewers see the draft at any
   * status; ordinary site staff see it only once published — null otherwise.
   */
  getDelegationTrainingMaterial(assignmentId: string): Promise<DelegationTrainingMaterial | null>;
  /** Replace the draft content (draft / in_review only). No notifications. */
  updateDelegationTrainingDraft(
    assignmentId: string,
    draft: TrainingMaterialContent,
  ): Promise<DelegationTrainingMaterial>;
  /** Move a draft to in_review (sets submittedAt). No notifications. */
  submitDelegationForReview(assignmentId: string): Promise<DelegationTrainingMaterial>;
  /**
   * Publish the training material (status -> "published"). Notifies every
   * site staff member exactly once and writes an audit entry.
   */
  approveDelegationTrainingMaterial(
    assignmentId: string,
    content: TrainingMaterialContent,
  ): Promise<DelegationTrainingMaterial>;
  /** Staff: open the published material (records openedAt). */
  openDelegationMaterial(assignmentId: string): Promise<DelegationAcknowledgment>;
  /** The caller's own acknowledgment row, or null. */
  getMyDelegationAck(assignmentId: string): Promise<DelegationAcknowledgment | null>;
  /**
   * Staff: sign their OWN acknowledgment (openedAt required; one signature
   * only). Writes an audit entry.
   */
  signDelegationAcknowledgment(
    assignmentId: string,
    signatureName: string,
    signatureMark: string,
  ): Promise<DelegationAcknowledgment>;
  /** Per-staff acknowledgment roster with overdue flags (HM/PM/RN/admin). */
  listDelegationAckStatus(assignmentId: string): Promise<DelegationAckStatusRow[]>;
  /**
   * Notify unsigned staff and site managers about past-due acknowledgments.
   * Idempotent. Returns the number of notifications actually inserted.
   */
  sweepDelegationAckOverdue(): Promise<number>;
  /* ------------------------------------------------------------------ */
  /* QA-AUDIT (2026-09-14): quarterly program-site quality assurance.   */
  /* Items the system can prove from its own records are pre-filled and */
  /* locked; the auditor scores the rest, PM/HM dispute with photo    */
  /* evidence, and the auditor resolves disputes.                       */
  /* ------------------------------------------------------------------ */
  /** Start (or reopen) a draft audit for a site + quarter (qa.schedule). */
  createQaAudit(
    siteId: string,
    year: number,
    quarter: number,
  ): Promise<QaAudit>;
  /**
   * QA AUDITOR GRANT: per-person qa.audit grants (active and revoked, newest
   * first). Administrators only.
   */
  listQaAuditorGrants(): Promise<QaAuditorGrant[]>;
  /** Grant QA auditing to an eligible person (administrator only; idempotent). */
  grantQaAuditor(staffId: string): Promise<QaAuditorGrant>;
  /** Revoke a person's QA-auditor grant (administrator only; history kept). */
  revokeQaAuditor(staffId: string): Promise<void>;
  /** Audits visible to the session user (qa.audit / audit.read / audit.export). */
  listQaAudits(filter?: {
    siteId?: string;
    year?: number;
    quarter?: number;
  }): Promise<QaAudit[]>;
  /** One audit, or null. */
  getQaAudit(id: string): Promise<QaAudit | null>;
  /** All item states for an audit (locked system items included). */
  getQaAuditItems(auditId: string): Promise<QaAuditItemState[]>;
  /**
   * Score one auditor-scored item (yes / no / na / skipped). qa.audit.
   * Throws on locked system items or while a dispute is open.
   */
  scoreQaItem(
    auditId: string,
    itemKey: string,
    result: "yes" | "no" | "na" | "skipped",
    comment: string,
  ): Promise<QaAuditItemState>;
  /**
   * Finalize the audit with the auditor's adopted signature. qa.audit.
   * Throws while any item is undecided.
   */
  finalizeQaAudit(
    auditId: string,
    signature: { name: string; mark: string },
  ): Promise<QaAudit>;
  /**
   * Challenge a scored item with a note + at least one picture or file. qa.dispute
   * (PM / HM). Locked system items cannot be disputed.
   */
  raiseQaDispute(
    auditId: string,
    itemKey: string,
    note: string,
    photos: QaPhotoInput[],
  ): Promise<QaAuditItemState>;
  /**
   * Approve or reject a dispute with a recorded reason. qa.audit.
   * Approving flips an incorrect No to Yes.
   */
  resolveQaDispute(
    auditId: string,
    itemKey: string,
    approved: boolean,
    reason: string,
  ): Promise<QaAuditItemState>;
  /** Schedules visible to the session user. */
  listQaSchedules(filter?: { siteId?: string }): Promise<QaAuditSchedule[]>;
  /** Create/update a site's QA schedule (qa.schedule). */
  upsertQaSchedule(input: {
    siteId: string;
    nextDue: string;
    assignedAuditorId?: string | null;
    assignedAuditorName?: string | null;
  }): Promise<QaAuditSchedule>;
  /** Program-site ranking by latest QA score, with trend tie-breaks. */
  getQaSiteRanking(): Promise<QaRankedSite[]>;
  /** Audits for one site, newest first. Defaults to finalized audits only. */
  getQaSiteHistory(siteId: string, includeOpen?: boolean): Promise<QaAudit[]>;
  /** Queue due/overdue schedule reminders once per day (qa.schedule). */
  sweepQaScheduleReminders(today?: string): Promise<number>;
  /* ------------------------------------------------------------------ */
  /* PCSP document-extraction pipeline: upload → extract → edit →       */
  /* approve → activate. NOTHING is tracked before approveDocument-     */
  /* Extraction(); activation hands protocol items into the delegation  */
  /* system (template → site activation → assignment → training draft). */
  /* ------------------------------------------------------------------ */
  /** Register a document upload (documents.upload). */
  registerDocumentUpload(input: {
    individualId: string;
    /** Optional — the server falls back to the individual's site when omitted. */
    siteId?: string;
    documentType: DocumentType;
    originalFilename: string;
    mimeType?: string;
    file?: Blob | null;
  }): Promise<DocumentUpload>;
  /** Uploads visible to the session user (reviewers: agency; staff: approved/activated at own sites). */
  listDocumentUploads(filter?: {
    individualId?: string;
    status?: DocumentStatus;
  }): Promise<DocumentUpload[]>;
  /** The recorded extraction + its proposed items for an upload (documents.review). */
  getDocumentExtraction(uploadId: string): Promise<{
    extraction: LocalDocumentExtraction;
    items: TrackableItem[];
  } | null>;
  /**
   * LOCAL DEMO ONLY: deterministically simulate AI extraction from a
   * built-in fixture (no network call, clearly marked simulated). Hosted
   * runs the real extract-pcsp edge function via extractDocumentUpload().
   */
  simulatePcspExtraction(uploadId: string): Promise<{
    extraction: LocalDocumentExtraction;
    items: TrackableItem[];
  }>;
  /**
   * HOSTED ONLY: invoke the extract-pcsp edge function for real AI
   * extraction. `pages` (PDFs) is the document page by page — typed pages
   * as text, scanned pages as page images; null sends `documentText` only.
   */
  extractDocumentUpload(
    uploadId: string,
    documentText: string,
    pages?: ExtractionPage[] | null,
  ): Promise<{ ok: boolean; fallbackUsed: boolean; needsAttention?: boolean }>;
  /** Edit a proposed/edited item (documents.review; status → "edited"). */
  updateTrackableItem(
    itemId: string,
    patch: {
      title: string;
      detail?: Record<string, unknown>;
      dueDate?: string | null;
      needsHumanCheck?: boolean;
    },
  ): Promise<TrackableItem>;
  /**
   * Approve the whole extraction (documents.review). THE gate: items become
   * "approved" and the upload "approved" — nothing is tracked before this.
   */
  approveDocumentExtraction(uploadId: string): Promise<void>;
  /**
   * Activate one approved item (documents.review). protocol_needs_delegation
   * items hand off into the delegation system (template → activation →
   * assignment → training draft); other types just become "activated".
   */
  activateTrackableItem(itemId: string): Promise<TrackableItem>;
  /** The Individual's standing physician orders (anyone who can read the chart). */
  listPhysicianOrders(individualId: string): Promise<PhysicianOrderLine[]>;
  /** Add an order the documents missed (documents.review). */
  addPhysicianOrder(input: AddPhysicianOrderInput): Promise<PhysicianOrderLine>;
  /** Stop an order; an equipment order also stops its monthly check (documents.review). */
  discontinuePhysicianOrder(orderId: string, reason?: string): Promise<PhysicianOrderLine>;
  /** Order letters for an Individual, newest first. */
  listPhysicianOrderRequests(individualId: string): Promise<PhysicianOrderRequest[]>;
  /** Wording of the agency's most recent letter, to pre-fill a new one. */
  latestPhysicianOrderLetterText(): Promise<LetterText | null>;
  /** Create or update an open letter; editing a printed letter returns it to draft (documents.review). */
  savePhysicianOrderRequest(input: SaveOrderRequestInput): Promise<PhysicianOrderRequest>;
  /** The letter was printed for the physician: it now awaits signature (documents.review). */
  markPhysicianOrderRequestPrinted(requestId: string): Promise<PhysicianOrderRequest>;
  /**
   * The signed copy came back. Call AFTER filing the scan on the renewal
   * (uploadRenewalEvidence, mode "renewal"): closes the letter and puts every
   * printed line on the standing order list with its signed date (documents.review).
   */
  recordPhysicianOrderSigned(requestId: string, signedOn: string, signedBy?: string): Promise<PhysicianOrderRequest>;
  /** Abandon an open letter (documents.review). */
  voidPhysicianOrderRequest(requestId: string): Promise<PhysicianOrderRequest>;
  /**
   * Printed letters still awaiting the physician's signature, across the
   * Individuals the user can read, with the agency's follow-up date (Audit Me).
   */
  listOpenPhysicianOrderLetters(): Promise<OpenPhysicianOrderLetter[]>;
  /** Retire an upload that should never be tracked (documents.review). */
  rejectDocumentUpload(uploadId: string, reason?: string): Promise<void>;
  /** Per-agency AI settings read (any agency member; carries no secrets). */
  getAgencyAiSettings(): Promise<LocalAgencyAiSettings>;
  /** Operator only: the platform AI connection and every agency's AI switch. */
  operatorAiSetup(): Promise<import("./operatorAi").OperatorAiSetup>;
  /** Operator only: the model agencies use unless they have their own. */
  operatorSetPlatformAi(defaultModel: string): Promise<void>;
  /** Operator only: turn AI on or off for an agency and choose its model. */
  operatorSetAgencyAi(input: import("./operatorAi").OperatorAgencyAiInput): Promise<void>;
  /** Operator only: a one-word test call to the AI service. */
  operatorCheckAiConnection(): Promise<import("./operatorAi").AiConnectionCheck>;
  /** Operator only: an agency's shift-note drafting switch and monthly cap. */
  operatorSetAgencyNoteDrafting(input: import("./operatorAi").OperatorNoteDraftingInput): Promise<void>;
  /** Operator only: the model shift-note drafting uses (Flash-Lite class). */
  operatorSetDraftingModel(model: string): Promise<void>;
  /** Set the AI enabled flag + model only (roles.manage; no credential is ever stored). */
  setAgencyAiSettings(input: {
    enabled: boolean;
    model: string;
  }): Promise<LocalAgencyAiSettings>;
  /**
   * Minimal Vertex AI service-account check via the extract-pcsp verify
   * action (roles.manage; hosted only — local returns a demo result).
   */
  verifyAiServiceAccount(): Promise<{
    ok: boolean;
    projectId?: string;
    error?: string;
  }>;
  /** Add a reviewer-created trackable item (documents.review; status "proposed"). */
  addTrackableItem(input: {
    extractionId: string;
    itemType: TrackableItemType;
    title: string;
    detail?: Record<string, unknown>;
    dueDate?: string | null;
    needsHumanCheck?: boolean;
  }): Promise<TrackableItem>;
  /** Remove a proposed/edited item (documents.review; status → "removed"). */
  removeTrackableItem(itemId: string): Promise<TrackableItem>;
  // ------------------------------------------------------------------
  // ISP workflow P1 (2026-12-07): one-tap Add → distribution → draft ISP
  // Data configuration → publish → acknowledge. Capability-gated
  // (documents.review / isp.configure, role default or per-person grant).
  // ------------------------------------------------------------------
  /**
   * The one-tap "Add": confirm a proposed / edited item and distribute it
   * (documents.review). No whole-extraction approval needed first.
   * Decline is removeTrackableItem().
   */
  acceptTrackableItem(itemId: string): Promise<TrackableItem>;
  /** T697: put a diagnosis or allergy that was added before this reached the chart on the chart now. */
  placeTrackableItemOnChart(itemId: string): Promise<TrackableItem>;
  /** T697: fill the cover page's BLANK plan dates from an approved PCSP. Resolves to the dates written. */
  placePlanDates(uploadId: string): Promise<{ implementationStart?: string; implementationEnd?: string }>;
  /** T699: add staff who work with this Individual now to an open signature sheet. Never removes anyone. */
  updatePacketRoster(packetId: string): Promise<void>;
  /** Undo what an added item placed (provider, DRAFT order, draft tasks). */
  removePlacedRecord(itemId: string): Promise<TrackableItem>;
  /**
   * The ISP Data configuration built from one upload: its current draft,
   * else the latest published one. Null when nothing was distributed yet.
   */
  getIspConfiguration(uploadId: string): Promise<import("./ispConfiguration").IspConfigurationView | null>;
  /** Replace the draft configuration's tasks (isp.configure; drafts only). */
  saveIspConfigurationTasks(
    programId: string,
    tasks: import("./ispConfiguration").ConfigTaskInput[],
  ): Promise<void>;
  /** Rename / re-date the draft configuration (isp.configure; drafts only). */
  updateIspConfiguration(
    programId: string,
    patch: { name: string; effectiveOn: string; expiresOn: string },
  ): Promise<void>;
  /** Publish the draft: staff must acknowledge it before entering data. */
  publishIspConfiguration(programId: string): Promise<void>;
  /**
   * T134 — the chart's PCSPs a configuration can be built from, with each
   * one's configuration state (isp.configure; the Individual in scope).
   */
  listIspConfigurationSources(
    individualId: string,
  ): Promise<import("./ispConfiguration").IspConfigurationSource[]>;
  /**
   * T134 — start a configuration from a PCSP, or open a draft revision of a
   * published one (isp.configure; the Individual in scope). Returns the
   * draft's program id; an open draft is returned as-is. Logged.
   */
  openIspConfigurationDraft(uploadId: string): Promise<string>;
  /**
   * T135 — the FIRST save of an edit to a published configuration: creates
   * the draft revision and applies the edit in one step (isp.configure; the
   * Individual in scope). Opening the editor creates nothing; a revision
   * begins only here. Refused when a revision is already open. Logged.
   */
  startIspConfigurationRevision(uploadId: string, input: import("./ispConfiguration").ConfigRevisionInput): Promise<string>;
  /**
   * T135 — discard a draft configuration or draft revision (isp.configure;
   * the Individual in scope; drafts only). A reason is required. The draft
   * moves to the terminal "discarded" status with who / when / why, is
   * logged, and the published version is untouched.
   */
  discardIspConfigurationDraft(programId: string, reason: string): Promise<void>;
  /** The signed-in staff member acknowledges a published plan and tasks. */
  acknowledgeIspProgram(programId: string): Promise<void>;
  /** HM readiness view: who acknowledged, who is still blocking. */
  getIspReadiness(programId: string): Promise<import("./ispConfiguration").IspReadiness>;
  /** Pipeline permission grants in the agency (roles.manage). */
  listPipelinePermissionGrants(): Promise<import("./ispConfiguration").StaffPermissionGrant[]>;
  /** Grant or revoke one pipeline permission for one person (roles.manage). Logged. */
  setPipelinePermissionGrant(
    staffId: string,
    permissionKey: import("./ispConfiguration").PipelineGrantableKey,
    granted: boolean,
  ): Promise<void>;
  /**
   * T454 / D68 — one staff member's CURRENT house / person assignments,
   * newest first (members.manage_assignments, role default or per-person
   * grant). Assignments are on/off: no dates.
   */
  listStaffAssignments(userId: string): Promise<import("./staffAssignments").StaffAssignmentView[]>;
  /**
   * T478 — the houses and people this staffer may be assigned TO, agency-wide
   * (same gate as addStaffAssignment), for the add pickers. Never the
   * viewer's own scoped workspace.
   */
  listStaffAssignmentOptions(userId: string): Promise<import("./staffAssignments").StaffAssignmentOptions>;
  /**
   * T454 / D68 — turn one house OR person assignment on, alongside the
   * existing ones. No start date. Never touches the membership home or other
   * rows. Logged (names the actor).
   */
  addStaffAssignment(
    input: import("./staffAssignments").AddStaffAssignmentInput,
  ): Promise<import("./staffAssignments").StaffAssignmentView>;
  /**
   * D68 — turn one assignment off, now. It leaves the current list (kept in
   * assignment history) and grants nothing from that moment. Logged (names
   * the actor). Returns the assignment as it was.
   */
  removeStaffAssignment(assignmentId: string): Promise<import("./staffAssignments").StaffAssignmentView>;
}

/**
 * Read-only summary of one QA audit for the program-site detail view.
 * `scoreJson` carries the finalized score snapshot when present; its exact
 * shape is owned by the audit workflow, so callers must read it defensively.
 */
export interface QaAuditSummary {
  id: string;
  year: number;
  quarter: number;
  status: "draft" | "in_progress" | "finalized";
  auditorName: string;
  signedAt: string | null;
  createdAt: string;
  scoreJson: unknown;
}

export type WorkspaceSite = {
  id: string;
  name: string;
  address: string;
  program: string;
  manager: string;  color: string;
  initials: string;
} & SiteFacts;

/** T456: a discharged person in the archive list. */
export type DischargedIndividualView = WorkspaceView["individuals"][number] & {
  status: "discharged";
  /**
   * Latest discharge (from the history), when the viewer reads it. No date
   * (D68): the archive shows status, reason and who, never when.
   */
  reasonLabel: string;
  note: string;
  dischargedByName: string;
};

export interface WorkspaceView {
  session: SessionUser;
  sites: WorkspaceSite[];
  /**
   * Pass 3 (simulation Phase D): the SESSION user's active HOUSE-level
   * assignment site ids (D68 retest: a person-level row never adds its
   * Individual's house) (active = startsOn <= today and (endsOn null or
   * >= today), mirroring private.can_read_site's assignment branch).
   * Feeds sitesVisibleTo so assignment-only homes appear in site lists.
   */
  assignmentSiteIds: string[];
  /**
   * D68 retest: the Individuals the SESSION user reads through an active
   * PERSON-level assignment (mirrors private.holds_person_assignment).
   * Their house is not in `sites`, so site-scoped views add these people
   * by id (individualsInScope) — the person shows; the house does not.
   */
  assignedIndividualIds?: string[];
  /**
   * T773: who works at each house now (home house or a current house-level
   * assignment), keyed by site id. Every count of a house's staff reads this
   * through staffAtHouse, so the house and its people's charts agree.
   */
  houseStaffIds?: Record<string, string[]>;
  /**
   * T456: discharged people the viewer may read (agency-wide readers and
   * holders of individuals.discharge). Never in `individuals`, house counts,
   * readiness or the scorecard; their charts open read-only.
   */
  dischargedIndividuals?: DischargedIndividualView[];
  /** T456: plan stacks for the discharged people above (the read-only chart). */
  dischargedPlanStacks?: PlanStackView[];
  individuals: {
    id: string;
    name: string;
    site: string;
    siteId: string;
    dateOfBirth: string;
    manager: string;
    initials: string;
    color: string;
    profile: IndividualProfile | null;
    photoUrl?: string | null;
    photoTakenOn?: string | null;
  }[];
  staff: {
    id: string;
    name: string;
    role: string;
    site: string;
    siteId: string | null;
    /**
     * The staff member's membership-home site NAME, resolved against the
     * full agency site set (not the viewer's access-scoped site list) —
     * directory information the Binder Board uses to label a colleague's
     * home. Null when the member has no home site, or (hosted) when the
     * site's row is not readable by this viewer.
     */
    siteName: string | null;
    email: string;
    username: string;
    appRole: AppRole;
    roleKey: string;
    expiresOn: string | null;
    hiredOn: string | null;
    /** profiles.supervisor_id — who supervises this staff member. */
    supervisorId?: string | null;
    /** Houses they are assigned to today besides their home house (rows the viewer may read). */
    assignedSiteIds?: string[];
    /** T664: absent = active. "deactivated" only appears in deactivatedStaff. */
    accountStatus?: "active" | "not_started" | "deactivated";
  }[];
  /** T664: people whose account is deactivated. Never in `staff`, so no picker or count offers them. */
  deactivatedStaff?: WorkspaceView["staff"];
  roles: AgencyRole[];
  requirements: Requirement[];
  plans: Plan[];
  activity: Activity[];
  packets: PacketDetail[];
  planStacks: PlanStackView[];
  scorecard: {
    score: number;
    total: number;
    done: number;
    overdue: number;
    dueSoon: number;
    review: number;
  };
  monthly: {
    equipment: AdaptiveEquipment[];
    equipmentLogs: EquipmentMonthLog[];
    drills: EmergencyDrill[];
    safetyReports: HomeSafetyReport[];
  };
  monthlyDue: import("./monthlyChecks").MonthlyDueSettings;
  siteReviews: SiteReview[];
  branding: { logoUrl: string | null };
}

function cloneSeed(): LocalDatabase {
  return structuredClone(createEvergreenSeed());
}

/**
 * The interactive demo's store: the base seed plus the history that only
 * makes sense on screen (a month of MAR marks behind the month view).
 */
function demoSeed(): LocalDatabase {
  const db = cloneSeed();
  addMarMonthHistory(db);
  return db;
}

export class MemoryStore {
  db: LocalDatabase;
  files = new Map<string, { mime: string; bytes: ArrayBuffer }>();
  sessionUserId: string | null = null;
  /**
   * 13 CSR 65-3.050 second-ID-component state (local/demo path): userId ->
   * ISO timestamp of the last password re-entry for the signing ceremony.
   * Deliberately NOT persisted (not part of db): a fresh browser session
   * always starts with no re-auth, so a stolen device cannot sign on old
   * re-entry. The hosted path keeps this server-side in signature_reauth.
   */
  signingReauthAt = new Map<string, string>();

  constructor(db?: LocalDatabase) {
    this.db = db ?? cloneSeed();
  }
}

const browserStore = new MemoryStore(demoSeed());
let hydrated = false;

async function persistMeta(store: MemoryStore) {
  persistMetaNow(store);
}

/** persistMeta without the promise: throws when the browser refuses the write. */
function persistMetaNow(store: MemoryStore) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(
    META_KEY,
    JSON.stringify({ db: store.db, sessionUserId: store.sessionUserId }),
  );
}

async function persistFile(path: string, file: File) {
  if (typeof indexedDB === "undefined") {
    browserStore.files.set(path, {
      mime: file.type || "application/pdf",
      bytes: await file.arrayBuffer(),
    });
    return;
  }
  const bytes = await file.arrayBuffer();
  browserStore.files.set(path, {
    mime: file.type || "application/pdf",
    bytes,
  });
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open("complyra-files", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("files")) {
        req.result.createObjectStore("files");
      }
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("files", "readwrite");
      tx.objectStore("files").put({ mime: file.type || "application/pdf", bytes }, path);
      tx.oncomplete = () => {
        req.result.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
  });
}

function seedDemoLogoPath(store: MemoryStore) {
  const agency = store.db.agencies.find((row) => row.id === AGENCY_ID);
  if (!agency || agency.logoPath === null) return;
  if (!agency.logoPath) agency.logoPath = agencyLogoPath(AGENCY_ID);
}

async function readStoredFile(store: MemoryStore, path: string) {
  const memory = store.files.get(path);
  if (memory) return new Blob([memory.bytes], { type: memory.mime });
  return readFile(path);
}

async function logoDataUrlFor(store: MemoryStore, agencyId: string) {
  seedDemoLogoPath(store);
  const agency = store.db.agencies.find((row) => row.id === agencyId);
  if (!agency?.logoPath) return null;
  const blob = await readStoredFile(store, agency.logoPath);
  if (blob && blob.size > 0) return blobToDataUrl(blob);
  if (agency.id === AGENCY_ID && agency.logoPath === agencyLogoPath(AGENCY_ID)) {
    const bytes = evergreenDemoLogoBytes();
    store.files.set(agency.logoPath, {
      mime: "image/png",
      bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    });
    return evergreenDemoLogoDataUrl();
  }
  return null;
}

/**
 * Packet evidence (a signed consent / rights packet PDF, or a scanned paper
 * packet up to 4 MB — PR #241) lives in the file store (IndexedDB), like
 * every other uploaded file. Only a stub — name and type, empty base64 —
 * stays in the metadata record. Inline base64 in that one localStorage
 * record overflowed the browser's ~5 MB quota after a single branded
 * packet PDF or paper scan ("Setting the value of 'complyra-v2-meta'
 * exceeded the quota"), so signing and filing failed in the demo
 * workspace. Stubs written before this change that still carry inline
 * base64 keep working: they are returned as stored.
 */
function packetEvidencePath(kind: "consent" | "rights", id: string) {
  return `packet-evidence/${kind}/${id}`;
}

function packetEvidenceStub(evidence: PacketEvidence): PacketEvidence {
  return { name: evidence.name, mime: evidence.mime, base64: "" };
}

/**
 * The evidence writer. A seam so tests can force the file-store write to
 * fail and prove packet completion is failure-atomic (PR #252 review).
 */
export const packetEvidenceWriter = {
  write: (path: string, file: File): Promise<void> => persistFile(path, file),
};

async function storePacketEvidenceBytes(
  kind: "consent" | "rights",
  id: string,
  evidence: PacketEvidence,
): Promise<void> {
  const binary = atob(evidence.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  await packetEvidenceWriter.write(
    packetEvidencePath(kind, id),
    new File([bytes], evidence.name, { type: evidence.mime }),
  );
}

async function loadPacketEvidence(
  kind: "consent" | "rights",
  id: string,
  stored: PacketEvidence,
): Promise<PacketEvidence | null> {
  if (stored.base64) return structuredClone(stored);
  const blob = await readFile(packetEvidencePath(kind, id));
  if (!blob) return null;
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return { name: stored.name, mime: stored.mime, base64: btoa(binary) };
}

async function readFile(path: string): Promise<Blob | null> {
  const memory = browserStore.files.get(path);
  if (memory) return new Blob([memory.bytes], { type: memory.mime });
  if (typeof indexedDB === "undefined") return null;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("complyra-files", 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("files")) {
        req.result.createObjectStore("files");
      }
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const tx = req.result.transaction("files", "readonly");
      const get = tx.objectStore("files").get(path);
      get.onsuccess = () => {
        const row = get.result as { mime: string; bytes: ArrayBuffer } | undefined;
        req.result.close();
        resolve(row ? new Blob([row.bytes], { type: row.mime }) : null);
      };
      get.onerror = () => reject(get.error);
    };
  });
}

/**
 * D68: mirror migration 20261218140000 for persisted local stores.
 * Ended rows (endsOn < today) and duplicate current rows move to
 * staffAssignmentHistory and leave db.assignments; remaining current rows
 * have endsOn cleared and any future startsOn clamped to today.
 */
export function normalizeLocalAssignments(
  db: LocalDatabase,
  today = centralTodayIso(),
): boolean {
  const rows = db.assignments ?? [];
  const history = (db.staffAssignmentHistory ??= []);
  const seenHistory = new Set(history.map((h) => h.id));
  const seenCurrent = new Set<string>();
  const kept: StaffAssignment[] = [];
  let changed = false;

  const archive = (
    row: StaffAssignment,
    reason: "migrated_ended" | "migrated_duplicate",
  ) => {
    if (seenHistory.has(row.id)) return;
    seenHistory.add(row.id);
    history.push({
      id: row.id,
      agencyId: row.agencyId,
      userId: row.userId,
      individualId: row.individualId,
      siteId: row.siteId,
      removedAt: new Date().toISOString(),
      removedBy: null,
      reason,
    });
  };

  for (const row of rows) {
    if (row.endsOn && row.endsOn < today) {
      archive(row, "migrated_ended");
      changed = true;
      continue;
    }
    const target = row.individualId
      ? `person:${row.individualId}`
      : `house:${row.siteId ?? ""}`;
    const key = `${row.agencyId}:${row.userId}:${target}`;
    if (seenCurrent.has(key)) {
      archive(row, "migrated_duplicate");
      changed = true;
      continue;
    }
    seenCurrent.add(key);
    if (row.endsOn !== null) {
      row.endsOn = null;
      changed = true;
    }
    if (!row.startsOn || row.startsOn > today) {
      row.startsOn = today;
      changed = true;
    }
    kept.push(row);
  }

  if (changed) {
    db.assignments = kept;
  }
  return changed;
}

async function hydrate() {
  if (hydrated) return;
  hydrated = true;
  if (typeof localStorage === "undefined") return;
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as {
      db: LocalDatabase;
      sessionUserId: string | null;
    };
    if (parsed?.db?.agencies?.length) {
      // An older saved demo has no walkthrough records. Reload the seed once
      // so mileage, notes, and print packets show up without a manual reset.
      if ((parsed.db.showcaseRevision ?? 0) < SHOWCASE_REVISION) {
        browserStore.db = demoSeed();
        const sessionUserId = parsed.sessionUserId;
        const stillThere = sessionUserId
          ? browserStore.db.profiles.some((profile) => profile.id === sessionUserId)
          : false;
        browserStore.sessionUserId = stillThere ? sessionUserId : null;
        void persistMeta(browserStore);
        return;
      }
      browserStore.db = parsed.db;
      browserStore.sessionUserId = parsed.sessionUserId;
      for (const membership of browserStore.db.memberships) {
        membership.roleKey = membership.roleKey ?? membership.role;
        membership.expiresOn = membership.expiresOn ?? null;
      }
      for (const agency of browserStore.db.agencies) {
        agency.status = agency.status ?? "active";
        agency.agencyCode = normalizeAgencyCode(agency.agencyCode);
        agency.monthlyDue = normalizeMonthlyDue(agency.monthlyDue);
      }
      if (!browserStore.db.agencyRoles?.length) {
        browserStore.db.agencyRoles = browserStore.db.agencies.flatMap((agency) =>
          ROLE_TEMPLATES.map((template) => ({ ...template, agencyId: agency.id })),
        );
      }
      browserStore.db.obligations = browserStore.db.obligations ?? [];
      browserStore.db.obligationSignatures =
        browserStore.db.obligationSignatures ?? [];
      browserStore.db.packetSubmissions = browserStore.db.packetSubmissions ?? [];
      browserStore.db.clinicalRenewals = browserStore.db.clinicalRenewals ?? [];
      browserStore.db.delegationTemplates = browserStore.db.delegationTemplates ?? [];
      browserStore.db.siteDelegationActivations = browserStore.db.siteDelegationActivations ?? [];
      browserStore.db.individualDelegationAssignments = browserStore.db.individualDelegationAssignments ?? [];
      browserStore.db.delegationTrainingMaterials = browserStore.db.delegationTrainingMaterials ?? [];
      browserStore.db.delegationAcknowledgments = browserStore.db.delegationAcknowledgments ?? [];
      browserStore.db.chartFiles = browserStore.db.chartFiles ?? [];
      browserStore.db.medications = browserStore.db.medications ?? [];
      browserStore.db.medicationDeliveries = browserStore.db.medicationDeliveries ?? [];
      browserStore.db.trainingChecklists = browserStore.db.trainingChecklists ?? [];
      browserStore.db.adaptiveEquipment = browserStore.db.adaptiveEquipment ?? [];
      browserStore.db.equipmentMonthLogs = browserStore.db.equipmentMonthLogs ?? [];
      browserStore.db.emergencyDrills = browserStore.db.emergencyDrills ?? [];
      browserStore.db.homeSafetyReports = browserStore.db.homeSafetyReports ?? [];
      browserStore.db.siteReviews = browserStore.db.siteReviews ?? [];
      // MESSAGING: collections for workspaces saved before staff messaging.
      browserStore.db.messageThreads = browserStore.db.messageThreads ?? [];
      browserStore.db.messageParticipants =
        browserStore.db.messageParticipants ?? [];
      browserStore.db.messages = browserStore.db.messages ?? [];
      // AUDIT-READINESS (2026-09-14): new collections for older stored DBs.
      browserStore.db.correctiveActions = browserStore.db.correctiveActions ?? [];
      browserStore.db.complianceSnapshots = browserStore.db.complianceSnapshots ?? [];
      // THERAP-CORE-GAPS-1: new collections for older stored DBs.
      browserStore.db.gerReports = browserStore.db.gerReports ?? [];
      browserStore.db.behaviorPlans = browserStore.db.behaviorPlans ?? [];
      browserStore.db.healthTrackEntries = browserStore.db.healthTrackEntries ?? [];
      browserStore.db.staffAssignmentHistory = browserStore.db.staffAssignmentHistory ?? [];
      const assignmentsNormalized = normalizeLocalAssignments(browserStore.db);
      seedDemoLogoPath(browserStore);
      for (const item of browserStore.db.obligations) {
        item.delegatingRnUserId = item.delegatingRnUserId ?? null;
        item.rnSignedAt = item.rnSignedAt ?? null;
        item.rnSignatureName = item.rnSignatureName ?? null;
        item.rnSignatureMark = item.rnSignatureMark ?? null;
        item.discontinuedAt = item.discontinuedAt ?? null;
        item.discontinueFileId = item.discontinueFileId ?? null;
        item.discontinueTitle = item.discontinueTitle ?? null;
      }
      for (const row of browserStore.db.clinicalRenewals) {
        row.fileId = row.fileId ?? null;
      }
      if (assignmentsNormalized) {
        void persistMeta(browserStore);
      }
    }
  } catch {
    /* Keep the fictional seed if stored state cannot be read. */
  }
}

function currentSession(store: MemoryStore): SessionUser | null {
  if (!store.sessionUserId) return null;
  const profile = store.db.profiles.find((p) => p.id === store.sessionUserId);
  const membership = store.db.memberships.find(
    (m) => m.userId === store.sessionUserId,
  );
  if (!profile || !membership || profile.deactivatedAt) return null;
  if (membership.expiresOn && membership.expiresOn < todayIso()) return null;
  const agency = store.db.agencies.find((row) => row.id === membership.agencyId);
  if (!agency) return null;
  return {
    userId: profile.id,
    email: profile.email,
    username: profile.username,
    fullName: profile.fullName,
    jobTitle: profile.jobTitle,
    role: membership.role,
    roleKey: membership.roleKey ?? membership.role,
    agencyId: agency.id,
    agencyName: agency.name,
    agencyIdentity: normalizeAgencyIdentity(agency),
    agencyCode: agency.agencyCode,
    siteId: membership.siteId,
    mustChangePassword: profile.mustChangePassword,
    expiresOn: membership.expiresOn ?? null,
    permissions: withQaAuditorGrant(
      {
        ...permissionsFor(store, membership.agencyId, membership.roleKey ?? membership.role),
        // ISP workflow P1: per-person grants of the pipeline permissions.
        ...grantOverlay(store.db.staffPermissionGrants ?? [], membership.agencyId, profile.id),
      },
      membership.roleKey ?? membership.role,
      Boolean(activeQaAuditorGrant(
        (store.db.qaAuditorGrants ?? []).filter((g) => g.agencyId === membership.agencyId),
        profile.id,
      )),
    ),
    platformAdmin: Boolean(profile.platformAdmin),
    agencyStatus: agency.status ?? "active",
    agencyProvisionedBy: agency.provisionedBy,
  };
}

function permissionsFor(store: MemoryStore, agencyId: string, roleKey: string): PermissionMap {
  const configured = (store.db.agencyRoles ?? []).find(
    (row) => row.agencyId === agencyId && row.key === roleKey,
  );
  return {
    ...defaultPermissions(roleKey),
    ...(configured?.permissions ?? {}),
  };
}

function rolesFor(store: MemoryStore, agencyId: string): AgencyRole[] {
  const existing = (store.db.agencyRoles ?? []).filter((row) => row.agencyId === agencyId);
  if (existing.length) return existing;
  return ROLE_TEMPLATES.map((template) => ({ ...template, agencyId }));
}

function assertSession(store: MemoryStore): SessionUser {
  const session = currentSession(store);
  if (!session) throw new Error("Sign in to continue.");
  return session;
}

function assertPrivileged(session: SessionUser) {
  if (!isPrivileged(session.role)) {
    throw new Error("You do not have permission to do that.");
  }
}

function assertCan(session: SessionUser, key: PermissionKey) {
  if (!hasPermission(session, key)) {
    throw new Error("You do not have permission to do that.");
  }
}

/**
 * AUDITOR-NAV (wave 7U): training-roster READS (clearance list + another
 * staffer's training profile) — hr.view_staff holders, or the auditor on
 * its read path. Writes (initial/waive/assign/correct) keep their own gates.
 */
/** Training roster / cross-profile read: canViewTrainingRoster
 *  (hr.view_staff, the PM, the auditor read path) or a training-oversight
 *  role (batch 25). */
function assertTrainingRosterRead(session: SessionUser) {
  // D41: an RN (training.waive_hours) must reach the shortfall to waive it.
  if (
    !canViewTrainingRoster(session) &&
    !canOverseeTraining(session.roleKey) &&
    !canWaiveTrainingHours(session)
  ) {
    throw new Error("You do not have permission to do that.");
  }
}

/** MESSAGING gate: messages.use permission, auditors always excluded. */
function assertMessaging(session: SessionUser) {
  if (!canUseMessaging(session)) {
    throw new Error("You do not have permission to do that.");
  }
}

function assertAiOperator(store: MemoryStore) {
  const session = assertSession(store);
  if (!session.platformAdmin) throw new Error("Only the Complyrer operator can manage AI settings.");
  return session;
}

function localDefaultAiModel(db: LocalDatabase) {
  return db.platformAiSettings?.defaultModel ?? DEFAULT_AI_MODEL;
}

function recordAiChange(
  store: MemoryStore,
  actor: string,
  agencyId: string | null,
  change: Record<string, unknown>,
) {
  (store.db.aiSettingsChanges ??= []).push({
    id: crypto.randomUUID(),
    agencyId,
    actor,
    change,
    at: new Date().toISOString(),
  });
}

function assertPlatformOperator(session: SessionUser) {
  if (!session.platformAdmin) {
    throw new Error("Only the Complyrer operator can manage AI settings.");
  }
}

/**
 * DELEGATION — site scoping for the delegation workflow.
 *
 * Agency administrators (and the platform operator) see every agency site.
 * Everyone else sees their own sites: a fixed siteId narrows to that site;
 * program-scoped roles (program manager) without a fixed site cover
 * the agency's sites, which are their program's sites in this demo data.
 * Returns null for "all sites".
 */
function delegationSiteScope(session: SessionUser): string[] | null {
  if (isAgencyWideViewer(session)) return null;
  return session.siteId ? [session.siteId] : [];
}

function accessibleIndividual(store: MemoryStore, session: SessionUser, id: string) {
  const person = store.db.individuals.find((row) => row.id === id);
  if (!person || !canReadIndividual(session, person, store.db.assignments, store.db.individuals)) {
    throw new Error("Individual not found or outside your assigned access.");
  }
  return person;
}

/**
 * Correction-path access, mirroring the database RPCs
 * (correct_health_track_entry): the caller must be
 * able to read the Individual at their own sites OR hold the nurse role,
 * whose agency-wide read is what makes a cross-home correction possible.
 */
function accessibleIndividualForCorrection(store: MemoryStore, session: SessionUser, id: string) {
  const person = store.db.individuals.find((row) => row.id === id);
  if (!person) throw new Error("Individual not found or outside your assigned access.");
  if (
    !canReadIndividual(session, person, store.db.assignments, store.db.individuals) &&
    session.roleKey !== "nurse"
  ) {
    throw new Error("Individual not found or outside your assigned access.");
  }
  return person;
}

function accessibleRequirement(store: MemoryStore, session: SessionUser, id: string) {
  const row = store.db.requirements.find((item) => item.id === id && item.agencyId === session.agencyId);
  if (!row || !canAccessSite(session, row.siteId)) throw new Error("Requirement not found or outside your assigned access.");
  if (row.individualId) accessibleIndividual(store, session, row.individualId);
  return row;
}

function assertRequirementOwner(store: MemoryStore, session: SessionUser, userId: string) {
  if (!store.db.memberships.some((m) => m.agencyId === session.agencyId && m.userId === userId &&
    (!m.expiresOn || m.expiresOn >= todayIso()))) throw new Error("Choose an active staff member in this agency.");
}

/** Throw unless the session user may touch delegation data at this site. */
function assertDelegationSite(session: SessionUser, siteId: string) {
  const scope = delegationSiteScope(session);
  if (scope !== null && !scope.includes(siteId)) {
    throw new Error("You do not have permission to do that.");
  }
}

/** Backfill delegation collections when an older persisted db lacks them. */
function ensureDelegationCollections(store: MemoryStore) {
  const db = store.db;
  db.delegationTemplates = db.delegationTemplates ?? [];
  db.siteDelegationActivations = db.siteDelegationActivations ?? [];
  db.individualDelegationAssignments = db.individualDelegationAssignments ?? [];
  db.delegationTrainingMaterials = db.delegationTrainingMaterials ?? [];
  db.delegationAcknowledgments = db.delegationAcknowledgments ?? [];
}

/** QA-AUDIT (2026-09-14): local store shapes (item states gain their row ids). */
type StoredQaAudit = QaAudit;
type StoredQaAuditSchedule = QaAuditSchedule;

/** Backfill QA collections when an older persisted db lacks them. */
function ensureQaCollections(store: MemoryStore) {
  const db = store.db;
  db.qaAudits = db.qaAudits ?? [];
  db.qaAuditItems = db.qaAuditItems ?? [];
  db.qaSchedules = db.qaSchedules ?? [];
}

/** Backfill document-extraction collections when an older db lacks them. */
function ensureDocumentCollections(store: MemoryStore) {
  const db = store.db;
  db.documentUploads = db.documentUploads ?? [];
  db.documentExtractions = db.documentExtractions ?? [];
  db.documentTrackableItems = db.documentTrackableItems ?? [];
  db.documentAuditLog = db.documentAuditLog ?? [];
  db.agencyAiSettings = db.agencyAiSettings ?? [];
  db.physicianOrders = db.physicianOrders ?? [];
  db.physicianOrderRequests = db.physicianOrderRequests ?? [];
}

/** Parity with private.upsert_physician_order(): one ACTIVE line per
 * wording per Individual; equipment also joins the monthly checks. */
function upsertLocalPhysicianOrder(
  store: MemoryStore,
  input: {
    agencyId: string;
    individualId: string;
    category: unknown;
    description: string;
    frequency?: unknown;
    quantity?: unknown;
    source: PhysicianOrderLine["source"];
    sourceItemId: string | null;
    signedOn: string | null;
  },
): PhysicianOrderLine {
  const db = store.db;
  db.physicianOrders = db.physicianOrders ?? [];
  const description = input.description.trim().slice(0, 500);
  if (!description) throw new Error("An order needs a description.");
  const category = normalizeOrderCategory(input.category);
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 200) : null);
  let row = db.physicianOrders.find(
    (o) =>
      o.individualId === input.individualId &&
      o.agencyId === input.agencyId &&
      o.status === "active" &&
      o.description.trim().toLowerCase() === description.toLowerCase(),
  );
  if (row) {
    if (category !== "other") row.category = category;
    row.frequency = text(input.frequency) ?? row.frequency;
    row.quantity = text(input.quantity) ?? row.quantity;
    row.sourceItemId = input.sourceItemId ?? row.sourceItemId;
    if (input.signedOn && (!row.lastSignedOn || input.signedOn > row.lastSignedOn)) {
      row.lastSignedOn = input.signedOn;
    }
  } else {
    row = {
      id: crypto.randomUUID(),
      agencyId: input.agencyId,
      individualId: input.individualId,
      category,
      description,
      frequency: text(input.frequency),
      quantity: text(input.quantity),
      source: input.source,
      sourceItemId: input.sourceItemId,
      adaptiveEquipmentId: null,
      status: "active",
      lastSignedOn: input.signedOn,
      discontinuedOn: null,
      discontinuedReason: null,
      createdAt: new Date().toISOString(),
    };
    db.physicianOrders.push(row);
  }
  if (row.category === "equipment" && !row.adaptiveEquipmentId) {
    db.adaptiveEquipment = db.adaptiveEquipment ?? [];
    let equipment = db.adaptiveEquipment.find(
      (e) =>
        e.individualId === input.individualId &&
        e.agencyId === input.agencyId &&
        e.name.trim().toLowerCase() === row!.description.toLowerCase(),
    );
    if (equipment) {
      equipment.active = true;
    } else {
      equipment = {
        id: crypto.randomUUID(),
        agencyId: input.agencyId,
        individualId: input.individualId,
        name: row.description,
        source: input.source === "manual" ? "manual" : "pcsp",
        active: true,
      };
      db.adaptiveEquipment.push(equipment);
    }
    row.adaptiveEquipmentId = equipment.id;
  }
  return row;
}

/** "Sep 12, 2026" — the same wording as to_char(date, 'Mon FMDD, YYYY') in SQL notices. */
function noticeDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Whole days from `fromIso` to `toIso` (both YYYY-MM-DD). */
function daysBetweenIso(fromIso: string, toIso: string): number {
  const at = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
  return Math.round((at(toIso) - at(fromIso)) / 86400000);
}

function isoDateOrNull(value: unknown): string | null {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : null;
}

function logDocumentAudit(
  store: MemoryStore,
  input: Omit<LocalDocumentAuditEntry, "id" | "at">,
) {
  store.db.documentAuditLog.push({
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    ...input,
  });
}

/**
 * LOCAL DEMO fixture: a deterministic "AI extraction" for a PCSP. Clearly
 * marked simulated — the hosted path never uses this; it runs Gemini.
 */
/* ------------------------------------------------------------------ */
/* ISP workflow P1 — local mirror of the distribution RPC helpers       */
/* (private.isp_scale_method / isp_draft_configuration /               */
/* isp_append_item_tasks in 20261208100000_isp_configuration_p1.sql).  */
/* ------------------------------------------------------------------ */

function localScaleMethod(store: MemoryStore, agencyId: string, key: IspScaleKey): string {
  const existing = store.db.ispScoringMethods.find(
    (m) => m.agencyId === agencyId && m.scaleKey === key,
  );
  if (existing) return existing.id;
  const scale = ISP_SCALES[key];
  const method: IspScoringMethod = {
    id: `ispm-${crypto.randomUUID().slice(0, 8)}`,
    agencyId,
    name: scale.name,
    levels: scale.levels.map((level, i) => ({
      id: `ispl-${crypto.randomUUID().slice(0, 8)}`,
      ...level,
      sortOrder: i,
    })),
    createdBy: "",
    createdByName: "Complyrer",
    createdAt: new Date().toISOString(),
    scaleKey: key,
  };
  store.db.ispScoringMethods.push(method);
  return method.id;
}

function refreshLocalGoalSummary(store: MemoryStore, program: IspProgram) {
  const tasks = store.db.ispProgramTasks.filter((t) => t.programId === program.id);
  program.goalService = configurationGoalSummary(tasks);
  program.updatedAt = new Date().toISOString();
}

/** The upload's DRAFT configuration (a new revision after a publish). */
function localDraftConfiguration(
  store: MemoryStore,
  session: SessionUser,
  upload: import("./documents").DocumentUpload,
  extraction: LocalDocumentExtraction | undefined,
): IspProgram {
  const db = store.db;
  const draft = db.ispPrograms.find(
    (p) => p.sourceUploadId === upload.id && p.status === "draft",
  );
  if (draft) return draft;
  const plan = (extraction?.extractedData as PcspExtraction | undefined)?.plan;
  const today = centralTodayIso();
  const effectiveOn = isoDateOrNull(plan?.effective_date) ?? today;
  let expiresOn = isoDateOrNull(plan?.expiry_date);
  if (!expiresOn || expiresOn < effectiveOn) {
    const end = new Date(`${addMonths(effectiveOn, 12)}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() - 1);
    expiresOn = end.toISOString().slice(0, 10);
  }
  const published = db.ispPrograms
    .filter((p) => p.sourceUploadId === upload.id && p.status === "approved")
    .sort((a, b) => b.approvedAt.localeCompare(a.approvedAt))[0];
  const now = new Date().toISOString();
  const program: IspProgram = {
    id: `isp-${crypto.randomUUID().slice(0, 8)}`,
    agencyId: upload.agencyId,
    individualId: upload.individualId,
    planYear: effectiveOn.slice(0, 4),
    name: `ISP data — ${upload.originalFilename}`.slice(0, 200),
    effectiveOn: published?.effectiveOn ?? effectiveOn,
    expiresOn: published?.expiresOn ?? expiresOn,
    schedule: "per_shift",
    maxEntriesPerDay: 3,
    scoringMethodId:
      published?.scoringMethodId ?? localScaleMethod(store, upload.agencyId, "yes_no_refused"),
    status: "draft",
    approvedBy: "",
    approvedByName: "",
    approvedAt: "",
    createdBy: session.userId,
    createdByName: session.fullName,
    createdAt: now,
    updatedAt: now,
    goalService: published?.goalService ?? "",
    completionCriteria: "",
    scheduleComment: "",
    sourceUploadId: upload.id,
    siteId: upload.siteId,
    requiresAcknowledgement: true,
  };
  db.ispPrograms.unshift(program);
  if (published) {
    for (const task of db.ispProgramTasks.filter((t) => t.programId === published.id)) {
      db.ispProgramTasks.push({ ...task, id: `ispt-${crypto.randomUUID().slice(0, 8)}`, programId: program.id });
    }
  }
  return program;
}

/** planIspTasks() appended to the configuration; returns the task count. */
function localAppendItemTasks(
  store: MemoryStore,
  program: IspProgram,
  item: TrackableItem,
): number {
  const planned = planIspTasks(item);
  let sort =
    store.db.ispProgramTasks
      .filter((t) => t.programId === program.id)
      .reduce((max, t) => Math.max(max, t.sortOrder), -1) + 1;
  for (const task of planned) {
    store.db.ispProgramTasks.push({
      id: `ispt-${crypto.randomUUID().slice(0, 8)}`,
      programId: program.id,
      title: task.title,
      instructions: task.instructions,
      sortOrder: sort++,
      section: task.section,
      groupTitle: task.groupTitle,
      scoringMethodId: localScaleMethod(store, program.agencyId, task.scaleKey),
      frequency: task.frequency,
      measureTarget: task.measureTarget,
      checkSchedule: task.checkSchedule,
      sourceItemId: item.id,
    });
  }
  if (planned.length > 0) refreshLocalGoalSummary(store, program);
  return planned.length;
}

/** Staff expected to acknowledge an Individual's published plan. */
// T665: who works with this person comes from currentHouseStaffIds, the same
// answer the chart's training sheets use (mirrors isp_configuration_readiness,
// 20261222070000), so a house-level assignment counts here too.
function localAcknowledgingStaff(store: MemoryStore, individual: IndividualRecord) {
  const today = centralTodayIso();
  const working = new Set(
    currentHouseStaffIds(
      individual,
      store.db.memberships.filter((m) => m.agencyId === individual.agencyId),
      store.db.assignments.filter((a) => a.agencyId === individual.agencyId),
      today,
    ),
  );
  const ids = new Set<string>();
  for (const m of store.db.memberships) {
    if (m.agencyId !== individual.agencyId) continue;
    if (m.expiresOn && m.expiresOn < today) continue;
    const roleKey = m.roleKey ?? m.role;
    if (!(ACKNOWLEDGING_ROLE_KEYS as readonly string[]).includes(roleKey)) continue;
    if (working.has(m.userId)) ids.add(m.userId);
  }
  return [...ids].flatMap((userId) => {
    const profile = store.db.profiles.find((p) => p.id === userId);
    const membership = store.db.memberships.find(
      (m) => m.userId === userId && m.agencyId === individual.agencyId,
    );
    if (!profile || profile.deletedAt || profile.deactivatedAt) return [];
    return [{ userId, name: profile.fullName, roleKey: membership?.roleKey ?? membership?.role ?? "" }];
  });
}

function simulatedPcspFixture(
  individualName: string,
): PcspExtraction {
  const reviewDue = "2027-09-14";
  const expiry = "2027-09-14";
  return {
    individual: {
      full_name: individualName,
      date_of_birth: "1990-01-01",
      medicaid_id: "SIM-000000",
      confidence: 0.9,
    },
    plan: {
      effective_date: "2026-09-14",
      expiry_date: expiry,
      annual_review_due_date: reviewDue,
      confidence: 0.95,
    },
    outcomes: [
      {
        title: "Community participation",
        description: "Attend two community activities per week.",
        support_strategies: [
          "Staff assist with transportation scheduling.",
          "Staff support social interaction at events.",
        ],
        tracking_frequency: "Weekly",
        measurement: "Number of community activities attended",
        confidence: 0.85,
      },
    ],
    protocols_referenced: [
      { name: "Seizure protocol", category: "Health", confidence: 0.7 },
      { name: "High fiber diet", category: "Dietary", confidence: 0.75 },
    ],
    dietary: { description: "High fiber diet as prescribed.", confidence: 0.8 },
    behavioral_supports: { description: null, confidence: null },
    staff_training_requirements: [
      { topic: "Seizure protocol", due_date: "2026-10-14", confidence: 0.7 },
      { topic: "CPR", due_date: null, confidence: 0.55 },
    ],
    physician_orders: [
      { description: "Wheelchair", category: "equipment", frequency: null, quantity: null, date: null, confidence: 0.8 },
      { description: "Vinyl gloves", category: "supply", frequency: "As needed", quantity: null, date: null, confidence: 0.8 },
    ],
    signatures: [
      { role: "PM", name: individualName, signed: true, date: "2026-09-14" },
      { role: "RN", name: null, signed: false, date: null },
    ],
  };
}

function simulatedItemsFor(
  extraction: PcspExtraction,
  extractionId: string,
  agencyId: string,
): TrackableItem[] {
  const items: TrackableItem[] = [];
  const push = (
    itemType: TrackableItemType,
    title: string,
    detail: Record<string, unknown>,
    dueDate: string | null,
    confidence: number | null,
    alwaysCheck = false,
  ) => {
    const conf =
      confidence === null || confidence === undefined ? null : confidence;
    items.push({
      id: crypto.randomUUID(),
      agencyId,
      extractionId,
      itemType,
      title,
      detail,
      dueDate,
      confidence: conf,
      needsHumanCheck: alwaysCheck || conf === null || conf < 0.6,
      status: "proposed",
    });
  };
  const plan = extraction.plan;
  if (plan?.annual_review_due_date) {
    push(
      "deadline",
      "PCSP annual review due",
      { description: "Annual review date stated in the PCSP. [SIMULATED EXTRACTION]" },
      plan.annual_review_due_date,
      plan.confidence ?? null,
    );
  }
  if (plan?.expiry_date) {
    push(
      "deadline",
      "PCSP plan expiry",
      { description: "Plan expiry date stated in the PCSP. [SIMULATED EXTRACTION]" },
      plan.expiry_date,
      plan.confidence ?? null,
    );
  }
  for (const t of extraction.staff_training_requirements ?? []) {
    if (!t?.topic) continue;
    push(
      "training_requirement",
      `Staff training: ${t.topic.slice(0, 120)}`,
      { topic: t.topic, simulated: true },
      t.due_date,
      t.confidence ?? null,
    );
  }
  for (const p of extraction.protocols_referenced ?? []) {
    if (!p?.name) continue;
    push(
      "protocol_needs_delegation",
      `Protocol needs delegation: ${p.name.slice(0, 120)}`,
      {
        protocol_name: p.name,
        category: p.category ?? null,
        description: `Protocol referenced in the PCSP: ${p.name}. [SIMULATED EXTRACTION]`,
      },
      null,
      p.confidence ?? null,
    );
  }
  // Mirrors toTrackableItems() in the extract-pcsp edge function.
  const orderType = (o: { category?: string | null }): TrackableItemType =>
    o.category === "diet" ? "diet_order" : "physician_order";
  for (const o of extraction.physician_orders ?? []) {
    if (!o?.description) continue;
    push(orderType(o), o.description.slice(0, 160), { ...o }, null, o.confidence ?? null);
  }
  const hasDietOrder = (extraction.physician_orders ?? []).some((o) => orderType(o) === "diet_order");
  if (extraction.dietary?.description && !hasDietOrder) {
    push(
      "diet_order",
      `Diet: ${extraction.dietary.description.slice(0, 150)}`,
      { description: extraction.dietary.description, category: "diet" },
      null,
      extraction.dietary.confidence ?? null,
    );
  }
  // Diagnoses / allergies / medications / providers / behavior supports —
  // mirrors toTrackableItems() in extract-pcsp/extraction.ts. Allergies and
  // medications always need a person's check.
  const clean = (v: string | null | undefined) => (typeof v === "string" ? v.trim() : "") || null;
  for (const d of extraction.diagnoses ?? []) {
    const name = clean(d?.name);
    if (!name) continue;
    const code = clean(d.icd_code);
    push(
      "diagnosis",
      `Diagnosis: ${name.slice(0, 140)}${code ? ` (${code.slice(0, 16)})` : ""}`,
      { diagnosis: name, icd_code: code, description: code ? `${name} (${code})` : name },
      null,
      d.confidence ?? null,
    );
  }
  for (const a of extraction.allergies ?? []) {
    const allergen = clean(a?.allergen);
    if (!allergen || /^(?:none|n\/a|nka|nkda|nkfa|no|denies)\b/i.test(allergen)) continue;
    const reaction = clean(a.reaction);
    push(
      "allergy",
      `Allergy: ${allergen.slice(0, 120)}${reaction ? ` — ${reaction.slice(0, 30)}` : ""}`,
      {
        allergen,
        allergy_type: a.allergy_type ?? null,
        reaction,
        severity: clean(a.severity),
        description: reaction ? `${allergen} (${reaction})` : allergen,
      },
      null,
      a.confidence ?? null,
      true,
    );
  }
  for (const m of extraction.medications ?? []) {
    const name = clean(m?.name);
    if (!name) continue;
    const summary = [name, clean(m.dose), clean(m.frequency)].filter(Boolean).join(" ");
    push(
      "medication",
      `Medication: ${summary.slice(0, 148)}`,
      {
        medication: name,
        dose: clean(m.dose),
        route: clean(m.route),
        frequency: clean(m.frequency),
        purpose: clean(m.purpose),
        prescriber: clean(m.prescriber),
        description: summary,
      },
      null,
      m.confidence ?? null,
      true,
    );
  }
  for (const p of extraction.providers ?? []) {
    const name = clean(p?.name);
    if (!name) continue;
    const role = clean(p.role);
    push(
      "provider",
      `Provider: ${name.slice(0, 100)}${role ? ` — ${role.slice(0, 50)}` : ""}`,
      {
        name,
        role,
        organization: clean(p.organization),
        phone: clean(p.phone),
        description: [name, role].filter(Boolean).join(" — "),
      },
      null,
      p.confidence ?? null,
    );
  }
  const supports: PcspBehavioralSupport[] = Array.isArray(extraction.behavioral_supports)
    ? extraction.behavioral_supports
    : extraction.behavioral_supports
      ? [extraction.behavioral_supports]
      : [];
  for (const b of supports) {
    if (!b) continue;
    const behavior = clean(b.behavior);
    const description = clean(b.description);
    const label = behavior ?? description;
    if (!label) continue;
    push(
      "behavior_support",
      `Behavior support: ${label.slice(0, 140)}`,
      {
        behavior,
        description,
        strategies: b.strategies ?? null,
      },
      null,
      b.confidence ?? null,
    );
  }
  for (const o of extraction.outcomes ?? []) {
    const title = (o?.title ?? "").trim();
    if (!title) continue;
    push(
      "isp_goal",
      title.slice(0, 160),
      {
        description: o.description ?? null,
        support_strategies: o.support_strategies ?? null,
        tracking_frequency: o.tracking_frequency ?? null,
        measurement: o.measurement ?? null,
      },
      null,
      o.confidence ?? null,
    );
  }
  for (const s of extraction.signatures ?? []) {
    if (s?.signed === false) {
      push(
        "missing_signature",
        `Missing signature — ${s.role ?? "unknown role"}`,
        { role: s.role ?? null, name: s.name ?? null, signed: false },
        null,
        null,
      );
    }
  }
  return items;
}

/** Throw unless the session user may review document data at this site. */
function assertDocumentSite(session: SessionUser, siteId: string) {
  const scope = delegationSiteScope(session);
  if (scope !== null && !scope.includes(siteId)) {
    throw new Error("You do not have permission to do that.");
  }
}

function siteName(store: MemoryStore, siteId: string) {
  return store.db.sites.find((s) => s.id === siteId)?.name ?? "Unknown site";
}

function agencyState(store: MemoryStore, agencyId: string) {
  return agencyStateCode(store.db.agencies.find((row) => row.id === agencyId));
}

function personName(store: MemoryStore, individualId: string | null) {
  if (!individualId) return "Site-wide";
  return (
    store.db.individuals.find((p) => p.id === individualId)?.fullName ??
    "Unknown"
  );
}

function ownerName(store: MemoryStore, userId: string | null) {
  return store.db.profiles.find((p) => p.id === userId)?.fullName ?? "Unassigned";
}

function sourceLabel(store: MemoryStore, versionId: string | null) {
  if (!versionId) return "Agency requirement";
  const version = store.db.versions.find((v) => v.id === versionId);
  const document = store.db.documents.find((d) => d.id === version?.documentId);
  if (!version || !document) return "Unknown source";
  return `${document.title} · ${version.versionLabel}`;
}

function mapRequirement(store: MemoryStore, row: RequirementRecord): Requirement {
  const owner = store.db.profiles.find((p) => p.id === row.ownerUserId);
  const membership = store.db.memberships.find((m) => m.userId === row.ownerUserId);
  return {
    id: row.id,
    title: row.title,
    person: personName(store, row.individualId),
    individualId: row.individualId,
    site: siteName(store, row.siteId),
    category: row.category,
    owner: ownerName(store, row.ownerUserId),
    role: roleLabel(membership?.role ?? "dsp", owner?.jobTitle),
    due: row.dueOn,
    status: row.status === "Compliant" || row.status === "Pending review" ? row.status : computeRequirementStatus(row.dueOn, row.category),
    source: sourceLabel(store, row.documentVersionId),
    page: row.sourcePage,
    frequency: row.frequency,
    evidence: row.evidenceNote,
    completedAt: row.completedAt,
  };
}

function mapPlan(store: MemoryStore, version: DocumentVersion): Plan {
  const document = store.db.documents.find((d) => d.id === version.documentId)!;
  const individual = store.db.individuals.find(
    (p) => p.id === document.individualId,
  )!;
  return {
    id: version.id,
    name: document.title,
    person: individual.fullName,
    site: siteName(store, individual.siteId),
    version: version.versionLabel,
    effective: version.effectiveOn,
    status: reviewStatusLabel(version.status),
    pages: version.pageCount,
    individualId: individual.id,
    uploadedAt: version.createdAt ?? null,
    hasFile: Boolean(version.storagePath),
    kind: document.kind,
    ...planExpiry(version, document.kind, individual.profile),
  };
}

function relationshipPhrase(kind: RelationshipKind) {
  return kind === "self" ? "the person themself" : kind === "legal_guardian" ? "legal guardian" : kind === "parent" ? "parent" : kind === "sibling" ? "sibling" : "family member";
}

/** T146: a discarded ISP program is history — mirrors the isp_programs trigger. */
function assertIspProgramNotDiscarded(program: IspProgram) {
  if (program.status === "discarded") {
    throw new Error("This ISP draft was discarded. It is kept as history and cannot be changed or approved.");
  }
}

/**
 * T146: a draft that existed when its configuration (same PCSP) was
 * discarded — mirrors private.isp_program_orphaned(). A configuration started
 * again after the discard is created later and is not an orphan.
 */
export function ispProgramOrphaned(
  program: Pick<IspProgram, "id" | "sourceUploadId" | "createdAt">,
  programs: Pick<IspProgram, "id" | "sourceUploadId" | "status" | "discardedAt">[],
): boolean {
  if (!program.sourceUploadId) return false;
  return programs.some(
    (other) =>
      other.id !== program.id &&
      other.sourceUploadId === program.sourceUploadId &&
      other.status === "discarded" &&
      Boolean(other.discardedAt) &&
      String(other.discardedAt) > program.createdAt,
  );
}

/** A real count answers "unknown". Hosted twin: the medication_deliveries trigger. */
function clearCountUnknown(med: Medication) {
  med.countUnknownAt = null;
  med.countUnknownBy = null;
  med.countUnknownReason = null;
}

function log(
  store: MemoryStore,
  session: SessionUser,
  action: string,
  detail: string,
  targetType: string,
  targetId?: string,
  metadata?: Record<string, unknown>,
) {
  store.db.audit.unshift({
    id: crypto.randomUUID(),
    agencyId: session.agencyId,
    actorId: session.userId,
    action,
    targetType,
    targetId: targetId ?? null,
    detail,
    createdAt: new Date().toISOString(),
    ...(metadata ? { metadata } : {}),
  });
}

/**
 * The isp.program_task_edited sentence, shared by the card editor and the
 * configuration editor (mirrors 20261210090000). A renamed task also names
 * its previous title, so an Activity search for the OLD name finds the edit.
 */
export function ispTaskEditedDetail(
  actor: string,
  titleBefore: string,
  title: string,
  kind: string,
  programName: string,
  who: string,
): string {
  const previously = titleBefore !== title ? ` (previously "${titleBefore}")` : "";
  return `${actor} edited the task "${title}"${previously} in the ${kind} "${programName}" for ${who}.`;
}

function assignedUserIds(store: MemoryStore, individual: IndividualRecord) {
  const ids = new Set<string>();
  for (const assignment of store.db.assignments) {
    const active =
      assignment.startsOn <= centralTodayIso() &&
      (!assignment.endsOn || assignment.endsOn >= centralTodayIso());
    if (!active) continue;
    // T699: since D68 staff also reach a person through their house.
    if (
      assignment.individualId === individual.id ||
      (!assignment.individualId && assignment.siteId === individual.siteId)
    ) {
      ids.add(assignment.userId);
    }
  }
  for (const membership of store.db.memberships) {
    if (membership.agencyId !== individual.agencyId) continue;
    if (accessEnded(membership.expiresOn, centralTodayIso())) continue;
    const roleKey = membership.roleKey ?? membership.role;
    if (!PLAN_SIGNER_ROLE_KEYS.includes(roleKey as (typeof PLAN_SIGNER_ROLE_KEYS)[number])) {
      continue;
    }
    if (membership.siteId && membership.siteId !== individual.siteId) continue;
    ids.add(membership.userId);
  }
  return [...ids];
}

function ensurePlanCollections(store: MemoryStore) {
  store.db.obligations = store.db.obligations ?? [];
  store.db.obligationSignatures = store.db.obligationSignatures ?? [];
  store.db.packetSubmissions = store.db.packetSubmissions ?? [];
  store.db.clinicalRenewals = store.db.clinicalRenewals ?? [];
  store.db.chartFiles = store.db.chartFiles ?? [];
  store.db.medications = store.db.medications ?? [];
  store.db.medicationDeliveries = store.db.medicationDeliveries ?? [];
  store.db.trainingChecklists = store.db.trainingChecklists ?? [];
  store.db.adaptiveEquipment = store.db.adaptiveEquipment ?? [];
  store.db.equipmentMonthLogs = store.db.equipmentMonthLogs ?? [];
  store.db.emergencyDrills = store.db.emergencyDrills ?? [];
  store.db.homeSafetyReports = store.db.homeSafetyReports ?? [];
  store.db.siteReviews = store.db.siteReviews ?? [];
  store.db.appointments = store.db.appointments ?? [];
}

function ensureClinicalRenewals(store: MemoryStore) {
  ensurePlanCollections(store);
  const existing = new Set(
    store.db.clinicalRenewals.map((row) => `${row.individualId}:${row.kind}`),
  );
  // T456: no renewal rows are added or re-anchored for a discharged person.
  for (const person of store.db.individuals.filter((row) => !isDischarged(row))) {
    for (const row of defaultRenewals(person.agencyId, person.id, person.profile?.enrolledOn || centralTodayIso())) {
      if (!existing.has(`${row.individualId}:${row.kind}`)) {
        store.db.clinicalRenewals.push(row);
      } else if (person.profile?.enrolledOn) {
        const prior = store.db.clinicalRenewals.find(
          (renewal) => renewal.individualId === person.id && renewal.kind === row.kind,
        );
        if (prior && prior.nextDueOn < person.profile.enrolledOn &&
          !prior.fileId && !prior.lastDocumentTitle && !prior.lastEvidenceKind) {
          prior.nextDueOn = row.nextDueOn;
          prior.lastUploadedOn = null;
        }
      }
    }
  }
}

/**
 * Delete a renewal chart file (record + stored bytes) once no clinical
 * renewal points at it. Consultation files ("other") are referenced by
 * appointments and are never removed here.
 */
function discardUnreferencedChartFile(store: MemoryStore, fileId: string) {
  const file = store.db.chartFiles.find((row) => row.id === fileId);
  if (!file || file.kind === "other" || file.kind === "prescription") return;
  if (store.db.clinicalRenewals.some((row) => row.fileId === fileId)) return;
  store.db.chartFiles = store.db.chartFiles.filter((row) => row.id !== fileId);
  browserStore.files.delete(file.storagePath);
  store.files.delete(file.storagePath);
}

async function saveChartFile(
  store: MemoryStore,
  input: {
    agencyId: string;
    individualId: string;
    kind: ChartFileKind;
    file: File;
    uploadedBy?: string;
    renewalId?: string | null;
    evidenceKind?: string | null;
    title?: string | null;
    uploadedOn?: string | null;
  },
) {
  const id = crypto.randomUUID();
  const storagePath = `${input.agencyId}/${input.individualId}/chart/${id}/${input.file.name}`;
  await persistFile(storagePath, input.file);
  store.db.chartFiles.push({
    id,
    agencyId: input.agencyId,
    individualId: input.individualId,
    kind: input.kind,
    name: input.file.name,
    mime: input.file.type || "application/pdf",
    storagePath,
    uploadedBy: input.uploadedBy ?? null,
    renewalId: input.renewalId ?? null,
    evidenceKind: input.evidenceKind ?? null,
    title: input.title ?? null,
    uploadedOn: input.uploadedOn ?? null,
  });
  return id;
}

function siteTrainingRoster(store: MemoryStore, person: IndividualRecord) {
  const ids = new Set<string>();
  const today = todayIso();
  for (const assignment of store.db.assignments) {
    const active =
      assignment.startsOn <= today &&
      (!assignment.endsOn || assignment.endsOn >= today);
    if (!active) continue;
    // D68 retest: a person-level row is that Individual only.
    if (
      assignment.individualId === person.id ||
      (!assignment.individualId && assignment.siteId === person.siteId)
    ) {
      ids.add(assignment.userId);
    }
  }
  for (const membership of store.db.memberships) {
    if (membership.agencyId !== person.agencyId) continue;
    if (accessEnded(membership.expiresOn, centralTodayIso())) continue;
    if (membership.siteId === person.siteId) ids.add(membership.userId);
  }
  return [...ids];
}

function ensureTrainingChecklists(store: MemoryStore) {
  ensurePlanCollections(store);
  // T456: no new checklists (and no merged lines) for a discharged person.
  for (const person of store.db.individuals.filter((row) => !isDischarged(row))) {
    const pcsp = store.db.obligations.find(
      (item) =>
        item.individualId === person.id &&
        item.kind === "pcsp" &&
        item.enabled,
    );
    const lines = trainingLinesFromObligations(
      store.db.obligations.filter((item) => item.individualId === person.id),
    );
    for (const userId of siteTrainingRoster(store, person)) {
      const profile = store.db.profiles.find((row) => row.id === userId);
      if (!profile) continue;
      const existing = store.db.trainingChecklists.find(
        (row) =>
          row.individualId === person.id &&
          row.staffUserId === userId &&
          row.documentVersionId === (pcsp?.documentVersionId ?? null),
      );
      if (existing) {
        existing.items = mergeTrainingLines(existing.items, lines);
        continue;
      }
      store.db.trainingChecklists.push({
        id: crypto.randomUUID(),
        agencyId: person.agencyId,
        individualId: person.id,
        staffUserId: userId,
        staffName: profile.fullName,
        documentVersionId: pcsp?.documentVersionId ?? null,
        items: lines,
        staffSignedAt: null,
        staffSignatureName: null,
        hmSignedAt: null,
        hmSignatureName: null,
      });
    }
  }
}

function applyMedicationCountdowns(store: MemoryStore) {
  store.db.medications = store.db.medications.map((row) => applyDailyMedDrop(row));
}

function syncObligationRoster(store: MemoryStore, item: ObligationItem) {
  if (item.mode !== "required" || !isObligationActive(item)) return;
  const individual = store.db.individuals.find((p) => p.id === item.individualId);
  if (!individual) return;
  const existing = new Set(
    store.db.obligationSignatures
      .filter((row) => row.obligationId === item.id)
      .map((row) => row.userId),
  );
  for (const userId of assignedUserIds(store, individual)) {
    if (existing.has(userId)) continue;
    const profile = store.db.profiles.find((p) => p.id === userId);
    if (!profile) continue;
    store.db.obligationSignatures.push({
      id: crypto.randomUUID(),
      agencyId: item.agencyId,
      obligationId: item.id,
      userId,
      staffName: profile.fullName,
      openedAt: null,
      signedAt: null,
      signatureName: null,
      signatureMark: null,
    });
  }
}

function mapPlanStack(
  store: MemoryStore,
  session: SessionUser,
  person: IndividualRecord,
  orderReminderDays?: number[],
): PlanStackView {
  const items = (store.db.obligations ?? []).filter(
    (item) => item.individualId === person.id,
  );
  const views = sortObligations(items).map((item) => {
    const rows = store.db.obligationSignatures.filter(
      (row) => row.obligationId === item.id,
    );
    return withSheetCounts(
      { item, mySignature: rows.find((row) => row.userId === session.userId) ?? null, ...countSignatures(rows) },
      store.db,
    );
  });
  const required = views.filter((view) => view.item.mode === "required");
  const checked = views.filter((view) => view.item.mode === "checked");
  const mustSign = requiredForSigning(items);
  const myRequired = mustSign.map((item) =>
    store.db.obligationSignatures.find(
      (row) => row.obligationId === item.id && row.userId === session.userId,
    ),
  );
  const submission =
    store.db.packetSubmissions.find(
      (row) => row.individualId === person.id && row.userId === session.userId,
    ) ?? null;
  return {
    individualId: person.id,
    individualName: person.fullName,
    profile: normalizeProfile(person, person.profile),
    required,
    checked,
    renewals: canSeeRenewals(session.roleKey)
      ? (store.db.clinicalRenewals ?? [])
          .filter((row) => row.individualId === person.id)
          .map((row) => ({
            ...row,
            status: renewalStatus(row.nextDueOn, undefined, orderReminderDays),
            fileUploadedBy: row.fileId
              ? (store.db.chartFiles.find((file) => file.id === row.fileId)?.uploadedBy ?? null)
              : null,
            files: renewalFileViews(
              row,
              (store.db.chartFiles ?? [])
                .filter((file) => file.renewalId === row.id)
                .map((file) => ({
                  id: file.id,
                  title: chartFileDisplayTitle(file),
                  uploadedOn: file.uploadedOn ?? null,
                  uploadedBy: file.uploadedBy ?? null,
                  evidenceKind: (file.evidenceKind as ClinicalEvidenceKind | null) ?? null,
                })),
            ),
          }))
          .sort((a, b) => a.nextDueOn.localeCompare(b.nextDueOn))
      : [],
    carePlan: chartCarePlan(person.id, {
      documents: store.db.documents,
      versions: store.db.versions,
      packets: store.db.packets,
      rows: store.db.rows,
      obligations: required.map((view) => ({ ...view.item, signedCount: view.signedCount, assignedCount: view.assignedCount })),
    }),
    carePlanWaiting: chartCarePlanWaiting(person.id, store.db),
    medications: canSeeMeds(session.roleKey)
      ? store.db.medications
          .filter((row) => row.individualId === person.id)
          .filter((row) => medicationStaysOnMar(row, store.db.medicationOrders))
          .map((row) => toMedicationView(row))
      : [],
    staffTraining: store.db.trainingChecklists
      .filter((row) => row.individualId === person.id)
      .filter((row) => canSeeRenewals(session.roleKey) || row.staffUserId === session.userId)
      .map((checklist) => ({ checklist, status: trainingStatus(checklist) })),
    currentHouseStaffIds: currentHouseStaffIds(
      person,
      store.db.memberships.filter((row) => row.agencyId === person.agencyId),
      store.db.assignments.filter((row) => row.agencyId === person.agencyId),
      todayIso(),
    ),
    myTraining: (() => {
      const checklist = store.db.trainingChecklists.find(
        (row) =>
          row.individualId === person.id && row.staffUserId === session.userId,
      );
      return checklist ? { checklist, status: trainingStatus(checklist) } : null;
    })(),
    mySubmissionAt: submission?.submittedAt ?? null,
    canSubmit:
      mustSign.length > 0 &&
      myRequired.every((row) => row?.signedAt) &&
      !submission &&
      (() => {
        const checklist = store.db.trainingChecklists.find(
          (row) =>
            row.individualId === person.id && row.staffUserId === session.userId,
        );
        if (!checklist) return true;
        return allLinesInitialed(checklist) && Boolean(checklist.staffSignedAt);
      })(),
    appointments: visibleAppointments(
      (store.db.appointments ?? []).filter((row) => row.individualId === person.id),
      canManageAppointments(session.roleKey),
    ),
  };
}

/** Parity with private.fill_packet_roster(): never touches a closed sheet or adds an account that is off. */
function syncPacketRoster(store: MemoryStore, packet: AcknowledgmentPacket): number {
  if (packet.status !== "open") return 0;
  let added = 0;
  const individual = store.db.individuals.find((p) => p.id === packet.individualId)!;
  const existing = new Set(
    store.db.rows.filter((r) => r.packetId === packet.id).map((r) => r.userId),
  );
  // F-541-2: everyone Staff readiness counts is on the sheet, including staff
  // whose home house this is without an assignment row.
  const confirming = localAcknowledgingStaff(store, individual).map((row) => row.userId);
  for (const userId of new Set([...assignedUserIds(store, individual), ...confirming])) {
    if (existing.has(userId)) continue;
    const profile = store.db.profiles.find((p) => p.id === userId)!;
    if (profile.deactivatedAt) continue;
    added += 1;
    store.db.rows.push({
      id: crypto.randomUUID(),
      agencyId: packet.agencyId,
      packetId: packet.id,
      userId,
      staffName: profile.fullName,
      addedManually: false,
      addReason: null,
      openedAt: null,
      signedAt: null,
      signatureName: null,
      signatureMark: null,
    });
  }
  return added;
}

function activateVersion(
  store: MemoryStore,
  session: SessionUser,
  version: DocumentVersion,
) {
  const document = store.db.documents.find((d) => d.id === version.documentId)!;
  for (const other of store.db.versions) {
    if (other.documentId === version.documentId && other.status === "active") {
      other.status = "archived";
    }
  }
  version.status = "active";
  version.versionLabel = version.versionLabel.replace(" draft", "");
  for (const req of store.db.requirements) {
    if (req.documentVersionId === version.id) {
      req.documentVersionId = version.id;
    }
  }
  const previous = store.db.packets.find(
    (p) =>
      p.individualId === document.individualId &&
      p.status === "open" &&
      p.documentVersionId !== version.id,
  );
  if (previous) previous.status = "archived";
  let packet = store.db.packets.find((p) => p.documentVersionId === version.id);
  if (!packet) {
    packet = {
      id: crypto.randomUUID(),
      agencyId: version.agencyId,
      individualId: document.individualId,
      documentVersionId: version.id,
      whatAcknowledging: `${document.title} · ${version.versionLabel}`,
      startsOn: version.effectiveOn,
      endsOn: version.expiresOn,
      status: "open",
    };
    store.db.packets.unshift(packet);
  }
  syncPacketRoster(store, packet);
  ensurePlanCollections(store);
  const existingPcsp = store.db.obligations.filter(
    (item) =>
      item.individualId === document.individualId && item.kind === "pcsp",
  );
  const firstStack = existingPcsp.length === 0;
  for (const item of existingPcsp) {
    if (item.documentVersionId !== version.id) {
      item.expiresOn = version.effectiveOn;
    }
  }
  if (firstStack) {
    const proposed = proposeFromPcsp({
      agencyId: version.agencyId,
      individualId: document.individualId,
      documentVersionId: version.id,
      expiresOn: version.expiresOn,
      personName: personName(store, document.individualId),
      effectiveOn: version.effectiveOn,
    });
    store.db.obligations.push(...proposed);
  } else if (!existingPcsp.some((item) => item.documentVersionId === version.id)) {
    store.db.obligations.push({
      id: crypto.randomUUID(),
      agencyId: version.agencyId,
      individualId: document.individualId,
      kind: "pcsp",
      mode: "required",
      title: `PCSP for ${personName(store, document.individualId)}`,
      detail: `I have read and understood the PCSP that started on ${version.effectiveOn}. I had the opportunity to ask questions.`,
      sourcePage: 1,
      documentVersionId: version.id,
      enabled: true,
      frequency: "On plan update",
      shiftPeriods: [],
      expiresOn: version.expiresOn,
      createdFrom: "extraction",
      inventoryState: "present",
      proposed: false,
      ...blankRnFields,
    });
  }
  for (const item of store.db.obligations.filter(
    (row) => row.individualId === document.individualId,
  )) {
    syncObligationRoster(store, item);
  }
  log(
    store,
    session,
    "document.activated",
    `${document.title} · ${version.versionLabel} activated. Earlier versions retained.`,
    "document_version",
    version.id,
  );
}

function packetDetail(store: MemoryStore, packet: AcknowledgmentPacket): PacketDetail {
  const individual = store.db.individuals.find((p) => p.id === packet.individualId)!;
  const site = store.db.sites.find((s) => s.id === individual.siteId)!;
  const version = store.db.versions.find((v) => v.id === packet.documentVersionId)!;
  const document = store.db.documents.find((d) => d.id === version.documentId)!;
  const rows = store.db.rows
    .filter((r) => r.packetId === packet.id)
    .sort((a, b) => {
      if (a.signedAt && b.signedAt) return a.signedAt.localeCompare(b.signedAt);
      if (a.signedAt) return -1;
      if (b.signedAt) return 1;
      return a.staffName.localeCompare(b.staffName);
    });
  return { packet, individual, site, version, document, rows };
}

function localActivity(
  event: { id: string; action: string; detail: string; createdAt: string; metadata?: Record<string, unknown> },
  nameOf: (individualId: string) => string | null = () => null,
): Activity {
  return {
    id: event.id,
    text: event.action.replaceAll(".", " "),
    // D68 retest: no date wording on assignment entries; the Individual is
    // named only for a viewer who may read them (mirrors hostedActivity).
    detail: staffAssignmentActivityDetail(event.action, event.detail, event.metadata, nameOf),
    time: event.createdAt,
    kind:
      event.action.includes("complete") || event.action.includes("signed")
        ? "complete"
        : event.action.includes("review") || event.action.includes("approved")
          ? "review"
          : event.action.includes("overdue")
            ? "alert"
            : "document",
  };
}

/** The Activity-log entries a session may read (the workspace's own rule). */
/** Mirrors the hosted RLS-scoped name lookup: a name only for a readable Individual. */
function readableIndividualName(store: MemoryStore, session: SessionUser) {
  return (individualId: string) => {
    const person = store.db.individuals.find((row) => row.id === individualId && row.agencyId === session.agencyId);
    return person && canReadIndividual(session, person, store.db.assignments, store.db.individuals)
      ? person.fullName
      : null;
  };
}

function readableAudit(store: MemoryStore, session: SessionUser) {
  const canReadAudit = hasPermission(session, "audit.read") && isAgencyWideViewer(session);
  return filterActivityRows(
    store.db.audit.filter((row) => row.agencyId === session.agencyId),
    activityLogScope(session, canReadAudit),
    session.userId,
  );
}

function toWorkspace(store: MemoryStore, session: SessionUser): WorkspaceView {
  ensurePlanCollections(store);
  ensureClinicalRenewals(store);
  ensureTrainingChecklists(store);
  // Monthly cycles open on the agency's Central date, never the UTC
  // date — a UTC-month cycle created at 7 p.m. Central would displace
  // the still-open previous month in the personal task queue.
  ensureMonthlyCycles(store.db, centralTodayIso());
  ensureSiteReviews(store.db);
  applyMedicationCountdowns(store);
  const canViewPeople = hasPermission(session, "individuals.view");
  const canReadAudit = hasPermission(session, "audit.read") && isAgencyWideViewer(session);
  const today = todayIso();
  // D68 retest (access scope): only HOUSE-level rows add a house. A
  // person-level row opens that one Individual (canReadIndividual) and
  // never their house — no house in the site filter, no house roster.
  // Mirrors private.can_read_site.
  const assignmentSiteIds = [...new Set(
    store.db.assignments
      .filter((row) => row.agencyId === session.agencyId &&
        row.userId === session.userId &&
        !row.individualId &&
        row.startsOn <= today &&
        (!row.endsOn || row.endsOn >= today))
      .map((row) => row.siteId)
      .filter((id): id is string => Boolean(id)),
  )];
  const assignedIndividualIds = [...new Set(
    store.db.assignments
      .filter((row) => row.agencyId === session.agencyId &&
        row.userId === session.userId &&
        row.individualId &&
        row.startsOn <= today &&
        (!row.endsOn || row.endsOn >= today))
      .map((row) => row.individualId as string),
  )];
  // A site-scoped viewer's workspace sites are their membership home
  // PLUS any home an active staff assignment places them at — parity
  // with hosted RLS (private.can_read_site's assignment branch) and
  // with canReadIndividual. Membership-home-only here hid assigned
  // homes from the Sites page and left their Individuals with an
  // "Unknown site" name, which then dropped them from site-filtered
  // lists (DSP-ASSIGNED-SCOPE, 2026-10-31).
  const sites = store.db.sites.filter((row) => row.agencyId === session.agencyId &&
    (canAccessSite(session, row.id) || assignmentSiteIds.includes(row.id)));
  const readablePeople = canViewPeople
    ? store.db.individuals.filter((row) => canReadIndividual(session, row, store.db.assignments, store.db.individuals))
    : [];
  // T456: discharged people leave every active list, count and score; the
  // viewers who may read the archive get them in dischargedIndividuals.
  const individuals = readablePeople.filter((row) => !isDischarged(row));
  const dischargedPeople = readablePeople.filter((row) => isDischarged(row));
  const personIds = new Set(individuals.map((row) => row.id));
  const siteIds = new Set(sites.map((row) => row.id));
  const memberships = store.db.memberships.filter((row) => row.agencyId === session.agencyId &&
    (isAgencyWideViewer(session) || row.userId === session.userId || (row.siteId && siteIds.has(row.siteId))));
  // Mirrors requirements_select: an Individual's requirement follows the
  // Individual (a person-level assignee reads it without the house); a
  // house requirement follows the house.
  const allRequirements = store.db.requirements.filter(
    (row) => row.agencyId === session.agencyId && canViewPeople &&
      (row.individualId ? personIds.has(row.individualId) : siteIds.has(row.siteId)),
  );
  const scorecard = metrics((session.roleKey === "hr"
    ? store.db.requirements.filter((row) => row.agencyId === session.agencyId)
    : allRequirements).map((row) => mapRequirement(store, row)));
  const requirements = canViewPeople ? allRequirements : [];
  const versions = canViewPeople
    ? store.db.versions.filter((row) => row.agencyId === session.agencyId && hasPermission(session, "documents.view") &&
        store.db.documents.some((doc) => doc.id === row.documentId && personIds.has(doc.individualId)))
    : [];
  const packets = canViewPeople
    ? store.db.packets.filter((row) => row.agencyId === session.agencyId && personIds.has(row.individualId))
    : [];
  // T110: activity.read opens the workforce slice; D50: the HR role's
  // activity.read opens the full feed (shared rule with the hosted
  // policies — see activityAccess.ts); everyone else keeps their own.
  const audit = readableAudit(store, session);
  // T664: people whose account is deactivated leave the roster (deactivatedStaff).
  const deactivatedIds = new Set(store.db.profiles.filter((p) => p.deactivatedAt).map((p) => p.id));
  const managerBySite = Object.fromEntries(
    memberships
      .filter((m) => m.role === "manager" && m.siteId && !deactivatedIds.has(m.userId))
      .map((m) => {
        const profile = store.db.profiles.find((p) => p.id === m.userId)!;
        return [m.siteId as string, profile.fullName];
      }),
  );
  const fallbackManager =
    store.db.profiles.find(
      (p) => !p.deactivatedAt && memberships.find((m) => m.userId === p.id)?.role === "administrator",
    )?.fullName ?? session.fullName;
  const colors = ["purple", "green", "peach", "blue"];
  const orderReminderDays = operatingRulesFrom(
    new LocalRulesStore({
      userId: session.userId,
      fullName: session.fullName,
      isOperator: false,
      adminOfAgencyId: null,
      memberOfAgencyIds: [session.agencyId],
    }).effectiveNow(session.agencyId),
  ).orderReminderDays;
  // One person as the people views read them (active list and the T456
  // discharged archive share it).
  const personView = (person: IndividualRecord, i: number) => {
      const site = sites.find((s) => s.id === person.siteId);
      const profile = normalizeProfile(person, person.profile);
      return {
        id: person.id,
        name: person.fullName,
        // A person-level assignee reads this Individual without their house
        // (not in `sites`): the house name still labels the person (mirrors
        // hosted readable_individual_site_names).
        site: site?.name ??
          store.db.sites.find((s) => s.id === person.siteId && s.agencyId === session.agencyId)?.name ??
          "Unknown site",
        siteId: person.siteId,
        dateOfBirth: person.dateOfBirth,
        manager: managerBySite[person.siteId] ?? fallbackManager,
        initials: person.fullName
          .split(" ")
          .map((part) => part[0])
          .join(""),
        color: colors[i % 4],
        profile,
        photoUrl: null,
        photoTakenOn: null,
      };
  };
  const staffRow = (membership: Membership) => {
      const profile = store.db.profiles.find((p) => p.id === membership.userId)!;
      const site = membership.siteId
        ? sites.find((s) => s.id === membership.siteId)
        : undefined;
      return {
        id: profile.id,
        name: profile.fullName,
        role: roleLabel(membership.roleKey ?? membership.role, profile.jobTitle),
        site: site?.name ?? "Agency-wide",
        siteId: membership.siteId,
        // Home-site NAME from the full agency site set: the viewer's
        // access-scoped `sites` list above must not decide whether a
        // colleague "has" a home (the Binder Board's "No home assigned"
        // defect — a colleague at a house the viewer cannot open still
        // has that home).
        siteName: membership.siteId
          ? (store.db.sites.find(
              (s) => s.id === membership.siteId && s.agencyId === session.agencyId,
            )?.name ?? null)
          : null,
        assignedSiteIds: assignedHouseIds(store.db.assignments, profile.id, today),
        email: profile.email,
        username: profile.username,
        appRole: membership.role,
        roleKey: membership.roleKey ?? membership.role,
        expiresOn: membership.expiresOn ?? null,
        hiredOn: profile.hiredOn ?? null,
        supervisorId: profile.supervisorId ?? null,
        accountStatus: profile.deactivatedAt ? ("deactivated" as const) : ("active" as const),
      };
  };
  return {
    session,
    sites: sites.map((site, i) => ({
      id: site.id,
      name: site.name,
      address: site.address,
      program: store.db.programs.find((p) => p.id === site.programId)?.name ?? "",
      manager: managerBySite[site.id] ?? fallbackManager,
      color: ["purple", "green", "peach", "blue", "pink", "green"][i % 6],
      initials: (managerBySite[site.id] ?? fallbackManager)
        .split(" ")
        .map((part) => part[0])
        .join(""),
      ...normalizeSiteFacts(site),
    })),
    individuals: individuals.map((person, i) => personView(person, i)),
    dischargedIndividuals: dischargedPeople.map((person, i): DischargedIndividualView => {
      const last = [...(store.db.individualDischarges ?? [])]
        .filter((row) => row.individualId === person.id && row.kind === "discharged")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
      return {
        ...personView(person, i),
        status: "discharged",
        reasonLabel: last?.reasonLabel ?? "",
        note: last?.note ?? "",
        dischargedByName: last?.actedByName ?? "",
      };
    }),
    dischargedPlanStacks: dischargedPeople.map((person) =>
      mapPlanStack(store, session, person, orderReminderDays),
    ),
    staff: memberships.filter((m) => !deactivatedIds.has(m.userId)).map(staffRow),
    deactivatedStaff: memberships.filter((m) => deactivatedIds.has(m.userId)).map(staffRow),
    requirements: requirements.map((row) => mapRequirement(store, row)),
    plans: versions.map((version) => mapPlan(store, version)),
    activity: audit.map((event) => localActivity(event, readableIndividualName(store, session))),
    packets: packets.map((packet) => packetDetail(store, packet)),
    planStacks: individuals.map((person) =>
      mapPlanStack(store, session, person, orderReminderDays),
    ),
    roles: rolesFor(store, session.agencyId),
    scorecard,
    monthly: {
      equipment: store.db.adaptiveEquipment.filter((row) => row.agencyId === session.agencyId && personIds.has(row.individualId)),
      equipmentLogs: store.db.equipmentMonthLogs.filter((log) =>
        store.db.adaptiveEquipment.some(
          (item) => item.id === log.equipmentId && item.agencyId === session.agencyId && personIds.has(item.individualId),
        ),
      ),
      drills: store.db.emergencyDrills.filter((row) => row.agencyId === session.agencyId && siteIds.has(row.siteId)),
      safetyReports: store.db.homeSafetyReports.filter((row) => row.agencyId === session.agencyId && siteIds.has(row.siteId)),
    },
    monthlyDue: normalizeMonthlyDue(
      store.db.agencies.find((row) => row.id === session.agencyId)?.monthlyDue,
    ),
    siteReviews: (store.db.siteReviews ?? [])
      .filter((row) => row.agencyId === session.agencyId && siteIds.has(row.siteId))
      .map((row) => normalizeSiteReview(applyWellWaterDefault(row, siteFactsFrom(
        sites.find((site) => site.id === row.siteId) ?? {
          id: row.siteId,
          agencyId: row.agencyId,
          programId: "",
          name: "",
          address: "",
        },
      )))),
    branding: { logoUrl: null },
    assignmentSiteIds,
    assignedIndividualIds: assignedIndividualIds.filter((id) => personIds.has(id)),
    houseStaffIds: houseStaffIdsBySite(
      sites.map((row) => row.id),
      store.db.memberships.filter((row) => row.agencyId === session.agencyId),
      store.db.assignments.filter((row) => row.agencyId === session.agencyId),
      today,
    ),
  };
}

/**
 * X7 (d): the local mirror of the hr_shifts_audit / hr_open_shifts_audit
 * triggers. The local HR and open-shift stores call append() before they
 * write a shift change; it adds the entries to this store's audit log and
 * persists them, or throws having kept none of them. It returns how to take
 * them back when the schedule write then fails (src/data/localShiftAudit.ts
 * describes the order). One handle per store.
 */
const shiftAuditLogs = new WeakMap<MemoryStore, LocalShiftAuditLog>();

function shiftAuditLogFor(store: MemoryStore): LocalShiftAuditLog {
  const known = shiftAuditLogs.get(store);
  if (known) return known;
  // The browser's store must read back what was saved before it is written,
  // or persisting would overwrite it. hydrate() has no await, so this call
  // finishes loading before it returns.
  const ready = () => {
    if (store === browserStore && !hydrated) void hydrate();
    return true;
  };
  const handle: LocalShiftAuditLog = {
    holdsAgency: (agencyId) => ready() && store.db.agencies.some((agency) => agency.id === agencyId),
    signedInTo: (agencyId) => ready() && currentSession(store)?.agencyId === agencyId,
    append(changes, fallbackActorId) {
      const names: ShiftAuditNames = {
        siteName: (siteId) => store.db.sites.find((site) => site.id === siteId)?.name ?? null,
        staffName: (staffId) => store.db.profiles.find((profile) => profile.id === staffId)?.fullName ?? null,
      };
      const entries = changes.flatMap((change) => shiftAuditEntries(change, names));
      if (!entries.length) return () => {};
      const session = currentSession(store);
      const added: LocalDatabase["audit"] = [];
      const takeOut = () => {
        for (const row of added) {
          const at = store.db.audit.indexOf(row);
          if (at >= 0) store.db.audit.splice(at, 1);
        }
      };
      try {
        for (const entry of entries) {
          const row: LocalDatabase["audit"][number] = {
            id: crypto.randomUUID(),
            agencyId: entry.agencyId,
            // auth.uid() in the trigger: whoever is signed in.
            actorId: session?.agencyId === entry.agencyId ? session.userId : fallbackActorId,
            action: entry.action,
            targetType: entry.targetType,
            targetId: entry.targetId,
            detail: entry.detail,
            createdAt: new Date().toISOString(),
            metadata: entry.metadata,
          };
          store.db.audit.unshift(row);
          added.push(row);
        }
        persistMetaNow(store);
      } catch (err) {
        takeOut();
        throw err;
      }
      // Out of memory first, so even a refused write below leaves the next
      // successful save to overwrite the stored entry.
      return () => {
        takeOut();
        persistMetaNow(store);
      };
    },
  };
  shiftAuditLogs.set(store, handle);
  return handle;
}

/** MESSAGING: monotonic clock backing LocalApi.messageNow(). */
let messageClockMs = 0;

export class LocalApi implements ComplyraApi {
  constructor(private store: MemoryStore = browserStore) {
    // X7 (d): the local HR and open-shift stores write their Activity
    // entries into this store's audit log as part of each scheduling save
    // (taken back if the schedule write is then refused).
    registerLocalShiftAuditLog(shiftAuditLogFor(store));
  }

  // ── LIFE EVENTS — per-Individual timeline (local) ─────────────────────
  // Context, not compliance: nothing here queues a notification or a due
  // item, ever. Domain rules live in src/data/lifeEvents.ts; the hosted
  // API mirrors these semantics and the DB backstops them
  // (supabase/migrations/20261027190000_life_events.sql).

  private ensureLifeEvents() {
    const db = this.store.db;
    db.lifeEvents ??= [];
    return db;
  }

  private lifeEventStaffName(userId: string): string {
    return (
      this.store.db.profiles.find((row) => row.id === userId)?.fullName ??
      "Staff member"
    );
  }

  private lifeEventView(row: LifeEventRow) {
    return toLifeEventView(row, (userId) => this.lifeEventStaffName(userId));
  }

  private assertLifeEventEditor(session: SessionUser) {
    if (!canRecordLifeEvents(session)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private requireLifeEvent(
    lifeEventId: string,
    agencyId: string,
  ): LifeEventRow {
    const row = (this.store.db.lifeEvents ?? []).find(
      (item) => item.id === lifeEventId && item.agencyId === agencyId,
    );
    if (!row) throw new Error("Life event not found.");
    return row;
  }

  async listLifeEvents(individualId: string) {
    const session = assertSession(this.store);
    this.ensureLifeEvents();
    try {
      accessibleIndividual(this.store, session, individualId);
    } catch {
      return [];
    }
    const rows = (this.store.db.lifeEvents ?? []).filter(
      (row) =>
        row.agencyId === session.agencyId &&
        row.individualId === individualId &&
        row.voidedAt === null,
    );
    return sortLifeEvents(rows).map((row) => this.lifeEventView(row));
  }

  async createLifeEvent(input: {
    individualId: string;
    eventDate: string;
    category: string;
    title: string;
    note?: string;
    relatedGerId?: string | null;
  }) {
    const session = assertSession(this.store);
    this.assertLifeEventEditor(session);
    this.ensureLifeEvents();
    const person = accessibleIndividual(
      this.store,
      session,
      input.individualId,
    );
    const draft = validateLifeEventDraft(input);
    const row: LifeEventRow = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: person.siteId,
      individualId: person.id,
      eventDate: draft.eventDate,
      category: draft.category,
      title: draft.title,
      note: draft.note,
      relatedGerId: draft.relatedGerId,
      recordedBy: session.userId,
      createdAt: new Date().toISOString(),
      updatedBy: null,
      updatedAt: null,
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
    };
    this.store.db.lifeEvents!.push(row);
    await persistMeta(this.store);
    return this.lifeEventView(row);
  }

  async updateLifeEvent(lifeEventId: string, patch: LifeEventDraft) {
    const session = assertSession(this.store);
    this.assertLifeEventEditor(session);
    this.ensureLifeEvents();
    const row = this.requireLifeEvent(lifeEventId, session.agencyId);
    if (row.voidedAt) {
      throw new Error("A voided life event cannot be changed.");
    }
    accessibleIndividual(this.store, session, row.individualId);
    const draft = validateLifeEventDraft(patch);
    row.eventDate = draft.eventDate;
    row.category = draft.category;
    row.title = draft.title;
    row.note = draft.note;
    row.relatedGerId = draft.relatedGerId;
    row.updatedBy = session.userId;
    row.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
    return this.lifeEventView(row);
  }

  async voidLifeEvent(lifeEventId: string, reason: string) {
    const session = assertSession(this.store);
    this.assertLifeEventEditor(session);
    this.ensureLifeEvents();
    const row = this.requireLifeEvent(lifeEventId, session.agencyId);
    if (row.voidedAt) {
      throw new Error("That life event is already voided.");
    }
    accessibleIndividual(this.store, session, row.individualId);
    row.voidReason = validateVoidReason(reason);
    row.voidedBy = session.userId;
    row.voidedAt = new Date().toISOString();
    await persistMeta(this.store);
    return this.lifeEventView(row);
  }

    async listConsentPackets() {
        const session = assertSession(this.store);
        assertConsentRole(session);
        if (session.roleKey === 'dsp')
            return [];
        return structuredClone((this.store.db.consentPackets ?? []).filter(p => p.agencyId === session.agencyId && canReadIndividual(session, this.store.db.individuals.find(i => i.id === p.individualId)!, this.store.db.assignments, this.store.db.individuals)).map(p => ({ ...p, audit: (this.store.db.consentPacketAudit ?? []).filter(a => a.packetId === p.id) })));
    }
    private packetForWrite(id: string) {
        const session = assertSession(this.store);
        assertConsentRole(session, true);
        const packet = this.store.db.consentPackets?.find(p => p.id === id && p.agencyId === session.agencyId);
        if (!packet)
            throw new Error('Packet not found.');
        accessibleIndividual(this.store, session, packet.individualId);
        if (packet.signedAt)
            throw new Error('Signed packets are immutable.');
        return { packet, session };
    }
    private packetAudit(packetId: string, event: string, signer?: PacketSignature) {
        this.store.db.consentPacketAudit ??= [];
        this.store.db.consentPacketAudit.push({ packetId, event, at: new Date().toISOString(), signerName: signer?.printedName, authority: signer?.authority });
    }
    async createConsentPacket(input: PacketCreateInput) {
        const session = assertSession(this.store);
        assertConsentRole(session, true);
        assertPacketDates(input);
        const person = accessibleIndividual(this.store, session, input.individualId);
        assertPacketTypes(this.store.db.consentTypes?.[session.agencyId] ?? DEFAULT_CONSENT_TYPES, PACKET_ITEMS);
        const id = crypto.randomUUID();
        this.store.db.consentPackets ??= [];
        this.store.db.consentPackets.push({ id, agencyId: session.agencyId, individualId: person.id, createdBy: session.userId, createdAt: new Date().toISOString(),
            snapshot: { individualName: person.fullName, agencyName: session.agencyName, signerName: input.signerName, effectiveOn: input.effectiveOn, reviewOn: input.reviewOn, copyVersion: PACKET_COPY_VERSION, items: structuredClone(PACKET_ITEMS), healthScope: [...HEALTH_SCOPE], sections: structuredClone(PACKET_SECTIONS) },
            status: 'draft', generatedAt: null, sentAt: null, openedAt: null, signedAt: null, filedAt: null, linkExpiresAt: null, outstandingAfterDays: input.outstandingAfterDays, choices: null, signer: null, evidenceName: null });
        this.packetAudit(id, 'draft');
        await persistMeta(this.store);
        return id;
    }
    async generateConsentPacket(id: string) {
        const { packet } = this.packetForWrite(id);
        if (packet.status !== 'draft' && packet.status !== 'generated')
            throw new Error('Packet already sent.');
        packet.status = 'generated';
        packet.generatedAt ??= new Date().toISOString();
        this.packetAudit(id, 'generated');
        await persistMeta(this.store);
    }
    async sendConsentPacket(id: string, expiresInDays: number) {
        const { packet } = this.packetForWrite(id);
        if (!Number.isInteger(expiresInDays) || expiresInDays < 1 || expiresInDays > 30 || packet.status === 'draft')
            throw new Error('Generate the packet, then choose a link expiry from 1 to 30 days.');
        const token = newPacketToken();
        const hash = await tokenHash(token);
        if (packet.signedAt)
            throw new Error('Signed packets are immutable.');
        const expiresAt = new Date(Date.now() + expiresInDays * 86400000).toISOString();
        this.store.db.consentPacketTokens ??= {};
        this.store.db.consentPacketTokens[id] = { hash, expiresAt };
        packet.status = 'sent';
        packet.sentAt = new Date().toISOString();
        packet.linkExpiresAt = expiresAt;
        this.packetAudit(id, 'sent');
        await persistMeta(this.store);
        return token;
    }
    private async packetFromToken(token: string) {
        await hydrate();
        if (!/^[0-9a-f]{64}$/.test(token))
            throw new Error('Signing link is unavailable or expired.');
        const hash = await tokenHash(token);
        const entry = Object.entries(this.store.db.consentPacketTokens ?? {}).find(([, v]) => v.hash === hash);
        const packet = this.store.db.consentPackets?.find(p => p.id === entry?.[0]);
        if (!packet || packet.signedAt || packet.status !== 'sent' || !entry || entry[1].expiresAt <= new Date().toISOString())
            throw new Error('Signing link is unavailable or expired.');
        return packet;
    }
    async openConsentPacket(token: string): Promise<PacketPublicView> {
        const packet = await this.packetFromToken(token);
        packet.openedAt ??= new Date().toISOString();
        this.packetAudit(packet.id, 'opened');
        await persistMeta(this.store);
        return structuredClone({ id: packet.id, snapshot: packet.snapshot });
    }
    /**
     * Every check a packet completion makes, with NO writes: the evidence
     * bytes are stored only after this passes, and the packet transitions
     * only after they are stored, so a failed file write leaves the
     * packet exactly as it was — still open, retryable (PR #252 review).
     */
    private prepareLocalPacket(packet: ConsentPacket, choices: PacketChoices, signer: PacketSignature, external: boolean) {
        if (packet.signedAt)
            throw new Error('Signed packets are immutable.');
        validatePacketSubmission(choices, signer, packet.snapshot, external ? 'link' : 'paper');
        // The latest section date bounds them all.
        packetSignerDate(packetSignedOn(signer));
        if (packetSignedOn(signer) > packet.snapshot.reviewOn)
            throw new Error('Signing date is after the packet review date.');
        const db = this.store.db;
        const consents = db.consents ?? [];
        const actor = external ? null : assertSession(this.store).userId;
        const now = new Date().toISOString();
        const versions: import("./consents").ConsentRecord[] = [];
        for (const item of packet.snapshot.items) {
            const signed = itemSignature(packet.snapshot, signer, item.key);
            const previous = [...consents].reverse().find(r => r.agencyId === packet.agencyId && r.individualId === packet.individualId && r.typeId === item.typeId && r.activatedAt && !consents.some(n => n.supersedesId === r.id && n.activatedAt));
            versions.push({ id: crypto.randomUUID(), agencyId: packet.agencyId, individualId: packet.individualId, typeId: item.typeId, packetId: packet.id,
                covers: item.text, outcome: choices[item.key], giver: signed.authority === 'Self' ? 'individual' : signed.authority === 'Guardian' ? 'guardian' : 'representative',
                giverName: signed.printedName, relationship: signed.authority + (signed.authorityOther ? ': ' + signed.authorityOther : ''), signedOn: signed.signedOn,
                effectiveOn: packet.snapshot.effectiveOn, reviewOn: packet.snapshot.reviewOn, supersedesId: previous?.id ?? null, createdBy: packet.createdBy, createdAt: now, activatedBy: actor, activatedAt: now });
        }
        for (const version of versions) assertSingleConsentActivation(version, [...consents, ...versions.filter(v => v.id !== version.id)], db.consentRevocations ?? []);
        return { versions, now };
    }
    /**
     * The packet transition — run only after the evidence bytes are stored.
     *
     * Everything is RE-PREPARED here against the current register (PR #252
     * review): while the bytes were being written, another packet for the
     * same Individual may have completed, so the predecessor links and the
     * single-active-version check computed before the await are stale.
     * prepareLocalPacket + the writes below run with no await between them,
     * so nothing can interleave with this commit.
     */
    private applyLocalPacket(packet: ConsentPacket, choices: PacketChoices, signer: PacketSignature, evidence: PacketEvidence, external: boolean) {
        // An external signer's link must still be live after the await (a
        // manager may have revoked it, or another tab signed through it).
        if (external && !this.store.db.consentPacketTokens?.[packet.id])
            throw new Error('Signing link is unavailable or expired.');
        const { versions, now } = this.prepareLocalPacket(packet, choices, signer, external);
        const db = this.store.db;
        db.consents ??= [];
        db.consents.push(...versions);
        packet.choices = structuredClone(choices);
        packet.signer = structuredClone(signer);
        packet.signedAt = now;
        packet.filedAt = now;
        packet.status = 'filed';
        packet.evidenceName = evidence.name;
        db.consentPacketEvidence ??= {};
        // A stub only — the bytes go to the file store (see packetEvidencePath).
        db.consentPacketEvidence[packet.id] = packetEvidenceStub(evidence);
        delete db.consentPacketTokens?.[packet.id];
        this.packetAudit(packet.id, 'signed', signer);
        this.packetAudit(packet.id, 'filed', signer);
        if (db.memberships.some(m => m.agencyId === packet.agencyId && m.userId === packet.createdBy && canManageConsents(m.roleKey) && (!m.expiresOn || m.expiresOn >= todayIso())))
            this.pushRecognitionNotification({ agencyId: packet.agencyId, userId: packet.createdBy, roleKey: null, type: 'consent.packet_signed', title: 'Consent packet filed', body: `${packet.snapshot.individualName}: signed consent packet filed.`, deepLink: '/consents', entityType: 'consent_packet', entityId: packet.id, dedupeKey: `consent.packet_signed:${packet.id}:${packet.createdBy}` });
    }
    async signConsentPacket(token: string, choices: PacketChoices, signer: PacketSignature) {
        const packet = await this.packetFromToken(token);
        validatePacketSubmission(choices, signer, packet.snapshot, 'link');
        const pdf = buildConsentPacketPdf(packet.snapshot, choices, signer, {
            logoDataUrl: await logoDataUrlFor(this.store, packet.agencyId),
        });
        const base64 = pdf.output('datauristring').split(',')[1];
        const evidence = { name: 'Signed consent packet.pdf', mime: 'application/pdf', base64 };
        // Fail fast before any write; apply re-prepares after the await.
        this.prepareLocalPacket(packet, choices, signer, true);
        await storePacketEvidenceBytes('consent', packet.id, evidence);
        this.applyLocalPacket(packet, choices, signer, evidence, true);
        await persistMeta(this.store);
        return evidence;
    }
    async filePaperConsentPacket(id: string, choices: PacketChoices, signer: PacketSignature, file: File) {
        const evidence = await packetFile(file);
        const { packet } = this.packetForWrite(id);
        if (packet.status === 'draft')
            throw new Error('Generate the packet before filing.');
        // Fail fast before any write; apply re-prepares after the await.
        this.prepareLocalPacket(packet, choices, signer, false);
        await storePacketEvidenceBytes('consent', packet.id, evidence);
        this.applyLocalPacket(packet, choices, signer, evidence, false);
        await persistMeta(this.store);
    }
    async getConsentPacketEvidence(id: string) {
        if (!(await this.listConsentPackets()).some(p => p.id === id))
            throw new Error('Packet not found.');
        const stored = this.store.db.consentPacketEvidence?.[id];
        const evidence = stored ? await loadPacketEvidence('consent', id, stored) : null;
        if (!evidence)
            throw new Error('No signed evidence filed.');
        return evidence;
    }
    async listRightsPackets() {
        const session = assertSession(this.store);
        assertConsentRole(session);
        if (session.roleKey === 'dsp')
            return [];
        return structuredClone((this.store.db.rightsPackets ?? []).filter(p => p.agencyId === session.agencyId && canReadIndividual(session, this.store.db.individuals.find(i => i.id === p.individualId)!, this.store.db.assignments, this.store.db.individuals)));
    }
    private rightsPacketForWrite(id: string) {
        const session = assertSession(this.store);
        assertConsentRole(session, true);
        const packet = this.store.db.rightsPackets?.find(p => p.id === id && p.agencyId === session.agencyId);
        if (!packet)
            throw new Error('Rights packet not found.');
        accessibleIndividual(this.store, session, packet.individualId);
        if (packet.status !== 'awaiting_signature')
            throw new Error('Completed rights packets are immutable. Start a new packet for the next year.');
        return { packet, session };
    }
    async createRightsPacket(input: { individualId: string; signerName: string }) {
        const session = assertSession(this.store);
        assertConsentRole(session, true);
        validateRightsPacketStart(input);
        const person = accessibleIndividual(this.store, session, input.individualId);
        const id = crypto.randomUUID();
        this.store.db.rightsPackets ??= [];
        this.store.db.rightsPackets.push({ id, agencyId: session.agencyId, individualId: person.id, createdBy: session.userId, createdAt: new Date().toISOString(),
            signerName: input.signerName.trim(), reviewedBy: '', packetOn: null, status: 'awaiting_signature', signer: null, signedAt: null, filedAt: null, evidenceName: null, copyVersion: RIGHTS_PACKET_COPY_VERSION });
        await persistMeta(this.store);
        return id;
    }
    private async completeRightsPacket(packet: RightsPacket, input: RightsPacketCompletion, evidence: PacketEvidence | null) {
        const fields = rightsCompletionFields(structuredClone(input));
        validateRightsCompletion(fields);
        // Store the evidence bytes BEFORE any packet change: a failed file
        // write must leave the packet awaiting signature and retryable.
        if (evidence) {
            await storePacketEvidenceBytes('rights', packet.id, evidence);
            // Re-checked after the await: another completion may have landed.
            if (packet.status !== 'awaiting_signature')
                throw new Error('Completed rights packets are immutable. Start a new packet for the next year.');
        }
        const now = new Date().toISOString();
        packet.reviewedBy = fields.reviewedBy.trim();
        // The manager-typed date is authoritative: stored exactly as
        // entered, never re-stamped to the completion time.
        packet.packetOn = fields.packetOn;
        packet.signer = structuredClone(fields.signer);
        packet.signedAt = now;
        if (evidence) {
            packet.status = 'filed';
            packet.filedAt = now;
            packet.evidenceName = evidence.name;
            this.store.db.rightsPacketEvidence ??= {};
            // A stub only — the bytes go to the file store (see packetEvidencePath).
            this.store.db.rightsPacketEvidence[packet.id] = packetEvidenceStub(evidence);
        }
        else {
            packet.status = 'signed';
        }
        const person = this.store.db.individuals.find(i => i.id === packet.individualId);
        if (this.store.db.memberships.some(m => m.agencyId === packet.agencyId && m.userId === packet.createdBy && canManageConsents(m.roleKey) && (!m.expiresOn || m.expiresOn >= todayIso())))
            this.pushRecognitionNotification({ agencyId: packet.agencyId, userId: packet.createdBy, roleKey: null, type: 'consent.packet_signed', title: 'Rights packet completed', body: `${person?.fullName ?? 'Individual'}: annual Rights packet ${evidence ? 'filed' : 'signed'}.`, deepLink: '/consents', entityType: 'rights_packet', entityId: packet.id, dedupeKey: `rights.packet_signed:${packet.id}:${packet.createdBy}` });
        await persistMeta(this.store);
    }
    async signRightsPacket(id: string, input: RightsPacketCompletion) {
        const { packet } = this.rightsPacketForWrite(id);
        await this.completeRightsPacket(packet, input, null);
    }
    async filePaperRightsPacket(id: string, input: RightsPacketCompletion, file: File) {
        const evidence = await packetFile(file);
        const { packet } = this.rightsPacketForWrite(id);
        await this.completeRightsPacket(packet, input, evidence);
    }
    async getRightsPacketEvidence(id: string) {
        if (!(await this.listRightsPackets()).some(p => p.id === id))
            throw new Error('Rights packet not found.');
        const stored = this.store.db.rightsPacketEvidence?.[id];
        const evidence = stored ? await loadPacketEvidence('rights', id, stored) : null;
        if (!evidence)
            throw new Error('No signed evidence filed.');
        return evidence;
    }
    async getConsents(): Promise<ConsentRegister> {
        const session = assertSession(this.store);
        assertConsentRole(session);
        const db = this.store.db;
        const individuals = db.individuals.filter(p => canReadIndividual(session, p, db.assignments, db.individuals));
        const ids = new Set(individuals.map(p => p.id));
        const allRecords = (db.consents ?? []).filter(r => r.agencyId === session.agencyId && ids.has(r.individualId));
        const revocations = (db.consentRevocations ?? []).filter(r => allRecords.some(c => c.id === r.consentId));
        const records = session.roleKey === 'dsp' ? allRecords.filter(r => isConsentInForce(consentStatus(r, allRecords, revocations))) : allRecords;
        // T533: discharged people leave every consent count, gap, alert and
        // score; their records stay readable on the archived chart only.
        const split = splitConsentPeople(individuals);
        return structuredClone({ types: db.consentTypes?.[session.agencyId] ?? DEFAULT_CONSENT_TYPES,
            individuals: split.active, dischargedIndividuals: split.discharged, records,
            revocations: session.roleKey === 'dsp' ? [] : revocations });
    }
    private consentForWrite(id: string) {
        const session = assertSession(this.store);
        assertConsentRole(session, true);
        const row = this.store.db.consents?.find(r => r.id === id && r.agencyId === session.agencyId);
        if (!row)
            throw new Error('Consent not found.');
        accessibleIndividual(this.store, session, row.individualId);
        return { row, session };
    }
    async saveConsent(draft: ConsentDraft, id?: string) {
        draft = consentDraftFields(draft);
        const session = assertSession(this.store);
        assertConsentRole(session, true);
        accessibleIndividual(this.store, session, draft.individualId);
        const db = this.store.db;
        validateConsentDraft(draft, db.consentTypes?.[session.agencyId] ?? DEFAULT_CONSENT_TYPES);
        db.consents ??= [];
        if (id) {
            const { row } = this.consentForWrite(id);
            if (row.activatedAt || row.createdBy !== session.userId)
                throw new Error('Only your own draft can be edited.');
            if (draft.individualId !== row.individualId || draft.typeId !== row.typeId || draft.supersedesId !== row.supersedesId)
                throw new Error('Consent identity cannot change.');
            Object.assign(row, structuredClone(draft));
        }
        else {
            if (draft.supersedesId) {
                const { row: prior } = this.consentForWrite(draft.supersedesId);
                if (!prior.activatedAt || prior.individualId !== draft.individualId || prior.typeId !== draft.typeId)
                    throw new Error('Renew the same Individual and consent type.');
            }
            id = crypto.randomUUID();
            db.consents.push({ ...structuredClone(draft), id, agencyId: session.agencyId, createdBy: session.userId, createdAt: new Date().toISOString(), activatedBy: null, activatedAt: null });
        }
        await persistMeta(this.store);
        await this.sweepConsentAlerts();
        return id;
    }
    async activateConsent(id: string) {
        const { row, session } = this.consentForWrite(id);
        if (row.activatedAt || row.createdBy !== session.userId)
            throw new Error('Only your own draft can be activated.');
        validateConsentDraft(row, this.store.db.consentTypes?.[session.agencyId] ?? DEFAULT_CONSENT_TYPES, true);
        assertSingleConsentActivation(row, this.store.db.consents ?? [], this.store.db.consentRevocations ?? []);
        row.activatedAt = new Date().toISOString();
        row.activatedBy = session.userId;
        await persistMeta(this.store);
        await this.sweepConsentAlerts();
    }
    async revokeConsent(id: string, revokedOn: string, reason: string) {
        const { row, session } = this.consentForWrite(id);
        assertCalendarDate(revokedOn);
        if (!row.activatedAt || !reason.trim() || revokedOn < row.signedOn || revokedOn > todayIso())
            throw new Error('Use a revocation date from signing through today and give a reason.');
        this.store.db.consentRevocations ??= [];
        if (this.store.db.consentRevocations.some(r => r.consentId === id))
            throw new Error('This consent is already revoked.');
        this.store.db.consentRevocations.push({ consentId: id, revokedOn, reason: reason.trim(), revokedBy: session.userId, revokedByName: session.fullName });
        await persistMeta(this.store);
        await this.sweepConsentAlerts();
    }
    async saveConsentTypes(types: ConsentType[]) {
        const session = assertSession(this.store);
        if (!canConfigureConsentTypes(session))
            throw new Error('An administrator or agency-wide program manager configures consent types.');
        validateConsentTypes(types);
        const old = this.store.db.consentTypes?.[session.agencyId] ?? DEFAULT_CONSENT_TYPES;
        if (old.some(t => (this.store.db.consents ?? []).some(r => r.agencyId === session.agencyId && r.typeId === t.id) && !types.some(n => n.id === t.id && n.medication === t.medication)))
            throw new Error('Keep types referenced by consent history and their medication classification.');
        this.store.db.consentTypes ??= {};
        this.store.db.consentTypes[session.agencyId] = structuredClone(types);
        await persistMeta(this.store);
    }
    private async sweepConsentAlerts() {
        const session = assertSession(this.store);
        if (!canManageConsents(session.roleKey))
            return;
        const register = await this.getConsents();
        for (const payload of consentAlerts(register, this.store.db.memberships)) {
            // Wave 7B: before the fresh alert lands, retire the same gap's
            // unread sibling alerts for this recipient (a consent must not
            // sit in the bell as both "missing" and "expiring").
            if (payload.entityType === 'consent' && payload.entityId)
                this.retireConsentAlertSiblings(payload, consentAlertEntityIds(register, payload.entityId));
            this.pushRecognitionNotification(payload);
        }
        const outstandingPacketIds = new Set<string>();
        for (const packet of await this.listConsentPackets()) {
            if (!packetOutstanding(packet))
                continue;
            // T533: register.individuals is active people only, so a
            // discharged person's packet is neither chased nor kept live.
            const person = register.individuals.find(p => p.id === packet.individualId);
            if (!person)
                continue;
            outstandingPacketIds.add(packet.id);
            const pseudo: ConsentRegister = { ...register, individuals: [person], types: [{ id: 'packet', label: 'Outstanding consent packet', required: true, medication: true }], records: [], revocations: [] };
            for (const alert of consentAlerts(pseudo, this.store.db.memberships))
                this.pushRecognitionNotification({ ...alert, type: 'consent.packet_outstanding', entityType: 'consent_packet', entityId: packet.id, dedupeKey: `consent.packet_outstanding:${packet.id}:${alert.userId ?? alert.roleKey}` });
        }
        const rightsPackets = await this.listRightsPackets().catch(() => [] as RightsPacket[]);
        const rightsPeople = register.individuals.map(person => ({
            person,
            tracking: rightsTrackingFor(rightsPackets.filter(p => p.individualId === person.id)),
        }));
        for (const payload of rightsPacketAlerts(rightsPeople, this.store.db.memberships))
            this.pushRecognitionNotification(payload);
        // Retire stale consent alerts (batch 24): a stored consent.missing /
        // consent.expiring row lives only while its (type, entity) pair is a
        // current gap, and a consent.packet_outstanding row only while its
        // packet is outstanding. Recording or renewing the consent — or the
        // status flipping from "Expiring soon" to "Expired" — drops the old
        // pair, so the alert clears for every recipient at once: the same
        // lifecycle as missing-note notices retiring when the note is filed.
        // Retire = mark read (never delete), the same as the hosted
        // 20261031220000 sweep: a READ alert stays as history (wave 7B).
        const livePairs = consentAlertPairs(register);
        const retiredAt = new Date().toISOString();
        for (const row of this.store.db.notifications ?? []) {
            if (row.agencyId === session.agencyId && !row.readAt &&
                isStaleConsentNotification(row, livePairs, outstandingPacketIds))
                row.readAt = retiredAt;
        }
        await persistMeta(this.store);
    }

  async getCareScreeningData(individualId?: string): Promise<CareScreeningData> {
    const session = assertSession(this.store);
    if (!canViewCare(session.roleKey)) throw new Error("Care records are outside your access.");
    if (individualId) accessibleIndividual(this.store, session, individualId);
    const data = this.store.db.careScreening ?? emptyCareData();
    const visible = (id: string) => (!individualId || id === individualId) && this.store.db.individuals.some(p => p.id === id && canReadIndividual(session, p, this.store.db.assignments, this.store.db.individuals));
    const plans = data.plans.filter(p => p.agency_id === session.agencyId && visible(p.individual_id) && (session.roleKey !== 'dsp' || p.status === 'active'));
    return structuredClone({
      plans,
      acknowledgements: data.acknowledgements.filter(a => plans.some(p => p.id === a.plan_id)),
      types: canViewScreening(session.roleKey) ? data.types.filter(t => t.agency_id === session.agencyId) : [],
      screenings: canViewScreening(session.roleKey) ? data.screenings.filter(s => s.agency_id === session.agencyId && visible(s.individual_id)) : []
    });
  }
  async mutateCareScreening(input: CareAction) {
    const session = assertSession(this.store);
    const data = this.store.db.careScreening ??= emptyCareData();
    const now = new Date().toISOString();
    const manage = () => {
      if (!canManageCare(session.roleKey)) throw new Error('Only nurses manage care records.');
    };
    if (input.action === 'type') {
      manage();
      if (!input.name.trim() || !Number.isInteger(input.due_soon_days) || input.due_soon_days < 0 || input.due_soon_days > 365) throw new Error('Use a type name and a due-soon window from 0 to 365 days.');
      if (data.types.some(t => t.agency_id === session.agencyId && t.id !== input.id && t.name.toLowerCase() === input.name.trim().toLowerCase())) throw new Error('That screening type already exists.');
      const row = input.id ? data.types.find(t => t.id === input.id && t.agency_id === session.agencyId) : undefined;
      if (input.id && !row) throw new Error('Screening type not found.');
      if (row) Object.assign(row, {
        name: input.name.trim(),
        due_soon_days: input.due_soon_days,
        enabled: input.enabled
      });else data.types.push({
        id: crypto.randomUUID(),
        agency_id: session.agencyId,
        name: input.name.trim(),
        due_soon_days: input.due_soon_days,
        enabled: input.enabled
      });
    } else if (input.action === 'draft') {
      manage();
      accessibleIndividual(this.store, session, input.individual_id);
      validateCareDraft(input.draft);
      if (data.plans.some(p => p.individual_id === input.individual_id && p.status === 'draft')) throw new Error('Approve or retire the existing draft first.');
      const active = data.plans.find(p => p.individual_id === input.individual_id && p.status === 'active');
      if ((active?.id ?? undefined) !== input.previous_id) throw new Error('Revise the current active plan.');
      data.plans.push({
        ...structuredClone(input.draft),
        id: crypto.randomUUID(),
        agency_id: session.agencyId,
        individual_id: input.individual_id,
        status: 'draft',
        previous_id: input.previous_id ?? null,
        created_by: session.userId,
        created_at: now,
        approved_by: null,
        approved_at: null,
        retired_at: null
      });
    } else if (input.action === 'screening') {
      manage();
      accessibleIndividual(this.store, session, input.individual_id);
      validateScreening(input.draft);
      const row = input.id ? data.screenings.find(s => s.id === input.id && s.agency_id === session.agencyId && s.individual_id === input.individual_id) : undefined;
      if (input.id && !row) throw new Error('Screening not found.');
      const type = data.types.find(t => t.id === input.draft.type_id && t.agency_id === session.agencyId && (t.enabled || row?.type_id === t.id));
      if (!type) throw new Error('Choose an enabled screening type.');
      if (row) Object.assign(row, structuredClone(input.draft));else data.screenings.push({
        ...structuredClone(input.draft),
        id: crypto.randomUUID(),
        agency_id: session.agencyId,
        individual_id: input.individual_id
      });
    } else {
      const plan = data.plans.find(p => p.id === input.id && p.agency_id === session.agencyId);
      if (!plan) throw new Error('Care plan not found.');
      accessibleIndividual(this.store, session, plan.individual_id);
      if (input.action === 'approve') {
        if (!canApproveCare(session.roleKey) || plan.status !== 'draft') throw new Error('Only a nurse or Program Manager can approve a draft.');
        const active = data.plans.find(p => p.individual_id === plan.individual_id && p.status === 'active');
        if ((active?.id ?? null) !== plan.previous_id) throw new Error('The active plan changed. Create a new revision.');
        if (active) {
          active.status = 'revised';
          active.retired_at = now;
        }
        plan.status = 'active';
        plan.approved_by = session.userId;
        plan.approved_at = now;
      } else if (input.action === 'retire') {
        manage();
        if (!['active', 'draft'].includes(plan.status)) throw new Error('This plan is already in history.');
        if (plan.status === 'active' && data.plans.some(p => p.individual_id === plan.individual_id && p.status === 'draft')) throw new Error('Approve or retire the pending draft first.');
        plan.status = 'retired';
        plan.retired_at = now;
      } else {
        if (!canAcknowledgeCare(session.roleKey) || plan.status !== 'active') throw new Error('Only supporting staff can acknowledge an active plan.');
        if (!data.acknowledgements.some(a => a.plan_id === plan.id && a.user_id === session.userId)) data.acknowledgements.push({
          plan_id: plan.id,
          user_id: session.userId,
          acknowledged_at: now
        });
      }
    }
    await persistMeta(this.store);
  }
  async sweepCareScreening() {
    const session = assertSession(this.store);
    const data = await this.getCareScreeningData();
    const notices = [...data.plans.filter(p => overdueCare(p)).map(p => ({
      id: p.id,
      person: p.individual_id,
      type: 'care.review_overdue',
      title: 'Care plan review overdue',
      date: p.items.map(i => i.review_on).sort()[0],
      roles: ['nurse', 'house_manager']
    })), ...data.screenings.flatMap(s => {
      const status = screeningStatus(s, data.types.find(t => t.id === s.type_id)!);
      return ['due soon', 'overdue'].includes(status) ? [{
        id: s.id,
        person: s.individual_id,
        type: status === 'overdue' ? 'screening.overdue' : 'screening.due_soon',
        title: `Health screening ${status}`,
        date: s.due_on,
        roles: ['nurse', 'program_manager', 'house_manager']
      }] : [];
    })];
    for (const n of notices) {
      const person = this.store.db.individuals.find(p => p.id === n.person)!;
      for (const m of this.store.db.memberships.filter(m => m.agencyId === session.agencyId && n.roles.includes(m.roleKey) && this.store.db.profiles.some(p => p.id === m.userId && !p.mustChangePassword) && (!m.expiresOn || m.expiresOn >= todayIso()) && (m.roleKey === 'program_manager' || m.siteId === person.siteId))) {
        this.pushRecognitionNotification({
          agencyId: session.agencyId,
          userId: m.userId,
          roleKey: null,
          type: n.type,
          title: n.title,
          body: `${person.fullName}: due ${n.date}`,
          deepLink: `/plans/${person.id}#chart-care-plans`,
          entityType: 'individual',
          entityId: person.id,
          dedupeKey: `${n.type}:${n.id}:${n.date}:${m.userId}`
        });
      }
    }
    await persistMeta(this.store);
  }

  /** Wave 7M clear set from the most recent full sweep (reused by fast reads). */
  private lastMedClearSiteIds = new Set<string>();

  async listNotifications(options: NotificationListOptions = {}) {
    const session = assertSession(this.store);
    let medClearSiteIds = this.lastMedClearSiteIds;
    if (options.sweep !== false) {
      medClearSiteIds = await this.sweepOperatingReminders();
      this.lastMedClearSiteIds = medClearSiteIds;
      await this.sweepConsentAlerts();
      if (canViewCare(session.roleKey)) await this.sweepCareScreening();
      await this.sweepPhysicianOrderReminders();
      await this.sweepCertificateReminders();
      await this.sweepShiftNotices();
      await this.sweepAppointmentReminders();
    }
    return (this.store.db.notifications ?? []).filter(row => !row.type.startsWith('consent.') || canManageConsents(session.roleKey))
      // Wave 7M: an "Unmarked medication" row retires once the sweep in
      // this same call verified the site has no overdue unmarked dose.
      .filter((row) => !medUnrecordedRowRetired({ type: row.type, entityId: row.entityId }, medClearSiteIds))
      .filter((row) => row.agencyId === session.agencyId &&
      (row.userId === session.userId || (!row.userId && row.roleKey === session.roleKey)))
      .map((row) => ({
        id: row.id, agency_id: row.agencyId, user_id: row.userId, role_key: row.roleKey,
        type: row.type as import("../features/notifications/notify").NotificationType,
        title: row.title, body: row.body, deep_link: row.deepLink, entity_type: row.entityType,
        entity_id: row.entityId, dedupe_key: row.dedupeKey, created_at: row.createdAt,
        read_at: row.userId ? row.readAt : this.store.db.notificationReads?.[`${session.userId}:${row.id}`] ?? null,
      })).sort((a, b) => b.created_at.localeCompare(a.created_at))
      // Wave 4A: newest 100 plus every unread row — unread alerts are
      // never buried past the window by bulk read history.
      .filter((row, index) => index < NOTIFICATION_RECENT_WINDOW || !row.read_at);
  }

  async markNotificationsRead(ids: string[]) {
    const session = assertSession(this.store);
    // T562: marking read never re-runs the sweeps — the fast read is enough
    // to decide which rows this reader can see.
    const visible = new Set((await this.listNotifications({ sweep: false })).map((row) => row.id));
    const now = new Date().toISOString();
    this.store.db.notificationReads ??= {};
    for (const row of this.store.db.notifications ?? []) {
      if (!ids.includes(row.id) || !visible.has(row.id)) continue;
      if (row.userId === session.userId) row.readAt ??= now;
      else this.store.db.notificationReads[`${session.userId}:${row.id}`] ??= now;
    }
    await persistMeta(this.store);
  }

  // ── MESSAGING — staff-to-staff internal messaging (local store) ──────────
  // Semantics mirror the hosted implementation exactly: participants only,
  // append-only messages, per-participant read state, one deduped bell entry
  // per unread burst. Domain rules live in src/data/messaging.ts.

  private ensureMessaging() {
    const db = this.store.db;
    db.messageThreads ??= [];
    db.messageParticipants ??= [];
    db.messages ??= [];
    return db;
  }

  /** Monotonic clock so same-millisecond writes still order correctly. */
  private messageNow(): string {
    const now = Date.now();
    messageClockMs = Math.max(now, messageClockMs + 1);
    return new Date(messageClockMs).toISOString();
  }

  private staffName(userId: string): string {
    return (
      this.store.db.profiles.find((row) => row.id === userId)?.fullName ??
      "Staff member"
    );
  }

  private staffRoleKey(userId: string, agencyId: string): string {
    const membership = this.store.db.memberships.find(
      (row) => row.agencyId === agencyId && row.userId === userId,
    );
    return membership?.roleKey ?? membership?.role ?? "";
  }

  /** Active agency member whose role can use messaging (auditors cannot). */
  private messagingEligible(userId: string, agencyId: string): boolean {
    const today = todayIso();
    const membership = this.store.db.memberships.find(
      (row) =>
        row.agencyId === agencyId &&
        row.userId === userId &&
        (!row.expiresOn || row.expiresOn >= today),
    );
    if (!membership) return false;
    if (!isMessagingRole(membership.roleKey ?? membership.role)) return false;
    const permissions = permissionsFor(
      this.store,
      agencyId,
      membership.roleKey ?? membership.role,
    );
    return Boolean(permissions["messages.use"]);
  }

  private threadParticipants(threadId: string) {
    return (this.store.db.messageParticipants ?? []).filter(
      (row) => row.threadId === threadId,
    );
  }

  private threadMessages(threadId: string) {
    return (this.store.db.messages ?? [])
      .filter((row) => row.threadId === threadId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  private participantRow(threadId: string, userId: string) {
    return (this.store.db.messageParticipants ?? []).find(
      (row) => row.threadId === threadId && row.userId === userId,
    );
  }

  private requireThread(threadId: string, agencyId: string) {
    const thread = (this.store.db.messageThreads ?? []).find(
      (row) => row.id === threadId && row.agencyId === agencyId,
    );
    if (!thread) throw new Error("Conversation not found.");
    return thread;
  }

  private requireParticipant(threadId: string, session: SessionUser) {
    const thread = this.requireThread(threadId, session.agencyId);
    const participant = this.participantRow(threadId, session.userId);
    if (!participant) throw new Error("Conversation not found.");
    return { thread, participant };
  }

  /**
   * D67 — one staff group per program site, membership by rule (mirror of
   * the hosted triggers + hourly reconcile in 20261217220000). The local
   * store has no triggers, so every messaging call re-syncs the signed-in
   * agency first; joins and leaves are Activity-logged as system changes.
   * Returns true when anything changed (the caller persists).
   */
  private syncLocalSiteGroups(agencyId: string): boolean {
    const db = this.ensureMessaging();
    const today = todayIso();
    let changed = false;
    const audit = (
      action: string,
      thread: import("./messaging").MessageThreadRow,
      detail: string,
      metadata: Record<string, unknown>,
    ) => {
      db.audit.unshift({
        id: crypto.randomUUID(),
        agencyId,
        actorId: null,
        action,
        targetType: "message_thread",
        targetId: thread.id,
        detail,
        createdAt: new Date().toISOString(),
        metadata: { ...metadata, thread_id: thread.id, site_id: thread.siteId, actor: "system", source: "local_sync" },
      });
    };
    const isEligible = (userId: string) => {
      const profile = db.profiles.find((row) => row.id === userId);
      return Boolean(profile && !profile.deletedAt) && this.messagingEligible(userId, agencyId);
    };
    for (const site of db.sites.filter((row) => row.agencyId === agencyId)) {
      let thread = db.messageThreads!.find(
        (row) => isSiteGroup(row) && row.siteId === site.id,
      );
      const name = site.name.trim().slice(0, 120);
      let fresh = false;
      if (!thread) {
        const now = this.messageNow();
        thread = {
          id: crypto.randomUUID(),
          agencyId,
          kind: "site_group",
          siteId: site.id,
          subject: name,
          individualId: null,
          createdBy: "",
          createdAt: now,
          lastMessageAt: now,
        };
        db.messageThreads!.push(thread);
        fresh = true;
        changed = true;
        audit("message_group.created", thread,
          `Staff group "${name}" was created automatically for the house.`, {});
      } else if (thread.subject !== name) {
        audit("message_group.renamed", thread,
          `Staff group "${thread.subject}" was renamed to "${name}" when the house was renamed.`,
          { previous_name: thread.subject, name });
        thread.subject = name;
        changed = true;
      }
      const reasons = siteGroupMemberReasons({
        site,
        memberships: db.memberships,
        assignments: db.assignments,
        today,
        isEligible,
      });
      const want = new Set(reasons.keys());
      const have = this.threadParticipants(thread.id);
      for (const userId of want) {
        if (have.some((row) => row.userId === userId)) continue;
        const staff = this.staffName(userId);
        db.messageParticipants!.push({
          threadId: thread.id,
          agencyId,
          userId,
          addedBy: null,
          addedAt: this.messageNow(),
          lastReadAt: null,
          hiddenAt: null,
        });
        if (!fresh) this.pushSystemNote(thread, siteGroupJoinedBody(staff));
        const reason = reasons.get(userId)!;
        audit("message_group.member_joined", thread,
          `${staff} joined the staff group "${thread.subject}" (${siteGroupReasonLabel(reason)}).`,
          { user_id: userId, reason });
        changed = true;
      }
      for (const row of have) {
        if (want.has(row.userId)) continue;
        const staff = this.staffName(row.userId);
        db.messageParticipants = db.messageParticipants!.filter(
          (item) => !(item.threadId === thread!.id && item.userId === row.userId),
        );
        this.pushSystemNote(thread, siteGroupLeftBody(staff));
        audit("message_group.member_left", thread,
          `${staff} left the staff group "${thread.subject}".`, { user_id: row.userId });
        changed = true;
      }
    }
    return changed;
  }

  private pushSystemNote(thread: import("./messaging").MessageThreadRow, body: string) {
    const note: import("./messaging").MessageRow = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      agencyId: thread.agencyId,
      senderId: null,
      kind: "system",
      body,
      createdAt: this.messageNow(),
    };
    this.store.db.messages!.push(note);
    thread.lastMessageAt = note.createdAt;
  }

  /** Sync site groups for the signed-in agency; persist when anything moved. */
  private async syncMessagingForSession(session: SessionUser) {
    if (this.syncLocalSiteGroups(session.agencyId)) await persistMeta(this.store);
  }

  private assembleLocalThread(
    thread: import("./messaging").MessageThreadRow,
    session: SessionUser,
  ): import("./messaging").MessageThreadView {
    const person = thread.individualId
      ? this.store.db.individuals.find((row) => row.id === thread.individualId)
      : undefined;
    return assembleThreadView({
      thread,
      participants: this.threadParticipants(thread.id),
      messages: this.threadMessages(thread.id),
      nameFor: (userId) => this.staffName(userId),
      roleFor: (userId) => this.staffRoleKey(userId, thread.agencyId),
      individualName: person?.fullName ?? null,
      selfUserId: session.userId,
    });
  }

  /**
   * Bell fan-out for a new message: one entry per recipient per unread
   * burst. The dedupe key anchors to the recipient's first unread message,
   * so a burst of follow-ups never stacks bell entries; once that entry is
   * read, the next burst starts a fresh key.
   */
  private queueMessageNotifications(
    session: SessionUser,
    thread: import("./messaging").MessageThreadRow,
    anchorMessage: import("./messaging").MessageRow,
    recipientIds: string[],
  ) {
    const db = this.store.db;
    db.notifications ??= [];
    const messages = this.threadMessages(thread.id);
    const view = this.assembleLocalThread(thread, session);
    for (const userId of recipientIds) {
      if (userId === session.userId) continue;
      const participant = this.participantRow(thread.id, userId);
      if (!participant) continue;
      const firstUnread = firstUnreadMessageId(messages, participant) ?? anchorMessage.id;
      const dedupeKey = messageDedupeKey(thread.id, userId, firstUnread);
      const alreadyQueued = db.notifications.some(
        (row) =>
          row.agencyId === thread.agencyId &&
          row.userId === userId &&
          row.dedupeKey === dedupeKey &&
          !row.readAt,
      );
      if (alreadyQueued) continue;
      const isAdd = anchorMessage.kind === "system";
      db.notifications.push({
        id: crypto.randomUUID(),
        agencyId: thread.agencyId,
        userId,
        roleKey: null,
        type: "message.received",
        title: isAdd
          ? `${session.fullName} added you to a conversation`
          : `New message from ${session.fullName}`,
        body: `${view.title} — ${messagePreview(anchorMessage.body)}`,
        deepLink: messageThreadDeepLink(thread.id),
        entityType: "message_thread",
        entityId: thread.id,
        dedupeKey,
        createdAt: this.messageNow(),
        readAt: null,
      });
    }
  }

  async listMessageContacts() {
    const session = assertSession(this.store);
    if (!canUseMessaging(session)) return [];
    this.ensureMessaging();
    const contacts = this.store.db.memberships
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.userId !== session.userId &&
          this.messagingEligible(row.userId, session.agencyId),
      )
      .map((row) => ({
        userId: row.userId,
        fullName: this.staffName(row.userId),
        roleKey: row.roleKey ?? row.role,
        roleLabel: roleLabel(row.roleKey ?? row.role),
      }));
    const seen = new Set<string>();
    return contacts
      .filter((row) => (seen.has(row.userId) ? false : (seen.add(row.userId), true)))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async listMessageThreads() {
    const session = assertSession(this.store);
    if (!canUseMessaging(session)) return [];
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const mine = (this.store.db.messageParticipants ?? []).filter(
      (row) => row.agencyId === session.agencyId && row.userId === session.userId,
    );
    const views = mine
      .map((row) => {
        const thread = (this.store.db.messageThreads ?? []).find(
          (item) => item.id === row.threadId,
        );
        return thread ? this.assembleLocalThread(thread, session) : null;
      })
      .filter((view): view is import("./messaging").MessageThreadView => Boolean(view))
      .filter((view) => !view.hidden);
    return sortThreads(views);
  }

  async getMessageThread(threadId: string) {
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const { thread } = this.requireParticipant(threadId, session);
    const view = this.assembleLocalThread(thread, session);
    return {
      ...view,
      messages: assembleMessageViews(
        this.threadMessages(thread.id),
        (userId) => this.staffName(userId),
      ),
    };
  }

  async createMessageThread(input: {
    recipientUserIds: string[];
    subject?: string;
    body: string;
    individualId?: string | null;
  }) {
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    const db = this.store.db;
    const recipientIds = validateRecipientIds(input.recipientUserIds, session.userId);
    for (const userId of recipientIds) {
      if (!this.messagingEligible(userId, session.agencyId)) {
        throw new Error("Choose staff members in this agency who can use messaging.");
      }
    }
    const subject = validateThreadSubject(input.subject);
    const body = validateMessageBody(input.body);
    let individualId: string | null = null;
    if (input.individualId) {
      individualId = accessibleIndividual(this.store, session, input.individualId).id;
    }
    const now = this.messageNow();
    const thread: import("./messaging").MessageThreadRow = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      subject,
      individualId,
      createdBy: session.userId,
      createdAt: now,
      lastMessageAt: now,
    };
    db.messageThreads!.push(thread);
    db.messageParticipants!.push({
      threadId: thread.id,
      agencyId: session.agencyId,
      userId: session.userId,
      addedBy: null,
      addedAt: now,
      lastReadAt: now,
      hiddenAt: null,
    });
    for (const userId of recipientIds) {
      db.messageParticipants!.push({
        threadId: thread.id,
        agencyId: session.agencyId,
        userId,
        addedBy: session.userId,
        addedAt: now,
        lastReadAt: null,
        hiddenAt: null,
      });
    }
    const message: import("./messaging").MessageRow = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      agencyId: session.agencyId,
      senderId: session.userId,
      kind: "user",
      body,
      createdAt: this.messageNow(),
    };
    db.messages!.push(message);
    thread.lastMessageAt = message.createdAt;
    this.queueMessageNotifications(session, thread, message, recipientIds);
    await persistMeta(this.store);
    return thread.id;
  }

  async sendMessage(threadId: string, body: string) {
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const db = this.store.db;
    const { thread, participant } = this.requireParticipant(threadId, session);
    const message: import("./messaging").MessageRow = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      agencyId: session.agencyId,
      senderId: session.userId,
      kind: "user",
      body: validateMessageBody(body),
      createdAt: this.messageNow(),
    };
    db.messages!.push(message);
    thread.lastMessageAt = message.createdAt;
    participant.lastReadAt = message.createdAt;
    participant.hiddenAt = null;
    const others = this.threadParticipants(thread.id).map((row) => row.userId);
    this.queueMessageNotifications(session, thread, message, others);
    await persistMeta(this.store);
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
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const { participant } = this.requireParticipant(threadId, session);
    const messages = this.threadMessages(threadId);
    if (messages.length) {
      participant.lastReadAt = messages[messages.length - 1].createdAt;
    }
    await persistMeta(this.store);
  }

  async addThreadParticipant(threadId: string, userId: string) {
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const db = this.store.db;
    const { thread } = this.requireParticipant(threadId, session);
    if (isSiteGroup(thread)) throw new Error(SITE_GROUP_MANAGED_MESSAGE);
    if (userId === session.userId || this.participantRow(threadId, userId)) {
      throw new Error("That staff member is already in this conversation.");
    }
    if (!this.messagingEligible(userId, session.agencyId)) {
      throw new Error("Choose a staff member in this agency who can use messaging.");
    }
    const now = this.messageNow();
    db.messageParticipants!.push({
      threadId: thread.id,
      agencyId: session.agencyId,
      userId,
      addedBy: session.userId,
      addedAt: now,
      lastReadAt: null,
      hiddenAt: null,
    });
    const note: import("./messaging").MessageRow = {
      id: crypto.randomUUID(),
      threadId: thread.id,
      agencyId: session.agencyId,
      senderId: null,
      kind: "system",
      body: systemAddedBody(session.fullName, this.staffName(userId)),
      createdAt: this.messageNow(),
    };
    db.messages!.push(note);
    thread.lastMessageAt = note.createdAt;
    this.queueMessageNotifications(session, thread, note, [userId]);
    await persistMeta(this.store);
  }

  async renameMessageThread(threadId: string, name: string) {
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const { thread } = this.requireParticipant(threadId, session);
    if (isSiteGroup(thread)) throw new Error(SITE_GROUP_NAME_MESSAGE);
    if (!canRenameThread({ ...thread, participants: this.threadParticipants(threadId) })) {
      throw new Error(GROUP_NAME_NEEDS_GROUP);
    }
    const next = validateGroupName(name);
    if (next === thread.subject) return;
    thread.subject = next;
    this.pushSystemNote(thread, threadRenamedBody(session.fullName, next));
    // The names stay in the conversation: the log is read by people who are
    // not in it (mirrors rename_message_thread).
    this.store.db.audit.unshift({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      actorId: session.userId,
      action: "message_group.renamed",
      targetType: "message_thread",
      targetId: thread.id,
      detail: `${session.fullName} renamed a staff group conversation.`,
      createdAt: new Date().toISOString(),
      metadata: { thread_id: thread.id, actor: "staff", source: "member_rename" },
    });
    await persistMeta(this.store);
  }

  async hideMessageThread(threadId: string) {
    const session = assertSession(this.store);
    assertMessaging(session);
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    const { participant } = this.requireParticipant(threadId, session);
    participant.hiddenAt = this.messageNow();
    await persistMeta(this.store);
  }

  async listIndividualMessageThreads(individualId: string) {
    const session = assertSession(this.store);
    if (!canUseMessaging(session)) return [];
    this.ensureMessaging();
    await this.syncMessagingForSession(session);
    try {
      accessibleIndividual(this.store, session, individualId);
    } catch {
      return [];
    }
    const mine = new Set(
      (this.store.db.messageParticipants ?? [])
        .filter((row) => row.userId === session.userId)
        .map((row) => row.threadId),
    );
    const views = (this.store.db.messageThreads ?? [])
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.individualId === individualId &&
          mine.has(row.id),
      )
      .map((thread) => this.assembleLocalThread(thread, session));
    return sortThreads(views);
  }

  async getMessageUnreadTotal() {
    return unreadTotal(await this.listMessageThreads());
  }

  async searchMessages(query: string) {
    if (normalizeSearchQuery(query).length < MESSAGE_SEARCH_MIN) return [];
    const threads = await this.listMessageThreads();
    const messages = threads.flatMap((thread) => this.threadMessages(thread.id));
    return messageSearchHits(threads, messages, query);
  }

  async getSession() {
    await hydrate();
    return currentSession(this.store);
  }

  async signIn(input: LoginInput) {
    await hydrate();
    const agencyCode = normalizeAgencyCode(input.agencyCode);
    const username = normalizeUsername(input.username);
    // F-2: two rows can share a code once a rejected application frees
    // it. Prefer the live row (mirrors resolve_login's ordering); the
    // rejected row is the fallback so its people still reach the
    // "not approved" screen until the code is re-issued.
    const agency =
      this.store.db.agencies.find(
        (row) => row.agencyCode === agencyCode && row.status !== "rejected",
      ) ?? this.store.db.agencies.find((row) => row.agencyCode === agencyCode);
    const profile = this.store.db.profiles.find(
      (row) =>
        row.homeAgencyId === agency?.id &&
        normalizeUsername(row.username) === username,
    );
    const credential = profile
      ? this.store.db.credentials.find((row) => row.userId === profile.id)
      : undefined;
    // T664: a deactivated account answers like an unknown one (sign_in_resolve).
    if (!agency || !profile || !credential || profile.deactivatedAt) {
      throw new Error(LOGIN_FAILED_MESSAGE);
    }
    // T495: the kiosk lockout standard (mirrors the sign-in edge function):
    // 5 failed tries in 15 minutes lock the account, even against the right
    // password, until the window passes or an administrator unlocks it.
    const windowStart = Date.now() - SIGN_IN_LOCK_MINUTES * 60_000;
    credential.signInFailures = (credential.signInFailures ?? []).filter((at) => at > windowStart);
    if (credential.signInFailures.length >= SIGN_IN_FAILURE_LIMIT) {
      throw new Error(SIGN_IN_LOCKED_MESSAGE);
    }
    if (!credential.password || credential.password !== input.password) {
      credential.signInFailures.push(Date.now());
      await persistMeta(this.store);
      const left = SIGN_IN_FAILURE_LIMIT - credential.signInFailures.length;
      throw new Error(left < 1 ? SIGN_IN_LOCKED_MESSAGE : signInFailedMessage(left));
    }
    delete credential.signInFailures;
    const membership = this.store.db.memberships.find(
      (row) => row.userId === profile.id && row.agencyId === agency.id,
    );
    if (!membership || (membership.expiresOn && membership.expiresOn < todayIso())) {
      // PHASE 8: a family-access viewer has no membership by design. Mark the
      // viewer session (never a staff session) and let the caller open the
      // family view through getViewerHome().
      if (!membership && this.liveViewerRow(profile.id)) {
        this.store.sessionUserId = null;
        this.store.db.viewerSessionUserId = profile.id;
        await persistMeta(this.store);
      }
      throw new Error(LOGIN_NO_MEMBERSHIP_MESSAGE);
    }
    this.store.db.viewerSessionUserId = null;
    this.store.sessionUserId = credential.userId;
    const session = currentSession(this.store)!;
    // 13 CSR 65-3.050: track user log-in.
    this.pushSignatureAudit(session, "login", {});
    await persistMeta(this.store);
    return session;
  }

  async deleteMyAccount() {
    const session = assertSession(this.store);
    const profile = this.store.db.profiles.find((p) => p.id === session.userId);
    if (!profile) throw new Error("Account not found.");
    if (profile.platformAdmin) {
      throw new Error("The platform owner account can't be deleted from the app.");
    }
    const mine = this.store.db.memberships.filter((m) => m.userId === session.userId);
    const today = todayIso();
    for (const membership of mine) {
      const agency = this.store.db.agencies.find((a) => a.id === membership.agencyId);
      if (agency?.agencyCode.toUpperCase() === DEMO_AGENCY_CODE) {
        throw new Error("This is the shared demo account, so it can't be deleted.");
      }
      const otherAdmin = this.store.db.memberships.some(
        (m) =>
          m.agencyId === membership.agencyId &&
          m.userId !== session.userId &&
          m.roleKey === "administrator" &&
          (!m.expiresOn || m.expiresOn >= today),
      );
      if (membership.roleKey === "administrator" && !otherAdmin) {
        throw new Error(
          "You're your agency's only administrator. Give another person the administrator role first.",
        );
      }
    }
    for (const membership of mine) {
      log(
        this.store,
        { ...session, agencyId: membership.agencyId },
        "account.deleted",
        `${profile.fullName} deleted their account from the app`,
        "profile",
        profile.id,
      );
    }
    this.store.db.memberships = this.store.db.memberships.filter(
      (m) => m.userId !== session.userId,
    );
    const removedAt = new Date().toISOString();
    const history = (this.store.db.staffAssignmentHistory ??= []);
    const seenHistory = new Set(history.map((h) => h.id));
    const keptAssignments: StaffAssignment[] = [];
    for (const assignment of this.store.db.assignments) {
      if (assignment.userId === session.userId) {
        if (!seenHistory.has(assignment.id)) {
          seenHistory.add(assignment.id);
          history.push({
            id: assignment.id,
            agencyId: assignment.agencyId,
            userId: assignment.userId,
            individualId: assignment.individualId,
            siteId: assignment.siteId,
            removedAt,
            removedBy: session.userId,
            reason: "account_deleted",
          });
        }
      } else {
        keptAssignments.push(assignment);
      }
    }
    this.store.db.assignments = keptAssignments;
    profile.email = `deleted-${profile.id}@deleted.invalid`;
    profile.username = "";
    profile.deletedAt = removedAt;
    await this.signOut();
  }

  async signOut() {
    const session = this.store.sessionUserId
      ? currentSession(this.store)
      : null;
    this.store.sessionUserId = null;
    this.store.db.viewerSessionUserId = null;
    this.store.signingReauthAt.clear();
    if (session) {
      // 13 CSR 65-3.050: track user log-out. Re-auth state is cleared so a
      // later session cannot sign on this session's password re-entry.
      this.pushSignatureAudit(session, "logout", {});
    }
    await persistMeta(this.store);
  }

  async changePassword(currentPassword: string, nextPassword: string) {
    const session = assertSession(this.store);
    const credential = this.store.db.credentials.find(
      (row) => row.userId === session.userId,
    );
    if (!credential || credential.password !== currentPassword) {
      throw new Error("Current password is not correct.");
    }
    if (nextPassword.length < 8) {
      throw new Error("New password must be at least 8 characters.");
    }
    if (nextPassword === currentPassword) {
      throw new Error("Choose a new password that is different from the temporary one.");
    }
    credential.password = nextPassword;
    const profile = this.store.db.profiles.find((row) => row.id === session.userId);
    if (profile) profile.mustChangePassword = false;
    await persistMeta(this.store);
  }

  async createAgency(input: CreateAgencyInput): Promise<CreateAgencyResult> {
    await hydrate();
    const name = input.name.trim();
    if (!name) throw new Error("Enter the agency name.");
    const invalid = validateAgencyCodeParts(input.slug, input.stateCode);
    if (invalid) throw new Error(invalid);
    const agencyCode = buildAgencyCode(input.slug, input.stateCode);
    // F-2: a rejected application does not hold its code. Only a live row
    // (pending or active) makes the code taken; a rejected row still
    // showing the code means the new administrator's email needs a
    // distinct local part (below).
    const rejectedHolder = this.store.db.agencies.some(
      (row) => row.agencyCode === agencyCode && row.status === "rejected",
    );
    if (
      this.store.db.agencies.some(
        (row) => row.agencyCode === agencyCode && row.status !== "rejected",
      )
    ) {
      throw new AgencySetupError(
        "That agency code is already in use. Try a different short name.",
        "code_in_use",
      );
    }
    const username = normalizeUsername(input.adminUsername);
    if (!USERNAME_PATTERN.test(username)) {
      throw new Error("Username must be 3–40 characters: letters, numbers, or dots.");
    }
    if (input.adminTempPassword.length < 8) {
      throw new Error("Password must be at least 8 characters.");
    }
    if (!input.adminFullName.trim()) {
      throw new Error("Enter the first administrator’s name.");
    }
    const agencyId = crypto.randomUUID();
    const userId = crypto.randomUUID();
    // F-2: the rejected administrator still owns the plain address, so a
    // re-issued code gives the new administrator a distinct local part.
    const email = rejectedHolder
      ? `${username}+${agencyId.slice(0, 8)}@${agencyCode.toLowerCase()}.complyrer.user`
      : `${username}@${agencyCode.toLowerCase()}.complyrer.user`;
    const provisionedBy =
      input.provisionedBy === "platform" && currentSession(this.store)?.platformAdmin
        ? "platform"
        : "self";
    const status = provisionedBy === "platform" ? "active" : "pending";
    this.store.db.agencies.push({
      id: agencyId,
      name,
      agencyCode,
      stateCode: input.stateCode.trim().toUpperCase(),
      provisionedBy,
      status,
      ...normalizeAgencyIdentity(input.agencyIdentity),
      monthlyDue: normalizeMonthlyDue(),
    });
    this.store.db.profiles.push({
      id: userId,
      fullName: input.adminFullName.trim(),
      email,
      jobTitle: "Agency administrator",
      username,
      homeAgencyId: agencyId,
      mustChangePassword: true,
    });
    this.store.db.agencyRoles = [
      ...(this.store.db.agencyRoles ?? []),
      ...ROLE_TEMPLATES.map((template) => ({ ...template, agencyId })),
    ];
    this.store.db.memberships.push({
      id: crypto.randomUUID(),
      agencyId,
      userId,
      role: "administrator",
      roleKey: "administrator",
      siteId: null,
      expiresOn: null,
    });
    this.store.db.credentials.push({
      userId,
      email,
      password: input.adminTempPassword,
    });
    await persistMeta(this.store);
    return {
      agencyCode,
      username,
      fullName: input.adminFullName.trim(),
      status,
    };
  }

  async inviteMember(input: InviteMemberInput): Promise<InviteMemberResult> {
    return this.createDemoMember(assertSession(this.store), input, true);
  }

  async reserveDemoEmployee(input: Omit<InviteMemberInput, "tempPassword">) {
    await hydrate();
    const session = assertSession(this.store);
    const username = normalizeUsername(input.username);
    if (!hasPermission(session, "members.invite") || !canGrantRole(session.roleKey, input.roleKey)) {
      throw new Error("You do not have permission to invite that member.");
    }
    if (!USERNAME_PATTERN.test(username) || !input.fullName.trim()) throw new Error("Enter the employee’s name and a valid username.");
    if (this.store.db.profiles.some((profile) => profile.homeAgencyId === session.agencyId &&
      normalizeUsername(profile.username) === username)) throw new Error("That username is already used in this agency.");
    const token = newPacketToken();
    const hash = await tokenHash(token);
    const id = crypto.randomUUID();
    (this.store.db.demoEmployeeInvitations ??= {})[hash] = {
      id, inviterId: session.userId, expiresAt: Date.now() + 3 * 86400000, input: { ...input, username },
    };
    await persistMeta(this.store);
    return { employeeId: id, token, emailSent: false };
  }

  // ── PHASE 8 FAMILY ACCESS (demo store; mirrors 20261206220000) ─────────
  private familyRows(): LocalFamilyAccessRow[] {
    return (this.store.db.familyAccess ??= []);
  }

  private liveViewerRow(userId: string): LocalFamilyAccessRow | undefined {
    return this.familyRows().find(
      (row) => row.viewerUserId === userId && row.activatedAt && !row.revokedAt,
    );
  }

  private familyManagerFor(individualId: string) {
    const session = assertSession(this.store);
    if (!canManageFamilyAccess(session)) {
      throw new Error("Only an administrator or house manager for this person can give family access.");
    }
    const person = accessibleIndividual(this.store, session, individualId);
    return { session, person };
  }

  private familyRow(id: string) {
    const row = this.familyRows().find((item) => item.id === id);
    if (!row) throw new Error("Family access is unavailable.");
    const { session, person } = this.familyManagerFor(row.individualId);
    if (row.agencyId !== session.agencyId) throw new Error("Family access is unavailable.");
    return { session, person, row };
  }

  private async issueFamilyLink(row: LocalFamilyAccessRow): Promise<FamilyAccessLink> {
    const invitations = (this.store.db.demoViewerInvitations ??= {});
    for (const [hash, invite] of Object.entries(invitations)) {
      if (invite.grantId === row.id) delete invitations[hash];
    }
    const token = newPacketToken();
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    invitations[await tokenHash(token)] = { grantId: row.id, expiresAt };
    row.linkExpiresAt = new Date(expiresAt).toISOString();
    const agency = this.store.db.agencies.find((item) => item.id === row.agencyId);
    return { relationshipId: row.id, token, username: row.username, agencyCode: agency?.agencyCode ?? "" };
  }

  private familyGrantView(row: LocalFamilyAccessRow): FamilyAccessGrant {
    const { agencyId: _agency, viewerUserId: _viewer, grantedBy: _by, revokedBy: _rb, ...grant } = row;
    return { ...grant, linkExpiresAt: row.activatedAt || row.revokedAt ? null : row.linkExpiresAt };
  }

  async listFamilyAccess(individualId: string) {
    await hydrate();
    const session = assertSession(this.store);
    if (!canManageFamilyAccess(session)) return [];
    try {
      accessibleIndividual(this.store, session, individualId);
    } catch {
      return [];
    }
    return this.familyRows()
      .filter((row) => row.agencyId === session.agencyId && row.individualId === individualId)
      .sort((a, b) => Number(Boolean(a.revokedAt)) - Number(Boolean(b.revokedAt)) || b.grantedAt.localeCompare(a.grantedAt))
      .map((row) => this.familyGrantView(row));
  }

  async grantFamilyAccess(input: FamilyAccessGrantInput) {
    await hydrate();
    const { session, person } = this.familyManagerFor(input.individualId);
    const problem = validateFamilyAccessGrant(input);
    if (problem) throw new Error(problem);
    const username = normalizeUsername(input.username);
    const taken =
      this.store.db.profiles.some(
        (row) => row.homeAgencyId === session.agencyId && normalizeUsername(row.username) === username,
      ) ||
      this.familyRows().some(
        (row) => row.agencyId === session.agencyId && row.username === username && !row.revokedAt,
      );
    if (taken) throw new Error("That username is already used in this agency.");
    if (
      input.relationshipKind === "self" &&
      this.familyRows().some((row) => row.individualId === person.id && row.relationshipKind === "self" && !row.revokedAt)
    ) {
      throw new Error("This person already has their own access.");
    }
    const actor = this.store.db.profiles.find((row) => row.id === session.userId);
    const row: LocalFamilyAccessRow = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: person.id,
      personName: input.personName.trim(),
      relationshipKind: input.relationshipKind,
      username,
      grantedAt: new Date().toISOString(),
      grantedBy: session.userId,
      grantedByName: actor?.fullName ?? "",
      activatedAt: null,
      revokedAt: null,
      revokedBy: null,
      revokedByName: "",
      revokeReason: "",
      linkExpiresAt: null,
      viewerUserId: null,
    };
    this.familyRows().push(row);
    const link = await this.issueFamilyLink(row);
    log(this.store, session, "viewer.access_granted",
      `${session.fullName} gave ${row.personName} (${relationshipPhrase(row.relationshipKind)}) read-only family access to ${person.fullName}'s record. Sign-in name: ${username}.`,
      "individual", person.id);
    await persistMeta(this.store);
    return link;
  }

  async updateFamilyAccess(id: string, patch: { personName?: string; relationshipKind?: RelationshipKind }) {
    await hydrate();
    const { session, person, row } = this.familyRow(id);
    if (row.revokedAt) throw new Error("This access has ended.");
    const name = patch.personName?.trim() || row.personName;
    const kind = patch.relationshipKind ?? row.relationshipKind;
    const problem = validateFamilyAccessGrant({ individualId: row.individualId, personName: name, relationshipKind: kind, username: row.username });
    if (problem) throw new Error(problem);
    if (kind === "self" && row.relationshipKind !== "self" &&
      this.familyRows().some((item) => item.individualId === row.individualId && item.relationshipKind === "self" && !item.revokedAt && item.id !== row.id)) {
      throw new Error("This person already has their own access.");
    }
    if (name === row.personName && kind === row.relationshipKind) return;
    const before = `${row.personName} (${relationshipPhrase(row.relationshipKind)})`;
    row.personName = name;
    row.relationshipKind = kind;
    const viewer = row.viewerUserId ? this.store.db.profiles.find((item) => item.id === row.viewerUserId) : undefined;
    if (viewer) viewer.fullName = name;
    log(this.store, session, "viewer.relationship_changed",
      `${session.fullName} changed a family access relationship on ${person.fullName}'s record: ${before} is now ${name} (${relationshipPhrase(kind)}).`,
      "individual", person.id);
    await persistMeta(this.store);
  }

  async renewFamilyAccessLink(id: string) {
    await hydrate();
    const { session, person, row } = this.familyRow(id);
    if (row.revokedAt) throw new Error("This access has ended.");
    if (row.activatedAt) throw new Error("This account is already active.");
    const link = await this.issueFamilyLink(row);
    log(this.store, session, "viewer.activation_renewed",
      `${session.fullName} sent ${row.personName} (${relationshipPhrase(row.relationshipKind)}) a new family access activation link for ${person.fullName}'s record. Earlier links no longer work.`,
      "individual", person.id);
    await persistMeta(this.store);
    return link;
  }

  async revokeFamilyAccess(id: string, reason: string) {
    await hydrate();
    const { session, person, row } = this.familyRow(id);
    if (row.revokedAt) throw new Error("This access has already ended.");
    const why = reason.trim().slice(0, 500);
    row.revokedAt = new Date().toISOString();
    row.revokedBy = session.userId;
    row.revokedByName = session.fullName;
    row.revokeReason = why;
    row.linkExpiresAt = null;
    const invitations = this.store.db.demoViewerInvitations ?? {};
    for (const [hash, invite] of Object.entries(invitations)) {
      if (invite.grantId === row.id) delete invitations[hash];
    }
    if (row.viewerUserId) {
      const credential = this.store.db.credentials.find((item) => item.userId === row.viewerUserId);
      if (credential) credential.password = "";
      if (this.store.db.viewerSessionUserId === row.viewerUserId) this.store.db.viewerSessionUserId = null;
    }
    log(this.store, session, "viewer.access_revoked",
      `${session.fullName} ended ${row.personName}'s (${relationshipPhrase(row.relationshipKind)}) family access to ${person.fullName}'s record.${why ? ` Reason: ${why}` : ""}`,
      "individual", person.id);
    await persistMeta(this.store);
  }

  /** Opening a demo link: can it still be used? Reads only; never uses it up. */
  async checkDemoViewerLink(token: string): Promise<boolean> {
    await hydrate();
    if (!/^[0-9a-f]{64}$/.test(token)) return false;
    const invite = (this.store.db.demoViewerInvitations ?? {})[await tokenHash(token)];
    const row = invite ? this.familyRows().find((item) => item.id === invite.grantId) : undefined;
    return Boolean(invite && row && invite.expiresAt > Date.now() && !row.revokedAt && !row.activatedAt);
  }

  async activateDemoViewer(token: string, password: string) {
    await hydrate();
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) {
      throw new Error("Choose a password with at least 12 characters and at most 72 UTF-8 bytes.");
    }
    const unavailable = "This link has expired, was already used, or was turned off. Ask the agency for a new link.";
    if (!/^[0-9a-f]{64}$/.test(token)) throw new Error(unavailable);
    const invitations = (this.store.db.demoViewerInvitations ??= {});
    const hash = await tokenHash(token);
    const invite = invitations[hash];
    const row = invite ? this.familyRows().find((item) => item.id === invite.grantId) : undefined;
    if (!invite || !row || invite.expiresAt <= Date.now() || row.revokedAt || row.activatedAt) {
      throw new Error(unavailable);
    }
    const agency = this.store.db.agencies.find((item) => item.id === row.agencyId);
    if (!agency) throw new Error(unavailable);
    const userId = crypto.randomUUID();
    const email = `${row.username}@${agency.agencyCode.toLowerCase()}.complyrer.user`;
    this.store.db.profiles.push({
      id: userId, fullName: row.personName, email, jobTitle: "Family access",
      username: row.username, homeAgencyId: row.agencyId, mustChangePassword: false,
    });
    this.store.db.credentials.push({ userId, email, password });
    row.viewerUserId = userId;
    row.activatedAt = new Date().toISOString();
    row.linkExpiresAt = null;
    delete invitations[hash];
    const person = this.store.db.individuals.find((item) => item.id === row.individualId);
    this.store.db.audit.unshift({
      id: crypto.randomUUID(), agencyId: row.agencyId, actorId: userId, action: "viewer.activated",
      targetType: "individual", targetId: row.individualId,
      detail: `${row.personName} (${relationshipPhrase(row.relationshipKind)}) activated read-only family access to ${person?.fullName ?? "the person"}'s record.`,
      createdAt: new Date().toISOString(),
    });
    await persistMeta(this.store);
    return { agencyCode: agency.agencyCode, username: row.username };
  }

  async getViewerHome(): Promise<ViewerHome | null> {
    await hydrate();
    const userId = this.store.db.viewerSessionUserId;
    if (!userId) return null;
    const row = this.liveViewerRow(userId);
    if (!row || this.store.db.memberships.some((item) => item.userId === userId)) return null;
    const person = this.store.db.individuals.find((item) => item.id === row.individualId && item.agencyId === row.agencyId);
    if (!person) return null;
    const today = centralTodayIso();
    const site = this.store.db.sites.find((item) => item.id === person.siteId);
    const agency = this.store.db.agencies.find((item) => item.id === row.agencyId);
    const profile = person.profile;
    const orders = this.store.db.medicationOrders ?? [];
    return {
      viewer: { name: row.personName, relationshipKind: row.relationshipKind },
      agencyName: agency?.name ?? "",
      profile: {
        fullName: person.fullName,
        preferredName: profile?.goesBy ?? "",
        dateOfBirth: person.dateOfBirth,
        home: site?.name ?? "",
        language: profile?.language ?? "",
        serviceCoordinator: profile?.serviceCoordinator ?? "",
        planStart: profile?.implementationStart ?? "",
        planEnd: profile?.implementationEnd ?? "",
        specializedDiet: profile?.specializedDiet ?? "",
        allergies: (profile?.allergies ?? [])
          .filter((item) => item.status === "active" && item.allergen.trim())
          .map((item) => ({ allergen: item.allergen, reaction: item.reaction })),
      },
      programs: this.store.db.ispPrograms
        .filter((item) => item.individualId === person.id && item.status === "approved" && item.expiresOn >= today)
        .sort((a, b) => b.effectiveOn.localeCompare(a.effectiveOn) || a.name.localeCompare(b.name))
        .map((item) => ({
          name: item.name, planYear: item.planYear, effectiveOn: item.effectiveOn, expiresOn: item.expiresOn,
          goals: this.store.db.ispProgramTasks
            .filter((task) => task.programId === item.id)
            .sort((a, b) => a.sortOrder - b.sortOrder || a.title.localeCompare(b.title))
            .map((task) => task.title),
        })),
      appointments: this.store.db.appointments
        .filter((item) => item.individualId === person.id && !item.deletedAt && item.startsOn >= today)
        .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.startTime.localeCompare(b.startTime))
        .slice(0, 25)
        .map((item) => ({
          date: item.startsOn, startTime: item.startTime.slice(0, 5), endTime: item.endTime.slice(0, 5),
          provider: item.consultant, specialty: item.specialty, reason: item.reason, place: item.visitAddress,
        })),
      medications: this.store.db.medications
        .filter((item) => item.individualId === person.id)
        .flatMap((item) => {
          const order = item.sourceOrderId ? orders.find((o) => o.id === item.sourceOrderId) : undefined;
          if (order && order.status !== "active") return [];
          return [{
            name: item.name, strength: item.strength, asNeeded: item.kind === "prn",
            dose: order?.dose ?? "", schedule: order?.schedule ?? "",
            times: item.kind === "prn" ? [] : [...(order?.scheduleTimes ?? [])],
            purpose: order?.reason ?? "",
          }];
        })
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase())),
    };
  }

  async activateDemoEmployee(token: string, password: string) {
    await hydrate();
    if (password.length < 12 || new TextEncoder().encode(password).length > 72) {
      throw new Error("Choose a password with at least 12 characters and at most 72 UTF-8 bytes.");
    }
    const hash = await tokenHash(token);
    const invitations = this.store.db.demoEmployeeInvitations;
    const invitation = invitations?.[hash];
    if (!invitation || invitation.expiresAt <= Date.now() || !invitations) {
      throw new Error("Activation link is expired or already used.");
    }
    const inviter = currentSession({ ...this.store, sessionUserId: invitation.inviterId });
    if (!inviter) throw new Error("The employee invitation is unavailable.");
    delete invitations[hash];
    try {
      await this.createDemoMember(inviter, { ...invitation.input, tempPassword: password }, false, invitation.id);
    } catch (error) {
      invitations[hash] = invitation;
      throw error;
    }
  }

  private async createDemoMember(session: SessionUser, input: InviteMemberInput, mustChangePassword: boolean,
    userId: string = crypto.randomUUID()): Promise<InviteMemberResult> {
    if (!hasPermission(session, "members.invite")) {
      throw new Error("You do not have permission to add members.");
    }
    // HR-ROLES (2026-09-13): HR may invite staff, but only an administrator
    // may invite another administrator.
    if (!canGrantRole(session.roleKey, input.roleKey)) {
      throw new Error("Only an administrator can invite someone to that role.");
    }
    const username = normalizeUsername(input.username);
    if (!USERNAME_PATTERN.test(username)) {
      throw new Error("Username must be 3–40 characters: letters, numbers, or dots.");
    }
    if (input.tempPassword.length < 8) {
      throw new Error("Temporary password must be at least 8 characters.");
    }
    if (!input.fullName.trim()) {
      throw new Error("Enter the staff member’s name.");
    }
    if (!isRoleKey(input.roleKey)) throw new Error("Choose a valid role.");
    const taken = this.store.db.profiles.some(
      (row) =>
        row.homeAgencyId === session.agencyId &&
        normalizeUsername(row.username) === username,
    );
    if (taken) {
      throw new Error("That username is already used in this agency.");
    }
    const agency = this.store.db.agencies.find((row) => row.id === session.agencyId);
    if (!agency) throw new Error("Agency not found.");
    const email = `${username}@${agency.agencyCode.toLowerCase()}.complyrer.user`;
    const capability = capabilityForRoleKey(input.roleKey);
    this.store.db.profiles.push({
      id: userId,
      fullName: input.fullName.trim(),
      email,
      jobTitle: input.jobTitle?.trim() || roleLabel(input.roleKey),
      username,
      homeAgencyId: session.agencyId,
      mustChangePassword,
      hiredOn: todayIso(),
    });
    this.store.db.memberships.push({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId,
      role: capability,
      roleKey: input.roleKey,
      siteId: input.siteId ?? null,
      expiresOn: input.expiresOn ?? null,
    });
    // Staff scope repair (2026-10-31, corrected design): mirror the
    // invite-member edge function — site coverage for site-scoped
    // roles is an explicit assignment record. A chosen site becomes
    // one site assignment starting today (DSP, nurse, house manager);
    // the "Agency-wide" choice for a nurse or house manager becomes
    // one site assignment per current site in the agency.
    if (input.roleKey === "dsp" || input.roleKey === "nurse" || input.roleKey === "house_manager") {
      const assignmentSiteIds = input.siteId
        ? [input.siteId]
        : input.roleKey === "dsp"
          ? []
          : this.store.db.sites
              .filter((row) => row.agencyId === session.agencyId)
              .map((row) => row.id);
      for (const assignmentSiteId of assignmentSiteIds) {
        this.store.db.assignments.push({
          id: crypto.randomUUID(),
          agencyId: session.agencyId,
          userId,
          individualId: null,
          siteId: assignmentSiteId,
          startsOn: todayIso(),
          endsOn: null,
        });
      }
    }
    this.store.db.credentials.push({
      userId,
      email,
      password: input.tempPassword,
    });
    log(
      this.store,
      session,
      "member.invited",
      `${input.fullName.trim()} invited as ${input.roleKey} · username ${username}`,
      "profile",
      userId,
    );
    await persistMeta(this.store);
    return {
      username,
      agencyCode: agency.agencyCode,
      fullName: input.fullName.trim(),
      role: capability,
    };
  }

  async listQaAuditorGrants(): Promise<QaAuditorGrant[]> {
    const session = assertSession(this.store);
    if (!canManageQaAuditorGrants(session)) throw new Error("Only an administrator can manage QA auditors.");
    return (this.store.db.qaAuditorGrants ?? [])
      .filter((g) => g.agencyId === session.agencyId)
      .sort((a, b) => b.grantedAt.localeCompare(a.grantedAt))
      .map((g) => ({ ...g }));
  }

  async grantQaAuditor(staffId: string): Promise<QaAuditorGrant> {
    const session = assertSession(this.store);
    if (!canManageQaAuditorGrants(session)) throw new Error("Only an administrator can grant QA auditing.");
    const membership = this.store.db.memberships.find(
      (row) => row.userId === staffId && row.agencyId === session.agencyId,
    );
    if (!membership) throw new Error("Staff member not found.");
    const problem = qaAuditorGrantProblem(membership.roleKey ?? membership.role);
    if (problem) throw new Error(problem);
    const grants = (this.store.db.qaAuditorGrants = this.store.db.qaAuditorGrants ?? []);
    const existing = activeQaAuditorGrant(grants.filter((g) => g.agencyId === session.agencyId), staffId);
    if (existing) return { ...existing };
    const grant: QaAuditorGrant = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      staffId,
      grantedBy: session.userId,
      grantedAt: new Date().toISOString(),
      revokedAt: null,
      revokedBy: null,
    };
    grants.push(grant);
    log(this.store, session, "member.qa_auditor_granted", "QA auditing granted", "membership", membership.id);
    await persistMeta(this.store);
    return { ...grant };
  }

  async revokeQaAuditor(staffId: string): Promise<void> {
    const session = assertSession(this.store);
    if (!canManageQaAuditorGrants(session)) throw new Error("Only an administrator can revoke QA auditing.");
    const grant = activeQaAuditorGrant(
      (this.store.db.qaAuditorGrants ?? []).filter((g) => g.agencyId === session.agencyId),
      staffId,
    );
    if (!grant) return;
    grant.revokedAt = new Date().toISOString();
    grant.revokedBy = session.userId;
    const membership = this.store.db.memberships.find(
      (row) => row.userId === staffId && row.agencyId === session.agencyId,
    );
    log(this.store, session, "member.qa_auditor_revoked", "QA auditing revoked", "membership", membership?.id ?? staffId);
    await persistMeta(this.store);
  }

  async assignMemberRole(
    userId: string,
    roleKey: string,
    siteId?: string | null,
    expiresOn?: string | null,
  ) {
    const session = assertSession(this.store);
    if (!hasPermission(session, "members.assign_roles")) {
      throw new Error("You do not have permission to assign roles.");
    }
    if (!isRoleKey(roleKey)) throw new Error("Choose a valid role.");
    // HR-ROLES (2026-09-13): HR can assign operational roles, but granting
    // administrator stays with administrators.
    if (!canGrantRole(session.roleKey, roleKey)) {
      throw new Error("Only an administrator can grant that role.");
    }
    const membership = this.store.db.memberships.find(
      (row) => row.userId === userId && row.agencyId === session.agencyId,
    );
    if (!membership) throw new Error("Staff member not found.");
    if (
      membership.roleKey === "administrator" &&
      roleKey !== "administrator" &&
      this.store.db.memberships.filter(
        (row) => row.agencyId === session.agencyId && row.roleKey === "administrator" &&
          !accessEnded(row.expiresOn, centralTodayIso()),
      ).length < 2
    ) {
      throw new Error("Keep at least one agency administrator.");
    }
    membership.role = capabilityForRoleKey(roleKey);
    membership.roleKey = roleKey;
    membership.siteId = siteId ?? membership.siteId;
    membership.expiresOn = expiresOn ?? null;
    log(
      this.store,
      session,
      "member.role_assigned",
      `${roleLabel(roleKey)} assigned`,
      "membership",
      membership.id,
    );
    await persistMeta(this.store);
  }

  async updateAgencyRole(roleKey: string, permissions: PermissionMap) {
    const session = assertSession(this.store);
    // HR-ROLES (2026-09-13): editing the role templates themselves is a
    // separate permission from assigning roles to people, so HR cannot use
    // role assignment to escalate its own access. Guard via the canonical
    // module (src/data/permissions.ts) — do not re-add ad-hoc checks here.
    if (!hasPermission(session, "roles.manage")) {
      throw new Error("Only administrators can edit role access.");
    }
    if (!isRoleKey(roleKey)) throw new Error("Choose a valid role.");
    const templateGuardError = checkRoleTemplateUpdate(roleKey, permissions);
    if (templateGuardError) throw new Error(templateGuardError);
    this.store.db.agencyRoles = rolesFor(this.store, session.agencyId).map((row) =>
      row.key === roleKey ? { ...row, permissions: { ...permissions } } : row,
    );
    log(
      this.store,
      session,
      "role.updated",
      `${roleLabel(roleKey)} access levels updated`,
      "agency_role",
    );
    await persistMeta(this.store);
  }

  async resetMemberPassword(userId: string, reason: string, confirmed: boolean) {
    const session = assertSession(this.store);
    if (!canResetStaffPassword(session.roleKey) || session.mustChangePassword) {
      throw new Error("You do not have permission to reset passwords.");
    }
    if (!confirmed || !reason.trim() || reason.trim().length > 1000 || userId === session.userId) {
      throw new Error("Confirm the reset and enter a reason.");
    }
    const membership = this.store.db.memberships.find(
      (row) => row.userId === userId && row.agencyId === session.agencyId,
    );
    const profile = this.store.db.profiles.find((row) => row.id === userId);
    const credential = this.store.db.credentials.find((row) => row.userId === userId);
    if (!membership || !profile || profile.homeAgencyId !== session.agencyId || !credential || profile.deactivatedAt) {
      throw new Error("Staff member not found.");
    }
    if (!canResetStaffPassword(session.roleKey, membership.roleKey) ||
        (profile.platformAdmin && (!session.platformAdmin || session.roleKey !== "administrator"))) {
      throw new Error("You cannot reset that staff member’s password.");
    }
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),
      (byte) => byte.toString(16).padStart(2, "0")).join("");
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    credential.password = "";
    credential.reset = {
      hash: Array.from(new Uint8Array(hash)).join(","),
      expiresAt: Date.now() + 60 * 60_000,
      requestedBy: session.fullName,
    };
    profile.mustChangePassword = true;
    log(this.store, session, "member.password_reset",
      `${session.fullName} requested a password reset for ${profile.fullName}. Reason: ${reason.trim()}`, "profile", userId);
    await persistMeta(this.store);
    return { link: passwordResetLink(token) };
  }

  async listStaffPasswordResets(userId: string) {
    const session = assertSession(this.store);
    if (!canResetStaffPassword(session.roleKey)) return [];
    return this.store.db.audit.filter((row) => row.agencyId === session.agencyId &&
      row.action === "member.password_reset" && row.targetId === userId);
  }

  async requestPasswordRecovery(_input: Pick<LoginInput, "agencyCode" | "username">) {
    // The browser-only demo has no verified contacts or email service.
  }

  async redeemPasswordRecovery(token: string, password: string) {
    await hydrate();
    if (!/^[0-9a-f]{64}$/.test(token) || !validRecoveryPassword(password)) {
      throw new Error("Check the link and choose a password between 8 characters and 72 bytes.");
    }
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = Array.from(new Uint8Array(digest)).join(",");
    const credential = this.store.db.credentials.find((row) => row.reset?.hash === hash);
    const profile = this.store.db.profiles.find((row) => row.id === credential?.userId);
    if (!credential?.reset || credential.reset.expiresAt <= Date.now() || !profile || profile.deletedAt || profile.deactivatedAt) {
      throw new Error("This link is invalid, expired, or already used.");
    }
    const { requestedBy } = credential.reset;
    delete credential.reset;
    credential.password = password;
    profile.mustChangePassword = false;
    if (this.store.sessionUserId === credential.userId) this.store.sessionUserId = null;
    await persistMeta(this.store);
    return requestedBy;
  }

  async checkPasswordRecovery(token: string): Promise<"ready" | "unavailable"> {
    await hydrate();
    if (!/^[0-9a-f]{64}$/.test(token)) return "unavailable";
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
    const hash = Array.from(new Uint8Array(digest)).join(",");
    const credential = this.store.db.credentials.find((row) => row.reset?.hash === hash);
    const profile = this.store.db.profiles.find((row) => row.id === credential?.userId);
    return credential?.reset && credential.reset.expiresAt > Date.now() && profile && !profile.deletedAt && !profile.deactivatedAt
      ? "ready"
      : "unavailable";
  }

  /** T495: the target must be staff of the caller's agency; the caller needs members.unlock_sign_in. */
  private signInUnlockTarget(userId: string) {
    const session = assertSession(this.store);
    if (session.mustChangePassword || !canUnlockSignIn(session.permissions)) {
      throw new Error("You do not have permission to unlock sign-in for this person.");
    }
    const membership = this.store.db.memberships.find(
      (row) => row.userId === userId && row.agencyId === session.agencyId,
    );
    const profile = this.store.db.profiles.find((row) => row.id === userId);
    const credential = this.store.db.credentials.find((row) => row.userId === userId);
    if (!membership || !profile || profile.homeAgencyId !== session.agencyId || !credential) {
      throw new Error("You do not have permission to unlock sign-in for this person.");
    }
    return { session, profile, credential };
  }

  async getStaffSignInLock(userId: string): Promise<SignInLockStatus> {
    const { credential } = this.signInUnlockTarget(userId);
    const windowMs = SIGN_IN_LOCK_MINUTES * 60_000;
    const recent = (credential.signInFailures ?? []).filter((at) => at > Date.now() - windowMs).sort((a, b) => b - a);
    const locked = recent.length >= SIGN_IN_FAILURE_LIMIT;
    return {
      locked,
      lockedUntil: locked ? new Date(recent[SIGN_IN_FAILURE_LIMIT - 1] + windowMs).toISOString() : null,
      recentFailures: recent.length,
    };
  }

  async unlockStaffSignIn(userId: string): Promise<void> {
    const { session, profile, credential } = this.signInUnlockTarget(userId);
    const cleared = credential.signInFailures?.length ?? 0;
    delete credential.signInFailures;
    log(this.store, session, "member.sign_in_unlocked",
      `${session.fullName} unlocked sign-in for ${profile.fullName}.`, "profile", userId,
      { actor_name: session.fullName, target_name: profile.fullName, cleared_failures: cleared });
    await persistMeta(this.store);
  }

  /** T664: mirrors private.staff_deactivation_agency + staff_deactivation_block (20261222060000). */
  private staffAccountTarget(userId: string) {
    const session = assertSession(this.store);
    const membership = this.store.db.memberships.find(
      (row) => row.userId === userId && row.agencyId === session.agencyId,
    );
    const profile = this.store.db.profiles.find((row) => row.id === userId);
    if (session.mustChangePassword || !canDeactivateStaff(session.permissions) ||
        !membership || !profile || profile.homeAgencyId !== session.agencyId) {
      throw new Error("You do not have permission to manage this person's account.");
    }
    const today = centralTodayIso();
    const isAdmin = (row: Membership) => (row.roleKey ?? row.role) === "administrator";
    const otherAdmin = this.store.db.memberships.some((row) => row.agencyId === session.agencyId &&
      row.userId !== userId && isAdmin(row) && !accessEnded(row.expiresOn, today));
    const worksElsewhere = this.store.db.memberships.some((row) => row.userId === userId &&
      row.agencyId !== session.agencyId && !accessEnded(row.expiresOn, today));
    const blocked = userId === session.userId
      ? "You cannot deactivate your own account. Ask another administrator."
      : profile.platformAdmin
        ? "The platform owner account cannot be deactivated here."
        : isAdmin(membership) && session.roleKey !== "administrator"
          ? "Only an administrator can deactivate or reactivate an administrator."
          : isAdmin(membership) && !profile.deactivatedAt && !otherAdmin
            ? "This is the agency's only administrator. Give someone else the administrator role first."
            : worksElsewhere
              ? "This person also works for another agency with the same sign-in. Contact Complyrer support."
              : null;
    return { session, membership, profile, blocked, today };
  }

  private staffAccountChange(userId: string, reason: string, confirmed: boolean) {
    const target = this.staffAccountTarget(userId);
    if (!confirmed || !reason.trim() || reason.trim().length > 1000) {
      throw new Error("Enter a reason and confirm the change.");
    }
    if (target.blocked) throw new Error(target.blocked);
    return target;
  }

  /** The demo's shifts and punches live in the hub store: this person's future shifts, and whether they are at work now. */
  private async staffHubState(session: SessionUser, userId: string) {
    const { createHrStore, kioskStateFromPunches, KIOSK_STATE_WINDOW_DAYS } = await import("./hrStore");
    const hub = createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey });
    const now = new Date().toISOString();
    const windowStart = new Date(Date.parse(now) - KIOSK_STATE_WINDOW_DAYS * 86_400_000).toISOString();
    const shifts = (await hub.listShifts(windowStart, "9999-12-31T00:00:00.000Z"))
      .filter((row) => row.staffId === userId && row.status !== "cancelled");
    return {
      hub,
      rows: shifts.filter((row) => row.startsAt > now),
      shiftInProgress: shifts.some((row) => row.startsAt <= now && row.endsAt > now),
      clockedIn: kioskStateFromPunches(userId, await hub.listPunches(userId, windowStart, now)).clockedIn,
    };
  }

  async getStaffAccountStatus(userId: string): Promise<StaffAccountView> {
    const { session, profile, blocked } = this.staffAccountTarget(userId);
    const { rows, clockedIn, shiftInProgress } = await this.staffHubState(session, userId);
    return {
      status: profile.deactivatedAt ? "deactivated" : "active",
      blocked,
      upcomingShifts: rows.length,
      clockedIn,
      shiftInProgress,
      history: (this.store.db.staffDeactivations ?? [])
        .filter((row) => row.agencyId === session.agencyId && row.userId === userId)
        .map(({ agencyId: _a, userId: _u, priorExpiresOn: _p, endedOn: _e, ...row }) => row)
        .reverse(),
    };
  }

  async deactivateStaff(userId: string, reason: string, confirmed: boolean): Promise<{ releasedShifts: number }> {
    const { session, membership, profile, today } = this.staffAccountChange(userId, reason, confirmed);
    if (profile.deactivatedAt) throw new Error("This account is already deactivated.");
    const { hub, rows } = await this.staffHubState(session, userId);
    for (const row of rows) await hub.updateShift(row.id, { staffId: null });
    const now = new Date().toISOString();
    const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    (this.store.db.staffDeactivations ??= []).push({
      id: crypto.randomUUID(), agencyId: session.agencyId, userId, reason: reason.trim(),
      deactivatedBy: session.fullName, deactivatedAt: now,
      reactivatedBy: null, reactivatedAt: null, reactivatedReason: null,
      priorExpiresOn: membership.expiresOn ?? null, endedOn: yesterday,
    });
    profile.deactivatedAt = now;
    if (!accessEnded(membership.expiresOn, today)) membership.expiresOn = yesterday;
    const credential = this.store.db.credentials.find((row) => row.userId === userId);
    if (credential) delete credential.reset;
    if (this.store.sessionUserId === userId) this.store.sessionUserId = null;
    const released = rows.length;
    log(this.store, session, "member.deactivated",
      `${session.fullName} deactivated ${profile.fullName}'s account. Sign-in is off.` +
        (released === 1 ? " 1 upcoming shift is now open." : released > 1 ? ` ${released} upcoming shifts are now open.` : ""),
      "profile", userId, { actor_name: session.fullName, target_name: profile.fullName, released_shifts: released });
    await persistMeta(this.store);
    return { releasedShifts: released };
  }

  async reactivateStaff(userId: string, reason: string, confirmed: boolean): Promise<StaffReactivation> {
    const { session, membership, profile, today } = this.staffAccountChange(userId, reason, confirmed);
    const episode = (this.store.db.staffDeactivations ?? [])
      .find((row) => row.agencyId === session.agencyId && row.userId === userId && !row.reactivatedAt);
    if (!profile.deactivatedAt || !episode) throw new Error("This account is not deactivated.");
    if (membership.expiresOn === episode.endedOn) membership.expiresOn = episode.priorExpiresOn;
    profile.deactivatedAt = null;
    episode.reactivatedBy = session.fullName;
    episode.reactivatedAt = new Date().toISOString();
    episode.reactivatedReason = reason.trim();
    log(this.store, session, "member.reactivated",
      `${session.fullName} reactivated ${profile.fullName}'s account.`, "profile", userId,
      { actor_name: session.fullName, target_name: profile.fullName });
    await persistMeta(this.store);
    // The demo has no auth server, so nothing else can hold a sign-in.
    return { accessEnded: accessEnded(membership.expiresOn, today), signInHeld: false };
  }

  async listAgencies(): Promise<PendingAgency[]> {
    const session = assertSession(this.store);
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can list agencies.");
    }
    return this.store.db.agencies
      .map((row) => ({
        id: row.id,
        name: row.name,
        agencyCode: row.agencyCode,
        stateCode: row.stateCode,
        provisionedBy: row.provisionedBy ?? "self",
        status: row.status,
        email: row.email ?? "",
        phone: row.phone ?? "",
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listPendingAgencies(): Promise<PendingAgency[]> {
    const session = assertSession(this.store);
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can review agency setups.");
    }
    return this.store.db.agencies
      .filter((row) => row.status === "pending")
      .map((row) => ({
        id: row.id,
        name: row.name,
        agencyCode: row.agencyCode,
        stateCode: row.stateCode,
        provisionedBy: row.provisionedBy ?? "self",
        status: row.status,
        email: row.email ?? "",
        phone: row.phone ?? "",
      }));
  }

  async getIdleTimeout(agencyId: string) {
    const session = assertSession(this.store);
    if (session.agencyId !== agencyId) throw new Error("Agency not found.");
    const minutes = this.store.db.agencies.find((row) => row.id === agencyId)?.idleTimeoutMinutes;
    return minutes === undefined || !validIdleTimeout(minutes) ? DEFAULT_IDLE_TIMEOUT_MINUTES : minutes;
  }

  async setIdleTimeout(agencyId: string, minutes: number | null) {
    const session = assertSession(this.store);
    if (session.agencyId !== agencyId || session.roleKey !== "administrator") {
      throw new Error("Only an agency administrator can change the idle timeout.");
    }
    if (!validIdleTimeout(minutes)) throw new Error("Enter a valid idle timeout.");
    const agency = this.store.db.agencies.find((row) => row.id === agencyId);
    if (!agency) throw new Error("Agency not found.");
    agency.idleTimeoutMinutes = minutes;
    await persistMeta(this.store);
  }

  async updateAgencyIdentity(identity: AgencyIdentity) {
    const session = assertSession(this.store);
    if (session.role !== "administrator" && session.roleKey !== "compliance_admin") {
      throw new Error("Only an agency administrator can edit organization details.");
    }
    const agency = this.store.db.agencies.find((row) => row.id === session.agencyId);
    if (!agency) throw new Error("Agency not found.");
    Object.assign(agency, normalizeAgencyIdentity(identity));
    await persistMeta(this.store);
  }

  async setAgencyStatus(agencyId: string, status: AgencyStatus) {
    const session = assertSession(this.store);
    if (!session.platformAdmin) {
      throw new Error("Only the Complyrer operator can approve agency setups.");
    }
    const agency = this.store.db.agencies.find((row) => row.id === agencyId);
    if (!agency) throw new Error("Agency not found.");
    // F-2: rejected is terminal. Re-activating a rejected row whose code
    // was re-issued would collide with the code's live holder.
    if (agency.status === "rejected" && status !== "rejected") {
      throw new Error(
        "A rejection is final — that agency can't change status. Its code is free for a new application.",
      );
    }
    agency.status = status;
    log(
      this.store,
      session,
      "agency.status",
      `${agency.name} marked ${status}`,
      "agency",
      agency.id,
    );
    await persistMeta(this.store);
  }

  async searchActivity(session: SessionUser, text: string): Promise<Activity[]> {
    if (text.trim().length < 2) return [];
    return this.listActivity(session, { text, limit: ACTIVITY_SEARCH_LIMIT });
  }

  async listActivity(session: SessionUser, query: ActivityQuery = {}): Promise<Activity[]> {
    await hydrate();
    // The same reader rule as the workspace's list, then the shared query.
    const terms = activitySearchTerms(query.text ?? "");
    if (query.text !== undefined && terms.length === 0) return [];
    // T535: a search that names a person (any person of the agency, as the
    // database checks) leaves out the entries that withhold a person.
    const withholdPeople =
      terms.length > 0 &&
      activitySearchNamesPerson(
        terms,
        this.store.db.individuals.filter((row) => row.agencyId === session.agencyId).map((row) => row.fullName),
      );
    return readableAudit(this.store, session)
      .filter((row) => activityMatchesQuery(row, query, terms))
      .filter((row) => !withholdPeople || !activityWithholdsPerson(row))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, query.limit ?? ACTIVITY_LATEST_LIMIT)
      .map((event) => localActivity(event, readableIndividualName(this.store, session)));
  }

  /** Mirrors public.record_chart_view. */
  async recordChartView(individualId: string): Promise<void> {
    await hydrate();
    const session = assertSession(this.store);
    const { individuals, assignments } = this.store.db;
    const person = individuals.find((row) => row.id === individualId && row.agencyId === session.agencyId);
    if (!person || !canReadIndividual(session, person, assignments, individuals)) {
      throw new Error("That person was not found in your access.");
    }
    const views = (this.store.db.chartViews ??= []);
    const since = new Date(Date.now() - CHART_VIEW_WINDOW_MINUTES * 60_000).toISOString();
    if (views.some((row) => row.viewerId === session.userId && row.individualId === individualId && row.viewedAt > since)) {
      return;
    }
    views.push({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      viewerId: session.userId,
      individualId,
      viewedAt: new Date().toISOString(),
      surface: nativePlatform(),
    });
    await persistMeta(this.store);
  }

  /** Mirrors public.list_chart_views. */
  async listChartViews(session: SessionUser, text = ""): Promise<ChartView[]> {
    await hydrate();
    if (!canReadChartViews(session)) throw new Error("Only administrators and auditors can see who viewed a chart.");
    const terms = activitySearchTerms(text);
    const nameOf = readableIndividualName(this.store, session);
    return (this.store.db.chartViews ?? [])
      .filter((row) => row.agencyId === session.agencyId)
      .flatMap((row) => {
        const individualName = nameOf(row.individualId);
        const viewerName = this.store.db.profiles.find((user) => user.id === row.viewerId)?.fullName ?? "A staff member";
        return individualName ? [{ id: row.id, viewedAt: row.viewedAt, viewerName, individualName, surface: row.surface }] : [];
      })
      .filter((row) => activityMatchesTerms({ action: row.viewerName, detail: row.individualName }, terms))
      .sort((a, b) => b.viewedAt.localeCompare(a.viewedAt))
      .slice(0, text ? ACTIVITY_SEARCH_LIMIT : ACTIVITY_LATEST_LIMIT);
  }

  async loadWorkspace(session: SessionUser) {
    await hydrate();
    const active = assertSession(this.store);
    if (active.userId !== session.userId || active.agencyId !== session.agencyId) {
      throw new Error("Sign in to this workspace to continue.");
    }
    session = active;
    seedDemoLogoPath(this.store);
    const view = toWorkspace(this.store, session);
    view.branding = {
      logoUrl: await logoDataUrlFor(this.store, session.agencyId),
    };
    for (const photo of this.store.db.individualPhotos ?? []) {
      const person = photo.endedAt ? undefined : view.individuals.find((row) => row.id === photo.individualId);
      const blob = person && (await readStoredFile(this.store, photo.storagePath));
      if (!person || !blob) continue;
      person.photoUrl = await blobToDataUrl(blob);
      person.photoTakenOn = photo.takenOn;
    }
    return view;
  }

  async createRequirementDraft(input: Parameters<ComplyraApi["createRequirementDraft"]>[0]) {
    const session = assertSession(this.store);
    assertCan(session, "documents.upload");
    const individual = accessibleIndividual(this.store, session, input.individualId);
    if (!input.title.trim()) throw new Error("Enter a title for the requirement.");
    assertCalendarDate(input.dueOn, "Use a valid due date.");
    if (!Number.isInteger(input.sourcePage) || input.sourcePage < 1) throw new Error("Source page must be a positive whole number.");
    assertRequirementOwner(this.store, session, input.ownerUserId);
    const version = this.store.db.versions.find((v) => {
      const document = this.store.db.documents.find((d) => d.id === v.documentId);
      return document?.individualId === individual.id && v.agencyId === session.agencyId && `${document?.title} · ${v.versionLabel}` === input.source;
    });
    this.store.db.requirements.unshift({
      id: `REQ-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      documentVersionId: version?.id ?? null,
      individualId: individual.id,
      siteId: individual.siteId,
      title: input.title.trim(),
      category: input.category,
      ownerUserId: input.ownerUserId,
      dueOn: input.dueOn,
      frequency: input.frequency,
      sourcePage: input.sourcePage,
      status: "Pending review",
      evidenceNote: "",
    });
    log(
      this.store,
      session,
      "requirement.drafted",
      `${input.title} · ${individual.fullName} · Pending manager approval`,
      "requirement",
    );
    await persistMeta(this.store);
  }

  async approveRequirement(id: string) {
    const session = assertSession(this.store);
    assertCan(session, "requirements.approve");
    const item = accessibleRequirement(this.store, session, id);
    if (!item || item.status !== "Pending review") {
      throw new Error("Only draft requirements can be approved.");
    }
    item.status = computeRequirementStatus(item.dueOn, item.category);
    const version = item.documentVersionId
      ? this.store.db.versions.find((v) => v.id === item.documentVersionId)
      : undefined;
    const stillPending = this.store.db.requirements.some(
      (r) =>
        r.documentVersionId === item.documentVersionId &&
        r.status === "Pending review" &&
        r.id !== item.id,
    );
    if (version && version.status === "pending_review" && !stillPending) {
      activateVersion(this.store, session, version);
      // LIFEPATH-P2 hook: targeted retraining for staff assigned to this individual.
      const individual = this.store.db.individuals.find(
        (row) => row.id === item.individualId,
      );
      if (individual) await this.p2GeneratePlanRetraining(session, individual, version);
    }
    log(
      this.store,
      session,
      "requirement.approved",
      `${item.title} · Approved by ${session.fullName} · Assigned to ${ownerName(this.store, item.ownerUserId)}`,
      "requirement",
      item.id,
    );
    await persistMeta(this.store);
  }

  async getPcspAcknowledgmentApproval(individualId: string): Promise<PcspAcknowledgmentApproval | null> {
    const session = assertSession(this.store);
    accessibleIndividual(this.store, session, individualId);
    if (!hasPermission(session, "documents.upload") && !hasPermission(session, "documents.review")) {
      return null;
    }

    const { documents, versions, requirements, audit, profiles } = this.store.db;
    const pcspDocuments = new Set(documents.filter((document) =>
      document.individualId === individualId && document.kind === "pcsp"
    ).map((document) => document.id));
    const pcspVersions = new Set(versions.filter((version) =>
      pcspDocuments.has(version.documentId) && version.status !== "archived"
    ).map((version) => version.id));
    const acknowledged = new Set(requirements.filter((item) =>
      item.individualId === individualId && item.category === "PCSP acknowledgments" &&
      item.status !== "Pending review" && item.documentVersionId && pcspVersions.has(item.documentVersionId)
    ).map((item) => item.id));
    const approval = audit.find((event) =>
      event.agencyId === session.agencyId && event.action === "requirement.approved" &&
      event.targetType === "requirement" && event.targetId && acknowledged.has(event.targetId)
    );
    return approval ? {
      approvedBy: profiles.find((profile) => profile.id === approval.actorId)?.fullName ?? null,
      approvedAt: approval.createdAt,
    } : null;
  }

  async completeRequirement(id: string, evidence: string) {
    const session = assertSession(this.store);
    assertCan(session, "requirements.complete");
    if (!evidence.trim()) throw new Error("A completion record is required.");
    const item = accessibleRequirement(this.store, session, id);
    if (!item) throw new Error("Requirement not found.");
    if (item.status === "Pending review") {
      throw new Error("Approve this requirement before recording completion.");
    }
    if (
      session.role === "dsp" &&
      item.ownerUserId !== session.userId
    ) {
      throw new Error("You can only complete requirements assigned to you.");
    }
    item.status = "Compliant";
    item.evidenceNote = evidence.trim();
    item.completedAt = new Date().toISOString();
    log(
      this.store,
      session,
      "requirement.completed",
      `${session.fullName} · ${item.title} · ${siteName(this.store, item.siteId)}`,
      "requirement",
      item.id,
    );
    await persistMeta(this.store);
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
    const session = assertSession(this.store);
    assertCan(session, "requirements.approve");
    const item = accessibleRequirement(this.store, session, id);
    if (!item) throw new Error("Requirement not found.");
    // Validate the entire edit before changing the stored record.
    if (patch.title !== undefined && !patch.title.trim()) throw new Error("Enter a title for the requirement.");
    if (patch.dueOn !== undefined) assertCalendarDate(patch.dueOn, "Use a valid due date.");
    if (patch.ownerUserId !== undefined) assertRequirementOwner(this.store, session, patch.ownerUserId);
    const changes: string[] = [];
    if (patch.title !== undefined) {
      const title = patch.title.trim();
      if (!title) throw new Error("Enter a title for the requirement.");
      if (title !== item.title) {
        changes.push(`title \u2192 "${title}"`);
        item.title = title;
      }
    }
    if (patch.dueOn !== undefined) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(patch.dueOn)) {
        throw new Error("Use a valid due date.");
      }
      if (patch.dueOn !== item.dueOn) {
        changes.push(`due ${item.dueOn} \u2192 ${patch.dueOn}`);
        item.dueOn = patch.dueOn;
      }
    }
    if (patch.frequency !== undefined && patch.frequency !== item.frequency) {
      changes.push(`frequency \u2192 ${patch.frequency}`);
      item.frequency = patch.frequency;
    }
    if (
      patch.ownerUserId !== undefined &&
      patch.ownerUserId !== item.ownerUserId
    ) {
      changes.push(`owner \u2192 ${ownerName(this.store, patch.ownerUserId)}`);
      item.ownerUserId = patch.ownerUserId;
    }
    if (!changes.length) return;
    if (item.status !== "Pending review" && item.status !== "Compliant") {
      item.status = computeRequirementStatus(item.dueOn, item.category);
    }
    log(
      this.store,
      session,
      "requirement.corrected",
      `${session.fullName} corrected ${item.title} \u00b7 ${changes.join(" \u00b7 ")}`,
      "requirement",
      item.id,
    );
    await persistMeta(this.store);
  }

  async uploadDocument(input: UploadDocumentInput) {
    const session = assertSession(this.store);
    assertCan(session, "documents.upload");
    assertChartPdf(input.file);
    const individual = this.store.db.individuals.find((p) => p.id === input.individualId);
    if (!individual) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, individual.id);
    const { title, kind } = filedDocumentAs(input, individual.fullName);
    assertExpiryAfterStart(input.effectiveOn, input.expiresOn);
    let document = this.store.db.documents.find(
      (d) => d.individualId === individual.id && d.title === title,
    );
    if (!document) {
      document = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        individualId: individual.id,
        title,
        kind,
      };
      this.store.db.documents.unshift(document);
    } else assertSameKind(document, kind);
    const nextNumber =
      Math.max(
        0,
        ...this.store.db.versions
          .filter((v) => v.documentId === document.id)
          .map((v) => parseInt(v.versionLabel.replace("v", ""), 10) || 0),
      ) + 1;
    const versionLabel = `v${nextNumber} draft`;
    const versionId = crypto.randomUUID();
    const storagePath = `${session.agencyId}/${individual.id}/${versionId}/source.pdf`;
    const bytes = await input.file.arrayBuffer();
    const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
    const contentHash = [...new Uint8Array(hashBuffer)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    await persistFile(storagePath, input.file);
    const version: DocumentVersion = {
      id: versionId,
      agencyId: session.agencyId,
      documentId: document.id,
      versionLabel,
      status: "pending_review",
      storagePath,
      contentHash,
      pageCount: input.pageCount,
      effectiveOn: input.effectiveOn,
      expiresOn: input.expiresOn ?? null,
      createdBy: session.userId,
    };
    this.store.db.versions.unshift(version);
    if (input.requirementTitle?.trim()) {
      if ((input.sourcePage ?? 1) > input.pageCount) {
        throw new Error("The source page cannot exceed the document’s page count.");
      }
      this.store.db.requirements.unshift({
        id: `REQ-${crypto.randomUUID().slice(0, 8)}`,
        agencyId: session.agencyId,
        documentVersionId: version.id,
        individualId: individual.id,
        siteId: individual.siteId,
        title: input.requirementTitle.trim(),
        category: input.category ?? "PCSP acknowledgments",
        ownerUserId: input.ownerUserId ?? session.userId,
        dueOn: input.dueOn ?? input.effectiveOn,
        frequency: input.frequency ?? "On plan update",
        sourcePage: input.sourcePage ?? 1,
        status: "Pending review",
        evidenceNote: "",
      });
    }
    log(
      this.store,
      session,
      "document.uploaded",
      `${title} · ${versionLabel} · File retained (${input.file.name})`,
      "document_version",
      version.id,
    );
    await persistMeta(this.store);
  }

  async getDocumentFile(versionId: string) {
    const session = assertSession(this.store);
    assertCan(session, "documents.view");
    const version = this.store.db.versions.find((v) => v.id === versionId);
    if (!version) return null;
    const document = this.store.db.documents.find((row) => row.id === version.documentId);
    if (!document) return null;
    accessibleIndividual(this.store, session, document.individualId);
    if (!version.storagePath) return null;
    return readFile(version.storagePath);
  }

  async assignStaff(individualId: string, userId: string) {
    const session = assertSession(this.store);
    assertPrivileged(session);
    const individual = this.store.db.individuals.find((p) => p.id === individualId);
    if (!individual) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, individual.id);
    const today = centralTodayIso();
    normalizeLocalAssignments(this.store.db, today);
    // D68: one row per staffer + person (on/off) — assigning again is a no-op.
    if (
      this.store.db.assignments.some(
        (a) => a.agencyId === session.agencyId && a.userId === userId && a.individualId === individualId,
      )
    ) {
      return;
    }
    this.store.db.assignments.push({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId,
      individualId,
      siteId: individual.siteId,
      startsOn: today,
      endsOn: null,
    });
    for (const packet of this.store.db.packets.filter(
      (p) => p.individualId === individualId && p.status === "open",
    )) {
      syncPacketRoster(this.store, packet);
    }
    // LIFEPATH-P2 hook: auto-generate the full in-home checklist for the newly assigned staff.
    await this.p2GenerateForNewAssignment(session, userId, individual);
    ensurePlanCollections(this.store);
    for (const item of this.store.db.obligations.filter(
      (row) => row.individualId === individualId,
    )) {
      syncObligationRoster(this.store, item);
    }
    ensureTrainingChecklists(this.store);
    log(
      this.store,
      session,
      "staff.assigned",
      `${ownerName(this.store, userId)} assigned to ${individual.fullName}`,
      "staff_assignment",
    );
    await persistMeta(this.store);
  }

  async addPacketSigner(packetId: string, userId: string, reason: string) {
    const session = assertSession(this.store);
    assertCan(session, "acknowledgments.manage");
    if (!reason.trim()) throw new Error("Add a reason for this one-off signer.");
    const packet = this.store.db.packets.find((p) => p.id === packetId);
    if (!packet || packet.status !== "open") throw new Error("Packet not found.");
    if (this.store.db.rows.some((r) => r.packetId === packetId && r.userId === userId)) {
      throw new Error("That staff member is already on this sheet.");
    }
    const profile = this.store.db.profiles.find((p) => p.id === userId);
    if (!profile) throw new Error("Staff member not found.");
    this.store.db.rows.push({
      id: crypto.randomUUID(),
      agencyId: packet.agencyId,
      packetId,
      userId,
      staffName: profile.fullName,
      addedManually: true,
      addReason: reason.trim(),
      openedAt: null,
      signedAt: null,
      signatureName: null,
      signatureMark: null,
    });
    log(
      this.store,
      session,
      "acknowledgment.signer_added",
      `${profile.fullName} added to acknowledgment sheet · ${reason.trim()}`,
      "acknowledgment_row",
    );
    await persistMeta(this.store);
  }

  async markOpened(rowId: string) {
    const session = assertSession(this.store);
    const row = this.store.db.rows.find((r) => r.id === rowId);
    if (!row) throw new Error("Acknowledgment row not found.");
    if (row.userId !== session.userId && !isPrivileged(session.role)) {
      throw new Error("You can only open your assigned acknowledgments.");
    }
    if (!row.openedAt) row.openedAt = new Date().toISOString();
    log(
      this.store,
      session,
      "document.opened",
      `${session.fullName} opened the source document for acknowledgment`,
      "acknowledgment_row",
      row.id,
    );
    await persistMeta(this.store);
  }

  async signRow(rowId: string, signatureName: string, signatureMark: string) {
    const session = assertSession(this.store);
    const row = this.store.db.rows.find((r) => r.id === rowId);
    if (!row) throw new Error("Acknowledgment row not found.");
    if (row.userId !== session.userId) {
      throw new Error("Staff must sign their own acknowledgment row.");
    }
    const packet = this.store.db.packets.find((p) => p.id === row.packetId);
    if (!packet || packet.status !== "open") {
      throw new Error("This acknowledgment sheet is locked.");
    }
    if (!row.openedAt) {
      throw new Error("Open and review the PCSP before signing.");
    }
    if (row.signedAt) throw new Error("This row is already signed.");
    if (!signatureName.trim() || !signatureMark) {
      throw new Error("Type your legal name and add a signature mark.");
    }
    row.signatureName = signatureName.trim();
    row.signatureMark = signatureMark;
    row.signedAt = new Date().toISOString();
    log(
      this.store,
      session,
      "acknowledgment.signed",
      `${session.fullName} signed ${packet.whatAcknowledging}`,
      "acknowledgment_row",
      row.id,
    );
    await persistMeta(this.store);
  }

  async updateIndividualProfile(individualId: string, profile: IndividualProfile, options: CoverSaveOptions = {}) {
    const session = assertSession(this.store);
    if (!canEditCover(session.roleKey)) {
      throw new Error("Only a PM or administrator can edit cover-page fields.");
    }
    const person = this.store.db.individuals.find((p) => p.id === individualId);
    if (!person) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, person.id);
    // T524: write only what this editor changed, and never over a newer save.
    const patch = options.baseline ? coverPatch(profile, options.baseline) : profile;
    if (options.baseline) {
      const stored = normalizeProfile(person, person.profile ?? null);
      const conflicts = coverConflicts(stored, options.baseline, patch);
      if (conflicts.length) throw new CoverSaveConflictError(conflicts, stored);
    }
    // T521: N/A records are kept from the stored profile (setReadinessExclusion owns them).
    person.profile = coverProfileForSave(person, person.profile ?? null, patch as IndividualProfile);
    if ("legalName" in patch && person.profile.legalName.trim()) person.fullName = person.profile.legalName.trim();
    await persistMeta(this.store);
    return normalizeProfile(person, person.profile);
  }

  async updateIndividualContacts(
    individualId: string,
    patch: { guardians: GuardianContact[]; providerContacts: ProviderContact[] },
  ) {
    const session = assertSession(this.store);
    if (!canEditIndividualContacts(session.roleKey)) {
      throw new Error("Only a house manager, PM, or administrator can edit contacts.");
    }
    const person = accessibleIndividual(this.store, session, individualId);
    const profile = normalizeProfile(person, person.profile);
    profile.guardians = normalizeGuardianContacts(patch.guardians);
    profile.providerContacts = normalizeProviderContacts(patch.providerContacts);
    person.profile = profile;
    await persistMeta(this.store);
  }

  async updateIndividualDiagnosis(individualId: string, diagnosis: string) {
    const session = assertSession(this.store);
    if (!canEditDiagnoses(session.roleKey)) {
      throw new Error("Only a nurse, PM, or administrator can edit diagnoses.");
    }
    const person = accessibleIndividual(this.store, session, individualId);
    const profile = normalizeProfile(person, person.profile);
    profile.diagnosis = diagnosis.trim();
    person.profile = profile;
    await persistMeta(this.store);
  }

  /** D63 — Not applicable (with a reason) for one readiness item, or clear it. */
  async setReadinessExclusion(individualId: string, itemKey: string, reason: string | null) {
    const session = assertSession(this.store);
    if (!canEditCover(session.roleKey)) {
      throw new Error("Only a PM or administrator can mark a required item not applicable.");
    }
    const consentTypes = this.store.db.consentTypes?.[session.agencyId] ?? DEFAULT_CONSENT_TYPES;
    assertReadinessItemKey(itemKey, consentTypes.filter((type) => type.required).map((type) => type.id));
    const person = accessibleIndividual(this.store, session, individualId);
    const profile = normalizeProfile(person, person.profile);
    const key = itemKey.trim();
    const previous = (profile.readinessExclusions ?? []).find((row) => row.itemKey === key) ?? null;
    if (reason === null && !previous) return;
    profile.readinessExclusions =
      reason === null
        ? withoutReadinessExclusion(profile.readinessExclusions ?? [], key)
        : withReadinessExclusion(profile.readinessExclusions ?? [], { itemKey: key, reason }, { userId: session.userId, name: session.fullName });
    person.profile = profile;
    // Mirrors private.guard_readiness_exclusions (20261217230000): every
    // add, change and clear is in the Activity log with the actor and reason.
    const label = readinessItemLabel(key, consentTypes);
    const metadata = { individual_id: person.id, item_key: key, reason: reason?.trim() ?? null, previous_reason: previous?.reason ?? null };
    if (reason === null) {
      log(this.store, session, "readiness.exclusion_cleared",
        `${session.fullName} counted ${label} again in ${person.fullName}'s chart readiness (the not-applicable reason was: ${previous!.reason}).`,
        "individual", person.id, metadata);
    } else {
      log(this.store, session, "readiness.exclusion_marked",
        `${session.fullName} marked ${label} not applicable for ${person.fullName}'s chart readiness. Reason: ${reason.trim()}${previous ? ` (was: ${previous.reason})` : ""}`,
        "individual", person.id, metadata);
    }
    await persistMeta(this.store);
  }

  // ------------------------------------------------------------------
  // Issue #80 — ISP programs + shift notes (Therap-informed).
  // ------------------------------------------------------------------

  private ispProgramView(program: IspProgram): IspProgramView {
    const tasks = this.store.db.ispProgramTasks
      .filter((task) => task.programId === program.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    const scoringMethod =
      this.store.db.ispScoringMethods.find((method) => method.id === program.scoringMethodId) ??
      null;
    const acknowledgements = (this.store.db.ispAcknowledgements ?? []).filter(
      (ack) => ack.programId === program.id,
    );
    return { ...program, tasks, scoringMethod, acknowledgements };
  }

  private shiftNoteView(note: ShiftNote): ShiftNoteView {
    const program = this.store.db.ispPrograms.find((row) => row.id === note.programId);
    const taskById = new Map(this.store.db.ispProgramTasks.map((task) => [task.id, task]));
    const scoringMethod = this.store.db.ispScoringMethods.find(
      (method) => method.id === program?.scoringMethodId,
    );
    const scores = this.store.db.shiftNoteScores
      .filter((score) => score.noteId === note.id)
      .sort((a, b) => a.taskId.localeCompare(b.taskId))
      .map((score) => ({ ...score, taskTitle: taskById.get(score.taskId)?.title ?? "" }));
    return {
      ...note,
      programName: program?.name ?? "ISP program",
      scoringMethodName: scoringMethod?.name ?? "",
      scores,
    };
  }

  async getIspData(individualId: string, range?: { from: string; to: string }) {
    const session = assertSession(this.store);
    if (!canSeeShiftNotes(session.roleKey) && !canConfigureIspTasks(session.roleKey)) {
      throw new Error("You do not have access to shift notes.");
    }
    accessibleIndividual(this.store, session, individualId);
    // Drafts stay with whoever can configure ISP data (role or grant).
    const staffSeesAll = canConfigureIspData(session);
    const programs = this.store.db.ispPrograms
      .filter(
        (program) =>
          program.agencyId === session.agencyId &&
          program.individualId === individualId &&
          program.status !== "discarded" &&
          (staffSeesAll || ispProgramVisibleToStaff(program)),
      )
      .sort((a, b) => b.planYear.localeCompare(a.planYear))
      .map((program) => this.ispProgramView(program));
    const scoringMethods = this.store.db.ispScoringMethods.filter(
      (method) => method.agencyId === session.agencyId,
    );
    const notes = this.store.db.shiftNotes
      .filter(
        (note) =>
          note.agencyId === session.agencyId &&
          note.individualId === individualId &&
          (!range || (note.noteDate >= range.from && note.noteDate <= range.to)) &&
          !note.deletedAt,
      )
      .sort((a, b) => b.noteDate.localeCompare(a.noteDate) || b.createdAt.localeCompare(a.createdAt))
      .slice(0, range ? undefined : 30)
      .map((note) => this.shiftNoteView(note));
    return { programs, scoringMethods, notes };
  }

  async getSiteShiftNotes(siteId: string): Promise<SiteShiftNoteView[]> {
    const session = assertSession(this.store);
    if (!canSeeShiftNotes(session.roleKey)) {
      throw new Error("You do not have access to shift notes.");
    }
    const names = new Map(
      this.store.db.individuals.map((person) => [
        person.id,
        { siteId: person.siteId, name: person.fullName },
      ]),
    );
    return this.store.db.shiftNotes
      .filter((note) => !note.deletedAt && names.get(note.individualId)?.siteId === siteId)
      .sort(
        (a, b) =>
          b.noteDate.localeCompare(a.noteDate) || b.createdAt.localeCompare(a.createdAt),
      )
      .map((note) => ({
        ...this.shiftNoteView(note),
        individualName: names.get(note.individualId)?.name ?? "",
      }));
  }

  async createIspProgram(
    individualId: string,
    input: Parameters<ComplyraApi["createIspProgram"]>[1],
  ) {
    const session = assertSession(this.store);
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    accessibleIndividual(this.store, session, individualId);
    const name = input.name.trim();
    if (!name) throw new Error("Give the ISP program a name.");
    if (!/^\d{4}$/.test(input.planYear.trim())) {
      throw new Error("Plan year must be a four-digit year.");
    }
    assertCalendarDate(input.effectiveOn, "Use a valid effective date.");
    assertCalendarDate(input.expiresOn, "Use a valid expiry date.");
    if (input.expiresOn < input.effectiveOn) {
      throw new Error("The expiry date must be on or after the effective date.");
    }
    const method = this.store.db.ispScoringMethods.find(
      (row) => row.id === input.scoringMethodId && row.agencyId === session.agencyId,
    );
    if (!method) throw new Error("Choose a scoring method for the program.");
    const maxEntries = Math.trunc(input.maxEntriesPerDay);
    if (!Number.isFinite(maxEntries) || maxEntries < 1 || maxEntries > 10) {
      throw new Error("Max entries per day must be between 1 and 10.");
    }
    const now = new Date().toISOString();
    const program: IspProgram = {
      id: `isp-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      individualId,
      planYear: input.planYear.trim(),
      name,
      effectiveOn: input.effectiveOn,
      expiresOn: input.expiresOn,
      schedule: input.schedule,
      maxEntriesPerDay: maxEntries,
      scoringMethodId: method.id,
      goalService: input.goalService?.trim().slice(0, 4000) ?? "",
      completionCriteria: input.completionCriteria?.trim().slice(0, 4000) ?? "",
      scheduleComment: input.scheduleComment?.trim().slice(0, 4000) ?? "",
      status: "draft",
      approvedBy: "",
      approvedByName: "",
      approvedAt: "",
      createdBy: session.userId,
      createdByName: session.fullName,
      createdAt: now,
      updatedAt: now,
    };
    this.store.db.ispPrograms.unshift(program);
    // T151: every Issue #80 program mutation is in the Activity log.
    log(
      this.store,
      session,
      "isp.program_created",
      `${session.fullName} created the draft ISP program "${name}" (plan year ${program.planYear}).`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
    return program.id;
  }

  async updateIspProgram(
    programId: string,
    patch: Parameters<ComplyraApi["updateIspProgram"]>[1],
  ) {
    const session = assertSession(this.store);
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    const program = this.store.db.ispPrograms.find(
      (row) => row.id === programId && row.agencyId === session.agencyId,
    );
    if (!program) throw new Error("ISP program not found.");
    accessibleIndividual(this.store, session, program.individualId);
    assertIspProgramNotDiscarded(program);
    const before = JSON.stringify({ ...program, updatedAt: "" });
    const changed: string[] = [];
    for (const key of Object.keys(patch) as (keyof typeof patch)[]) {
      if (patch[key] !== undefined) changed.push(key.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`));
    }
    if (patch.name !== undefined) {
      const name = patch.name.trim();
      if (!name) throw new Error("Give the ISP program a name.");
      program.name = name;
    }
    if (patch.effectiveOn !== undefined) {
      assertCalendarDate(patch.effectiveOn, "Use a valid effective date.");
      program.effectiveOn = patch.effectiveOn;
    }
    if (patch.expiresOn !== undefined) {
      assertCalendarDate(patch.expiresOn, "Use a valid expiry date.");
      program.expiresOn = patch.expiresOn;
    }
    if (program.expiresOn < program.effectiveOn) {
      throw new Error("The expiry date must be on or after the effective date.");
    }
    if (patch.schedule !== undefined) program.schedule = patch.schedule;
    if (patch.maxEntriesPerDay !== undefined) {
      const maxEntries = Math.trunc(patch.maxEntriesPerDay);
      if (!Number.isFinite(maxEntries) || maxEntries < 1 || maxEntries > 10) {
        throw new Error("Max entries per day must be between 1 and 10.");
      }
      program.maxEntriesPerDay = maxEntries;
    }
    if (patch.scoringMethodId !== undefined) {
      const method = this.store.db.ispScoringMethods.find(
        (row) => row.id === patch.scoringMethodId && row.agencyId === session.agencyId,
      );
      if (!method) throw new Error("Choose a scoring method for the program.");
      program.scoringMethodId = method.id;
    }
    if (patch.goalService !== undefined) program.goalService = patch.goalService.trim().slice(0, 4000);
    if (patch.completionCriteria !== undefined) {
      program.completionCriteria = patch.completionCriteria.trim().slice(0, 4000);
    }
    if (patch.scheduleComment !== undefined) {
      program.scheduleComment = patch.scheduleComment.trim().slice(0, 4000);
    }
    program.updatedAt = new Date().toISOString();
    if (changed.length && JSON.stringify({ ...program, updatedAt: "" }) !== before) {
      log(
        this.store,
        session,
        "isp.program_updated",
        `${session.fullName} updated the ${program.status === "draft" ? "draft " : ""}ISP program "${program.name}" (${changed.join(", ")}).`,
        "isp_program",
        program.id,
      );
    }
    await persistMeta(this.store);
  }

  async approveIspProgram(programId: string) {
    const session = assertSession(this.store);
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can approve ISP programs.");
    }
    const program = this.store.db.ispPrograms.find(
      (row) => row.id === programId && row.agencyId === session.agencyId,
    );
    if (!program) throw new Error("ISP program not found.");
    accessibleIndividual(this.store, session, program.individualId);
    // T146: mirrors approve_isp_program() + the isp_programs status trigger.
    if (program.status === "discarded") {
      throw new Error(
        `This draft was discarded (${program.discardReason || "no reason recorded"}). A discarded draft cannot be approved.`,
      );
    }
    if (program.status === "approved") throw new Error("This program is already approved.");
    if (program.status !== "draft") throw new Error("Only a draft ISP program can be approved.");
    if (ispProgramOrphaned(program, this.store.db.ispPrograms)) {
      throw new Error("This draft came from ISP data that was discarded. It cannot be approved.");
    }
    const tasks = this.store.db.ispProgramTasks.filter((task) => task.programId === program.id);
    if (tasks.length === 0) {
      throw new Error("Add at least one task before approving the program.");
    }
    const now = new Date().toISOString();
    // Exactly one active program per Individual + plan year: supersede the rest.
    for (const other of this.store.db.ispPrograms) {
      if (
        other.id !== program.id &&
        other.agencyId === session.agencyId &&
        other.individualId === program.individualId &&
        other.planYear === program.planYear &&
        other.status === "approved"
      ) {
        other.status = "superseded";
        other.updatedAt = now;
      }
    }
    program.status = "approved";
    program.approvedBy = session.userId;
    program.approvedByName = session.fullName;
    program.approvedAt = now;
    program.updatedAt = now;
    // A program generated from a PCSP always needs staff acknowledgement.
    if (program.sourceUploadId) program.requiresAcknowledgement = true;
    const person = this.store.db.individuals.find((p) => p.id === program.individualId);
    log(
      this.store,
      session,
      "isp.program_approved",
      `${session.fullName} approved the ISP program "${program.name}" for ${person?.fullName ?? "an Individual"} (${tasks.length} tasks). Staff can enter shift notes against it.`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
  }

  async saveIspProgramTasks(
    programId: string,
    tasks: Parameters<ComplyraApi["saveIspProgramTasks"]>[1],
  ) {
    const session = assertSession(this.store);
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    const program = this.store.db.ispPrograms.find(
      (row) => row.id === programId && row.agencyId === session.agencyId,
    );
    if (!program) throw new Error("ISP program not found.");
    accessibleIndividual(this.store, session, program.individualId);
    assertIspProgramNotDiscarded(program);
    const clean = tasks
      .map((task) => ({
        id: task.id,
        title: normalizeTaskTitle(task.title),
        instructions: task.instructions.trim().slice(0, 500),
      }))
      .filter((task) => task.title.length > 0);
    if (clean.length > 60) throw new Error("An ISP program holds at most 60 tasks.");
    // T151: mirrors save_isp_program_tasks() — keep by id, add, remove; log each.
    const db = this.store.db;
    const person = db.individuals.find((p) => p.id === program.individualId);
    const who = person?.fullName ?? "an Individual";
    const kind = program.status === "draft" ? "draft ISP program" : program.status === "approved" ? "approved ISP program" : "ISP program";
    const existing = db.ispProgramTasks.filter((task) => task.programId === program.id);
    const kept = new Set<string>();
    const next: typeof db.ispProgramTasks = [];
    clean.forEach((task, i) => {
      const old = task.id ? existing.find((row) => row.id === task.id && !kept.has(row.id)) : undefined;
      if (old) {
        kept.add(old.id);
        if (old.title !== task.title || old.instructions !== task.instructions) {
          log(this.store, session, "isp.program_task_edited",
            ispTaskEditedDetail(session.fullName, old.title, task.title, kind, program.name, who),
            "isp_program", program.id,
            { task_id: old.id, program_id: program.id, title_before: old.title, title: task.title });
        }
        next.push({ ...old, title: task.title, instructions: task.instructions, sortOrder: i });
      } else {
        const id = `ispt-${crypto.randomUUID().slice(0, 8)}`;
        next.push({ id, programId: program.id, title: task.title, instructions: task.instructions, sortOrder: i });
        log(this.store, session, "isp.program_task_added",
          `${session.fullName} added the task "${task.title}" to the ${kind} "${program.name}" for ${who}.`,
          "isp_program", program.id);
      }
    });
    for (const old of existing.filter((row) => !kept.has(row.id)).sort((a, b) => a.sortOrder - b.sortOrder)) {
      log(this.store, session, "isp.program_task_removed",
        `${session.fullName} removed the task "${old.title}" from the ${kind} "${program.name}" for ${who}.`,
        "isp_program", program.id);
    }
    db.ispProgramTasks = [...db.ispProgramTasks.filter((task) => task.programId !== program.id), ...next];
    program.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
  }

  async createIspScoringMethod(
    input: Parameters<ComplyraApi["createIspScoringMethod"]>[0],
  ) {
    const session = assertSession(this.store);
    if (!canConfigureIspTasks(session.roleKey)) {
      throw new Error("Only a PM or administrator can configure ISP programs.");
    }
    const name = input.name.trim();
    if (!name) throw new Error("Give the scoring method a name.");
    const levels = input.levels
      .map((level) => ({
        caption: level.caption.trim(),
        shortLabel: level.shortLabel.trim().slice(0, 8),
        reportable: level.reportable,
      }))
      .filter((level) => level.caption.length > 0 && level.shortLabel.length > 0);
    if (levels.length < 2) {
      throw new Error("A scoring method needs at least two levels.");
    }
    if (levels.length > 10) throw new Error("A scoring method holds at most 10 levels.");
    const method: IspScoringMethod = {
      id: `ispm-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      name,
      levels: levels.map((level, i) => ({
        id: `ispl-${crypto.randomUUID().slice(0, 8)}`,
        ...level,
        sortOrder: i,
      })),
      createdBy: session.userId,
      createdByName: session.fullName,
      createdAt: new Date().toISOString(),
    };
    this.store.db.ispScoringMethods.unshift(method);
    log(
      this.store,
      session,
      "isp.scoring_method_created",
      `${session.fullName} created the ISP scoring method "${name}" (${levels.length} levels).`,
      "isp_scoring_method",
      method.id,
    );
    await persistMeta(this.store);
    return method.id;
  }

  async saveShiftNote(input: Parameters<ComplyraApi["saveShiftNote"]>[0]) {
    const session = assertSession(this.store);
    if (!canEnterShiftNotes(session.roleKey)) {
      throw new Error("Your role cannot enter shift notes.");
    }
    const person = accessibleIndividual(this.store, session, input.individualId);
    void person;
    const program = this.store.db.ispPrograms.find(
      (row) =>
        row.id === input.programId &&
        row.agencyId === session.agencyId &&
        row.individualId === input.individualId,
    );
    if (!program || !ispProgramVisibleToStaff(program)) {
      throw new Error("Notes can only be entered against an approved ISP program.");
    }
    // ISP workflow P1: a published configuration unlocks data entry only
    // after this person acknowledged it (mirrors shift_notes_isp_entry_gate).
    if (
      !input.noteId &&
      program.requiresAcknowledgement &&
      !hasCurrentAcknowledgement(program, this.store.db.ispAcknowledgements ?? [], session.userId)
    ) {
      throw new Error("Acknowledge this Individual's plan and tasks before entering data.");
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
    const timeSpent =
      clockDuration !== null
        ? clockDuration
        : input.timeSpentMinutes === null
          ? null
          : Math.max(0, Math.trunc(input.timeSpentMinutes));
    const tasks = this.store.db.ispProgramTasks
      .filter((task) => task.programId === program.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    // Each task scores on its own scale when it has one (ISP workflow P1),
    // else on the program's method.
    const levelIdsFor = (taskId: string) => {
      const task = tasks.find((t) => t.id === taskId);
      const methodId = task?.scoringMethodId || program.scoringMethodId;
      return new Set(
        this.store.db.ispScoringMethods
          .find((method) => method.id === methodId)
          ?.levels.map((level) => level.id) ?? [],
      );
    };
    const cleanScores = input.scores
      .map((score) => ({
        taskId: score.taskId,
        levelId: score.levelId,
        comment: score.comment.trim().slice(0, 1000),
      }))
      .filter((score) => tasks.some((task) => task.id === score.taskId));
    for (const score of cleanScores) {
      if (!levelIdsFor(score.taskId).has(score.levelId)) {
        throw new Error("Choose a valid score for every scored task.");
      }
    }
    const now = new Date().toISOString();
    let note: ShiftNote;
    let fallPartsBefore: string[] = [];
    if (input.noteId) {
      const existing = this.store.db.shiftNotes.find(
        (row) => row.id === input.noteId && row.agencyId === session.agencyId && !row.deletedAt,
      );
      if (!existing) throw new Error("Shift note not found.");
      if (existing.individualId !== input.individualId || existing.programId !== input.programId) {
        throw new Error("Shift note not found.");
      }
      if (!canEditShiftNoteRow(session.roleKey, session.userId, existing)) {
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
      if (!existing.signatureDataUrl && !signatureDataUrl) {
        const adopted = await this.getMySignature();
        if (adopted) {
          try {
            signatureDataUrl = await this.getSignatureImageUrl(adopted.signaturePath);
          } catch {
            signatureDataUrl = "";
          }
        }
      }
      if (!existing.signatureDataUrl && !signatureDataUrl) {
        throw new Error(
          "Adopt your signature before saving a progress note. A printed name is not a signature.",
        );
      }
      fallPartsBefore = this.noteFallPartsOf(existing);
      existing.noteDate = input.noteDate;
      existing.shift = shift;
      existing.beginTime = beginTime;
      existing.endTime = endTime;
      existing.location = location;
      if (staffTitle) existing.staffTitle = staffTitle;
      if (waiverService) existing.waiverService = waiverService;
      if (signatureDataUrl) existing.signatureDataUrl = signatureDataUrl;
      existing.summary = input.summary.trim().slice(0, 4000);
      existing.timeSpentMinutes = timeSpent;
      existing.updatedAt = now;
      note = existing;
      this.store.db.shiftNoteScores = this.store.db.shiftNoteScores.filter(
        (score) => score.noteId !== note.id,
      );
    } else {
      note = {
        id: `sn-${crypto.randomUUID().slice(0, 8)}`,
        agencyId: session.agencyId,
        individualId: input.individualId,
        programId: program.id,
        noteDate: input.noteDate,
        shift,
        beginTime,
        endTime,
        location,
        staffTitle,
        waiverService,
        signatureDataUrl,
        summary: input.summary.trim().slice(0, 4000),
        timeSpentMinutes: timeSpent,
        staffUserId: session.userId,
        staffName: session.fullName,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      // AI Phase 2: link the draft (mirrors shift_notes_ai_draft_guard).
      if (input.aiDraftId) {
        const draft = (this.store.db.aiNoteDrafts ?? []).find((d) => d.id === input.aiDraftId);
        if (
          !draft ||
          draft.agencyId !== session.agencyId ||
          draft.individualId !== input.individualId ||
          draft.staffUserId !== session.userId ||
          draft.noteId
        ) {
          throw new Error("This AI draft is not yours for this note.");
        }
        note.aiDraftId = draft.id;
        draft.noteId = note.id;
        draft.usedAt = now;
        draft.finalSummary = note.summary;
      }
      this.store.db.shiftNotes.unshift(note);
    }
    for (const score of cleanScores) {
      const row: ShiftNoteTaskScore = {
        id: `sns-${crypto.randomUUID().slice(0, 8)}`,
        noteId: note.id,
        taskId: score.taskId,
        levelId: score.levelId,
        comment: score.comment,
      };
      this.store.db.shiftNoteScores.push(row);
    }
    if (!input.noteId) {
      const rules = this.agencyOperatingRules();
      const homeId = this.store.db.individuals.find((row) => row.id === input.individualId)?.siteId ?? null;
      const home = homeId ? this.store.db.sites.find((row) => row.id === homeId) : undefined;
      if (
        notePastGrace({
          noteDate: input.noteDate,
          shift,
          now: new Date(),
          graceMinutes: rules.noteGraceMinutes,
          blocks: home ? shiftBlocksForSite(siteFactsFrom(home)) : undefined,
        })
      ) {
        this.recordLateness({
          userId: session.userId,
          kind: "late_note",
          sourceKey: `late_note:${input.individualId}:${input.noteDate.slice(0, 10)}:${blockForShiftLabel(shift)}:${session.userId}`,
          title: "Late shift note",
          body: `The ${shift} note was saved after the grace period.`,
          deepLink: shiftNoteDeepLink(input.individualId),
        });
      }
    }
    this.clearMissingNoteNotices({
      individualId: input.individualId,
      noteDate: input.noteDate,
      shift,
    });
    this.checkNoteForFall(session, note, fallPartsBefore);
    await persistMeta(this.store);
    return note.id;
  }

  async deleteShiftNote(noteId: string) {
    const session = assertSession(this.store);
    if (!canEnterShiftNotes(session.roleKey)) {
      throw new Error("Your role cannot enter shift notes.");
    }
    const note = this.store.db.shiftNotes.find(
      (row) => row.id === noteId && row.agencyId === session.agencyId && !row.deletedAt,
    );
    if (!note) throw new Error("Shift note not found.");
    accessibleIndividual(this.store, session, note.individualId);
    if (!canEditShiftNoteRow(session.roleKey, session.userId, note)) {
      throw new Error("You can only delete your own shift notes.");
    }
    note.deletedAt = new Date().toISOString();
    note.updatedAt = note.deletedAt;
    await persistMeta(this.store);
  }

  // ─────────── Menu records (per-Individual food record) ───────────

  private menuEntryRows(): MenuEntry[] {
    const db = this.store.db as LocalDatabase & { menuEntries?: MenuEntry[] };
    if (!db.menuEntries) db.menuEntries = [];
    return db.menuEntries;
  }

  private menuEntryHistoryRows(): MenuEntryVersion[] {
    const db = this.store.db as LocalDatabase & {
      menuEntryHistory?: MenuEntryVersion[];
    };
    if (!db.menuEntryHistory) db.menuEntryHistory = [];
    return db.menuEntryHistory;
  }

  /**
   * Preserve the version of an entry that a correction or void is about
   * to replace — the local mirror of the hosted keep-history trigger,
   * which fires when any of the content fields or the void state change.
   * versionSavedAt is the entry's save time BEFORE this change.
   */
  private snapshotMenuEntryVersion(
    existing: MenuEntry,
    session: SessionUser,
    replacedAt: string,
  ) {
    this.menuEntryHistoryRows().push({
      id: crypto.randomUUID(),
      entryId: existing.id,
      entryDate: existing.entryDate,
      mealSlot: existing.mealSlot,
      foodText: existing.foodText,
      amountEaten: existing.amountEaten,
      note: existing.note,
      versionSavedAt: existing.updatedAt,
      replacedBy: session.userId,
      replacedByName: session.fullName,
      replacedAt,
    });
  }

  async getMenuEntries(individualId: string, from: string, to: string) {
    const session = assertSession(this.store);
    if (!canSeeMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot view menu records.");
    }
    accessibleIndividual(this.store, session, individualId);
    return this.menuEntryRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.individualId === individualId &&
          !row.deletedAt &&
          row.entryDate >= from &&
          row.entryDate <= to,
      )
      .sort((a, b) =>
        a.entryDate === b.entryDate
          ? a.createdAt.localeCompare(b.createdAt)
          : a.entryDate.localeCompare(b.entryDate),
      )
      .map((row) => ({ ...row }));
  }

  async saveMenuEntry(input: Parameters<ComplyraApi["saveMenuEntry"]>[0]) {
    const session = assertSession(this.store);
    if (!canEnterMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot record menu entries.");
    }
    const person = accessibleIndividual(this.store, session, input.individualId);
    assertCalendarDate(input.entryDate, "Use a valid date.");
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
      const existing = this.menuEntryRows().find(
        (row) =>
          row.id === input.entryId &&
          row.agencyId === session.agencyId &&
          !row.deletedAt,
      );
      if (!existing || existing.individualId !== input.individualId) {
        throw new Error("Menu entry not found.");
      }
      if (!canEditMenuEntryRow(session.roleKey, session.userId, existing)) {
        throw new Error("You can only edit your own menu entries.");
      }
      // A correction keeps the version it replaces (the hosted trigger's
      // rule: snapshot when any content field actually changes).
      if (
        existing.entryDate !== input.entryDate ||
        existing.mealSlot !== input.mealSlot ||
        existing.foodText !== foodText ||
        existing.amountEaten !== input.amountEaten ||
        existing.note !== note
      ) {
        this.snapshotMenuEntryVersion(existing, session, now);
      }
      existing.entryDate = input.entryDate;
      existing.mealSlot = input.mealSlot;
      existing.foodText = foodText;
      existing.amountEaten = input.amountEaten;
      existing.note = note;
      existing.updatedAt = now;
      await persistMeta(this.store);
      return existing.id;
    }
    const entry: MenuEntry = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: person.siteId,
      individualId: input.individualId,
      entryDate: input.entryDate,
      mealSlot: input.mealSlot,
      foodText,
      amountEaten: input.amountEaten,
      note,
      recordedBy: session.userId,
      recordedByName: session.fullName,
      recordedByRole: session.roleKey,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      voidedBy: null,
      voidReason: "",
    };
    this.menuEntryRows().push(entry);
    await persistMeta(this.store);
    return entry.id;
  }

  async voidMenuEntry(entryId: string, reason: string) {
    const session = assertSession(this.store);
    if (!canEnterMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot record menu entries.");
    }
    const entry = this.menuEntryRows().find(
      (row) => row.id === entryId && row.agencyId === session.agencyId && !row.deletedAt,
    );
    if (!entry) throw new Error("Menu entry not found.");
    accessibleIndividual(this.store, session, entry.individualId);
    if (!canEditMenuEntryRow(session.roleKey, session.userId, entry)) {
      throw new Error("You can only void your own menu entries.");
    }
    const cleanReason = reason.trim().slice(0, 500);
    if (!cleanReason) throw new Error("Give a reason for voiding this entry.");
    const now = new Date().toISOString();
    // Voiding also preserves the pre-void version, like the hosted trigger.
    this.snapshotMenuEntryVersion(entry, session, now);
    entry.deletedAt = now;
    entry.voidedBy = session.userId;
    entry.voidReason = cleanReason;
    entry.updatedAt = now;
    await persistMeta(this.store);
  }

  async getMenuEntryHistory(individualId: string) {
    const session = assertSession(this.store);
    if (!canSeeMenuEntries(session.roleKey)) {
      throw new Error("Your role cannot view menu records.");
    }
    accessibleIndividual(this.store, session, individualId);
    const versions = this.menuEntryHistoryRows()
      .filter((row) => {
        const entry = this.menuEntryRows().find((e) => e.id === row.entryId);
        return (
          entry &&
          entry.agencyId === session.agencyId &&
          entry.individualId === individualId
        );
      })
      .sort((a, b) => b.replacedAt.localeCompare(a.replacedAt))
      .map((row) => ({ ...row }));
    const voided = this.menuEntryRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.individualId === individualId &&
          row.deletedAt,
      )
      .sort((a, b) => (b.deletedAt ?? "").localeCompare(a.deletedAt ?? ""))
      .map((row) => ({
        ...row,
        voidedByName: row.voidedBy
          ? (this.store.db.profiles.find((p) => p.id === row.voidedBy)
              ?.fullName ?? "Staff member")
          : "Staff member",
      }));
    const history: MenuEntryHistory = { versions, voided };
    return history;
  }

  // ─────────── Issue #75 alone time + #76 MAR marks + due items ───────────

  private aloneTimeRows(): import("./types").AloneTimeWindow[] {
    const db = this.store.db as LocalDatabase & {
      aloneTimeWindows?: import("./types").AloneTimeWindow[];
    };
    if (!db.aloneTimeWindows) db.aloneTimeWindows = [];
    return db.aloneTimeWindows;
  }

  private medDoseMarkRows(): import("./types").MedDoseMark[] {
    const db = this.store.db as LocalDatabase & {
      medDoseMarks?: import("./types").MedDoseMark[];
    };
    if (!db.medDoseMarks) db.medDoseMarks = [];
    return db.medDoseMarks;
  }

  /** T616: every replaced version of a mark (mirrors med_dose_mark_history). */
  private medDoseMarkHistoryRows(): Array<
    import("./types").MedDoseMark & {
      replacedBy: string;
      replacedAt: string;
      correctionReason: string;
    }
  > {
    const db = this.store.db as LocalDatabase & {
      medDoseMarkHistory?: Array<
        import("./types").MedDoseMark & {
          replacedBy: string;
          replacedAt: string;
          correctionReason: string;
        }
      >;
    };
    if (!db.medDoseMarkHistory) db.medDoseMarkHistory = [];
    return db.medDoseMarkHistory;
  }

  private prnDoseLogRows(): import("./types").PrnDoseLog[] {
    const db = this.store.db as LocalDatabase & {
      prnDoseLogs?: import("./types").PrnDoseLog[];
    };
    if (!db.prnDoseLogs) db.prnDoseLogs = [];
    return db.prnDoseLogs;
  }

  /** The inventory view for one medication (same construction as getMedInventory). */
  private async p6viewForMed(
    med: Medication,
    today: string,
  ): Promise<import("./types").MedInventoryView> {
    const { projectMedInventory } = await this.p6lib();
    return projectMedInventory({
      med,
      inventory:
        this.p6rows().find((row) => row.medicationId === med.id) ?? null,
      deliveries: this.store.db.medicationDeliveries.filter(
        (delivery) => delivery.medicationId === med.id,
      ),
      // Local backend: logPrnDose decrements the medication row directly,
      // so projectMedInventory falls back to the row count for PRN meds.
      prnDoses: [],
      doseExceptions: this.p6doseExceptions().filter(
        (exception) => exception.medicationId === med.id,
      ),
      today,
    });
  }

  /** Assigned house DSPs are the on-duty writers in the no-clock-in v1. */
  private siteRequiredWriters(
    session: SessionUser,
    siteId: string,
  ): { userId: string; name: string }[] {
    const nameById = new Map(
      this.store.db.profiles.map((p) => [p.id, p.fullName]),
    );
    const seen = new Set<string>();
    const writers: { userId: string; name: string }[] = [];
    for (const m of this.store.db.memberships) {
      if (m.agencyId !== session.agencyId) continue;
      if (m.siteId !== siteId) continue;
      if (m.roleKey !== "dsp") continue;
      if (accessEnded(m.expiresOn, centralTodayIso())) continue;
      if (seen.has(m.userId)) continue;
      seen.add(m.userId);
      writers.push({ userId: m.userId, name: nameById.get(m.userId) ?? "Staff" });
    }
    return writers.sort((a, b) => a.name.localeCompare(b.name));
  }

  private siteScheduledDoses(
    session: SessionUser,
    people: { id: string; fullName: string }[],
  ): ScheduledDose[] {
    const inv = new Map(
      this.p6rows().map((row) => [row.medicationId, row]),
    );
    const nameById = new Map(people.map((p) => [p.id, p.fullName]));
    const ids = new Set(people.map((p) => p.id));
    return this.store.db.medications
      .filter(
        (med) =>
          med.agencyId === session.agencyId &&
          med.kind === "scheduled" &&
          ids.has(med.individualId),
      )
      .map((med) => ({
        individualId: med.individualId,
        individualName: nameById.get(med.individualId) ?? "",
        medicationId: med.id,
        medName: med.name,
        strength: med.strength,
        doseTimes: inv.get(med.id)?.doseTimes ?? [],
        firstDoseDate: inv.get(med.id)?.firstDoseDate ?? null,
        firstDoseTime: inv.get(med.id)?.firstDoseTime ?? null,
      }))
      .filter((dose) => dose.doseTimes.length > 0);
  }

  /** Saved agency settings, or catalog defaults when none have been saved. */
  private rulesForAgency(agencyId: string) {
    const rules = new LocalRulesStore({
      userId: "kiosk",
      fullName: "Kiosk",
      isOperator: false,
      adminOfAgencyId: null,
      memberOfAgencyIds: [agencyId],
    });
    return operatingRulesFrom(rules.effectiveNow(agencyId));
  }

  private agencyOperatingRules() {
    return this.rulesForAgency(assertSession(this.store).agencyId);
  }

  async getSiteDueItems(
    siteId: string,
  ): Promise<import("./dueItems").SiteDueItemsResult> {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    if (!canAccessSite(session, siteId)) {
      throw new Error("Site not found or outside your assigned access.");
    }
    // T533: active people only (a discharged person holds no place here).
    const people = this.store.db.individuals.filter(
      (row) => row.siteId === siteId && row.agencyId === session.agencyId && !isDischarged(row),
    );
    const rules = this.agencyOperatingRules();
    // Yesterday and the dose clock are Central, the same day the closed-app
    // job uses. A UTC date would flag a different shift after 7 p.m.
    const clock = dueItemClock();
    const today = clock.doseDate;
    const serviceDate = clock.serviceDate;
    const now = clock.now;

    // #75 — missing Shift notes.
    let shiftNoteItems: ReturnType<typeof computeShiftNoteDueItems> = [];
    let noShiftsScheduled = false;
    // T558: writers come from assignments only on a house never scheduled.
    let writersFromSchedule = false;
    const canSeeNotes = canSeeShiftNotes(session.roleKey);
    const requiredWriters = this.siteRequiredWriters(session, siteId);
    if (canSeeNotes) {
      const peopleById = new Set(people.map((p) => p.id));
      const notes = this.store.db.shiftNotes
        .filter(
          (note) =>
            !note.deletedAt &&
            peopleById.has(note.individualId) &&
            note.noteDate.slice(0, 10) === serviceDate,
        )
        .map((note) => ({
          individualId: note.individualId,
          staffUserId: note.staffUserId,
          blockId: blockForShiftLabel(note.shift) as ShiftBlockId | null,
          noteDate: note.noteDate,
          hrShiftId: note.hrShiftId ?? null,
        }));
      const nameById = new Map(this.store.db.profiles.map((profile) => [profile.id, profile.fullName]));
      const scheduledShifts = readLocalCoverage(session.agencyId, siteId, serviceDate).map((shift) => ({
        ...shift,
        staffName: shift.staffUserId ? nameById.get(shift.staffUserId) ?? shift.staffName : "Open",
      }));
      // T558: only a house on a schedule reads an empty day as "nobody owes".
      const onSchedule = scheduledShifts.length > 0 || siteHasLocalSchedule(session.agencyId, siteId);
      writersFromSchedule = onSchedule;
      noShiftsScheduled =
        onSchedule &&
        site.staffed24h !== false &&
        people.length > 0 &&
        !serviceDayHasShifts(scheduledShifts, serviceDate);
      shiftNoteItems = computeShiftNoteDueItems({
        serviceDate,
        now,
        graceMinutes: rules.noteGraceMinutes,
        timeZone: clock.timeZone,
        blocks: shiftBlocksForSite(siteFactsFrom(site)),
        staffed24h: site.staffed24h !== false,
        individuals: people.map((p) => ({ id: p.id, name: p.fullName })),
        requiredWriters,
        scheduledShifts: onSchedule ? scheduledShifts : undefined,
        notes,
        aloneTime: this.aloneTimeRows().filter(
          (w) => w.agencyId === session.agencyId,
        ),
      });
    }

    // #76 — unmarked scheduled meds.
    let medItems: ReturnType<typeof computeMedDueItems> = [];
    if (canSeeMeds(session.roleKey)) {
      medItems = computeMedDueItems({
        doseDate: today,
        nowMinutes: clock.nowMinutes,
        windowBeforeMinutes: rules.medWindowBeforeMinutes,
        windowAfterMinutes: rules.medWindowAfterMinutes,
        scheduledDoses: this.siteScheduledDoses(session, people),
        marks: this.medDoseMarkRows().filter(
          (m) => m.agencyId === session.agencyId && m.doseDate.slice(0, 10) === today,
        ),
      });
    }

    const items = buildSiteDueItems(
      shiftNoteItems,
      medItems,
      canSeeControlledCounts(session.roleKey) ? controlledCountDueItems(await this.getControlledCount(siteId)) : [],
    );
    return {
      items,
      shiftNoteCount: shiftNoteItems.length,
      medCount: medItems.length,
      // T558: only a never-scheduled house names its assigned staff; on a
      // schedule the owed notes follow the shifts, so the "no one is on the
      // schedule yet" line must not show there.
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
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    if (!canAccessSite(session, siteId)) {
      throw new Error("Site not found or outside your assigned access.");
    }
    // T533: active people only (a discharged person holds no place here).
    const people = this.store.db.individuals.filter(
      (row) => row.siteId === siteId && row.agencyId === session.agencyId && !isDischarged(row),
    );
    const peopleRefs = people.map((p) => ({ id: p.id, name: p.fullName }));
    const peopleIds = new Set(people.map((p) => p.id));
    // Central dates covering the requested instants, padded a day each way
    // so an overnight shift at either edge still sees its whole window.
    const fromDate = addDaysIso(agencyClock(new Date(fromIso)).today, -1);
    const toDate = addDaysIso(agencyClock(new Date(toIso)).today, 1);
    const dates = accountabilityDates(fromDate, toDate);

    // Published/scheduled shifts for the site across the range, read from
    // the same local coverage buckets the board and due list read.
    const shiftById = new Map<string, AccountabilityShift>();
    for (const date of dates) {
      for (const row of readLocalCoverage(session.agencyId, siteId, date)) {
        // Keep every shift that overlaps the requested range, edges included.
        if (!(row.startsAt < toIso && row.endsAt > fromIso)) continue;
        shiftById.set(row.id, {
          id: row.id,
          staffId: row.staffUserId ? row.staffUserId : null,
          startsAt: row.startsAt,
          endsAt: row.endsAt,
          status: "published",
        });
      }
    }
    const shifts = [...shiftById.values()];
    const ownerNameById = new Map(
      this.store.db.profiles.map((profile) => [profile.id, profile.fullName]),
    );

    const dateSet = new Set(dates);
    const items: AccountabilityDueItem[] = [];

    if (canSeeMeds(session.roleKey)) {
      items.push(
        ...medicationAccountabilityItems({
          scheduledDoses: this.siteScheduledDoses(session, people),
          marks: this.medDoseMarkRows().filter(
            (m) => m.agencyId === session.agencyId && dateSet.has(m.doseDate.slice(0, 10)),
          ),
          dates,
        }),
      );
    }

    if (canSeeShiftNotes(session.roleKey)) {
      const notes = this.store.db.shiftNotes.filter(
        (note) =>
          !note.deletedAt &&
          peopleIds.has(note.individualId) &&
          dateSet.has(note.noteDate.slice(0, 10)),
      );
      items.push(
        ...ispAccountabilityItems({
          people: peopleRefs,
          programs: this.store.db.ispPrograms.filter(
            (program) =>
              program.agencyId === session.agencyId && peopleIds.has(program.individualId),
          ),
          notes,
          dates,
        }),
        ...shiftNoteAccountabilityItems({
          shifts,
          people: peopleRefs,
          notes: notes.map((note) => ({
            individualId: note.individualId,
            staffUserId: note.staffUserId,
            noteDate: note.noteDate,
            shift: note.shift,
            beginTime: note.beginTime,
            endTime: note.endTime,
            hrShiftId: note.hrShiftId ?? null,
          })),
          blocks: shiftBlocksForSite(siteFactsFrom(site)),
        }),
      );
    }

    if (canSeeMenuEntries(session.roleKey)) {
      items.push(
        ...menuAccountabilityItems({
          people: peopleRefs,
          entries: this.menuEntryRows().filter(
            (entry) =>
              !entry.deletedAt &&
              peopleIds.has(entry.individualId) &&
              dateSet.has(entry.entryDate.slice(0, 10)),
          ),
          dates,
        }),
      );
    }

    if (this.checklistOversight(session)) {
      items.push(
        ...checklistAccountabilityItems({
          checklists: this.weeklyChecklists().filter(
            (row) =>
              row.agencyId === session.agencyId &&
              row.siteId === siteId &&
              (row.weekStart ?? row.weekOf).slice(0, 10) >= addDaysIso(fromDate, -7) &&
              (row.weekStart ?? row.weekOf).slice(0, 10) <= toDate,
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
    const session = assertSession(this.store);
    if (!canSeeShiftNotes(session.roleKey)) {
      throw new Error("You do not have access to alone-time windows.");
    }
    accessibleIndividual(this.store, session, individualId);
    return this.aloneTimeRows()
      .filter(
        (w) =>
          w.agencyId === session.agencyId &&
          w.individualId === individualId &&
          !w.deletedAt,
      )
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  async getSiteAloneTime(
    siteId: string,
  ): Promise<import("./types").AloneTimeWindowView[]> {
    const session = assertSession(this.store);
    if (!canSeeShiftNotes(session.roleKey)) {
      throw new Error("You do not have access to alone-time windows.");
    }
    if (!canAccessSite(session, siteId)) {
      throw new Error("Site not found or outside your assigned access.");
    }
    const names = new Map(
      this.store.db.individuals
        // T533: active people only.
        .filter((p) => p.siteId === siteId && p.agencyId === session.agencyId && !isDischarged(p))
        .map((p) => [p.id, p.fullName]),
    );
    return this.aloneTimeRows()
      .filter(
        (w) =>
          w.agencyId === session.agencyId && !w.deletedAt && names.has(w.individualId),
      )
      .map((w) => ({ ...w, individualName: names.get(w.individualId) ?? "" }))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
  }

  async saveAloneTimeWindow(
    input: Parameters<ComplyraApi["saveAloneTimeWindow"]>[0],
  ): Promise<string> {
    const session = assertSession(this.store);
    if (!canEditAloneTime(session.roleKey)) {
      throw new Error("Only a house manager or administrator can set alone time.");
    }
    accessibleIndividual(this.store, session, input.individualId);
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
    const now = new Date().toISOString();
    const rows = this.aloneTimeRows();
    if (input.id) {
      const existing = rows.find(
        (w) => w.id === input.id && w.agencyId === session.agencyId && !w.deletedAt,
      );
      if (!existing) throw new Error("Alone-time window not found.");
      Object.assign(existing, {
        recurrence: input.recurrence,
        weekday: input.recurrence === "weekly" ? input.weekday ?? null : null,
        onDate: input.recurrence === "once" ? input.onDate ?? null : null,
        startTime: input.startTime,
        endTime: input.endTime,
        note: (input.note ?? "").trim(),
        updatedAt: now,
      });
      await persistMeta(this.store);
      return existing.id;
    }
    const row: import("./types").AloneTimeWindow = {
      id: `at-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      individualId: input.individualId,
      recurrence: input.recurrence,
      weekday: input.recurrence === "weekly" ? input.weekday ?? null : null,
      onDate: input.recurrence === "once" ? input.onDate ?? null : null,
      startTime: input.startTime,
      endTime: input.endTime,
      note: (input.note ?? "").trim(),
      createdBy: session.userId,
      createdByName: session.fullName,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
    rows.push(row);
    await persistMeta(this.store);
    return row.id;
  }

  async deleteAloneTimeWindow(id: string): Promise<void> {
    const session = assertSession(this.store);
    if (!canEditAloneTime(session.roleKey)) {
      throw new Error("Only a house manager or administrator can set alone time.");
    }
    const row = this.aloneTimeRows().find(
      (w) => w.id === id && w.agencyId === session.agencyId && !w.deletedAt,
    );
    if (!row) throw new Error("Alone-time window not found.");
    accessibleIndividual(this.store, session, row.individualId);
    row.deletedAt = new Date().toISOString();
    row.updatedAt = row.deletedAt;
    await persistMeta(this.store);
  }

  async setMedDoseTimes(
    input: Parameters<ComplyraApi["setMedDoseTimes"]>[0],
  ): Promise<void> {
    const { session, med } = this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM sets the dose schedule.");
    }
    if (med.kind !== "scheduled") {
      throw new Error("Only scheduled medications carry dose times.");
    }
    const times = [...new Set(input.doseTimes.map((t) => t.trim()))]
      .filter((t) => /^\d{2}:\d{2}$/.test(t))
      .sort();
    this.p6upsertRow(session, med, { doseTimes: times });
    await persistMeta(this.store);
  }

  async getMedDoseMarks(
    individualId: string,
    doseDate: string,
  ): Promise<import("./types").MedDoseMark[]> {
    const session = assertSession(this.store);
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view the medication record.");
    }
    accessibleIndividual(this.store, session, individualId);
    const day = doseDate.slice(0, 10);
    return this.medDoseMarkRows()
      .filter(
        (m) =>
          m.agencyId === session.agencyId &&
          m.individualId === individualId &&
          m.doseDate.slice(0, 10) === day,
      )
      .sort((a, b) => a.doseTime.localeCompare(b.doseTime));
  }

  async getMedDoseMarksInRange(
    individualId: string,
    fromDate: string,
    toDate: string,
  ): Promise<import("./types").MedDoseMark[]> {
    const session = assertSession(this.store);
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view the medication record.");
    }
    accessibleIndividual(this.store, session, individualId);
    const from = fromDate.slice(0, 10);
    const to = toDate.slice(0, 10);
    return this.medDoseMarkRows()
      .filter((m) => {
        const day = m.doseDate.slice(0, 10);
        return (
          m.agencyId === session.agencyId &&
          m.individualId === individualId &&
          day >= from &&
          day <= to
        );
      })
      .sort(
        (a, b) =>
          a.doseDate.localeCompare(b.doseDate) ||
          a.doseTime.localeCompare(b.doseTime),
      );
  }

  /**
   * Medication-administration clearance gate (see ./medClearance): a DSP
   * whose training is not cleared — including a hire with no training
   * record at all — cannot record doses. Keys off the same
   * getStaffTrainingProfile().clearedForInRatio that renders the
   * Training page's NOT CLEARED state. Oversight roles return at once.
   */
  private async assertMedAdministrationCleared(
    session: SessionUser,
  ): Promise<void> {
    if (!roleRequiresMedClearance(session.roleKey)) return;
    const profile = await this.getStaffTrainingProfile(session.userId);
    if (!profile.clearedForInRatio) {
      throw new Error(medAdminClearanceMessage(profile));
    }
  }

  async markMedDose(
    input: Parameters<ComplyraApi["markMedDose"]>[0],
  ): Promise<void> {
    const { session, med } = this.p6medicationOrThrow(input.medicationId);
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
    const day = input.doseDate.slice(0, 10);
    const rules = this.agencyOperatingRules();
    const clock = dueItemClock();
    const early = marRecordingProblem({
      doseDate: day,
      doseTime: input.doseTime,
      now: clock.now,
      windowBeforeMinutes: rules.medWindowBeforeMinutes,
      blockEarly: rules.blockEarlyRecording,
      timeZone: clock.timeZone,
    });
    if (early) throw new Error(early);
    const rows = this.medDoseMarkRows();
    const existing = rows.find(
      (m) =>
        m.agencyId === session.agencyId &&
        m.medicationId === input.medicationId &&
        m.doseDate.slice(0, 10) === day &&
        m.doseTime === input.doseTime,
    );
    const now = new Date().toISOString();
    if (existing) {
      // Wave 7M: a mark attempt that is not based on the stored mark (no
      // base, or a base from a mark that has since changed) is a stale
      // second attempt, not a correction — refuse it gracefully instead of
      // silently overwriting the original giver and time. Only a caller
      // who passes the exact markedAt they saw is correcting deliberately.
      if (!input.baseMarkedAt || input.baseMarkedAt !== existing.markedAt) {
        throw new Error(alreadyMarkedDoseMessage(existing));
      }
      if (!canCorrectDoseMark(session.roleKey, session.userId, existing)) {
        throw new Error("You can correct only MAR entries you recorded. Ask your house manager or nurse.");
      }
      // T616: a recorded dose is final; a correction says why.
      if (!(input.correctionReason ?? "").trim()) {
        throw new Error(MAR_CORRECTION_REASON_MESSAGE);
      }
    }
    // A first mark recorded after the dose window ended is stamped Late
    // and must carry a brief reason; corrections keep the original stamp
    // (a fresh reason on a correction updates it).
    const isLate = !existing && marLateRecording({
      doseDate: day,
      doseTime: input.doseTime,
      now: clock.now,
      windowAfterMinutes: rules.medWindowAfterMinutes,
      timeZone: clock.timeZone,
    });
    const lateReason = (input.lateReason ?? "").trim();
    if (isLate && !lateReason) {
      throw new Error("This dose is past its recording window. Add a brief reason for the late entry.");
    }
    const late = !existing && recordingCostsAPoint({
      doseDate: day,
      doseTime: input.doseTime,
      now: new Date(),
      windowAfterMinutes: rules.medWindowAfterMinutes,
      lateAfterHours: rules.lateRecordingAfterHours,
    });
    if (existing) {
      this.medDoseMarkHistoryRows().push({
        ...existing,
        replacedBy: session.userId,
        replacedAt: now,
        correctionReason: (input.correctionReason ?? "").trim(),
      });
      existing.status = input.status;
      existing.correctionReason = (input.correctionReason ?? "").trim();
      existing.markedBy = session.userId;
      existing.markedByName = session.fullName;
      existing.markedAt = now;
      if (lateReason) {
        existing.late = true;
        existing.lateReason = lateReason;
      }
    } else {
      rows.push({
        id: `mm-${crypto.randomUUID().slice(0, 8)}`,
        agencyId: session.agencyId,
        individualId: med.individualId,
        medicationId: input.medicationId,
        doseDate: day,
        doseTime: input.doseTime,
        status: input.status,
        markedBy: session.userId,
        markedByName: session.fullName,
        markedAt: now,
        late: isLate,
        lateReason: isLate ? lateReason : null,
      });
    }
    if (late) {
      this.recordLateness({
        userId: session.userId,
        kind: "late_recording",
        sourceKey: `med.late_recording:${med.id}:${day}:${input.doseTime}`,
        type: "med.late_recording",
        title: "Late medication recording",
        body: `The ${input.doseTime} dose was recorded late.`,
        deepLink: "/meds",
      });
    }
    await persistMeta(this.store);
  }

  // ─────────── Medication orders + reconciliation ───────────

  private medOrderRows(): MedicationOrder[] {
    const db = this.store.db as LocalDatabase & {
      medicationOrders?: MedicationOrder[];
    };
    if (!db.medicationOrders) db.medicationOrders = [];
    // T94: rows saved by an older build lack the override / discard fields.
    for (const row of db.medicationOrders) {
      const fields = row as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(EMPTY_ORDER_SAFETY_FIELDS)) {
        if (fields[key] === undefined) fields[key] = Array.isArray(value) ? [] : value;
      }
    }
    return db.medicationOrders;
  }

  private reconciliationRows(): MedicationReconciliation[] {
    const db = this.store.db as LocalDatabase & {
      medicationReconciliations?: MedicationReconciliation[];
    };
    if (!db.medicationReconciliations) db.medicationReconciliations = [];
    return db.medicationReconciliations;
  }

  private reconciliationItemRows(): MedicationReconciliationItem[] {
    const db = this.store.db as LocalDatabase & {
      medicationReconciliationItems?: MedicationReconciliationItem[];
    };
    if (!db.medicationReconciliationItems) db.medicationReconciliationItems = [];
    return db.medicationReconciliationItems;
  }

  private individualNameFor(individualId: string): string {
    return (
      this.store.db.individuals.find((row) => row.id === individualId)?.fullName ??
      ""
    );
  }

  private siteNameForIndividual(individualId: string): string {
    const person = this.store.db.individuals.find((row) => row.id === individualId);
    if (!person) return "";
    return this.store.db.sites.find((site) => site.id === person.siteId)?.name ?? "";
  }

  private medOrderView(order: MedicationOrder, today = todayIso(), leadDays?: number): MedicationOrderView {
    return {
      ...order,
      expiry: orderExpiry(order, today, leadDays),
      daysUntilReview: daysUntilReview(order, today),
      individualName: this.individualNameFor(order.individualId),
      siteName: this.siteNameForIndividual(order.individualId),
    };
  }

  /**
   * The MAR medication list for an Individual: every medication row except
   * those fed by a discontinued order. Legacy / seed medications (no source
   * order) always appear; order-fed medications appear only while their order
   * is active, so the list derives from the active orders.
   */
  private marMedicationsFor(individualId: string, agencyId: string): Medication[] {
    const orders = this.medOrderRows();
    return this.store.db.medications.filter(
      (med) =>
        med.agencyId === agencyId &&
        med.individualId === individualId &&
        medicationStaysOnMar(med, orders),
    );
  }

  private medOrderOrThrow(orderId: string) {
    const session = assertSession(this.store);
    const order = this.medOrderRows().find(
      (row) => row.id === orderId && row.agencyId === session.agencyId,
    );
    if (!order) throw new Error("Medication order not found.");
    accessibleIndividual(this.store, session, order.individualId);
    return { session, order };
  }

  private reconciliationOrThrow(reconciliationId: string) {
    const session = assertSession(this.store);
    const recon = this.reconciliationRows().find(
      (row) => row.id === reconciliationId && row.agencyId === session.agencyId,
    );
    if (!recon) throw new Error("Reconciliation not found.");
    accessibleIndividual(this.store, session, recon.individualId);
    return { session, recon };
  }

  private reconciliationView(
    recon: MedicationReconciliation,
  ): MedicationReconciliationView {
    return {
      ...recon,
      items: this.reconciliationItemRows()
        .filter((row) => row.reconciliationId === recon.id)
        .map((row) => ({ ...row }))
        .sort((a, b) => a.medicationLabel.localeCompare(b.medicationLabel)),
      individualName: this.individualNameFor(recon.individualId),
    };
  }

  private pushReconciliationItem(
    reconciliationId: string,
    agencyId: string,
    item: ReconciliationItemInput,
    now: string,
  ): void {
    this.reconciliationItemRows().push({
      id: `mri-${crypto.randomUUID().slice(0, 8)}`,
      agencyId,
      reconciliationId,
      orderId: item.orderId ?? null,
      medicationId: item.medicationId ?? null,
      medicationLabel: item.medicationLabel,
      decision: item.decision,
      discrepancy: Boolean(item.discrepancy),
      note: item.note ?? "",
      createdAt: now,
      updatedAt: now,
    });
  }

  async listMedicationOrders(individualId: string): Promise<MedicationOrder[]> {
    const session = assertSession(this.store);
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication orders.");
    }
    accessibleIndividual(this.store, session, individualId);
    return this.medOrderRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId && row.individualId === individualId,
      )
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map((row) => ({ ...row }));
  }

  async hasActiveMedicationOrder(): Promise<boolean> {
    const session = assertSession(this.store);
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication orders.");
    }
    return this.medOrderRows().some(
      (row) => row.agencyId === session.agencyId && row.status === "active",
    );
  }

  async listMedicationOrderWorklist(): Promise<MedicationOrderView[]> {
    const session = assertSession(this.store);
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication orders.");
    }
    const today = todayIso();
    const thresholds = this.rulesForAgency(session.agencyId).orderReminderDays;
    const accessibleIds = new Set(
      this.store.db.individuals
        .filter(
          (person) =>
            person.agencyId === session.agencyId &&
            // T533: a discharged person's orders leave the worklist.
            !isDischarged(person) &&
            canReadIndividual(
              session,
              person,
              this.store.db.assignments,
              this.store.db.individuals,
            ),
        )
        .map((person) => person.id),
    );
    const views = this.medOrderRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          (row.status === "draft" || row.status === "active") &&
          accessibleIds.has(row.individualId),
      )
      .map((row) => this.medOrderView(row, today, Math.max(-1, ...thresholds)));
    for (const view of views) this.queueMedicationOrderReminders(view, today, thresholds);
    await persistMeta(this.store);
    return views.sort(
      (a, b) =>
        compareOrderExpiry(a, b) || a.individualName.localeCompare(b.individualName),
    );
  }

  async createMedicationOrder(
    input: CreateMedicationOrderInput,
  ): Promise<MedicationOrder> {
    const session = assertSession(this.store);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can add a medication order.");
    }
    const person = accessibleIndividual(this.store, session, input.individualId);
    const draft = validateOrderInput(input);
    const scriptFile = input.prescriptionFile ?? null;
    if (scriptFile) assertPrescriptionUpload(scriptFile);
    // T94 entry gate: a medication matching an active chart allergy is not
    // saved until the person entering it has seen the warning.
    const conflicts = findAllergyConflicts(draft.medicationName, person.profile?.allergies);
    if (conflicts.length > 0 && !input.allergyWarningAcknowledged) {
      throw new AllergyConflictError("entry", conflicts);
    }
    const now = new Date().toISOString();
    ensurePlanCollections(this.store);
    const prescriptionFileId = scriptFile
      ? await saveChartFile(this.store, {
          agencyId: session.agencyId,
          individualId: input.individualId,
          kind: "prescription",
          file: scriptFile,
          uploadedBy: session.userId,
        })
      : null;
    const order: MedicationOrder = {
      id: `mo-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      individualId: input.individualId,
      medicationName: draft.medicationName,
      dose: draft.dose,
      route: draft.route,
      schedule: draft.schedule,
      scheduleTimes: draft.scheduleTimes,
      isPrn: draft.isPrn,
      startDate: draft.startDate,
      endReviewDate: draft.endReviewDate,
      prescriberName: draft.prescriberName,
      reason: draft.reason,
      status: "draft",
      medicationId: null,
      createdBy: session.userId,
      createdByName: session.fullName,
      activatedBy: null,
      activatedByName: "",
      activatedAt: null,
      discontinuedBy: null,
      discontinuedByName: "",
      discontinuedAt: null,
      discontinueReason: "",
      ...EMPTY_ORDER_SAFETY_FIELDS,
      prescriptionFileId,
      createdAt: now,
      updatedAt: now,
    };
    this.medOrderRows().push(order);
    if (scriptFile) {
      log(
        this.store,
        session,
        "medication.prescription_uploaded",
        `${session.fullName} uploaded the prescription (script) for ${draft.medicationName}: ${scriptFile.name}`,
        "medication_order",
        order.id,
      );
    }
    log(
      this.store,
      session,
      "medication.order_created",
      `${session.fullName} drafted an order for ${draft.medicationName}`,
      "medication_order",
      order.id,
    );
    if (conflicts.length > 0) {
      log(
        this.store,
        session,
        "medication.order_allergy_warning",
        allergyWarningLogDetail(session.fullName, draft.medicationName, conflicts),
        "medication_order",
        order.id,
      );
    }
    await persistMeta(this.store);
    return { ...order };
  }

  async updateMedicationOrder(
    orderId: string,
    patch: UpdateMedicationOrderInput,
  ): Promise<MedicationOrder> {
    const { session, order } = this.medOrderOrThrow(orderId);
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
    const person = accessibleIndividual(this.store, session, order.individualId);
    const conflicts = findAllergyConflicts(draft.medicationName, person.profile?.allergies);
    if (conflicts.length > 0 && !patch.allergyWarningAcknowledged) {
      throw new AllergyConflictError("entry", conflicts);
    }
    Object.assign(order, draft, { updatedAt: new Date().toISOString() });
    if (conflicts.length > 0) {
      log(
        this.store,
        session,
        "medication.order_allergy_warning",
        allergyWarningLogDetail(session.fullName, draft.medicationName, conflicts),
        "medication_order",
        order.id,
      );
    }
    await persistMeta(this.store);
    return { ...order };
  }

  async activateMedicationOrder(
    orderId: string,
    input?: { initialCount?: number; allergyOverrideReason?: string },
  ): Promise<MedicationOrder> {
    const { session, order } = this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can activate a medication order.");
    }
    if (order.status !== "draft") {
      throw new Error("Only a draft order can be activated.");
    }
    // D61: no script, no activation (before any MAR write).
    if (!order.prescriptionFileId) {
      throw new Error(missingScriptMessage(order.medicationName));
    }
    // T94 activation gate: re-read the chart's allergies NOW (an allergy
    // recorded after the draft was written still counts) and refuse a
    // matching order unless an override reason is recorded. Runs before
    // any MAR write, so a refused activation leaves nothing behind.
    const person = accessibleIndividual(this.store, session, order.individualId);
    const conflicts = findAllergyConflicts(order.medicationName, person.profile?.allergies);
    const overrideReason = (input?.allergyOverrideReason ?? "").trim();
    if (conflicts.length > 0 && !overrideReason) {
      throw new AllergyConflictError("activation", conflicts);
    }
    const fields = projectOrderToMedication(order);
    const now = new Date().toISOString();
    let medicationId = order.medicationId;
    const existing = medicationId
      ? this.store.db.medications.find((row) => row.id === medicationId)
      : undefined;
    // First count at setup: a medication with no count on file cannot go
    // live at an invented zero — the activator records the pills on hand,
    // which becomes the first delivery/count record (the existing path,
    // not a bypass).
    const hasCount = existing
      ? this.store.db.medicationDeliveries.some(
          (delivery) => delivery.medicationId === existing.id,
        ) || existing.lastDeliveryOn !== null
      : false;
    const initialCount = input?.initialCount;
    if (initialCount !== undefined) {
      if (!Number.isFinite(initialCount) || initialCount < 0) {
        throw new Error("Enter the initial count (pills on hand).");
      }
    } else if (!hasCount) {
      throw new Error("Record the initial count (pills on hand) to activate this medication.");
    }
    if (existing) {
      existing.name = fields.name;
      existing.strength = fields.strength;
      existing.kind = fields.kind;
      existing.pillsPerDay = fields.pillsPerDay;
      existing.sourceOrderId = order.id;
      existing.prescriptionFileId = order.prescriptionFileId ?? null;
      // Hosted twin: the medication_orders_sync_directions trigger.
      existing.route = order.route;
      existing.directions = order.schedule;
    } else {
      medicationId = `med-${crypto.randomUUID().slice(0, 8)}`;
      this.store.db.medications.push({
        id: medicationId,
        agencyId: session.agencyId,
        individualId: order.individualId,
        name: fields.name,
        strength: fields.strength,
        kind: fields.kind,
        controlled: false,
        pillsPerDay: fields.pillsPerDay,
        remainingPills: 0,
        lastDeliveryOn: null,
        lastCountdownOn: null,
        sourceOrderId: order.id,
        prescriptionFileId: order.prescriptionFileId ?? null,
        route: order.route,
        directions: order.schedule,
      });
    }
    // Project the order's dose times onto the MAR schedule (med_inventory).
    // T490 / D66: the schedule starts on the ORDER'S START DATE (earliest
    // dose time that day, agency clock) — a dose due today is recordable
    // today and a back-dated start surfaces the doses in between (the
    // hosted twin is the database trigger on the draft -> active flip).
    if (medicationId) {
      const doseTimes = fields.kind === "scheduled" ? fields.doseTimes : [];
      const first = firstDueDose({ doseTimes, now: new Date(now), startDate: order.startDate });
      this.p6upsertRow(
        { agencyId: session.agencyId },
        { id: medicationId, individualId: order.individualId },
        {
          doseTimes,
          firstDoseDate: first?.date ?? null,
          firstDoseTime: first?.time ?? null,
        },
      );
    }
    if (medicationId && initialCount !== undefined) {
      const med = this.store.db.medications.find((row) => row.id === medicationId)!;
      const countedOn = todayIso();
      med.remainingPills = initialCount;
      clearCountUnknown(med);
      med.lastDeliveryOn = countedOn;
      med.lastCountdownOn = countedOn;
      this.store.db.medicationDeliveries.push({
        id: crypto.randomUUID(),
        medicationId: med.id,
        countedOn,
        countedAt: now,
        remainingPills: initialCount,
        pillsPerDay: med.pillsPerDay,
        recordedBy: session.userId,
        expectedPills: null,
        varianceReason: null,
      });
      log(
        this.store,
        session,
        "medication.delivery",
        `${session.fullName} counted ${med.name} at ${initialCount} pills`,
        "medication",
        med.id,
      );
    }
    order.status = "active";
    order.medicationId = medicationId;
    order.activatedBy = session.userId;
    order.activatedByName = session.fullName;
    order.activatedAt = now;
    order.updatedAt = now;
    if (conflicts.length > 0) {
      order.allergyOverrideReason = overrideReason;
      order.allergyOverrideBy = session.userId;
      order.allergyOverrideByName = session.fullName;
      order.allergyOverrideAt = now;
      order.allergyOverrideAllergens = conflictAllergens(conflicts);
      log(
        this.store,
        session,
        "medication.order_allergy_override",
        allergyOverrideLogDetail(session.fullName, order.medicationName, conflicts, overrideReason),
        "medication_order",
        order.id,
      );
    }
    log(
      this.store,
      session,
      "medication.order_activated",
      `${session.fullName} activated the order for ${order.medicationName}`,
      "medication_order",
      order.id,
    );
    await persistMeta(this.store);
    return { ...order };
  }

  async discardMedicationOrder(orderId: string, reason?: string): Promise<MedicationOrder> {
    const { session, order } = this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can discard a medication order.");
    }
    if (order.status !== "draft") {
      throw new Error("Only a draft order can be discarded. Discontinue an active order instead.");
    }
    const trimmed = (reason ?? "").trim();
    const now = new Date().toISOString();
    order.status = "discarded";
    order.discardedBy = session.userId;
    order.discardedByName = session.fullName;
    order.discardedAt = now;
    order.discardReason = trimmed;
    order.updatedAt = now;
    log(
      this.store,
      session,
      "medication.order_discarded",
      `${session.fullName} discarded the draft order for ${order.medicationName}${
        trimmed ? `: ${trimmed}` : ""
      }`,
      "medication_order",
      order.id,
    );
    await persistMeta(this.store);
    return { ...order };
  }

  async discontinueMedicationOrder(
    orderId: string,
    reason: string,
  ): Promise<MedicationOrder> {
    const { session, order } = this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can discontinue a medication order.");
    }
    if (order.status !== "active") {
      throw new Error("Only an active order can be discontinued.");
    }
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Enter a reason for discontinuing the order.");
    const now = new Date().toISOString();
    order.status = "discontinued";
    order.discontinuedBy = session.userId;
    order.discontinuedByName = session.fullName;
    order.discontinuedAt = now;
    order.discontinueReason = trimmed;
    order.updatedAt = now;
    // Clear the fed medication's MAR dose schedule so the dose leaves the MAR.
    if (order.medicationId) {
      const inv = this.p6rows().find((row) => row.medicationId === order.medicationId);
      if (inv) {
        inv.doseTimes = [];
        inv.updatedAt = now;
      }
    }
    await persistMeta(this.store);
    return { ...order };
  }

  async attachMedicationOrderScript(orderId: string, file: File): Promise<MedicationOrder> {
    const { session, order } = this.medOrderOrThrow(orderId);
    if (!canManageMedicationOrders(session.roleKey)) {
      throw new Error("Only an RN can upload a medication order's script.");
    }
    if (order.status !== "draft" && order.status !== "active") {
      throw new Error("A script can only be attached to a draft or active order.");
    }
    accessibleIndividual(this.store, session, order.individualId);
    assertPrescriptionUpload(file);
    ensurePlanCollections(this.store);
    const replacing = Boolean(order.prescriptionFileId);
    const fileId = await saveChartFile(this.store, {
      agencyId: session.agencyId,
      individualId: order.individualId,
      kind: "prescription",
      file,
      uploadedBy: session.userId,
    });
    order.prescriptionFileId = fileId;
    order.updatedAt = new Date().toISOString();
    // Hosted twin: the medication_orders_d61_sync_script trigger.
    if (order.status === "active" && order.medicationId) {
      const med = this.store.db.medications.find((row) => row.id === order.medicationId);
      if (med) med.prescriptionFileId = fileId;
    }
    log(
      this.store,
      session,
      replacing ? "medication.prescription_replaced" : "medication.prescription_uploaded",
      `${session.fullName} ${replacing ? "replaced" : "uploaded"} the prescription (script) for ${order.medicationName}: ${file.name}`,
      "medication_order",
      order.id,
    );
    await persistMeta(this.store);
    return { ...order };
  }

  async listReconciliations(
    individualId: string,
  ): Promise<MedicationReconciliationView[]> {
    const session = assertSession(this.store);
    if (!canViewMedicationOrders(session.roleKey)) {
      throw new Error("You cannot view medication reconciliations.");
    }
    accessibleIndividual(this.store, session, individualId);
    return this.reconciliationRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId && row.individualId === individualId,
      )
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
      .map((row) => this.reconciliationView(row));
  }

  async startReconciliation(input: {
    individualId: string;
    trigger: ReconciliationTrigger;
  }): Promise<MedicationReconciliationView> {
    const session = assertSession(this.store);
    if (!canStartReconciliation(session.roleKey)) {
      throw new Error("Only a nurse, Program Manager, or house manager starts a reconciliation.");
    }
    accessibleIndividual(this.store, session, input.individualId);
    if (!isReconciliationTrigger(input.trigger)) {
      throw new Error("Choose a valid reconciliation trigger.");
    }
    const now = new Date().toISOString();
    const recon: MedicationReconciliation = {
      id: `mr-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      individualId: input.individualId,
      trigger: input.trigger,
      status: "in_progress",
      startedBy: session.userId,
      startedByName: session.fullName,
      startedAt: now,
      signedOffBy: null,
      signedOffByName: "",
      signedOffAt: null,
      signOffNote: "",
      createdAt: now,
      updatedAt: now,
    };
    this.reconciliationRows().push(recon);
    const activeOrders = this.medOrderRows().filter(
      (row) =>
        row.agencyId === session.agencyId &&
        row.individualId === input.individualId &&
        row.status === "active",
    );
    const suggested = buildReconciliationChecklist({
      activeOrders,
      marMedications: this.marMedicationsFor(input.individualId, session.agencyId),
    });
    for (const item of suggested) {
      this.pushReconciliationItem(recon.id, session.agencyId, item, now);
    }
    await persistMeta(this.store);
    return this.reconciliationView(recon);
  }

  async saveReconciliationItems(
    reconciliationId: string,
    items: ReconciliationItemInput[],
  ): Promise<MedicationReconciliationView> {
    const { session, recon } = this.reconciliationOrThrow(reconciliationId);
    if (!canStartReconciliation(session.roleKey)) {
      throw new Error("Only a nurse, Program Manager, or house manager edits a reconciliation.");
    }
    if (recon.status !== "in_progress") {
      throw new Error("This reconciliation is already signed off.");
    }
    const validated = validateReconciliationItems(items);
    const now = new Date().toISOString();
    const rows = this.reconciliationItemRows();
    for (let i = rows.length - 1; i >= 0; i--) {
      if (rows[i].reconciliationId === recon.id) rows.splice(i, 1);
    }
    for (const item of validated) {
      this.pushReconciliationItem(recon.id, session.agencyId, item, now);
    }
    recon.updatedAt = now;
    await persistMeta(this.store);
    return this.reconciliationView(recon);
  }

  async signOffReconciliation(
    reconciliationId: string,
    input: { note: string; signatureName?: string },
  ): Promise<MedicationReconciliationView> {
    const { session, recon } = this.reconciliationOrThrow(reconciliationId);
    if (!canSignReconciliation(session.roleKey)) {
      throw new Error("A nurse or Program Manager signs off a reconciliation.");
    }
    if (recon.status !== "in_progress") {
      throw new Error("This reconciliation is already signed off.");
    }
    const items = this.reconciliationItemRows().filter(
      (row) => row.reconciliationId === recon.id,
    );
    if (items.length === 0) {
      throw new Error("Record the medication decisions before signing off.");
    }
    const trimmed = input.note.trim();
    if (!trimmed) throw new Error("Add a sign-off note.");
    const now = new Date().toISOString();
    recon.status = "completed";
    recon.signedOffBy = session.userId;
    recon.signedOffByName = input.signatureName?.trim() || session.fullName;
    recon.signedOffAt = now;
    recon.signOffNote = trimmed;
    recon.updatedAt = now;
    await persistMeta(this.store);
    return this.reconciliationView(recon);
  }

  async updateObligation(
    obligationId: string,
    patch: Parameters<ComplyraApi["updateObligation"]>[1],
  ) {
    const session = assertSession(this.store);
    const item = this.store.db.obligations.find((row) => row.id === obligationId);
    if (!item) throw new Error("Item not found.");
    accessibleIndividual(this.store, session, item.individualId);
    const turningOnDelegation = item.kind === "delegation" && patch.enabled === true;
    const turningOffDelegation = item.kind === "delegation" && patch.enabled === false;
    if (turningOffDelegation) {
      throw new Error(
        "Upload a discontinuation order before turning a delegation off.",
      );
    }
    if (turningOnDelegation) {
      if (!canToggleDelegation(session.roleKey, session.role, hasPermission(session, "requirements.approve"))) {
        throw new Error("Only a PM or nurse can turn a delegation on.");
      }
    } else if (!canEditExtraction(session.roleKey, hasPermission(session, "requirements.approve"))) {
      throw new Error("Only a PM can edit extracted items.");
    }
    Object.assign(item, patch);
    if (turningOnDelegation) {
      // PM can create/turn on the form. The delegating RN still signs first.
      Object.assign(item, blankRnFields);
    }
    if (item.enabled && item.mode === "required") {
      item.proposed = false;
      syncObligationRoster(this.store, item);
    }
    await persistMeta(this.store);
  }

  async addProtocol(individualId: string, title: string, detail = "") {
    const session = assertSession(this.store);
    if (!canEditExtraction(session.roleKey, hasPermission(session, "requirements.approve"))) {
      throw new Error("Only a PM can add a protocol.");
    }
    if (!title.trim()) throw new Error("Name the protocol.");
    const person = this.store.db.individuals.find((p) => p.id === individualId);
    if (!person) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, person.id);
    const item: ObligationItem = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId,
      kind: "protocol",
      mode: "required",
      title: title.trim(),
      detail: detail.trim() || "Staff acknowledge this protocol.",
      sourcePage: null,
      documentVersionId: null,
      enabled: true,
      frequency: "On protocol update",
      shiftPeriods: [],
      expiresOn: null,
      createdFrom: "manual",
      inventoryState: "present",
      proposed: false,
      ...blankRnFields,
    };
    this.store.db.obligations.push(item);
    syncObligationRoster(this.store, item);
    await persistMeta(this.store);
  }

  async promoteToShiftTask(obligationId: string, shiftPeriods: string[]) {
    const session = assertSession(this.store);
    if (!canEditExtraction(session.roleKey, hasPermission(session, "requirements.approve"))) {
      throw new Error("Only a PM can add a daily shift requirement.");
    }
    const item = this.store.db.obligations.find((row) => row.id === obligationId);
    if (!item) throw new Error("Item not found.");
    accessibleIndividual(this.store, session, item.individualId);
    item.kind = "shift_task";
    item.mode = "required";
    item.enabled = true;
    item.proposed = false;
    item.frequency = "Daily";
    item.shiftPeriods = shiftPeriods.map((part) => part.trim()).filter(Boolean);
    syncObligationRoster(this.store, item);
    await persistMeta(this.store);
  }

  async markObligationOpened(signatureId: string) {
    const session = assertSession(this.store);
    const row = this.store.db.obligationSignatures.find((r) => r.id === signatureId);
    if (!row) throw new Error("Signature row not found.");
    if (row.userId !== session.userId && !isPrivileged(session.role)) {
      throw new Error("You can only open your assigned documents.");
    }
    if (!row.openedAt) row.openedAt = new Date().toISOString();
    await persistMeta(this.store);
  }

  async signObligation(
    signatureId: string,
    signatureName: string,
    signatureMark: string,
  ) {
    const session = assertSession(this.store);
    assertCan(session, "acknowledgments.sign_own");
    const row = this.store.db.obligationSignatures.find((r) => r.id === signatureId);
    if (!row) throw new Error("Signature row not found.");
    if (row.userId !== session.userId) {
      throw new Error("Staff must sign their own row.");
    }
    const item = this.store.db.obligations.find((r) => r.id === row.obligationId);
    const rules = this.agencyOperatingRules();
    if (!item || !isObligationActive(item, undefined, { delegationsExpire: rules.delegationsExpire })) {
      throw new Error("This document is not open for signature.");
    }
    if (!staffCanSignDelegation(item)) {
      throw new Error(
        "The delegating RN must sign this form before staff can sign.",
      );
    }
    if (!row.openedAt) {
      throw new Error("Open and review the document before signing.");
    }
    if (row.signedAt) throw new Error("Already signed.");
    if (!signatureName.trim() || !signatureMark) {
      throw new Error("Type your legal name and add a signature mark.");
    }
    row.signatureName = signatureName.trim();
    row.signatureMark = signatureMark;
    row.signedAt = new Date().toISOString();
    log(
      this.store,
      session,
      "obligation.signed",
      `${session.fullName} signed ${item.title}`,
      "obligation_signature",
      row.id,
    );
    // T742: the same plan has a signature sheet; one signature files on both.
    if (item.kind === "pcsp") {
      const sheet = this.store.db.packets.find(
        (p) => p.documentVersionId === item.documentVersionId && p.status === "open",
      );
      const onSheet = this.store.db.rows.find((r) => r.packetId === sheet?.id && r.userId === session.userId && !r.signedAt);
      if (sheet && onSheet) {
        Object.assign(onSheet, {
          openedAt: onSheet.openedAt ?? row.openedAt,
          signatureName: row.signatureName,
          signatureMark: row.signatureMark,
          signedAt: row.signedAt,
        });
        log(this.store, session, "acknowledgment.signed",
          `${session.fullName} signed ${sheet.whatAcknowledging} from the chart`, "acknowledgment_row", onSheet.id);
      }
    }
    await persistMeta(this.store);
  }

  async signDelegationRn(
    obligationId: string,
    signatureName: string,
    signatureMark: string,
  ) {
    const session = assertSession(this.store);
    if (!canSignAsDelegatingRn(session.roleKey, session.role)) {
      throw new Error("Only the delegating RN can sign this first.");
    }
    const item = this.store.db.obligations.find((row) => row.id === obligationId);
    if (!item || item.kind !== "delegation" || !item.enabled) {
      throw new Error("Turn the delegation on before the RN signs.");
    }
    accessibleIndividual(this.store, session, item.individualId);
    if (item.rnSignedAt) throw new Error("Delegating RN already signed.");
    if (!signatureName.trim() || !signatureMark) {
      throw new Error("Type your legal name and add a signature mark.");
    }
    item.delegatingRnUserId = session.userId;
    item.rnSignedAt = new Date().toISOString();
    item.rnSignatureName = signatureName.trim();
    item.rnSignatureMark = signatureMark;
    if (item.delegationForm) {
      item.delegationForm.delegatingRn.signatureName = signatureName.trim();
      item.delegationForm.delegatingRn.dateSigned = new Date()
        .toISOString()
        .slice(0, 10);
      if (!item.delegationForm.delegatingRn.name.trim()) {
        item.delegationForm.delegatingRn.name = signatureName.trim();
      }
    }
    log(
      this.store,
      session,
      "delegation.rn_signed",
      `${session.fullName} signed as delegating RN on ${item.title}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
  }

  async uploadRenewalEvidence(input: {
    renewalId: string;
    evidenceKind: ClinicalEvidenceKind;
    documentTitle: string;
    uploadedOn?: string;
    file?: File;
    mode?: RenewalUploadMode;
  }) {
    const session = assertSession(this.store);
    if (!canUploadRenewal(session.roleKey)) {
      throw new Error("RN, PM, or House Manager can upload renewal evidence.");
    }
    const renewal = this.store.db.clinicalRenewals.find((row) => row.id === input.renewalId);
    if (!renewal) throw new Error("Renewal not found.");
    accessibleIndividual(this.store, session, renewal.individualId);
    const title =
      input.documentTitle.trim() ||
      input.file?.name ||
      "Clinical evidence";
    const renewing = input.mode === "renewal";
    // Validate every input BEFORE anything is stored (hosted parity): a
    // rejected renewal leaves no stored file and no chart record.
    const uploadedOn = validateRenewalUpload(
      { mode: input.mode, uploadedOn: input.uploadedOn ?? new Date().toISOString() },
      todayIso(),
    );
    let fileId = renewal.fileId;
    if (input.file) {
      fileId = await saveChartFile(this.store, {
        agencyId: session.agencyId,
        individualId: renewal.individualId,
        kind: "renewal",
        file: input.file,
        uploadedBy: session.userId,
        renewalId: renewal.id,
        evidenceKind: input.evidenceKind,
        title,
        uploadedOn: todayIso(),
      });
    }
    // Evidence (the default) never touches the requirement's dates — an
    // upload is not an exam. Only the explicit renewal flow resets them.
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
    this.store.db.clinicalRenewals = this.store.db.clinicalRenewals.map((row) =>
      row.id === renewal.id ? next : row,
    );
    // Wave 4E: the previous file STAYS on the renewal — every attached
    // file is listed on the card and removed one by one. (Before, a
    // replacement quietly discarded it, stranding anything it pointed
    // at with no surface able to reach it.)
    log(
      this.store,
      session,
      renewing ? "renewal.renewed" : "renewal.evidence_uploaded",
      renewing
        ? `${session.fullName} renewed ${renewal.title} (completed ${uploadedOn}) with ${title}`
        : `${session.fullName} uploaded ${title} for ${renewal.title}`,
      "clinical_renewal",
      renewal.id,
    );
    await persistMeta(this.store);
  }

  async removeRenewalFile(renewalId: string, fileId?: string) {
    const session = assertSession(this.store);
    const renewal = this.store.db.clinicalRenewals.find((row) => row.id === renewalId);
    if (!renewal) throw new Error("Renewal not found.");
    accessibleIndividual(this.store, session, renewal.individualId);
    // Wave 4E: removal is per-file. Without a fileId the target is the
    // file the renewal currently points at (the pre-list behaviour).
    const targetId = fileId ?? renewal.fileId;
    if (!targetId) throw new Error("There is no uploaded file on this item to remove.");
    const attached = (this.store.db.chartFiles ?? []).filter(
      (row) => row.renewalId === renewal.id,
    );
    // Association gate (PR #262 re-review): the target must BE this
    // renewal's file — either its legacy current pointer or a row linked
    // to this renewal — checked before any role, storage, or delete work.
    // An id that merely exists (another renewal's, another individual's,
    // another site's file) is refused here, exactly as the hosted path
    // refuses it.
    if (
      renewal.fileId !== targetId &&
      !attached.some((row) => row.id === targetId)
    ) {
      throw new Error("That file is not attached to this item.");
    }
    const file = this.store.db.chartFiles.find((row) => row.id === targetId);
    if (
      !canRemoveRenewalFile(session.roleKey, {
        userId: session.userId,
        uploadedBy: file?.uploadedBy ?? null,
      })
    ) {
      throw new Error("Only an administrator, PM, RN, House Manager, or the person who uploaded the file can remove it.");
    }
    const remaining = attached
      .filter((row) => row.id !== targetId)
      .map((row) => ({
        id: row.id,
        title: chartFileDisplayTitle(row),
        evidenceKind: (row.evidenceKind as ClinicalEvidenceKind | null) ?? null,
      }));
    const next = applyRenewalFileRemovalFromList(renewal, targetId, remaining);
    this.store.db.clinicalRenewals = this.store.db.clinicalRenewals.map((row) =>
      row.id === renewal.id ? next : row,
    );
    // The file itself goes too — unless another chart row still points at it.
    if (file) discardUnreferencedChartFile(this.store, file.id);
    log(
      this.store,
      session,
      "renewal.file_removed",
      `${session.fullName} removed ${file?.name ?? renewal.lastDocumentTitle ?? "the uploaded file"} from ${renewal.title}`,
      "clinical_renewal",
      renewal.id,
    );
    await persistMeta(this.store);
  }

  async discontinueDelegation(input: {
    obligationId: string;
    title: string;
    file: File;
  }) {
    const session = assertSession(this.store);
    const item = this.store.db.obligations.find((row) => row.id === input.obligationId);
    if (!item || item.kind !== "delegation") {
      throw new Error("Delegation not found.");
    }
    if (
      !canToggleDelegation(
        session.roleKey,
        session.role,
        hasPermission(session, "requirements.approve"),
      )
    ) {
      throw new Error("Only a PM or nurse can discontinue a delegation.");
    }
    if (!input.file) {
      throw new Error("Upload the discontinuation order first.");
    }
    const title = input.title.trim() || input.file.name;
    const fileId = await saveChartFile(this.store, {
      agencyId: session.agencyId,
      individualId: item.individualId,
      kind: "discontinue",
      file: input.file,
    });
    item.enabled = false;
    item.discontinuedAt = new Date().toISOString();
    item.discontinueFileId = fileId;
    item.discontinueTitle = title;
    log(
      this.store,
      session,
      "delegation.discontinued",
      `${session.fullName} discontinued ${item.title} · ${title}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
  }

  async getChartFile(input: {
    type: "renewal" | "discontinue" | "training" | "version" | "consultation" | "prescription";
    id: string;
  }) {
    const session = assertSession(this.store);
    if (input.type === "training") {
      const checklist = this.store.db.trainingChecklists.find((row) => row.id === input.id);
      if (!checklist) return null;
      if (
        !canSeeRenewals(session.roleKey) &&
        checklist.staffUserId !== session.userId
      ) {
        throw new Error("You can only open your own training sheet.");
      }
      const person = this.store.db.individuals.find(
        (row) => row.id === checklist.individualId,
      );
      if (!person) return null;
      accessibleIndividual(this.store, session, person.id);
      const site = this.store.db.sites.find((row) => row.id === person.siteId);
      // Collect actual initials per line from the sign-off records.
      const lineInitials: Record<string, string> = {};
      const signoffs = this.p2Collections().trainingLegacyLineSignoffs;
      for (const line of checklist.items) {
        const signoff = signoffs[`${checklist.id}:${line.id}`];
        if (signoff?.initials?.trim()) {
          lineInitials[line.id] = signoff.initials.trim();
        }
      }
      const { buildTrainingChecklistPdf, trainingFileName } = await import("../pdf/trainingChecklistPdf");
    const pdf = buildTrainingChecklistPdf({
        agencyName: session.agencyName,
        individualName: person.fullName,
        siteName: site?.name ?? "",
        checklist,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
        lineInitials,
        siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
      });
      return {
        blob: pdf.output("blob"),
        name: trainingFileName(checklist.staffName, person.fullName),
      };
    }
    if (input.type === "version") {
      const version = this.store.db.versions.find((row) => row.id === input.id);
      if (!version) return null;
      const document = this.store.db.documents.find((row) => row.id === version.documentId);
      assertCan(session, "documents.view");
      if (!document) return null;
      accessibleIndividual(this.store, session, document.individualId);
      const stored = version.storagePath ? await readFile(version.storagePath) : null;
      if (stored) {
        return {
          blob: stored,
          name: `${document?.title ?? "care-plan"}-${version.versionLabel}.pdf`,
        };
      }
      const person = document
        ? this.store.db.individuals.find((row) => row.id === document.individualId)
        : null;
      const { buildCarePlanPdf } = await import("../pdf/carePlanPdf");
    const pdf = buildCarePlanPdf({
        agencyName: session.agencyName,
        individualName: person?.fullName ?? "Individual",
        title: document?.title ?? "Care plan",
        versionLabel: version.versionLabel,
        effectiveOn: version.effectiveOn,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      });
      return {
        blob: pdf.output("blob"),
        name: `complyrer-care-plan-${(person?.fullName ?? "individual")
          .toLowerCase()
          .replaceAll(" ", "-")}.pdf`,
      };
    }
    const file = this.store.db.chartFiles.find((row) => row.id === input.id);
    if (!file) return null;
    accessibleIndividual(this.store, session, file.individualId);
    if (input.type === "prescription" || file.kind === "prescription") {
      // D61: a medication's script opens for caseload staff who see the MAR.
      if (input.type !== "prescription" || file.kind !== "prescription") return null;
      if (!canSeeMeds(session.roleKey)) throw new Error("You cannot view medication scripts.");
      const blob = await readFile(file.storagePath);
      return blob ? { blob, name: file.name } : null;
    }
    const canOpenConsultation =
      input.type === "consultation" || file.kind === "other"
        ? canSeeAppointments(session.roleKey)
        : canSeeRenewals(session.roleKey);
    if (!canOpenConsultation) throw new Error("You cannot open that chart file.");
    const blob = await readFile(file.storagePath);
    if (!blob) return null;
    return { blob, name: file.name };
  }

  async recordMedDelivery(input: {
    medicationId: string;
    remainingPills: number;
    pillsPerDay: number;
    countedOn?: string;
    varianceReason?: string;
  }) {
    const session = assertSession(this.store);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM records a medication delivery.");
    }
    const med = this.store.db.medications.find((row) => row.id === input.medicationId);
    if (!med) throw new Error("Medication not found.");
    accessibleIndividual(this.store, session, med.individualId);
    if (!Number.isFinite(input.remainingPills) || input.remainingPills < 0) {
      throw new Error("Enter a finite, nonnegative remaining pill count.");
    }
    if (med.kind === "scheduled" && (!Number.isFinite(input.pillsPerDay) || input.pillsPerDay <= 0)) {
      throw new Error("Set pills per day for a scheduled medication.");
    }
    const countedOn = input.countedOn ?? todayIso();
    assertCalendarDate(countedOn, "Use a valid count date.");
    // Variance guard: a count that disagrees with the countdown's expected
    // on-hand figure must carry an explanation — never a silent overwrite.
    const { expectedCountNow, countVarianceProblem } = await this.p6lib();
    const view = await this.p6viewForMed(med, todayIso());
    const marks = this.medDoseMarkRows().filter(
      (mark) => mark.medicationId === med.id,
    );
    const expected = expectedCountNow(view, marks, todayIso());
    const problem = countVarianceProblem(
      expected,
      input.remainingPills,
      input.varianceReason,
    );
    if (problem) throw new Error(problem);
    const differs =
      expected !== null &&
      Math.round(expected * 100) !== Math.round(input.remainingPills * 100);
    med.remainingPills = input.remainingPills;
    clearCountUnknown(med);
    med.pillsPerDay = med.kind === "prn" ? 0 : input.pillsPerDay;
    med.lastDeliveryOn = countedOn;
    med.lastCountdownOn = countedOn;
    this.store.db.medicationDeliveries.push({
      id: crypto.randomUUID(),
      medicationId: med.id,
      countedOn,
      countedAt: new Date().toISOString(),
      remainingPills: med.remainingPills,
      pillsPerDay: med.pillsPerDay,
      recordedBy: session.userId,
      expectedPills: expected,
      varianceReason: differs ? (input.varianceReason?.trim() ?? null) : null,
    });
    log(
      this.store,
      session,
      "medication.delivery",
      `${session.fullName} counted ${med.name} at ${med.remainingPills} pills`,
      "medication",
      med.id,
    );
    await persistMeta(this.store);
  }

  async markMedCountUnknown(input: { medicationId: string; reason: string }) {
    const { session, med } = this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM marks a medication count unknown.");
    }
    const reason = input.reason.trim();
    if (!reason) throw new Error("Say why the count is unknown.");
    med.countUnknownAt = new Date().toISOString();
    med.countUnknownBy = session.userId;
    med.countUnknownReason = reason;
    log(
      this.store,
      session,
      "medication.count_unknown",
      `${session.fullName} marked the ${med.name} count unknown: ${reason}`,
      "medication",
      med.id,
    );
    await persistMeta(this.store);
  }

  async logPrnDose(
    medicationId: string,
    input: { pills?: number; reason: string; followUp?: string },
  ) {
    const session = assertSession(this.store);
    if (!canLogPrnDose(session.roleKey)) {
      throw new Error("You cannot log a PRN dose.");
    }
    await this.assertMedAdministrationCleared(session);
    const med = this.store.db.medications.find((row) => row.id === medicationId);
    if (!med || med.kind !== "prn") {
      throw new Error("PRN medication not found.");
    }
    accessibleIndividual(this.store, session, med.individualId);
    const pills = input.pills ?? 1;
    if (!Number.isFinite(pills) || pills <= 0) throw new Error("Enter how many pills were given.");
    const reason = (input.reason ?? "").trim();
    if (!reason) throw new Error("Say why the PRN was given.");
    if (pills > med.remainingPills) {
      // The message names the fix the caller's role can actually take:
      // counters reconcile it themselves; everyone else asks a counter.
      const neverCounted =
        med.lastDeliveryOn === null &&
        !this.store.db.medicationDeliveries.some(
          (delivery) => delivery.medicationId === med.id,
        );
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
    med.remainingPills = Math.max(0, med.remainingPills - pills);
    this.prnDoseLogRows().push({
      id: crypto.randomUUID(),
      agencyId: med.agencyId,
      individualId: med.individualId,
      medicationId: med.id,
      givenAt: new Date().toISOString(),
      givenOn: todayIso(),
      pills,
      reason,
      followUp: input.followUp?.trim() ? input.followUp.trim() : null,
      givenByName: session.fullName,
      givenByUserId: session.userId,
      remainingAfter: med.remainingPills,
    });
    log(
      this.store,
      session,
      "medication.prn",
      `${session.fullName} gave ${pills} ${med.name}`,
      "medication",
      med.id,
    );
    const rules = this.agencyOperatingRules();
    log(
      this.store,
      session,
      "medication.prn_followup",
      `Effectiveness follow-up for ${med.name} is due in ${rules.prnFollowupMinutes} minutes. Remind the house every ${rules.prnReminderRepeatMinutes} minutes until it is recorded.`,
      "medication",
      med.id,
    );
    const givenAt = new Date().toISOString();
    this.notifyRole({
      userId: null,
      roleKey: "nurse",
      type: "med.prn_followup",
      title: "PRN follow-up",
      body: `${session.fullName} gave ${med.name}. Effectiveness follow-up is due in ${rules.prnFollowupMinutes} minutes.`,
      deepLink: "/meds",
      entityId: med.id,
      dedupeKey: `med.prn_followup:${med.id}:${givenAt}`,
    });
    const weekAgo = Date.now() - 7 * 86_400_000;
    const uses = this.store.db.audit.filter(
      (event) =>
        event.action === "medication.prn" &&
        event.targetId === med.id &&
        Date.parse(event.createdAt) >= weekAgo,
    ).length;
    if (uses >= rules.prnFrequencyReviewCount) {
      const week = agencyDay(givenAt);
      this.notifyRole({
        userId: null,
        roleKey: "nurse",
        type: "med.prn_frequency",
        title: "PRN frequency review",
        body: `${med.name} has been given ${uses} times in the last 7 days. The nurse review line is ${rules.prnFrequencyReviewCount}.`,
        deepLink: "/meds",
        entityId: med.id,
        dedupeKey: `med.prn_frequency:${med.id}:${week}`,
      });
    }
    await persistMeta(this.store);
  }

  async recordPrnFollowup(
    medicationId: string,
    input: { indication: string; result: string },
  ) {
    const session = assertSession(this.store);
    if (!canLogPrnDose(session.roleKey)) {
      throw new Error("You cannot log a PRN dose.");
    }
    await this.assertMedAdministrationCleared(session);
    const med = this.store.db.medications.find((row) => row.id === medicationId);
    if (!med || med.kind !== "prn") throw new Error("PRN medication not found.");
    accessibleIndividual(this.store, session, med.individualId);
    const indication = input.indication.trim();
    const result = input.result.trim();
    if (!indication) throw new Error("Say why the PRN was given.");
    if (!result) throw new Error("Record what you saw at follow-up.");
    log(
      this.store,
      session,
      "medication.prn_effectiveness",
      `Indication: ${indication.slice(0, 240)}. Result: ${result.slice(0, 240)}.`,
      "medication",
      med.id,
    );
    await persistMeta(this.store);
  }

  async listPrnDoses(
    individualId: string,
  ): Promise<import("./types").PrnDoseLog[]> {
    const session = assertSession(this.store);
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view the medication record.");
    }
    accessibleIndividual(this.store, session, individualId);
    return this.prnDoseLogRows()
      .filter(
        (row) =>
          row.individualId === individualId && row.agencyId === session.agencyId,
      )
      .sort((a, b) => b.givenAt.localeCompare(a.givenAt))
      .map((row) => ({ ...row }));
  }

  async noteLateClockIn(input: {
    staffId: string;
    scheduledStart: string;
    punchedAt: string;
    sourceKey: string;
  }) {
    const session = assertSession(this.store);
    if (input.staffId !== session.userId && !hasHubTeamPermission(session, "hub.view_team")) {
      throw new Error("You cannot record a clock-in point for someone else.");
    }
    const rules = this.agencyOperatingRules();
    if (!clockInIsLate(input.scheduledStart, input.punchedAt, rules.lateClockInMinutes)) return;
    const sourceKey = input.sourceKey.trim();
    if (!sourceKey) throw new Error("A clock-in point needs a source.");
    this.recordLateness({
      userId: input.staffId,
      kind: "late_clock_in",
      sourceKey,
      title: "Late clock-in",
      body: `You clocked in more than ${rules.lateClockInMinutes} minutes late.`,
      deepLink: "/hub",
    });
    await persistMeta(this.store);
  }

  /**
   * The site kiosk has no Complyrer session. A successful local clock-in
   * still uses the same lateness minutes as the Employee Hub clock.
   * The kiosk's own grace only flags the punch; it does not set the point.
   */
  async noteKioskLateClockIn(input: {
    agencyId: string;
    staffId: string;
    siteId: string | null;
    scheduledStart: string;
    punchedAt: string;
    sourceKey: string;
  }) {
    const member = this.store.db.memberships.some(
      (row) => row.userId === input.staffId && row.agencyId === input.agencyId,
    );
    if (!member) return;
    const rules = this.rulesForAgency(input.agencyId);
    if (!clockInIsLate(input.scheduledStart, input.punchedAt, rules.lateClockInMinutes)) return;
    const sourceKey = input.sourceKey.trim();
    if (!sourceKey) return;
    this.recordLateness({
      agencyId: input.agencyId,
      userId: input.staffId,
      kind: "late_clock_in",
      sourceKey,
      title: "Late clock-in",
      body: `You clocked in more than ${rules.lateClockInMinutes} minutes late.`,
      deepLink: "/hub",
    });
    await persistMeta(this.store);
  }

  async awardRecognitionPoints(input: {
    recipientId: string;
    points: number;
    reason: string;
  }): Promise<{ usedThisMonth: number; cap: number }> {
    const session = assertSession(this.store);
    if (
      !hasPermission(session, "recognition.manage") &&
      !hasPermission(session, "recognition.review_dsp")
    ) {
      throw new Error("You cannot award recognition points.");
    }
    if (input.recipientId === session.userId) {
      throw new Error("You cannot award points to yourself.");
    }
    const reason = input.reason.trim();
    if (!reason) throw new Error("Say why you are awarding the points.");
    const recipient = this.store.db.profiles.find((row) => row.id === input.recipientId);
    if (!recipient || recipient.homeAgencyId !== session.agencyId) {
      throw new Error("Staff member not found.");
    }
    if (
      !hasPermission(session, "recognition.manage") &&
      !this.shareActiveSite(session.userId, input.recipientId)
    ) {
      throw new Error("Award points to someone at your home.");
    }
    const rules = this.agencyOperatingRules();
    const month = centralTodayIso().slice(0, 7);
    const points = Math.trunc(input.points);
    const used = recognitionUsedThisMonth(this.recognitionAwards(), session.agencyId, session.userId, month);
    const problem = recognitionAwardProblem(used, points, rules.recognitionMonthlyCap);
    if (problem) throw new Error(problem);
    this.recognitionAwards().push({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      managerId: session.userId,
      recipientId: input.recipientId,
      points,
      reason: reason.slice(0, 240),
      month,
      createdAt: new Date().toISOString(),
    });
    log(
      this.store,
      session,
      "recognition.award",
      `${session.fullName} awarded ${points} recognition point${points === 1 ? "" : "s"} to ${recipient.fullName}: ${reason.slice(0, 240)}`,
      "profile",
      recipient.id,
    );
    this.notifyRole({
      userId: recipient.id,
      roleKey: null,
      type: "recognition.awarded",
      title: "Recognition points",
      body: `${session.fullName} awarded you ${points} point${points === 1 ? "" : "s"}. ${reason.slice(0, 240)}`,
      deepLink: "/recognition",
      entityId: recipient.id,
      dedupeKey: `recognition.award:${crypto.randomUUID()}`,
      entityType: "profile",
    });
    await persistMeta(this.store);
    return { usedThisMonth: used + points, cap: rules.recognitionMonthlyCap };
  }

  async signTrainingChecklist(
    checklistId: string,
    role: "staff" | "hm",
    signatureName: string,
    // LIFEPATH-P2: optional signature mark (SignaturePad pattern); omitted = legacy behavior.
    opts?: { signatureMark?: string },
  ) {
    const session = assertSession(this.store);
    const row = this.store.db.trainingChecklists.find((item) => item.id === checklistId);
    if (!row) throw new Error("Training checklist not found.");
    if (!signatureName.trim()) throw new Error("Type your name to sign.");
    const now = new Date().toISOString();
    if (role === "staff") {
      if (row.staffUserId !== session.userId) {
        throw new Error("Staff must sign their own training sheet.");
      }
      if (row.staffSignedAt) throw new Error("This sheet is already signed by staff.");
      if (!allLinesInitialed(row)) {
        throw new Error("Check off every training item before you sign.");
      }
      row.staffSignedAt = now;
      row.staffSignatureName = signatureName.trim();
      // LIFEPATH-P2: keep the signature mark alongside the legacy checklist.
      if (opts?.signatureMark) {
        this.p2Collections().trainingLegacyChecklistMarks[checklistId] = {
          ...this.p2Collections().trainingLegacyChecklistMarks[checklistId],
          staffMark: opts.signatureMark,
        };
      }
    } else {
      if (!canSignTrainingAsHm(session.roleKey)) {
        throw new Error("Only a house manager can counter-sign training.");
      }
      // Attribution discipline: the checklist owner can never countersign
      // their own checklist (simulation batch 24).
      if (row.staffUserId === session.userId) {
        throw new Error("You can't countersign your own checklist.");
      }
      if (!row.staffSignedAt) {
        throw new Error("Staff must sign this sheet before the house manager.");
      }
      if (row.hmSignedAt) throw new Error("House manager already signed.");
      row.hmSignedAt = now;
      row.hmSignatureName = signatureName.trim();
      // LIFEPATH-P2: keep the signature mark alongside the legacy checklist.
      if (opts?.signatureMark) {
        this.p2Collections().trainingLegacyChecklistMarks[checklistId] = {
          ...this.p2Collections().trainingLegacyChecklistMarks[checklistId],
          hmMark: opts.signatureMark,
        };
      }
    }
    log(
      this.store,
      session,
      "training.signed",
      `${session.fullName} signed training for ${row.staffName}`,
      "training_checklist",
      row.id,
    );
    await persistMeta(this.store);
  }

  async initialTrainingLine(
    checklistId: string,
    lineId: string,
    // LIFEPATH-P2: optional full sign-off detail; omitted = legacy title+date behavior.
    signoff?: LegacyLineSignoffInput,
  ) {
    const session = assertSession(this.store);
    const row = this.store.db.trainingChecklists.find((item) => item.id === checklistId);
    if (!row) throw new Error("Training checklist not found.");
    if (row.staffUserId !== session.userId) {
      throw new Error("Staff must check off their own training items.");
    }
    if (row.staffSignedAt) {
      throw new Error("This sheet is already signed.");
    }
    const line = row.items.find((item) => item.id === lineId);
    if (!line) throw new Error("Training item not found.");
    if (line.initialedAt) return;
    await this.assertDocumentUnlocked(
      "training_checklist",
      legacyTrainingDocId(checklistId),
    );
    line.initialedAt = new Date().toISOString();
    // LIFEPATH-P2: store the extended sign-off detail alongside the legacy line.
    if (signoff && (signoff.initials || signoff.trainerName)) {
      this.p2Collections().trainingLegacyLineSignoffs[`${checklistId}:${lineId}`] = {
        ...signoff,
        initialedAt: line.initialedAt,
      };
    }
    await persistMeta(this.store);
  }

  async submitPlanPacket(individualId: string) {
    const session = assertSession(this.store);
    const stack = mapPlanStack(
      this.store,
      session,
      this.store.db.individuals.find((p) => p.id === individualId)!,
      this.agencyOperatingRules().orderReminderDays,
    );
    if (!stack.canSubmit) {
      throw new Error("Sign every required document before submitting.");
    }
    this.store.db.packetSubmissions.push({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId,
      userId: session.userId,
      submittedAt: new Date().toISOString(),
    });
    log(
      this.store,
      session,
      "plan_packet.submitted",
      `${session.fullName} submitted the required-document packet`,
      "individual",
      individualId,
    );
    await persistMeta(this.store);
  }

  async updateMonthlyDueSettings(input: {
    equipmentDay: number;
    drillDay: number;
    safetyDay: number;
  }) {
    const session = assertSession(this.store);
    if (!canConfigureMonthlyDue(session.roleKey)) {
      throw new Error("Only a PM or administrator can set monthly due dates.");
    }
    const agency = this.store.db.agencies.find((row) => row.id === session.agencyId);
    if (!agency) throw new Error("Agency not found.");
    agency.monthlyDue = normalizeMonthlyDue(input);
    log(
      this.store,
      session,
      "monthly_due.updated",
      `Monthly checks due by day ${agency.monthlyDue.equipmentDay}/${agency.monthlyDue.drillDay}/${agency.monthlyDue.safetyDay}`,
      "agency",
      agency.id,
    );
    await persistMeta(this.store);
  }

  async addAdaptiveEquipment(individualId: string, name: string) {
    const session = assertSession(this.store);
    if (!canManageEquipment(session.roleKey)) {
      throw new Error("Only a PM or house manager can add adaptive equipment.");
    }
    const person = this.store.db.individuals.find((row) => row.id === individualId);
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found.");
    }
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Name the adaptive equipment.");
    if (
      this.store.db.adaptiveEquipment.some(
        (row) =>
          row.individualId === individualId &&
          row.active &&
          row.name.toLowerCase() === trimmed.toLowerCase(),
      )
    ) {
      throw new Error("That equipment is already on this chart.");
    }
    const item: AdaptiveEquipment = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId,
      name: trimmed,
      source: "manual",
      active: true,
    };
    this.store.db.adaptiveEquipment.push(item);
    ensureMonthlyCycles(this.store.db, todayIso());
    log(
      this.store,
      session,
      "equipment.added",
      `${trimmed} added for ${person.fullName}`,
      "adaptive_equipment",
      item.id,
    );
    await persistMeta(this.store);
  }

  async removeAdaptiveEquipment(equipmentId: string) {
    const session = assertSession(this.store);
    if (!canManageEquipment(session.roleKey)) {
      throw new Error("Only a PM or house manager can remove adaptive equipment.");
    }
    const item = this.store.db.adaptiveEquipment.find((row) => row.id === equipmentId);
    if (!item || item.agencyId !== session.agencyId) {
      throw new Error("Equipment not found.");
    }
    item.active = false;
    log(
      this.store,
      session,
      "equipment.removed",
      `${item.name} removed from monthly checks`,
      "adaptive_equipment",
      item.id,
    );
    await persistMeta(this.store);
  }

  async checkEquipmentLog(input: {
    equipmentId: string;
    monthKey: string;
    checkedOn: string;
    initials: string;
    comments?: string;
  }) {
    const session = assertSession(this.store);
    if (!canCompleteMonthly(session.roleKey)) {
      throw new Error("You cannot complete monthly equipment checks.");
    }
    const item = this.store.db.adaptiveEquipment.find((row) => row.id === input.equipmentId);
    if (!item || !item.active || item.agencyId !== session.agencyId) {
      throw new Error("Equipment not found.");
    }
    let entry = this.store.db.equipmentMonthLogs.find(
      (row) => row.equipmentId === item.id && row.monthKey === input.monthKey,
    );
    if (!entry) {
      entry = {
        id: crypto.randomUUID(),
        equipmentId: item.id,
        monthKey: input.monthKey,
        checkedOn: null,
        initials: null,
        checkedByUserId: null,
        comments: "",
      };
      this.store.db.equipmentMonthLogs.push(entry);
    }
    const initials = input.initials.trim();
    if (!input.checkedOn || !initials) {
      throw new Error("Enter the date checked and your initials.");
    }
    entry.checkedOn = input.checkedOn;
    entry.initials = initials;
    entry.checkedByUserId = session.userId;
    entry.comments = input.comments?.trim() ?? "";
    const person = this.store.db.individuals.find((row) => row.id === item.individualId);
    log(
      this.store,
      session,
      "equipment.checked",
      `${item.name} checked for ${person?.fullName ?? "individual"} · ${input.monthKey}`,
      "equipment_log",
      entry.id,
    );
    await persistMeta(this.store);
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
    const session = assertSession(this.store);
    if (!canCompleteMonthly(session.roleKey)) {
      throw new Error("You cannot record emergency drills.");
    }
    const drill = this.store.db.emergencyDrills.find((row) => row.id === input.id);
    if (!drill || drill.agencyId !== session.agencyId) {
      throw new Error("Drill not found.");
    }
    if (!input.date || !input.time || !input.leaderName.trim() || !input.participants.trim()) {
      throw new Error("Enter the date, time, drill leader, and participants.");
    }
    const conflict = drillDateConflict(
      this.store.db.emergencyDrills,
      drill.siteId,
      drill.id,
      input.date,
    );
    if (conflict) throw new Error(drillDateConflictMessage(conflict));
    drill.date = input.date;
    drill.time = input.time;
    drill.evacTime = input.evacTime?.trim() || null;
    drill.leaderName = input.leaderName.trim();
    drill.participants = input.participants.trim();
    drill.awakeOrSleep = input.awakeOrSleep ?? "";
    const site = this.store.db.sites.find((row) => row.id === drill.siteId);
    log(
      this.store,
      session,
      "drill.recorded",
      `${drill.drillType} drill recorded at ${site?.name ?? "site"} · ${drill.monthKey}`,
      "emergency_drill",
      drill.id,
    );
    await persistMeta(this.store);
  }

  async recordHomeSafety(input: { id: string; lines: SafetyLine[] }) {
    const session = assertSession(this.store);
    if (!canCompleteMonthly(session.roleKey)) {
      throw new Error("You cannot complete the home safety report.");
    }
    const report = this.store.db.homeSafetyReports.find((row) => row.id === input.id);
    if (!report || report.agencyId !== session.agencyId) {
      throw new Error("Safety report not found.");
    }
    report.lines = input.lines;
    const site = this.store.db.sites.find((row) => row.id === report.siteId);
    log(
      this.store,
      session,
      "safety.recorded",
      `Home safety report updated for ${site?.name ?? "site"} · ${report.monthKey}`,
      "home_safety",
      report.id,
    );
    await persistMeta(this.store);
  }

  async downloadMonthlyCheck(input: {
    kind: "equipment" | "drills" | "safety";
    id: string;
    monthKey: string;
  }) {
    const session = assertSession(this.store);
    if (input.kind === "equipment") {
      const person = this.store.db.individuals.find((row) => row.id === input.id);
      if (!person || person.agencyId !== session.agencyId) {
        throw new Error("Individual not found.");
      }
      const view = equipmentViewForPerson(this.store.db, person.id, input.monthKey, todayIso());
      if (!view.items.length) {
        throw new Error("This person has no adaptive equipment on file.");
      }
      if (!view.complete) {
        throw new Error("Check every piece of equipment before downloading this month.");
      }
      const doc = buildEquipmentMonthPdf({
        agencyName: session.agencyName,
        individualName: person.fullName,
        dmhId: person.profile?.dmhId ?? "",
        monthKey: input.monthKey,
        items: view.items,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      });
      return {
        blob: doc.output("blob"),
        name: equipmentFileName(person.fullName, input.monthKey),
      };
    }
    const site = this.store.db.sites.find((row) => row.id === input.id);
    if (!site || site.agencyId !== session.agencyId) {
      throw new Error("Site not found.");
    }
    if (input.kind === "drills") {
      const drills = this.store.db.emergencyDrills.filter(
        (row) => row.siteId === site.id && row.monthKey === input.monthKey,
      );
      if (!drills.length || !drills.every(drillComplete)) {
        throw new Error("Finish every required drill before downloading this month.");
      }
      const doc = buildDrillsMonthPdf({
        agencyName: session.agencyName,
        siteName: site.name,
        monthKey: input.monthKey,
        drills,
        agencyIdentity: session.agencyIdentity,
        logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
        siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
      });
      return { blob: doc.output("blob"), name: drillsFileName(site.name, input.monthKey) };
    }
    const report = this.store.db.homeSafetyReports.find(
      (row) => row.siteId === site.id && row.monthKey === input.monthKey,
    );
    if (!report || !safetyComplete(report)) {
      throw new Error("Finish every safety line before downloading this month.");
    }
    const doc = buildSafetyMonthPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      monthKey: input.monthKey,
      report,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
    });
    return { blob: doc.output("blob"), name: safetyFileName(site.name, input.monthKey) };
  }

  // Issue #94: printable/downloads for the rebuilt Checklists tab. No new
  // records are written — these only render existing data.
  async downloadDrillSchedule(input: {
    siteId: string;
    year: number;
    month?: number | null;
  }): Promise<{ blob: Blob; name: string }> {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === input.siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    const records = this.store.db.emergencyDrills.filter((row) => row.siteId === site.id);
    const allMonths = drillScheduleYearSummary(input.year, records);
    const months = input.month
      ? allMonths.filter((m) => m.month.month === input.month)
      : allMonths;
    const scopeLabel = drillExportScopeLabel(input.year, input.month ?? "all");
    const doc = buildDrillSchedulePdf({
      agencyName: session.agencyName,
      siteName: site.name,
      year: input.year,
      months,
      scopeLabel,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
    });
    return {
      blob: doc.output("blob"),
      name: drillScheduleFileName(site.name, input.year, input.month ?? null),
    };
  }

  async downloadHmChecklists(input: {
    siteId: string;
    monthKey: string | null;
  }): Promise<{ blob: Blob; name: string }> {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === input.siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    const oversight = this.checklistOversight(session);
    const checklists = this.weeklyChecklists()
      .filter(
        (c) =>
          c.agencyId === session.agencyId &&
          c.siteId === site.id &&
          (oversight || c.assignedToUserId === session.userId) &&
          (!input.monthKey || c.weekOf.slice(0, 7) === input.monthKey),
      )
      .sort((a, b) => b.weekOf.localeCompare(a.weekOf));
    const scopeLabel = input.monthKey ? monthLabel(input.monthKey) : "All months";
    const doc = buildHmChecklistsPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      scopeLabel,
      checklists,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
    });
    return { blob: doc.output("blob"), name: hmChecklistsFileName(site.name, scopeLabel) };
  }

  async downloadServiceLogs(input: {
    siteId: string;
    monthKey: string | null;
  }): Promise<{ blob: Blob; name: string }> {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === input.siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    const oversight = this.checklistOversight(session);
    const logs = this.weeklyChecklists()
      .filter(
        (c) =>
          c.agencyId === session.agencyId &&
          c.siteId === site.id &&
          (oversight || c.assignedToUserId === session.userId) &&
          (!input.monthKey || c.weekOf.slice(0, 7) === input.monthKey),
      )
      .flatMap((c) => c.serviceLogs.map((log) => ({ ...log, weekOf: c.weekOf })))
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
    const scopeLabel = input.monthKey ? monthLabel(input.monthKey) : "All months";
    const doc = buildServiceLogsPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      scopeLabel,
      logs,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
    });
    return { blob: doc.output("blob"), name: serviceLogsFileName(site.name, scopeLabel) };
  }

  async phoneClockAllowed() {
    const session = assertSession(this.store);
    if (!session.siteId) return true;
    const site = this.store.db.sites.find((row) => row.id === session.siteId);
    return site?.phoneClockEnabled !== false;
  }

  async listHousePhoneClock(): Promise<HousePhoneClock[]> {
    const session = assertSession(this.store);
    if (!seesHousePhoneClock(session)) return [];
    return this.store.db.sites
      .filter((row) => row.agencyId === session.agencyId)
      .map((row) => ({
        siteId: row.id,
        name: row.name,
        enabled: row.phoneClockEnabled !== false,
        canChange: canChangeHousePhoneClock(session, row.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async setHousePhoneClock(siteId: string, enabled: boolean) {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Home not found.");
    if (!canChangeHousePhoneClock(session, site.id)) {
      throw new Error(PHONE_CLOCK_REFUSED_MESSAGE);
    }
    if ((site.phoneClockEnabled !== false) === enabled) return;
    site.phoneClockEnabled = enabled;
    log(
      this.store,
      session,
      "site.phone_clock_changed",
      `Phone clock-in turned ${enabled ? "on" : "off"} for ${site.name}`,
      "site",
      site.id,
    );
    await persistMeta(this.store);
  }

  async clockLocationRequirement(): Promise<ClockLocationRequirement> {
    const session = assertSession(this.store);
    // Local mirror of private.clock_geofence_houses: the demo store keeps a
    // home house only (no house-level assignment table).
    const houses: GeofenceHouse[] = this.store.db.sites
      .filter((row) => row.id === session.siteId && row.agencyId === session.agencyId)
      .map((row) => ({
        siteId: row.id,
        name: row.name,
        latitude: row.latitude ?? null,
        longitude: row.longitude ?? null,
        radiusM: row.geofenceRadiusM ?? DEFAULT_GEOFENCE_RADIUS_M,
        gpsRequired: row.gpsRequired !== false,
      }));
    return { required: locationRequiredFor(houses), houses };
  }

  async listHouseGpsPins(): Promise<HouseGpsPin[]> {
    const session = assertSession(this.store);
    if (!seesHousePhoneClock(session)) return [];
    const state = agencyState(this.store, session.agencyId);
    return this.store.db.sites
      .filter((row) => row.agencyId === session.agencyId)
      .map((row) => ({
        siteId: row.id,
        name: row.name,
        addressLine: formatSiteAddressLine({ address: row.address, city: row.city, zip: row.zip, stateCode: state }),
        latitude: row.latitude ?? null,
        longitude: row.longitude ?? null,
        radiusM: row.geofenceRadiusM ?? DEFAULT_GEOFENCE_RADIUS_M,
        gpsRequired: row.gpsRequired !== false,
        pinSource: row.pinSource ?? null,
        pinSetAt: row.pinSetAt ?? null,
        canChange: canChangeHousePhoneClock(session, row.id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async setHouseGpsPin(siteId: string, input: HouseGpsPinInput) {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Home not found.");
    if (!canChangeHousePhoneClock(session, site.id)) throw new Error(GEOFENCE_PIN_REFUSED_MESSAGE);
    validateHousePin(input);
    const hadPin = site.latitude != null;
    site.latitude = input.latitude;
    site.longitude = input.longitude;
    site.geofenceRadiusM = input.radiusM;
    site.gpsRequired = input.gpsRequired;
    site.pinSource = input.latitude == null ? null : input.source;
    site.pinSetAt = new Date().toISOString();
    const detail =
      input.latitude == null
        ? hadPin
          ? `House pin cleared for ${site.name}`
          : `GPS clock-in settings changed for ${site.name}`
        : `${hadPin ? "House pin changed" : "House pin set"} for ${site.name} (${input.radiusM} m)`;
    log(
      this.store,
      session,
      "site.gps_pin_changed",
      detail + (input.gpsRequired ? "" : " — GPS lock is off"),
      "site",
      site.id,
    );
    await persistMeta(this.store);
  }

  async geocodeHouseAddress(_addressLine: string): Promise<GeocodeMatch | null> {
    // The address lookup runs on the server (geocode-address). The local
    // demo has no server: use "Use my current location" or type the numbers.
    return null;
  }

  async saveSiteFacts(siteId: string, facts: Partial<SiteFacts>) {
    const session = assertSession(this.store);
    if (!canEditSiteReview(session.roleKey)) {
      throw new Error("Only a PM, house manager, or administrator can update site-review facts.");
    }
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== site.id) {
      throw new Error("House managers can update their own site.");
    }
    Object.assign(site, normalizeSiteFacts({ ...siteFactsFrom(site), ...facts }));
    log(
      this.store,
      session,
      "site.facts_updated",
      `Site facts updated for ${site.name}`,
      "site",
      site.id,
    );
    await persistMeta(this.store);
  }

  async saveSiteReview(input: {
    id: string;
    reviewerName: string;
    supportCoordinator: string;
    reviewedOn: string;
    providerOwnedControlled: boolean | null;
    heightenedScrutiny: boolean | null;
    meetsIndividualNeeds: boolean | null;
    part2Verified: boolean;
    lines: Array<{ id: string; status: SiteReviewLineStatus; comment: string }>;
  }) {
    const session = assertSession(this.store);
    if (!canEditSiteReview(session.roleKey)) {
      throw new Error("Only a PM, house manager, or administrator can mark site-review checks.");
    }
    ensureSiteReviews(this.store.db);
    const review = this.store.db.siteReviews.find((row) => row.id === input.id);
    if (!review || review.agencyId !== session.agencyId) {
      throw new Error("Site review not found.");
    }
    const site = this.store.db.sites.find((row) => row.id === review.siteId);
    if (!site) throw new Error("Site not found.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== site.id) {
      throw new Error("House managers can update their own site.");
    }
    review.reviewerName = input.reviewerName.trim();
    review.supportCoordinator = input.supportCoordinator.trim();
    review.reviewedOn = input.reviewedOn;
    review.providerOwnedControlled = input.providerOwnedControlled;
    review.heightenedScrutiny = input.heightenedScrutiny;
    review.meetsIndividualNeeds = input.meetsIndividualNeeds;
    review.part2Verified = input.part2Verified;
    review.lines = normalizeSiteReview({
      ...review,
      lines: input.lines.map((line) => ({
        id: line.id,
        status: line.status,
        comment: line.comment,
      })),
    }).lines;
    review.updatedAt = new Date().toISOString();
    log(
      this.store,
      session,
      "site_review.saved",
      `Site review saved for ${site.name}`,
      "site_review",
      review.id,
    );
    await persistMeta(this.store);
  }

  async downloadSiteReviewPdf(siteId: string) {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    ensureSiteReviews(this.store.db);
    const review = this.store.db.siteReviews.find((row) => row.siteId === site.id);
    if (!review) throw new Error("Site review not found.");
    const facts = siteFactsFrom(site);
    // T456: discharged people hold no place at the house.
    const people = this.store.db.individuals.filter((row) => row.siteId === site.id && !isDischarged(row));
    const safety = siteSafetyView(
      {
        adaptiveEquipment: this.store.db.adaptiveEquipment,
        equipmentMonthLogs: this.store.db.equipmentMonthLogs,
        emergencyDrills: this.store.db.emergencyDrills,
        homeSafetyReports: this.store.db.homeSafetyReports,
      },
      site.id,
      monthKeyFrom(todayIso()),
    );
    const doc = buildSiteReviewPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      address: site.address,
      facts,
      residents: people.map((row) => row.fullName),
      review: normalizeSiteReview(applyWellWaterDefault(review, facts)),
      monthlySafetyOnFile: monthlySafetyOnFile(safety),
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      stateCode: agencyState(this.store, session.agencyId),
    });
    return { blob: doc.output("blob"), name: siteReviewFileName(site.name) };
  }

  async downloadPreSurveyPdf(siteId: string) {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    const facts = siteFactsFrom(site);
    const today = todayIso();
    const rows = this.store.db.individuals
      .filter((row) => row.siteId === site.id)
      .map((person) =>
        buildPreSurveyRow({
          person,
          profile: normalizeProfile(person, person.profile),
          today,
          equipment: this.store.db.adaptiveEquipment.filter(
            (row) => row.individualId === person.id && row.active,
          ),
          obligations: this.store.db.obligations.filter(
            (row) => row.individualId === person.id,
          ),
        }),
      );
    const doc = buildPreSurveyPdf({
      agencyName: session.agencyName,
      siteName: site.name,
      address: site.address,
      facts,
      rows,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      stateCode: agencyState(this.store, session.agencyId),
    });
    return { blob: doc.output("blob"), name: preSurveyFileName(site.name) };
  }

  async uploadAgencyLogo(file: File) {
    const session = assertSession(this.store);
    if (!canManageAgencyLogo(session.roleKey)) {
      throw new Error("Only a PM or administrator can change the agency logo.");
    }
    validateLogoFile(file);
    const agency = this.store.db.agencies.find((row) => row.id === session.agencyId);
    if (!agency) throw new Error("Agency not found.");
    const path = agencyLogoPath(agency.id);
    const bytes = await file.arrayBuffer();
    this.store.files.set(path, { mime: file.type || "image/png", bytes });
    await persistFile(path, file);
    agency.logoPath = path;
    log(this.store, session, "agency.logo_updated", `Logo uploaded for ${agency.name}`, "agency", agency.id);
    await persistMeta(this.store);
  }

  async listIndividualPhotos(individualId: string) {
    const session = assertSession(this.store);
    accessibleIndividual(this.store, session, individualId);
    return (this.store.db.individualPhotos ?? [])
      .filter((row) => row.individualId === individualId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async addIndividualPhoto(individualId: string, photo: Blob, takenOn: string) {
    const session = assertSession(this.store);
    const person = accessibleIndividual(this.store, session, individualId);
    const rules = this.agencyOperatingRules();
    if (!canEditIndividualPhoto(session.roleKey, rules.photoEditors)) {
      throw new Error("You do not have permission to change this photo.");
    }
    const gate = photoConsentGate(rules.photoConsent, this.photographConsent(person.id));
    if (!gate.allowed) throw new Error(gate.message);
    assertCalendarDate(takenOn, "Enter the date the photo was taken.");
    if (takenOn > centralTodayIso()) throw new Error("The photo date cannot be in the future.");
    const id = crypto.randomUUID();
    const storagePath = `${session.agencyId}/${person.id}/${id}.jpg`;
    this.store.files.set(storagePath, { mime: "image/jpeg", bytes: await photo.arrayBuffer() });
    await persistFile(storagePath, new File([photo], `${id}.jpg`, { type: "image/jpeg" }));
    const now = new Date().toISOString();
    this.endCurrentPhoto(person.id, session.fullName, "Replaced by a newer photo", now);
    (this.store.db.individualPhotos ??= []).push({
      id, agencyId: session.agencyId, individualId: person.id, storagePath, takenOn,
      uploadedByName: session.fullName, createdAt: now, endedAt: null, endedByName: null, endReason: null,
    });
    log(this.store, session, "individual.photo_added", `Profile photo added for ${person.fullName}, taken ${takenOn}`, "individual", person.id);
    await persistMeta(this.store);
  }

  async removeIndividualPhoto(photoId: string, reason: string) {
    const session = assertSession(this.store);
    const row = this.store.db.individualPhotos?.find((photo) => photo.id === photoId && !photo.endedAt);
    if (!row) throw new Error("You do not have permission to change this photo.");
    const person = accessibleIndividual(this.store, session, row.individualId);
    if (!canEditIndividualPhoto(session.roleKey, this.agencyOperatingRules().photoEditors)) {
      throw new Error("You do not have permission to change this photo.");
    }
    if (!reason.trim()) throw new Error("Say why the photo is being removed.");
    this.endCurrentPhoto(person.id, session.fullName, reason.trim().slice(0, 300), new Date().toISOString());
    log(this.store, session, "individual.photo_removed", `Profile photo removed for ${person.fullName}: ${reason.trim()}`, "individual", person.id);
    await persistMeta(this.store);
  }

  private endCurrentPhoto(individualId: string, byName: string, reason: string, at: string) {
    for (const row of this.store.db.individualPhotos ?? []) {
      if (row.individualId !== individualId || row.endedAt) continue;
      Object.assign(row, { endedAt: at, endedByName: byName, endReason: reason });
    }
  }

  private photographConsent(individualId: string): PhotographConsent {
    const { consents: records = [], consentRevocations: revocations = [] } = this.store.db;
    const { row, status } = consentOnFile(
      { types: [], individuals: [], records, revocations }, individualId, PHOTOGRAPH_CONSENT_TYPE,
    );
    if (!row || !isConsentInForce(status)) return "missing";
    return status === "Declined" ? "declined" : "given";
  }

  async removeAgencyLogo() {
    const session = assertSession(this.store);
    if (!canManageAgencyLogo(session.roleKey)) {
      throw new Error("Only a PM or administrator can change the agency logo.");
    }
    const agency = this.store.db.agencies.find((row) => row.id === session.agencyId);
    if (!agency) throw new Error("Agency not found.");
    if (agency.logoPath) this.store.files.delete(agency.logoPath);
    agency.logoPath = null;
    log(this.store, session, "agency.logo_removed", `Logo removed for ${agency.name}`, "agency", agency.id);
    await persistMeta(this.store);
  }

  async createSite(input: {
    name: string;
    address: string;
    programName: string;
    managerUserId?: string | null;
  }) {
    const session = assertSession(this.store);
    if (!hasPermission(session, "sites.create")) {
      throw new Error("Only a PM or administrator can add a program site.");
    }
    const name = input.name.trim();
    const address = input.address.trim();
    const programName = input.programName.trim();
    if (!name || !address || !programName) {
      throw new Error("Name the site, its address, and the program.");
    }
    if (
      this.store.db.sites.some(
        (row) =>
          row.agencyId === session.agencyId &&
          row.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      throw new Error("A site with that name already exists.");
    }
    let program = this.store.db.programs.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.name.toLowerCase() === programName.toLowerCase(),
    );
    if (!program) {
      program = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        name: programName,
      };
      this.store.db.programs.push(program);
    }
    const site = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      programId: program.id,
      name,
      address,
      ...normalizeSiteFacts({
        contactName: session.fullName,
      }),
    };
    this.store.db.sites.push(site);
    this.store.db.siteReviews.push(
      blankSiteReview({ agencyId: session.agencyId, siteId: site.id }),
    );
    if (input.managerUserId) {
      const membership = this.store.db.memberships.find(
        (row) =>
          row.agencyId === session.agencyId &&
          row.userId === input.managerUserId,
      );
      if (membership) membership.siteId = site.id;
    }
    log(
      this.store,
      session,
      "site.created",
      `${name} added to ${programName}`,
      "site",
      site.id,
    );
    await persistMeta(this.store);
    return { id: site.id };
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
  }) {
    const session = assertSession(this.store);
    // D62: creating the live Individual is the intake.activate capability
    // (role default or per-person grant) — mirrors the restrictive
    // individuals INSERT policy in 20261218180000.
    if (!hasPermission(session, "intake.activate")) {
      throw new Error("You do not have permission to activate an Individual.");
    }
    if (input.file) {
      assertCan(session, "documents.upload");
      assertChartPdf(input.file);
    }
    const draft = input.intakeDraftId
      ? (this.store.db.intakeDrafts ?? []).find(
          (row) => row.id === input.intakeDraftId && row.agencyId === session.agencyId,
        )
      : undefined;
    // Same reach as save / list / discard (mirrors the activation trigger).
    if (
      input.intakeDraftId &&
      (!draft ||
        (draft.siteId &&
          !canActAtSite(session, draft.siteId, this.store.db.assignments, this.store.db.individuals)))
    ) {
      throw new Error("That intake draft was not found.");
    }
    if (draft && draft.status !== "draft") throw new Error("That intake draft was already activated.");
    if (draft && input.intakeDraftUpdatedAt !== draft.updatedAt) {
      throw new Error("Someone else saved this intake draft after you opened it. Reopen it from Intake drafts to see the latest, then activate.");
    }
    // T523: plain spaces (mirrors the individuals_clean_full_name trigger).
    const fullName = cleanPersonName(input.fullName);
    if (!fullName) throw new Error("Enter the individual’s legal name.");
    assertCalendarDate(input.dateOfBirth, "Enter a valid date of birth.");
    if (input.dateOfBirth > todayIso()) throw new Error("Date of birth cannot be in the future.");
    const site = this.store.db.sites.find(
      (row) => row.id === input.siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Choose a program site.");
    if (session.roleKey === "house_manager" && session.siteId && session.siteId !== site.id) {
      throw new Error("House managers can add individuals to their own site.");
    }
    assertSiteHasCapacity({
      siteName: site.name,
      agencyCode: session.agencyCode,
      currentCount: countIndividualsAtSite(this.store.db.individuals, site.id),
    });
    // Admission upgrade: same name + date of birth, or same DMH ID, needs
    // an explicit "different person" reason (mirrors the hosted
    // individuals_admission_duplicate_guard trigger).
    const duplicates = this.duplicateMatchesFor(session, {
      fullName,
      dateOfBirth: input.dateOfBirth,
      dmhId: input.dmhId,
    }, input.intakeDraftId ?? null);
    const duplicateReason = input.duplicateConfirmation?.trim() ?? "";
    if (duplicates.length > 0) {
      if (!duplicateReason) throw new PossibleDuplicateError(duplicates);
      if (duplicateReason.length < DUPLICATE_REASON_MIN) {
        throw new Error("Say how you know this is a different person (at least 5 characters).");
      }
    }
    const enrolledOn = input.enrolledOn?.trim() || todayIso();
    assertCalendarDate(enrolledOn, "Enter a valid enrollment date.");
    const person = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: site.id,
      fullName,
      dateOfBirth: input.dateOfBirth,
      profile: {
        ...emptyProfile({
          id: "new",
          agencyId: session.agencyId,
          siteId: site.id,
          fullName,
          dateOfBirth: input.dateOfBirth,
        }),
        goesBy: input.goesBy?.trim() || fullName.split(" ")[0] || fullName,
        dmhId: input.dmhId?.trim() || "",
        enrolledOn,
      },
    };
    person.profile = profileWithAdmission(person.profile, input.admission);
    this.store.db.individuals.push(person);
    this.applyDefaultAdmissionOwner(session, person);
    if (duplicates.length > 0) {
      log(
        this.store,
        session,
        "individual.duplicate_confirmed",
        `${session.fullName} confirmed a new admission is a different person from ${duplicates.length} possible duplicate${duplicates.length === 1 ? "" : "s"}. Reason: ${duplicateReason}`,
        "individual",
        person.id,
        {
          matches: duplicates.map((row) =>
            row.kind === "draft"
              ? { intake_draft_id: row.draftId, match: row.reason }
              : { individual_id: row.individualId, match: row.reason }),
          reason: duplicateReason,
        },
      );
    }
    this.store.db.clinicalRenewals.push(
      ...defaultRenewals(session.agencyId, person.id, enrolledOn),
    );
    log(
      this.store,
      session,
      "individual.created",
      `${fullName} added at ${site.name}`,
      "individual",
      person.id,
    );
    if (draft) {
      // Mirrors private.individuals_intake_draft_activation(): scrub the
      // draft's details, link it to the new Individual, log the activation.
      const now = new Date().toISOString();
      Object.assign(draft, {
        status: "activated" as const,
        fields: normalizeIntakeDraftFields({}),
        activatedIndividualId: person.id,
        activatedBy: session.userId,
        activatedAt: now,
        updatedBy: session.userId,
        updatedAt: now,
        // T522: the draft's duplicate confirmation is scrubbed too.
        duplicateConfirmedReason: null,
        duplicateConfirmedBy: null,
        duplicateConfirmedAt: null,
        duplicateConfirmedKey: null,
      });
      log(
        this.store,
        session,
        "intake_draft.activated",
        `${session.fullName} activated an Individual from an intake draft.`,
        "individual",
        person.id,
        { intake_draft_id: draft.id, site_id: site.id, started_by: draft.startedBy, started_at: draft.startedAt },
      );
    }
    ensureTrainingChecklists(this.store);
    await persistMeta(this.store);
    if (input.file) {
      try {
        await this.uploadDocument({
          individualId: person.id,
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
    return { id: person.id, name: fullName };
  }

  // ===== Admission upgrade: duplicate check + true site count (mirror
  // check_individual_duplicates / site_individual_count in 20261219120000).
  private duplicateMatchesFor(
    session: SessionUser,
    candidate: { fullName: string; dateOfBirth: string; dmhId?: string },
    excludeDraftId: string | null = null,
  ): DuplicateMatch[] {
    return [
      ...this.liveDuplicateMatchesFor(session, candidate),
      ...this.draftDuplicateMatchesFor(session, candidate, excludeDraftId),
    ];
  }

  // T565: other OPEN intake drafts for the same person (mirrors
  // private.intake_open_draft_matches / intake_duplicate_view in 20261221120000).
  private draftDuplicateMatchesFor(
    session: SessionUser,
    candidate: { fullName: string; dateOfBirth: string; dmhId?: string },
    excludeDraftId: string | null,
  ): DuplicateMatch[] {
    const drafts = (this.store.db.intakeDrafts ?? []).filter(
      (row) => row.agencyId === session.agencyId && row.status === "draft",
    );
    const matches = findDraftDuplicateMatches(
      drafts.map((row) => ({
        id: row.id,
        fullName: row.fields.fullName ?? "",
        dateOfBirth: row.fields.dateOfBirth ?? "",
        dmhId: row.fields.dmhId ?? "",
      })),
      candidate,
      excludeDraftId,
    );
    const name = (id: string | null) =>
      (id && this.store.db.profiles.find((p) => p.id === id)?.fullName) || "";
    return matches.map((match) => {
      const row = drafts.find((draft) => draft.id === match.id)!;
      const visible = this.intakeDraftVisible(session, row);
      const site = row.siteId ? this.store.db.sites.find((item) => item.id === row.siteId) : undefined;
      return {
        kind: "draft" as const,
        individualId: null,
        draftId: visible ? row.id : null,
        name: visible ? row.fields.fullName ?? "" : "",
        siteName: visible ? site?.name ?? "" : "",
        dateOfBirth: visible ? row.fields.dateOfBirth ?? "" : "",
        reason: match.reason,
        visible,
        startedByName: visible ? name(row.startedBy) : "",
        startedAt: visible ? row.startedAt : "",
      };
    });
  }

  private liveDuplicateMatchesFor(
    session: SessionUser,
    candidate: { fullName: string; dateOfBirth: string; dmhId?: string },
  ): DuplicateMatch[] {
    const people = this.store.db.individuals.filter((row) => row.agencyId === session.agencyId);
    const matches = findDuplicateMatches(
      people.map((row) => ({
        id: row.id,
        fullName: row.fullName,
        dateOfBirth: row.dateOfBirth,
        dmhId: row.profile?.dmhId ?? "",
      })),
      candidate,
    );
    return matches.map((match) => {
      const row = people.find((person) => person.id === match.id)!;
      const visible = canActAtSite(session, row.siteId, this.store.db.assignments, this.store.db.individuals);
      const site = this.store.db.sites.find((item) => item.id === row.siteId);
      return {
        kind: "individual" as const,
        individualId: visible ? row.id : null,
        name: visible ? row.fullName : "",
        siteName: visible ? site?.name ?? "" : "",
        dateOfBirth: visible ? row.dateOfBirth : "",
        reason: match.reason,
        visible,
      };
    });
  }

  async checkIndividualDuplicates(input: {
    fullName: string;
    dateOfBirth: string;
    dmhId?: string;
    excludeDraftId?: string | null;
  }): Promise<DuplicateMatch[]> {
    const session = assertSession(this.store);
    if (!hasPermission(session, "intake.activate") && !hasPermission(session, "intake.save_draft")) {
      throw new Error("You do not have permission to check for duplicate Individuals.");
    }
    return this.duplicateMatchesFor(session, input, input.excludeDraftId ?? null);
  }

  async siteIndividualCount(siteId: string): Promise<number> {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find((row) => row.id === siteId && row.agencyId === session.agencyId);
    if (!site || !canActAtSite(session, site.id, this.store.db.assignments, this.store.db.individuals)) {
      throw new Error("Choose a program site you can add Individuals to.");
    }
    return countIndividualsAtSite(this.store.db.individuals, site.id);
  }

  // ===== D62: Intake drafts (mirrors save_intake_draft / list_intake_drafts /
  // discard_intake_draft in 20261218180000). Drafts never enter
  // db.individuals, so no roster, count, score or obligation sees them.
  private intakeDraftVisible(session: SessionUser, row: LocalIntakeDraftRow) {
    return (
      row.agencyId === session.agencyId &&
      row.status === "draft" &&
      (!row.siteId ||
        canActAtSite(session, row.siteId, this.store.db.assignments, this.store.db.individuals))
    );
  }

  private intakeDraftView(row: LocalIntakeDraftRow, session?: SessionUser): IntakeDraft {
    const name = (id: string | null) =>
      (id && this.store.db.profiles.find((p) => p.id === id)?.fullName) || "";
    return {
      id: row.id,
      agencyId: row.agencyId,
      siteId: row.siteId,
      siteName: (row.siteId && this.store.db.sites.find((s) => s.id === row.siteId)?.name) || "",
      fields: { ...row.fields },
      startedBy: row.startedBy,
      startedByName: name(row.startedBy),
      startedAt: row.startedAt,
      updatedBy: row.updatedBy,
      updatedByName: name(row.updatedBy),
      updatedAt: row.updatedAt,
      duplicateConfirmation: row.duplicateConfirmedReason
        ? {
            reason: row.duplicateConfirmedReason,
            confirmedByName: name(row.duplicateConfirmedBy ?? null),
            confirmedAt: row.duplicateConfirmedAt ?? "",
          }
        : null,
      // T565: who this open draft may duplicate (mirrors intake_draft_json).
      possibleDuplicates:
        session && row.status === "draft" && intakeDuplicateCheckable(row.fields)
          ? this.duplicateMatchesFor(session, {
              fullName: row.fields.fullName,
              dateOfBirth: row.fields.dateOfBirth,
              dmhId: row.fields.dmhId,
            }, row.id)
          : [],
    };
  }

  async listIntakeDrafts(): Promise<IntakeDraft[]> {
    const session = assertSession(this.store);
    if (!hasPermission(session, "intake.save_draft") && !hasPermission(session, "intake.activate")) {
      throw new Error("You do not have permission to see intake drafts.");
    }
    return (this.store.db.intakeDrafts ?? [])
      .filter((row) => this.intakeDraftVisible(session, row))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map((row) => this.intakeDraftView(row, session));
  }

  async saveIntakeDraft(input: {
    id?: string | null;
    fields: Partial<IntakeDraftFields>;
    expectedUpdatedAt?: string | null;
    duplicateConfirmation?: string;
  }): Promise<IntakeDraft> {
    const session = assertSession(this.store);
    if (!hasPermission(session, "intake.save_draft")) {
      throw new Error("You do not have permission to save intake drafts.");
    }
    const fields = normalizeIntakeDraftFields(input.fields as Record<string, unknown>);
    const problem = intakeDraftSaveProblem(fields, centralTodayIso());
    if (problem) throw new Error(problem);
    if (fields.siteId) {
      const site = this.store.db.sites.find(
        (row) => row.id === fields.siteId && row.agencyId === session.agencyId,
      );
      if (!site || !canActAtSite(session, site.id, this.store.db.assignments, this.store.db.individuals)) {
        throw new Error("Choose a program site you can add Individuals to.");
      }
    }
    const drafts = (this.store.db.intakeDrafts ??= []);
    const existing = input.id
      ? drafts.find((d) => d.id === input.id && this.intakeDraftVisible(session, d))
      : undefined;
    if (input.id) {
      if (!existing) {
        throw new Error("That intake draft was not found. It may have been activated or discarded.");
      }
      if (!input.expectedUpdatedAt || input.expectedUpdatedAt !== existing.updatedAt) {
        throw new Error("Someone else saved this intake draft after you opened it. Reopen it from Intake drafts to see the latest, then make your changes.");
      }
    }
    // T522: the same duplicate gate as activation (mirrors save_intake_draft
    // in 20261219150000) once the draft names someone.
    const duplicates = intakeDuplicateCheckable(fields)
      ? this.duplicateMatchesFor(session, {
          fullName: fields.fullName,
          dateOfBirth: fields.dateOfBirth,
          dmhId: fields.dmhId,
        }, input.id ?? null)
      : [];
    const duplicateReason = input.duplicateConfirmation?.trim() ?? "";
    let confirmation: Pick<LocalIntakeDraftRow,
      "duplicateConfirmedReason" | "duplicateConfirmedBy" | "duplicateConfirmedAt" | "duplicateConfirmedKey"> = {
      duplicateConfirmedReason: null,
      duplicateConfirmedBy: null,
      duplicateConfirmedAt: null,
      duplicateConfirmedKey: null,
    };
    let newlyConfirmed = false;
    if (duplicates.length > 0) {
      const key = intakeDuplicateKey(fields);
      if (duplicateReason) {
        if (duplicateReason.length < DUPLICATE_REASON_MIN) {
          throw new Error("Say how you know this is a different person (at least 5 characters).");
        }
        confirmation = {
          duplicateConfirmedReason: duplicateReason,
          duplicateConfirmedBy: session.userId,
          duplicateConfirmedAt: new Date().toISOString(),
          duplicateConfirmedKey: key,
        };
        newlyConfirmed = true;
      } else if (existing?.duplicateConfirmedReason && existing.duplicateConfirmedKey === key) {
        confirmation = {
          duplicateConfirmedReason: existing.duplicateConfirmedReason,
          duplicateConfirmedBy: existing.duplicateConfirmedBy ?? null,
          duplicateConfirmedAt: existing.duplicateConfirmedAt ?? null,
          duplicateConfirmedKey: existing.duplicateConfirmedKey,
        };
      } else {
        throw new PossibleDuplicateError(duplicates);
      }
    }
    const now = new Date().toISOString();
    let row: LocalIntakeDraftRow;
    if (!input.id) {
      row = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        siteId: fields.siteId || null,
        fields,
        status: "draft",
        startedBy: session.userId,
        startedAt: now,
        updatedBy: session.userId,
        updatedAt: now,
        activatedIndividualId: null,
        activatedBy: null,
        activatedAt: null,
        ...confirmation,
      };
      drafts.push(row);
      log(this.store, session, "intake_draft.created",
        `${session.fullName} started an intake draft.`, "intake_draft", row.id,
        { intake_draft_id: row.id, site_id: row.siteId });
    } else {
      const found = existing!;
      // A strictly newer version even within the same millisecond, so the
      // concurrency check above can always tell two saves apart.
      const version =
        now > found.updatedAt ? now : new Date(Date.parse(found.updatedAt) + 1).toISOString();
      Object.assign(found, {
        fields,
        siteId: fields.siteId || null,
        updatedBy: session.userId,
        updatedAt: version,
        ...confirmation,
      });
      row = found;
      log(this.store, session, "intake_draft.updated",
        `${session.fullName} saved changes to an intake draft.`, "intake_draft", row.id,
        { intake_draft_id: row.id, site_id: row.siteId, started_by: row.startedBy });
    }
    if (newlyConfirmed) {
      log(this.store, session, INTAKE_DRAFT_DUPLICATE_CONFIRMED_ACTION,
        `${session.fullName} saved an intake draft confirmed as a different person from ${duplicates.length} possible duplicate${duplicates.length === 1 ? "" : "s"}. Reason: ${duplicateReason}`,
        "intake_draft", row.id,
        {
          intake_draft_id: row.id,
          matches: duplicates.map((match) =>
            match.kind === "draft"
              ? { intake_draft_id: match.draftId, match: match.reason }
              : { individual_id: match.individualId, match: match.reason }),
          reason: duplicateReason,
        });
    }
    await persistMeta(this.store);
    return this.intakeDraftView(row, session);
  }

  async discardIntakeDraft(id: string): Promise<void> {
    const session = assertSession(this.store);
    if (!hasPermission(session, "intake.save_draft")) {
      throw new Error("You do not have permission to discard intake drafts.");
    }
    const drafts = this.store.db.intakeDrafts ?? [];
    const index = drafts.findIndex((d) => d.id === id && this.intakeDraftVisible(session, d));
    if (index < 0) {
      throw new Error("That intake draft was not found. It may have been activated or discarded.");
    }
    const [row] = drafts.splice(index, 1);
    log(this.store, session, "intake_draft.discarded",
      `${session.fullName} discarded an intake draft.`, "intake_draft", row.id,
      { intake_draft_id: row.id, site_id: row.siteId, started_by: row.startedBy, started_at: row.startedAt });
    await persistMeta(this.store);
  }

  /** T455: mirror of public.transfer_individual's caller checks. */
  private transferPersonForCaller(session: SessionUser, individualId: string) {
    const person = this.store.db.individuals.find(
      (row) => row.id === individualId && row.agencyId === session.agencyId,
    );
    if (!person) throw new Error("That person was not found in your access.");
    if (!canTransferIndividual(session)) {
      throw new Error("You don't have permission to move people between houses.");
    }
    if (!canReadIndividual(session, person, this.store.db.assignments, this.store.db.individuals)) {
      throw new Error("That person was not found in your access.");
    }
    if (isDischarged(person)) {
      throw new Error("This person has been discharged. Re-admit them to a house instead.");
    }
    return person;
  }

  /** T455: staff who work at a house (home house or house-level assignment). */
  private houseStaffCount(agencyId: string, siteId: string) {
    const today = todayIso();
    const active = new Set(
      this.store.db.memberships
        .filter((m) => m.agencyId === agencyId && (!m.expiresOn || m.expiresOn >= today))
        .map((m) => m.userId),
    );
    const ids = new Set<string>();
    for (const m of this.store.db.memberships) {
      if (m.agencyId === agencyId && m.siteId === siteId && active.has(m.userId)) ids.add(m.userId);
    }
    for (const a of this.store.db.assignments) {
      if (a.agencyId === agencyId && a.siteId === siteId && !a.individualId && active.has(a.userId)) {
        ids.add(a.userId);
      }
    }
    return ids.size;
  }

  async previewIndividualTransfer(individualId: string): Promise<TransferPreview> {
    const session = assertSession(this.store);
    const person = this.transferPersonForCaller(session, individualId);
    const db = this.store.db;
    const from = db.sites.find((row) => row.id === person.siteId);
    const mine = <T extends { individualId?: string | null }>(rows: readonly T[] | undefined) =>
      (rows ?? []).filter((row) => row.individualId === person.id);
    return {
      individualId: person.id,
      fromSiteId: person.siteId,
      fromSiteName: from?.name ?? "",
      sites: db.sites
        .filter((row) => row.agencyId === person.agencyId && row.id !== person.siteId)
        .map((site) =>
          transferSiteOption({
            id: site.id,
            name: site.name,
            people: countIndividualsAtSite(
              db.individuals.filter((row) => row.agencyId === person.agencyId),
              site.id,
            ),
            staff: this.houseStaffCount(person.agencyId, site.id),
            agencyCode: session.agencyCode,
          }),
        )
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
      moves: {
        medications: mine(db.medications).length,
        consents: new Set(mine(db.consents).map((row) => row.typeId)).size,
        documents: mine(db.documentUploads).length + mine(db.chartFiles).length,
        lifeEvents: mine(db.lifeEvents).filter((row) => row.voidedAt === null).length,
        openItems:
          mine(db.gerReports).filter(
            (row) =>
              ["draft", "submitted", "returned"].includes(row.status) ||
              ["unaddressed", "in_progress"].includes(row.resolutionStatus),
          ).length + mine(db.requirements).filter((row) => row.status !== "Compliant").length,
      },
      stays: {
        personAssignments: db.assignments.filter((row) => row.individualId === person.id).length,
        delegations: mine(db.individualDelegationAssignments).filter((row) => row.status === "assigned").length,
      },
    };
  }

  async transferIndividual(input: TransferInput): Promise<TransferResult> {
    const session = assertSession(this.store);
    const person = this.transferPersonForCaller(session, input.individualId);
    const reasonProblem = transferReasonProblem(input.reason);
    if (reasonProblem) throw new Error(reasonProblem);
    const reason = cleanTransferReason(input.reason);
    const db = this.store.db;
    const to = db.sites.find((row) => row.id === input.toSiteId && row.agencyId === person.agencyId);
    if (!to) throw new Error("Choose a house in your agency.");
    if (to.id === person.siteId) throw new Error(`This person already lives at ${to.name}.`);
    const from = db.sites.find((row) => row.id === person.siteId) ?? null;
    const option = transferSiteOption({
      id: to.id,
      name: to.name,
      people: countIndividualsAtSite(db.individuals.filter((row) => row.agencyId === person.agencyId), to.id),
      staff: 0,
      agencyCode: session.agencyCode,
    });
    if (option.full) throw new Error(houseFullMessage(to.name, option.people, option.cap));

    // One synchronous step (the local store's "transaction").
    person.siteId = to.id;
    let requirements = 0;
    let documentUploads = 0;
    let lifeEvents = 0;
    for (const row of db.requirements) {
      if (row.individualId === person.id && row.siteId !== to.id) { row.siteId = to.id; requirements += 1; }
    }
    for (const row of db.documentUploads) {
      if (row.individualId === person.id && row.siteId !== to.id) { row.siteId = to.id; documentUploads += 1; }
    }
    for (const row of db.lifeEvents ?? []) {
      if (row.individualId === person.id && row.siteId !== to.id) { row.siteId = to.id; lifeEvents += 1; }
    }
    const moved = { requirements, documentUploads, lifeEvents, ispPrograms: 0 };
    const transferId = crypto.randomUUID();
    log(
      this.store,
      session,
      "individual.transferred",
      `${session.fullName} moved a person from ${from?.name ?? "their house"} to ${to.name}. Reason: ${reason}`,
      "individual",
      person.id,
      {
        transfer_id: transferId,
        from_site_id: from?.id ?? null,
        from_site_name: from?.name ?? "",
        to_site_id: to.id,
        to_site_name: to.name,
        reason,
        moved: {
          requirements,
          document_uploads: documentUploads,
          life_events: lifeEvents,
          isp_programs: 0,
        },
      },
    );
    await persistMeta(this.store);
    return {
      transferId,
      individualId: person.id,
      fromSiteId: from?.id ?? "",
      fromSiteName: from?.name ?? "",
      toSiteId: to.id,
      toSiteName: to.name,
      reason,
      moved,
    };
  }

  /* ------------------------------------------------------------------ */
  /* T456: discharge / re-admit (mirror of 20261219230000)               */
  /* ------------------------------------------------------------------ */

  /** T456: mirror of private.discharge_person_for_caller. */
  private dischargePersonForCaller(session: SessionUser, individualId: string) {
    const person = this.store.db.individuals.find(
      (row) => row.id === individualId && row.agencyId === session.agencyId,
    );
    if (!person) throw new Error("That person was not found in your access.");
    if (!canDischargeIndividual(session)) {
      throw new Error("You don't have permission to discharge or re-admit people.");
    }
    if (!canReadIndividual(session, person, this.store.db.assignments, this.store.db.individuals)) {
      throw new Error("That person was not found in your access.");
    }
    return person;
  }

  async previewIndividualDischarge(individualId: string): Promise<DischargePreview> {
    const session = assertSession(this.store);
    const person = this.dischargePersonForCaller(session, individualId);
    if (isDischarged(person)) throw new Error("This person has already been discharged.");
    const db = this.store.db;
    const site = db.sites.find((row) => row.id === person.siteId);
    const mine = <T extends { individualId?: string | null }>(rows: readonly T[] | undefined) =>
      (rows ?? []).filter((row) => row.individualId === person.id);
    const openItems: DischargeOpenItem[] = [
      ...mine(db.gerReports)
        .filter(
          (row) =>
            ["draft", "submitted", "returned"].includes(row.status) ||
            ["unaddressed", "in_progress"].includes(row.resolutionStatus),
        )
        .map((row): DischargeOpenItem => ({
          kind: "event_report",
          label: `Event report: ${row.eventType || "event"} (${row.eventDate})`,
          status: ["draft", "submitted", "returned"].includes(row.status) ? "Not reviewed yet" : "Not resolved yet",
        })),
      ...mine(db.requirements)
        .filter((row) => row.status !== "Compliant")
        .map((row): DischargeOpenItem => ({
          kind: "requirement",
          label: row.title,
          status: row.status === "Pending review" ? "Waiting for review" : "Not done yet",
        })),
      ...(mine(db.personalSpendingEntries).length > 0
        ? [{ kind: "personal_funds", label: "Personal funds", status: "Settle the balance and hand it over" } as DischargeOpenItem]
        : []),
    ].sort((a, b) => a.kind.localeCompare(b.kind) || a.label.localeCompare(b.label));
    return {
      individualId: person.id,
      siteId: person.siteId,
      siteName: site?.name ?? "",
      sitePeople: countIndividualsAtSite(db.individuals.filter((row) => row.agencyId === person.agencyId), person.siteId),
      siteCap: siteIndividualCap(session.agencyCode),
      closes: {
        medications: mine(db.medications).length,
        personAssignments: db.assignments.filter((row) => row.individualId === person.id).length,
        delegations: mine(db.individualDelegationAssignments).filter((row) => row.status === "assigned").length,
      },
      kept: {
        documents: mine(db.documentUploads).length + mine(db.chartFiles).length,
        notes: mine(db.shiftNotes).length,
      },
      openItems,
    };
  }

  async dischargeIndividual(input: DischargeInput): Promise<DischargeResult> {
    const session = assertSession(this.store);
    const person = this.dischargePersonForCaller(session, input.individualId);
    const problem = dischargeReasonProblem(input.reasonKey, input.note);
    if (problem) throw new Error(problem);
    if (isDischarged(person)) throw new Error("This person has already been discharged.");
    const db = this.store.db;
    const reason = dischargeReasonLabel(input.reasonKey)!;
    const note = cleanDischargeNote(input.note);
    const site = db.sites.find((row) => row.id === person.siteId) ?? null;
    const now = new Date().toISOString();

    // One synchronous step (the local store's "transaction").
    person.status = "discharged";
    const removed = db.assignments.filter((row) => row.agencyId === person.agencyId && row.individualId === person.id);
    db.assignments = db.assignments.filter((row) => !removed.includes(row));
    for (const row of removed) {
      (db.staffAssignmentHistory ??= []).push({
        id: row.id,
        agencyId: row.agencyId,
        userId: row.userId,
        individualId: row.individualId,
        siteId: row.siteId,
        removedAt: now,
        removedBy: session.userId,
        reason: "discharged",
      });
    }
    let delegations = 0;
    for (const row of db.individualDelegationAssignments ?? []) {
      if (row.individualId === person.id && row.status === "assigned") {
        row.status = "ended";
        delegations += 1;
      }
    }
    const closed = {
      personAssignments: removed.length,
      delegations,
      medications: db.medications.filter((row) => row.individualId === person.id).length,
    };
    const dischargeId = crypto.randomUUID();
    (db.individualDischarges ??= []).push({
      id: dischargeId,
      agencyId: person.agencyId,
      individualId: person.id,
      kind: "discharged",
      reasonKey: input.reasonKey,
      reasonLabel: reason,
      note,
      siteId: site?.id ?? null,
      siteName: site?.name ?? "",
      actedBy: session.userId,
      actedByName: session.fullName,
      createdAt: now,
    });
    // T533: the person's unread notices stop counting (badges, bell
    // worklists); read ones stay as history. Event reports are exempt.
    const relatedIds = rowIdsForPerson(db, person.id);
    for (const row of db.notifications ?? []) {
      if (row.agencyId === person.agencyId && !row.readAt &&
          isNoticeAboutDischargedPerson(row, person.id, relatedIds)) row.readAt = now;
    }
    // Activity gets actor, house and reason only; the note stays on the
    // discharge history row (archive readers), never in the shared log.
    log(
      this.store,
      session,
      "individual.discharged",
      `${session.fullName} discharged a person from ${site?.name ?? "their house"}. Reason: ${reason}`,
      "individual",
      person.id,
      {
        discharge_id: dischargeId,
        site_id: site?.id ?? null,
        site_name: site?.name ?? "",
        reason_key: input.reasonKey,
        reason,
        closed: {
          person_assignments: closed.personAssignments,
          delegations: closed.delegations,
          medications: closed.medications,
        },
      },
    );
    await persistMeta(this.store);
    return {
      dischargeId,
      individualId: person.id,
      siteId: site?.id ?? "",
      siteName: site?.name ?? "",
      reasonKey: input.reasonKey,
      reason,
      note,
      closed,
    };
  }

  async previewIndividualReadmission(individualId: string): Promise<ReadmitPreview> {
    const session = assertSession(this.store);
    const person = this.dischargePersonForCaller(session, individualId);
    if (!isDischarged(person)) throw new Error("This person is already active.");
    const db = this.store.db;
    const agencyPeople = db.individuals.filter((row) => row.agencyId === person.agencyId);
    return {
      individualId: person.id,
      lastSiteId: person.siteId,
      lastSiteName: db.sites.find((row) => row.id === person.siteId)?.name ?? "",
      sites: db.sites
        .filter((row) => row.agencyId === person.agencyId)
        .map((site) =>
          readmitSiteOption({
            id: site.id,
            name: site.name,
            people: countIndividualsAtSite(agencyPeople, site.id),
            staff: this.houseStaffCount(person.agencyId, site.id),
            agencyCode: session.agencyCode,
          }),
        )
        .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)),
    };
  }

  async readmitIndividual(input: ReadmitInput): Promise<ReadmitResult> {
    const session = assertSession(this.store);
    const person = this.dischargePersonForCaller(session, input.individualId);
    const problem = readmitNoteProblem(input.note);
    if (problem) throw new Error(problem);
    if (!isDischarged(person)) throw new Error("This person is already active.");
    const db = this.store.db;
    const to = db.sites.find((row) => row.id === input.siteId && row.agencyId === person.agencyId);
    if (!to) throw new Error("Choose a house in your agency.");
    const option = readmitSiteOption({
      id: to.id,
      name: to.name,
      people: countIndividualsAtSite(db.individuals.filter((row) => row.agencyId === person.agencyId), to.id),
      staff: 0,
      agencyCode: session.agencyCode,
    });
    if (option.full) throw new Error(houseFullMessage(to.name, option.people, option.cap));
    const note = cleanDischargeNote(input.note);

    person.status = "active";
    person.siteId = to.id;
    // A different house: the same re-stamp as a move (T455).
    for (const row of db.requirements) {
      if (row.individualId === person.id && row.siteId !== to.id) row.siteId = to.id;
    }
    for (const row of db.documentUploads) {
      if (row.individualId === person.id && row.siteId !== to.id) row.siteId = to.id;
    }
    for (const row of db.lifeEvents ?? []) {
      if (row.individualId === person.id && row.siteId !== to.id) row.siteId = to.id;
    }
    const dischargeId = crypto.randomUUID();
    (db.individualDischarges ??= []).push({
      id: dischargeId,
      agencyId: person.agencyId,
      individualId: person.id,
      kind: "readmitted",
      reasonKey: null,
      reasonLabel: "",
      note,
      siteId: to.id,
      siteName: to.name,
      actedBy: session.userId,
      actedByName: session.fullName,
      createdAt: new Date().toISOString(),
    });
    log(
      this.store,
      session,
      "individual.readmitted",
      `${session.fullName} re-admitted a person to ${to.name}.`,
      "individual",
      person.id,
      { discharge_id: dischargeId, site_id: to.id, site_name: to.name },
    );
    this.applyDefaultAdmissionOwner(session, person);
    await persistMeta(this.store);
    return { dischargeId, individualId: person.id, siteId: to.id, siteName: to.name, note };
  }

  async listDischargeHistory(individualId: string): Promise<DischargeHistoryRow[]> {
    const session = assertSession(this.store);
    accessibleIndividual(this.store, session, individualId);
    // T536: the history (with its notes) is for archive readers only, on the
    // archived chart and on the active chart after a re-admission — the
    // individual_discharges_select policy (20261220100000).
    if (!canReadDischarged(session)) return [];
    return (this.store.db.individualDischarges ?? [])
      .filter((row) => row.individualId === individualId && row.agencyId === session.agencyId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((row) => ({
        id: row.id,
        kind: row.kind,
        reasonLabel: row.reasonLabel,
        note: row.note,
        siteName: row.siteName,
        actedByName: row.actedByName,
        createdAt: row.createdAt,
      }));
  }

  async listAppointments(individualId: string): Promise<Appointment[]> {
    const session = assertSession(this.store);
    accessibleIndividual(this.store, session, individualId);
    return visibleAppointments(
      (this.store.db.appointments ?? []).filter((row) => row.agencyId === session.agencyId && row.individualId === individualId),
      canManageAppointments(session.roleKey),
    );
  }

  async createAppointment(input: AppointmentDraft & { individualId: string }) {
    const session = assertSession(this.store);
    if (!canManageAppointments(session.roleKey)) {
      throw new Error("You cannot create or edit appointments.");
    }
    const person = accessibleIndividual(this.store, session, input.individualId);
    const draft = validateAppointmentDraft(input);
    ensurePlanCollections(this.store);
    this.assertFollowUpLink(session.agencyId, person.id, null, draft.followUpForFormId);
    const overlap = await this.assertAppointmentFree(draft, person.id, null, input.overlapConfirmed);
    const now = new Date().toISOString();
    const row: Appointment = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: person.id,
      ...draft,
      specialty: draft.specialty ?? "",
      reason: draft.reason ?? "",
      visitAddress: draft.visitAddress ?? "",
      followUpForFormId: draft.followUpForFormId ?? null,
      ...blankAppointmentStamps(session, now),
    };
    this.store.db.appointments.push(row);
    log(
      this.store,
      session,
      "appointment.created",
      `${draft.consultant} for ${person.fullName}`,
      "appointment",
      row.id,
    );
    if (overlap) this.logAppointmentOverlap(session, row);
    await this.notifyAppointment(session, "appointment.scheduled", row);
    await persistMeta(this.store);
    return { id: row.id };
  }

  /**
   * X6: the follow-up a visit books must be one asked for on this
   * Individual's chart, and not the visit's own form. Mirrors
   * private.appointment_follow_up_link.
   */
  private assertFollowUpLink(
    agencyId: string,
    individualId: string,
    appointmentId: string | null,
    formId: string | null | undefined,
  ) {
    if (!formId) return;
    const form = (this.store.db.consultationForms ?? []).find((row) => row.id === formId);
    if (
      !form ||
      form.agencyId !== agencyId ||
      form.individualId !== individualId ||
      form.followUpRequired !== true
    ) {
      throw new Error("That follow-up is not on this Individual's chart.");
    }
    if (appointmentId && form.appointmentId === appointmentId) {
      throw new Error("A visit cannot be the follow-up to itself.");
    }
  }

  async updateAppointment(appointmentId: string, patch: AppointmentDraft) {
    const session = assertSession(this.store);
    if (!canManageAppointments(session.roleKey)) {
      throw new Error("You cannot create or edit appointments.");
    }
    ensurePlanCollections(this.store);
    const row = this.store.db.appointments.find(
      (item) => item.id === appointmentId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Appointment not found.");
    if (isAppointmentRemoved(row)) throw new Error("That appointment was already removed.");
    accessibleIndividual(this.store, session, row.individualId);
    const draft = validateAppointmentDraft(patch);
    if (draft.followUpForFormId !== undefined && draft.followUpForFormId !== (row.followUpForFormId ?? null)) {
      this.assertFollowUpLink(session.agencyId, row.individualId, row.id, draft.followUpForFormId);
    }
    const detail = appointmentChangeDetail(row, draft);
    const before = { ...row };
    const { appointmentMoved, visitRetimed } = await import("./appointmentSafeguards");
    const overlap =
      visitRetimed(before, draft) && (await this.assertAppointmentFree(draft, row.individualId, row.id, patch.overlapConfirmed));
    const now = new Date().toISOString();
    Object.assign(row, draft, {
      updatedBy: session.userId,
      updatedByName: session.fullName,
      updatedAt: now,
    });
    log(this.store, session, "appointment.updated", detail, "appointment", row.id);
    if (overlap) this.logAppointmentOverlap(session, row);
    if (appointmentMoved(before, row)) await this.notifyAppointment(session, "appointment.changed", row, before);
    await persistMeta(this.store);
  }

  /**
   * T687, mirroring private.appointment_guard: refuses a second visit for
   * one Individual at the same time unless it was confirmed. True when a
   * confirmed overlap is being saved.
   */
  private async assertAppointmentFree(
    draft: AppointmentDraft,
    individualId: string,
    ownId: string | null,
    confirmed = false,
  ): Promise<boolean> {
    const { AppointmentOverlapError, appointmentOverlapRefusal, visitsOverlap } = await import("./appointmentSafeguards");
    const clash = this.store.db.appointments.find(
      (item) =>
        item.individualId === individualId && item.id !== ownId && !isAppointmentRemoved(item) && visitsOverlap(item, draft),
    );
    if (clash && !confirmed) throw new AppointmentOverlapError(appointmentOverlapRefusal(clash));
    return Boolean(clash);
  }

  private logAppointmentOverlap(session: SessionUser, row: Appointment) {
    log(
      this.store,
      session,
      "appointment.overlap_confirmed",
      `Saved at the same time as another appointment: ${row.consultant} on ${row.startsOn}`,
      "appointment",
      row.id,
    );
  }

  /** T688, mirroring private.appointment_after_write: tell staff on save. */
  private async notifyAppointment(
    session: SessionUser,
    type: import("./appointmentSafeguards").AppointmentNoticeType,
    row: Appointment,
    before?: Appointment,
  ) {
    const { APPOINTMENT_FALLBACK_LINE, appointmentAudience, appointmentFallbackAudience, appointmentNotice } =
      await import("./appointmentSafeguards");
    const { appointmentSpan } = await import("./appointmentReminders");
    const person = this.store.db.individuals.find((item) => item.id === row.individualId);
    const visits = before ? [row, before] : [row];
    const spans = visits.map(appointmentSpan);
    if (!person || person.status === "discharged" || row.completedAt) return;
    if (Math.max(...spans.map((span) => span.endMs)) <= Date.now()) return;
    const { createHrStore } = await import("./hrStore");
    const day = 86_400_000;
    const shifts = await createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey })
      .listShifts(
        new Date(Math.min(...spans.map((span) => span.startMs)) - 2 * day).toISOString(),
        new Date(Math.max(...spans.map((span) => span.endMs)) + 2 * day).toISOString(),
      )
      .catch(() => [] as import("./hr").HrShift[]);
    const told = new Set(
      visits.flatMap((visit) =>
        appointmentAudience({
          visit,
          siteId: person.siteId,
          memberships: this.store.db.memberships,
          assignments: this.store.db.assignments,
          shifts,
          today: centralTodayIso(),
        }),
      ),
    );
    told.delete(session.userId);
    const notice = appointmentNotice(type, person.fullName, row, before);
    if (told.size === 0) {
      notice.body += ` ${APPOINTMENT_FALLBACK_LINE}`;
      appointmentFallbackAudience({
        agencyId: session.agencyId, actorId: session.userId, memberships: this.store.db.memberships, today: centralTodayIso(),
      }).forEach((userId) => told.add(userId));
    }
    for (const userId of told) {
      this.pushRecognitionNotification({
        agencyId: session.agencyId,
        userId,
        roleKey: null,
        type,
        ...notice,
        deepLink: `/plans/${encodeURIComponent(row.individualId)}#chart-appointments`,
        entityType: "appointment",
        entityId: row.id,
        dedupeKey: `${type}:${row.id}:${userId}:${crypto.randomUUID()}`,
      });
    }
  }

  async deleteAppointment(appointmentId: string) {
    const session = assertSession(this.store);
    if (!canManageAppointments(session.roleKey)) {
      throw new Error("You cannot create or edit appointments.");
    }
    ensurePlanCollections(this.store);
    const row = this.store.db.appointments.find(
      (item) => item.id === appointmentId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Appointment not found.");
    if (isAppointmentRemoved(row)) throw new Error("That appointment was already removed.");
    accessibleIndividual(this.store, session, row.individualId);
    const now = new Date().toISOString();
    row.deletedBy = session.userId;
    row.deletedByName = session.fullName;
    row.deletedAt = now;
    log(
      this.store,
      session,
      "appointment.deleted",
      `${row.consultant} appointment removed`,
      "appointment",
      appointmentId,
    );
    await this.notifyAppointment(session, "appointment.cancelled", row);
    await persistMeta(this.store);
  }

  async completeAppointment(input: {
    appointmentId: string;
    file: File;
    comments?: string;
  }) {
    const session = assertSession(this.store);
    if (!canCompleteAppointments(session.roleKey)) {
      throw new Error("You cannot complete this appointment.");
    }
    ensurePlanCollections(this.store);
    const row = this.store.db.appointments.find(
      (item) => item.id === input.appointmentId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Appointment not found.");
    if (isAppointmentRemoved(row)) throw new Error("That appointment was already removed.");
    if (row.completedAt) throw new Error("That appointment is already completed.");
    assertConsultationUpload(input.file);
    const person = accessibleIndividual(this.store, session, row.individualId);
    const fileId = await saveChartFile(this.store, {
      agencyId: session.agencyId,
      individualId: person.id,
      kind: "other",
      file: input.file,
    });
    const now = new Date().toISOString();
    row.consultationFileId = fileId;
    row.visitComments = input.comments?.trim() ?? "";
    row.completedBy = session.userId;
    row.completedByName = session.fullName;
    row.completedAt = now;
    row.updatedBy = session.userId;
    row.updatedByName = session.fullName;
    row.updatedAt = now;
    log(
      this.store,
      session,
      "appointment.completed",
      `${row.consultant} visit completed for ${person.fullName} · ${input.file.name}`,
      "appointment",
      row.id,
    );
    await persistMeta(this.store);
  }

  async updateIndividualAllergies(individualId: string, allergies: Allergy[]) {
    const session = assertSession(this.store);
    if (!canEditAllergies(session.roleKey)) {
      throw new Error("You cannot edit allergies.");
    }
    const person = accessibleIndividual(this.store, session, individualId);
    const current = normalizeProfile(person, person.profile);
    const nextAllergies = normalizeAllergies(allergies);
    // T167: an untouched save records nothing — no stamp bump, no audit row.
    if (allergiesUnchanged(current.allergies, nextAllergies)) return;
    const now = new Date().toISOString();
    person.profile = {
      ...current,
      allergies: nextAllergies,
      allergiesStamp: nextAllergiesStamp(current.allergiesStamp, session, now),
    };
    log(
      this.store,
      session,
      "allergies.updated",
      allergiesChangeDetail(current.allergies, nextAllergies),
      "individual",
      person.id,
    );
    await persistMeta(this.store);
  }
  async getConsultationForm(appointmentId: string): Promise<ConsultationForm | null> {
    const session = assertSession(this.store);
    if (!canSeeAppointments(session.roleKey)) {
      throw new Error("You cannot view Health records.");
    }
    ensurePlanCollections(this.store);
    const row = this.store.db.appointments.find(
      (item) => item.id === appointmentId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Appointment not found.");
    accessibleIndividual(this.store, session, row.individualId);
    return (
      (this.store.db.consultationForms ?? []).find(
        (form) => form.appointmentId === appointmentId && form.agencyId === session.agencyId,
      ) ?? null
    );
  }

  async saveConsultationForm(input: SaveConsultationFormInput): Promise<ConsultationForm> {
    const session = assertSession(this.store);
    if (!canCompleteAppointments(session.roleKey)) {
      throw new Error("You cannot fill in this consultation form.");
    }
    ensurePlanCollections(this.store);
    const row = this.store.db.appointments.find(
      (item) => item.id === input.appointmentId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Appointment not found.");
    if (isAppointmentRemoved(row)) throw new Error("That appointment was removed.");
    const person = accessibleIndividual(this.store, session, row.individualId);
    const clean = validateConsultationForm(input, this.agencyOperatingRules());
    this.store.db.consultationForms = this.store.db.consultationForms ?? [];
    const forms = this.store.db.consultationForms;
    const existing = forms.find((form) => form.appointmentId === row.id);
    if (existing?.status === "signed") {
      throw new Error("This consultation form is signed and can no longer be changed.");
    }
    const now = new Date().toISOString();
    const signed = clean.status === "signed";
    const { appointmentId: _appointmentId, status: _status, ...fields } = clean;
    const next: ConsultationForm = {
      id: existing?.id ?? crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: row.individualId,
      appointmentId: row.id,
      ...fields,
      status: clean.status,
      filledBy: existing?.filledBy ?? session.userId,
      filledByName: existing?.filledByName ?? session.fullName,
      signedBy: signed ? session.userId : "",
      signedByName: signed ? session.fullName : "",
      signedAt: signed ? now : null,
      createdAt: existing?.createdAt ?? now,
      updatedByName: session.fullName,
      updatedAt: now,
    };
    if (existing) forms.splice(forms.indexOf(existing), 1, next);
    else forms.push(next);
    log(
      this.store,
      session,
      signed ? "consultation_form.signed" : "consultation_form.saved",
      consultationAuditDetail(row.consultant, person.fullName, clean.status),
      "appointment",
      row.id,
    );
    await persistMeta(this.store);
    return next;
  }

  async listAppointmentFollowUps(
    individualId?: string,
    options: { includeBooked?: boolean } = {},
  ): Promise<AppointmentFollowUp[]> {
    const session = assertSession(this.store);
    if (!canSeeAppointments(session.roleKey)) return [];
    ensurePlanCollections(this.store);
    const readable = (id: string) => {
      if (individualId && id !== individualId) return false;
      const person = this.store.db.individuals.find((row) => row.id === id);
      return Boolean(
        person &&
          person.agencyId === session.agencyId &&
          canReadIndividual(session, person, this.store.db.assignments, this.store.db.individuals),
      );
    };
    return appointmentFollowUps(
      (this.store.db.consultationForms ?? []).filter(
        (form) => form.agencyId === session.agencyId && readable(form.individualId),
      ),
      this.store.db.appointments.filter(
        (row) => row.agencyId === session.agencyId && readable(row.individualId),
      ),
      options,
    );
  }

  async recordConsultationPacketGenerated(appointmentId: string) {
    const session = assertSession(this.store);
    if (!canSeeAppointments(session.roleKey)) {
      throw new Error("You cannot view Health records.");
    }
    ensurePlanCollections(this.store);
    const row = this.store.db.appointments.find(
      (item) => item.id === appointmentId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Appointment not found.");
    if (isAppointmentRemoved(row) && !canManageAppointments(session.roleKey)) {
      throw new Error("Appointment not found.");
    }
    accessibleIndividual(this.store, session, row.individualId);
    const person = this.store.db.individuals.find((item) => item.id === row.individualId);
    log(
      this.store,
      session,
      "consultation_packet.generated",
      `${row.consultant} packet for ${person?.fullName ?? "Individual"}`,
      "appointment",
      row.id,
    );
    await persistMeta(this.store);
  }

  async resetWorkspace() {
    // Wave 7N (batches 76/78): the reset is destructive and
    // workspace-level — administrators only, enforced here at the data
    // boundary as well as in the Settings UI (canResetSampleWorkspace).
    // HostedApi refuses it for everyone.
    const session = assertSession(this.store);
    if (session.roleKey !== "administrator") {
      throw new Error("Only an administrator can reset the sample workspace.");
    }
    this.store.db = this.store === browserStore ? demoSeed() : cloneSeed();
    this.store.files.clear();
    this.store.sessionUserId = null;
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(META_KEY);
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(FILE_PREFIX)) localStorage.removeItem(key);
      }
    }
    hydrated = true;
  }
  // ===== LIFEPATH-P2 IMPL (training engine) =====
  /**
   * In-memory collections for the training engine. Stored as plain properties
   * on store.db (outside the shared LocalDatabase shape so seed.ts is untouched);
   * lazily initialized and serialized by persistMeta like everything else.
   */
  private p2Collections(): {
    trainingRequirements: TrainingRequirement[];
    trainingSignoffs: TrainingSignoff[];
    trainingCountersignatures: TrainingCountersignature[];
    trainingLegacyLineSignoffs: Record<string, LegacyLineSignoffInput & { initialedAt: string }>;
    trainingLegacyChecklistMarks: Record<string, { staffMark?: string; hmMark?: string }>;
    trainingSessions: TrainingSession[];
    trainingSheetReturns: TrainingSheetReturn[];
    trainingSheetRecords: TrainingSheetRecord[];
    trainingTemplateVersions: TrainingTemplateSettings[];
    trainingHoursWaivers: TrainingHoursWaiver[];
    trainingCourses: TrainingCourse[];
    trainingCourseAssignments: TrainingCourseAssignment[];
    trainingCourseCompletions: TrainingCourseCompletion[];
  } {
    const db = this.store.db as unknown as {
      trainingRequirements?: TrainingRequirement[];
      trainingSignoffs?: TrainingSignoff[];
      trainingCountersignatures?: TrainingCountersignature[];
      trainingLegacyLineSignoffs?: Record<string, LegacyLineSignoffInput & { initialedAt: string }>;
      trainingLegacyChecklistMarks?: Record<string, { staffMark?: string; hmMark?: string }>;
      trainingSessions?: TrainingSession[];
      trainingSheetReturns?: TrainingSheetReturn[];
      trainingSheetRecords?: TrainingSheetRecord[];
      trainingTemplateVersions?: TrainingTemplateSettings[];
      trainingHoursWaivers?: TrainingHoursWaiver[];
      trainingCourses?: TrainingCourse[];
      trainingCourseAssignments?: TrainingCourseAssignment[];
      trainingCourseCompletions?: TrainingCourseCompletion[];
    };
    db.trainingRequirements ??= [];
    db.trainingSignoffs ??= [];
    db.trainingCountersignatures ??= [];
    db.trainingLegacyLineSignoffs ??= {};
    db.trainingLegacyChecklistMarks ??= {};
    db.trainingSessions ??= [];
    db.trainingSheetReturns ??= [];
    db.trainingSheetRecords ??= [];
    db.trainingTemplateVersions ??= [];
    db.trainingHoursWaivers ??= [];
    db.trainingCourses ??= [];
    db.trainingCourseAssignments ??= [];
    db.trainingCourseCompletions ??= [];
    return db as ReturnType<LocalApi["p2Collections"]>;
  }

  /** The agency's current checklist template (built-in when none saved). */
  private p2Template(agencyId: string): TrainingTemplateSettings {
    const versions = this.p2Collections().trainingTemplateVersions.filter(
      (row) => row.agencyId === agencyId,
    );
    return versions.sort((a, b) => b.version - a.version)[0] ?? builtInTemplate(agencyId);
  }

  /** The agency's in-ratio hour minimums (rule store; defaults 20 / 8). */
  private p2ChecklistDueOn(agencyId: string): string {
    const rules = new LocalRulesStore({
      userId: "training",
      fullName: "Training",
      isOperator: false,
      adminOfAgencyId: null,
      memberOfAgencyIds: [agencyId],
    });
    return trainingDueOnFrom(rules.effectiveNow(agencyId), todayIso());
  }

  private p2HourRules(agencyId: string) {
    const rules = new LocalRulesStore({
      userId: "training",
      fullName: "Training",
      isOperator: false,
      adminOfAgencyId: null,
      memberOfAgencyIds: [agencyId],
    });
    return trainingHourRulesFrom(rules.effectiveNow(agencyId));
  }

  /**
   * A countersignature row on (user, site) is cleared when new lines land on
   * the sheet: the new lines must be acknowledged and the sheet signed
   * again. An approved sheet's frozen record stays. Mirrors the hosted
   * training_lines_reopen_sheet trigger.
   */
  private p2ReopenSheetForNewLines(
    agencyId: string,
    userId: string,
    siteId: string,
    actor: SessionUser | null,
  ) {
    const coll = this.p2Collections();
    const index = coll.trainingCountersignatures.findIndex(
      (row) => row.agencyId === agencyId && row.userId === userId && row.siteId === siteId,
    );
    if (index < 0) return;
    const [removed] = coll.trainingCountersignatures.splice(index, 1);
    const sigColl = this.sigCollections();
    sigColl.signatureEvents = sigColl.signatureEvents.filter(
      (row) =>
        !(
          row.agencyId === agencyId &&
          row.documentType === "training_checklist" &&
          row.documentId === trainingChecklistDocId(userId, siteId) &&
          (row.fieldName === "staff_sign" || row.fieldName === "hm_countersign")
        ),
    );
    if (removed.hmSignedAt) {
      this.pushRecognitionNotification({
        agencyId,
        userId,
        roleKey: null,
        type: "training.reopened",
        title: "New in-home training assigned",
        body: "New training items were added to your approved checklist. Acknowledge them and sign again.",
        deepLink: "/training",
        entityType: "training_sheet",
        entityId: removed.id,
        dedupeKey: `training.reopened:${removed.id}`,
      });
      if (actor) {
        log(
          this.store,
          actor,
          "training.sheet_reopened",
          `${ownerName(this.store, userId)}'s approved training sheet reopened for newly assigned lines; the approved record is kept`,
          "training_sheet",
          removed.id,
        );
      }
    }
  }

  /** Internal generator — no permission check; callers gate access. */
  private p2GenerateTraining(input: {
    agencyId: string;
    userId: string;
    siteId: string | null;
    individualId: string | null;
    source: TrainingRequirement["source"];
    planVersionId?: string | null;
    delegationId?: string | null;
    topicIds: string[];
    dueOn?: string | null;
  }): TrainingRequirement[] {
    const coll = this.p2Collections();
    const now = new Date().toISOString();
    const created: TrainingRequirement[] = [];
    const template = this.p2Template(input.agencyId);
    const individualName = input.individualId
      ? (this.store.db.individuals.find((row) => row.id === input.individualId)?.fullName ?? null)
      : null;
    for (const topicId of input.topicIds) {
      if (!TRAINING_TOPIC_BY_ID[topicId]) continue;
      const duplicate = coll.trainingRequirements.some(
        (row) =>
          row.agencyId === input.agencyId &&
          row.userId === input.userId &&
          row.topicId === topicId &&
          (row.siteId ?? null) === (input.siteId ?? null) &&
          (row.individualId ?? null) === (input.individualId ?? null),
      );
      if (duplicate) continue;
      const row: TrainingRequirement = {
        id: crypto.randomUUID(),
        agencyId: input.agencyId,
        userId: input.userId,
        topicId,
        individualId: input.individualId ?? null,
        siteId: input.siteId ?? null,
        source: input.source,
        planVersionId: input.planVersionId ?? null,
        delegationId: input.delegationId ?? null,
        status: "pending",
        dueOn: input.dueOn ?? null,
        createdAt: now,
        titleSnapshot: renderTemplateTitle(TRAINING_TOPIC_BY_ID[topicId], template, individualName),
        templateVersion: template.version,
      };
      coll.trainingRequirements.push(row);
      created.push(row);
    }
    if (created.length > 0 && input.siteId) {
      this.p2ReopenSheetForNewLines(
        input.agencyId,
        input.userId,
        input.siteId,
        currentSession(this.store) ?? null,
      );
    }
    return created;
  }

  /** LIFEPATH-P2 hook target: full checklist when a staff member is assigned. */
  private async p2GenerateForNewAssignment(
    session: SessionUser,
    userId: string,
    individual: IndividualRecord,
  ) {
    const siteTopics = siteChecklistTopics();
    const individualTopics = individualChecklistTopics();
    const siteCreated = this.p2GenerateTraining({
      agencyId: session.agencyId,
      userId,
      siteId: individual.siteId,
      individualId: null,
      source: "checklist",
      topicIds: siteTopics.map((topic) => topic.id),
    });
    const individualCreated = this.p2GenerateTraining({
      agencyId: session.agencyId,
      userId,
      siteId: individual.siteId,
      individualId: individual.id,
      source: "checklist",
      topicIds: individualTopics.map((topic) => topic.id),
    });
    const total = siteCreated.length + individualCreated.length;
    if (total > 0) {
      log(
        this.store,
        session,
        "training.assigned",
        `${total} training lines generated for ${ownerName(this.store, userId)} at ${individual.fullName}`,
        "training_requirement",
      );
    }
  }

  /** LIFEPATH-P2 hook target: targeted retraining when a plan version goes active. */
  private async p2GeneratePlanRetraining(
    session: SessionUser,
    individual: IndividualRecord,
    version: DocumentVersion,
  ) {
    const userIds = assignedUserIds(this.store, individual);
    if (userIds.length === 0) return;
    let total = 0;
    for (const userId of userIds) {
      total += this.p2GenerateTraining({
        agencyId: session.agencyId,
        userId,
        siteId: individual.siteId,
        individualId: individual.id,
        source: "plan_version",
        planVersionId: version.id,
        topicIds: planUpdateRetrainingTopicIds(),
      }).length;
    }
    if (total > 0) {
      log(
        this.store,
        session,
        "training.retraining_assigned",
        `${total} retraining lines generated for a new active plan version (${individual.fullName})`,
        "document_version",
        version.id,
      );
    }
  }

  async listTrainingTopics(scope?: "agency" | "site"): Promise<TrainingTopic[]> {
    assertSession(this.store);
    return scope ? TRAINING_TOPICS.filter((topic) => topic.scope === scope) : [...TRAINING_TOPICS];
  }

  async assignTraining(input: AssignTrainingInput): Promise<TrainingRequirement[]> {
    const session = assertSession(this.store);
    assertCan(session, "hr.view_staff");
    const profile = this.store.db.profiles.find((row) => row.id === input.userId);
    if (!profile) throw new Error("Staff member not found.");
    const membership = this.store.db.memberships.find(
      (row) => row.userId === input.userId && row.agencyId === session.agencyId,
    );
    if (!membership) throw new Error("That staff member is not in this agency.");
    const siteId = input.siteId ?? null;
    const individualId = input.individualId ?? null;
    let created: TrainingRequirement[];
    if (input.source === "checklist" && !input.topicIds) {
      // The agency's completion window sets the due date unless one was given.
      input = { ...input, dueOn: input.dueOn ?? this.p2ChecklistDueOn(session.agencyId) };
      // Sections 1–5 once per staff per site; section 6 once per staff per individual.
      created = this.p2GenerateTraining({
        agencyId: session.agencyId,
        userId: input.userId,
        siteId,
        individualId: null,
        source: "checklist",
        topicIds: siteChecklistTopics().map((topic) => topic.id),
        dueOn: input.dueOn ?? null,
      });
      if (individualId) {
        created = created.concat(
          this.p2GenerateTraining({
            agencyId: session.agencyId,
            userId: input.userId,
            siteId,
            individualId,
            source: "checklist",
            topicIds: individualChecklistTopics().map((topic) => topic.id),
            dueOn: input.dueOn ?? null,
          }),
        );
      }
    } else {
      const topicIds = input.topicIds ?? [];
      if (topicIds.length === 0) throw new Error("Choose at least one training topic.");
      created = this.p2GenerateTraining({
        agencyId: session.agencyId,
        userId: input.userId,
        siteId,
        individualId,
        source: input.source,
        planVersionId: input.planVersionId ?? null,
        delegationId: input.delegationId ?? null,
        topicIds,
        dueOn: input.dueOn ?? null,
      });
    }
    log(
      this.store,
      session,
      "training.assigned",
      `${created.length} training lines assigned to ${profile.fullName} (${input.source})`,
      "training_requirement",
    );
    await persistMeta(this.store);
    return created;
  }

  private p2SignoffFor(requirementId: string): TrainingSignoff | null {
    return (
      this.p2Collections().trainingSignoffs.find((row) => row.requirementId === requirementId) ??
      null
    );
  }

  /**
   * True when a house-manager countersignature locks the staffer's sheet.
   * Mirrors the training_signoffs RLS freeze: the join is on
   * (agency_id, user_id, site_id), and NULL site_id never matches in SQL.
   */
  private p2SheetLocked(requirement: TrainingRequirement): boolean {
    if (requirement.siteId == null) return false;
    return this.p2Collections().trainingCountersignatures.some(
      (row) =>
        row.agencyId === requirement.agencyId &&
        row.userId === requirement.userId &&
        row.siteId === requirement.siteId &&
        row.hmSignedAt != null,
    );
  }

  private assertTrainingUnlocked(requirement: TrainingRequirement) {
    if (this.p2SheetLocked(requirement)) {
      throw new Error(LOCKED_TRAINING_SHEET_MESSAGE);
    }
  }

  /** Resolve a trainer id against the agency staff roster (no free text). */
  private p2TrainerName(session: SessionUser, trainerUserId: string): string {
    const trainer = this.store.db.profiles.find(
      (row) => row.id === trainerUserId && row.homeAgencyId === session.agencyId,
    );
    if (!trainer) throw new Error("Choose the trainer from the staff roster.");
    return trainer.fullName;
  }

  private p2RequirementView(
    requirement: TrainingRequirement,
    today: string,
  ): TrainingRequirementView {
    const topic = TRAINING_TOPIC_BY_ID[requirement.topicId];
    const individual = requirement.individualId
      ? (this.store.db.individuals.find((row) => row.id === requirement.individualId) ?? null)
      : null;
    const signoff = this.p2SignoffFor(requirement.id);
    return {
      ...requirement,
      topicTitle: requirement.titleSnapshot ?? renderTopicTitle(topic, individual?.fullName),
      section: topic?.section ?? 5,
      perIndividual: topic?.perIndividual ?? false,
      individualName: individual?.fullName ?? null,
      // Sign-offs persisted before per-line e-initials carry no version.
      signoff: signoff
        ? { ...signoff, signoffVersion: signoff.signoffVersion ?? 1 }
        : null,
      resolvedStatus: resolveRequirementStatus(
        lineStatusWithSignoff(requirement.status, signoff),
        requirement.dueOn,
        today,
      ),
    };
  }

  async getStaffTrainingProfile(userId: string): Promise<StaffTrainingProfile> {
    const session = assertSession(this.store);
    // Own profile is always readable; another staffer's follows the
    // roster rule (hr.view_staff, a training-oversight role — batch 25 —
    // or the auditor read path — wave 7U).
    if (session.userId !== userId) assertTrainingRosterRead(session);
    const profile = this.store.db.profiles.find((row) => row.id === userId);
    if (!profile) throw new Error("Staff member not found.");
    const today = centralTodayIso();
    const coll = this.p2Collections();
    const requirements = coll.trainingRequirements
      .filter((row) => row.agencyId === session.agencyId && row.userId === userId)
      .map((row) => this.p2RequirementView(row, today));
    const countersignatures = coll.trainingCountersignatures.filter(
      (row) => row.agencyId === session.agencyId && row.userId === userId,
    );
    const siteIds = [...new Set(requirements.map((row) => row.siteId).filter(Boolean))] as string[];
    const individualIds = [
      ...new Set(requirements.map((row) => row.individualId).filter(Boolean)),
    ] as string[];
    const individualNames = individualIds
      .map((id) => this.store.db.individuals.find((row) => row.id === id))
      .filter((row): row is IndividualRecord => Boolean(row))
      .map((row) => ({ id: row.id, fullName: row.fullName }));
    const mine = <T extends { agencyId: string; userId: string }>(rows: T[]) =>
      rows.filter((row) => row.agencyId === session.agencyId && row.userId === userId);
    const sessions = mine(coll.trainingSessions);
    // The in-home checklists on Individuals' charts — the same rows the
    // chart's "Assigned staff" card shows and signs (read, never copied).
    const chartChecklists = chartChecklistViews(
      this.store.db.trainingChecklists.filter(
        (row) => row.agencyId === session.agencyId && row.staffUserId === userId,
      ),
      new Map(
        this.store.db.individuals.map((row) => [
          row.id,
          { fullName: row.fullName, siteId: row.siteId ?? null },
        ]),
      ),
    );
    const sheetSiteIds = new Set([
      ...siteIds,
      ...countersignatures.map((row) => row.siteId),
      ...sessions.map((row) => row.siteId),
      ...(chartChecklists.map((row) => row.siteId).filter(Boolean) as string[]),
    ]);
    const siteNameById = new Map(
      [...sheetSiteIds].map((id) => [
        id,
        this.store.db.sites.find((row) => row.id === id)?.name ?? "Unknown site",
      ]),
    );
    return buildTrainingProfile({
      userId,
      fullName: profile.fullName,
      requirements,
      countersignatures,
      siteNameById,
      individualNames,
      sessions,
      returns: mine(coll.trainingSheetReturns),
      records: mine(coll.trainingSheetRecords),
      chartChecklists,
      hoursWaivers: mine(coll.trainingHoursWaivers),
      courseCompletions: mine(coll.trainingCourseCompletions),
    });
  }

  async listStaffNeedingClearance(siteId?: string): Promise<StaffClearanceRow[]> {
    const session = assertSession(this.store);
    assertTrainingRosterRead(session);
    const entries = trainingRosterEntries({
      session,
      memberships: this.store.db.memberships.filter((row) => row.agencyId === session.agencyId),
      assignments: this.store.db.assignments.filter((row) => row.agencyId === session.agencyId),
      individualSiteById: new Map(this.store.db.individuals.map((row) => [row.id, row.siteId])),
      today: todayIso(),
      siteId,
    });
    const siteNameOf = (id: string) =>
      this.store.db.sites.find((row) => row.id === id)?.name ?? "Unknown site";
    const rows: StaffClearanceRow[] = [];
    for (const { userId, siteIds } of entries) {
      const profile = await this.getStaffTrainingProfile(userId);
      rows.push({
        userId,
        fullName: profile.fullName,
        // Checklist sites first; a staffer with no training assigned yet is
        // labelled by their house so the row still says where they work.
        siteName: siteId
          ? siteNameOf(siteId)
          : profile.siteNames.length > 0
            ? profile.siteNames.join(", ")
            : siteIds.map(siteNameOf).join(", ") || "No site assigned",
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

  async initialRequirementLine(
    requirementId: string,
    input: RequirementLineSignoffInput,
  ): Promise<void> {
    const session = assertSession(this.store);
    const coll = this.p2Collections();
    const requirement = coll.trainingRequirements.find(
      (row) => row.id === requirementId && row.agencyId === session.agencyId,
    );
    if (!requirement) throw new Error("Training line not found.");
    if (session.userId !== requirement.userId) assertCan(session, "hr.view_staff");
    this.assertTrainingUnlocked(requirement);
    await this.assertDocumentUnlocked(
      "training_checklist",
      trainingChecklistDocId(requirement.userId, requirement.siteId ?? ""),
    );
    const validated = validateTrainingLineInput(input);
    const trainerName = this.p2TrainerName(session, validated.trainerUserId);
    const selfTraining = validated.trainerUserId === requirement.userId;
    const now = new Date().toISOString();
    const existing = this.p2SignoffFor(requirementId);
    if (existing) {
      // Correction edit of a completed line: allowed only on unlocked sheets
      // and only by roles that may update signoffs (mirrors RLS) — plus the
      // assigned trainee, who must be able to re-save their own line in order
      // to re-initial it. 13 CSR 65-3.050 attribution requires that only the
      // trainee initials their own lines, so the save path cannot lock them
      // out of the re-initial the stamp path demands.
      if (
        !canEditTrainingLine(session.roleKey) &&
        session.userId !== requirement.userId
      ) {
        throw new Error(
          "Only the assigned staff member, an administrator, house manager, or PM can edit a completed training line.",
        );
      }
      Object.assign(existing, {
        initials: validated.initials,
        signedOn: validated.signedOn,
        na: false,
        naReason: null,
        // Void-and-redo: the edit voids the previous initialing — the line
        // must be re-initialed, stamping a fresh versioned signature event.
        // The old version's event stays as history.
        signoffVersion: (existing.signoffVersion ?? 1) + 1,
        trainerName,
        trainerUserId: validated.trainerUserId,
        signedByUserId: session.userId,
        selfTraining,
        method: input.method ?? null,
        hoursTotal: validated.hoursTotal,
        hoursWithHm: validated.hoursWithHm,
        competencyText: input.competencyText?.trim() || null,
        observerName: input.observerName?.trim() || null,
        observerSignature: input.observerSignature?.trim() || null,
        evidenceRef: input.evidenceRef?.trim() || null,
        renewalRule: input.renewalRule?.trim() || null,
        nextDueOn:
          input.nextDueOn?.slice(0, 10) ??
          computeNextDueOn(input.renewalRule?.trim() ?? null, validated.signedOn),
      });
      requirement.status = "complete";
      log(
        this.store,
        session,
        "training.line_edited",
        `${validated.initials} edited “${renderTopicTitle(TRAINING_TOPIC_BY_ID[requirement.topicId])}” for ${ownerName(this.store, requirement.userId)}`,
        "training_requirement",
        requirementId,
      );
      await persistMeta(this.store);
      return;
    }
    coll.trainingSignoffs.push({
      id: crypto.randomUUID(),
      requirementId,
      initials: validated.initials,
      signedOn: validated.signedOn,
      na: false,
      naReason: null,
      signoffVersion: 1,
      trainerName,
      trainerUserId: validated.trainerUserId,
      signedByUserId: session.userId,
      selfTraining,
      method: input.method ?? null,
      hoursTotal: validated.hoursTotal,
      hoursWithHm: validated.hoursWithHm,
      competencyText: input.competencyText?.trim() || null,
      observerName: input.observerName?.trim() || null,
      observerSignature: input.observerSignature?.trim() || null,
      evidenceRef: input.evidenceRef?.trim() || null,
      renewalRule: input.renewalRule?.trim() || null,
      nextDueOn:
        input.nextDueOn?.slice(0, 10) ??
        computeNextDueOn(input.renewalRule?.trim() ?? null, validated.signedOn),
      createdAt: now,
    });
    requirement.status = "complete";
    log(
      this.store,
      session,
      "training.line_initialed",
      `${validated.initials} initialed “${renderTopicTitle(TRAINING_TOPIC_BY_ID[requirement.topicId])}” for ${ownerName(this.store, requirement.userId)}`,
      "training_requirement",
      requirementId,
    );
    await persistMeta(this.store);
  }

  async waiveRequirementLine(requirementId: string, reason: string): Promise<void> {
    const session = assertSession(this.store);
    const coll = this.p2Collections();
    const requirement = coll.trainingRequirements.find(
      (row) => row.id === requirementId && row.agencyId === session.agencyId,
    );
    if (!requirement) throw new Error("Training line not found.");
    // The staff member may mark their own line N/A with a reason — the House
    // Manager reviews every N/A before countersigning (and can return it).
    if (session.userId !== requirement.userId) assertCan(session, "hr.view_staff");
    this.assertTrainingUnlocked(requirement);
    await this.assertDocumentUnlocked(
      "training_checklist",
      trainingChecklistDocId(requirement.userId, requirement.siteId ?? ""),
    );
    if (this.p2SignoffFor(requirementId)) {
      throw new Error("This training line is already initialed.");
    }
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Write the reason this line is N/A.");
    const now = new Date().toISOString();
    coll.trainingSignoffs.push({
      id: crypto.randomUUID(),
      requirementId,
      initials: "N/A",
      signedOn: now.slice(0, 10),
      na: true,
      naReason: trimmed,
      signoffVersion: 1,
      trainerName: session.fullName,
      trainerUserId: session.userId,
      signedByUserId: session.userId,
      selfTraining: false,
      method: null,
      hoursTotal: 0,
      hoursWithHm: 0,
      competencyText: null,
      observerName: null,
      observerSignature: null,
      evidenceRef: null,
      renewalRule: null,
      nextDueOn: null,
      createdAt: now,
    });
    requirement.status = "waived_na";
    log(
      this.store,
      session,
      "training.line_waived",
      `N/A: “${renderTopicTitle(TRAINING_TOPIC_BY_ID[requirement.topicId])}” for ${ownerName(this.store, requirement.userId)} — ${trimmed}`,
      "training_requirement",
      requirementId,
    );
    await persistMeta(this.store);
  }

  async requestTrainingCorrection(input: RequestTrainingCorrectionInput): Promise<void> {
    const session = assertSession(this.store);
    if (!canRequestTrainingCorrection(session.roleKey)) {
      throw new Error(
        "Only an administrator or PM can request a training correction.",
      );
    }
    const coll = this.p2Collections();
    const index = coll.trainingCountersignatures.findIndex(
      (row) => row.id === input.countersignatureId && row.agencyId === session.agencyId,
    );
    if (index < 0) throw new Error("Training sheet not found.");
    const reason = input.reason.trim();
    if (!reason) throw new Error("Write the reason for this correction.");
    const [removed] = coll.trainingCountersignatures.splice(index, 1);
    // Deleting the countersignature unlocks the sheet: completed lines can be
    // edited, and the sheet must be re-signed and re-countersigned. Clear the
    // whole-sheet end signatures so the same document id can be signed again,
    // but keep the per-line versioned initials stamps as audit history — a
    // line edit already bumps its version and requires re-initialing.
    const sigColl = this.sigCollections();
    sigColl.signatureEvents = sigColl.signatureEvents.filter(
      (row) =>
        !(
          row.agencyId === session.agencyId &&
          row.documentType === "training_checklist" &&
          row.documentId ===
            trainingChecklistDocId(removed.userId, removed.siteId) &&
          (row.fieldName === "staff_sign" || row.fieldName === "hm_countersign")
        ),
    );
    log(
      this.store,
      session,
      "training.correction_requested",
      `Correction requested for ${ownerName(this.store, removed.userId)}'s training sheet: ${reason}`,
      "training_countersignature",
      removed.id,
    );
    await persistMeta(this.store);
  }

  async signStaffChecklist(input: {
    userId: string;
    siteId: string;
    role: "staff" | "hm";
    signatureName: string;
    signatureMark?: string;
  }): Promise<void> {
    const session = assertSession(this.store);
    const coll = this.p2Collections();
    const site = this.store.db.sites.find((row) => row.id === input.siteId);
    if (!site) throw new Error("Site not found.");
    const today = centralTodayIso();
    const lines = coll.trainingRequirements
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.userId === input.userId &&
          row.siteId === input.siteId,
      )
      .map((row) => this.p2RequirementView(row, today));
    if (lines.length === 0) throw new Error("No training lines assigned for this site yet.");
    let counter = coll.trainingCountersignatures.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.userId === input.userId &&
        row.siteId === input.siteId,
    );
    if (!counter) {
      counter = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        userId: input.userId,
        siteId: input.siteId,
        staffSignatureName: null,
        staffSignatureMark: null,
        staffSignedAt: null,
        hmSignatureName: null,
        hmSignatureMark: null,
        hmSignedAt: null,
      };
      coll.trainingCountersignatures.push(counter);
    }
    const name = input.signatureName.trim();
    if (!name) throw new Error("Type your name to sign.");
    const now = new Date().toISOString();
    if (input.role === "staff") {
      if (session.userId !== input.userId) {
        throw new Error("Staff must sign their own training sheet.");
      }
      if (counter.staffSignedAt) throw new Error("This sheet is already signed by staff.");
      const open = lines.filter(
        (row) => row.resolvedStatus !== "complete" && row.resolvedStatus !== "waived_na",
      );
      if (open.length > 0) {
        throw new Error(
          `Initial or N/A every training line before signing (${open.length} still open).`,
        );
      }
      counter.staffSignedAt = now;
      counter.staffSignatureName = name;
      counter.staffSignatureMark = input.signatureMark ?? null;
      const template = this.p2Template(session.agencyId);
      counter.acknowledgmentText = template.acknowledgmentText;
      counter.templateVersion = template.version;
      for (const open of coll.trainingSheetReturns) {
        if (
          open.agencyId === session.agencyId &&
          open.userId === input.userId &&
          open.siteId === input.siteId &&
          !open.resolvedAt
        ) {
          open.resolvedAt = now;
        }
      }
      this.p2NotifySubmitted(session, counter, site.name);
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
      counter.hmSignedAt = now;
      counter.hmSignatureName = name;
      counter.hmSignatureMark = input.signatureMark ?? null;
      this.pushRecognitionNotification({
        agencyId: session.agencyId,
        userId: input.userId,
        roleKey: null,
        type: "training.approved",
        title: "In-home training approved",
        body: `Your ${site.name} training checklist was countersigned by ${name}.`,
        deepLink: "/training",
        entityType: "training_sheet",
        entityId: counter.id,
        dedupeKey: `training.approved:${counter.id}:${now}`,
      });
    }
    log(
      this.store,
      session,
      "training.checklist_signed",
      `${name} signed the training checklist for ${ownerName(this.store, input.userId)} at ${site.name} (${input.role})`,
      "training_requirement",
      counter.id,
    );
    if (input.role === "hm") await this.p2FinalizeRecord(session, input.userId, input.siteId);
    await persistMeta(this.store);
  }

  /** Tell the home's House Manager(s) a sheet is waiting; PMs when there is none. */
  private p2NotifySubmitted(
    session: SessionUser,
    counter: TrainingCountersignature,
    siteName: string,
  ) {
    const staffName = ownerName(this.store, counter.userId);
    const hms = this.store.db.memberships.filter(
      (row) =>
        row.agencyId === session.agencyId &&
        row.siteId === counter.siteId &&
        row.roleKey === "house_manager" &&
        row.userId !== counter.userId,
    );
    const body = `${staffName} signed and submitted the in-home checklist for ${siteName}. Verify hours, then countersign or return it.`;
    const base = {
      agencyId: session.agencyId,
      type: "training.submitted",
      title: "Training checklist ready for your review",
      body,
      deepLink: "/training",
      entityType: "training_sheet",
      entityId: counter.id,
    };
    if (hms.length === 0) {
      this.pushRecognitionNotification({
        ...base,
        userId: null,
        roleKey: "program_manager",
        dedupeKey: `training.submitted:${counter.id}:pm:${counter.staffSignedAt}`,
      });
      return;
    }
    for (const hm of hms) {
      this.pushRecognitionNotification({
        ...base,
        userId: hm.userId,
        roleKey: null,
        dedupeKey: `training.submitted:${counter.id}:${hm.userId}:${counter.staffSignedAt}`,
      });
    }
  }

  /** Write the frozen record of an approval (idempotent per approval). */
  private async p2FinalizeRecord(
    session: SessionUser,
    userId: string,
    siteId: string,
  ): Promise<TrainingSheetRecord | null> {
    const coll = this.p2Collections();
    const counter = coll.trainingCountersignatures.find(
      (row) => row.agencyId === session.agencyId && row.userId === userId && row.siteId === siteId,
    );
    if (!counter?.hmSignedAt) return null;
    const existing = coll.trainingSheetRecords.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.userId === userId &&
        row.siteId === siteId &&
        row.approvedAt === counter.hmSignedAt,
    );
    if (existing) return existing;
    const profile = await this.getStaffTrainingProfile(userId);
    const siteName = this.store.db.sites.find((row) => row.id === siteId)?.name ?? "Program site";
    const sheet = summarizeSheet(profile, siteId, siteName, centralTodayIso());
    const acknowledgedAt: Record<string, string> = {};
    for (const event of this.sigCollections().signatureEvents) {
      if (
        event.agencyId === session.agencyId &&
        event.documentType === "training_checklist" &&
        event.documentId === trainingChecklistDocId(userId, siteId)
      ) {
        const match = /^line:(.+):v(\d+)$/.exec(event.fieldName);
        if (match) acknowledgedAt[match[1]] = event.signedAt;
      }
    }
    const template = this.p2Template(session.agencyId);
    const snapshot = buildSheetSnapshot({
      sheet,
      agencyName: session.agencyName ?? "Agency",
      templateVersion: counter.templateVersion ?? template.version,
      acknowledgmentText: counter.acknowledgmentText ?? template.acknowledgmentText,
      acknowledgedAt,
    });
    const version =
      coll.trainingSheetRecords.filter(
        (row) => row.agencyId === session.agencyId && row.userId === userId && row.siteId === siteId,
      ).length + 1;
    const record: TrainingSheetRecord = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId,
      siteId,
      version,
      snapshot,
      contentHash: await snapshotHash(snapshot),
      approvedByUserId: session.userId,
      approvedAt: counter.hmSignedAt,
    };
    coll.trainingSheetRecords.push(record);
    log(
      this.store,
      session,
      "training.sheet_recorded",
      `Approved training record v${version} preserved for ${ownerName(this.store, userId)} at ${siteName}`,
      "training_sheet",
      record.id,
    );
    return record;
  }

  // ===== IN-HOME TRAINING & SITE READINESS IMPL =====
  async getTrainingTemplate(): Promise<TrainingTemplateSettings> {
    const session = assertSession(this.store);
    return this.p2Template(session.agencyId);
  }

  async listTrainingTemplateVersions(): Promise<TrainingTemplateSettings[]> {
    const session = assertSession(this.store);
    return this.p2Collections()
      .trainingTemplateVersions.filter((row) => row.agencyId === session.agencyId)
      .sort((a, b) => b.version - a.version);
  }

  async saveTrainingTemplate(input: SaveTrainingTemplateInput): Promise<TrainingTemplateSettings> {
    const session = assertSession(this.store);
    if (!["administrator", "compliance_admin"].includes(session.roleKey)) {
      throw new Error("Only an agency administrator can change the training checklist template.");
    }
    const clean = normalizeTemplateInput(input);
    const current = this.p2Template(session.agencyId);
    const saved: TrainingTemplateSettings = {
      agencyId: session.agencyId,
      version: current.version + 1,
      ...clean,
      savedByName: session.fullName,
      savedAt: new Date().toISOString(),
    };
    this.p2Collections().trainingTemplateVersions.push(saved);
    log(
      this.store,
      session,
      "training.template_saved",
      `In-home training checklist template saved as version ${saved.version}`,
      "training_template",
    );
    await persistMeta(this.store);
    return saved;
  }

  async recordTrainingSession(input: RecordTrainingSessionInput): Promise<TrainingSession> {
    const session = assertSession(this.store);
    if (session.userId !== input.userId) assertCan(session, "hr.view_staff");
    const site = this.store.db.sites.find(
      (row) => row.id === input.siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    validateSessionInput(input, centralTodayIso());
    const counter = this.p2Collections().trainingCountersignatures.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.userId === input.userId &&
        row.siteId === input.siteId,
    );
    if (counter?.hmSignedAt) throw new Error(LOCKED_TRAINING_SHEET_MESSAGE);
    const trainerName = this.p2TrainerName(session, input.trainerUserId);
    const row: TrainingSession = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId: input.userId,
      siteId: input.siteId,
      sessionDate: input.sessionDate,
      hours: input.hours,
      hoursWithHm: input.hoursWithHm,
      trainerUserId: input.trainerUserId,
      trainerName,
      sessionType: input.sessionType,
      notes: input.notes?.trim() || null,
      recordedByUserId: session.userId,
      createdAt: new Date().toISOString(),
      voidedAt: null,
      voidReason: null,
    };
    this.p2Collections().trainingSessions.push(row);
    log(
      this.store,
      session,
      "training.session_logged",
      `${input.hours}h ${input.sessionType} session with ${trainerName} logged for ${ownerName(this.store, input.userId)} at ${site.name}`,
      "training_session",
      row.id,
    );
    await persistMeta(this.store);
    return row;
  }

  async voidTrainingSession(sessionId: string, reason: string): Promise<void> {
    const session = assertSession(this.store);
    const row = this.p2Collections().trainingSessions.find(
      (item) => item.id === sessionId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Training session not found.");
    if (row.recordedByUserId !== session.userId && !canEditTrainingLine(session.roleKey)) {
      throw new Error("Only the person who logged a session, a House Manager, PM or administrator can void it.");
    }
    if (row.voidedAt) throw new Error("This training session is already voided.");
    const counter = this.p2Collections().trainingCountersignatures.find(
      (item) =>
        item.agencyId === session.agencyId && item.userId === row.userId && item.siteId === row.siteId,
    );
    if (counter?.hmSignedAt) throw new Error(LOCKED_TRAINING_SHEET_MESSAGE);
    const trimmed = reason.trim();
    if (!trimmed) throw new Error("Write why this session is being voided.");
    row.voidedAt = new Date().toISOString();
    row.voidReason = trimmed;
    log(
      this.store,
      session,
      "training.session_voided",
      `Training session on ${row.sessionDate} voided for ${ownerName(this.store, row.userId)}: ${trimmed}`,
      "training_session",
      row.id,
    );
    await persistMeta(this.store);
  }

  /**
   * D41 — mirrors public.waive_training_hours(): training.waive_hours, never
   * your own hours, the staff member in your scope (the roster rule), a
   * reason, a valid period, no overlapping active waiver, and hours that are
   * actually short today. The shortfall is snapshotted on the row.
   */
  async waiveTrainingHours(input: WaiveTrainingHoursInput): Promise<TrainingHoursWaiver> {
    const session = assertSession(this.store);
    if (!canWaiveTrainingHours(session)) {
      throw new Error("Only a House Manager or RN can waive a training-hours shortfall.");
    }
    if (input.userId === session.userId) {
      throw new Error("You can't waive your own training hours.");
    }
    const valid = validateHoursWaiverInput(input);
    this.p2AssertWaiverScope(session, input.userId);
    const coll = this.p2Collections();
    const overlapping = coll.trainingHoursWaivers.some(
      (row) =>
        row.agencyId === session.agencyId &&
        row.userId === input.userId &&
        !row.revokedAt &&
        row.periodStart <= valid.periodEnd &&
        valid.periodStart <= row.periodEnd,
    );
    if (overlapping) {
      throw new Error("An active waiver already covers part of that period — revoke it first.");
    }
    const profile = await this.getStaffTrainingProfile(input.userId);
    const rules = this.p2HourRules(session.agencyId);
    if (profile.hoursTotal >= rules.minHours && profile.hoursWithHm >= rules.minHmHours) {
      throw new Error("These training hours are not short — there is nothing to waive.");
    }
    const actor = this.store.db.profiles.find((row) => row.id === session.userId)?.fullName ?? session.fullName;
    const row: TrainingHoursWaiver = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId: input.userId,
      periodStart: valid.periodStart,
      periodEnd: valid.periodEnd,
      reason: valid.reason,
      hoursTotalAtWaiver: profile.hoursTotal,
      hoursWithHmAtWaiver: profile.hoursWithHm,
      minHoursAtWaiver: rules.minHours,
      minHmHoursAtWaiver: rules.minHmHours,
      waivedByUserId: session.userId,
      waivedByName: actor || "House Manager",
      waivedAt: new Date().toISOString(),
      revokedAt: null,
      revokedByUserId: null,
      revokedByName: null,
      revokeReason: null,
    };
    coll.trainingHoursWaivers.push(row);
    log(
      this.store,
      session,
      "training.hours_waived",
      `Training-hours shortfall waived for ${ownerName(this.store, input.userId)} ` +
        `(${profile.hoursTotal.toFixed(1)} of ${rules.minHours} hours, ${profile.hoursWithHm.toFixed(1)} of ${rules.minHmHours} with the House Manager) ` +
        `for ${valid.periodStart} to ${valid.periodEnd}: ${valid.reason}`,
      "training_hours_waiver",
      row.id,
    );
    await persistMeta(this.store);
    return row;
  }

  // ===== T269 TRAINING COURSE CATALOG (mirrors 20261214090000's RPCs) =====

  async getTrainingCatalog(userId?: string): Promise<TrainingCatalog> {
    const session = assertSession(this.store);
    const target = userId ?? session.userId;
    if (target !== session.userId) assertTrainingRosterRead(session);
    const coll = this.p2Collections();
    const manager = canManageTrainingCourses(session);
    return {
      courses: coll.trainingCourses
        .filter((row) => row.agencyId === session.agencyId && (row.status !== "draft" || manager))
        .map((row) => ({ ...row })),
      assignments: coll.trainingCourseAssignments
        .filter((row) => row.agencyId === session.agencyId && row.userId === target)
        .map((row) => ({ ...row })),
      completions: coll.trainingCourseCompletions
        .filter((row) => row.agencyId === session.agencyId && row.userId === target)
        .map((row) => ({ ...row })),
    };
  }

  async saveTrainingCourse(input: SaveTrainingCourseInput): Promise<TrainingCourse> {
    const session = assertSession(this.store);
    if (!canManageTrainingCourses(session)) {
      throw new Error("You don't have permission to manage the course catalog.");
    }
    const valid = validateCourseInput(input);
    const coll = this.p2Collections();
    const existing = valid.id
      ? coll.trainingCourses.find((row) => row.id === valid.id && row.agencyId === session.agencyId)
      : undefined;
    if (valid.id && !existing) throw new Error("Course not found.");
    if (existing?.status === "archived") {
      throw new Error("This course is archived — archived courses cannot be edited.");
    }
    const clash = coll.trainingCourses.some(
      (row) =>
        row.agencyId === session.agencyId &&
        row.status !== "archived" &&
        row.id !== valid.id &&
        row.title.trim().toLowerCase() === valid.title.toLowerCase(),
    );
    if (clash) throw new Error("A course with this title is already in the catalog.");
    const now = new Date().toISOString();
    const delivery = valid.deliveryType.replace("_", "-");
    if (existing) {
      const previous = { title: existing.title, creditHours: existing.creditHours, deliveryType: existing.deliveryType };
      Object.assign(existing, {
        title: valid.title,
        description: valid.description,
        category: valid.category,
        creditHours: valid.creditHours,
        deliveryType: valid.deliveryType,
        updatedAt: now,
      });
      log(
        this.store,
        session,
        "training.course_updated",
        `Course "${existing.title}" edited (${existing.creditHours.toFixed(2)} hours, ${delivery}); completions already recorded keep their hours`,
        "training_course",
        existing.id,
        { previous },
      );
      await persistMeta(this.store);
      return { ...existing };
    }
    const row: TrainingCourse = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      title: valid.title,
      description: valid.description,
      category: valid.category,
      creditHours: valid.creditHours,
      deliveryType: valid.deliveryType,
      status: "draft",
      createdByUserId: session.userId,
      createdAt: now,
      updatedAt: now,
      publishedAt: null,
      archivedAt: null,
    };
    coll.trainingCourses.push(row);
    log(
      this.store,
      session,
      "training.course_created",
      `Course "${row.title}" added to the catalog as a draft (${row.creditHours.toFixed(2)} hours, ${delivery})`,
      "training_course",
      row.id,
    );
    await persistMeta(this.store);
    return { ...row };
  }

  async setTrainingCourseStatus(
    courseId: string,
    status: "published" | "archived",
  ): Promise<TrainingCourse> {
    const session = assertSession(this.store);
    const row = this.p2Collections().trainingCourses.find(
      (item) => item.id === courseId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Course not found.");
    if (!canManageTrainingCourses(session)) {
      throw new Error("You don't have permission to manage the course catalog.");
    }
    const now = new Date().toISOString();
    if (status === "published") {
      if (row.status !== "draft") throw new Error("Only a draft course can be published.");
      row.status = "published";
      row.publishedAt = now;
      row.updatedAt = now;
      log(
        this.store,
        session,
        "training.course_published",
        `Course "${row.title}" published to the catalog (${row.creditHours.toFixed(2)} hours)`,
        "training_course",
        row.id,
      );
    } else if (status === "archived") {
      if (row.status === "archived") throw new Error("This course is already archived.");
      row.status = "archived";
      row.archivedAt = now;
      row.updatedAt = now;
      log(
        this.store,
        session,
        "training.course_archived",
        `Course "${row.title}" archived: no new completions; recorded completions keep their hours`,
        "training_course",
        row.id,
      );
    } else {
      throw new Error("A course can be published or archived.");
    }
    await persistMeta(this.store);
    return { ...row };
  }

  /** The course, visible to the caller (drafts only to catalog managers). */
  private p2Course(session: SessionUser, courseId: string): TrainingCourse {
    const row = this.p2Collections().trainingCourses.find(
      (item) => item.id === courseId && item.agencyId === session.agencyId,
    );
    if (!row || (row.status === "draft" && !canManageTrainingCourses(session))) {
      throw new Error("Course not found.");
    }
    return row;
  }

  private p2AssertAgencyStaff(session: SessionUser, userId: string) {
    const today = centralTodayIso();
    const member = this.store.db.memberships.some(
      (row) =>
        row.agencyId === session.agencyId &&
        row.userId === userId &&
        (!row.expiresOn || row.expiresOn >= today),
    );
    if (!member) throw new Error("Staff member not found.");
  }

  async assignTrainingCourse(input: AssignTrainingCourseInput): Promise<TrainingCourseAssignment> {
    const session = assertSession(this.store);
    const course = this.p2Course(session, input.courseId);
    if (!canAssignTrainingCourses(session)) {
      throw new Error("You don't have permission to assign courses.");
    }
    if (course.status !== "published") throw new Error("Only a published course can be assigned.");
    this.p2AssertAgencyStaff(session, input.userId);
    this.p2AssertWaiverScope(session, input.userId);
    const dueOn = input.dueOn ? input.dueOn.slice(0, 10) : null;
    if (dueOn && dueOn < centralTodayIso()) throw new Error("The due date cannot be in the past.");
    const coll = this.p2Collections();
    if (coll.trainingCourseAssignments.some((row) => row.courseId === course.id && row.userId === input.userId)) {
      throw new Error("This course is already assigned to this staff member.");
    }
    const actor = this.store.db.profiles.find((row) => row.id === session.userId)?.fullName ?? session.fullName;
    const row: TrainingCourseAssignment = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      courseId: course.id,
      userId: input.userId,
      dueOn,
      assignedByUserId: session.userId,
      assignedByName: actor ?? "",
      assignedAt: new Date().toISOString(),
    };
    coll.trainingCourseAssignments.push(row);
    log(
      this.store,
      session,
      "training.course_assigned",
      `Course "${course.title}" assigned to ${ownerName(this.store, input.userId)}${dueOn ? `, due ${dueOn}` : ""}`,
      "training_course_assignment",
      row.id,
    );
    await persistMeta(this.store);
    return { ...row };
  }

  async recordTrainingCourseCompletion(
    input: RecordCourseCompletionInput,
  ): Promise<TrainingCourseCompletion> {
    const session = assertSession(this.store);
    const course = this.p2Course(session, input.courseId);
    const refusal = completionRefusal({
      course,
      actorUserId: session.userId,
      actorRoleKey: session.roleKey,
      actorCanRecordAttendance: canRecordCourseAttendance(session),
      staffUserId: input.userId,
    });
    if (refusal) throw new Error(refusal);
    const completedOn = validateCompletionDate(input.completedOn, centralTodayIso());
    this.p2AssertAgencyStaff(session, input.userId);
    const attestation = (input.attestation ?? "").trim().slice(0, 500) || null;
    if (course.deliveryType === "self_paced") {
      if (!attestation) throw new Error("Confirm you completed the whole course.");
    } else {
      this.p2AssertWaiverScope(session, input.userId);
    }
    const coll = this.p2Collections();
    const standing = coll.trainingCourseCompletions.some(
      (row) =>
        row.agencyId === session.agencyId &&
        row.courseId === course.id &&
        row.userId === input.userId &&
        !row.voidedAt,
    );
    if (standing) throw new Error("This course is already recorded as completed for this staff member.");
    const actor = this.store.db.profiles.find((row) => row.id === session.userId)?.fullName ?? session.fullName;
    const credit = creditFor(course);
    const led = course.deliveryType !== "self_paced";
    const row: TrainingCourseCompletion = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      courseId: course.id,
      userId: input.userId,
      completedOn,
      courseTitle: course.title,
      deliveryType: course.deliveryType,
      hoursCredited: credit.hoursCredited,
      hoursWithHm: credit.hoursWithHm,
      trainerUserId: led ? session.userId : null,
      trainerName: led ? actor ?? "" : null,
      attestation,
      recordedByUserId: session.userId,
      recordedByName: actor ?? "",
      recordedAt: new Date().toISOString(),
      voidedAt: null,
      voidedByUserId: null,
      voidReason: null,
    };
    coll.trainingCourseCompletions.push(row);
    const how =
      row.hoursWithHm > 0
        ? ` (${row.hoursWithHm.toFixed(2)} with the House Manager, led by ${actor || "the House Manager"})`
        : led
          ? ` (attendance recorded by ${actor || "the trainer"})`
          : " (self-paced, attested)";
    log(
      this.store,
      session,
      "training.course_completed",
      `${ownerName(this.store, input.userId)} completed "${course.title}" on ${completedOn}: ${row.hoursCredited.toFixed(2)} training hours credited${how}`,
      "training_course_completion",
      row.id,
    );
    await persistMeta(this.store);
    return { ...row };
  }

  async voidTrainingCourseCompletion(completionId: string, reason: string): Promise<void> {
    const session = assertSession(this.store);
    const row = this.p2Collections().trainingCourseCompletions.find(
      (item) => item.id === completionId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Course completion not found.");
    // T280 / D56: HR/Admin seats only, never their own (parity with the RPC).
    if (!COURSE_COMPLETION_VOID_ROLE_KEYS.includes(session.roleKey)) {
      throw new Error("Only HR or an administrator can void a course completion.");
    }
    if (!canVoidTrainingCourseCompletion(session, row)) {
      throw new Error("Nobody can void their own course completion — another HR or administrator seat must.");
    }
    if (row.voidedAt) throw new Error("This course completion is already voided.");
    const trimmed = (reason ?? "").trim().slice(0, 500);
    if (!trimmed) throw new Error("Write why this completion is being voided.");
    row.voidedAt = new Date().toISOString();
    row.voidedByUserId = session.userId;
    row.voidReason = trimmed;
    log(
      this.store,
      session,
      "training.course_completion_voided",
      `Completion of "${row.courseTitle}" on ${row.completedOn} voided for ${ownerName(this.store, row.userId)} (${row.hoursCredited.toFixed(2)} hours no longer counted): ${trimmed}`,
      "training_course_completion",
      row.id,
    );
    await persistMeta(this.store);
  }

  /** D41: the staff member is on the caller's training roster (trainingRosterEntries). */
  private p2AssertWaiverScope(session: SessionUser, userId: string) {
    const inScope = trainingRosterEntries({
      session,
      memberships: this.store.db.memberships.filter((row) => row.agencyId === session.agencyId),
      assignments: this.store.db.assignments.filter((row) => row.agencyId === session.agencyId),
      individualSiteById: new Map(this.store.db.individuals.map((row) => [row.id, row.siteId])),
      today: todayIso(),
    }).some((row) => row.userId === userId);
    if (!inScope) throw new Error("This staff member is not in your scope.");
  }

  /** D41 — mirrors public.revoke_training_hours_waiver(). */
  async revokeTrainingHoursWaiver(waiverId: string, reason: string): Promise<void> {
    const session = assertSession(this.store);
    if (!canWaiveTrainingHours(session)) {
      throw new Error("Only a House Manager or RN can revoke a training-hours waiver.");
    }
    const row = this.p2Collections().trainingHoursWaivers.find(
      (item) => item.id === waiverId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Training-hours waiver not found.");
    if (row.revokedAt) throw new Error("This waiver is already revoked.");
    this.p2AssertWaiverScope(session, row.userId);
    const trimmed = (reason ?? "").trim().slice(0, 500);
    if (!trimmed) throw new Error("Give a reason for revoking this waiver.");
    const actor = this.store.db.profiles.find((p) => p.id === session.userId)?.fullName ?? session.fullName;
    row.revokedAt = new Date().toISOString();
    row.revokedByUserId = session.userId;
    row.revokedByName = actor || "House Manager";
    row.revokeReason = trimmed;
    log(
      this.store,
      session,
      "training.hours_waiver_revoked",
      `Training-hours waiver for ${ownerName(this.store, row.userId)} (${row.periodStart} to ${row.periodEnd}) revoked: ${trimmed}`,
      "training_hours_waiver",
      row.id,
    );
    await persistMeta(this.store);
  }

  async returnTrainingSheet(input: ReturnTrainingSheetInput): Promise<void> {
    const session = assertSession(this.store);
    if (!canReviewTrainingSheet(session.roleKey)) {
      throw new Error("Only a House Manager, PM or administrator can return a training sheet.");
    }
    if (session.userId === input.userId) throw new Error("You can't review your own training sheet.");
    const coll = this.p2Collections();
    const counter = coll.trainingCountersignatures.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.userId === input.userId &&
        row.siteId === input.siteId,
    );
    if (!counter?.staffSignedAt) throw new Error("This training sheet has not been submitted.");
    if (counter.hmSignedAt) {
      throw new Error("This sheet is already approved — request a correction instead.");
    }
    const reason = input.reason.trim();
    if (!reason) throw new Error("Write what needs to be corrected.");
    const sheetLineIds = new Set(
      coll.trainingRequirements
        .filter(
          (row) =>
            row.agencyId === session.agencyId &&
            row.userId === input.userId &&
            row.siteId === input.siteId,
        )
        .map((row) => row.id),
    );
    const flagged = (input.requirementIds ?? []).filter((id) => sheetLineIds.has(id));
    const sigColl = this.sigCollections();
    sigColl.signatureEvents = sigColl.signatureEvents.filter(
      (row) =>
        !(
          row.agencyId === session.agencyId &&
          row.documentType === "training_checklist" &&
          row.documentId === trainingChecklistDocId(input.userId, input.siteId) &&
          (row.fieldName === "staff_sign" || row.fieldName === "hm_countersign")
        ),
    );
    counter.staffSignedAt = null;
    counter.staffSignatureName = null;
    counter.staffSignatureMark = null;
    counter.acknowledgmentText = null;
    counter.templateVersion = null;
    coll.trainingSignoffs = coll.trainingSignoffs.filter(
      (row) => !flagged.includes(row.requirementId),
    );
    for (const row of coll.trainingRequirements) {
      if (flagged.includes(row.id)) row.status = "pending";
    }
    const record: TrainingSheetReturn = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId: input.userId,
      siteId: input.siteId,
      reason,
      requirementIds: flagged,
      returnedByUserId: session.userId,
      returnedByName: session.fullName,
      returnedAt: new Date().toISOString(),
      resolvedAt: null,
    };
    coll.trainingSheetReturns.push(record);
    const siteName = this.store.db.sites.find((row) => row.id === input.siteId)?.name ?? "in-home";
    this.pushRecognitionNotification({
      agencyId: session.agencyId,
      userId: input.userId,
      roleKey: null,
      type: "training.returned",
      title: "Training checklist returned for correction",
      body: `${session.fullName} returned your ${siteName} checklist: ${reason.slice(0, 200)}`,
      deepLink: "/training",
      entityType: "training_sheet",
      entityId: record.id,
      dedupeKey: `training.returned:${record.id}`,
    });
    log(
      this.store,
      session,
      "training.sheet_returned",
      `${ownerName(this.store, input.userId)}'s training sheet returned for correction (${flagged.length} lines flagged): ${reason}`,
      "training_sheet",
      record.id,
    );
    await persistMeta(this.store);
  }

  async finalizeTrainingSheet(userId: string, siteId: string): Promise<TrainingSheetRecord | null> {
    const session = assertSession(this.store);
    if (!canReviewTrainingSheet(session.roleKey)) return null;
    const record = await this.p2FinalizeRecord(session, userId, siteId);
    await persistMeta(this.store);
    return record;
  }
  // ===== LIFEPATH-P3 IMPL (delegation forms) =====

  /** Find the delegation obligation and assert it belongs to the caller's agency. */
  private delegationItem(store: MemoryStore, session: SessionUser, obligationId: string) {
    const item = store.db.obligations.find((row) => row.id === obligationId);
    if (!item || item.kind !== "delegation" || item.agencyId !== session.agencyId) {
      throw new Error("Delegation not found.");
    }
    accessibleIndividual(store, session, item.individualId);
    if (!item.delegationForm) item.delegationForm = blankDelegationForm();
    return item;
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
  private delegationRecipientsFor(
    session: SessionUser,
    person: IndividualRecord,
  ): DelegationRecipient[] {
    const today = todayIso();
    const rows: DelegationRecipient[] = [];
    for (const m of this.store.db.memberships) {
      if (m.agencyId !== session.agencyId || m.roleKey !== "dsp") continue;
      if (m.expiresOn && m.expiresOn < today) continue;
      const profile = this.store.db.profiles.find((p) => p.id === m.userId);
      if (!profile) continue;
      if (
        !dspRecipientCoversIndividual(
          { userId: m.userId, agencyId: m.agencyId, siteId: m.siteId },
          person,
          this.store.db.assignments,
          this.store.db.individuals,
        )
      ) {
        continue;
      }
      rows.push({
        userId: m.userId,
        name: profile.fullName,
        title: profile.jobTitle || "DSP",
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Validate picker selections against the eligible recipient list. */
  private resolveDelegationRecipients(
    session: SessionUser,
    person: IndividualRecord,
    recipientUserIds: string[] | undefined,
  ): DelegationRecipient[] {
    if (!recipientUserIds || recipientUserIds.length === 0) return [];
    if (recipientUserIds.length > DELEGATION_ROSTER_ROWS) {
      throw new Error("A delegation form holds at most 12 staff.");
    }
    const eligible = this.delegationRecipientsFor(session, person);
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
    const session = assertSession(this.store);
    this.assertDelegationEditor(session);
    const person = this.store.db.individuals.find(
      (row) => row.id === individualId && row.agencyId === session.agencyId,
    );
    if (!person) throw new Error("Individual not found.");
    if (
      !canActAtSite(
        session,
        person.siteId,
        this.store.db.assignments,
        this.store.db.individuals,
      )
    ) {
      throw new Error("Choose an individual at a site you can manage.");
    }
    return this.delegationRecipientsFor(session, person);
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
    const session = assertSession(this.store);
    this.assertDelegationEditor(session);
    const person = this.store.db.individuals.find(
      (row) => row.id === input.individualId && row.agencyId === session.agencyId,
    );
    if (!person) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, person.id);
    // Site scope honors staff assignments, not just the membership home
    // site (simulation batch 10: an agency-wide nurse whose homes come
    // from assignments was refused at both of her assigned sites).
    // Mirrors private.can_read_site via canActAtSite.
    if (
      !canActAtSite(
        session,
        person.siteId,
        this.store.db.assignments,
        this.store.db.individuals,
      )
    ) {
      throw new Error("Choose an individual at a site you can manage.");
    }
    const taskTitle = input.taskTitle.trim();
    if (!taskTitle) throw new Error("Name the delegated task.");
    if (!input.purpose.trim()) throw new Error("Describe the purpose of the task.");
    const recipients = this.resolveDelegationRecipients(
      session,
      person,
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
    const item: ObligationItem = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: person.id,
      kind: "delegation",
      mode: "required",
      title: taskTitle,
      detail: form.purpose,
      sourcePage: null,
      documentVersionId: null,
      enabled: true,
      frequency: "On plan update",
      shiftPeriods: [],
      expiresOn: null,
      createdFrom: "manual",
      inventoryState: "present",
      proposed: false,
      delegatingRnUserId: null,
      rnSignedAt: null,
      rnSignatureName: null,
      rnSignatureMark: null,
      discontinuedAt: null,
      discontinueFileId: null,
      discontinueTitle: null,
      delegationForm: form,
    };
    this.store.db.obligations.push(item);
    log(
      this.store,
      session,
      "delegation.created",
      `${session.fullName} created delegation "${taskTitle}" for ${person.fullName}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
    return { id: item.id };
  }

  async updateDelegationForm(input: {
    obligationId: string;
    patch: DelegationFormPatch;
  }) {
    const session = assertSession(this.store);
    this.assertDelegationEditor(session);
    const item = this.delegationItem(this.store, session, input.obligationId);
    const form = item.delegationForm!;
    await this.assertDocumentUnlocked("delegation_form", input.obligationId);
    const { instructingProfessional, delegatingRn, roster, ...rest } = input.patch;
    Object.assign(form, rest);
    if (instructingProfessional) Object.assign(form.instructingProfessional, instructingProfessional);
    if (delegatingRn) Object.assign(form.delegatingRn, delegatingRn);
    if (roster) form.roster = roster.slice(0, 12);
    log(
      this.store,
      session,
      "delegation.form_updated",
      `${session.fullName} updated the delegation form for ${item.title}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
  }

  async signDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    signatureName: string;
    signatureMark: string;
    initials: string;
  }) {
    const session = assertSession(this.store);
    const item = this.delegationItem(this.store, session, input.obligationId);
    if (!item.enabled) throw new Error("This delegation is turned off.");
    // Signing order: RN first, then staff — matches the real workflow.
    if (!item.rnSignedAt) {
      throw new Error("The delegating RN must sign before staff sign their rows.");
    }
    const form = item.delegationForm!;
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
    log(
      this.store,
      session,
      "delegation.row_signed",
      `${input.signatureName.trim()} signed the delegation roster for ${item.title}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
  }

  /**
   * Records a roster row's initials acknowledgment (the paper roster's
   * per-row "Initials" column) via the e-signature flow. Unlike signing,
   * initialing does not lock the form: it is the staff member's
   * acknowledgment of the training/competency statement, and the final row
   * signature still follows. Private — reached through applySignature only.
   */
  private async initialDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    initials: string;
  }) {
    const session = assertSession(this.store);
    const item = this.delegationItem(this.store, session, input.obligationId);
    if (!item.enabled) throw new Error("This delegation is turned off.");
    // Same signing order as the row signature: RN first, then staff.
    if (!item.rnSignedAt) {
      throw new Error(
        "The delegating RN must sign before staff initial their rows.",
      );
    }
    const form = item.delegationForm!;
    const row = form.roster[input.rowIndex];
    if (!row) throw new Error("Roster row not found.");
    const named = row.printName.trim();
    if (!named) throw new Error("Name the staff member on that row first.");
    // Only your own row: named rows only by the person named on them.
    if (named.toLowerCase() !== session.fullName.trim().toLowerCase()) {
      throw new Error(`Only ${named} can initial this row.`);
    }
    if (!input.initials.trim()) throw new Error("Add your initials.");
    // Keep the legacy initials column in sync; signedAt stays untouched —
    // initialing is not the row signature and does not lock the form.
    if (!row.initials) row.initials = input.initials.trim().toUpperCase();
    log(
      this.store,
      session,
      "delegation.row_initialed",
      `${session.fullName} initialed the delegation roster for ${item.title}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
  }

  async rescindDelegationRow(input: {
    obligationId: string;
    rowIndex: number;
    rescindedDate: string;
  }) {
    const session = assertSession(this.store);
    this.assertDelegationEditor(session);
    const item = this.delegationItem(this.store, session, input.obligationId);
    const form = item.delegationForm!;
    await this.assertDocumentUnlocked("delegation_form", input.obligationId);
    const row = form.roster[input.rowIndex];
    if (!row) throw new Error("Roster row not found.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.rescindedDate)) {
      throw new Error("Use a valid rescinded date.");
    }
    row.rescindedDate = input.rescindedDate;
    log(
      this.store,
      session,
      "delegation.row_rescinded",
      `${session.fullName} rescinded ${row.printName || "a roster row"} on ${item.title}`,
      "obligation",
      item.id,
    );
    await persistMeta(this.store);
  }

  async getDelegationPdf(input: { obligationId: string }) {
    const session = assertSession(this.store);
    const item = this.delegationItem(this.store, session, input.obligationId);
    const person = this.store.db.individuals.find((row) => row.id === item.individualId);
    const site = this.store.db.sites.find((row) => row.id === person?.siteId);
    const { buildDelegationPdf, delegationFileName } = await import("../pdf/delegationPdf");
    const pdf = buildDelegationPdf({
      agencyName: session.agencyName,
      individualName: person?.fullName ?? "Individual",
      dmhId: "",
      individualLocation: site?.name ?? "",
      taskTitle: item.title,
      form: item.delegationForm!,
      documentId: input.obligationId,
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
    });
    return {
      blob: pdf.output("blob"),
      name: delegationFileName(item.title, person?.fullName ?? "individual"),
    };
  }
  // ===== LIFEPATH-P4 IMPL (certificates) =====
  // LIFEPATH-P4 (certificates): HR certificate tracking (LocalApi, in-memory).
  private certificatesOf() {
    return (this.store.db.certificates ??= []);
  }

  private assertCertificateRead(session: SessionUser) {
    if (
      !hasPermission(session, "certificates.manage") &&
      !hasPermission(session, "hr.view_staff") &&
      // AUDITOR-NAV (wave 7U): the auditor reads certificates read-only;
      // writes stay behind assertCertificateWrite (certificates.manage).
      !canReadAsAuditor(session)
    ) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private assertCertificateWrite(session: SessionUser) {
    assertCan(session, "certificates.manage");
  }

  private requireAgencyProfile(session: SessionUser, userId: string) {
    const profile = this.store.db.profiles.find(
      (row) => row.id === userId && row.homeAgencyId === session.agencyId,
    );
    if (!profile) throw new Error("Staff member not found.");
    return profile;
  }

  private findCertificate(session: SessionUser, id: string) {
    const cert = this.certificatesOf().find(
      (row) => row.id === id && row.agencyId === session.agencyId,
    );
    if (!cert) throw new Error("Certificate not found.");
    return cert;
  }

  async listCertificates(userId: string): Promise<StaffCertificate[]> {
    const session = assertSession(this.store);
    // H-19 (HR P0, 2026-12-05): a staff member always reads their OWN
    // certificate records — the self-view must show exactly the record
    // HR entered (mirrors the staff_certificates_select_self RLS policy).
    if (userId !== session.userId) this.assertCertificateRead(session);
    return this.certificatesOf()
      .filter((row) => row.userId === userId && row.agencyId === session.agencyId)
      .slice()
      .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  }

  async addCertificate(input: AddCertificateInput): Promise<StaffCertificate> {
    const session = assertSession(this.store);
    this.assertCertificateWrite(session);
    this.requireAgencyProfile(session, input.userId);
    const certName = input.certName.trim();
    if (!certName) throw new Error("Enter the certificate name.");
    validateCertificateDates(input.issuedOn, input.expiresOn);
    const cert: StaffCertificate = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId: input.userId,
      certName,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
      filePath: null,
      fileName: null,
      enteredBy: session.userId,
      createdAt: new Date().toISOString(),
    };
    this.certificatesOf().unshift(cert);
    log(
      this.store,
      session,
      "certificate.added",
      `${certName} recorded for ${this.requireAgencyProfile(session, input.userId).fullName} (renews ${input.expiresOn})`,
      "certificate",
      cert.id,
    );
    await persistMeta(this.store);
    notifyReadinessChanged();
    return cert;
  }

  async uploadCertificateFile(
    input: UploadCertificateFileInput,
  ): Promise<StaffCertificate> {
    const session = assertSession(this.store);
    this.assertCertificateWrite(session);
    validateCertificateFile(input.file);
    const cert = await this.addCertificate({
      userId: input.userId,
      certName: input.certName,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
    });
    const safeName = input.file.name.replace(/[^\w.\-]+/g, "_") || "certificate.pdf";
    const storagePath = `agency/${session.agencyId}/certs/${cert.id}/${safeName}`;
    await persistFile(storagePath, input.file);
    cert.filePath = storagePath;
    cert.fileName = input.file.name;
    log(
      this.store,
      session,
      "certificate.uploaded",
      `Certificate file uploaded for ${cert.certName}`,
      "certificate",
      cert.id,
    );
    await persistMeta(this.store);
    return cert;
  }

  async updateCertificate(
    id: string,
    input: UpdateCertificateInput,
  ): Promise<StaffCertificate> {
    const session = assertSession(this.store);
    this.assertCertificateWrite(session);
    const cert = this.findCertificate(session, id);
    const certName = input.certName?.trim() ?? cert.certName;
    if (!certName) throw new Error("Enter the certificate name.");
    const issuedOn = input.issuedOn ?? cert.issuedOn;
    const expiresOn = input.expiresOn ?? cert.expiresOn;
    validateCertificateDates(issuedOn, expiresOn);
    cert.certName = certName;
    cert.issuedOn = issuedOn;
    cert.expiresOn = expiresOn;
    log(
      this.store,
      session,
      "certificate.updated",
      `${cert.certName} updated (renews ${cert.expiresOn})`,
      "certificate",
      cert.id,
    );
    await persistMeta(this.store);
    notifyReadinessChanged();
    return cert;
  }

  async deleteCertificate(id: string): Promise<void> {
    const session = assertSession(this.store);
    this.assertCertificateWrite(session);
    const cert = this.findCertificate(session, id);
    const store = this.certificatesOf();
    store.splice(store.indexOf(cert), 1);
    // A file the staff member sent stays with their submission.
    if (cert.filePath && !isSubmissionPath(cert.filePath)) this.store.files.delete(cert.filePath);
    for (const row of this.submissionsOf()) if (row.certificateId === cert.id) row.certificateId = null;
    log(
      this.store,
      session,
      "certificate.deleted",
      `${cert.certName} removed`,
      "certificate",
      cert.id,
    );
    await persistMeta(this.store);
    notifyReadinessChanged();
  }

  async certificatesExpiringSoon(days: number): Promise<ExpiringCertificate[]> {
    const session = assertSession(this.store);
    this.assertCertificateRead(session);
    const today = todayIso();
    return this.certificatesOf()
      .filter((row) => row.agencyId === session.agencyId)
      .map((row) => {
        const profile = this.store.db.profiles.find((p) => p.id === row.userId);
        return {
          ...row,
          staffName: profile?.fullName ?? "Unknown staff",
          daysRemaining: daysRemaining(row.expiresOn, today),
        };
      })
      .filter((row) => row.daysRemaining <= days)
      .sort((a, b) => a.daysRemaining - b.daysRemaining);
  }

  async certificateFileUrl(id: string): Promise<string> {
    const session = assertSession(this.store);
    this.assertCertificateRead(session);
    const cert = this.findCertificate(session, id);
    if (!cert.filePath) throw new Error("This certificate has no file attached.");
    const blob = await readStoredFile(this.store, cert.filePath);
    if (!blob || blob.size === 0) throw new Error("The certificate file is missing.");
    return URL.createObjectURL(blob);
  }

  // Staff-sent certificates. Mirrors submit_staff_certificate and
  // decide_staff_certificate (20261224150000).
  private submissionsOf() {
    return (this.store.db.certificateSubmissions ??= []);
  }

  private certificateReviewers(agencyId: string, senderId: string): string[] {
    const today = centralTodayIso();
    const members = this.store.db.memberships
      .filter((m) => m.agencyId === agencyId && m.userId !== senderId && (!m.expiresOn || m.expiresOn >= today))
      .map((m) => ({
        userId: m.userId,
        roleKey: m.roleKey,
        reviews: this.store.db.agencyRoles.find((r) => r.agencyId === agencyId && r.key === m.roleKey)
          ?.permissions["certificates.manage"] === true,
      }));
    const reviewers = members.filter((m) => m.reviews);
    return [...new Set((reviewers.length ? reviewers : members.filter((m) => m.roleKey === "administrator")).map((m) => m.userId))];
  }

  async submitCertificate(input: SubmitCertificateInput): Promise<void> {
    const session = assertSession(this.store);
    assertCan(session, "hub.access");
    validateSubmission(input, centralTodayIso());
    const certName = input.certName.trim();
    const sha = await fileSha256(await input.file.arrayBuffer());
    const same = (name: string) => name.trim().toLowerCase() === certName.toLowerCase();
    const forSame = (requirementId?: string | null) => Boolean(input.requirementId) && requirementId === input.requirementId;
    const rows = this.submissionsOf().filter((row) => row.agencyId === session.agencyId);
    if (rows.some((row) => row.userId === session.userId
      && (row.status === "pending" || (row.status === "approved" && row.certificateId))
      && (row.fileSha256 === sha || (row.status === "pending" && row.issuedOn === input.issuedOn
        && (same(row.certName) || forSame(row.requirementId)))))) {
      throw new Error(ALREADY_SENT);
    }
    if (this.certificatesOf().some((cert) => cert.agencyId === session.agencyId && cert.userId === session.userId
      && cert.issuedOn === input.issuedOn && (same(cert.certName) || forSame(cert.requirementId)))) {
      throw new Error(ALREADY_ON_RECORD);
    }
    const id = crypto.randomUUID();
    const filePath = submissionPath(session.agencyId, session.userId, id, input.file.name);
    await persistFile(filePath, input.file);
    this.store.files.set(filePath, {
      mime: input.file.type || "application/pdf",
      bytes: await input.file.arrayBuffer(),
    });
    this.submissionsOf().unshift({
      id,
      agencyId: session.agencyId,
      userId: session.userId,
      staffName: session.fullName,
      status: "pending",
      certName,
      requirementId: input.requirementId,
      typeLabel: input.typeLabel,
      issuedOn: input.issuedOn,
      expiresOn: input.expiresOn,
      issuer: input.issuer?.trim() || null,
      filePath,
      fileName: input.file.name,
      fileSha256: sha,
      sameFileAsOther: rows.some((row) => row.userId !== session.userId && row.fileSha256 === sha),
      submittedAt: new Date().toISOString(),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      certificateId: null,
    });
    log(this.store, session, "certificate.submitted", `${session.fullName} sent ${certName} for review.`, "certificate_submission", id);
    for (const userId of this.certificateReviewers(session.agencyId, session.userId)) {
      this.pushRecognitionNotification({
        agencyId: session.agencyId, userId, roleKey: null, type: "certificate.submitted",
        title: "Certificate to review", body: `${session.fullName} sent ${certName}.`,
        deepLink: "/certificates", entityType: "certificate_submission", entityId: id,
        dedupeKey: `certificate.submitted:${id}:${userId}`,
      });
    }
    await persistMeta(this.store);
  }

  async listMyCertificateSubmissions(): Promise<CertificateSubmission[]> {
    const session = assertSession(this.store);
    return structuredClone(this.submissionsOf()
      .filter((row) => row.agencyId === session.agencyId && row.userId === session.userId));
  }

  async listCertificateSubmissions(): Promise<CertificateSubmission[]> {
    const session = assertSession(this.store);
    this.assertCertificateWrite(session);
    const rows = this.submissionsOf().filter((row) => row.agencyId === session.agencyId);
    return structuredClone([
      ...rows.filter((row) => row.status === "pending").sort((a, b) => a.submittedAt.localeCompare(b.submittedAt)),
      ...rows.filter((row) => row.status !== "pending")
        .sort((a, b) => (b.decidedAt ?? "").localeCompare(a.decidedAt ?? "")).slice(0, 30),
    ]);
  }

  async decideCertificateSubmission(input: DecideCertificateInput): Promise<void> {
    const session = assertSession(this.store);
    this.assertCertificateWrite(session);
    const row = this.submissionsOf().find((s) => s.id === input.submissionId && s.agencyId === session.agencyId);
    if (!row) throw new Error("You do not have permission to do that.");
    if (row.userId === session.userId) throw new Error(OWN_CERTIFICATE);
    if (row.status !== "pending") throw new Error("This certificate was already reviewed.");
    validateDecision(input, centralTodayIso());
    const decided = { decidedBy: session.userId, decidedAt: new Date().toISOString() };
    const tell = (type: "certificate.approved" | "certificate.rejected", title: string, body: string) =>
      this.pushRecognitionNotification({
        agencyId: row.agencyId, userId: row.userId, roleKey: null, type, title, body,
        deepLink: "/hub/compliance", entityType: "certificate_submission", entityId: row.id,
        dedupeKey: `${type}:${row.id}`,
      });
    if (!input.approve) {
      const reason = input.reason.trim();
      Object.assign(row, decided, { status: "rejected", decisionReason: reason });
      log(this.store, session, "certificate.rejected",
        `${session.fullName} did not approve ${row.certName} for ${row.staffName}: ${reason}`, "certificate_submission", row.id);
      tell("certificate.rejected", "Certificate not approved", `${row.certName}: ${reason}`);
      await persistMeta(this.store);
      return;
    }
    const certName = input.certName.trim();
    const records = this.certificatesOf().filter((c) => c.agencyId === row.agencyId && c.userId === row.userId);
    const old = input.replaceCertificateId ? records.find((c) => c.id === input.replaceCertificateId) : undefined;
    if (input.replaceCertificateId && !old) throw new Error("The certificate to replace is no longer on the record.");
    if (old && old.expiresOn > input.expiresOn) {
      throw new Error("The certificate on record runs longer than this one, so it was not replaced.");
    }
    if (records.some((c) => c !== old && c.issuedOn === input.issuedOn && c.certName.trim().toLowerCase() === certName.toLowerCase())) {
      throw new Error("This certificate is already on the record.");
    }
    const values = {
      certName, issuedOn: input.issuedOn, expiresOn: input.expiresOn, issuer: input.issuer?.trim() || null,
      requirementId: input.requirementId, filePath: row.filePath, fileName: row.fileName, enteredBy: session.userId,
    };
    const replaced = old ? { certName: old.certName, issuedOn: old.issuedOn, expiresOn: old.expiresOn } : null;
    const certificateId = old?.id ?? crypto.randomUUID();
    if (old) Object.assign(old, values);
    else {
      this.certificatesOf().unshift({
        id: certificateId, agencyId: row.agencyId, userId: row.userId, createdAt: decided.decidedAt, ...values,
      });
    }
    Object.assign(row, decided, { status: "approved", certificateId });
    log(this.store, session, "certificate.approved",
      `${session.fullName} approved ${certName} for ${row.staffName} (expires ${input.expiresOn}).`,
      "certificate", certificateId, { submissionId: row.id, replaced });
    tell("certificate.approved", "Certificate approved",
      `${certName} is on your record. It is good until ${new Date(`${input.expiresOn}T00:00:00Z`)
        .toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })}.`);
    await persistMeta(this.store);
    notifyReadinessChanged();
  }

  async certificateSubmissionFile(id: string): Promise<CertificateFile> {
    const session = assertSession(this.store);
    const row = this.submissionsOf().find((s) => s.id === id && s.agencyId === session.agencyId);
    if (!row || (row.userId !== session.userId && !hasPermission(session, "certificates.manage"))) {
      throw new Error("You do not have permission to do that.");
    }
    const blob = await readStoredFile(this.store, row.filePath);
    if (!blob || blob.size === 0) throw new Error("The certificate file is missing.");
    return { bytes: new Uint8Array(await blob.arrayBuffer()), contentType: blob.type || "application/pdf", fileName: row.fileName };
  }

  // ===== AUDIT-READINESS IMPL (corrective actions) =====
  // AUDIT-READINESS: corrective-action workflow (LocalApi, in-memory).
  // Site scope (reviewer HOLD fix-up, PR #199): every action belongs to
  // a home. Reads and writes follow correctiveActionInScope — agency
  // management and auditors see the whole agency; everyone else reaches
  // an action only through its site (membership home or an active
  // assignment there); a site-less action is agency-level, management
  // only. Mirrors private.corrective_action_in_scope in
  // 20261031170000_hm_corrective_actions_seed.sql.
  private correctiveActionsOf() {
    return (this.store.db.correctiveActions ??= []);
  }

  private assertCorrectiveActionWrite(session: SessionUser) {
    assertCan(session, "correctiveActions.manage");
  }

  private actionInScope(session: SessionUser, action: CorrectiveAction): boolean {
    return correctiveActionInScope(
      session,
      action,
      this.store.db.assignments,
      this.store.db.individuals,
    );
  }

  /** Agency-management tier: a record's site never narrows these users. */
  private isCorrectiveActionManager(session: SessionUser): boolean {
    return (
      session.platformAdmin ||
      (CORRECTIVE_ACTION_AGENCY_ROLES as readonly string[]).includes(session.roleKey)
    );
  }

  private findCorrectiveAction(session: SessionUser, id: string) {
    const action = this.correctiveActionsOf().find(
      (row) => row.id === id && this.actionInScope(session, row),
    );
    if (!action) throw new Error("Corrective action not found.");
    return action;
  }

  /** The assignee must currently work at the action's home: membership
   *  home site there, or an ACTIVE staff assignment that places them
   *  there — never an assignment that has ended or not yet started. */
  private assertCorrectiveActionAssignee(
    session: SessionUser,
    assigneeId: string,
    siteId: string,
  ) {
    const member = this.store.db.memberships.find(
      (row) => row.agencyId === session.agencyId && row.userId === assigneeId,
    );
    const today = todayIso();
    if (
      !member ||
      (member.expiresOn && member.expiresOn < today) ||
      !staffActiveAtSite(
        { userId: member.userId, agencyId: member.agencyId, siteId: member.siteId },
        siteId,
        this.store.db.assignments,
        this.store.db.individuals,
      )
    ) {
      throw new Error("Assign corrective actions to staff who work at that home.");
    }
  }

  /** Validate a resolved (site, assignee) pair for create/update. */
  private assertCorrectiveActionPlacement(
    session: SessionUser,
    siteId: string | null,
    assigneeId: string | null,
  ) {
    if (!siteId) return;
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Choose a home in this agency.");
    if (
      !this.isCorrectiveActionManager(session) &&
      !canActAtSite(session, siteId, this.store.db.assignments, this.store.db.individuals)
    ) {
      throw new Error("Choose a home you manage.");
    }
    if (assigneeId) this.assertCorrectiveActionAssignee(session, assigneeId, siteId);
  }

  /**
   * Resolve the home a NEW corrective action belongs to, in order: the
   * QA audit that raised it, the explicit site, the creator's home
   * (site-scoped creators' actions belong to their home), then the
   * assignee's home (so a manager's assignment lands in the assignee's
   * house). Null survives only for agency-level actions.
   */
  private resolveNewCorrectiveActionSite(
    session: SessionUser,
    input: {
      siteId?: string | null;
      qaAuditId?: string | null;
      assignedToUserId?: string | null;
    },
  ): { siteId: string | null; qaAuditId: string | null } {
    const db = this.store.db;
    let siteId = input.siteId ?? null;
    const qaAuditId = input.qaAuditId ?? null;
    if (qaAuditId) {
      const audit = (db.qaAudits ?? []).find(
        (row) => row.id === qaAuditId && row.agencyId === session.agencyId,
      );
      if (!audit) throw new Error("QA review not found.");
      if (siteId && siteId !== audit.siteId) {
        throw new Error("The corrective action's home must match its QA review.");
      }
      siteId = audit.siteId;
    }
    if (!siteId && !this.isCorrectiveActionManager(session) && session.siteId) {
      siteId = session.siteId;
    }
    if (!siteId && input.assignedToUserId) {
      const member = db.memberships.find(
        (row) => row.agencyId === session.agencyId && row.userId === input.assignedToUserId,
      );
      if (member?.siteId) siteId = member.siteId;
    }
    this.assertCorrectiveActionPlacement(session, siteId, input.assignedToUserId ?? null);
    return { siteId, qaAuditId };
  }

  private assigneeName(session: SessionUser, userId: string | null): string | null {
    if (!userId) return null;
    const profile = this.store.db.profiles.find(
      (row) => row.id === userId && row.homeAgencyId === session.agencyId,
    );
    return profile?.fullName ?? null;
  }

  /** Mirrors public.readiness_evidence. */
  async getReadinessSources(): Promise<ReadinessSources> {
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    const db = this.store.db;
    const today = centralTodayIso();
    const canCerts =
      hasPermission(session, "hr.view_staff") ||
      hasPermission(session, "certificates.manage") ||
      canReadAsAuditor(session);
    const canTrainings = canViewTrainingRoster(session);
    const canEvents = canViewGerReports(session);
    const memberships = db.memberships.filter(
      (row) =>
        row.agencyId === session.agencyId &&
        row.roleKey !== "auditor" &&
        (!row.expiresOn || row.expiresOn >= today),
    );
    const staff = !canCerts && !canTrainings ? [] : trainingRosterEntries({
      session,
      memberships,
      assignments: db.assignments.filter((row) => row.agencyId === session.agencyId),
      individualSiteById: new Map(db.individuals.map((row) => [row.id, row.siteId])),
      today,
    }).flatMap(({ userId }) => {
      const profile = db.profiles.find((row) => row.id === userId);
      const member = memberships.find((row) => row.userId === userId);
      return profile && member
        ? [{ userId, name: profile.fullName, roleKey: member.roleKey }]
        : [];
    });
    const ids = new Set(staff.map((row) => row.userId));
    // Loaded on demand: the HR store is large and only Audit Me needs it here.
    const { createHrStore } = await import("./hrStore");
    const requirements = (
      await createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey }).listReadinessRequirements()
    ).flatMap((row) =>
      row.dmhRequirementId
        ? [{ id: row.id, label: row.label, kind: row.kind, key: row.key, recordKeys: row.dmhRecordKeys ?? [], dmhRequirementId: row.dmhRequirementId, dueEveryDays: row.dueEveryDays, requiredRoleKeys: row.requiredRoleKeys }]
        : [],
    );
    const certificates: ReadinessRecord[] = !canCerts ? [] : this.certificatesOf()
      .filter((row) => row.agencyId === session.agencyId && ids.has(row.userId))
      .map((row) => ({ userId: row.userId, recordKey: row.certName, recordedOn: row.issuedOn, expiresOn: row.expiresOn }));
    // Certificates HR approved for a mapped requirement count under the name
    // that mapping accepts, as public.readiness_evidence reports them.
    const linked = (kind: "certificate" | "training"): ReadinessRecord[] =>
      this.certificatesOf().flatMap((row) => {
        const mapping = row.agencyId === session.agencyId && ids.has(row.userId)
          ? requirements.find((r) => r.kind === kind && r.id === row.requirementId) : undefined;
        return mapping
          ? [{ userId: row.userId, recordKey: mapping.recordKeys[0] ?? mapping.key, recordedOn: row.issuedOn, expiresOn: row.expiresOn }]
          : [];
      });
    if (canCerts) certificates.push(...linked("certificate"));
    const trainings: ReadinessRecord[] = !canTrainings ? [] : this.p2Collections().trainingRequirements
      .filter((row) => row.agencyId === session.agencyId && ids.has(row.userId) && row.status !== "waived_na")
      .flatMap((row) => {
        const signoff = this.p2SignoffFor(row.id);
        return signoff && !signoff.na
          ? [{ userId: row.userId, recordKey: row.topicId, recordedOn: signoff.signedOn, expiresOn: signoff.nextDueOn }]
          : [];
      });
    if (canTrainings) trainings.push(...linked("training"));
    return {
      staff,
      requirements,
      certificates: { state: canCerts ? "ok" : "not_permitted", records: certificates },
      trainings: { state: canTrainings ? "ok" : "not_permitted", records: trainings },
      eventReports: {
        state: canEvents ? "ok" : "not_permitted",
        count: !canEvents ? 0 : this.gerReportsOf().filter(
          (row) =>
            row.agencyId === session.agencyId &&
            (row.status === "submitted" || row.status === "approved") &&
            canAccessSite(session, row.siteId),
        ).length,
      },
    };
  }

  async listCorrectiveActions(input?: {
    status?: "open" | "in_progress" | "resolved" | "overdue";
    assignedToUserId?: string;
  }): Promise<CorrectiveAction[]> {
    const session = assertSession(this.store);
    const now = new Date();
    let rows = this.correctiveActionsOf().filter((row) => this.actionInScope(session, row));
    if (input?.assignedToUserId) {
      rows = rows.filter((row) => row.assignedToUserId === input.assignedToUserId);
    }
    if (input?.status) {
      rows = rows.filter(
        (row) => deriveCorrectiveActionStatus(row, now) === input.status,
      );
    }
    return sortCorrectiveActions(rows, now);
  }

  async addCorrectiveAction(input: AddCorrectiveActionInput): Promise<CorrectiveAction> {
    const session = assertSession(this.store);
    this.assertCorrectiveActionWrite(session);
    const errors = validateCorrectiveActionInput(input);
    if (errors.length > 0) throw new Error(errors[0]);
    const assigneeId = input.assignedToUserId ?? null;
    if (assigneeId) this.requireAgencyProfile(session, assigneeId);
    const placement = this.resolveNewCorrectiveActionSite(session, input);
    const now = new Date().toISOString();
    const action: CorrectiveAction = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      title: input.title.trim(),
      description: input.description?.trim() ?? "",
      assignedToUserId: assigneeId,
      assignedToName: this.assigneeName(session, assigneeId),
      dueOn: input.dueOn?.trim() || null,
      storedStatus: "open",
      linkedRiskId: input.linkedRiskId ?? null,
      linkedRiskSource: input.linkedRiskSource ?? null,
      siteId: placement.siteId,
      qaAuditId: placement.qaAuditId,
      createdByUserId: session.userId,
      createdAt: now,
      resolvedAt: null,
    };
    this.correctiveActionsOf().unshift(action);
    log(
      this.store,
      session,
      "corrective_action.added",
      `Corrective action "${action.title}" created${action.assignedToName ? `, assigned to ${action.assignedToName}` : ""}`,
      "corrective_action",
      action.id,
    );
    await persistMeta(this.store);
    return action;
  }

  async updateCorrectiveAction(
    id: string,
    input: UpdateCorrectiveActionInput,
  ): Promise<CorrectiveAction> {
    const session = assertSession(this.store);
    this.assertCorrectiveActionWrite(session);
    const action = this.findCorrectiveAction(session, id);
    if (input.title !== undefined) {
      const errors = validateCorrectiveActionInput({
        title: input.title,
        dueOn: input.dueOn ?? action.dueOn,
      });
      if (errors.length > 0) throw new Error(errors[0]);
      action.title = input.title.trim();
    }
    if (input.dueOn !== undefined) {
      const errors = validateCorrectiveActionInput({
        title: action.title,
        dueOn: input.dueOn,
      });
      if (errors.length > 0) throw new Error(errors[0]);
      action.dueOn = input.dueOn?.trim() || null;
    }
    if (input.siteId !== undefined || input.assignedToUserId !== undefined) {
      const nextSiteId = input.siteId !== undefined ? input.siteId : action.siteId;
      const nextAssigneeId =
        input.assignedToUserId !== undefined ? input.assignedToUserId : action.assignedToUserId;
      if (input.siteId === null && action.siteId && !this.isCorrectiveActionManager(session)) {
        throw new Error("Only agency management can move an action agency-wide.");
      }
      this.assertCorrectiveActionPlacement(session, nextSiteId, nextAssigneeId);
      if (input.siteId !== undefined) action.siteId = input.siteId;
    }
    if (input.description !== undefined) action.description = input.description?.trim() ?? "";
    if (input.assignedToUserId !== undefined) {
      if (input.assignedToUserId) this.requireAgencyProfile(session, input.assignedToUserId);
      action.assignedToUserId = input.assignedToUserId;
      action.assignedToName = this.assigneeName(session, input.assignedToUserId);
    }
    if (input.storedStatus !== undefined) action.storedStatus = input.storedStatus;
    if (input.linkedRiskId !== undefined) action.linkedRiskId = input.linkedRiskId;
    if (input.linkedRiskSource !== undefined)
      action.linkedRiskSource = input.linkedRiskSource;
    if (action.storedStatus === "resolved" && !action.resolvedAt) {
      action.resolvedAt = new Date().toISOString();
    } else if (action.storedStatus !== "resolved") {
      action.resolvedAt = null;
    }
    log(
      this.store,
      session,
      "corrective_action.updated",
      `Corrective action "${action.title}" updated`,
      "corrective_action",
      action.id,
    );
    await persistMeta(this.store);
    return action;
  }

  async resolveCorrectiveAction(id: string): Promise<CorrectiveAction> {
    return this.updateCorrectiveAction(id, { storedStatus: "resolved" });
  }

  // ===== THERAP-CORE-GAPS-1 (event reports, behavior, health trackers) =====

  private gerReportsOf() {
    return (this.store.db.gerReports ??= []);
  }

  private behaviorPlansOf() {
    return (this.store.db.behaviorPlans ??= []);
  }

  private healthTrackEntriesOf() {
    return (this.store.db.healthTrackEntries ??= []);
  }

  private healthTrackEntryHistoryOf() {
    return (this.store.db.healthTrackEntryHistory ??= []);
  }

  /** Active house-manager user ids assigned to a site (direct alert targets). */
  private houseManagerIdsForSite(session: SessionUser, siteId: string): string[] {
    return this.store.db.memberships
      .filter(
        (m) =>
          m.agencyId === session.agencyId &&
          m.roleKey === "house_manager" &&
          m.siteId === siteId &&
          (!m.expiresOn || m.expiresOn >= todayIso()),
      )
      .map((m) => m.userId);
  }

  /** Queue an incident.followup alert row (idempotent by dedupeKey). */
  private queueFollowupAlert(input: {
    agencyId: string;
    userId: string | null;
    roleKey: string | null;
    title: string;
    body: string;
    deepLink: string;
    entityType: string;
    entityId: string;
    dedupeKey: string;
  }) {
    const db = this.store.db;
    db.notifications ??= [];
    if (db.notifications.some((n) => n.dedupeKey === input.dedupeKey)) return;
    db.notifications.push({
      id: crypto.randomUUID(),
      agencyId: input.agencyId,
      userId: input.userId,
      roleKey: input.roleKey,
      type: "incident.followup",
      title: input.title,
      body: input.body,
      deepLink: input.deepLink,
      entityType: input.entityType,
      entityId: input.entityId,
      dedupeKey: input.dedupeKey,
      createdAt: new Date().toISOString(),
      readAt: null,
    });
  }

  private individualName(individualId: string): string {
    return (
      this.store.db.individuals.find((row) => row.id === individualId)
        ?.fullName ?? "An Individual"
    );
  }

  /**
   * GER site access: the site scope, widened for nurses — clinical reviewers
   * cover every home in the agency, not one house.
   */
  private canAccessGerSite(session: SessionUser, siteId: string): boolean {
    return canAccessSite(session, siteId) || session.roleKey === "nurse";
  }

  private findGerReport(session: SessionUser, id: string): GerReport {
    const report = this.gerReportsOf().find(
      (row) => row.id === id && row.agencyId === session.agencyId,
    );
    if (!report) throw new Error("Event report not found.");
    if (!this.canAccessGerSite(session, report.siteId)) {
      throw new Error("Event report not found.");
    }
    // Reporter-only read for DSPs: a report they did not author is
    // indistinguishable from one that does not exist.
    if (!canReadGerReport(report, session)) {
      throw new Error("Event report not found.");
    }
    return report;
  }

  /** Fan a submitted report out to HM (direct) + PM/nurse (broadcasts). */
  private queueGerSubmitNotifications(session: SessionUser, report: GerReport) {
    const name = this.individualName(report.individualId);
    const targets = gerSubmitNotificationTargets({
      gerId: report.id,
      houseManagerUserIds: this.houseManagerIdsForSite(session, report.siteId),
    });
    for (const target of targets) {
      this.queueFollowupAlert({
        agencyId: session.agencyId,
        userId: target.userId,
        roleKey: target.roleKey,
        title: `${report.severity} event report — ${name}`,
        body: `${report.eventType} on ${report.eventDate} was submitted and needs review and follow-up.`,
        deepLink: `/plans/${report.individualId}`,
        entityType: "ger_report",
        entityId: report.id,
        dedupeKey: target.dedupeKey,
      });
    }
  }

  /** First submission starts the clocks; resubmitting keeps that time. */
  private stampGerDeadlines(report: GerReport) {
    Object.assign(
      report,
      gerDeadlineStamps(
        report.severity,
        report.submittedAt ?? new Date().toISOString(),
        this.rulesForAgency(report.agencyId).eventDeadlines,
      ),
    );
  }

  private agencyTimezone(agencyId: string): string | undefined {
    return this.store.db.agencies.find((row) => row.id === agencyId)?.timezone;
  }

  /** Demo mirror of private.sweep_event_deadlines: one notice per missed deadline per person. */
  private queueGerDeadlineNotifications(session: SessionUser, report: GerReport) {
    for (const deadline of gerDeadlines(report)) {
      if (deadline.state === "overdue") this.notifyGerDeadline(session, report, deadline.kind, formatGerDue(deadline.dueAt, this.agencyTimezone(report.agencyId)), `incident.deadline:${report.id}:${deadline.kind}:`);
    }
  }

  /** Mirror of private.notify_ger_deadline: who is told, and what it says when nobody else can act. */
  private notifyGerDeadline(session: SessionUser, report: GerReport, kind: GerDeadlineKind, due: string, keyPrefix: string) {
    const permission = kind === "approve" ? "ger.review" : "ger.resolve";
    const canAct = this.gerPeople(session, report.siteId, permission);
    const allowed = kind === "followUp" ? canAct : canAct.filter((p) => p.userId !== report.createdByUserId);
    const members = this.activeMembers(session.agencyId);
    const placed = allowed.filter((p) => {
      const member = members.find((m) => m.userId === p.userId);
      return !member?.siteId || member.siteId === report.siteId || p.roleKey === "house_manager" || p.userId === report.assignedManagerUserId;
    });
    const stuck = allowed.length === 0;
    const people = placed.length > 0 ? placed : stuck ? members.filter((m) => m.roleKey === "administrator") : allowed;
    const notice = gerOverdueNotice(this.individualName(report.individualId), report, kind, due, stuck);
    for (const { userId } of people) {
      this.queueFollowupAlert({
        agencyId: session.agencyId,
        userId,
        roleKey: null,
        ...notice,
        deepLink: `/plans/${report.individualId}`,
        entityType: "ger_report",
        entityId: report.id,
        dedupeKey: keyPrefix + userId,
      });
    }
  }

  /** Overdue follow-ups alert the assigned manager (or the HM/PM/nurse set). */
  private queueGerOverdueNotifications(session: SessionUser, report: GerReport) {
    this.queueGerDeadlineNotifications(session, report);
    if (!gerNeedsFollowUp(report)) return;
    const display = report.resolutionDueOn && report.resolutionDueOn < todayIso();
    if (!display) return;
    const name = this.individualName(report.individualId);
    const targets = gerSubmitNotificationTargets({
      gerId: `${report.id}:overdue:${report.resolutionDueOn}`,
      houseManagerUserIds: report.assignedManagerUserId
        ? [report.assignedManagerUserId]
        : this.houseManagerIdsForSite(session, report.siteId),
    });
    for (const target of targets) {
      this.queueFollowupAlert({
        agencyId: session.agencyId,
        userId: target.userId,
        roleKey: target.roleKey,
        title: `Event follow-up overdue — ${name}`,
        body: `Follow-up on the ${report.eventType} of ${report.eventDate} was due ${report.resolutionDueOn} and is still open.`,
        deepLink: `/plans/${report.individualId}`,
        entityType: "ger_report",
        entityId: report.id,
        dedupeKey: target.dedupeKey,
      });
    }
  }

  // ----- T791: a fall with an injury in a shift note asks for a report -----
  // Demo mirror of 20261225180000_t791_fall_report_prompts.sql and
  // 20261226100000_t791_fall_prompt_followups.sql.

  private fallPromptsOf() {
    return (this.store.db.fallPrompts ??= []);
  }

  private noteFallPartsOf(note: Pick<ShiftNote, "id" | "summary">): string[] {
    return noteFallParts(note.summary, this.store.db.shiftNoteScores.filter((s) => s.noteId === note.id));
  }

  /** private.forget_unsaid_falls, then private.check_note_for_fall */
  private checkNoteForFall(session: SessionUser, note: ShiftNote, partsBefore: string[]) {
    const prompts = this.fallPromptsOf();
    const parts = this.noteFallPartsOf(note);
    const own = prompts.filter((p) => p.noteId === note.id);
    // Set aside by an older version of the demo: it answered what was there.
    for (const p of own) {
      if (p.status === "dismissed") p.saidWhenDismissed = (p.saidWhenDismissed ?? partsBefore).filter((part) => partsBefore.includes(part));
    }
    if (parts.length === 0 || own.some((p) => p.status !== "dismissed")) return;
    const answered = own.flatMap((p) => p.saidWhenDismissed ?? []);
    if (parts.every((part) => answered.includes(part))) return;
    const waiting = prompts.some(
      (p) => p.individualId === note.individualId && p.status === "open" && sameFallDay(p.noteDate, note.noteDate),
    );
    if (waiting || this.gerReportsOf().some((r) => r.agencyId === note.agencyId && reportCoversFall(r, note.individualId, note.noteDate))) {
      if (!this.store.db.audit.some((e) => e.action === "fall_prompt.same_fall" && e.targetId === note.id)) {
        log(this.store, session, "fall_prompt.same_fall",
          waiting
            ? "A shift note mentions a fall that is already waiting for an event report"
            : "A shift note mentions a fall that already has an event report",
          "shift_note", note.id);
      }
      return;
    }
    const now = new Date();
    const prompt: FallPrompt = {
      id: crypto.randomUUID(),
      agencyId: note.agencyId,
      individualId: note.individualId,
      noteId: note.id,
      noteDate: note.noteDate,
      authorUserId: note.staffUserId,
      authorName: note.staffName,
      status: "open",
      dueAt: new Date(now.getTime() + this.rulesForAgency(note.agencyId).eventDeadlines.high.approveHours * 3_600_000).toISOString(),
      gerReportId: null,
      dismissedByName: "",
      dismissReason: "",
      createdAt: now.toISOString(),
    };
    prompts.push(prompt);
    log(this.store, session, "fall_prompt.opened",
      "A shift note says someone fell and was hurt: event report asked for", "fall_prompt", prompt.id);
    this.notifyFallPrompt(session, prompt, "needed");
  }

  /** private.notify_fall_prompt */
  private notifyFallPrompt(session: SessionUser, prompt: FallPrompt, kind: "needed" | "overdue" | "dismissed") {
    const members = this.activeMembers(session.agencyId);
    const author = members.find(
      (m) => m.userId === prompt.authorUserId && permissionsFor(this.store, m.agencyId, m.roleKey)["ger.create"] === true,
    );
    const siteId = this.store.db.individuals.find((row) => row.id === prompt.individualId)?.siteId ?? "";
    const managers = this.gerPeople(session, siteId, "ger.resolve").filter((p) => {
      const member = members.find((m) => m.userId === p.userId);
      return !member?.siteId || member.siteId === siteId || p.roleKey === "house_manager";
    });
    const people = kind === "needed" && author
      ? [author.userId]
      : [
          ...(managers.length > 0 ? managers : members.filter((m) => m.roleKey === "administrator")).map((p) => p.userId),
          ...(kind === "overdue" && author ? [author.userId] : []),
        ];
    const day = new Date(`${prompt.noteDate.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const timezone = this.store.db.agencies.find((row) => row.id === prompt.agencyId)?.timezone;
    const [title, body] = {
      needed: ["Event report needed: a fall with an injury",
        `a shift note for ${day} says this person fell and was hurt. File an event report by ${fallPromptDue(prompt.dueAt, timezone)}, or say why one is not needed.`],
      overdue: ["Event report overdue: a fall with an injury",
        `a shift note for ${day} says this person fell and was hurt. No event report has been submitted.`],
      dismissed: ["A fall was marked as not needing an event report",
        `the shift note is from ${day}. ${prompt.dismissedByName || "A staff member"} said no report is needed. Open this to check the reason.`],
    }[kind];
    for (const userId of new Set(people)) {
      this.queueFollowupAlert({
        agencyId: session.agencyId,
        userId,
        roleKey: null,
        title,
        body: `${this.individualName(prompt.individualId)}: ${body}`,
        deepLink: shiftNoteDeepLink(prompt.individualId),
        entityType: "fall_prompt",
        entityId: prompt.id,
        dedupeKey: `fall_prompt:${prompt.id}:${kind}:${userId}`,
      });
    }
  }

  /** private.ger_reports_answer_fall_prompt */
  private answerFallPrompts(session: SessionUser, report: GerReport) {
    for (const prompt of this.fallPromptsOf()) {
      if (prompt.status !== "open" || prompt.agencyId !== report.agencyId || !reportCoversFall(report, prompt.individualId, prompt.noteDate)) continue;
      prompt.status = "reported";
      prompt.gerReportId = report.id;
      log(this.store, session, "fall_prompt.reported",
        "The event report a shift note asked for was submitted", "fall_prompt", prompt.id);
    }
  }

  /** The select policy on fall_report_prompts. */
  private canSeeFallPrompt(session: SessionUser, prompt: FallPrompt): boolean {
    const siteId = this.store.db.individuals.find((row) => row.id === prompt.individualId)?.siteId;
    return prompt.agencyId === session.agencyId && !!siteId && this.canAccessGerSite(session, siteId) &&
      (prompt.authorUserId === session.userId || session.permissions["ger.resolve"] === true || session.roleKey === "auditor");
  }

  async listFallPrompts(): Promise<FallPrompt[]> {
    const session = assertSession(this.store);
    const open = this.fallPromptsOf().filter((p) => p.status === "open" && this.canSeeFallPrompt(session, p));
    // The database's sweep does this every 15 minutes; the demo has no clock.
    for (const prompt of open) if (fallPromptOverdue(prompt)) this.notifyFallPrompt(session, prompt, "overdue");
    return open.sort((a, b) => a.dueAt.localeCompare(b.dueAt)).map((p) => ({ ...p }));
  }

  async getFallPrompt(id: string): Promise<FallPrompt | null> {
    const session = assertSession(this.store);
    const prompt = this.fallPromptsOf().find((p) => p.id === id);
    return prompt && this.canSeeFallPrompt(session, prompt) ? { ...prompt } : null;
  }

  async dismissFallPrompt(id: string, reason: string): Promise<void> {
    const session = assertSession(this.store);
    const prompt = this.fallPromptsOf().find((p) => p.id === id);
    if (!prompt || !this.canSeeFallPrompt(session, prompt) || !canDismissFallPrompt(prompt, session)) {
      throw new Error("This reminder was not found, or it is not yours to close.");
    }
    if (prompt.status !== "open") throw new Error("This reminder is already closed.");
    const text = reason.trim();
    if (!text) throw new Error(FALL_DISMISS_NEEDS_REASON);
    if (text.length > FALL_DISMISS_REASON_MAX) throw new Error(`Reasons are limited to ${FALL_DISMISS_REASON_MAX} characters.`);
    const note = this.store.db.shiftNotes.find((row) => row.id === prompt.noteId);
    Object.assign(prompt, {
      status: "dismissed", dismissReason: text, dismissedByName: session.fullName,
      saidWhenDismissed: note ? this.noteFallPartsOf(note) : [],
    });
    log(this.store, session, "fall_prompt.dismissed",
      "A fall in a shift note was marked as not needing an event report. The reason is on the reminder.",
      "fall_prompt", prompt.id);
    if (session.permissions["ger.resolve"] !== true) this.notifyFallPrompt(session, prompt, "dismissed");
    await persistMeta(this.store);
  }

  async listGerReports(input: GerReportFilter): Promise<GerReport[]> {
    const session = assertSession(this.store);
    if (!canViewGerReports(session)) return [];
    if (!this.canAccessGerSite(session, input.siteId)) return [];
    const rows = this.gerReportsOf().filter(
      (row) =>
        row.agencyId === session.agencyId && row.siteId === input.siteId && canReadGerReport(row, session) &&
        (!input.individualId || row.individualId === input.individualId || row.linkedIndividualIds.includes(input.individualId)) &&
        (!input.from || row.eventDate >= input.from) && (!input.to || row.eventDate <= input.to),
    );
    if (!input.individualId) for (const row of rows) this.queueGerOverdueNotifications(session, row);
    return sortGerReports(rows);
  }

  /** T663: one report by id; null when it is gone or outside this person's access. */
  async getGerReport(id: string): Promise<GerReport | null> {
    const session = assertSession(this.store);
    if (!canViewGerReports(session)) return null;
    try {
      return this.findGerReport(session, id);
    } catch {
      return null;
    }
  }

  async listAgencyGerReports(): Promise<GerReport[]> {
    const session = assertSession(this.store);
    if (!canViewGerReports(session)) return [];
    const rows = this.gerReportsOf().filter(
      (row) =>
        row.agencyId === session.agencyId &&
        (row.status === "submitted" || row.status === "approved") &&
        this.canAccessGerSite(session, row.siteId) &&
        canReadGerReport(row, session),
    );
    for (const row of rows) this.queueGerOverdueNotifications(session, row);
    return sortGerReports(rows);
  }

  /**
   * GER site integrity: a report belongs to the home its Individual lives
   * at. Resolve every Individual on the draft to their home so validation
   * can reject a report filed under the wrong home — and its alerts and
   * review queue can never route to the wrong home's managers.
   */
  private gerSiteContext(session: SessionUser, draft: GerReportDraft) {
    const person = accessibleIndividual(this.store, session, draft.individualId);
    const linkedSiteIds: Record<string, string | null> = {};
    for (const linkedId of draft.linkedIndividualIds ?? []) {
      const linked = this.store.db.individuals.find(
        (row) => row.id === linkedId && row.agencyId === session.agencyId,
      );
      linkedSiteIds[linkedId] = linked ? linked.siteId : null;
    }
    return {
      person,
      context: { individualSiteId: person.siteId, linkedSiteIds },
    };
  }

  async createGerReport(draft: GerReportDraft): Promise<GerReport> {
    const session = assertSession(this.store);
    assertCan(session, "ger.create");
    const { person, context } = this.gerSiteContext(session, draft);
    const errors = validateGerDraft(draft, context);
    if (errors.length > 0) throw new Error(errors[0]);
    if (!this.canAccessGerSite(session, person.siteId)) {
      throw new Error("You do not have permission to do that.");
    }
    const now = new Date().toISOString();
    const report: GerReport = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: person.siteId,
      individualId: draft.individualId,
      linkedIndividualIds: draft.linkedIndividualIds ?? [],
      eventDate: draft.eventDate,
      eventTime: draft.eventTime,
      location: draft.location ?? "",
      eventType: draft.eventType,
      severity: draft.severity,
      description: draft.description.trim(),
      immediateActions: draft.immediateActions ?? "",
      notificationsMade: draft.notificationsMade ?? [],
      witnesses: draft.witnesses ?? "",
      reporterName: draft.reporterName.trim(),
      reporterSignature: draft.reporterSignature.trim(),
      reporterDate: draft.reporterDate,
      status: "draft",
      reviewNote: "",
      reviewedByUserId: null,
      reviewedAt: null,
      resolutionStatus: "unaddressed",
      investigationRequired: false,
      investigationNotes: "",
      assignedManagerUserId: null,
      resolutionDueOn: null,
      closureNote: "",
      resolvedByUserId: null,
      resolvedAt: null,
      createdByUserId: session.userId,
      createdAt: now,
      updatedAt: now,
    };
    this.gerReportsOf().unshift(report);
    log(
      this.store,
      session,
      "ger.created",
      `Event report (${report.eventType}) drafted for ${this.individualName(report.individualId)}`,
      "ger_report",
      report.id,
    );
    await persistMeta(this.store);
    return report;
  }

  async updateGerReport(id: string, draft: GerReportDraft): Promise<GerReport> {
    const session = assertSession(this.store);
    assertCan(session, "ger.create");
    const report = this.findGerReport(session, id);
    if (!canEditGerReportBody(report, session)) {
      throw new Error("Only a draft or returned report can be edited.");
    }
    // Changing the Individual re-derives the home in the same edit: the
    // report, its dashboard rows, and its alerts can never point at two
    // different homes.
    const { person, context } = this.gerSiteContext(session, draft);
    const effectiveDraft = { ...draft, siteId: person.siteId };
    const errors = validateGerDraft(effectiveDraft, context);
    if (errors.length > 0) throw new Error(errors[0]);
    if (!this.canAccessGerSite(session, person.siteId)) {
      throw new Error("You do not have permission to do that.");
    }
    Object.assign(report, {
      siteId: person.siteId,
      individualId: draft.individualId,
      linkedIndividualIds: draft.linkedIndividualIds ?? [],
      eventDate: draft.eventDate,
      eventTime: draft.eventTime,
      location: draft.location ?? "",
      eventType: draft.eventType,
      severity: draft.severity,
      description: draft.description.trim(),
      immediateActions: draft.immediateActions ?? "",
      notificationsMade: draft.notificationsMade ?? [],
      witnesses: draft.witnesses ?? "",
      reporterName: draft.reporterName.trim(),
      reporterSignature: draft.reporterSignature.trim(),
      reporterDate: draft.reporterDate,
      updatedAt: new Date().toISOString(),
    });
    await persistMeta(this.store);
    return report;
  }

  async submitGerReport(id: string): Promise<GerReport> {
    const session = assertSession(this.store);
    assertCan(session, "ger.create");
    const report = this.findGerReport(session, id);
    if (report.status === "submitted" || report.status === "approved") {
      throw new Error("This report has already been submitted.");
    }
    if (
      report.createdByUserId !== session.userId &&
      session.permissions["ger.review"] !== true
    ) {
      throw new Error("Only the author or a reviewer can submit this report.");
    }
    const errors = validateGerDraft(report);
    if (errors.length > 0) throw new Error(errors[0]);
    report.status = "submitted";
    this.stampGerDeadlines(report);
    if (report.resolutionStatus === "resolved") {
      report.resolutionStatus = "unaddressed";
      report.resolvedAt = null;
      report.resolvedByUserId = null;
    }
    report.updatedAt = new Date().toISOString();
    this.queueGerSubmitNotifications(session, report);
    this.answerFallPrompts(session, report);
    log(
      this.store,
      session,
      "ger.submitted",
      `Event report (${report.eventType}, ${report.severity}) submitted for ${this.individualName(report.individualId)}`,
      "ger_report",
      report.id,
    );
    await persistMeta(this.store);
    return report;
  }

  async reviewGerReport(
    id: string,
    decision: "approved" | "returned",
    note?: string,
  ): Promise<GerReport> {
    const session = assertSession(this.store);
    assertCan(session, "ger.review");
    const report = this.findGerReport(session, id);
    if (!canDecideGerReport(report, session)) {
      throw new Error("Only a submitted report can be reviewed.");
    }
    const refusal = gerDecisionRefusal(report, session, decision, note ?? "");
    if (refusal) throw new Error(refusal);
    report.status = decision;
    report.reviewNote = (note ?? "").trim();
    report.reviewedByUserId = session.userId;
    report.reviewedAt = new Date().toISOString();
    report.updatedAt = report.reviewedAt;
    log(
      this.store,
      session,
      decision === "approved" ? "ger.approved" : "ger.returned",
      `Event report (${report.eventType}) ${decision === "approved" ? "approved" : "returned for corrections"} for ${this.individualName(report.individualId)}`,
      "ger_report",
      report.id,
    );
    await persistMeta(this.store);
    return report;
  }

  async updateGerResolution(
    id: string,
    patch: GerResolutionPatch,
  ): Promise<GerReport> {
    const session = assertSession(this.store);
    assertCan(session, "ger.resolve");
    const report = this.findGerReport(session, id);
    if (report.status !== "submitted" && report.status !== "approved") {
      throw new Error("Follow-up starts once a report is submitted.");
    }
    if (isGerReporter(report, session) && (patch.resolutionStatus ?? report.resolutionStatus) === "resolved") {
      throw new Error(GER_OWN_REPORT.close);
    }
    const errors = validateGerResolution(patch, report);
    if (errors.length > 0) throw new Error(errors[0]);
    const reassigned =
      patch.assignedManagerUserId !== undefined && patch.assignedManagerUserId !== report.assignedManagerUserId;
    if (reassigned && patch.assignedManagerUserId &&
        !this.gerOwnerCandidates(session, report.siteId).some((c) => c.userId === patch.assignedManagerUserId)) {
      throw new Error("That person cannot own this follow-up. Choose a manager or nurse who covers this home.");
    }
    if (patch.resolutionStatus !== undefined) {
      report.resolutionStatus = patch.resolutionStatus;
      report.followUpStartedAt =
        patch.resolutionStatus === "unaddressed"
          ? null
          : report.followUpStartedAt ?? new Date().toISOString();
    }
    if (patch.investigationRequired !== undefined) {
      report.investigationRequired = patch.investigationRequired;
    }
    if (patch.investigationNotes !== undefined) {
      report.investigationNotes = patch.investigationNotes;
    }
    if (patch.assignedManagerUserId !== undefined) {
      report.assignedManagerUserId = patch.assignedManagerUserId;
    }
    if (patch.resolutionDueOn !== undefined) {
      report.resolutionDueOn = patch.resolutionDueOn || null;
    }
    if (patch.closureNote !== undefined) {
      report.closureNote = patch.closureNote;
    }
    if (reassigned) this.recordGerOwner(session, report);
    if (report.resolutionStatus === "resolved") {
      report.resolvedByUserId = session.userId;
      report.resolvedAt = new Date().toISOString();
    }
    report.updatedAt = new Date().toISOString();
    log(
      this.store,
      session,
      "ger.resolution_updated",
      `Event follow-up updated (${report.resolutionStatus.replace("_", " ")}) for ${this.individualName(report.individualId)}`,
      "ger_report",
      report.id,
    );
    await persistMeta(this.store);
    return report;
  }

  // ----- T777: named owners (mirror of 20261224170000) -----

  /** Members who can sign in today, with their names. */
  private activeMembers(agencyId: string) {
    return this.store.db.memberships.flatMap((member) => {
      const profile = this.store.db.profiles.find((row) => row.id === member.userId);
      return member.agencyId === agencyId && profile && !profile.deactivatedAt && !profile.deletedAt
        ? [{ ...member, name: profile.fullName }]
        : [];
    });
  }

  private gerOwnerCandidates(session: SessionUser, siteId: string): OwnerCandidate[] {
    return this.gerPeople(session, siteId, "ger.resolve");
  }

  /** Mirror of private.can_act_on_ger: who holds this permission for reports at this home. */
  private gerPeople(session: SessionUser, siteId: string, permission: "ger.review" | "ger.resolve"): OwnerCandidate[] {
    return this.activeMembers(session.agencyId)
      .filter((m) =>
        canOwnGer(m, siteId, permissionsFor(this.store, m.agencyId, m.roleKey)[permission] === true,
          this.store.db.assignments, centralTodayIso()))
      .map((m) => ({ userId: m.userId, name: m.name, roleKey: m.roleKey }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  private currentAdmissionOwner(individualId: string) {
    return (this.store.db.ownershipAssignments ?? [])
      .filter((row) => row.individualId === individualId && !row.gerReportId)
      .at(-1);
  }

  private canActAsAdmissionOwner(agencyId: string, userId: string | null | undefined): boolean {
    return this.activeMembers(agencyId).some((m) => m.userId === userId && canOwnAdmission(m, centralTodayIso()));
  }

  /** Adds the record both kinds share; returns it so the caller can send the notice. */
  private pushOwnership(
    session: SessionUser,
    row: Pick<OwnershipAssignment, "individualId" | "gerReportId" | "ownerUserId" | "source">,
  ): OwnershipAssignment {
    const now = new Date().toISOString();
    const saved: OwnershipAssignment = {
      ...row,
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      ownerName: this.store.db.profiles.find((p) => p.id === row.ownerUserId)?.fullName ?? "",
      assignedByUserId: session.userId,
      assignedByName: session.fullName,
      notifiedAt: row.ownerUserId && row.ownerUserId !== session.userId ? now : null,
      createdAt: now,
    };
    (this.store.db.ownershipAssignments ??= []).push(saved);
    return saved;
  }

  private recordAdmissionOwner(session: SessionUser, individualId: string, ownerUserId: string, source: "default" | "picked") {
    const before = this.currentAdmissionOwner(individualId);
    const saved = this.pushOwnership(session, { individualId, gerReportId: null, ownerUserId, source });
    const name = this.individualName(individualId);
    log(
      this.store,
      session,
      "individual.admission_owner_set",
      // The person is the target, never named: HR reads this feed (T535).
      `${saved.ownerName} is now the ISP admission owner` +
        (source === "default" ? " (set at admission: the only program manager for this home)" : "") +
        (before?.ownerName ? `. Before: ${before.ownerName}` : "") + ".",
      "individual",
      individualId,
    );
    if (saved.notifiedAt) {
      this.pushRecognitionNotification({
        agencyId: session.agencyId,
        userId: ownerUserId,
        roleKey: null,
        type: "admission.owner_assigned",
        ...admissionOwnerNotice(name),
        deepLink: `/plans/${individualId}#${ADMISSION_OWNER_SECTION}`,
        entityType: "individual",
        entityId: individualId,
        dedupeKey: `admission.owner_assigned:${saved.id}`,
      });
    }
  }

  /** At admission and re-admission. An owner who can still act is kept. */
  private applyDefaultAdmissionOwner(session: SessionUser, person: Pick<IndividualRecord, "id" | "siteId">) {
    if (this.canActAsAdmissionOwner(session.agencyId, this.currentAdmissionOwner(person.id)?.ownerUserId)) return;
    const owner = defaultAdmissionOwner(
      this.activeMembers(session.agencyId), person.siteId, this.store.db.assignments, centralTodayIso());
    if (owner) this.recordAdmissionOwner(session, person.id, owner, "default");
  }

  private recordGerOwner(session: SessionUser, report: GerReport) {
    const saved = this.pushOwnership(session, {
      individualId: report.individualId, gerReportId: report.id, ownerUserId: report.assignedManagerUserId, source: "picked",
    });
    log(
      this.store,
      session,
      saved.ownerUserId ? "ger.assigned" : "ger.unassigned",
      saved.ownerUserId ? `Event follow-up assigned to ${saved.ownerName}` : "Event follow-up has no assigned manager",
      "ger_report",
      report.id,
    );
    if (saved.notifiedAt) {
      this.queueFollowupAlert({
        agencyId: session.agencyId,
        userId: saved.ownerUserId,
        roleKey: null,
        ...gerAssignedNotice(this.individualName(report.individualId), report),
        deepLink: `/plans/${report.individualId}`,
        entityType: "ger_report",
        entityId: report.id,
        dedupeKey: `incident.assigned:${saved.id}`,
      });
    }
  }

  async getAdmissionOwner(individualId: string): Promise<AdmissionOwnerView> {
    const session = assertSession(this.store);
    const person = accessibleIndividual(this.store, session, individualId);
    const row = this.currentAdmissionOwner(individualId);
    const canAssign = person.status !== "discharged" && canChooseAdmissionOwner(session.roleKey);
    const members = this.activeMembers(session.agencyId);
    const today = centralTodayIso();
    return {
      owner: row
        ? {
            userId: row.ownerUserId,
            name: row.ownerName,
            roleKey: members.find((m) => m.userId === row.ownerUserId)?.roleKey ?? null,
            canAct: this.canActAsAdmissionOwner(session.agencyId, row.ownerUserId),
            source: row.source,
            assignedByUserId: row.assignedByUserId,
            assignedByName: row.assignedByName,
            assignedAt: row.createdAt,
            notifiedAt: row.notifiedAt,
          }
        : null,
      canAssign,
      suggestedUserId: canAssign ? defaultAdmissionOwner(members, person.siteId, this.store.db.assignments, today) : null,
      candidates: canAssign
        ? members
            .filter((m) => canOwnAdmission(m, today))
            .map((m) => ({ userId: m.userId, name: m.name, roleKey: m.roleKey }))
            .sort((a, b) => b.roleKey.localeCompare(a.roleKey) || a.name.localeCompare(b.name))
        : [],
    };
  }

  async setAdmissionOwner(individualId: string, ownerUserId: string): Promise<AdmissionOwnerView> {
    const session = assertSession(this.store);
    const person = accessibleIndividual(this.store, session, individualId);
    if (!canChooseAdmissionOwner(session.roleKey)) {
      throw new Error("Only a program manager or administrator can choose the ISP admission owner.");
    }
    if (person.status === "discharged") {
      throw new Error("This person is discharged. Re-admit them before choosing an owner.");
    }
    if (!this.canActAsAdmissionOwner(session.agencyId, ownerUserId)) {
      throw new Error("Choose a current program manager or administrator in this agency.");
    }
    if (this.currentAdmissionOwner(individualId)?.ownerUserId !== ownerUserId) {
      this.recordAdmissionOwner(session, individualId, ownerUserId, "picked");
      await persistMeta(this.store);
    }
    return this.getAdmissionOwner(individualId);
  }

  /** The report, if this person may read its handoff. A DSP reads only their own. */
  private readableGerHandoff(session: SessionUser, id: string): GerReport {
    if (!canViewGerReports(session)) throw new Error("Event report not found.");
    const report = this.findGerReport(session, id);
    if (session.roleKey === "dsp" && report.createdByUserId !== session.userId) {
      throw new Error("Event report not found.");
    }
    return report;
  }

  /** Mirror of private.ger_notices. */
  private gerNotices(id: string): GerHandoffView["notices"] {
    return (this.store.db.notifications ?? [])
      .filter((n) => n.entityType === "ger_report" && n.entityId === id &&
        /^incident\.(followup:ger|deadline):/.test(n.dedupeKey))
      .map((n) => {
        const [prefix, , kind] = n.dedupeKey.split(":");
        const picked = /:overdue:/.test(n.dedupeKey);
        const clock = prefix === "incident.deadline";
        return {
          reason: picked || clock ? ("overdue" as const) : ("submitted" as const),
          kind: picked ? ("followUp" as const) : clock ? (kind as GerDeadlineKind) : null,
          roleKey: n.roleKey,
          name: this.store.db.profiles.find((p) => p.id === n.userId)?.fullName ?? null,
          sentAt: n.createdAt,
        };
      });
  }

  async getGerOverdueNotices(ids: string[]): Promise<GerOverdueNotice[]> {
    const session = assertSession(this.store);
    return ids.flatMap((gerId) => {
      try {
        this.readableGerHandoff(session, gerId);
      } catch {
        return [];
      }
      return this.gerNotices(gerId)
        .filter((n) => n.reason === "overdue")
        .map(({ reason: _reason, ...n }) => ({ ...n, gerId }));
    });
  }

  async notifyGerOverdue(id: string): Promise<GerHandoffView> {
    const session = assertSession(this.store);
    const report = this.readableGerHandoff(session, id);
    if (session.permissions["ger.resolve"] !== true && session.permissions["ger.review"] !== true) {
      throw new Error("Only a manager or nurse can send overdue notices.");
    }
    const before = this.gerNotices(id).length;
    this.queueGerDeadlineNotifications(session, report);
    if (report.resolutionDueOn && report.resolutionDueOn < centralTodayIso() && gerOverdueKinds(report).includes("followUp")) {
      this.notifyGerDeadline(session, report, "followUp", report.resolutionDueOn,
        `incident.followup:ger:${report.id}:overdue:${report.resolutionDueOn}:hm:`);
    }
    const sent = this.gerNotices(id).length - before;
    if (sent > 0) {
      log(this.store, session, "ger.overdue_notified", "Overdue event report: notices sent", "ger_report", id);
      await persistMeta(this.store);
    }
    return this.getGerHandoff(id);
  }

  async getGerHandoff(id: string): Promise<GerHandoffView> {
    const session = assertSession(this.store);
    const report = this.readableGerHandoff(session, id);
    const others = (permission: "ger.review" | "ger.resolve") =>
      this.gerPeople(session, report.siteId, permission).filter((p) => p.userId !== report.createdByUserId);
    const owner = this.currentAdmissionOwner(report.individualId);
    return {
      candidates: session.permissions["ger.resolve"] === true ? this.gerOwnerCandidates(session, report.siteId) : [],
      admissionOwner: owner?.ownerUserId && this.canActAsAdmissionOwner(session.agencyId, owner.ownerUserId)
        ? { userId: owner.ownerUserId, name: owner.ownerName }
        : null,
      assignments: (this.store.db.ownershipAssignments ?? [])
        .filter((row) => row.gerReportId === id)
        .map((row) => ({
          userId: row.ownerUserId, name: row.ownerName, assignedByName: row.assignedByName,
          assignedAt: row.createdAt, notifiedAt: row.notifiedAt,
        })),
      notices: this.gerNotices(id),
      approvers: others("ger.review"),
      closers: others("ger.resolve"),
      canNotify: session.permissions["ger.resolve"] === true || session.permissions["ger.review"] === true,
    };
  }

  async deleteGerReport(id: string): Promise<void> {
    const session = assertSession(this.store);
    assertCan(session, "ger.create");
    const report = this.findGerReport(session, id);
    if (report.status !== "draft" || report.createdByUserId !== session.userId) {
      throw new Error("Only your own draft reports can be deleted.");
    }
    this.store.db.gerReports = this.gerReportsOf().filter((row) => row.id !== id);
    await persistMeta(this.store);
  }

  // ----- Behavior supports -----

  async getBehaviorPlan(individualId: string): Promise<BehaviorPlan | null> {
    const session = assertSession(this.store);
    if (!canViewBehavior(session)) return null;
    accessibleIndividual(this.store, session, individualId);
    return (
      this.behaviorPlansOf().find(
        (row) =>
          row.agencyId === session.agencyId &&
          row.individualId === individualId &&
          row.active,
      ) ?? null
    );
  }

  async saveBehaviorPlan(
    individualId: string,
    draft: BehaviorPlanDraft,
  ): Promise<BehaviorPlan> {
    const session = assertSession(this.store);
    assertCan(session, "behavior.plan");
    if (!canManageBehaviorPlan(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    accessibleIndividual(this.store, session, individualId);
    const errors = validateBehaviorPlanDraft(draft);
    if (errors.length > 0) throw new Error(errors[0]);
    const now = new Date().toISOString();
    const existing = this.behaviorPlansOf().find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.individualId === individualId &&
        row.active,
    );
    if (existing) {
      existing.targetBehaviors = draft.targetBehaviors.trim();
      existing.interventions = draft.interventions.trim();
      existing.crisisSteps = draft.crisisSteps.trim();
      existing.updatedAt = now;
      await persistMeta(this.store);
      return existing;
    }
    const plan: BehaviorPlan = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId,
      targetBehaviors: draft.targetBehaviors.trim(),
      interventions: draft.interventions.trim(),
      crisisSteps: draft.crisisSteps.trim(),
      active: true,
      createdByUserId: session.userId,
      createdAt: now,
      updatedAt: now,
    };
    this.behaviorPlansOf().unshift(plan);
    await persistMeta(this.store);
    return plan;
  }

  // ----- Health trackers -----

  /** Fan a clinically significant entry out to HM + PM/nurse. */
  private queueHealthAlert(session: SessionUser, entry: HealthTrackEntry) {
    const person = this.store.db.individuals.find(
      (row) => row.id === entry.individualId,
    );
    const siteId = person?.siteId ?? session.siteId ?? "";
    const name = this.individualName(entry.individualId);
    const targets = healthAlertTargets({
      entryId: entry.id,
      houseManagerUserIds: this.houseManagerIdsForSite(session, siteId),
    });
    for (const target of targets) {
      this.queueFollowupAlert({
        agencyId: session.agencyId,
        userId: target.userId,
        roleKey: target.roleKey,
        title:
          entry.kind === "immunization"
            ? `Immunization overdue — ${name}`
            : `Health alert — ${name}`,
        body:
          entry.kind === "immunization"
            ? `${entry.title} was due ${entry.details.nextDueOn ?? ""} and has not been recorded as given.`
            : `${entry.title} on ${entry.occurredOn} needs a manager's attention.`,
        deepLink: `/plans/${entry.individualId}`,
        entityType: "health_track_entry",
        entityId: entry.id,
        dedupeKey: target.dedupeKey,
      });
    }
  }

  /** Time-based alert: a finished day with very little fluid alerts once. */
  private queueLowFluidAlerts(session: SessionUser, individualId: string) {
    const intake = this.healthTrackEntriesOf().filter(
      (row) =>
        row.agencyId === session.agencyId &&
        row.individualId === individualId &&
        row.kind === "intake" &&
        !row.voidedAt,
    );
    const days = lowFluidDays(intake);
    if (days.length === 0) return;
    const person = this.store.db.individuals.find(
      (row) => row.id === individualId,
    );
    const siteId = person?.siteId ?? session.siteId ?? "";
    const name = this.individualName(individualId);
    const houseManagerUserIds = this.houseManagerIdsForSite(session, siteId);
    for (const day of days) {
      const targets = lowFluidAlertTargets({
        individualId,
        date: day.date,
        houseManagerUserIds,
      });
      for (const target of targets) {
        this.queueFollowupAlert({
          agencyId: session.agencyId,
          userId: target.userId,
          roleKey: target.roleKey,
          title: `Low fluid intake — ${name}`,
          body: `Only ${day.fluidOz} oz of fluids were recorded on ${day.date}. Check in and encourage fluids.`,
          deepLink: `/plans/${individualId}`,
          entityType: "health_track_entry",
          entityId: `low-fluid:${individualId}:${day.date}`,
          dedupeKey: target.dedupeKey,
        });
      }
    }
  }

  async listHealthTrackEntries(input: {
    individualId: string;
    kind?: HealthTrackKind;
    range?: { from: string; to: string };
  }): Promise<HealthTrackEntry[]> {
    const session = assertSession(this.store);
    if (!canViewHealthTrack(session)) return [];
    accessibleIndividual(this.store, session, input.individualId);
    const rows = this.healthTrackEntriesOf()
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.individualId === input.individualId &&
          (!input.kind || row.kind === input.kind) &&
          (!input.range || (row.occurredOn >= input.range.from && row.occurredOn <= input.range.to)) &&
          // T493: a voided entry stays on the record but leaves the list.
          !row.voidedAt,
      )
      .map((row) => ({
        ...row,
        recordedByName: this.healthProfileName(row.recordedByUserId),
      }))
      .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn));
    // Printing one month raises no alerts; opening the records does.
    if (input.range) return rows;
    // Time-based alert: an overdue immunization alerts once (deduped).
    for (const row of rows) {
      if (isImmunizationOverdue(row, rows)) this.queueHealthAlert(session, row);
    }
    // Time-based alert: a finished day with very low fluids alerts once.
    this.queueLowFluidAlerts(session, input.individualId);
    return rows;
  }

  async addHealthTrackEntry(
    individualId: string,
    draft: HealthTrackEntryDraft,
  ): Promise<HealthTrackEntry> {
    const session = assertSession(this.store);
    assertCan(session, "health.record");
    if (!canRecordHealthEntry(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    accessibleIndividual(this.store, session, individualId);
    const errors = validateHealthTrackDraft(draft);
    if (errors.length > 0) throw new Error(errors[0]);
    const entry: HealthTrackEntry = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId,
      kind: draft.kind,
      occurredOn: draft.occurredOn,
      title: healthTrackTitle(draft.kind, draft.details ?? {}),
      details: draft.details ?? {},
      flaggedAbnormal: draft.flaggedAbnormal === true,
      note: (draft.note ?? "").trim(),
      recordedByUserId: session.userId,
      createdAt: new Date().toISOString(),
    };
    this.healthTrackEntriesOf().unshift(entry);
    // T555: create, edit and void all land in Activity (mirrors hosted).
    log(
      this.store,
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
    if (healthEntryNeedsAlert(entry)) this.queueHealthAlert(session, entry);
    // A backdated intake entry can complete a low-fluid day.
    if (entry.kind === "intake") {
      this.queueLowFluidAlerts(session, individualId);
    }
    await persistMeta(this.store);
    return { ...entry, recordedByName: session.fullName };
  }

  private healthProfileName(userId: string | null | undefined): string {
    if (!userId) return "Staff member";
    return (
      this.store.db.profiles.find((p) => p.id === userId)?.fullName ??
      "Staff member"
    );
  }

  /**
   * T493: void-with-reason replaces hard Remove. Same authorization as the
   * correction path (author, or an oversight role, in correction scope);
   * the entry stays on the record with who voided it, when, and why.
   */
  async voidHealthTrackEntry(id: string, reason: string): Promise<void> {
    const session = assertSession(this.store);
    assertCan(session, "health.record");
    const entry = this.healthTrackEntriesOf().find(
      (row) => row.id === id && row.agencyId === session.agencyId,
    );
    if (!entry) throw new Error("Health record not found.");
    accessibleIndividualForCorrection(this.store, session, entry.individualId);
    if (entry.voidedAt) throw new Error("This health record is already voided.");
    if (
      entry.recordedByUserId !== session.userId &&
      !canCorrectHealthTrackEntry(session.roleKey)
    ) {
      throw new Error("You can only void health records you recorded.");
    }
    const errors = validateHealthVoidReason(reason);
    if (errors.length > 0) throw new Error(errors[0]);
    entry.voidedAt = new Date().toISOString();
    entry.voidedByUserId = session.userId;
    entry.voidReason = reason.trim();
    log(
      this.store,
      session,
      HEALTH_TRACK_ACTIVITY_ACTIONS.voided,
      healthTrackActivityDetail({
        actorName: session.fullName,
        change: "voided",
        kind: entry.kind,
        occurredOn: entry.occurredOn,
        reason,
      }),
      "health_track_entry",
      entry.id,
    );
    await persistMeta(this.store);
  }

  async getHealthTrackAudit(input: {
    individualId: string;
    kind?: HealthTrackKind;
  }): Promise<HealthTrackAudit> {
    const session = assertSession(this.store);
    if (!canViewHealthTrack(session)) return { versions: [], voided: [] };
    accessibleIndividual(this.store, session, input.individualId);
    const inScope = (row: { agencyId: string; individualId: string; kind: HealthTrackKind }) =>
      row.agencyId === session.agencyId &&
      row.individualId === input.individualId &&
      (!input.kind || row.kind === input.kind);
    const versions = this.healthTrackEntryHistoryOf()
      .filter(inScope)
      .sort((a, b) => b.replacedAt.localeCompare(a.replacedAt))
      .map((row) => ({
        ...row,
        replacedByName: this.healthProfileName(row.replacedByUserId),
      }));
    const voided = this.healthTrackEntriesOf()
      .filter((row) => inScope(row) && Boolean(row.voidedAt))
      .sort((a, b) => (b.voidedAt ?? "").localeCompare(a.voidedAt ?? ""))
      .map((row) => ({
        ...row,
        recordedByName: this.healthProfileName(row.recordedByUserId),
        voidedByName: this.healthProfileName(row.voidedByUserId),
      }));
    return { versions, voided };
  }

  async correctHealthTrackEntry(
    id: string,
    draft: HealthTrackEntryDraft,
    rationale: string,
  ): Promise<HealthTrackEntry> {
    const session = assertSession(this.store);
    assertCan(session, "health.record");
    const entry = this.healthTrackEntriesOf().find(
      (row) => row.id === id && row.agencyId === session.agencyId,
    );
    if (!entry) throw new Error("Health record not found.");
    accessibleIndividualForCorrection(this.store, session, entry.individualId);
    if (entry.voidedAt) throw new Error("A voided health record cannot be changed.");
    if (
      entry.recordedByUserId !== session.userId &&
      !canCorrectHealthTrackEntry(session.roleKey)
    ) {
      throw new Error("You can only correct health records you recorded.");
    }
    const errors = validateHealthCorrection(draft, rationale);
    if (errors.length > 0) throw new Error(errors[0]);
    const corrected = {
      kind: draft.kind,
      occurredOn: draft.occurredOn,
      title: healthTrackTitle(draft.kind, draft.details ?? {}),
      details: draft.details ?? {},
      flaggedAbnormal: draft.flaggedAbnormal === true,
      note: (draft.note ?? "").trim(),
    };
    if (
      corrected.kind === entry.kind &&
      corrected.occurredOn === entry.occurredOn &&
      corrected.title === entry.title &&
      JSON.stringify(corrected.details) === JSON.stringify(entry.details) &&
      corrected.flaggedAbnormal === entry.flaggedAbnormal &&
      corrected.note === entry.note
    ) {
      throw new Error("The correction does not change the record.");
    }
    const history: HealthTrackEntryHistory = {
      id: crypto.randomUUID(),
      entryId: entry.id,
      agencyId: entry.agencyId,
      individualId: entry.individualId,
      kind: entry.kind,
      occurredOn: entry.occurredOn,
      title: entry.title,
      details: entry.details,
      flaggedAbnormal: entry.flaggedAbnormal,
      note: entry.note,
      recordedByUserId: entry.recordedByUserId,
      entryCreatedAt: entry.createdAt,
      replacedByUserId: session.userId,
      replacedAt: new Date().toISOString(),
      isCorrection: true,
      correctionRationale: rationale.trim(),
    };
    this.healthTrackEntryHistoryOf().unshift(history);
    Object.assign(entry, corrected);
    log(
      this.store,
      session,
      HEALTH_TRACK_ACTIVITY_ACTIONS.edited,
      healthTrackActivityDetail({
        actorName: session.fullName,
        change: "edited",
        kind: entry.kind,
        occurredOn: entry.occurredOn,
        reason: rationale,
      }),
      "health_track_entry",
      entry.id,
    );
    if (healthEntryNeedsAlert(entry)) this.queueHealthAlert(session, entry);
    await persistMeta(this.store);
    return { ...entry, recordedByName: this.healthProfileName(entry.recordedByUserId) };
  }

  // ===== AUDIT-READINESS IMPL (score snapshots) =====
  private complianceSnapshotsOf() {
    return (this.store.db.complianceSnapshots ??= []);
  }

  async saveComplianceSnapshot(input: {
    siteId?: string | null;
    result: ComplianceScore;
  }): Promise<ScoreSnapshot> {
    const session = assertSession(this.store);
    this.assertCorrectiveActionWrite(session);
    const siteId = input.siteId ?? null;
    const today = centralTodayIso();
    const rows = this.complianceSnapshotsOf();
    // One snapshot per day per scope — replace today's if it exists.
    const existing = rows.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.siteId === siteId &&
        // computedAt is a UTC instant; match on its Central calendar day so
        // evening snapshots near a day boundary still count as today.
        centralTodayIso(new Date(row.computedAt)) === today,
    );
    const snapshot: ScoreSnapshot = {
      id: existing?.id ?? crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId,
      score: input.result.score,
      band: input.result.band,
      breakdown: input.result.breakdown,
      factCount: input.result.factCount,
      computedAt: new Date().toISOString(),
    };
    if (existing) {
      rows.splice(rows.indexOf(existing), 1, snapshot);
    } else {
      rows.unshift(snapshot);
    }
    await persistMeta(this.store);
    return snapshot;
  }

  async listComplianceSnapshots(
    siteId?: string | null,
    limit = 30,
  ): Promise<ScoreSnapshot[]> {
    const session = assertSession(this.store);
    const scope = siteId ?? null;
    return sortSnapshotsOldestFirst(
      this.complianceSnapshotsOf().filter(
        (row) => row.agencyId === session.agencyId && row.siteId === scope,
      ),
    ).slice(-Math.max(limit, 1));
  }
  // ===== LIFEPATH-P5 IMPL (HM weekly checklist) =====

  /**
   * seed.ts carries no P5 marker, so the checklist collection rides on the
   * workspace db object and is persisted by the existing persistMeta flow.
   */
  private weeklyChecklists(): HmWeeklyChecklist[] {
    const db = this.store.db as LocalDatabase & {
      weeklyChecklists?: HmWeeklyChecklist[];
    };
    db.weeklyChecklists = db.weeklyChecklists ?? [];
    return db.weeklyChecklists;
  }

  private assertChecklistAssigner(session: SessionUser) {
    const ok =
      session.roleKey === "program_manager" ||
      session.role === "administrator" ||
      session.platformAdmin;
    if (!ok) {
      throw new Error(
        "Only a PM or agency administrator can assign weekly checklists.",
      );
    }
  }

  private checklistOversight(session: SessionUser): boolean {
    return (
      session.roleKey === "program_manager" ||
      session.role === "administrator" ||
      session.platformAdmin
    );
  }

  private checklistById(
    session: SessionUser,
    checklistId: string,
  ): HmWeeklyChecklist {
    const row = this.weeklyChecklists().find(
      (c) => c.id === checklistId && c.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Checklist not found.");
    if (
      row.assignedToUserId !== session.userId &&
      !this.checklistOversight(session)
    ) {
      throw new Error("This checklist is assigned to another house manager.");
    }
    return row;
  }

  private assertChecklistHm(
    session: SessionUser,
    row: HmWeeklyChecklist,
  ) {
    if (row.assignedToUserId !== session.userId) {
      throw new Error("Only the assigned house manager can fill in this checklist.");
    }
  }

  /**
   * LIFEPATH-P5 → P2 HOOK: pre-Phase-2 training readiness feed, built from the
   * legacy training-checklist data (signTrainingChecklist / initialTrainingLine).
   * When the Phase 2 training engine merges, replace this with the engine's
   * per-staff readiness feed (including delegation sign-offs). The
   * TrainingReadiness shape and computeItem21 stay the same.
   */
  private trainingReadinessForSite(
    siteId: string,
    agencyId: string,
  ): TrainingReadiness[] {
    const today = todayIso();
    const oversightKeys = [
      "administrator",
      "program_manager",
    ];
    return this.store.db.memberships
      .filter(
        (m) =>
          m.agencyId === agencyId &&
          m.siteId === siteId &&
          !oversightKeys.includes(m.roleKey) &&
          (!m.expiresOn || m.expiresOn >= today),
      )
      .map((m) => {
        const profile = this.store.db.profiles.find((p) => p.id === m.userId);
        const sheets = this.store.db.trainingChecklists.filter(
          (t) => t.staffUserId === m.userId,
        );
        return {
          staffId: m.userId,
          staffName: profile?.fullName ?? "Staff",
          fullySignedOff:
            sheets.length > 0 &&
            sheets.every(
              (s) =>
                Boolean(s.staffSignedAt) &&
                Boolean(s.hmSignedAt) &&
                s.items.every((line) => Boolean(line.initialedAt)),
            ),
        };
      });
  }

  /** Recompute item 21 from training data and stamp it onto the instance. */
  private stampItem21(row: HmWeeklyChecklist): ChecklistAnswer {
    const computed = computeItem21(
      this.trainingReadinessForSite(row.siteId, row.agencyId),
    );
    row.items = applyItem21(row.items, computed);
    row.updatedAt = new Date().toISOString();
    return computed.answer;
  }

  async assignWeeklyChecklist(input: {
    siteId: string;
    hmUserId: string;
    weekOf: string;
  }): Promise<HmWeeklyChecklist> {
    const session = assertSession(this.store);
    this.assertChecklistAssigner(session);
    const site = this.store.db.sites.find(
      (s) => s.id === input.siteId && s.agencyId === session.agencyId,
    );
    if (!site || !canAccessSite(session, input.siteId)) throw new Error("Home not found.");
    const hmMembership = this.store.db.memberships.find(
      (m) =>
        m.agencyId === session.agencyId &&
        m.userId === input.hmUserId &&
        m.roleKey === "house_manager",
    );
    if (!hmMembership) {
      throw new Error("Checklists can only be assigned to a house manager.");
    }
    const weekOf = weekOfSundayIso(input.weekOf);
    const now = new Date().toISOString();
    const existing = this.weeklyChecklists().find(
      (c) =>
        c.agencyId === session.agencyId &&
        c.siteId === input.siteId &&
        c.weekOf === weekOf,
    );
    if (existing) {
      existing.assignedToUserId = input.hmUserId;
      existing.assignedByUserId = session.userId;
      if (existing.status === "open") this.stampItem21(existing);
      existing.updatedAt = now;
      log(
        this.store,
        session,
        "checklist.assigned",
        `Weekly checklist reassigned for ${site.name} · week of ${weekOf}`,
        "hm_weekly_checklist",
        existing.id,
      );
      await persistMeta(this.store);
      return existing;
    }
    const row: HmWeeklyChecklist = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: input.siteId,
      weekOf,
      assignedToUserId: input.hmUserId,
      assignedByUserId: session.userId,
      status: "open",
      submittedAt: null,
      items: buildChecklistItems(),
      serviceLogs: [],
      attestation: null,
      createdAt: now,
      updatedAt: now,
    };
    this.stampItem21(row);
    this.weeklyChecklists().push(row);
    log(
      this.store,
      session,
      "checklist.assigned",
      `Weekly checklist assigned for ${site.name} · week of ${weekOf}`,
      "hm_weekly_checklist",
      row.id,
    );
    await persistMeta(this.store);
    return row;
  }

  async listWeeklyChecklists(input?: {
    siteId?: string;
    weekOf?: string;
  }): Promise<HmWeeklyChecklist[]> {
    const session = assertSession(this.store);
    const oversight = this.checklistOversight(session);
    return this.weeklyChecklists()
      .filter(
        (c) =>
          c.agencyId === session.agencyId &&
          (oversight || c.assignedToUserId === session.userId) &&
          (!input?.siteId || c.siteId === input.siteId) &&
          (!input?.weekOf || c.weekOf === weekOfSundayIso(input.weekOf)),
      )
      .sort((a, b) => b.weekOf.localeCompare(a.weekOf));
  }

  async answerChecklistItem(
    checklistId: string,
    itemKey: string,
    answer: ChecklistAnswer,
    note?: string,
  ): Promise<void> {
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    this.assertChecklistHm(session, row);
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
    await this.assertDocumentUnlocked("hm_checklist", checklistId);
    row.items = applyItemAnswer(row.items, itemKey, answer, note);
    row.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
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
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    this.assertChecklistHm(session, row);
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open for edits.");
    }
    if (!input.detail.trim()) throw new Error("Describe the log entry.");
    await this.assertDocumentUnlocked("hm_checklist", checklistId);
    const entry: ServiceLogEntry = {
      id: crypto.randomUUID(),
      kind: input.kind,
      detail: input.detail.trim(),
      staffName: input.staffName?.trim() || null,
      dateTime: input.dateTime?.trim() || null,
      createdAt: new Date().toISOString(),
    };
    row.serviceLogs.push(entry);
    row.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
    return entry;
  }

  async removeServiceLogEntry(
    checklistId: string,
    entryId: string,
  ): Promise<void> {
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    this.assertChecklistHm(session, row);
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open for edits.");
    }
    await this.assertDocumentUnlocked("hm_checklist", checklistId);
    row.serviceLogs = row.serviceLogs.filter((e) => e.id !== entryId);
    row.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
  }

  async refreshChecklistItem21(
    checklistId: string,
  ): Promise<ChecklistAnswer> {
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    if (row.status !== "open") return "N";
    const answer = this.stampItem21(row);
    await persistMeta(this.store);
    return answer;
  }

  async submitWeeklyChecklist(
    checklistId: string,
    signatureName: string,
  ): Promise<void> {
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    this.assertChecklistHm(session, row);
    if (row.status !== "open") {
      throw new Error("This checklist is no longer open.");
    }
    // Item 21 reflects the latest training data at submit time.
    this.stampItem21(row);
    const blanks = blankItemNumbers(row.items);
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
    row.attestation = { signedBy, signedAt: now, signatureMark: signedBy };
    row.status = "submitted";
    row.submittedAt = now;
    row.updatedAt = now;
    const site = this.store.db.sites.find((s) => s.id === row.siteId);
    log(
      this.store,
      session,
      "checklist.submitted",
      `Weekly checklist submitted for ${site?.name ?? "home"} · week of ${row.weekOf}`,
      "hm_weekly_checklist",
      row.id,
    );
    await persistMeta(this.store);
  }

  async rolloverWeeklyChecklists(): Promise<{
    created: number;
    locked: number;
  }> {
    const session = assertSession(this.store);
    const currentWeek = weekOfSundayIso(todayIso());
    const now = new Date().toISOString();
    // Mirror of the hosted creation/update scope (migration
    // 20261031200000): oversight roles roll every home forward; anyone
    // else — the checklist page runs this under the HM's own session —
    // only locks and opens rows assigned to themselves. A DSP session
    // creates nothing.
    const oversight = this.checklistOversight(session);
    let locked = 0;
    for (const row of this.weeklyChecklists()) {
      if (
        row.agencyId === session.agencyId &&
        row.status === "open" &&
        row.weekOf < currentWeek &&
        (oversight || row.assignedToUserId === session.userId)
      ) {
        row.status = "overdue";
        row.updatedAt = now;
        locked += 1;
      }
    }
    const today = todayIso();
    const hmAssignments = this.store.db.memberships.filter(
      (m) =>
        m.agencyId === session.agencyId &&
        m.roleKey === "house_manager" &&
        m.siteId &&
        (!m.expiresOn || m.expiresOn >= today),
    );
    let created = 0;
    for (const m of hmAssignments) {
      if (!oversight && m.userId !== session.userId) continue;
      const exists = this.weeklyChecklists().some(
        (c) =>
          c.agencyId === session.agencyId &&
          c.siteId === m.siteId &&
          c.weekOf === currentWeek,
      );
      if (exists) continue;
      const row: HmWeeklyChecklist = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        siteId: m.siteId!,
        weekOf: currentWeek,
        assignedToUserId: m.userId,
        assignedByUserId: null,
        status: "open",
        submittedAt: null,
        items: buildChecklistItems(),
        serviceLogs: [],
        attestation: null,
        createdAt: now,
        updatedAt: now,
      };
      this.stampItem21(row);
      this.weeklyChecklists().push(row);
      created += 1;
    }
    if (created > 0 || locked > 0) {
      log(
        this.store,
        session,
        "checklist.rollover",
        `Weekly rollover: ${created} opened · ${locked} locked overdue`,
        "hm_weekly_checklist",
      );
      await persistMeta(this.store);
    }
    return { created, locked };
  }

  async exportWeeklyChecklistPdf(
    checklistId: string,
  ): Promise<{ blob: Blob; name: string }> {
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    const site = this.store.db.sites.find((s) => s.id === row.siteId);
    const hm = this.store.db.profiles.find((p) => p.id === row.assignedToUserId);
    const doc = buildWeeklyChecklistPdf({
      agencyName: session.agencyName,
      siteName: site?.name ?? "Home",
      weekOf: row.weekOf,
      checklist: row,
      hmName: hm?.fullName ?? "",
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
    });
    return {
      blob: doc.output("blob"),
      name: weeklyChecklistPdfName(site?.name ?? "home", row.weekOf),
    };
  }

  async exportWeeklyServiceLogPdf(
    checklistId: string,
  ): Promise<{ blob: Blob; name: string }> {
    const session = assertSession(this.store);
    const row = this.checklistById(session, checklistId);
    const site = this.store.db.sites.find((s) => s.id === row.siteId);
    const hm = this.store.db.profiles.find((p) => p.id === row.assignedToUserId);
    const doc = buildWeeklyServiceLogPdf({
      agencyName: session.agencyName,
      siteName: site?.name ?? "Home",
      weekOf: row.weekOf,
      checklist: row,
      hmName: hm?.fullName ?? "",
      agencyIdentity: session.agencyIdentity,
      logoDataUrl: await logoDataUrlFor(this.store, session.agencyId),
      siteLocation: siteLocationFrom(site, agencyState(this.store, session.agencyId)),
    });
    return {
      blob: doc.output("blob"),
      name: weeklyServiceLogPdfName(site?.name ?? "home", row.weekOf),
    };
  }
  // ===== LIFEPATH-P6 IMPL (med inventory) =====
  private async p6lib(): Promise<typeof import("./medInventory")> {
    return await import("./medInventory");
  }

  private p6rows(): import("./types").MedInventoryRecord[] {
    const db = this.store.db as LocalDatabase & {
      medInventory?: import("./types").MedInventoryRecord[];
    };
    if (!db.medInventory) db.medInventory = [];
    return db.medInventory;
  }

  private p6medicationOrThrow(medicationId: string) {
    const session = assertSession(this.store);
    const med = this.store.db.medications.find((row) => row.id === medicationId);
    if (!med || med.agencyId !== session.agencyId) {
      throw new Error("Medication not found.");
    }
    accessibleIndividual(this.store, session, med.individualId);
    return { session, med };
  }

  private p6doseExceptions(): MedDoseException[] {
    const db = this.store.db as LocalDatabase & {
      medDoseExceptions?: MedDoseException[];
    };
    if (!db.medDoseExceptions) db.medDoseExceptions = [];
    return db.medDoseExceptions;
  }

  private p6upsertRow(
    session: { agencyId: string },
    med: { id: string; individualId: string },
    patch: Partial<import("./types").MedInventoryRecord>,
  ): import("./types").MedInventoryRecord {
    const rows = this.p6rows();
    const existing = rows.find((row) => row.medicationId === med.id);
    if (existing) {
      Object.assign(existing, patch, { updatedAt: new Date().toISOString() });
      return existing;
    }
    const row: import("./types").MedInventoryRecord = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: med.individualId,
      medicationId: med.id,
      lowThresholdDays: 7,
      doseTimes: [],
      reorderAcknowledgedOn: null,
      updatedAt: new Date().toISOString(),
      ...patch,
    };
    rows.push(row);
    return row;
  }

  async getMedInventory(
    individualId: string,
  ): Promise<import("./types").MedInventoryView[]> {
    const { projectMedInventory, compareMedInventory } = await this.p6lib();
    const session = assertSession(this.store);
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view medication inventory.");
    }
    const person = this.store.db.individuals.find(
      (row) => row.id === individualId,
    );
    if (!person || person.agencyId !== session.agencyId) {
      throw new Error("Individual not found.");
    }
    accessibleIndividual(this.store, session, person.id);
    const rows = this.p6rows();
    const orders = this.medOrderRows();
    const today = todayIso();
    // Delivery rows store only the recorder's user id; resolve display
    // names from profiles so count history never prints a raw id.
    const nameByUserId = new Map(
      this.store.db.profiles.map((profile) => [profile.id, profile.fullName]),
    );
    return this.store.db.medications
      .filter(
        (med) =>
          med.individualId === individualId &&
          med.agencyId === session.agencyId &&
          medicationStaysOnMar(med, orders),
      )
      .map((med) =>
        projectMedInventory({
          med: {
            ...med,
            countUnknownByName: nameByUserId.get(med.countUnknownBy ?? "") ?? null,
          },
          inventory: rows.find((row) => row.medicationId === med.id) ?? null,
          deliveries: this.store.db.medicationDeliveries
            .filter((delivery) => delivery.medicationId === med.id)
            .map((delivery) => ({
              ...delivery,
              recordedByName:
                delivery.recordedByName ??
                nameByUserId.get(delivery.recordedBy) ??
                null,
            })),
          // Local backend: logPrnDose decrements the medication row directly,
          // so projectMedInventory falls back to the row count for PRN meds.
          prnDoses: [],
          doseExceptions: this.p6doseExceptions().filter(
            (exception) => exception.medicationId === med.id,
          ),
          today,
        }),
      )
      .sort(compareMedInventory);
  }

  // ===== Controlled medication count at shift change =====
  private controlledCountRows(): StoredControlledCount[] {
    return (this.store.db.controlledMedCounts ??= []);
  }

  private controlledCountSite(siteId: string) {
    const session = assertSession(this.store);
    const site = this.store.db.sites.find((row) => row.id === siteId && row.agencyId === session.agencyId);
    if (!site || !canAccessSite(session, siteId) || !canSeeControlledCounts(session.roleKey)) {
      throw new Error("Home not found or outside your assigned access.");
    }
    return { session, site };
  }

  /** When the person came to live in this home, if the store saw it happen. */
  private controlledCountArrival(individualId: string, siteId: string): string {
    const moves = this.store.db.audit
      .filter((row) => row.action === "individual.transferred" && row.targetId === individualId && row.metadata?.to_site_id === siteId)
      .map((row) => row.createdAt);
    const returns = (this.store.db.individualDischarges ?? [])
      .filter((row) => row.kind === "readmitted" && row.individualId === individualId && row.siteId === siteId)
      .map((row) => row.createdAt);
    return [...moves, ...returns].sort().at(-1) ?? "";
  }

  /** With the expected figure and the start of the obligation, which the page is not given. */
  private async controlledCountMedications(site: { id: string; agencyId: string }): Promise<{
    med: ControlledCountMedication; expected: number | null; owedSince: string;
  }[]> {
    const { expectedCountNow } = await this.p6lib();
    const today = todayIso();
    const orders = this.store.db.medicationOrders ?? [];
    const rows: { med: ControlledCountMedication; expected: number | null; owedSince: string }[] = [];
    for (const person of this.store.db.individuals) {
      if (person.siteId !== site.id || person.agencyId !== site.agencyId || isDischarged(person)) continue;
      for (const med of this.store.db.medications) {
        if (med.individualId !== person.id || !med.controlled) continue;
        const marks = this.medDoseMarkRows().filter((mark) => mark.medicationId === med.id);
        const expected = expectedCountNow(await this.p6viewForMed(med, today), marks, today);
        const discontinued = !medicationStaysOnMar(med, orders);
        if (discontinued && !expected) continue;
        rows.push({
          med: {
            medicationId: med.id, individualId: person.id, individualName: person.fullName,
            name: med.name, strength: med.strength, kind: med.kind, discontinued,
          },
          expected,
          owedSince: med.controlledSince ? [med.controlledSince, this.controlledCountArrival(person.id, site.id)].sort()[1] : "",
        });
      }
    }
    return rows.sort(({ med: a }, { med: b }) =>
      a.individualName.localeCompare(b.individualName) || a.name.localeCompare(b.name) || a.medicationId.localeCompare(b.medicationId));
  }

  async getControlledCount(siteId: string): Promise<ControlledCountView> {
    const { session, site } = this.controlledCountSite(siteId);
    const now = Date.now();
    const facts = siteFactsFrom(site);
    const staffed = (slot: { changeAt: string; endsAt: string }) =>
      site.staffed24h !== false ||
      [agencyDay(slot.changeAt), agencyDay(slot.endsAt)].some((day) =>
        readLocalCoverage(session.agencyId, siteId, day).some((shift) =>
          shift.staffUserId && Date.parse(shift.startsAt) < Date.parse(slot.endsAt) && Date.parse(shift.endsAt) > Date.parse(slot.changeAt)));
    const open = openControlledCountSlot(facts, now);
    const medications = await this.controlledCountMedications(site);
    const counts = this.controlledCountRows().filter((row) => row.siteId === siteId);
    const at = (slot: { countDate: string; shiftBlock: string }, status: string) =>
      counts.some((row) => row.countDate === slot.countDate && row.shiftBlock === slot.shiftBlock && row.status === status);
    const since = medications.map((row) => row.owedSince).filter(Boolean).sort()[0];
    const missed = since
      ? controlledCountSlots(facts, Math.max(Date.parse(since), now - 7 * 86_400_000), Date.parse(open.changeAt) - 1000)
          .filter((slot) => staffed(slot) && !at(slot, "complete"))
          .map(({ countDate, shiftBlock, changeAt }) => ({ countDate, shiftBlock, changeAt, oneSignature: at({ countDate, shiftBlock }, "awaiting_second") }))
          .reverse()
      : [];
    return structuredClone({
      siteId,
      siteName: site.name,
      slot: { ...open, staffed: staffed(open) },
      medications: medications.map((row) => row.med),
      count: counts.find((row) =>
        row.countDate === open.countDate && row.shiftBlock === open.shiftBlock && row.status !== "replaced") ?? null,
      openDiscrepancies: counts.flatMap((row) => row.lines)
        .filter((line) => line.isDiscrepancy && !line.resolvedAt && !line.supersededAt),
      missed,
      recent: counts
        .filter((row) => row.status === "complete" && Date.parse(row.changeAt) > now - 14 * 86_400_000)
        .sort((a, b) => b.countedAt.localeCompare(a.countedAt)),
    });
  }

  private controlledCountSigner(siteId: string) {
    const found = this.controlledCountSite(siteId);
    if (!canSignControlledCount(found.session.roleKey)) {
      throw new Error("You cannot sign the controlled count for this home.");
    }
    this.assertFreshReauth(found.session);
    return found;
  }

  async submitControlledCount(input: SubmitControlledCountInput): Promise<void> {
    const { session, site } = this.controlledCountSigner(input.siteId);
    const view = await this.getControlledCount(site.id);
    if (input.countDate !== view.slot.countDate || input.shiftBlock !== view.slot.shiftBlock) {
      throw new Error("This shift's count has closed. Reload to see the count that is due now.");
    }
    if (view.count?.status === "complete") throw new Error("This shift's count is already signed by two people.");
    if (view.medications.length === 0) throw new Error("This home has no controlled medications to count.");
    const entries = new Map(input.lines.map((line) => [line.medicationId, line]));
    const expectedBy = new Map(
      (await this.controlledCountMedications(site)).map((row) => [row.med.medicationId, row.expected]),
    );
    if (input.lines.length !== view.medications.length || view.medications.some((med) => !entries.has(med.medicationId))) {
      throw new Error("Count every controlled medication on the list before signing.");
    }
    for (const med of view.medications) {
      const { counted } = entries.get(med.medicationId)!;
      if (!Number.isFinite(counted) || counted < 0 || counted > 100000) {
        throw new Error(`Enter a valid count for ${med.name}.`);
      }
    }
    const unexplained = view.medications.filter((med) => {
      const entry = entries.get(med.medicationId)!;
      return countDiffers(expectedBy.get(med.medicationId) ?? null, entry.counted) && !entry.explanation?.trim();
    });
    if (unexplained.length > 0) {
      throw new CountUnexplainedError(
        `The count does not match the records: ${unexplained.map((med) => med.name).join(", ")}. Count again. If it is still off, write what you know.`,
        unexplained.map((med) => med.medicationId),
      );
    }
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const lines: StoredControlledCount["lines"] = view.medications.map((med) => {
      const { counted, explanation } = entries.get(med.medicationId)!;
      const expected = expectedBy.get(med.medicationId) ?? null;
      const isDiscrepancy = countDiffers(expected, counted);
      const note = explanation?.trim() || null;
      return {
        id: crypto.randomUUID(), countId: id, medicationId: med.medicationId, individualId: med.individualId,
        individualName: med.individualName, medicationName: med.name, strength: med.strength,
        expected, counted, isDiscrepancy, explanation: isDiscrepancy ? note : null,
        resolvedAt: null, resolvedByName: null, finding: null, countedAt: now,
        shiftBlock: view.slot.shiftBlock, countDate: view.slot.countDate,
        outgoingUserId: session.userId, outgoingName: session.fullName, oncomingUserId: null, oncomingName: null,
      };
    });

    // Nothing below can refuse, so a refused count leaves no trace.
    const previous = this.controlledCountRows().find((row) => row.id === view.count?.id);
    if (previous) {
      previous.status = "replaced";
      log(this.store, session, "controlled_count.replaced",
        `${session.fullName} recounted at ${site.name} before the second signature. The first count is kept.`,
        "controlled_med_count", previous.id);
    }
    for (const line of lines) {
      if (!line.isDiscrepancy) continue;
      for (const row of this.controlledCountRows()) {
        if (row.status === "complete" || row.siteId !== site.id) continue;
        for (const old of row.lines) {
          if (old.medicationId === line.medicationId && old.isDiscrepancy && !old.resolvedAt) old.supersededAt ??= now;
        }
      }
      const what = `${formatPillCount(line.expected!)} expected, ${formatPillCount(line.counted)} counted. ${session.fullName} wrote: ${line.explanation}`;
      log(this.store, session, "controlled_count.discrepancy", `${line.medicationName} at ${site.name}: ${what}`, "medication", line.medicationId);
      for (const userId of this.controlledCountAudience(session, site.id)) {
        this.pushRecognitionNotification({
          agencyId: session.agencyId, userId, roleKey: null, type: "med.count_discrepancy",
          title: "Controlled count is off",
          body: `${site.name}: ${line.individualName}, ${`${line.medicationName} ${line.strength}`.trim()}. ${what}`,
          deepLink: controlledCountsLink(site.id), entityType: "medication", entityId: line.medicationId,
          dedupeKey: `med.count_discrepancy:${id}:${line.medicationId}:${userId}`,
        });
      }
    }
    this.controlledCountRows().push({
      id, agencyId: session.agencyId, siteId: site.id, status: "awaiting_second",
      countDate: view.slot.countDate, shiftBlock: view.slot.shiftBlock, changeAt: view.slot.changeAt, countedAt: now,
      outgoingUserId: session.userId, outgoingName: session.fullName,
      oncomingUserId: null, oncomingName: null, oncomingSignedAt: null, lines,
    });
    log(this.store, session, "controlled_count.signed",
      `${session.fullName} signed the ${view.slot.shiftBlock} controlled count at ${site.name}: ${lines.length} counted, ${lines.filter((line) => line.isDiscrepancy).length} off. Waiting for a second signature.`,
      "controlled_med_count", id);
    this.pushSignatureAudit(session, "sign_applied", { documentType: "controlled_med_count", documentId: id, fieldName: "outgoing" });
    await persistMeta(this.store);
  }

  /** House managers and nurses of the home and the program managers; administrators when there is nobody else. */
  private controlledCountAudience(session: SessionUser, siteId: string): string[] {
    const others = (roles: string[]) => this.reminderRecipientIds(siteId, roles).filter((id) => id !== session.userId);
    const home = others(["house_manager", "nurse", "program_manager"]);
    return home.length > 0 ? home : others(["administrator"]);
  }

  async signControlledCount(countId: string): Promise<void> {
    const count = this.controlledCountRows().find((row) => row.id === countId);
    const { session, site } = this.controlledCountSigner(count?.siteId ?? "");
    if (!count) throw new Error("Home not found or outside your assigned access.");
    if (count.status === "complete") throw new Error("This shift's count is already signed by two people.");
    if (count.status === "replaced") throw new Error("This count was replaced by a recount. Reload to sign the new one.");
    if (count.outgoingUserId === session.userId) {
      throw new Error("A second person has to sign. You already signed this count.");
    }
    const slot = openControlledCountSlot(siteFactsFrom(site), Date.now());
    if (count.countDate !== slot.countDate || count.shiftBlock !== slot.shiftBlock) {
      throw new Error("This shift's count has closed. Reload to see the count that is due now.");
    }
    count.status = "complete";
    count.oncomingUserId = session.userId;
    count.oncomingName = session.fullName;
    count.oncomingSignedAt = new Date().toISOString();
    for (const line of count.lines) {
      line.oncomingUserId = session.userId;
      line.oncomingName = session.fullName;
      const med = this.store.db.medications.find((row) => row.id === line.medicationId);
      // Before the skips below: a matching count adds no supply row but is still a count.
      if (med && (med.countUnknownAt ?? "") <= count.countedAt) clearCountUnknown(med);
      const deliveries = this.store.db.medicationDeliveries.filter((row) => row.medicationId === line.medicationId);
      if (!med || deliveries.some((row) => (row.countedAt ?? "") > count.countedAt)) continue;
      if (!line.isDiscrepancy && line.expected !== null && deliveries.length > 0) continue;
      const countedOn = agencyDay(count.countedAt);
      // A PRN dose logged between the two signatures already came off the row.
      const usedSince = med.kind === "prn" && line.expected !== null ? Math.max(0, line.expected - med.remainingPills) : 0;
      med.remainingPills = Math.max(0, line.counted - usedSince);
      med.lastDeliveryOn = countedOn;
      med.lastCountdownOn = countedOn;
      this.store.db.medicationDeliveries.push({
        id: crypto.randomUUID(), medicationId: med.id, countedOn, countedAt: count.countedAt,
        remainingPills: line.counted, pillsPerDay: med.kind === "prn" ? 0 : med.pillsPerDay,
        recordedBy: count.outgoingUserId, expectedPills: line.expected, varianceReason: line.explanation,
      });
    }
    log(this.store, session, "controlled_count.second_signed",
      `${session.fullName} gave the second signature on the ${count.shiftBlock} controlled count at ${site.name}, counted by ${count.outgoingName}.`,
      "controlled_med_count", count.id);
    this.pushSignatureAudit(session, "sign_applied", { documentType: "controlled_med_count", documentId: count.id, fieldName: "oncoming" });
    await persistMeta(this.store);
  }

  async resolveControlledDiscrepancy(lineId: string, finding: string): Promise<void> {
    const count = this.controlledCountRows().find((row) => row.lines.some((line) => line.id === lineId));
    const { session } = this.controlledCountSite(count?.siteId ?? "");
    const line = count?.lines.find((row) => row.id === lineId);
    if (!count || !line || !canManageControlledCounts(session.roleKey)) {
      throw new Error("A house manager, RN, program manager or administrator closes a count discrepancy.");
    }
    if (session.userId === count.outgoingUserId || session.userId === count.oncomingUserId) {
      throw new Error("You signed this count, so someone else has to close it.");
    }
    if (!line.isDiscrepancy || line.resolvedAt || line.supersededAt) throw new Error("This discrepancy is already closed.");
    if (!finding.trim()) throw new Error("Write what you found.");
    line.resolvedAt = new Date().toISOString();
    line.resolvedByName = session.fullName;
    line.finding = finding.trim();
    log(this.store, session, "controlled_count.discrepancy_closed",
      `${session.fullName} closed the count discrepancy for ${line.medicationName} (${formatPillCount(line.expected!)} expected, ${formatPillCount(line.counted)} counted). Finding: ${line.finding}`,
      "medication", line.medicationId);
    await persistMeta(this.store);
  }

  async setMedicationControlled(medicationId: string, controlled: boolean, reason?: string): Promise<void> {
    const { session, med } = this.p6medicationOrThrow(medicationId);
    if (med.controlled === controlled) return;
    if (controlled) {
      if (!canManageControlledCounts(session.roleKey)) {
        throw new Error("Only an RN, house manager, program manager or administrator can mark a medication controlled.");
      }
    } else {
      if (!canRemoveFromControlledCount(session.roleKey)) {
        throw new Error("Only an RN, program manager or administrator can take a medication off the controlled count.");
      }
      if (!reason?.trim()) throw new Error("Say why this medication no longer needs a count.");
      const open = this.controlledCountRows().some((row) =>
        row.lines.some((line) => line.medicationId === med.id && line.isDiscrepancy && !line.resolvedAt && !line.supersededAt));
      if (open) throw new Error("Close the open count discrepancy first.");
    }
    med.controlled = controlled;
    med.controlledSince = controlled ? new Date().toISOString() : null;
    log(this.store, session, "medication.controlled_changed",
      controlled
        ? `${med.name} marked controlled. It is counted at every shift change.`
        : `${med.name} is no longer counted as controlled. Reason: ${reason!.trim()}`,
      "medication", med.id);
    await persistMeta(this.store);
  }

  async getMedicationSupplyStatus(
    siteId: string,
  ): Promise<import("./types").MedSupplyStatus> {
    const { summarizeMedSupply, medOnHand, medHasCountOnFile } = await this.p6lib();
    const session = assertSession(this.store);
    if (!canSeeMeds(session.roleKey)) {
      throw new Error("You cannot view medication inventory.");
    }
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    // T533: active people only (a discharged person holds no place here).
    const people = this.store.db.individuals.filter(
      (row) => row.siteId === siteId && row.agencyId === session.agencyId && !isDischarged(row),
    );
    // PR #261: the site tally classifies by the on-hand countdown, so
    // dose marks load per person (from their oldest count baseline
    // through today) and every view gets its medOnHand figure. A marks
    // load failure fails the whole status — the panels render their
    // unavailable state rather than a projection-based claim.
    const today = todayIso();
    const views: import("./types").MedInventoryView[] = [];
    const onHandByMed = new Map<string, ReturnType<typeof medOnHand>>();
    for (const person of people) {
      const personViews = await this.getMedInventory(person.id);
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
    return summarizeMedSupply(siteId, site.name, views, today, onHandByMed);
  }

  async adjustMedInventory(input: {
    medicationId: string;
    quantityDelta: number;
    reason: string;
    countedOn?: string;
  }) {
    const { session, med } = this.p6medicationOrThrow(input.medicationId);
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
    const next = Math.max(
      0,
      Math.round((med.remainingPills + input.quantityDelta) * 100) / 100,
    );
    const expectedPills = med.remainingPills;
    med.remainingPills = next;
    med.lastDeliveryOn = countedOn;
    med.lastCountdownOn = countedOn;
    this.store.db.medicationDeliveries.push({
      id: crypto.randomUUID(),
      medicationId: med.id,
      countedOn,
      countedAt: new Date().toISOString(),
      remainingPills: next,
      pillsPerDay: med.pillsPerDay,
      recordedBy: session.userId,
      expectedPills,
      varianceReason: reason,
    });
    log(
      this.store,
      session,
      "medication.inventory_adjusted",
      `${session.fullName} corrected ${med.name} by ${input.quantityDelta > 0 ? "+" : ""}${input.quantityDelta} pills: ${reason}`,
      "medication",
      med.id,
    );
    await persistMeta(this.store);
  }

  async setReorderThreshold(input: {
    medicationId: string;
    lowThresholdDays: number;
  }) {
    const { session, med } = this.p6medicationOrThrow(input.medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM sets the reorder threshold.");
    }
    const days = Math.floor(input.lowThresholdDays);
    if (!Number.isFinite(days) || days < 1 || days > 90) {
      throw new Error("Set the reorder threshold to 1–90 days of doses.");
    }
    this.p6upsertRow(session, med, { lowThresholdDays: days });
    log(
      this.store,
      session,
      "medication.threshold_updated",
      `${session.fullName} set the ${med.name} reorder threshold to ${days} days`,
      "medication",
      med.id,
    );
    await persistMeta(this.store);
  }

  async acknowledgeReorderAlert(medicationId: string) {
    const { session, med } = this.p6medicationOrThrow(medicationId);
    if (!canRecordDelivery(session.roleKey)) {
      throw new Error("House manager, RN, or PM acknowledges a reorder alert.");
    }
    this.p6upsertRow(session, med, { reorderAcknowledgedOn: todayIso() });
    log(
      this.store,
      session,
      "medication.reorder_acknowledged",
      `${session.fullName} acknowledged the ${med.name} reorder alert`,
      "medication",
      med.id,
    );
    await persistMeta(this.store);
  }

  async addMedDoseException(input: AddMedDoseExceptionInput) {
    const { validateDoseExceptionInput } = await this.p6lib();
    const { session, med } = this.p6medicationOrThrow(input.medicationId);
    if (!canLogDoseException(session.roleKey)) {
      throw new Error("You cannot log a dose exception.");
    }
    await this.assertMedAdministrationCleared(session);
    const validated = validateDoseExceptionInput(input);
    const now = new Date().toISOString();
    const row: MedDoseException = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: med.individualId,
      medicationId: med.id,
      occurredOn: validated.occurredOn,
      kind: validated.kind,
      pillsAffected: validated.pillsAffected,
      reason: validated.reason,
      createdBy: session.userId,
      createdAt: now,
    };
    // Insert-only: corrections are new rows, never edits — there is no
    // updateMedDoseException or deleteMedDoseException on this API.
    this.p6doseExceptions().push(row);
    log(
      this.store,
      session,
      "medication.dose_exception",
      `${session.fullName} logged a ${validated.kind} dose exception for ${med.name} (${validated.pillsAffected} pill${validated.pillsAffected === 1 ? "" : "s"}): ${validated.reason}`,
      "med_dose_exception",
      row.id,
    );
    if (validated.kind === "refused") {
      const rules = this.agencyOperatingRules();
      const streak = consecutiveRefusals(this.p6doseExceptions(), med.id);
      if (streak >= rules.refusalsBeforeRn) {
        log(
          this.store,
          session,
          "medication.refusal_review",
          `Nurse review: ${med.name} has been refused ${streak} times in a row.`,
          "medication",
          med.id,
        );
        this.notifyRole({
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
    await persistMeta(this.store);
  }
  // ===== LIFEPATH-P7 IMPL (mileage tracking) =====
  // LIFEPATH-P7 (mileage): vehicle mileage log (LocalApi, in-memory).

  private async p7lib(): Promise<typeof import("./mileage")> {
    return await import("./mileage");
  }

  private mileageRows(): import("./types").MileageTrip[] {
    const db = this.store.db as LocalDatabase & {
      mileageTrips?: import("./types").MileageTrip[];
    };
    if (!db.mileageTrips) db.mileageTrips = [];
    return db.mileageTrips;
  }

  private assertMileageAccess(session: SessionUser) {
    assertCan(session, "mileage.manage");
  }

  private siteOrThrow(session: { agencyId: string }, siteId: string) {
    const site = this.store.db.sites.find(
      (row) => row.id === siteId && row.agencyId === session.agencyId,
    );
    if (!site || !canAccessSite(assertSession(this.store), siteId)) throw new Error("Home not found.");
    return site;
  }

  private findMileageTrip(session: { agencyId: string }, tripId: string) {
    const trip = this.mileageRows().find(
      (row) => row.id === tripId && row.agencyId === session.agencyId,
    );
    if (!trip) throw new Error("Mileage trip not found.");
    this.siteOrThrow(session, trip.siteId);
    return trip;
  }

  private async validatedTripInput(
    input: import("./types").AddMileageTripInput | import("./types").UpdateMileageTripInput,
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

  private riderIndividualsOrThrow(
    session: { agencyId: string },
    siteId: string,
    riderIds: string[],
  ) {
    const people = this.store.db.individuals.filter(
      (row) => row.agencyId === session.agencyId && row.siteId === siteId,
    );
    const ids = new Set(people.map((row) => row.id));
    for (const riderId of riderIds) {
      if (!ids.has(riderId)) throw new Error("A rider is not part of this home.");
    }
    return people;
  }

  async listMileageTrips(
    siteId: string,
    month: string,
  ): Promise<import("./types").MileageTripView[]> {
    const { compareMileageTrips, splitMilesAmongRiders } = await this.p7lib();
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    this.siteOrThrow(session, siteId);
    return this.mileageRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.siteId === siteId &&
          row.tripDate.slice(0, 7) === month,
      )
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

  /** Trips for one home across all time, oldest first (continuity + yearly rollups). */
  private siteMileageTrips(session: { agencyId: string }, siteId: string) {
    return this.mileageRows()
      .filter((row) => row.agencyId === session.agencyId && row.siteId === siteId)
      .sort((a, b) =>
        a.tripDate !== b.tripDate
          ? a.tripDate < b.tripDate
            ? -1
            : 1
          : a.createdAt < b.createdAt
            ? -1
            : 1,
      );
  }

  async getLastMileageOdometerEnd(siteId: string): Promise<number | null> {
    const { getLastOdometerEnd } = await this.p7lib();
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    this.siteOrThrow(session, siteId);
    return getLastOdometerEnd(this.siteMileageTrips(session, siteId));
  }

  async getPreviousMileageOdometerEnd(
    siteId: string,
    tripId: string,
  ): Promise<number | null> {
    const { getPreviousOdometerEnd } = await this.p7lib();
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    this.siteOrThrow(session, siteId);
    return getPreviousOdometerEnd(this.siteMileageTrips(session, siteId), tripId);
  }

  async getMileageYearlySummary(
    siteId: string,
    year: number,
    individualIds: string[],
  ): Promise<import("./mileage").MileageYearlySummary> {
    const { summarizeYearlyMileage, assertCanViewMileageYearlySummary } = await this.p7lib();
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    assertCanViewMileageYearlySummary(session);
    this.siteOrThrow(session, siteId);
    return summarizeYearlyMileage(
      this.siteMileageTrips(session, siteId),
      individualIds,
      year,
    );
  }

  async getMileageYearlySummaryAllSites(
    year: number,
    sites: Array<{ siteId: string; siteName: string; individualIds: string[] }>,
  ): Promise<import("./mileage").MileageAgencyYearlySummary> {
    const { summarizeAgencyYearlyMileage, assertCanViewMileageYearlySummary } =
      await this.p7lib();
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    assertCanViewMileageYearlySummary(session);
    const tripsBySite = new Map<string, import("./types").MileageTrip[]>();
    for (const site of sites) {
      this.siteOrThrow(session, site.siteId);
      tripsBySite.set(site.siteId, this.siteMileageTrips(session, site.siteId));
    }
    return summarizeAgencyYearlyMileage(tripsBySite, sites, year);
  }

  // ===== SITE DETAIL API (program-site detail view, read-focused) =====
  async listQaAuditHistory(siteId: string): Promise<QaAuditSummary[]> {
    return (await this.listQaAudits({ siteId })).map((audit) => ({
      id: audit.id, year: audit.year, quarter: audit.quarter,
      status: audit.status, auditorName: audit.auditorName ?? "",
      signedAt: audit.signedAt, createdAt: audit.createdAt, scoreJson: audit.score,
    }));
  }

  /** The log is one unbroken chain: a new trip's start must continue the latest end. */
  private async assertOdometerContinuity(
    session: { agencyId: string },
    siteId: string,
    odometerStart: number,
    excludeTripId?: string,
  ) {
    const { validateOdometerContinuity, getLastOdometerEnd, getPreviousOdometerEnd } =
      await this.p7lib();
    const trips = this.siteMileageTrips(session, siteId);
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
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    this.siteOrThrow(session, input.siteId);
    this.riderIndividualsOrThrow(session, input.siteId, input.riderIds);
    const valid = await this.validatedTripInput(input);
    const backfill = await this.resolveBackfill(session, input.backfill);
    if (!backfill) {
      await this.assertOdometerContinuity(session, input.siteId, valid.odometerStart);
    }
    const trip: import("./types").MileageTrip = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: input.siteId,
      tripDate: valid.tripDate,
      odometerStart: valid.odometerStart,
      odometerEnd: valid.odometerEnd,
      miles: valid.miles,
      riderIds: [...new Set(valid.riderIds)],
      reason: valid.reason.trim(),
      backfilled: backfill,
      driverName: valid.driverName.trim(),
      signatureName: input.signatureName.trim(),
      createdBy: session.userId,
      createdAt: new Date().toISOString(),
    };
    this.mileageRows().unshift(trip);
    log(
      this.store,
      session,
      "mileage.trip_added",
      `${session.fullName} logged a ${trip.miles}-mile trip on ${trip.tripDate} (${trip.reason || "no reason given"})${backfill ? " [backfilled]" : ""}`,
      "mileage_trip",
      trip.id,
    );
    await persistMeta(this.store);
    return trip;
  }

  async updateMileageTrip(
    tripId: string,
    patch: import("./types").UpdateMileageTripInput,
  ): Promise<import("./types").MileageTrip> {
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    const trip = this.findMileageTrip(session, tripId);
    const nextRiders = patch.riderIds ?? trip.riderIds;
    this.riderIndividualsOrThrow(session, trip.siteId, nextRiders);
    const valid = await this.validatedTripInput(patch, trip);
    const backfill = (await this.resolveBackfill(session, patch.backfill)) || trip.backfilled;
    // A trip already marked backfilled stays exempt from the chain: it was
    // knowingly logged out of sequence by an authorized backfiller, so later
    // edits (reason, driver, …) must not be forced back into continuity.
    if (!backfill) {
      await this.assertOdometerContinuity(
        session,
        trip.siteId,
        valid.odometerStart,
        trip.id,
      );
    }
    Object.assign(trip, {
      tripDate: valid.tripDate,
      odometerStart: valid.odometerStart,
      odometerEnd: valid.odometerEnd,
      miles: valid.miles,
      riderIds: [...new Set(valid.riderIds)],
      reason: valid.reason.trim(),
      backfilled: backfill,
      driverName: valid.driverName.trim(),
      signatureName: (patch.signatureName ?? trip.signatureName).trim(),
    });
    log(
      this.store,
      session,
      "mileage.trip_updated",
      `${session.fullName} updated the ${trip.tripDate} mileage trip (${trip.miles} miles)`,
      "mileage_trip",
      trip.id,
    );
    await persistMeta(this.store);
    return trip;
  }

  async deleteMileageTrip(tripId: string): Promise<void> {
    const session = assertSession(this.store);
    this.assertMileageAccess(session);
    const rows = this.mileageRows();
    const index = rows.findIndex(
      (row) => row.id === tripId && row.agencyId === session.agencyId,
    );
    if (index === -1) throw new Error("Mileage trip not found.");
    const [removed] = rows.splice(index, 1);
    log(
      this.store,
      session,
      "mileage.trip_deleted",
      `${session.fullName} removed the ${removed.tripDate} mileage trip (${removed.miles} miles)`,
      "mileage_trip",
      removed.id,
    );
    await persistMeta(this.store);
  }

  // ===== HOUSE CARD IMPL (per-home petty cash ledger, local) =====
  // Domain rules live in src/data/houseCard.ts; the hosted API mirrors
  // these semantics and the DB backstops them
  // (supabase/migrations/20261029130000_house_card.sql). The ledger is
  // append-only: no method here edits or deletes an entry — corrections
  // void with a reason and optionally record a linked replacement.

  private houseCardEntryRows(): HouseCardEntryRow[] {
    const db = this.store.db;
    db.houseCardEntries ??= [];
    return db.houseCardEntries;
  }

  private houseCardCloseRows(): HouseCardMonthClose[] {
    const db = this.store.db;
    db.houseCardCloses ??= [];
    return db.houseCardCloses;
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

  private houseCardStaffName(userId: string): string {
    return (
      this.store.db.profiles.find((row) => row.id === userId)?.fullName ??
      "Staff member"
    );
  }

  private houseCardView(row: HouseCardEntryRow): HouseCardEntryView {
    const closes = this.houseCardCloseRows().filter(
      (close) => close.siteId === row.siteId && close.agencyId === row.agencyId,
    );
    const individualName = row.individualId
      ? (this.store.db.individuals.find(
          (person) => person.id === row.individualId,
        )?.fullName ?? "Former Individual")
      : null;
    return toHouseCardEntryView(
      row,
      individualName,
      (userId) => this.houseCardStaffName(userId),
      closeForMonth(closes, monthKeyFrom(row.entryDate)),
    );
  }

  private houseCardIndividualOrThrow(
    session: { agencyId: string },
    siteId: string,
    individualId: string,
  ) {
    const person = this.store.db.individuals.find(
      (row) => row.id === individualId && row.agencyId === session.agencyId,
    );
    if (!person || person.siteId !== siteId) {
      throw new Error("That Individual is not part of this home.");
    }
    return person;
  }

  /** A signed close blocks NEW entries dated in the closed month. */
  private assertHouseCardMonthOpen(
    session: { agencyId: string },
    siteId: string,
    entryDate: string,
  ) {
    const month = monthKeyFrom(entryDate);
    const close = this.houseCardCloseRows().find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.siteId === siteId &&
        row.month === month,
    );
    if (close) throw new Error(closedMonthMessage(monthLabel(month)));
  }

  async listHouseCardEntries(siteId: string) {
    const session = assertSession(this.store);
    this.assertHouseCardViewer(session);
    this.siteOrThrow(session, siteId);
    return this.houseCardEntryRows()
      .filter(
        (row) => row.agencyId === session.agencyId && row.siteId === siteId,
      )
      .map((row) => this.houseCardView(row));
  }

  async createHouseCardEntry(
    input: { siteId: string } & HouseCardEntryDraft,
  ) {
    const session = assertSession(this.store);
    this.assertHouseCardRecorder(session);
    this.siteOrThrow(session, input.siteId);
    const draft = validateHouseCardDraft(input, centralTodayIso());
    if (draft.individualId) {
      this.houseCardIndividualOrThrow(session, input.siteId, draft.individualId);
    }
    this.assertHouseCardMonthOpen(session, input.siteId, draft.entryDate);
    const row: HouseCardEntryRow = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: input.siteId,
      entryDate: draft.entryDate,
      kind: draft.kind,
      location: draft.location,
      amountCents: draft.amountCents,
      category: draft.category,
      individualId: draft.individualId,
      note: draft.note,
      receiptPhoto: draft.receiptPhoto,
      recordedBy: session.userId,
      recordedByName: session.fullName,
      recordedByRole: session.roleKey,
      createdAt: new Date().toISOString(),
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
      replacesEntryId: null,
      replacedByEntryId: null,
    };
    this.houseCardEntryRows().push(row);
    await persistMeta(this.store);
    return this.houseCardView(row);
  }

  async voidHouseCardEntry(
    entryId: string,
    reason: string,
    replacement?: ({ siteId: string } & HouseCardEntryDraft) | null,
  ) {
    const session = assertSession(this.store);
    this.assertHouseCardRecorder(session);
    const row = this.houseCardEntryRows().find(
      (item) => item.id === entryId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("House card entry not found.");
    this.siteOrThrow(session, row.siteId);
    // Voiding is a manager action (simulation batch 9): anyone who can
    // close the month may void any entry; a recorder may void only
    // their OWN entry (the quick-entry Undo and self-correction path) —
    // never another staff member's.
    if (
      !canCloseHouseCardMonth(session.roleKey) &&
      row.recordedBy !== session.userId
    ) {
      throw new Error(
        "Only a manager can void another staff member's entry. Ask your house manager to void it.",
      );
    }
    if (row.voidedAt) {
      throw new Error("That entry is already voided.");
    }
    const voidReason = validateHouseCardVoidReason(reason);

    // Validate the replacement BEFORE mutating anything, so a bad
    // replacement never leaves a half-applied correction behind.
    let replacementRow: HouseCardEntryRow | null = null;
    if (replacement) {
      if (replacement.siteId !== row.siteId) {
        throw new Error("The replacement must belong to the same home.");
      }
      const draft = validateHouseCardDraft(replacement, centralTodayIso());
      if (draft.individualId) {
        this.houseCardIndividualOrThrow(session, row.siteId, draft.individualId);
      }
      const originalMonth = monthKeyFrom(row.entryDate);
      const replacementMonth = monthKeyFrom(draft.entryDate);
      if (replacementMonth !== originalMonth) {
        // Moving the spend into a different month is a new entry into
        // that month: allowed only while that month is still open.
        this.assertHouseCardMonthOpen(session, row.siteId, draft.entryDate);
      }
      replacementRow = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        siteId: row.siteId,
        entryDate: draft.entryDate,
        kind: draft.kind,
        location: draft.location,
        amountCents: draft.amountCents,
        category: draft.category,
        individualId: draft.individualId,
        note: draft.note,
        receiptPhoto: draft.receiptPhoto,
        recordedBy: session.userId,
        recordedByName: session.fullName,
        recordedByRole: session.roleKey,
        createdAt: new Date().toISOString(),
        voidedBy: null,
        voidedAt: null,
        voidReason: null,
        replacesEntryId: row.id,
        replacedByEntryId: null,
      };
    }

    row.voidReason = voidReason;
    row.voidedBy = session.userId;
    row.voidedAt = new Date().toISOString();
    if (replacementRow) {
      row.replacedByEntryId = replacementRow.id;
      this.houseCardEntryRows().push(replacementRow);
    }
    await persistMeta(this.store);
    return {
      voided: this.houseCardView(row),
      replacement: replacementRow ? this.houseCardView(replacementRow) : null,
    };
  }

  async listHouseCardMonthCloses(siteId: string) {
    const session = assertSession(this.store);
    this.assertHouseCardViewer(session);
    this.siteOrThrow(session, siteId);
    return this.houseCardCloseRows()
      .filter(
        (row) => row.agencyId === session.agencyId && row.siteId === siteId,
      )
      .sort((a, b) => (a.month < b.month ? 1 : -1));
  }

  async closeHouseCardMonth(input: {
    siteId: string;
    month: string;
    signatureText: string;
  }) {
    const session = assertSession(this.store);
    if (!canCloseHouseCardMonth(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    this.siteOrThrow(session, input.siteId);
    const month = validateHouseCardMonth(input.month);
    const signatureText = validateHouseCardSignature(input.signatureText);
    const existing = this.houseCardCloseRows().find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.siteId === input.siteId &&
        row.month === month,
    );
    if (existing) {
      throw new Error(`${monthLabel(month)} is already closed and signed.`);
    }
    const siteEntries = this.houseCardEntryRows().filter(
      (row) => row.agencyId === session.agencyId && row.siteId === input.siteId,
    );
    const now = new Date().toISOString();
    const close: HouseCardMonthClose = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: input.siteId,
      month,
      closingBalanceCents: balanceThroughCents(
        siteEntries,
        monthEndIso(month),
      ),
      printedName: session.fullName,
      signatureText,
      signedBy: session.userId,
      signedByName: session.fullName,
      signedAt: now,
      createdAt: now,
    };
    this.houseCardCloseRows().push(close);
    await persistMeta(this.store);
    return close;
  }

  // ===== PERSONAL SPENDING IMPL (one Individual's own money, local) =====
  // Domain rules live in src/data/personalSpending.ts; the hosted API
  // mirrors these semantics and the DB backstops them
  // (supabase/migrations/20261029130100_personal_spending.sql). The
  // ledger is append-only: no method here edits or deletes an entry —
  // corrections void with a reason and optionally record a linked
  // replacement. SEPARATE from the house card above: different rows,
  // different money, no shared entry ever.

  private personalSpendingEntryRows(): PersonalSpendingEntryRow[] {
    const db = this.store.db;
    db.personalSpendingEntries ??= [];
    return db.personalSpendingEntries;
  }

  private personalSpendingCloseRows(): PersonalSpendingMonthClose[] {
    const db = this.store.db;
    db.personalSpendingCloses ??= [];
    return db.personalSpendingCloses;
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

  private personalSpendingStaffName(userId: string): string {
    return (
      this.store.db.profiles.find((row) => row.id === userId)?.fullName ??
      "Staff member"
    );
  }

  /** Every view of one person's ledger (running balances need them all). */
  private personalSpendingViews(
    session: { agencyId: string },
    individualId: string,
  ): PersonalSpendingEntryView[] {
    const rows = this.personalSpendingEntryRows().filter(
      (row) =>
        row.agencyId === session.agencyId && row.individualId === individualId,
    );
    const closes = this.personalSpendingCloseRows().filter(
      (row) =>
        row.agencyId === session.agencyId && row.individualId === individualId,
    );
    return buildPersonalSpendingViews(rows, closes, (userId) =>
      this.personalSpendingStaffName(userId),
    );
  }

  private personalSpendingView(
    session: { agencyId: string },
    row: PersonalSpendingEntryRow,
  ): PersonalSpendingEntryView {
    const view = this.personalSpendingViews(session, row.individualId).find(
      (item) => item.id === row.id,
    );
    if (!view) throw new Error("Personal spending entry not found.");
    return view;
  }

  private personalSpendingMonthClosed(
    session: { agencyId: string },
    individualId: string,
    entryDate: string,
  ) {
    const month = monthKeyFrom(entryDate);
    return this.personalSpendingCloseRows().some(
      (row) =>
        row.agencyId === session.agencyId &&
        row.individualId === individualId &&
        row.month === month,
    );
  }

  /**
   * A signed month takes new entries from month-closers only (founder
   * decision 2026-11-04; same rule as the database guard).
   */
  private assertPersonalSpendingMonthWritable(
    session: { agencyId: string; roleKey: string },
    individualId: string,
    entryDate: string,
  ) {
    const closed = this.personalSpendingMonthClosed(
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
    const session = assertSession(this.store);
    this.assertPersonalSpendingViewer(session);
    accessibleIndividual(this.store, session, individualId);
    return this.personalSpendingViews(session, individualId);
  }

  async createPersonalSpendingEntry(
    input: { individualId: string } & PersonalSpendingEntryDraft,
  ) {
    const session = assertSession(this.store);
    this.assertPersonalSpendingRecorder(session);
    const person = accessibleIndividual(this.store, session, input.individualId);
    const draft = validatePersonalSpendingDraft(input, centralTodayIso());
    this.assertPersonalSpendingMonthWritable(session, person.id, draft.entryDate);
    // A spend may not take the person's balance below $0 (batch 7).
    assertPersonalSpendingSpendWithinBalance(
      this.personalSpendingEntryRows().filter(
        (row) =>
          row.agencyId === session.agencyId && row.individualId === person.id,
      ),
      draft,
    );
    const row: PersonalSpendingEntryRow = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: person.siteId,
      individualId: person.id,
      entryDate: draft.entryDate,
      kind: draft.kind,
      location: draft.location,
      purpose: draft.purpose,
      amountCents: draft.amountCents,
      note: draft.note,
      receiptPhoto: draft.receiptPhoto,
      recordedBy: session.userId,
      recordedByName: session.fullName,
      recordedByRole: session.roleKey,
      createdAt: new Date().toISOString(),
      voidedBy: null,
      voidedAt: null,
      voidReason: null,
      replacesEntryId: null,
      replacedByEntryId: null,
    };
    this.personalSpendingEntryRows().push(row);
    await persistMeta(this.store);
    return this.personalSpendingView(session, row);
  }

  async voidPersonalSpendingEntry(
    entryId: string,
    reason: string,
    replacement?:
      | ({ individualId: string } & PersonalSpendingEntryDraft)
      | null,
  ) {
    const session = assertSession(this.store);
    this.assertPersonalSpendingRecorder(session);
    const row = this.personalSpendingEntryRows().find(
      (item) => item.id === entryId && item.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Personal spending entry not found.");
    accessibleIndividual(this.store, session, row.individualId);
    // Wave 6 item 3: closers may void any entry; other recorders only
    // their own (the mobile Undo path) — a DSP must not void entries
    // recorded by managers or the admin. On a signed month the own-entry
    // path ends: only closers may void there.
    const monthClosed = this.personalSpendingMonthClosed(
      session,
      row.individualId,
      row.entryDate,
    );
    if (!sessionCanVoidPersonalSpendingEntry(session, row, monthClosed)) {
      throw new Error(
        monthClosed
          ? personalClosedMonthVoidMessage(monthLabel(monthKeyFrom(row.entryDate)))
          : "Only the person who recorded an entry can undo it, or a manager can void it.",
      );
    }
    if (row.voidedAt) {
      throw new Error("That entry is already voided.");
    }
    const voidReason = validatePersonalSpendingVoidReason(reason);

    // Validate the replacement BEFORE mutating anything, so a bad
    // replacement never leaves a half-applied correction behind.
    let replacementRow: PersonalSpendingEntryRow | null = null;
    if (replacement) {
      if (replacement.individualId !== row.individualId) {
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
      this.assertPersonalSpendingMonthWritable(
        session,
        row.individualId,
        draft.entryDate,
      );
      // The replacement is a new spend: it may not take the balance
      // below $0 either (the entry it replaces counts as voided).
      assertPersonalSpendingSpendWithinBalance(
        this.personalSpendingEntryRows().filter(
          (item) =>
            item.agencyId === session.agencyId &&
            item.individualId === row.individualId,
        ),
        draft,
        row.id,
      );
      replacementRow = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        siteId: row.siteId,
        individualId: row.individualId,
        entryDate: draft.entryDate,
        kind: draft.kind,
        location: draft.location,
        purpose: draft.purpose,
        amountCents: draft.amountCents,
        note: draft.note,
        receiptPhoto: draft.receiptPhoto,
        recordedBy: session.userId,
        recordedByName: session.fullName,
        recordedByRole: session.roleKey,
        createdAt: new Date().toISOString(),
        voidedBy: null,
        voidedAt: null,
        voidReason: null,
        replacesEntryId: row.id,
        replacedByEntryId: null,
      };
    }

    row.voidReason = voidReason;
    row.voidedBy = session.userId;
    row.voidedAt = new Date().toISOString();
    if (replacementRow) {
      row.replacedByEntryId = replacementRow.id;
      this.personalSpendingEntryRows().push(replacementRow);
    }
    await persistMeta(this.store);
    return {
      voided: this.personalSpendingView(session, row),
      replacement: replacementRow
        ? this.personalSpendingView(session, replacementRow)
        : null,
    };
  }

  async listPersonalSpendingMonthCloses(individualId: string) {
    const session = assertSession(this.store);
    this.assertPersonalSpendingViewer(session);
    accessibleIndividual(this.store, session, individualId);
    return this.personalSpendingCloseRows()
      .filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.individualId === individualId,
      )
      .sort((a, b) => (a.month < b.month ? 1 : -1));
  }

  async closePersonalSpendingMonth(
    input: { individualId: string } & PersonalSpendingCloseDraft,
  ) {
    const session = assertSession(this.store);
    if (!canClosePersonalSpendingMonth(session.roleKey)) {
      throw new Error("You do not have permission to do that.");
    }
    const person = accessibleIndividual(this.store, session, input.individualId);
    const draft = validatePersonalSpendingCloseDraft(input);
    const existing = this.personalSpendingCloseRows().find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.individualId === person.id &&
        row.month === draft.month,
    );
    if (existing) {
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
      const member = this.store.db.memberships.find(
        (row) =>
          row.agencyId === session.agencyId &&
          row.userId === secondId &&
          (!row.expiresOn || row.expiresOn >= today),
      );
      if (!member) {
        throw new Error(
          "Choose an active staff member in this agency as the second signer.",
        );
      }
      secondStaffName = this.personalSpendingStaffName(secondId);
    }

    const personEntries = this.personalSpendingEntryRows().filter(
      (row) => row.agencyId === session.agencyId && row.individualId === person.id,
    );
    // A month cannot be signed closed on a negative balance (batch 7):
    // the figure is computed here from the ledger, never client-given.
    const closingBalanceCents = personalBalanceThroughCents(
      personEntries,
      personalMonthEndIso(draft.month),
    );
    assertPersonalSpendingCloseBalance(
      closingBalanceCents,
      monthLabel(draft.month),
    );
    const now = new Date().toISOString();
    const close: PersonalSpendingMonthClose = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: person.siteId,
      individualId: person.id,
      month: draft.month,
      closingBalanceCents,
      printedName: session.fullName,
      signatureText: draft.signatureText,
      signedBy: session.userId,
      signedByName: session.fullName,
      signedAt: now,
      createdAt: now,
      individualSignoff: draft.individualSignoff,
      secondStaffId: draft.secondStaffId,
      secondStaffName,
      secondStaffSignatureText: draft.secondStaffSignatureText,
    };
    this.personalSpendingCloseRows().push(close);
    await persistMeta(this.store);
    return close;
  }

  // ===== E-SIGNATURES (local) =====

  private sigCollections(): {
    userSignatures: UserSignature[];
    signatureEvents: SignatureEvent[];
    agencySignatureSettings: Record<string, SignatureSettings>;
    signatureAuditLog: SignatureAuditRecord[];
  } {
    const db = this.store.db as unknown as {
      userSignatures?: UserSignature[];
      signatureEvents?: SignatureEvent[];
      agencySignatureSettings?: Record<string, SignatureSettings>;
      signatureAuditLog?: SignatureAuditRecord[];
    };
    db.userSignatures ??= [];
    db.signatureEvents ??= [];
    db.agencySignatureSettings ??= {};
    db.signatureAuditLog ??= [];
    return db as {
      userSignatures: UserSignature[];
      signatureEvents: SignatureEvent[];
      agencySignatureSettings: Record<string, SignatureSettings>;
      signatureAuditLog: SignatureAuditRecord[];
    };
  }

  /**
   * A document is locked once a whole-document SIGNATURE event exists for it
   * (staff_sign / hm_countersign / rn_signature / hm_signature / staff_ack) —
   * content edits are rejected with a correction-pointer message. Per-line
   * training initials (`line:<requirementId>:v<n>`) never lock the sheet:
   * every line must be initialable while its siblings already carry stamps.
   * Further SIGNATURES on other fields are still allowed (multi-signature
   * documents).
   */
  private async assertDocumentUnlocked(
    documentType: SignableDocumentType,
    documentId: string,
  ): Promise<void> {
    const events = await this.getSignatureEvents(documentType, documentId);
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
    const session = assertSession(this.store);
    const row = this.sigCollections().userSignatures.find(
      (item) => item.userId === session.userId && item.agencyId === session.agencyId,
    );
    if (!row) return null;
    return {
      signaturePath: row.signaturePath,
      initialsPath: row.initialsPath,
      adoptedAt: row.adoptedAt,
      consentAt: row.consentAt,
      consentTextVersion: row.consentTextVersion,
    };
  }

  async adoptSignature(input: AdoptSignatureInput): Promise<AdoptedSignature> {
    const session = assertSession(this.store);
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
    const now = new Date().toISOString();
    const signaturePath = `${session.userId}/signature.png`;
    const initialsPath = `${session.userId}/initials.png`;
    const sigFile = new File(
      [dataUrlToBlob(input.signatureDataUrl)],
      "signature.png",
      { type: "image/png" },
    );
    const iniFile = new File(
      [dataUrlToBlob(input.initialsDataUrl)],
      "initials.png",
      { type: "image/png" },
    );
    this.store.files.set(signaturePath, {
      mime: "image/png",
      bytes: await sigFile.arrayBuffer(),
    });
    this.store.files.set(initialsPath, {
      mime: "image/png",
      bytes: await iniFile.arrayBuffer(),
    });
    await persistFile(signaturePath, sigFile);
    await persistFile(initialsPath, iniFile);
    const record: UserSignature = {
      userId: session.userId,
      agencyId: session.agencyId,
      signaturePath,
      initialsPath,
      adoptedAt: now,
      consentAt: now,
      consentTextVersion: input.consentTextVersion.trim(),
    };
    const coll = this.sigCollections();
    const existing = coll.userSignatures.find(
      (row) => row.userId === session.userId,
    );
    if (existing) Object.assign(existing, record);
    else coll.userSignatures.push(record);
    log(
      this.store,
      session,
      "signature.adopted",
      `${session.fullName} adopted an electronic signature (consent ${record.consentTextVersion})`,
      "user_signature",
      session.userId,
    );
    await persistMeta(this.store);
    return {
      signaturePath: record.signaturePath,
      initialsPath: record.initialsPath,
      adoptedAt: record.adoptedAt,
      consentAt: record.consentAt,
      consentTextVersion: record.consentTextVersion,
    };
  }

  async applySignature(
    input: ApplySignatureInput,
  ): Promise<ApplySignatureResult> {
    const session = assertSession(this.store);
    const { documentType, documentId, fieldName, kind, documentPayload } = input;
    if (kind !== "signature" && kind !== "initials") {
      throw new Error("Unknown signature kind.");
    }
    const validTypes: SignableDocumentType[] = [
      "delegation_form",
      "training_checklist",
      "hm_checklist",
      "certificate",
    ];
    if (!validTypes.includes(documentType)) {
      throw new Error("Unknown document type.");
    }
    const field = fieldName.trim();
    if (!field) throw new Error("A signature field is required.");
    if (
      !documentPayload ||
      typeof documentPayload !== "object" ||
      Array.isArray(documentPayload)
    ) {
      throw new Error("A document payload is required.");
    }
    this.assertSigningCeremonyReady(session);
    const coll = this.sigCollections();
    const duplicate = coll.signatureEvents.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.documentType === documentType &&
        row.documentId === documentId &&
        row.fieldName === field,
    );
    if (duplicate) {
      throw new Error("This field has already been signed.");
    }
    // Domain state change with the SESSION user as the only possible signer.
    await this.applySignatureDomain(session, { ...input, fieldName: field });
    const documentHash = await signatureDocumentHash(
      documentType,
      documentId,
      field,
      documentPayload,
    );
    const now = new Date().toISOString();
    const event: SignatureEvent = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId: session.userId,
      signerName: session.fullName,
      documentType,
      documentId,
      fieldName: field,
      kind,
      documentHash,
      signedAt: now,
    };
    coll.signatureEvents.push(event);
    log(
      this.store,
      session,
      "signature.applied",
      `${session.fullName} signed ${documentType} field "${field}" (${kind})`,
      "signature_event",
      event.id,
    );
    // 13 CSR 65-3.050 audit trail: every applied signature is recorded with
    // the device identifier (mirrors the hosted signature_audit_log row).
    this.pushSignatureAudit(session, "sign_applied", {
      documentType,
      documentId,
      fieldName: field,
      details: { kind },
    });
    await persistMeta(this.store);
    return { eventId: event.id, signedAt: now, documentHash };
  }

  /**
   * 13 CSR 65-3.050: the password re-entry that authorizes a signing session.
   * Local/demo path — the credential check is the same one signIn uses; the
   * hosted path verifies against the Auth API inside the edge function.
   */
  async verifySigningPassword(password: string): Promise<{ reauthAt: string }> {
    const session = assertSession(this.store);
    const credential = this.store.db.credentials.find(
      (row) => row.userId === session.userId,
    );
    if (!credential || credential.password !== password) {
      this.pushSignatureAudit(session, "reauth_failed", {
        details: { reason: "bad_password" },
      });
      await persistMeta(this.store);
      throw new Error("That password is not correct.");
    }
    const reauthAt = new Date().toISOString();
    this.store.signingReauthAt.set(session.userId, reauthAt);
    this.pushSignatureAudit(session, "reauth_success", {});
    await persistMeta(this.store);
    return { reauthAt };
  }

  private assertSigningCeremonyReady(session: SessionUser): void {
    const adopted = this.sigCollections().userSignatures.find(
      (row) => row.userId === session.userId && row.agencyId === session.agencyId,
    );
    if (!adopted) {
      throw new Error("Adopt your electronic signature before signing.");
    }
    if (!adopted.consentAt) {
      throw new Error(
        "Electronic-signature consent is required before signing.",
      );
    }
    // 13 CSR 65-3.050 second identification component: even an adopted user
    // may only affix a signature/initials with a fresh password re-entry on
    // top of the session. The hosted edge function enforces the same gate
    // server-side.
    this.assertFreshReauth(session);
  }

  async checkTrainingLineSignable(input: {
    staffUserId: string;
    siteId: string;
    requirementId: string;
  }): Promise<void> {
    const session = assertSession(this.store);
    this.assertSigningCeremonyReady(session);
    const requirement = this.p2Collections().trainingRequirements.find(
      (row) =>
        row.agencyId === session.agencyId &&
        row.id === input.requirementId &&
        row.userId === input.staffUserId &&
        (row.siteId ?? "") === input.siteId,
    );
    if (!requirement) throw new Error("Unknown signature field.");
    if (session.userId !== requirement.userId) {
      throw new Error(
        "Only the assigned staff member can initial their own training lines.",
      );
    }
  }

  /** Throw unless the session user re-entered their password recently. */
  private assertFreshReauth(session: SessionUser): void {
    const at = this.store.signingReauthAt.get(session.userId);
    if (!at || Date.now() - new Date(at).getTime() > REAUTH_WINDOW_MS) {
      throw new ReauthRequiredError();
    }
  }

  async logSignatureAudit(input: LogSignatureAuditInput): Promise<void> {
    const session = assertSession(this.store);
    this.pushSignatureAudit(session, input.action, {
      documentType: input.documentType,
      documentId: input.documentId,
      fieldName: input.fieldName,
      details: input.details,
    });
    await persistMeta(this.store);
  }

  async getSignatureAuditLog(input?: {
    documentType?: SignableDocumentType;
    documentId?: string;
  }): Promise<SignatureAuditRecord[]> {
    const session = assertSession(this.store);
    return this.sigCollections()
      .signatureAuditLog.filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.userId === session.userId &&
          (!input?.documentType || row.documentType === input.documentType) &&
          (!input?.documentId || row.documentId === input.documentId),
      )
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /** Append one row to the local 13 CSR 65-3.050 audit collection. */
  private pushSignatureAudit(
    session: SessionUser,
    action: string,
    extra: {
      documentType?: SignableDocumentType | "controlled_med_count";
      documentId?: string;
      fieldName?: string;
      details?: Record<string, unknown>;
    } = {},
  ): void {
    this.sigCollections().signatureAuditLog.push({
      id: crypto.randomUUID(),
      userId: session.userId,
      agencyId: session.agencyId,
      action,
      documentType: extra.documentType ?? null,
      documentId: extra.documentId ?? null,
      fieldName: extra.fieldName ?? null,
      createdAt: new Date().toISOString(),
      deviceId: getDeviceId(),
      ipAddress: null,
      userAgent:
        typeof navigator !== "undefined" ? navigator.userAgent.slice(0, 512) : null,
      details: extra.details ?? null,
    });
  }

  /**
   * Routes an applySignature call to the existing domain mutation, fixing the
   * signer to the session user. Mirrors what the hosted `apply-signature`
   * edge function does server-side.
   */
  private async applySignatureDomain(
    session: SessionUser,
    input: ApplySignatureInput,
  ): Promise<void> {
    const { documentType, documentId, fieldName } = input;
    if (documentType === "delegation_form") {
      if (fieldName === "rn_signature") {
        await this.signDelegationRn(
          documentId,
          session.fullName,
          ADOPTED_SIGNATURE_MARK,
        );
        return;
      }
      if (fieldName.startsWith("row:") && fieldName.endsWith(":initials")) {
        // Per-row initials (the paper roster's "Initials" column): keyed by
        // the staff member's printed name, never the mutable array index.
        const item = this.delegationItem(this.store, session, documentId);
        const rowIndex =
          item.delegationForm?.roster.findIndex(
            (r) => delegationRosterRowKey(r.printName) === fieldName,
          ) ?? -1;
        if (rowIndex < 0) throw new Error("Roster row not found.");
        await this.initialDelegationRow({
          obligationId: documentId,
          rowIndex,
          initials: suggestInitials(session.fullName),
        });
        return;
      }
      if (fieldName.startsWith("row:")) {
        const rowIndex = Number(fieldName.slice(4));
        if (!Number.isInteger(rowIndex) || rowIndex < 0) {
          throw new Error("Unknown signature field.");
        }
        // Only your own row: unnamed rows may be claimed, named rows only by
        // the person named on them.
        const item = this.delegationItem(this.store, session, documentId);
        const row = item.delegationForm?.roster[rowIndex];
        if (!row) throw new Error("Roster row not found.");
        const named = row.printName.trim();
        if (
          named &&
          named.toLowerCase() !== session.fullName.trim().toLowerCase()
        ) {
          throw new Error(`Only ${named} can sign this row.`);
        }
        await this.signDelegationRow({
          obligationId: documentId,
          rowIndex,
          signatureName: session.fullName,
          signatureMark: ADOPTED_SIGNATURE_MARK,
          initials: suggestInitials(session.fullName),
        });
        return;
      }
      throw new Error("Unknown signature field.");
    }
    if (documentType === "training_checklist") {
      // Per-line e-initials (kind "initials"). The UI calls
      // initialRequirementLine FIRST, which writes the signoff row; the
      // signature event is the tamper-evident stamp on top. Here we only
      // verify the field addresses a real, current-version, non-N/A signoff
      // on this document — no further domain change is needed.
      const lineMatch = /^line:(.+):v(\d+)$/.exec(fieldName);
      if (lineMatch) {
        if (!documentId.startsWith("staff:")) throw new Error("Unknown document.");
        const [, userId, siteId] = documentId.split(":");
        if (!userId || !siteId) throw new Error("Unknown document.");
        const requirementId = lineMatch[1];
        const version = Number(lineMatch[2]);
        const requirement = this.p2Collections().trainingRequirements.find(
          (row) =>
            row.agencyId === session.agencyId &&
            row.id === requirementId &&
            row.userId === userId &&
            (row.siteId ?? "") === siteId,
        );
        if (!requirement) throw new Error("Unknown signature field.");
        // 13 CSR 65-3.050 attribution: ONLY the assigned staff member may
        // initial their own training lines. No HR/admin override — a signature
        // must be executed by the individual it is attributed to. (The hosted
        // edge function enforces the same rule server-side.)
        if (session.userId !== requirement.userId) {
          throw new Error(
            "Only the assigned staff member can initial their own training lines.",
          );
        }
        const signoff = this.p2SignoffFor(requirementId);
        if (!signoff || signoff.na) {
          throw new Error("This line has no matching sign-off to initial.");
        }
        if ((signoff.signoffVersion ?? 1) !== version) {
          // Versioned field names (line:<id>:v<n>): a newer sign-off version
          // supersedes the one this field was computed from, so the stamp is
          // stale — the signer must review the current line and initial it
          // again. Mirrors the hosted stale_version (409) code.
          throw new Error(
            "This line was changed after you opened it (stale version) — review the current line and initial it again.",
          );
        }
        // A whole-document end signature still freezes per-line stamping.
        await this.assertDocumentUnlocked("training_checklist", documentId);
        return;
      }
      const role =
        fieldName === "staff_sign"
          ? "staff"
          : fieldName === "hm_countersign"
            ? "hm"
            : null;
      if (!role) throw new Error("Unknown signature field.");
      if (documentId.startsWith("staff:")) {
        const [, userId, siteId] = documentId.split(":");
        if (!userId || !siteId) throw new Error("Unknown document.");
        await this.signStaffChecklist({
          userId,
          siteId,
          role,
          signatureName: session.fullName,
          signatureMark: ADOPTED_SIGNATURE_MARK,
        });
        return;
      }
      if (documentId.startsWith("checklist:")) {
        const checklistId = documentId.slice("checklist:".length);
        if (!checklistId) throw new Error("Unknown document.");
        await this.signTrainingChecklist(checklistId, role, session.fullName, {
          signatureMark: ADOPTED_SIGNATURE_MARK,
        });
        return;
      }
      throw new Error("Unknown document.");
    }
    if (documentType === "hm_checklist") {
      if (fieldName !== "hm_signature") {
        throw new Error("Unknown signature field.");
      }
      await this.submitWeeklyChecklist(documentId, session.fullName);
      return;
    }
    if (documentType === "certificate") {
      if (fieldName !== "staff_ack") throw new Error("Unknown signature field.");
      // The event itself is the acknowledgment; the certificate row is unchanged.
      const cert = this.store.db.certificates.find(
        (row) => row.id === documentId && row.agencyId === session.agencyId,
      );
      if (!cert) throw new Error("Certificate not found.");
      if (cert.userId !== session.userId) {
        throw new Error("Only the certificate holder can acknowledge it.");
      }
      return;
    }
    throw new Error("Unknown document type.");
  }

  async getSignatureEvents(
    documentType: SignableDocumentType,
    documentId: string,
  ): Promise<SignatureEvent[]> {
    const session = assertSession(this.store);
    return this.sigCollections()
      .signatureEvents.filter(
        (row) =>
          row.agencyId === session.agencyId &&
          row.documentType === documentType &&
          row.documentId === documentId,
      )
      .sort((a, b) => a.signedAt.localeCompare(b.signedAt));
  }

  async getSignatureImageUrl(path: string): Promise<string> {
    const session = assertSession(this.store);
    const ownerId = path.split("/")[0];
    const owner = this.store.db.profiles.find((row) => row.id === ownerId);
    if (!owner || owner.homeAgencyId !== session.agencyId) {
      throw new Error("Signature image not found.");
    }
    const blob = await readStoredFile(this.store, path);
    if (!blob || blob.size === 0) throw new Error("Signature image not found.");
    return blobToDataUrl(blob);
  }

  async getSignatureSettings(): Promise<SignatureSettings> {
    const session = assertSession(this.store);
    return (
      this.sigCollections().agencySignatureSettings[session.agencyId] ?? {
        allowDraw: true,
        allowType: true,
        allowUpload: true,
      }
    );
  }

  async updateSignatureSettings(
    input: SignatureSettings,
  ): Promise<SignatureSettings> {
    const session = assertSession(this.store);
    if (session.roleKey !== "administrator" && session.role !== "administrator") {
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
    this.sigCollections().agencySignatureSettings[session.agencyId] = next;
    log(
      this.store,
      session,
      "signature.settings_updated",
      `${session.fullName} updated the signature adoption methods`,
      "agency",
      session.agencyId,
    );
    await persistMeta(this.store);
    return next;
  }

  // ======================================================================
  // RECOGNITION (winners-only)
  // ======================================================================

  private recognitionName(userId: string): string {
    return (
      this.store.db.profiles.find((p) => p.id === userId)?.fullName ??
      "Staff member"
    );
  }

  private activeMembership(userId: string, roleKey: string, today: string) {
    return this.store.db.memberships.find(
      (m) =>
        m.userId === userId &&
        m.roleKey === roleKey &&
        (!m.expiresOn || m.expiresOn >= today),
    );
  }

  /** Two members are "assigned together" when they share an active site. */
  private shareActiveSite(userA: string, userB: string): boolean {
    const db = this.store.db;
    const today = centralTodayIso();
    const activeAsg = (a: { startsOn: string; endsOn: string | null }) =>
      a.startsOn <= today && (!a.endsOn || a.endsOn >= today);
    const sitesA = new Set(
      db.memberships
        .filter(
          (m) =>
            m.userId === userA &&
            m.siteId &&
            (!m.expiresOn || m.expiresOn >= today),
        )
        .map((m) => m.siteId as string),
    );
    // Active staff_assignments also count as a shared assignment.
    for (const a of db.assignments) {
      if (a.userId === userA && !a.individualId && a.siteId && activeAsg(a)) {
        sitesA.add(a.siteId);
      }
    }
    if (sitesA.size === 0) return false;
    return (
      db.memberships.some(
        (m) =>
          m.userId === userB &&
          m.siteId &&
          sitesA.has(m.siteId) &&
          (!m.expiresOn || m.expiresOn >= today),
      ) ||
      db.assignments.some(
        (a) =>
          a.userId === userB && !a.individualId && a.siteId && sitesA.has(a.siteId) && activeAsg(a),
      )
    );
  }

  private latenessBook(agencyId: string): LatenessBook {
    const db = this.store.db as LocalDatabase & { latenessBook?: LatenessBook };
    const book = db.latenessBook ?? { entries: [], writeups: [] };
    return {
      entries: book.entries.filter((row) => row.agencyId === agencyId),
      writeups: book.writeups.filter((row) => row.agencyId === agencyId),
    };
  }

  private saveLatenessBook(agencyId: string, next: LatenessBook) {
    const db = this.store.db as LocalDatabase & { latenessBook?: LatenessBook };
    const book = db.latenessBook ?? { entries: [], writeups: [] };
    db.latenessBook = {
      entries: [...book.entries.filter((row) => row.agencyId !== agencyId), ...next.entries],
      writeups: [...book.writeups.filter((row) => row.agencyId !== agencyId), ...next.writeups],
    };
  }

  private latenessSubject(userId: string) {
    const session = assertSession(this.store);
    return {
      viewer: {
        userId: session.userId,
        roleKey: session.roleKey,
        siteId: session.siteId,
        canViewTeam: hasPermission(session, "hub.view_team"),
      },
      subject: { userId, siteId: this.siteIdFor(userId) },
    };
  }

  /** The home's managers, program managers and administrators. Never the person. */
  private notifyLatenessManagers(agencyId: string, userId: string, type: string, title: string, body: string, entityId: string) {
    const today = dueItemClock().doseDate;
    const siteId = this.siteIdFor(userId);
    const ids = new Set(
      this.store.db.memberships
        .filter((row) => {
          if (row.agencyId !== agencyId || row.userId === userId) return false;
          if (row.expiresOn && row.expiresOn < today) return false;
          const role = row.roleKey ?? row.role;
          if (role === "administrator" || role === "program_manager") return true;
          return role === "house_manager" && siteId !== null && (!row.siteId || row.siteId === siteId);
        })
        .map((row) => row.userId),
    );
    for (const managerId of ids) {
      this.notifyLateness(agencyId, managerId, type, title, body, entityId);
    }
  }

  private notifyLateness(agencyId: string, userId: string, type: string, title: string, body: string, entityId: string, deepLink = "/hub") {
    this.notifyRole({
      agencyId,
      userId,
      roleKey: null,
      type,
      title,
      body,
      deepLink,
      entityType: "lateness",
      entityId,
      dedupeKey: `${type}:${title}:${entityId}:${userId}`,
    });
  }

  async getLatenessLedger(): Promise<LatenessLedger> {
    const session = assertSession(this.store);
    const rules = this.rulesForAgency(session.agencyId);
    const book = this.latenessBook(session.agencyId);
    const visible = (userId: string) => {
      const { viewer, subject } = this.latenessSubject(userId);
      return canViewPerformanceRecords(viewer, subject);
    };
    const today = dueItemClock().doseDate;
    const current = new Set(
      this.store.db.memberships
        .filter((row) => row.agencyId === session.agencyId && (!row.expiresOn || row.expiresOn >= today))
        .map((row) => row.userId),
    );
    return {
      writeupThreshold: rules.writeupThreshold,
      resetAfterWriteup: rules.resetAfterWriteup,
      balances: [...new Set(book.entries.map((row) => row.userId))]
        .filter((userId) => current.has(userId))
        .map((userId) => ({
          userId,
          name: this.staffName(userId),
          balance: latenessBalance(book.entries, userId),
        }))
        .filter((row) => row.balance > 0),
      entries: book.entries
        .filter((row) => visible(row.userId))
        .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)),
      writeups: book.writeups
        .filter((row) => visible(row.userId))
        .sort((a, b) => b.flaggedAt.localeCompare(a.flaggedAt)),
    };
  }

  async disputeLatenessPoint(entryId: string, reason: string) {
    const session = assertSession(this.store);
    this.saveLatenessBook(
      session.agencyId,
      disputePoint(this.latenessBook(session.agencyId), entryId, session.userId, reason, new Date()),
    );
    this.notifyLatenessManagers(
      session.agencyId,
      session.userId,
      "accountability.dispute",
      "Point disputed",
      `${session.fullName} disputed a point. Keep or remove it.`,
      entryId,
    );
    await persistMeta(this.store);
  }

  async decideLatenessPoint(entryId: string, remove: boolean, reason: string) {
    const session = assertSession(this.store);
    const book = this.latenessBook(session.agencyId);
    const entry = book.entries.find((row) => row.id === entryId);
    const check = entry && this.latenessSubject(entry.userId);
    if (!entry || !check || !canFilePerformanceRecords(check.viewer, check.subject)) {
      throw new Error("You cannot decide this point.");
    }
    const rules = this.rulesForAgency(session.agencyId);
    const next = decidePoint(
      book,
      entryId,
      remove,
      reason,
      { userId: session.userId, name: session.fullName, at: new Date().toISOString() },
      rules.writeupThreshold,
    );
    this.saveLatenessBook(session.agencyId, next);
    this.notifyLateness(
      session.agencyId,
      entry.userId,
      "accountability.dispute",
      remove ? "Point removed" : "Point kept",
      remove ? `${reason.trim()} Your balance is -${latenessBalance(next.entries, entry.userId)}.` : reason.trim(),
      entryId,
    );
    await persistMeta(this.store);
  }

  async decideLatenessWriteup(writeupId: string, decision: WriteupDecision) {
    const session = assertSession(this.store);
    const book = this.latenessBook(session.agencyId);
    const writeup = book.writeups.find((row) => row.id === writeupId);
    const check = writeup && this.latenessSubject(writeup.userId);
    if (!writeup || !check || !canFilePerformanceRecords(check.viewer, check.subject)) {
      throw new Error("You cannot decide this write-up.");
    }
    const rules = this.rulesForAgency(session.agencyId);
    const by = { userId: session.userId, name: session.fullName, at: new Date().toISOString() };
    let next = decideWriteup(book, writeupId, decision, by, rules.resetAfterWriteup, null);
    if (decision.issue) {
      const { createHrStore } = await import("./hrStore");
      const action = await createHrStore({
        agencyId: session.agencyId,
        userId: session.userId,
        roleKey: session.roleKey,
      }).fileStaffCorrectiveAction({
        staffId: writeup.userId,
        actionDate: centralTodayIso(),
        issuerName: session.fullName,
        level: decision.level,
        description: decision.reason,
        expectations: decision.expectations ?? "",
        followUpDate: decision.followUpDate ?? null,
        supersedesId: null,
      });
      next = {
        ...next,
        writeups: next.writeups.map((row) => (row.id === writeupId ? { ...row, correctiveActionId: action.id } : row)),
      };
    }
    this.saveLatenessBook(session.agencyId, next);
    if (decision.issue) {
      const level = decision.level.toLowerCase();
      this.notifyLateness(
        session.agencyId,
        writeup.userId,
        "accountability.writeup",
        "Write-up to sign",
        `${session.fullName} issued a write-up (${level}). Open Performance to sign it.`,
        writeupId,
      );
      this.notifyRole({
        userId: null,
        roleKey: "hr",
        type: "accountability.writeup",
        title: "Write-up issued",
        body: `${session.fullName} issued a write-up (${level}) to ${this.staffName(writeup.userId)}.`,
        deepLink: "/hub",
        entityType: "lateness",
        entityId: writeupId,
        dedupeKey: `accountability.issued:${writeupId}:hr`,
      });
    } else {
      this.notifyLateness(
        session.agencyId,
        writeup.userId,
        "accountability.writeup",
        "Write-up waived",
        "Your balance did not change. The next late item is reviewed again.",
        writeupId,
      );
    }
    await persistMeta(this.store);
  }

  private recognitionAwards(): RecognitionAward[] {
    const db = this.store.db as LocalDatabase & { recognitionAwards?: RecognitionAward[] };
    if (!db.recognitionAwards) db.recognitionAwards = [];
    return db.recognitionAwards;
  }

  private siteIdFor(userId: string): string | null {
    const today = centralTodayIso();
    const membership = this.store.db.memberships.find(
      (row) =>
        row.userId === userId &&
        row.siteId &&
        (!row.expiresOn || row.expiresOn >= today),
    );
    return membership?.siteId ?? null;
  }

  /** People at this home, plus agency-wide holders of the named roles. */
  /**
   * Filing a note for a shift ends that shift's missing-note reminder for
   * everyone who was told. A note filed as Other does not cover a shift.
   */
  private clearMissingNoteNotices(input: {
    individualId: string;
    noteDate: string;
    shift: string;
  }) {
    const block = blockForShiftLabel(input.shift);
    if (!block) return;
    const needle = `documentation.missing_note:sn:${input.noteDate.slice(0, 10)}:${input.individualId}:${block}:`;
    const now = new Date().toISOString();
    for (const row of this.store.db.notifications ?? []) {
      if (row.type !== "documentation.missing_note" || row.readAt) continue;
      if (!row.dedupeKey?.startsWith(needle)) continue;
      row.readAt = now;
    }
  }

  private reminderRecipientIds(siteId: string, roles: string[], agencyId?: string): string[] {
    const agency = agencyId ?? assertSession(this.store).agencyId;
    const today = dueItemClock().doseDate;
    const ids = new Set<string>();
    for (const membership of this.store.db.memberships) {
      if (membership.agencyId !== agency) continue;
      if (membership.expiresOn && membership.expiresOn < today) continue;
      const role = membership.roleKey ?? membership.role;
      if (!roles.includes(role)) continue;
      if (membership.siteId && membership.siteId !== siteId) continue;
      ids.add(membership.userId);
    }
    return [...ids];
  }

  /**
   * Adds one late item unless this source was already counted or this role
   * is not charged. Tells the person, and the managers when a write-up is due.
   */
  private recordLateness(input: {
    userId: string;
    kind: LatenessKind;
    sourceKey: string;
    title: string;
    body: string;
    deepLink: string;
    type?: string;
    agencyId?: string;
  }) {
    const agencyId = input.agencyId ?? assertSession(this.store).agencyId;
    const rules = this.rulesForAgency(agencyId);
    const today = dueItemClock().doseDate;
    const charged = this.store.db.memberships.some(
      (row) =>
        row.agencyId === agencyId &&
        row.userId === input.userId &&
        (!row.expiresOn || row.expiresOn >= today) &&
        roleIsCharged(row.roleKey ?? row.role, rules.rolesCharged),
    );
    if (!charged) return;
    const id = crypto.randomUUID();
    const { book, result } = applyLatenessPoint(
      this.latenessBook(agencyId),
      {
        id,
        agencyId,
        userId: input.userId,
        kind: input.kind,
        occurredAt: new Date().toISOString(),
        sourceKey: input.sourceKey,
      },
      rules,
    );
    if (!result.added) return;
    this.saveLatenessBook(agencyId, book);
    const dispute =
      rules.disputeWindowDays > 0 ? ` You can dispute it until ${formatPointDate(result.disputeUntil, this.agencyTimezone(agencyId))}.` : "";
    this.notifyLateness(
      agencyId,
      input.userId,
      input.type ?? "accountability.warning",
      input.title,
      `${input.body} This costs ${result.points} ${result.points === 1 ? "point" : "points"}. Your balance is -${result.balance}.${dispute}`,
      id,
      input.deepLink,
    );
    if (result.flagged) {
      this.notifyLateness(
        agencyId,
        input.userId,
        "accountability.writeup",
        "Write-up due",
        `Your balance reached -${result.balance}. A manager will review it with you.`,
        result.flagged.id,
      );
      this.notifyLatenessManagers(
        agencyId,
        input.userId,
        "accountability.writeup",
        "Write-up due",
        `${this.staffName(input.userId)} reached -${result.balance}. Issue or waive the write-up.`,
        result.flagged.id,
      );
    } else if (result.crossedWarning !== null) {
      this.notifyLateness(
        agencyId,
        input.userId,
        "accountability.warning",
        "Lateness warning",
        `Your balance is -${result.balance}. A write-up is due at -${rules.writeupThreshold}.`,
        id,
      );
    }
  }

  /**
   * Opening notifications repeats an unmarked-dose reminder, an open PRN
   * follow-up, and a missing Shift note. The same list is what the unattended
   * sweep writes when nobody has the app open. Each interval sends one notice
   * per person, except an open PRN follow-up, which is one notice per dose per
   * person that goes unread again each interval. A missing note is one notice
   * per day.
   */
  /** Returns the ids of sites this pass verified clear of overdue
   * unmarked doses (Wave 7M bell retirement); unloaded sites are absent. */
  private async sweepOperatingReminders(): Promise<Set<string>> {
    const session = assertSession(this.store);
    const rules = this.agencyOperatingRules();
    const now = new Date();
    let added = false;
    const sites = [];
    const medClearSiteIds = new Set<string>();
    for (const site of this.store.db.sites) {
      if (site.agencyId !== session.agencyId || !canAccessSite(session, site.id)) continue;
      try {
        const due = await this.getSiteDueItems(site.id);
        if (!siteHasOverdueMedDose(due.items)) medClearSiteIds.add(site.id);
        sites.push({
          id: site.id,
          name: site.name,
          items: due.items,
          medRecipients: this.reminderRecipientIds(site.id, ["dsp", "house_manager", "administrator", "nurse"]),
          noteManagers: this.reminderRecipientIds(site.id, ["house_manager", "administrator"]),
        });
      } catch {
        continue;
      }
    }
    const latestPrn = new Map<string, { createdAt: string; actorId: string | null; medName: string; homeId: string | null }>();
    for (const event of this.store.db.audit) {
      if (event.agencyId !== session.agencyId || event.action !== "medication.prn" || !event.targetId) continue;
      const prev = latestPrn.get(event.targetId);
      if (!prev || event.createdAt > prev.createdAt) {
        const med = this.store.db.medications.find((row) => row.id === event.targetId);
        const homeId = med
          ? this.store.db.individuals.find((row) => row.id === med.individualId)?.siteId ?? null
          : null;
        latestPrn.set(event.targetId, {
          createdAt: event.createdAt,
          actorId: event.actorId,
          medName: med?.name ?? "a PRN medication",
          homeId,
        });
      }
    }
    for (const notice of operatingReminderNotices({
      now,
      noteDay: dueItemClock(now).noteDay,
      prnReminderRepeatMinutes: rules.prnReminderRepeatMinutes,
      prnFollowupMinutes: rules.prnFollowupMinutes,
      sites,
      prnFollowups: [...latestPrn].flatMap(([medicationId, given]) => {
        if (!this.store.db.medications.some((row) => row.id === medicationId)) return [];
        return [{
          medicationId,
          medName: given.medName,
          createdAt: given.createdAt,
          stillOpen: prnFollowupStillOpen(this.store.db.audit, medicationId, given.createdAt),
          actorId: given.actorId,
          homeRecipients: given.homeId
            ? this.reminderRecipientIds(given.homeId, ["house_manager", "administrator", "nurse"])
            : [],
        }];
      }),
    })) {
      if (!notice.userId) continue;
      const existing = (this.store.db.notifications ?? []).find((row) => row.dedupeKey === notice.dedupeKey);
      if (notice.type === "med.unrecorded") {
        added = refreshUnmarkedDoseRows(this.store.db.notifications ?? [], notice, now, rules.unrecordedReminderMinutes) || added;
      }
      if (existing) {
        if (notice.type === "med.prn_repeat" && prnNoticeRearmDue(existing.readAt, now, rules.prnReminderRepeatMinutes)) {
          existing.readAt = null;
          existing.createdAt = now.toISOString();
          added = true;
        }
        continue;
      }
      this.notifyRole({
        userId: notice.userId,
        roleKey: null,
        type: notice.type,
        title: notice.title,
        body: notice.body,
        deepLink: notice.deepLink,
        entityId: notice.entityId,
        entityType: notice.entityType,
        dedupeKey: notice.dedupeKey,
      });
      added = true;
    }
    if (added) await persistMeta(this.store);
    return medClearSiteIds;
  }

  private notifyRole(input: {
    userId: string | null;
    roleKey: string | null;
    type: string;
    title: string;
    body: string;
    deepLink: string;
    entityId: string;
    dedupeKey: string;
    entityType?: string;
    agencyId?: string;
  }) {
    const agencyId = input.agencyId ?? assertSession(this.store).agencyId;
    this.pushRecognitionNotification({
      agencyId,
      userId: input.userId,
      roleKey: input.roleKey,
      type: input.type,
      title: input.title,
      body: input.body,
      deepLink: input.deepLink,
      entityType: input.entityType ?? "medication",
      entityId: input.entityId,
      dedupeKey: input.dedupeKey,
    });
  }

  /**
   * Wave 7B (batches 51/52/58): retire the UNREAD sibling alerts of the
   * consent gap a fresh alert is about to represent — the gap's other
   * incarnation (person:type before a record exists, consent id after)
   * or other flavor — for the SAME recipient only. A row anyone has read
   * is history and stays. Mirrors the delete inside private.sweep_consents
   * (migration 20261031250000).
   */
  private retireConsentAlertSiblings(
    payload: { agencyId: string; userId: string | null; roleKey: string | null; dedupeKey: string },
    entityIds: string[],
  ) {
    const db = this.store.db;
    if (!db.notifications?.length) return;
    const reads = db.notificationReads ?? {};
    db.notifications = db.notifications.filter((row) => {
      if (row.agencyId !== payload.agencyId) return true;
      if (row.type !== 'consent.missing' && row.type !== 'consent.expiring') return true;
      if (row.entityType !== 'consent' || !row.entityId || !entityIds.includes(row.entityId)) return true;
      if (row.userId !== payload.userId || row.roleKey !== payload.roleKey) return true;
      if (row.dedupeKey === payload.dedupeKey) return true;
      const read = row.userId
        ? row.readAt != null
        : Object.keys(reads).some((key) => key.endsWith(`:${row.id}`));
      return read;
    });
  }

  private pushRecognitionNotification(input: {
    agencyId: string;
    userId: string | null;
    roleKey: string | null;
    type: string;
    title: string;
    body: string;
    deepLink: string;
    entityType: string | null;
    entityId: string | null;
    dedupeKey: string;
  }) {
    const db = this.store.db;
    db.notifications ??= [];
    // Idempotent: the same event never queues twice.
    if (db.notifications.some((n) => n.dedupeKey === input.dedupeKey)) return;
    db.notifications.push({
      id: crypto.randomUUID(),
      ...input,
      createdAt: new Date().toISOString(),
      readAt: null,
    });
  }

  private ratingHistoryFor(
    rows: { id: string; parentId: string; oldRating: number | null; newRating: number; changedBy: string; createdAt: string }[],
    parentId: string,
  ): import("../recognition/recognition").RatingHistoryEntry[] {
    return rows
      .filter((h) => h.parentId === parentId)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      .map((h) => ({
        id: h.id,
        oldRating: h.oldRating,
        newRating: h.newRating,
        changedBy: h.changedBy,
        changedByName: this.recognitionName(h.changedBy),
        createdAt: h.createdAt,
      }));
  }

  async submitDspHmRating(input: {
    hmUserId: string;
    rating: number;
  }): Promise<import("../recognition/recognition").DspHmRating> {
    const session = assertSession(this.store);
    assertCan(session, "recognition.rate_hm");
    if (session.roleKey !== "dsp") {
      throw new Error("Only direct support professionals rate house managers.");
    }
    if (!isValidRating(input.rating)) {
      throw new Error("Rating must be a whole number from 1 to 5.");
    }
    const today = centralTodayIso();
    const hm = this.activeMembership(input.hmUserId, "house_manager", today);
    if (!hm || hm.agencyId !== session.agencyId) {
      throw new Error("That house manager was not found.");
    }
    if (input.hmUserId === session.userId) {
      throw new Error("You cannot rate yourself.");
    }
    if (!this.shareActiveSite(session.userId, input.hmUserId)) {
      throw new Error("You can only rate the house manager of your assigned site.");
    }
    const db = this.store.db;
    const now = new Date().toISOString();
    let row = db.dspHmRatings.find(
      (r) =>
        r.agencyId === session.agencyId &&
        r.dspId === session.userId &&
        r.hmId === input.hmUserId,
    );
    if (row && row.rating === input.rating) return row; // no change: no history, no notification
    const oldRating = row?.rating ?? null;
    if (row) {
      row.rating = input.rating;
      row.updatedAt = now;
    } else {
      row = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        dspId: session.userId,
        hmId: input.hmUserId,
        rating: input.rating,
        updatedAt: now,
      };
      db.dspHmRatings.push(row);
    }
    // Append-only history (mirrors the hosted trigger).
    const historyId = crypto.randomUUID();
    db.dspHmRatingHistory.push({
      id: historyId,
      parentId: row.id,
      agencyId: session.agencyId,
      oldRating,
      newRating: input.rating,
      changedBy: session.userId,
      createdAt: now,
    });
    // The reviewed HM is notified (dedupe per history row).
    const payload = dspRatingChangedPayload({
      agencyId: session.agencyId,
      hmUserId: input.hmUserId,
      historyId,
      ratingId: row.id,
      dspName: session.fullName,
      rating: input.rating,
      ratingLabel: ratingLabel(input.rating),
    });
    this.pushRecognitionNotification({
      agencyId: payload.agencyId,
      userId: payload.userId ?? null,
      roleKey: payload.roleKey ?? null,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      deepLink: payload.deepLink,
      entityType: payload.entityType ?? null,
      entityId: payload.entityId ?? null,
      dedupeKey: payload.dedupeKey ?? `rating.changed:${historyId}`,
    });
    await persistMeta(this.store);
    return row;
  }

  async getMyDspHmRating(
    hmUserId: string,
  ): Promise<import("../recognition/recognition").DspHmRating | null> {
    const session = assertSession(this.store);
    return (
      this.store.db.dspHmRatings.find(
        (r) =>
          r.agencyId === session.agencyId &&
          r.dspId === session.userId &&
          r.hmId === hmUserId,
      ) ?? null
    );
  }

  async listDspHmRatingsAboutMe(): Promise<
    import("../recognition/recognition").DspHmRatingWithHistory[]
  > {
    const session = assertSession(this.store);
    return this.store.db.dspHmRatings
      .filter(
        (r) => r.agencyId === session.agencyId && r.hmId === session.userId,
      )
      .map((r) => ({
        ...r,
        hmName: this.recognitionName(r.hmId),
        dspName: this.recognitionName(r.dspId),
        history: this.ratingHistoryFor(this.store.db.dspHmRatingHistory, r.id),
      }));
  }

  async submitHmDspReview(input: {
    dspUserId: string;
    rating: number;
  }): Promise<import("../recognition/recognition").HmDspReview> {
    const session = assertSession(this.store);
    assertCan(session, "recognition.review_dsp");
    if (session.roleKey !== "house_manager") {
      throw new Error("Only house managers review DSPs.");
    }
    if (!isValidRating(input.rating)) {
      throw new Error("Rating must be a whole number from 1 to 5.");
    }
    const today = centralTodayIso();
    const dsp = this.activeMembership(input.dspUserId, "dsp", today);
    if (!dsp || dsp.agencyId !== session.agencyId) {
      throw new Error("That DSP was not found.");
    }
    if (input.dspUserId === session.userId) {
      throw new Error("You cannot review yourself.");
    }
    if (!this.shareActiveSite(session.userId, input.dspUserId)) {
      throw new Error("You can only review DSPs at your assigned site.");
    }
    const db = this.store.db;
    const now = new Date().toISOString();
    let row = db.hmDspReviews.find(
      (r) =>
        r.agencyId === session.agencyId &&
        r.hmId === session.userId &&
        r.dspId === input.dspUserId,
    );
    if (row && row.rating === input.rating) return row;
    const oldRating = row?.rating ?? null;
    if (row) {
      row.rating = input.rating;
      row.updatedAt = now;
    } else {
      row = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        hmId: session.userId,
        dspId: input.dspUserId,
        rating: input.rating,
        updatedAt: now,
      };
      db.hmDspReviews.push(row);
    }
    const historyId = crypto.randomUUID();
    db.hmDspReviewHistory.push({
      id: historyId,
      parentId: row.id,
      agencyId: session.agencyId,
      oldRating,
      newRating: input.rating,
      changedBy: session.userId,
      createdAt: now,
    });
    const payload = hmReviewChangedPayload({
      agencyId: session.agencyId,
      dspUserId: input.dspUserId,
      historyId,
      reviewId: row.id,
      hmName: session.fullName,
      rating: input.rating,
      ratingLabel: ratingLabel(input.rating),
    });
    this.pushRecognitionNotification({
      agencyId: payload.agencyId,
      userId: payload.userId ?? null,
      roleKey: payload.roleKey ?? null,
      type: payload.type,
      title: payload.title,
      body: payload.body,
      deepLink: payload.deepLink,
      entityType: payload.entityType ?? null,
      entityId: payload.entityId ?? null,
      dedupeKey: payload.dedupeKey ?? `review.changed:${historyId}`,
    });
    await persistMeta(this.store);
    return row;
  }

  async getMyHmDspReview(
    dspUserId: string,
  ): Promise<import("../recognition/recognition").HmDspReview | null> {
    const session = assertSession(this.store);
    return (
      this.store.db.hmDspReviews.find(
        (r) =>
          r.agencyId === session.agencyId &&
          r.hmId === session.userId &&
          r.dspId === dspUserId,
      ) ?? null
    );
  }

  async listHmDspReviewsAboutMe(): Promise<
    import("../recognition/recognition").HmDspReviewWithHistory[]
  > {
    const session = assertSession(this.store);
    return this.store.db.hmDspReviews
      .filter(
        (r) => r.agencyId === session.agencyId && r.dspId === session.userId,
      )
      .map((r) => ({
        ...r,
        hmName: this.recognitionName(r.hmId),
        dspName: this.recognitionName(r.dspId),
        history: this.ratingHistoryFor(this.store.db.hmDspReviewHistory, r.id),
      }));
  }

  private canSeeRecognitionFeedback(session: SessionUser): boolean {
    return (
      hasPermission(session, "recognition.manage") ||
      session.roleKey === "program_manager" ||
      session.roleKey === "program_manager"
    );
  }

  async listRecognitionFeedback(): Promise<
    import("../recognition/recognition").RecognitionFeedback
  > {
    const session = assertSession(this.store);
    if (!this.canSeeRecognitionFeedback(session)) {
      throw new Error("You do not have permission to do that.");
    }
    const db = this.store.db;
    const today = centralTodayIso();
    // "Appropriate managers": administrators see the whole agency; other
    // managers see only pairs they share an active site with.
    const isAgencyAdmin =
      session.roleKey === "administrator"
    const activeAsg = (a: { startsOn: string; endsOn: string | null }) =>
      a.startsOn <= today && (!a.endsOn || a.endsOn >= today);
    const sitesOf = (userId: string): Set<string> => {
      const sites = new Set<string>();
      for (const m of db.memberships) {
        if (
          m.agencyId === session.agencyId &&
          m.userId === userId &&
          m.siteId &&
          (!m.expiresOn || m.expiresOn >= today)
        ) {
          sites.add(m.siteId);
        }
      }
      for (const a of db.assignments) {
        if (
          a.agencyId === session.agencyId &&
          a.userId === userId &&
          !a.individualId &&
          a.siteId &&
          activeAsg(a)
        ) {
          sites.add(a.siteId);
        }
      }
      return sites;
    };
    const managerSites = isAgencyAdmin ? null : sitesOf(session.userId);
    const visible = (a: string, b: string): boolean => {
      if (!managerSites) return true;
      for (const id of [a, b]) {
        for (const s of sitesOf(id)) {
          if (managerSites.has(s)) return true;
        }
      }
      return false;
    };
    return {
      dspRatings: db.dspHmRatings
        .filter(
          (r) =>
            r.agencyId === session.agencyId && visible(r.dspId, r.hmId),
        )
        .map((r) => ({
          ...r,
          hmName: this.recognitionName(r.hmId),
          dspName: this.recognitionName(r.dspId),
          history: this.ratingHistoryFor(db.dspHmRatingHistory, r.id),
        })),
      hmReviews: db.hmDspReviews
        .filter(
          (r) =>
            r.agencyId === session.agencyId && visible(r.hmId, r.dspId),
        )
        .map((r) => ({
          ...r,
          hmName: this.recognitionName(r.hmId),
          dspName: this.recognitionName(r.dspId),
          history: this.ratingHistoryFor(db.hmDspReviewHistory, r.id),
        })),
    };
  }

  async listRecognitionPartners(): Promise<
    Array<{ userId: string; fullName: string; roleKey: string }>
  > {
    const session = assertSession(this.store);
    const awarding =
      hasPermission(session, "recognition.manage") ||
      hasPermission(session, "recognition.review_dsp");
    const counterpart =
      session.roleKey === "dsp"
        ? "house_manager"
        : session.roleKey === "house_manager" || awarding
          ? "dsp"
          : null;
    if (!counterpart) return [];
    const agencyWideAward =
      awarding && session.roleKey !== "dsp" && session.roleKey !== "house_manager";
    const db = this.store.db;
    const today = centralTodayIso();
    const activeAsg = (a: { startsOn: string; endsOn: string | null }) =>
      a.startsOn <= today && (!a.endsOn || a.endsOn >= today);
    const roleOf = (userId: string) =>
      db.memberships.find(
        (m) =>
          m.agencyId === session.agencyId &&
          m.userId === userId &&
          (!m.expiresOn || m.expiresOn >= today),
      )?.roleKey;
    const partners = new Map<string, string>();
    const consider = (userId: string) => {
      if (userId === session.userId || partners.has(userId)) return;
      if (roleOf(userId) !== counterpart) return;
      if (!agencyWideAward && !this.shareActiveSite(session.userId, userId)) return;
      partners.set(userId, this.recognitionName(userId));
    };
    for (const m of db.memberships) {
      if (
        m.agencyId === session.agencyId &&
        m.siteId &&
        (!m.expiresOn || m.expiresOn >= today)
      ) {
        consider(m.userId);
      }
    }
    // Counterparts placed by active staff_assignments (role from membership).
    for (const a of db.assignments) {
      if (a.agencyId === session.agencyId && !a.individualId && a.siteId && activeAsg(a)) {
        consider(a.userId);
      }
    }
    return [...partners.entries()]
      .map(([userId, fullName]) => ({ userId, fullName, roleKey: counterpart }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName));
  }

  async listRecognitionWinners(input?: {
    limit?: number;
  }): Promise<import("../recognition/recognition").PublicRecognitionWinner[]> {
    const session = assertSession(this.store);
    const limit = Math.max(1, Math.min(52, input?.limit ?? 12));
    return this.store.db.recognitionWinners
      .filter((w) => w.agencyId === session.agencyId)
      .sort((a, b) => (a.weekStart < b.weekStart ? 1 : -1))
      .slice(0, limit)
      .map((w) => ({
        id: w.id,
        weekStart: w.weekStart,
        category: w.category,
        winnerName: this.recognitionName(w.winnerId),
        highlights: [...w.highlights],
        decidedAt: w.decidedAt,
      }));
  }

  /**
   * Local/demo weekly winner selection. Mirrors the hosted
   * select-weekly-winners edge function using the same pure scoring math;
   * idempotent per (week, category).
   */
  async runWeeklyRecognition(input?: {
    weekStart?: string;
  }): Promise<import("../recognition/recognition").WeeklyRecognitionResult> {
    const session = assertSession(this.store);
    if (!this.canSeeRecognitionFeedback(session)) {
      throw new Error("You do not have permission to do that.");
    }
    const db = this.store.db;
    const today = centralTodayIso();
    const weekStart =
      input?.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(input.weekStart)
        ? input.weekStart
        : defaultRecognitionWeekStart(new Date());
    const monthKey = weekStart.slice(0, 7);
    // Checklist weeks are Sunday-keyed; the recognition Monday's checklist
    // week is the Sunday just before it (due the following Monday 4pm).
    const checklistSunday = addDaysIso(weekStart, -1);
    const checklistCutoff = checklistDeadlineUtc(weekStart);
    const active = (roleKey: string) =>
      db.memberships.filter(
        (m) =>
          m.agencyId === session.agencyId &&
          m.roleKey === roleKey &&
          (!m.expiresOn || m.expiresOn >= today),
      );
    const hms = active("house_manager");
    const dsps = active("dsp");

    // --- HM inputs ---------------------------------------------------------
    const checklists = (
      (db as LocalDatabase & { weeklyChecklists?: HmWeeklyChecklist[] })
        .weeklyChecklists ?? []
    ).filter(
      (c) =>
        c.agencyId === session.agencyId &&
        (c.weekStart === weekStart ||
          (!c.weekStart && c.weekOf === checklistSunday)),
    );
    const satisfaction = new Map<string, number[]>();
    for (const r of db.dspHmRatings) {
      if (r.agencyId !== session.agencyId) continue;
      const list = satisfaction.get(r.hmId) ?? [];
      list.push(r.rating);
      satisfaction.set(r.hmId, list);
    }
    const due = DEFAULT_MONTHLY_DUE;
    const monthlyDueDate = (day: number) =>
      `${monthKey}-${String(Math.min(28, Math.max(1, day))).padStart(2, "0")}`;
    const staffAtSite = (siteId: string) =>
      db.memberships
        .filter(
          (m) =>
            m.agencyId === session.agencyId &&
            m.roleKey === "dsp" &&
            m.siteId === siteId &&
            (!m.expiresOn || m.expiresOn >= today),
        )
        .map((m) => m.userId);
    const siteCompliance = (siteId: string): number => {
      const staff = staffAtSite(siteId);
      if (staff.length === 0) return 0.5;
      let sum = 0;
      for (const id of staff) {
        const trainingLeg = db.trainingChecklists.some(
          (t) => t.staffUserId === id && t.staffSignedAt,
        )
          ? 1
          : 0;
        const certs = db.certificates.filter((c) => c.userId === id);
        const certLeg =
          certs.length === 0
            ? 0.5
            : certs.some((c) => c.expiresOn < today)
              ? 0
              : 1;
        sum += (trainingLeg + certLeg) / 2;
      }
      return sum / staff.length;
    };

    type Candidate = { id: string; fullName: string; score: number; breakdown: import("../recognition/scoring").HmBreakdown | import("../recognition/scoring").DspBreakdown };
    const hmCandidates: Candidate[] = hms.map((m) => {
      const lists = checklists.filter((c) => c.assignedToUserId === m.userId);
      const dueCount = lists.length;
      const onTime = lists.filter(
        (c) =>
          c.submittedAt && c.submittedAt <= (c.dueAt ?? checklistCutoff),
      ).length;
      let monthlyDueCount = 0;
      let monthlyOnTime = 0;
      const siteIds = m.siteId ? [m.siteId] : [];
      for (const siteId of siteIds) {
        monthlyDueCount += 1;
        const drill = db.emergencyDrills.find(
          (d) => d.siteId === siteId && d.monthKey === monthKey && d.date,
        );
        if (drill && (drill.date as string) <= monthlyDueDate(due.drillDay)) {
          monthlyOnTime += 1;
        }
        monthlyDueCount += 1;
        if (
          db.homeSafetyReports.some(
            (s) => s.siteId === siteId && s.monthKey === monthKey && s.lines.length > 0,
          )
        ) {
          monthlyOnTime += 1;
        }
        // T456: a discharged person's equipment is not the house's to check.
        const siteEquipment = db.adaptiveEquipment.filter((e) =>
          db.individuals.some(
            (i) => i.id === e.individualId && i.siteId === siteId && !isDischarged(i),
          ),
        );
        if (siteEquipment.length > 0) {
          monthlyDueCount += 1;
          const allOnTime = siteEquipment.every((e) => {
            const log = db.equipmentMonthLogs.find(
              (l) => l.equipmentId === e.id && l.monthKey === monthKey,
            );
            return (
              log?.checkedOn != null &&
              log.checkedOn <= monthlyDueDate(due.equipmentDay)
            );
          });
          if (allOnTime) monthlyOnTime += 1;
        }
      }
      const result = scoreHmWeek({
        weeklyChecklistsDue: dueCount,
        weeklyChecklistsOnTime: onTime,
        monthlyChecksDue: monthlyDueCount,
        monthlyChecksOnTime: monthlyOnTime,
        siteComplianceShare:
          siteIds.length > 0
            ? siteIds.reduce((a, s) => a + siteCompliance(s), 0) / siteIds.length
            : 0.5,
        dspSatisfactionAverage: rollingAverage(satisfaction.get(m.userId) ?? []),
      });
      return { id: m.userId, fullName: this.recognitionName(m.userId), score: result.score, breakdown: { ...result.breakdown } };
    });

    // --- DSP inputs ----------------------------------------------------------
    const hmReviewAvg = new Map<string, number[]>();
    for (const r of db.hmDspReviews) {
      if (r.agencyId !== session.agencyId) continue;
      const list = hmReviewAvg.get(r.dspId) ?? [];
      list.push(r.rating);
      hmReviewAvg.set(r.dspId, list);
    }
    const dspCandidates: Candidate[] = dsps.map((m) => {
      const lines = db.trainingChecklists
        .filter((t) => t.agencyId === session.agencyId && t.staffUserId === m.userId)
        .flatMap((t) => t.items);
      const trainingShare =
        lines.length > 0
          ? lines.filter((l) => l.initialedAt).length / lines.length
          : 0.5;
      const certs = db.certificates.filter((c) => c.userId === m.userId);
      const credentialsShare =
        certs.length > 0
          ? certs.filter((c) => c.expiresOn >= today).length / certs.length
          : 0.5;
      const rows = db.rows.filter(
        (r) => r.agencyId === session.agencyId && r.userId === m.userId,
      );
      const signed = rows.filter((r) => r.signedAt);
      const packetById = new Map(db.packets.map((p) => [p.id, p]));
      const addDays = (iso: string, days: number) => {
        const d = new Date(`${iso}T00:00:00Z`);
        d.setUTCDate(d.getUTCDate() + days);
        return d.toISOString().slice(0, 10);
      };
      const onTime = signed.filter((r) => {
        const p = packetById.get(r.packetId);
        if (!p || !r.signedAt) return false;
        const dueDate = p.endsOn ?? addDays(p.startsOn, 14);
        return agencyDay(r.signedAt) <= dueDate;
      }).length;
      const result = scoreDspWeek({
        trainingShare,
        credentialsShare,
        documentationTimelinessShare: signed.length > 0 ? onTime / signed.length : 0.5,
        reliabilityShare: rows.length > 0 ? signed.length / rows.length : 0.5,
        hmReviewAverage: rollingAverage(hmReviewAvg.get(m.userId) ?? []),
      });
      return { id: m.userId, fullName: this.recognitionName(m.userId), score: result.score, breakdown: { ...result.breakdown } };
    });

    // --- Decide (idempotent) ---------------------------------------------------
    const decided = (category: "hm_of_the_week" | "dsp_of_the_week") =>
      db.recognitionWinners.some(
        (w) =>
          w.agencyId === session.agencyId &&
          w.weekStart === weekStart &&
          w.category === category,
      );
    const now = new Date().toISOString();
    const weekLabel = weekRangeLabel(weekStart);
    const hmWasDecided = decided("hm_of_the_week");
    const dspWasDecided = decided("dsp_of_the_week");
    const outcomes: import("../recognition/recognition").WeeklyRecognitionResult = {
      weekStart,
      hmWinner: null,
      dspWinner: null,
      alreadyDecided: hmWasDecided && dspWasDecided,
    };
    const announce = (
      category: "hm_of_the_week" | "dsp_of_the_week",
      winner: Candidate | null,
    ) => {
      if (!winner || decided(category)) return;
      db.recognitionWinners.push({
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        weekStart,
        category,
        winnerId: winner.id,
        highlights: buildHighlights(category, winner.breakdown),
        decidedAt: now,
      });
      const winnerName = this.recognitionName(winner.id);
      const isHm = category === "hm_of_the_week";
      const selfPayload = isHm
        ? hmWinnerSelfPayload({
            agencyId: session.agencyId,
            winnerUserId: winner.id,
            winnerName,
            weekStart,
            weekLabel,
          })
        : dspWinnerSelfPayload({
            agencyId: session.agencyId,
            winnerUserId: winner.id,
            winnerName,
            weekStart,
            weekLabel,
          });
      this.pushRecognitionNotification({
        agencyId: selfPayload.agencyId,
        userId: selfPayload.userId ?? null,
        roleKey: selfPayload.roleKey ?? null,
        type: selfPayload.type,
        title: selfPayload.title,
        body: selfPayload.body,
        deepLink: selfPayload.deepLink,
        entityType: selfPayload.entityType ?? null,
        entityId: selfPayload.entityId ?? null,
        dedupeKey: selfPayload.dedupeKey ?? `${selfPayload.type}:${weekStart}:${winner.id}`,
      });
      for (const roleKey of ["administrator", isHm ? "dsp" : "house_manager"]) {
        const broadcast = isHm
          ? hmWinnerBroadcastPayload({
              agencyId: session.agencyId,
              roleKey,
              winnerName,
              weekStart,
              weekLabel,
            })
          : dspWinnerBroadcastPayload({
              agencyId: session.agencyId,
              roleKey,
              winnerName,
              weekStart,
              weekLabel,
            });
        this.pushRecognitionNotification({
          agencyId: broadcast.agencyId,
          userId: broadcast.userId ?? null,
          roleKey: broadcast.roleKey ?? null,
          type: broadcast.type,
          title: broadcast.title,
          body: broadcast.body,
          deepLink: broadcast.deepLink,
          entityType: broadcast.entityType ?? null,
          entityId: broadcast.entityId ?? null,
          dedupeKey:
            broadcast.dedupeKey ?? `${broadcast.type}:${weekStart}:${roleKey}`,
        });
      }
    };
    const hmBest = hmWasDecided ? null : pickWinner(hmCandidates);
    const dspBest = dspWasDecided ? null : pickWinner(dspCandidates);
    announce("hm_of_the_week", hmBest);
    announce("dsp_of_the_week", dspBest);
    // Idempotent reruns report the already-decided winners (matching the
    // select-weekly-winners edge function's already_decided response shape).
    const existingWinner = (
      category: "hm_of_the_week" | "dsp_of_the_week",
    ): { id: string; fullName: string } | null => {
      const row = db.recognitionWinners.find(
        (w) =>
          w.agencyId === session.agencyId &&
          w.weekStart === weekStart &&
          w.category === category,
      );
      return row
        ? { id: row.winnerId, fullName: this.recognitionName(row.winnerId) }
        : null;
    };
    if (hmBest) {
      outcomes.hmWinner = { id: hmBest.id, fullName: hmBest.fullName };
    } else if (hmWasDecided) {
      outcomes.hmWinner = existingWinner("hm_of_the_week");
    }
    if (dspBest) {
      outcomes.dspWinner = { id: dspBest.id, fullName: dspBest.fullName };
    } else if (dspWasDecided) {
      outcomes.dspWinner = existingWinner("dsp_of_the_week");
    }
    await persistMeta(this.store);
    return outcomes;
  }

  /* ------------------------------------------------------------------ */
  /* Delegation template workflow (local)                                 */
  /* ------------------------------------------------------------------ */

  /**
   * Staff members whose membership pins them to this site (excludes
   * agency/program-scoped users like the administrator).
   */
  private delegationStaffAtSite(agencyId: string, siteId: string): string[] {
    const today = centralTodayIso();
    const ids = new Set<string>();
    for (const m of this.store.db.memberships) {
      if (m.agencyId !== agencyId) continue;
      if (m.expiresOn && m.expiresOn < today) continue;
      if (m.siteId !== siteId) continue;
      ids.add(m.userId);
    }
    return [...ids];
  }

  /**
   * Users holding a permission at this site — site memberships plus
   * agency/program-scoped users (their scope covers the site).
   */
  private delegationHoldersAtSite(
    agencyId: string,
    siteId: string,
    key: PermissionKey,
  ): string[] {
    const today = centralTodayIso();
    const ids = new Set<string>();
    for (const m of this.store.db.memberships) {
      if (m.agencyId !== agencyId) continue;
      if (m.expiresOn && m.expiresOn < today) continue;
      if (m.siteId !== null && m.siteId !== siteId) continue;
      const permissions = permissionsFor(
        this.store,
        agencyId,
        m.roleKey ?? m.role,
      );
      if (permissions[key]) ids.add(m.userId);
    }
    return [...ids];
  }

  /** Copy of pushRecognitionNotification's dedupe pattern; true when queued. */
  private queueDelegationNotification(input: {
    agencyId: string;
    userId?: string | null;
    roleKey?: string | null;
    type: string;
    title: string;
    body: string;
    deepLink: string;
    entityType?: string | null;
    entityId?: string | null;
    dedupeKey?: string | null;
  }): boolean {
    const db = this.store.db;
    const dedupeKey = input.dedupeKey ?? crypto.randomUUID();
    // Idempotent: the same event never queues twice.
    if (db.notifications.some((n) => n.dedupeKey === dedupeKey)) {
      return false;
    }
    db.notifications.push({
      id: crypto.randomUUID(),
      agencyId: input.agencyId,
      userId: input.userId ?? null,
      roleKey: input.roleKey ?? null,
      type: input.type,
      title: input.title,
      body: input.body,
      deepLink: input.deepLink,
      entityType: input.entityType ?? null,
      entityId: input.entityId ?? null,
      dedupeKey,
      createdAt: new Date().toISOString(),
      readAt: null,
    });
    return true;
  }

  private delegationMaterialFor(
    assignmentId: string,
    session: SessionUser,
  ): {
    assignment: IndividualDelegationAssignment;
    material: DelegationTrainingMaterial;
  } {
    ensureDelegationCollections(this.store);
    const db = this.store.db;
    const assignment = db.individualDelegationAssignments.find(
      (a) => a.id === assignmentId && a.agencyId === session.agencyId,
    );
    if (!assignment) throw new Error("Delegation assignment not found.");
    assertDelegationSite(session, assignment.siteId);
    accessibleIndividual(this.store, session, assignment.individualId);
    const material = db.delegationTrainingMaterials.find(
      (m) => m.assignmentId === assignment.id,
    );
    if (!material) throw new Error("Training material not found.");
    return { assignment, material };
  }

  async listDelegationTemplates(): Promise<DelegationTemplate[]> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.templates.view");
    ensureDelegationCollections(this.store);
    return this.store.db.delegationTemplates.filter(
      (t) =>
        t.active && (t.agencyId === null || t.agencyId === session.agencyId),
    );
  }

  async createDelegationTemplate(input: {
    name: string;
    category: DelegationTemplateCategory;
    sections: TemplateSections;
    individualizationNote: string;
  }): Promise<DelegationTemplate> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.templates.manage");
    ensureDelegationCollections(this.store);
    const template: DelegationTemplate = {
      id: `tpl-${crypto.randomUUID()}`,
      agencyId: session.agencyId,
      name: input.name,
      category: input.category,
      sections: {
        purpose: input.sections.purpose,
        steps: [...input.sections.steps],
        safetyWarnings: [...input.sections.safetyWarnings],
        documentation: [...input.sections.documentation],
      },
      individualizationNote: input.individualizationNote,
      active: true,
    };
    this.store.db.delegationTemplates.push(template);
    await persistMeta(this.store);
    return template;
  }

  async updateDelegationTemplate(
    id: string,
    patch: {
      name?: string;
      category?: DelegationTemplateCategory;
      active?: boolean;
    },
  ): Promise<DelegationTemplate> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.templates.manage");
    ensureDelegationCollections(this.store);
    const template = this.store.db.delegationTemplates.find(
      (t) => t.id === id && (t.agencyId === null || t.agencyId === session.agencyId),
    );
    if (!template) throw new Error("Delegation template not found.");
    if (patch.name !== undefined) template.name = patch.name;
    if (patch.category !== undefined) template.category = patch.category;
    if (patch.active !== undefined) template.active = patch.active;
    await persistMeta(this.store);
    return template;
  }

  async activateDelegationTemplate(
    templateId: string,
    siteId: string,
  ): Promise<SiteDelegationActivation> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.activate");
    ensureDelegationCollections(this.store);
    const db = this.store.db;
    const template = db.delegationTemplates.find(
      (t) =>
        t.id === templateId &&
        (t.agencyId === null || t.agencyId === session.agencyId),
    );
    if (!template) throw new Error("Delegation template not found.");
    const site = db.sites.find(
      (s) => s.id === siteId && s.agencyId === session.agencyId,
    );
    if (!site) throw new Error("Site not found.");
    assertDelegationSite(session, siteId);
    const activation: SiteDelegationActivation = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      templateId: template.id,
      templateName: template.name,
      templateCategory: template.category,
      siteId: site.id,
      siteName: site.name,
      status: "active",
      activatedAt: new Date().toISOString(),
      activatedBy: session.userId,
    };
    db.siteDelegationActivations.push(activation);
    await persistMeta(this.store);
    return activation;
  }

  async deactivateDelegationActivation(
    id: string,
  ): Promise<SiteDelegationActivation> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.activate");
    ensureDelegationCollections(this.store);
    const activation = this.store.db.siteDelegationActivations.find(
      (a) => a.id === id && a.agencyId === session.agencyId,
    );
    if (!activation) throw new Error("Delegation activation not found.");
    assertDelegationSite(session, activation.siteId);
    activation.status = "deactivated";
    await persistMeta(this.store);
    return activation;
  }

  async listSiteDelegationActivations(filter?: {
    siteId?: string;
  }): Promise<SiteDelegationActivation[]> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.templates.view");
    ensureDelegationCollections(this.store);
    const scope = delegationSiteScope(session);
    return this.store.db.siteDelegationActivations.filter((a) => {
      if (a.agencyId !== session.agencyId) return false;
      if (filter?.siteId && a.siteId !== filter.siteId) return false;
      if (scope !== null && !scope.includes(a.siteId)) return false;
      return true;
    });
  }

  async assignDelegationToIndividual(
    activationId: string,
    individualId: string,
  ): Promise<IndividualDelegationAssignment> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.assign");
    ensureDelegationCollections(this.store);
    const db = this.store.db;
    const activation = db.siteDelegationActivations.find(
      (a) => a.id === activationId && a.agencyId === session.agencyId,
    );
    if (!activation) throw new Error("Delegation activation not found.");
    assertDelegationSite(session, activation.siteId);
    if (activation.status !== "active") {
      throw new Error("That template activation is no longer active.");
    }
    const individual = db.individuals.find(
      (p) => p.id === individualId && p.agencyId === session.agencyId,
    );
    if (!individual) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, individual.id);
    if (individual.siteId !== activation.siteId) {
      throw new Error(
        "That individual does not belong to the activation's site.",
      );
    }
    const template = db.delegationTemplates.find(
      (t) => t.id === activation.templateId,
    );
    if (!template) throw new Error("Delegation template not found.");
    const now = new Date().toISOString();
    const assignment: IndividualDelegationAssignment = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      activationId: activation.id,
      templateId: template.id,
      templateName: template.name,
      individualId: individual.id,
      individualName: individual.fullName,
      siteId: activation.siteId,
      siteName: activation.siteName,
      status: "assigned",
      assignedAt: now,
      assignedBy: session.userId,
    };
    db.individualDelegationAssignments.push(assignment);
    db.delegationTrainingMaterials.push({
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      assignmentId: assignment.id,
      status: "draft",
      draftContent: instantiateDraft(template, assignment),
      publishedContent: null,
      submittedAt: null,
      approvedAt: null,
      approvedBy: null,
    });
    // Notify reviewers at the site — not all staff.
    for (const userId of this.delegationHoldersAtSite(
      session.agencyId,
      assignment.siteId,
      "delegation.training.review",
    )) {
      this.queueDelegationNotification(
        delegationReviewReadyPayload({
          agencyId: session.agencyId,
          userId,
          assignmentId: assignment.id,
          templateName: template.name,
          individualName: individual.fullName,
        }),
      );
    }
    await persistMeta(this.store);
    return assignment;
  }

  async endDelegationAssignment(
    id: string,
  ): Promise<IndividualDelegationAssignment> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.assign");
    ensureDelegationCollections(this.store);
    const assignment = this.store.db.individualDelegationAssignments.find(
      (a) => a.id === id && a.agencyId === session.agencyId,
    );
    if (!assignment) throw new Error("Delegation assignment not found.");
    assertDelegationSite(session, assignment.siteId);
    assignment.status = "ended";
    await persistMeta(this.store);
    return assignment;
  }

  async listDelegationAssignments(filter?: {
    siteId?: string;
  }): Promise<IndividualDelegationAssignment[]> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.templates.view");
    ensureDelegationCollections(this.store);
    const scope = delegationSiteScope(session);
    return this.store.db.individualDelegationAssignments.filter((a) => {
      if (a.agencyId !== session.agencyId) return false;
      if (filter?.siteId && a.siteId !== filter.siteId) return false;
      if (scope !== null && !scope.includes(a.siteId)) return false;
      const person = this.store.db.individuals.find(p => p.id === a.individualId);
      return !!person && canReadIndividual(session, person, this.store.db.assignments, this.store.db.individuals);
    });
  }

  async getDelegationTrainingMaterial(
    assignmentId: string,
  ): Promise<DelegationTrainingMaterial | null> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.templates.view");
    const { material } = this.delegationMaterialFor(assignmentId, session);
    const canReview =
      hasPermission(session, "delegation.training.review") ||
      hasPermission(session, "delegation.training.approve");
    return visibleMaterialForStaff(material, canReview) === null
      ? null
      : material;
  }

  async updateDelegationTrainingDraft(
    assignmentId: string,
    draft: TrainingMaterialContent,
  ): Promise<DelegationTrainingMaterial> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.training.review");
    const { material } = this.delegationMaterialFor(assignmentId, session);
    if (material.status !== "draft" && material.status !== "in_review") {
      throw new Error("Only a draft or in-review material can be edited.");
    }
    material.draftContent = { ...draft, generatedMark: DIGITAL_RECORD_MARK };
    await persistMeta(this.store);
    return material;
  }

  async submitDelegationForReview(
    assignmentId: string,
  ): Promise<DelegationTrainingMaterial> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.training.review");
    const { material } = this.delegationMaterialFor(assignmentId, session);
    if (material.status !== "draft" && material.status !== "in_review") {
      throw new Error("Only a draft or in-review material can be submitted.");
    }
    material.status = "in_review";
    material.submittedAt = new Date().toISOString();
    await persistMeta(this.store);
    return material;
  }

  async approveDelegationTrainingMaterial(
    assignmentId: string,
    content: TrainingMaterialContent,
  ): Promise<DelegationTrainingMaterial> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.training.approve");
    const { assignment, material } = this.delegationMaterialFor(
      assignmentId,
      session,
    );
    if (material.status !== "draft" && material.status !== "in_review") {
      throw new Error("Only a draft or in-review material can be approved.");
    }
    const now = new Date().toISOString();
    material.publishedContent = {
      ...content,
      generatedMark: DIGITAL_RECORD_MARK,
    };
    material.status = "published";
    material.approvedAt = now;
    material.approvedBy = session.userId;
    // Notify every staff member at the site, exactly once each.
    for (const staffId of this.delegationStaffAtSite(
      session.agencyId,
      assignment.siteId,
    )) {
      this.queueDelegationNotification(
        delegationPublishedPayload({
          agencyId: session.agencyId,
          userId: staffId,
          assignmentId: assignment.id,
          templateName: assignment.templateName,
          individualName: assignment.individualName,
        }),
      );
    }
    log(
      this.store,
      session,
      "delegation.published",
      `${session.fullName} published ${assignment.templateName} for ${assignment.individualName} at ${assignment.siteName}.`,
      "delegation_assignment",
      assignment.id,
    );
    await persistMeta(this.store);
    return material;
  }

  async openDelegationMaterial(
    assignmentId: string,
  ): Promise<DelegationAcknowledgment> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.acknowledge");
    const { assignment, material } = this.delegationMaterialFor(
      assignmentId,
      session,
    );
    if (material.status !== "published") {
      throw new Error("The training material is not published yet.");
    }
    const db = this.store.db;
    let row = db.delegationAcknowledgments.find(
      (r) => r.assignmentId === assignment.id && r.staffId === session.userId,
    );
    if (!row) {
      row = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        assignmentId: assignment.id,
        staffId: session.userId,
        staffName: session.fullName,
        openedAt: null,
        signedAt: null,
        signatureName: null,
        signatureMark: null,
      };
      db.delegationAcknowledgments.push(row);
    }
    if (!row.openedAt) row.openedAt = new Date().toISOString();
    await persistMeta(this.store);
    return row;
  }

  async getMyDelegationAck(
    assignmentId: string,
  ): Promise<DelegationAcknowledgment | null> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.acknowledge");
    const { assignment } = this.delegationMaterialFor(assignmentId, session);
    return (
      this.store.db.delegationAcknowledgments.find(
        (r) => r.assignmentId === assignment.id && r.staffId === session.userId,
      ) ?? null
    );
  }

  async signDelegationAcknowledgment(
    assignmentId: string,
    signatureName: string,
    signatureMark: string,
  ): Promise<DelegationAcknowledgment> {
    const session = assertSession(this.store);
    assertCan(session, "delegation.acknowledge");
    const { assignment, material } = this.delegationMaterialFor(
      assignmentId,
      session,
    );
    if (material.status !== "published") {
      throw new Error("The training material is not published yet.");
    }
    // Own row only: staffId is always the session user — there is no way to
    // sign for someone else.
    const row = this.store.db.delegationAcknowledgments.find(
      (r) => r.assignmentId === assignment.id && r.staffId === session.userId,
    );
    if (!row || !row.openedAt) {
      throw new Error("Open the training material before signing.");
    }
    if (row.signedAt) {
      throw new Error("You have already signed this acknowledgment.");
    }
    row.signedAt = new Date().toISOString();
    row.signatureName = signatureName;
    row.signatureMark = signatureMark;
    log(
      this.store,
      session,
      "delegation.signed",
      `${session.fullName} signed the ${assignment.templateName} delegation for ${assignment.individualName}.`,
      "delegation_acknowledgment",
      row.id,
    );
    await persistMeta(this.store);
    return row;
  }

  async listDelegationAckStatus(
    assignmentId: string,
  ): Promise<DelegationAckStatusRow[]> {
    const session = assertSession(this.store);
    ensureDelegationCollections(this.store);
    const db = this.store.db;
    const assignment = db.individualDelegationAssignments.find(
      (a) => a.id === assignmentId && a.agencyId === session.agencyId,
    );
    if (!assignment) throw new Error("Delegation assignment not found.");
    const mayView =
      hasPermission(session, "delegation.training.review") ||
      hasPermission(session, "delegation.training.approve") ||
      hasPermission(session, "delegation.activate") ||
      (session.roleKey === "house_manager" &&
        session.siteId !== null &&
        session.siteId === assignment.siteId);
    if (!mayView) {
      throw new Error("You do not have permission to do that.");
    }
    accessibleIndividual(this.store, session, assignment.individualId);
    const material = db.delegationTrainingMaterials.find(
      (m) => m.assignmentId === assignment.id,
    );
    const ackByStaff = new Map(
      db.delegationAcknowledgments
        .filter((r) => r.assignmentId === assignment.id)
        .map((r) => [r.staffId, r]),
    );
    return this.delegationStaffAtSite(session.agencyId, assignment.siteId).map(
      (staffId) => {
        const ack = ackByStaff.get(staffId);
        return {
          staffId,
          staffName:
            db.profiles.find((p) => p.id === staffId)?.fullName ?? "Unknown",
          openedAt: ack?.openedAt ?? null,
          signedAt: ack?.signedAt ?? null,
          overdue: isAcknowledgmentOverdue(
            ack?.signedAt ?? null,
            material?.approvedAt ?? null,
          ),
        };
      },
    );
  }

  async sweepDelegationAckOverdue(): Promise<number> {
    const session = assertSession(this.store);
    if (
      !hasPermission(session, "delegation.training.review") &&
      !hasPermission(session, "delegation.activate")
    ) {
      throw new Error("You do not have permission to do that.");
    }
    ensureDelegationCollections(this.store);
    const db = this.store.db;
    const nowMs = Date.now();
    let inserted = 0;
    for (const material of db.delegationTrainingMaterials) {
      if (material.agencyId !== session.agencyId) continue;
      if (material.status !== "published" || !material.approvedAt) continue;
      if (!isAcknowledgmentOverdue(null, material.approvedAt, nowMs)) continue;
      const assignment = db.individualDelegationAssignments.find(
        (a) => a.id === material.assignmentId,
      );
      if (!assignment || assignment.status !== "assigned") continue;
      const dueAt = Date.parse(acknowledgmentDueAt(material.approvedAt));
      const daysOverdue = Math.max(
        0,
        Math.floor((nowMs - dueAt) / 86_400_000),
      );
      const ackByStaff = new Map(
        db.delegationAcknowledgments
          .filter((r) => r.assignmentId === assignment.id)
          .map((r) => [r.staffId, r]),
      );
      // Unsigned staff plus site managers; the per-(assignment, user) dedupe
      // key collapses overlap to a single notification per person.
      const targets = new Set<string>();
      for (const staffId of this.delegationStaffAtSite(
        session.agencyId,
        assignment.siteId,
      )) {
        if (ackByStaff.get(staffId)?.signedAt) continue; // signed staff skip
        targets.add(staffId);
      }
      for (const managerId of this.delegationHoldersAtSite(
        session.agencyId,
        assignment.siteId,
        "delegation.activate",
      )) {
        targets.add(managerId);
      }
      for (const userId of targets) {
        if (
          this.queueDelegationNotification(
            delegationAckOverduePayload({
              agencyId: session.agencyId,
              userId,
              assignmentId: assignment.id,
              templateName: assignment.templateName,
              individualName: assignment.individualName,
              daysOverdue,
            }),
          )
        ) {
          inserted += 1;
        }
      }
    }
    await persistMeta(this.store);
    return inserted;
  }

  // ================= QA audits (local) =================

  private qaSiteScope(session: SessionUser): string[] | null {
    return isAgencyWideViewer(session) ? null : session.siteId ? [session.siteId] : [];
  }

  private assertQaSite(session: SessionUser, siteId: string): void {
    this.siteOrThrow(session, siteId);
    const scope = this.qaSiteScope(session);
    if (scope !== null && !scope.includes(siteId)) {
      throw new Error("You do not have permission to do that.");
    }
  }

  private getQaAuditOrThrow(
    session: SessionUser,
    auditId: string,
  ): StoredQaAudit {
    ensureQaCollections(this.store);
    const audit = this.store.db.qaAudits.find(
      (a) => a.id === auditId && a.agencyId === session.agencyId,
    );
    if (!audit) throw new Error("QA audit not found.");
    this.assertQaSite(session, audit.siteId);
    return audit;
  }

  /** Proof context for the five approved auto-verification mappings. */
  private qaAutoContext(
    session: SessionUser,
    siteId: string,
    year: number,
    quarter: number,
  ): QaAutoVerifyContext {
    const db = this.store.db;
    const agencyId = session.agencyId;
    const months = qaQuarterMonths(year, quarter);
    return {
      siteId,
      months,
      auditYear: year,
      drills: db.emergencyDrills
        .filter(
          (d) =>
            d.agencyId === agencyId &&
            d.siteId === siteId &&
            months.includes(d.monthKey),
        )
        .map((d) => ({ ...d })),
      trips: db.mileageTrips
        .filter(
          (t) =>
            t.agencyId === agencyId &&
            t.siteId === siteId &&
            months.includes(t.tripDate.slice(0, 7)),
        )
        .map((t) => ({ siteId: t.siteId, date: t.tripDate })),
      packets: db.packets
        .filter(
          (p) =>
            p.agencyId === agencyId && p.startsOn.slice(0, 4) === String(year),
        )
        .map((p) => ({
          individualId: p.individualId,
          startsOn: p.startsOn,
          rows: db.rows
            .filter((r) => r.packetId === p.id)
            .map((r) => ({ staffName: r.staffName, signedAt: r.signedAt })),
        })),
      assignments: db.individualDelegationAssignments
        .filter((a) => a.agencyId === agencyId && a.status === "assigned")
        .map((a) => ({
          individualId: a.individualId,
          status: a.status,
          acks: db.delegationAcknowledgments
            .filter((k) => k.assignmentId === a.id)
            .map((k) => ({ signedAt: k.signedAt })),
        })),
      safetyReports: db.homeSafetyReports
        .filter(
          (r) =>
            r.agencyId === agencyId &&
            r.siteId === siteId &&
            months.includes(r.monthKey),
        )
        .map((r) => ({
          siteId: r.siteId,
          monthKey: r.monthKey,
          lines: r.lines.map((l) => ({ dateChecked: l.dateChecked })),
        })),
    };
  }

  async createQaAudit(
    siteId: string,
    year: number,
    quarter: number,
  ): Promise<QaAudit> {
    const session = assertSession(this.store);
    // Starting a review is a program-management act (qa.schedule);
    // scoring/finalizing stay on qa.audit. See HostedApi.createQaAudit.
    assertCan(session, "qa.schedule");
    this.assertQaSite(session, siteId);
    if (!Number.isInteger(year) || !Number.isInteger(quarter) || quarter < 1 || quarter > 4) {
      throw new Error("That quarter is not valid.");
    }
    const q = quarter as 1 | 2 | 3 | 4;
    ensureQaCollections(this.store);
    const db = this.store.db;
    const existing = db.qaAudits.find(
      (a) =>
        a.agencyId === session.agencyId &&
        a.siteId === siteId &&
        a.year === year &&
        a.quarter === q,
    );
    if (existing) return existing;
    const individuals = db.individuals
      .filter((p) => p.agencyId === session.agencyId && p.siteId === siteId)
      .map((p) => ({ id: p.id, fullName: p.fullName }));
    const ctx = this.qaAutoContext(session, siteId, year, quarter);
    const items = expandAndVerifyQaItems(individuals, ctx);
    const now = new Date().toISOString();
    const audit: StoredQaAudit = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId,
      year,
      quarter: q,
      status: "in_progress",
      auditorId: session.userId,
      auditorName: session.fullName,
      auditorSignatureName: null,
      auditorSignatureMark: null,
      signedAt: null,
      score: null,
      createdAt: now,
      updatedAt: now,
    };
    db.qaAudits.push(audit);
    for (const item of items) {
      db.qaAuditItems.push({
        ...item,
        id: crypto.randomUUID(),
        auditId: audit.id,
        agencyId: session.agencyId,
      });
    }
    await persistMeta(this.store);
    return audit;
  }

  async listQaAudits(filter?: {
    siteId?: string;
    year?: number;
    quarter?: number;
  }): Promise<QaAudit[]> {
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    ensureQaCollections(this.store);
    const scope = this.qaSiteScope(session);
    return this.store.db.qaAudits
      .filter((a) => {
        if (a.agencyId !== session.agencyId) return false;
        if (filter?.siteId && a.siteId !== filter.siteId) return false;
        if (filter?.year && a.year !== filter.year) return false;
        if (filter?.quarter && a.quarter !== filter.quarter) return false;
        if (scope !== null && !scope.includes(a.siteId)) return false;
        return true;
      })
      .sort((a, b) => b.year - a.year || b.quarter - a.quarter);
  }

  async getQaAudit(id: string): Promise<QaAudit | null> {
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    ensureQaCollections(this.store);
    const audit = this.store.db.qaAudits.find(
      (a) => a.id === id && a.agencyId === session.agencyId,
    );
    if (!audit) return null;
    this.assertQaSite(session, audit.siteId);
    return audit;
  }

  async getQaAuditItems(auditId: string): Promise<QaAuditItemState[]> {
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    const audit = this.getQaAuditOrThrow(session, auditId);
    void audit;
    return this.store.db.qaAuditItems
      .filter((i) => i.auditId === auditId && i.agencyId === session.agencyId)
      .map((i) => ({ ...i }));
  }

  private qaItemOrThrow(
    session: SessionUser,
    auditId: string,
    itemKey: string,
  ): StoredQaAuditItem {
    this.getQaAuditOrThrow(session, auditId);
    const item = this.store.db.qaAuditItems.find(
      (i) =>
        i.auditId === auditId &&
        i.key === itemKey &&
        i.agencyId === session.agencyId,
    );
    if (!item) throw new Error("QA audit item not found.");
    return item;
  }

  async scoreQaItem(
    auditId: string,
    itemKey: string,
    result: "yes" | "no" | "na" | "skipped",
    comment: string,
  ): Promise<QaAuditItemState> {
    const session = assertSession(this.store);
    assertCan(session, "qa.audit");
    const audit = this.getQaAuditOrThrow(session, auditId);
    if (audit.status === "finalized") {
      throw new Error("That audit is finalized — it can no longer be scored.");
    }
    const item = this.qaItemOrThrow(session, auditId, itemKey);
    if (result === "no") recheckQaItemForScoring(item, this.qaAutoContext(session, audit.siteId, audit.year, audit.quarter));
    const updated = scoreQaItemState(
      item,
      result,
      comment,
      session.userId,
      session.fullName || "Auditor",
    );
    Object.assign(this.qaItemOrThrow(session, auditId, itemKey), updated);
    audit.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
    return { ...updated };
  }

  async finalizeQaAudit(
    auditId: string,
    signature: { name: string; mark: string },
  ): Promise<QaAudit> {
    const session = assertSession(this.store);
    assertCan(session, "qa.audit");
    const audit = this.getQaAuditOrThrow(session, auditId);
    if (audit.status === "finalized") {
      throw new Error("That audit is already finalized.");
    }
    const items = this.store.db.qaAuditItems.filter(
      (i) => i.auditId === auditId && i.agencyId === session.agencyId,
    );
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
    audit.status = "finalized";
    audit.auditorSignatureName = session.fullName;
    audit.auditorSignatureMark = signature.mark.trim();
    audit.signedAt = now;
    audit.score = scoreQaAudit(items);
    audit.updatedAt = now;
    // Roll the site's schedule forward one quarter so the next audit is due
    // on time (system action — no extra permission needed to finalize).
    const schedule = this.store.db.qaSchedules.find(
      (s) => s.agencyId === session.agencyId && s.siteId === audit.siteId && s.active,
    );
    if (schedule) {
      schedule.nextDue = nextQaDueDate(schedule.nextDue);
      schedule.updatedAt = now;
    }
    await persistMeta(this.store);
    return audit;
  }

  async raiseQaDispute(
    auditId: string,
    itemKey: string,
    note: string,
    photos: QaPhotoInput[],
  ): Promise<QaAuditItemState> {
    const session = assertSession(this.store);
    assertCan(session, "qa.dispute");
    const audit = this.getQaAuditOrThrow(session, auditId);
    const updated = raiseQaDisputeState(
      this.qaItemOrThrow(session, auditId, itemKey),
      note,
      photos,
      session.userId,
      session.fullName || "Staff",
    );
    Object.assign(this.qaItemOrThrow(session, auditId, itemKey), updated);
    audit.updatedAt = new Date().toISOString();
    // Notify auditors at the agency that a dispute needs review.
    this.queueDelegationNotification({
      agencyId: session.agencyId,
      roleKey: "auditor",
      type: "qa.dispute_raised",
      title: "QA finding disputed",
      body: `${updated.individualName ? `${updated.individualName} — ` : ""}${this.qaItemLabel(updated.itemId)} was disputed with supporting evidence (${qaEvidenceCountText(photos)}).`,
      deepLink: `/qa-audits/${auditId}`,
      entityType: "qa_audit",
      entityId: auditId,
      dedupeKey: `qa-dispute-${auditId}-${itemKey}-${updated.disputeRaisedAt}`,
    });
    await persistMeta(this.store);
    return { ...updated };
  }

  private qaItemLabel(itemId: string): string {
    return QA_ITEM_MAP[itemId]?.text ?? itemId;
  }

  async resolveQaDispute(
    auditId: string,
    itemKey: string,
    approved: boolean,
    reason: string,
  ): Promise<QaAuditItemState> {
    const session = assertSession(this.store);
    assertCan(session, "qa.audit");
    const audit = this.getQaAuditOrThrow(session, auditId);
    const updated = resolveQaDisputeState(
      this.qaItemOrThrow(session, auditId, itemKey),
      approved,
      reason,
      session.userId,
      session.fullName || "Auditor",
    );
    Object.assign(this.qaItemOrThrow(session, auditId, itemKey), updated);
    // Keep the finalized score snapshot honest when a dispute changes it.
    if (audit.status === "finalized") {
      const items = this.store.db.qaAuditItems.filter(
        (i) => i.auditId === auditId && i.agencyId === session.agencyId,
      );
      audit.score = scoreQaAudit(items);
    }
    audit.updatedAt = new Date().toISOString();
    if (updated.disputeRaisedBy) this.queueDelegationNotification({
      agencyId: session.agencyId, userId: updated.disputeRaisedBy,
      type: "qa.dispute_resolved", title: "QA dispute resolved",
      body: `${this.qaItemLabel(updated.itemId)}: ${approved ? "dispute accepted" : "dispute rejected"}. ${reason}`,
      deepLink: `/qa-audits/${auditId}`, entityType: "qa_audit", entityId: auditId,
      dedupeKey: `qa.dispute_resolved:${auditId}:${itemKey}:${audit.updatedAt}`,
    });
    await persistMeta(this.store);
    return { ...updated };
  }

  async listQaSchedules(filter?: { siteId?: string }): Promise<QaAuditSchedule[]> {
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    ensureQaCollections(this.store);
    const scope = this.qaSiteScope(session);
    return this.store.db.qaSchedules
      .filter((s) => {
        if (s.agencyId !== session.agencyId) return false;
        if (filter?.siteId && s.siteId !== filter.siteId) return false;
        if (scope !== null && !scope.includes(s.siteId)) return false;
        return true;
      })
      .sort((a, b) => a.nextDue.localeCompare(b.nextDue));
  }

  async upsertQaSchedule(input: {
    siteId: string;
    nextDue: string;
    assignedAuditorId?: string | null;
    assignedAuditorName?: string | null;
  }): Promise<QaAuditSchedule> {
    const session = assertSession(this.store);
    assertCan(session, "qa.schedule");
    this.assertQaSite(session, input.siteId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.nextDue)) {
      throw new Error("The due date must be a calendar date.");
    }
    ensureQaCollections(this.store);
    const db = this.store.db;
    const now = new Date().toISOString();
    const existing = db.qaSchedules.find(
      (s) => s.agencyId === session.agencyId && s.siteId === input.siteId,
    );
    if (existing) {
      existing.nextDue = input.nextDue;
      existing.assignedAuditorId = input.assignedAuditorId ?? null;
      existing.assignedAuditorName = input.assignedAuditorName ?? null;
      existing.active = true;
      existing.updatedAt = now;
      await persistMeta(this.store);
      return existing;
    }
    const schedule: StoredQaAuditSchedule = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      siteId: input.siteId,
      nextDue: input.nextDue,
      assignedAuditorId: input.assignedAuditorId ?? null,
      assignedAuditorName: input.assignedAuditorName ?? null,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
    db.qaSchedules.push(schedule);
    await persistMeta(this.store);
    return schedule;
  }

  /**
   * Queue due/overdue reminders for active QA schedules. Idempotent per
   * schedule per day — safe to run on login and on a daily sweep.
   */
  async sweepQaScheduleReminders(today = centralTodayIso()): Promise<number> {
    const session = assertSession(this.store);
    assertCan(session, "qa.schedule");
    ensureQaCollections(this.store);
    let queued = 0;
    for (const schedule of this.store.db.qaSchedules) {
      if (schedule.agencyId !== session.agencyId || !schedule.active) continue;
      const overdue = schedule.nextDue < today;
      const dueSoon =
        !overdue &&
        schedule.nextDue <=
          new Date(new Date(`${today}T00:00:00Z`).getTime() + 14 * 86400000)
            .toISOString()
            .slice(0, 10);
      if (!overdue && !dueSoon) continue;
      const siteName =
        this.store.db.sites.find((s) => s.id === schedule.siteId)?.name ??
        "a program site";
      const dedupeKey = `qa-schedule-${schedule.id}-${today}`;
      const ok = this.queueDelegationNotification({
        agencyId: session.agencyId,
        roleKey: "auditor",
        type: overdue ? "qa.schedule_overdue" : "qa.schedule_due",
        title: overdue ? "QA audit overdue" : "QA audit due soon",
        body: `${siteName} — quarterly QA audit ${overdue ? "was due" : "is due"} ${schedule.nextDue}.`,
        deepLink: `/qa-audits?siteId=${schedule.siteId}`,
        entityType: "qa_schedule",
        entityId: schedule.id,
        dedupeKey,
      });
      if (ok) queued += 1;
    }
    await persistMeta(this.store);
    return queued;
  }

  async getQaSiteRanking(): Promise<QaRankedSite[]> {
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    ensureQaCollections(this.store);
    const db = this.store.db;
    const scope = this.qaSiteScope(session);
    const sites = db.sites.filter((s) => {
      if (s.agencyId !== session.agencyId) return false;
      if (scope !== null && !scope.includes(s.id)) return false;
      return true;
    });
    const finalized = db.qaAudits.filter(
      (a) => a.agencyId === session.agencyId && a.status === "finalized",
    );
    const bySite = new Map<string, QaAudit[]>();
    for (const audit of finalized) {
      const list = bySite.get(audit.siteId) ?? [];
      list.push(audit);
      bySite.set(audit.siteId, list);
    }
    const inputs = sites.map((site) => {
      const audits = (bySite.get(site.id) ?? []).sort(
        (a, b) => b.year - a.year || b.quarter - a.quarter,
      );
      const latest = audits[0] ?? null;
      const previous = audits[1] ?? null;
      return {
        siteId: site.id,
        siteName: site.name,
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
    const session = assertSession(this.store);
    assertCan(session, "audit.read");
    this.assertQaSite(session, siteId);
    ensureQaCollections(this.store);
    return this.store.db.qaAudits
      .filter(
        (a) =>
          a.agencyId === session.agencyId &&
          a.siteId === siteId &&
          (includeOpen || a.status === "finalized"),
      )
      .sort((a, b) => b.year - a.year || b.quarter - a.quarter);
  }

  private assertExtractionAccess(session: SessionUser, extractionId: string): void {
    const extraction = this.store.db.documentExtractions.find(e => e.id === extractionId && e.agencyId === session.agencyId);
    const upload = extraction && this.store.db.documentUploads.find(u => u.id === extraction.uploadId && u.agencyId === session.agencyId);
    if (!upload) throw new Error("Upload not found.");
    accessibleIndividual(this.store, session, upload.individualId);
  }

  // ================= PCSP document-extraction pipeline (local demo) =================

  async registerDocumentUpload(input: {
    individualId: string;
    /** Optional — falls back to the individual's site when omitted. */
    siteId?: string;
    documentType: DocumentType;
    originalFilename: string;
    mimeType?: string;
    file?: Blob | null;
  }): Promise<DocumentUpload> {
    const session = assertSession(this.store);
    assertCan(session, "documents.upload");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    if (!DOCUMENT_TYPES.includes(input.documentType)) {
      throw new Error("Unknown document type.");
    }
    const individual = db.individuals.find(
      (p) => p.id === input.individualId && p.agencyId === session.agencyId,
    );
    if (!individual) throw new Error("Individual not found.");
    accessibleIndividual(this.store, session, individual.id);
    const site = input.siteId
      ? db.sites.find(
          (s) => s.id === input.siteId && s.agencyId === session.agencyId,
        )
      : db.sites.find(
          (s) => s.id === individual.siteId && s.agencyId === session.agencyId,
        );
    if (!site) throw new Error("Site not found.");
    if (site.id !== individual.siteId) throw new Error("The individual does not belong to this site.");
    if (!input.originalFilename.trim()) throw new Error("A filename is required.");
    const now = new Date().toISOString();
    const upload: DocumentUpload = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      individualId: individual.id,
      siteId: site.id,
      documentType: input.documentType,
      originalFilename: input.originalFilename.trim(),
      mimeType: input.mimeType ?? "application/pdf",
      storagePath: `${session.agencyId}/${site.id}/${crypto.randomUUID()}/${input.originalFilename.trim()}`,
      uploadedBy: session.userId,
      uploadedAt: now,
      status: "uploaded",
    };
    db.documentUploads.unshift(upload);
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: upload.id,
      actor: session.userId,
      action: "upload",
      detail: {
        document_type: upload.documentType,
        filename: upload.originalFilename,
      },
    });
    await persistMeta(this.store);
    return upload;
  }

  async listDocumentUploads(filter?: {
    individualId?: string;
    status?: DocumentStatus;
  }): Promise<DocumentUpload[]> {
    const session = assertSession(this.store);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const isReviewer = hasPermission(session, "documents.review");
    return db.documentUploads.filter((u) => {
      if (u.agencyId !== session.agencyId) return false;
      const person = db.individuals.find(p => p.id === u.individualId);
      if (!person || !canReadIndividual(session, person, db.assignments, db.individuals)) return false;
      if (filter?.individualId && u.individualId !== filter.individualId) return false;
      if (filter?.status && u.status !== filter.status) return false;
      if (isReviewer) return true;
      // Ordinary staff: only approved/activated results at their own sites —
      // never raw uploads or extractions.
      if (!hasPermission(session, "documents.view")) return false;
      if (u.status !== "approved" && u.status !== "activated") return false;
      const scope = delegationSiteScope(session);
      if (scope !== null && !scope.includes(u.siteId)) return false;
      return true;
    });
  }

  async getDocumentExtraction(uploadId: string): Promise<{
    extraction: LocalDocumentExtraction;
    items: TrackableItem[];
  } | null> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload) throw new Error("Upload not found.");
    accessibleIndividual(this.store, session, upload.individualId);
    const extraction = db.documentExtractions.find(
      (e) => e.uploadId === uploadId,
    );
    if (!extraction) return null;
    const items = db.documentTrackableItems.filter(
      (i) => i.extractionId === extraction.id,
    );
    return { extraction, items };
  }

  async simulatePcspExtraction(uploadId: string): Promise<{
    extraction: LocalDocumentExtraction;
    items: TrackableItem[];
  }> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload) throw new Error("Upload not found.");
    accessibleIndividual(this.store, session, upload.individualId);
    const existing = db.documentExtractions.find((e) => e.uploadId === uploadId);
    if (existing) {
      const items = db.documentTrackableItems.filter(
        (i) => i.extractionId === existing.id,
      );
      return { extraction: existing, items };
    }
    // LOCAL DEMO ONLY — clearly marked simulated; the hosted path calls Gemini.
    const individualName =
      db.individuals.find((p) => p.id === upload.individualId)?.fullName ??
      "Unknown";
    const fixture = simulatedPcspFixture(individualName);
    const validated = validateExtraction(upload.documentType, fixture);
    if (!validated.ok || !validated.value) {
      throw new Error(`Fixture failed validation: ${validated.errors.join("; ")}`);
    }
    const now = new Date().toISOString();
    const extraction: LocalDocumentExtraction = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      uploadId: upload.id,
      schemaVersion: 1,
      extractedData: validated.value,
      confidence: { overall: 0.8, simulated: true },
      model: "simulated-local-fixture",
      createdAt: now,
    };
    db.documentExtractions.push(extraction);
    const items = simulatedItemsFor(
      validated.value as PcspExtraction,
      extraction.id,
      session.agencyId,
    );
    for (const item of items) db.documentTrackableItems.push(item);
    upload.status = "extracted";
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: upload.id,
      actor: null,
      action: "extraction_complete",
      detail: {
        model: "simulated-local-fixture",
        item_count: items.length,
        schema_version: 1,
        simulated: true,
      },
    });
    // Reviewers at the site get a bell notification: nothing is tracked yet.
    for (const userId of this.delegationHoldersAtSite(
      session.agencyId,
      upload.siteId,
      "documents.review",
    )) {
      this.queueDelegationNotification({
        agencyId: session.agencyId,
        userId,
        type: "document.extraction_ready",
        title: "Extraction ready for review",
        body:
          `${upload.originalFilename} for ${individualName} finished extraction — ` +
          "review the proposed items before anything is tracked.",
        deepLink: `/documents/extractions/${upload.id}`,
        entityType: "document_upload",
        entityId: upload.id,
        dedupeKey: `document.extraction_ready:${upload.id}:${userId}`,
      });
    }
    await persistMeta(this.store);
    return { extraction, items };
  }

  async extractDocumentUpload(
    _uploadId: string,
    _documentText: string,
    _pages?: ExtractionPage[] | null,
  ): Promise<{ ok: boolean; fallbackUsed: boolean; needsAttention?: boolean }> {
    // The local/demo backend has no Gemini key — the hosted API calls the
    // extract-pcsp edge function instead. See simulatePcspExtraction().
    throw new Error(
      "Real AI extraction is hosted-only (extract-pcsp edge function). " +
        "Use simulatePcspExtraction() for the local demo.",
    );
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
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const item = db.documentTrackableItems.find(
      (i) => i.id === itemId && i.agencyId === session.agencyId,
    );
    if (!item) throw new Error("Trackable item not found.");
    this.assertExtractionAccess(session, item.extractionId);
    if (item.status !== "proposed" && item.status !== "edited") {
      throw new Error("Only proposed or edited items can be edited.");
    }
    if (patch.dueDate) assertCalendarDate(patch.dueDate, "Use a valid due date.");
    if (!patch.title.trim()) throw new Error("A title is required.");
    item.title = patch.title.trim();
    item.detail = patch.detail ?? {};
    item.dueDate = patch.dueDate ?? null;
    item.needsHumanCheck = patch.needsHumanCheck ?? false;
    item.status = "edited";
    const extraction = db.documentExtractions.find(
      (e) => e.id === item.extractionId,
    );
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: extraction?.uploadId ?? null,
      actor: session.userId,
      action: "item_edited",
      detail: { item_id: itemId, title: item.title },
    });
    await persistMeta(this.store);
    return item;
  }

  async approveDocumentExtraction(uploadId: string): Promise<void> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload) throw new Error("Upload not found.");
    accessibleIndividual(this.store, session, upload.individualId);
    if (upload.status !== "extracted" && upload.status !== "in_review") {
      throw new Error("Only extracted or in-review uploads can be approved.");
    }
    const extraction = db.documentExtractions.find(
      (e) => e.uploadId === uploadId,
    );
    if (!extraction) throw new Error("No extraction recorded for this upload.");
    let count = 0;
    for (const item of db.documentTrackableItems) {
      if (
        item.extractionId === extraction.id &&
        (item.status === "proposed" || item.status === "edited")
      ) {
        if (!canTransitionTrackableItem(item.status, "approved")) {
          throw new Error("Internal error: invalid item transition.");
        }
        item.status = "approved";
        count += 1;
      }
    }
    if (!canTransitionUpload(upload.status, "approved")) {
      throw new Error("Internal error: invalid upload transition.");
    }
    upload.status = "approved";
    // Parity with approve_extraction(): a reviewed, SIGNED annual physician
    // order restarts the 12-month physician-orders renewal. Signature
    // status fails closed — only an explicit true counts as signed; an
    // absent or null signature_present leaves the renewal alone.
    let renewalId: string | null = null;
    if (upload.documentType === "annual_physician_order") {
      const data = (extraction.extractedData ?? {}) as import("./documents").AnnualPhysicianOrderExtraction;
      const signed = data.physician?.signature_present === true;
      if (signed) {
        const today = centralTodayIso();
        const orderOn = isoDateOrNull(data.order_date);
        const signedOn = orderOn && orderOn < today ? orderOn : today;
        const expiresOn = isoDateOrNull(data.expiry_date);
        db.clinicalRenewals = db.clinicalRenewals ?? [];
        let renewal = db.clinicalRenewals.find(
          (r) =>
            r.individualId === upload.individualId &&
            r.agencyId === upload.agencyId &&
            r.kind === "physician_orders",
        );
        if (!renewal) {
          renewal = {
            id: `${upload.individualId}-physician_orders`,
            agencyId: upload.agencyId,
            individualId: upload.individualId,
            kind: "physician_orders",
            title: "Physician orders / equipment",
            intervalMonths: 12,
            lastUploadedOn: null,
            nextDueOn: signedOn,
            lastDocumentTitle: null,
            lastEvidenceKind: null,
            fileId: null,
          };
          db.clinicalRenewals.push(renewal);
        }
        renewal.lastUploadedOn = signedOn;
        renewal.nextDueOn = expiresOn ?? addMonths(signedOn, renewal.intervalMonths);
        renewal.lastDocumentTitle = upload.originalFilename.slice(0, 200);
        renewal.lastEvidenceKind = "physician_orders";
        renewalId = renewal.id;
      }
    }
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: upload.id,
      actor: session.userId,
      action: "extraction_approved",
      detail: { item_count: count, renewal_id: renewalId },
    });
    // Reviewers at the site get a bell notification: items are now eligible
    // for one-by-one activation (staff still see nothing until activation).
    for (const userId of this.delegationHoldersAtSite(
      session.agencyId,
      upload.siteId,
      "documents.review",
    )) {
      this.queueDelegationNotification({
        agencyId: session.agencyId,
        userId,
        type: "document.extraction_approved",
        title: "Extraction approved",
        body: `${count} item(s) from ${upload.originalFilename} are ready to activate.`,
        deepLink: `/documents/extractions/${upload.id}`,
        entityType: "document_upload",
        entityId: upload.id,
        dedupeKey: `document.extraction_approved:${upload.id}:${userId}`,
      });
    }
    await persistMeta(this.store);
  }

  async activateTrackableItem(itemId: string): Promise<TrackableItem> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    ensureDelegationCollections(this.store);
    const db = this.store.db;
    const item = db.documentTrackableItems.find(
      (i) => i.id === itemId && i.agencyId === session.agencyId,
    );
    if (!item) throw new Error("Trackable item not found.");
    this.assertExtractionAccess(session, item.extractionId);
    if (!canTransitionTrackableItem(item.status, "activated")) {
      throw new Error("Only approved items can be activated.");
    }
    const extraction = db.documentExtractions.find(
      (e) => e.id === item.extractionId,
    );
    const upload = extraction
      ? db.documentUploads.find((u) => u.id === extraction.uploadId)
      : undefined;
    const individual = upload
      ? db.individuals.find((p) => p.id === upload.individualId)
      : undefined;
    const site = upload
      ? db.sites.find((s) => s.id === upload.siteId)
      : undefined;

    // Protocol handoff into the delegation system: ensure a template,
    // activate it for the site, assign to the individual, and seed the
    // editable training draft. Direct store inserts (like the SQL RPC does
    // inside its SECURITY DEFINER boundary) so the documents.review gate
    // that authorized activation isn't second-guessed by delegation.* gates
    // the reviewer may not hold. The draft still enters the normal
    // draft → review → approve → publish loop for PM/RN sign-off.
    if (item.itemType === "protocol_needs_delegation") {
      if (!upload || !individual || !site) {
        throw new Error("Upload context is incomplete for the delegation handoff.");
      }
      const protocolName =
        (typeof item.detail.protocol_name === "string" &&
          item.detail.protocol_name.trim()) ||
        item.title.trim() ||
        "PCSP protocol";
      let template = db.delegationTemplates.find(
        (t) =>
          (t.agencyId === session.agencyId || t.agencyId === null) &&
          t.active &&
          t.name.toLowerCase() === protocolName.toLowerCase(),
      );
      if (!template) {
        template = {
          id: `tpl-${crypto.randomUUID()}`,
          agencyId: session.agencyId,
          name: protocolName,
          category: "Health monitoring",
          sections: {
            purpose:
              (typeof item.detail.description === "string" &&
                item.detail.description) ||
              "",
            steps: [],
            safetyWarnings: [],
            documentation: [],
          },
          individualizationNote: `Seeded from PCSP extraction. Individualize before publication. ${DOCUMENT_DIGITAL_MARK}`,
          active: true,
        } satisfies import("../delegation/delegation").DelegationTemplate;
        db.delegationTemplates.push(template);
      }
      let activation = db.siteDelegationActivations.find(
        (a) =>
          a.templateId === template.id &&
          a.siteId === site.id &&
          a.status === "active",
      );
      if (!activation) {
        activation = {
          id: crypto.randomUUID(),
          agencyId: session.agencyId,
          templateId: template.id,
          templateName: template.name,
          templateCategory: template.category,
          siteId: site.id,
          siteName: site.name,
          status: "active",
          activatedAt: new Date().toISOString(),
          activatedBy: session.userId,
        };
        db.siteDelegationActivations.push(activation);
      }
      let assignment = db.individualDelegationAssignments.find(
        (a) =>
          a.activationId === activation.id &&
          a.individualId === individual.id &&
          a.status === "assigned",
      );
      if (!assignment) {
        assignment = {
          id: crypto.randomUUID(),
          agencyId: session.agencyId,
          activationId: activation.id,
          templateId: template.id,
          templateName: template.name,
          individualId: individual.id,
          individualName: individual.fullName,
          siteId: site.id,
          siteName: site.name,
          status: "assigned",
          assignedAt: new Date().toISOString(),
          assignedBy: session.userId,
        };
        db.individualDelegationAssignments.push(assignment);
        const draft: import("../delegation/delegation").DelegationTrainingMaterial = {
          id: crypto.randomUUID(),
          agencyId: session.agencyId,
          assignmentId: assignment.id,
          status: "draft",
          draftContent: {
            templateId: template.id,
            templateName: template.name,
            individualId: individual.id,
            individualName: individual.fullName,
            siteId: site.id,
            siteName: site.name,
            purpose: template.sections.purpose,
            steps: [...template.sections.steps],
            safetyWarnings: [...template.sections.safetyWarnings],
            documentation: [...template.sections.documentation],
            individualNotes: "",
            individualizationNote: template.individualizationNote,
            generatedMark: DOCUMENT_DIGITAL_MARK,
          },
          publishedContent: null,
          submittedAt: null,
          approvedAt: null,
          approvedBy: null,
        };
        db.delegationTrainingMaterials.push(draft);
      }
      item.detail = {
        ...item.detail,
        delegation_assignment_id: assignment.id,
        delegation_template_id: template.id,
      };
    }

    // Parity with activate_trackable_item(): orders, diet and goals land on
    // the chart systems that own them.
    if (
      (item.itemType === "physician_order" || item.itemType === "diet_order") &&
      upload &&
      individual
    ) {
      const fromAnnualOrder = upload.documentType === "annual_physician_order";
      let signedOn: string | null = null;
      if (fromAnnualOrder) {
        const today = centralTodayIso();
        const orderOn = isoDateOrNull(
          (extraction?.extractedData as { order_date?: unknown } | undefined)?.order_date,
        );
        signedOn = orderOn && orderOn < today ? orderOn : today;
      }
      const description =
        (typeof item.detail.description === "string" && item.detail.description.trim()) ||
        item.title.trim();
      const isDiet = item.itemType === "diet_order";
      const order = upsertLocalPhysicianOrder(this.store, {
        agencyId: session.agencyId,
        individualId: individual.id,
        category: isDiet ? "diet" : item.detail.category,
        description,
        frequency: isDiet ? null : item.detail.frequency,
        quantity: isDiet ? null : item.detail.quantity,
        source: fromAnnualOrder ? "annual_order" : "pcsp",
        sourceItemId: item.id,
        signedOn: isDiet ? null : signedOn,
      });
      item.detail = { ...item.detail, physician_order_id: order.id };
      if (isDiet && individual.profile) {
        const diet = order.description;
        const existing = individual.profile.specializedDiet ?? "";
        if (!existing.toLowerCase().includes(diet.toLowerCase())) {
          individual.profile = {
            ...individual.profile,
            specializedDiet: existing.trim() ? `${existing.trim()}; ${diet}` : diet,
          };
        }
      }
    }

    // ISP workflow P1 — distribution (parity with activate_trackable_item()).
    // Stage 3: outcomes, protocols, behavior supports and RECURRING orders
    // land as tasks in the upload's DRAFT ISP Data configuration.
    const note = provenanceNote(session.fullName, centralTodayIso());
    if (upload && individual && upload.documentType === "pcsp") {
      const planned = planIspTasks(item);
      if (planned.length > 0) {
        const program = localDraftConfiguration(this.store, session, upload, extraction);
        const count = localAppendItemTasks(this.store, program, item);
        item.detail = { ...item.detail, isp_program_id: program.id, isp_task_count: count };
        log(
          this.store,
          session,
          "pcsp.isp_tasks_added",
          `${count} ISP data task(s) for ${individual.fullName} added to the draft configuration from "${item.title}". ${note}`,
          "isp_program",
          program.id,
        );
      }
    }

    // Stage 2b: a provider joins the profile care team (deduped).
    if (item.itemType === "provider" && individual) {
      const d = item.detail;
      const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
      const name =
        text(d.name) || item.title.replace(/^provider\s*:\s*/i, "").split(" — ")[0].trim();
      const profile = normalizeProfile(individual, individual.profile);
      const existing = profile.providerContacts.find((c) => providersMatch(c.name, name));
      if (existing) {
        item.detail = { ...item.detail, already_on_chart: true, existing_record_id: existing.id };
        log(
          this.store,
          session,
          "pcsp.duplicate_skipped",
          `${name} is already on ${individual.fullName}'s care team — not duplicated. Checked by ${session.fullName}.`,
          "individual",
          individual.id,
        );
      } else {
        const organization = text(d.organization);
        const contactId = crypto.randomUUID();
        profile.providerContacts = [
          ...profile.providerContacts,
          {
            id: contactId,
            name: name.slice(0, 200),
            role: text(d.role).slice(0, 200),
            phone: text(d.phone).slice(0, 60),
            email: "",
            address: "",
            notes: `${organization ? `Organization: ${organization}. ` : ""}${note}`.slice(0, 1000),
            ...(organization ? { organization: organization.slice(0, 200) } : {}),
            source: "pcsp",
            sourceItemId: item.id,
          },
        ];
        individual.profile = profile;
        item.detail = {
          ...item.detail,
          provider_contact_id: contactId,
          placed_by_name: session.fullName,
          placed_on: centralTodayIso(),
        };
        log(
          this.store,
          session,
          "pcsp.provider_added",
          `${name} added to ${individual.fullName}'s care team. ${note}`,
          "individual",
          individual.id,
        );
      }
    }

    // T697: a diagnosis or allergy goes on the chart (deduped).
    if ((item.itemType === "diagnosis" || item.itemType === "allergy") && individual) {
      item.detail = { ...item.detail, ...this.placePlanFact(session, item, individual) };
    }

    // Stage 2b: a medication becomes a DRAFT order (deduped; never active).
    if (item.itemType === "medication" && individual) {
      const d = item.detail;
      const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
      const name = text(d.medication) || item.title.replace(/^medication\s*:\s*/i, "").trim();
      const orders = this.medOrderRows();
      const existingOrder = orders.find(
        (o) =>
          o.agencyId === session.agencyId &&
          o.individualId === individual.id &&
          (o.status === "draft" || o.status === "active") &&
          medicationsMatch(o.medicationName, name),
      );
      const existingMar = existingOrder
        ? undefined
        : (this.store.db.medications ?? []).find(
            (m) =>
              m.agencyId === session.agencyId &&
              m.individualId === individual.id &&
              medicationsMatch(m.name, name),
          );
      const existingId = existingOrder?.id ?? existingMar?.id;
      if (existingId) {
        item.detail = { ...item.detail, already_on_chart: true, existing_record_id: existingId };
        log(
          this.store,
          session,
          "pcsp.duplicate_skipped",
          `${name} is already on ${individual.fullName}'s chart — not duplicated. Checked by ${session.fullName}.`,
          "individual",
          individual.id,
        );
      } else {
        const frequency = text(d.frequency);
        const prn = /\bprn\b|as needed/i.test(frequency);
        const times = (Array.isArray(d.times) ? d.times : typeof d.times === "string" ? d.times.split(/[;,\n]/) : [])
          .filter((t): t is string => typeof t === "string")
          .map((t) => t.trim())
          .filter((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t));
        const now = new Date().toISOString();
        const order: MedicationOrder = {
          id: `mo-${crypto.randomUUID().slice(0, 8)}`,
          agencyId: session.agencyId,
          individualId: individual.id,
          medicationName: name.slice(0, 200),
          dose: text(d.dose).slice(0, 200),
          route: text(d.route).slice(0, 120),
          schedule: frequency.slice(0, 200),
          scheduleTimes: prn ? [] : [...new Set(times)].sort(),
          isPrn: prn,
          startDate: centralTodayIso(),
          endReviewDate: null,
          prescriberName: text(d.prescriber).slice(0, 200),
          reason: text(d.purpose).slice(0, 500),
          status: "draft",
          medicationId: null,
          createdBy: session.userId,
          createdByName: session.fullName,
          activatedBy: null,
          activatedByName: "",
          activatedAt: null,
          discontinuedBy: null,
          discontinuedByName: "",
          discontinuedAt: null,
          discontinueReason: "",
          // T94 (#436): a PCSP draft starts with no allergy override and
          // no discard record, like every other fresh draft.
          ...EMPTY_ORDER_SAFETY_FIELDS,
          createdAt: now,
          updatedAt: now,
          source: "pcsp",
          sourceItemId: item.id,
        };
        orders.push(order);
        item.detail = {
          ...item.detail,
          medication_order_id: order.id,
          placed_by_name: session.fullName,
          placed_on: centralTodayIso(),
        };
        log(
          this.store,
          session,
          "pcsp.medication_draft_created",
          `Draft medication order for ${name} created for ${individual.fullName}. A nurse or PM completes and activates it. ${note}`,
          "medication_order",
          order.id,
        );
      }
    }

    item.status = "activated";
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: extraction?.uploadId ?? null,
      actor: session.userId,
      action: "item_activated",
      detail: {
        item_id: itemId,
        item_type: item.itemType,
        delegation_assignment_id:
          (item.detail.delegation_assignment_id as string | undefined) ?? null,
        physician_order_id:
          (item.detail.physician_order_id as string | undefined) ?? null,
        isp_program_id: (item.detail.isp_program_id as string | undefined) ?? null,
      },
    });
    // The item is now tracked: reviewers at the site get a bell notification.
    // (Protocol items already notified training reviewers via the delegation
    // handoff above; this covers the tracking event itself.)
    if (upload) {
      for (const userId of this.delegationHoldersAtSite(
        session.agencyId,
        upload.siteId,
        "documents.review",
      )) {
        this.queueDelegationNotification({
          agencyId: session.agencyId,
          userId,
          type: "document.item_activated",
          title: "Trackable item activated",
          body: `${item.title} is now tracked.`,
          deepLink: `/documents/extractions/${upload.id}`,
          entityType: "document_trackable_item",
          entityId: item.id,
          dedupeKey: `document.item_activated:${item.id}:${userId}`,
        });
      }
    }
    await persistMeta(this.store);
    return item;
  }

  // ------------------------------------------------------------------
  // ISP workflow P1 — one-tap Add, undo, configuration workspace,
  // publish / acknowledge, readiness, pipeline grants.
  // ------------------------------------------------------------------

  async acceptTrackableItem(itemId: string): Promise<TrackableItem> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const item = db.documentTrackableItems.find(
      (i) => i.id === itemId && i.agencyId === session.agencyId,
    );
    if (!item) throw new Error("Trackable item not found.");
    this.assertExtractionAccess(session, item.extractionId);
    const extraction = db.documentExtractions.find((e) => e.id === item.extractionId);
    const upload = extraction
      ? db.documentUploads.find((u) => u.id === extraction.uploadId)
      : undefined;
    if (upload?.status === "rejected") {
      throw new Error("This upload was rejected. Nothing from it can be added.");
    }
    if (item.status !== "proposed" && item.status !== "edited" && item.status !== "approved") {
      throw new Error("This item was already added or declined.");
    }
    if (item.status !== "approved") item.status = "approved";
    if (upload && upload.status === "extracted") upload.status = "in_review";
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: upload?.id ?? null,
      actor: session.userId,
      action: "item_accepted",
      detail: { item_id: item.id, item_type: item.itemType, title: item.title },
    });
    return this.activateTrackableItem(itemId);
  }

  /** T697 parity with private.place_plan_fact(): returns what to record on the item. */
  private placePlanFact(
    session: SessionUser,
    item: TrackableItem,
    individual: IndividualRecord,
  ): Record<string, unknown> {
    const profile = normalizeProfile(individual, individual.profile);
    const who = `accepted by ${session.fullName} on ${centralTodayIso()}`;
    const skipped = (what: string) =>
      log(this.store, session, "pcsp.duplicate_skipped",
        `${what}, so it was not added again. Checked by ${session.fullName}.`, "individual", individual.id);
    const placed = { placed_by_name: session.fullName, placed_on: centralTodayIso() };

    if (item.itemType === "diagnosis") {
      const entry = diagnosisEntry(item);
      if (!entry) throw new Error("Name the diagnosis before adding it.");
      const next = addDiagnosis(profile.diagnosis, entry);
      if (next.already) {
        skipped(`${entry} is already on ${individual.fullName}'s chart`);
        return { already_on_chart: true };
      }
      individual.profile = { ...profile, diagnosis: next.text };
      log(this.store, session, "pcsp.diagnosis_added",
        `Diagnosis ${entry} added to ${individual.fullName}'s chart. From PCSP extraction, ${who}.`, "individual", individual.id);
      return { chart_entry: entry, ...placed };
    }

    const entry = allergyEntry(item);
    if (!entry) {
      throw new Error('This is not an allergy. Record "no known allergies" on the chart\'s Health section.');
    }
    const same = profile.allergies.filter((row) => allergyKey(row.allergen) === allergyKey(entry.allergen));
    if (same.length > 0) {
      const status = same.some((row) => row.status === "active") ? "active" : "resolved";
      skipped(`Allergy ${entry.allergen} is already on ${individual.fullName}'s chart (${status})`);
      return { already_on_chart: true, existing_status: status };
    }
    individual.profile = {
      ...profile,
      allergies: [...profile.allergies, entry],
      allergiesStamp: nextAllergiesStamp(profile.allergiesStamp, session, new Date().toISOString()),
    };
    log(this.store, session, "pcsp.allergy_added",
      `Allergy ${entry.allergen} added to ${individual.fullName}'s chart. From PCSP extraction, ${who}.`, "individual", individual.id);
    return { chart_entry: entry.allergen, chart_reaction: entry.reaction, chart_severity: entry.severity ?? "", ...placed };
  }

  async placeTrackableItemOnChart(itemId: string): Promise<TrackableItem> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const item = db.documentTrackableItems.find((i) => i.id === itemId && i.agencyId === session.agencyId);
    if (!item) throw new Error("Trackable item not found.");
    this.assertExtractionAccess(session, item.extractionId);
    const extraction = db.documentExtractions.find((e) => e.id === item.extractionId);
    const upload = db.documentUploads.find((u) => u.id === extraction?.uploadId);
    const individual = db.individuals.find((p) => p.id === upload?.individualId);
    if (upload?.status === "rejected") {
      throw new Error("This upload was rejected. Nothing from it can be added.");
    }
    if (!individual || distributionStatus(item)?.state !== "confirmed_only") {
      throw new Error("There is nothing left to put on the chart from this item.");
    }
    item.detail = { ...item.detail, ...this.placePlanFact(session, item, individual) };
    await persistMeta(this.store);
    return item;
  }

  async placePlanDates(uploadId: string) {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find((u) => u.id === uploadId && u.agencyId === session.agencyId);
    if (!upload) throw new Error("Upload not found.");
    const individual = accessibleIndividual(this.store, session, upload.individualId);
    if (upload.documentType !== "pcsp" || (upload.status !== "approved" && upload.status !== "activated")) {
      throw new Error("Approve the PCSP before using its dates.");
    }
    const profile = normalizeProfile(individual, individual.profile);
    const patch = blankCoverDates(
      profile, planDates(db.documentExtractions.find((e) => e.uploadId === uploadId)?.extractedData),
    );
    if (Object.keys(patch).length > 0) {
      individual.profile = { ...profile, ...patch };
      log(this.store, session, "pcsp.plan_dates_added",
        `Plan dates from the PCSP added to ${individual.fullName}'s cover page by ${session.fullName}.`,
        "individual", individual.id);
      await persistMeta(this.store);
    }
    return patch;
  }

  async updatePacketRoster(packetId: string) {
    const session = assertSession(this.store);
    assertCan(session, "acknowledgments.manage");
    const packet = this.store.db.packets.find((p) => p.id === packetId && p.agencyId === session.agencyId);
    if (!packet) throw new Error("Acknowledgment packet not found.");
    accessibleIndividual(this.store, session, packet.individualId);
    if (packet.status !== "open") throw new Error("This acknowledgment sheet is locked.");
    const added = syncPacketRoster(this.store, packet);
    if (added > 0) {
      log(this.store, session, "acknowledgment.roster_updated",
        `${added} staff added to the acknowledgment sheet for ${packet.whatAcknowledging}.`, "acknowledgment_packet", packet.id);
    }
    await persistMeta(this.store);
  }

  async removePlacedRecord(itemId: string): Promise<TrackableItem> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const item = db.documentTrackableItems.find(
      (i) => i.id === itemId && i.agencyId === session.agencyId,
    );
    if (!item) throw new Error("Trackable item not found.");
    this.assertExtractionAccess(session, item.extractionId);
    if (item.status !== "activated" || item.detail.already_on_chart) {
      throw new Error("Nothing was placed from this item.");
    }
    if (item.detail.placement_removed_at) throw new Error("This placement was already removed.");
    const extraction = db.documentExtractions.find((e) => e.id === item.extractionId);
    const upload = extraction ? db.documentUploads.find((u) => u.id === extraction.uploadId) : undefined;
    const individual = upload ? db.individuals.find((p) => p.id === upload.individualId) : undefined;
    let removed = 0;
    if (typeof item.detail.medication_order_id === "string") {
      const orders = this.medOrderRows();
      const order = orders.find((o) => o.id === item.detail.medication_order_id);
      if (order && order.status !== "draft") {
        throw new Error("This order is no longer a draft. Discontinue it through medication orders.");
      }
      const before = orders.length;
      const kept = orders.filter((o) => !(o.id === item.detail.medication_order_id && o.status === "draft" && o.sourceItemId === item.id));
      orders.splice(0, orders.length, ...kept);
      removed += before - kept.length;
    }
    if (typeof item.detail.provider_contact_id === "string" && individual) {
      const profile = normalizeProfile(individual, individual.profile);
      profile.providerContacts = profile.providerContacts.filter((c) => c.id !== item.detail.provider_contact_id);
      individual.profile = profile;
      removed += 1;
    }
    if (typeof item.detail.chart_entry === "string" && individual) {
      const changed = "This was changed on the chart since it was added. Edit it on the chart.";
      const entry = item.detail.chart_entry;
      const profile = normalizeProfile(individual, individual.profile);
      if (item.itemType === "diagnosis") {
        const next = removeDiagnosis(profile.diagnosis, entry);
        if (next === null) throw new Error(changed);
        profile.diagnosis = next;
      } else {
        const at = profile.allergies.map((row) =>
          row.allergen === entry && row.status === "active" && row.reaction === (item.detail.chart_reaction ?? "") &&
          (row.severity ?? "") === (item.detail.chart_severity ?? ""),
        ).lastIndexOf(true);
        if (at < 0) throw new Error(changed);
        profile.allergies = profile.allergies.filter((_, index) => index !== at);
        profile.allergiesStamp = nextAllergiesStamp(profile.allergiesStamp, session, new Date().toISOString());
      }
      individual.profile = profile;
      removed += 1;
    }
    const programs = db.ispPrograms.filter((p) => p.sourceUploadId === upload?.id);
    const draftIds = new Set(programs.filter((p) => p.status === "draft").map((p) => p.id));
    const publishedOnly =
      draftIds.size === 0 &&
      db.ispProgramTasks.some(
        (t) => t.sourceItemId === item.id && programs.some((p) => p.id === t.programId && p.status === "approved"),
      );
    if (publishedOnly) {
      throw new Error("These tasks are already published. Edit the configuration to change them.");
    }
    const before = db.ispProgramTasks.length;
    db.ispProgramTasks = db.ispProgramTasks.filter(
      (t) => !(t.sourceItemId === item.id && draftIds.has(t.programId)),
    );
    if (db.ispProgramTasks.length !== before) {
      removed += 1;
      for (const program of programs) if (draftIds.has(program.id)) refreshLocalGoalSummary(this.store, program);
    }
    item.detail = {
      ...item.detail,
      placement_removed_at: new Date().toISOString(),
      placement_removed_by: session.userId,
      placement_removed_by_name: session.fullName,
    };
    log(
      this.store,
      session,
      "pcsp.placement_removed",
      `${session.fullName} removed what "${item.title}" placed from the PCSP extraction.`,
      "individual",
      individual?.id,
    );
    void removed;
    await persistMeta(this.store);
    return item;
  }

  private ispConfigForEdit(programId: string) {
    const session = assertSession(this.store);
    if (!canConfigureIspData(session)) {
      throw new Error("You do not have permission to edit ISP data.");
    }
    const program = this.store.db.ispPrograms.find(
      (row) => row.id === programId && row.agencyId === session.agencyId,
    );
    if (!program) throw new Error("ISP data configuration not found.");
    accessibleIndividual(this.store, session, program.individualId);
    if (program.status !== "draft") {
      throw new Error("Published ISP data is locked. Accepting a new item opens a draft revision.");
    }
    return { session, program };
  }

  async getIspConfiguration(uploadId: string): Promise<IspConfigurationView | null> {
    const session = assertSession(this.store);
    const configure = canConfigureIspData(session);
    if (!configure && !hasPermission(session, "documents.review")) {
      throw new Error("You do not have permission to do that.");
    }
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload) throw new Error("Upload not found.");
    accessibleIndividual(this.store, session, upload.individualId);
    const programs = db.ispPrograms.filter(
      (p) =>
        p.sourceUploadId === uploadId &&
        (configure || (p.status !== "draft" && p.status !== "discarded")),
    );
    const { program, published } = pickConfigurationPrograms(programs);
    if (!program) return null;
    return {
      program: this.ispProgramView(program),
      scoringMethods: db.ispScoringMethods.filter((m) => m.agencyId === session.agencyId),
      isDraft: program.status === "draft",
      published: publishedSummary(published),
    };
  }

  async saveIspConfigurationTasks(programId: string, tasks: ConfigTaskInput[]) {
    const { session, program } = this.ispConfigForEdit(programId);
    const clean = normalizeConfigTasks(tasks);
    const db = this.store.db;
    // T154: mirrors save_isp_configuration_tasks() — diff by id like the card
    // editor (save_isp_program_tasks): keep / edit in place, add, remove; one
    // Activity entry per task, same action names and sentences.
    const person = db.individuals.find((p) => p.id === program.individualId);
    const who = person?.fullName ?? "an Individual";
    const kind = "draft ISP program";
    const existing = db.ispProgramTasks.filter((t) => t.programId === program.id);
    const published = db.ispPrograms.filter(
      (p) => p.id !== program.id && p.agencyId === program.agencyId && p.status === "approved" &&
        !!program.sourceUploadId && p.sourceUploadId === program.sourceUploadId,
    );
    const kept = new Set<string>();
    const next: typeof db.ispProgramTasks = [];
    clean.forEach((task, i) => {
      let old = task.id ? existing.find((row) => row.id === task.id && !kept.has(row.id)) : undefined;
      if (!old && task.id) {
        // A revision's first save carries the published version's task ids.
        const pub = db.ispProgramTasks.find(
          (row) => row.id === task.id && published.some((p) => p.id === row.programId),
        );
        if (pub) {
          old = existing.find(
            (row) => !kept.has(row.id) && row.sortOrder === pub.sortOrder && row.title === pub.title &&
              (row.section ?? null) === (pub.section ?? null) && (row.groupTitle ?? null) === (pub.groupTitle ?? null),
          );
        }
      }
      const fields = {
        title: task.title,
        instructions: task.instructions,
        sortOrder: i,
        section: task.section,
        groupTitle: task.groupTitle,
        scoringMethodId: localScaleMethod(this.store, program.agencyId, task.scaleKey),
        frequency: task.frequency,
        measureTarget: task.measureTarget,
        checkSchedule: task.checkSchedule,
        sourceItemId: task.sourceItemId ?? null,
      };
      if (old) {
        kept.add(old.id);
        const changed =
          old.title !== fields.title ||
          old.instructions !== fields.instructions ||
          (old.section ?? "outcome") !== fields.section ||
          (old.groupTitle ?? "") !== fields.groupTitle ||
          (old.scoringMethodId ?? null) !== fields.scoringMethodId ||
          (old.frequency ?? "per_shift") !== fields.frequency ||
          (old.measureTarget ?? "") !== fields.measureTarget ||
          (old.checkSchedule ?? "") !== fields.checkSchedule;
        if (changed) {
          log(this.store, session, "isp.program_task_edited",
            ispTaskEditedDetail(session.fullName, old.title, fields.title, kind, program.name, who),
            "isp_program", program.id,
            { task_id: old.id, program_id: program.id, title_before: old.title, title: fields.title, source: "isp_configuration" });
        }
        next.push({ ...old, ...fields });
      } else {
        next.push({ id: `ispt-${crypto.randomUUID().slice(0, 8)}`, programId: program.id, ...fields });
        log(this.store, session, "isp.program_task_added",
          `${session.fullName} added the task "${fields.title}" to the ${kind} "${program.name}" for ${who}.`,
          "isp_program", program.id);
      }
    });
    for (const old of existing.filter((row) => !kept.has(row.id)).sort((a, b) => a.sortOrder - b.sortOrder)) {
      log(this.store, session, "isp.program_task_removed",
        `${session.fullName} removed the task "${old.title}" from the ${kind} "${program.name}" for ${who}.`,
        "isp_program", program.id);
    }
    db.ispProgramTasks = [...db.ispProgramTasks.filter((t) => t.programId !== program.id), ...next];
    refreshLocalGoalSummary(this.store, program);
    log(
      this.store,
      session,
      "isp.configuration_edited",
      `${session.fullName} saved ${clean.length} task(s) in the draft ISP data "${program.name}".`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
  }

  async updateIspConfiguration(
    programId: string,
    patch: { name: string; effectiveOn: string; expiresOn: string },
  ) {
    const { program } = this.ispConfigForEdit(programId);
    const name = patch.name.trim();
    if (!name) throw new Error("Give the configuration a name.");
    assertCalendarDate(patch.effectiveOn, "Use a valid effective date.");
    assertCalendarDate(patch.expiresOn, "Use a valid expiry date.");
    if (patch.expiresOn < patch.effectiveOn) {
      throw new Error("The expiry date must be on or after the effective date.");
    }
    program.name = name.slice(0, 200);
    program.effectiveOn = patch.effectiveOn;
    program.expiresOn = patch.expiresOn;
    program.planYear = patch.effectiveOn.slice(0, 4);
    program.updatedAt = new Date().toISOString();
    await persistMeta(this.store);
  }

  async publishIspConfiguration(programId: string) {
    const { session, program } = this.ispConfigForEdit(programId);
    const db = this.store.db;
    const taskCount = db.ispProgramTasks.filter((t) => t.programId === program.id).length;
    if (taskCount === 0) throw new Error("Add at least one task before publishing.");
    const now = new Date().toISOString();
    for (const other of db.ispPrograms) {
      if (
        other.id !== program.id &&
        other.agencyId === program.agencyId &&
        other.individualId === program.individualId &&
        other.planYear === program.planYear &&
        other.status === "approved"
      ) {
        other.status = "superseded";
        other.updatedAt = now;
      }
    }
    program.status = "approved";
    program.approvedBy = session.userId;
    program.approvedByName = session.fullName;
    program.approvedAt = now;
    program.requiresAcknowledgement = true;
    program.updatedAt = now;
    const person = db.individuals.find((p) => p.id === program.individualId);
    log(
      this.store,
      session,
      "isp.configuration_published",
      `${session.fullName} published ISP data for ${person?.fullName ?? "an Individual"} (${taskCount} tasks). Staff acknowledge it before entering data.`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
  }

  async listIspConfigurationSources(individualId: string): Promise<IspConfigurationSource[]> {
    const session = assertSession(this.store);
    if (!canConfigureIspData(session)) {
      throw new Error("You do not have permission to edit ISP data.");
    }
    accessibleIndividual(this.store, session, individualId);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    return db.documentUploads
      .filter(
        (u) =>
          u.agencyId === session.agencyId &&
          u.individualId === individualId &&
          u.documentType === "pcsp",
      )
      .map((upload): IspConfigurationSource | null => {
        const programs = db.ispPrograms.filter((p) => p.sourceUploadId === upload.id);
        const state = configurationSourceState(programs);
        if (!state.programId && !isIspConfigSourceStatus(upload.status)) return null;
        return {
          uploadId: upload.id,
          fileName: upload.originalFilename,
          uploadedAt: upload.uploadedAt,
          ...state,
        };
      })
      .filter((row): row is IspConfigurationSource => row !== null)
      .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  }

  async openIspConfigurationDraft(uploadId: string): Promise<string> {
    const session = assertSession(this.store);
    if (!canConfigureIspData(session)) {
      throw new Error("You do not have permission to edit ISP data.");
    }
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload || upload.documentType !== "pcsp") throw new Error("PCSP not found.");
    const person = accessibleIndividual(this.store, session, upload.individualId);
    const existing = db.ispPrograms.find(
      (p) => p.sourceUploadId === upload.id && p.status === "draft",
    );
    if (existing) return existing.id;
    if (!isIspConfigSourceStatus(upload.status)) {
      throw new Error(
        upload.status === "rejected"
          ? "This PCSP was rejected. Upload a corrected plan to set up ISP data."
          : "This PCSP is still being read. Try again when it is ready.",
      );
    }
    const extraction = db.documentExtractions.find((e) => e.uploadId === upload.id);
    const wasPublished = db.ispPrograms.some(
      (p) => p.sourceUploadId === upload.id && p.status === "approved",
    );
    const program = localDraftConfiguration(this.store, session, upload, extraction);
    log(
      this.store,
      session,
      "isp.configuration_opened",
      wasPublished
        ? `${session.fullName} opened a draft revision of the ISP data for ${person.fullName}. Staff keep the published version until it is published again.`
        : `${session.fullName} started ISP data for ${person.fullName} from "${upload.originalFilename}".`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
    return program.id;
  }

  async startIspConfigurationRevision(uploadId: string, input: ConfigRevisionInput): Promise<string> {
    const session = assertSession(this.store);
    if (!canConfigureIspData(session)) {
      throw new Error("You do not have permission to edit ISP data.");
    }
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload || upload.documentType !== "pcsp") throw new Error("PCSP not found.");
    const person = accessibleIndividual(this.store, session, upload.individualId);
    const programs = db.ispPrograms.filter((p) => p.sourceUploadId === upload.id);
    if (programs.some((p) => p.status === "draft")) {
      throw new Error("A draft revision is already in progress. Reload to continue it.");
    }
    if (!programs.some((p) => p.status === "approved")) {
      throw new Error("There is no published ISP data to revise.");
    }
    // Validate the edit BEFORE anything is created, so a refused first save
    // leaves no revision behind (the hosted RPC is one transaction).
    const name = input.name.trim();
    if (!name) throw new Error("Give the configuration a name.");
    assertCalendarDate(input.effectiveOn, "Use a valid effective date.");
    assertCalendarDate(input.expiresOn, "Use a valid expiry date.");
    if (input.expiresOn < input.effectiveOn) {
      throw new Error("The expiry date must be on or after the effective date.");
    }
    normalizeConfigTasks(input.tasks);
    const extraction = db.documentExtractions.find((e) => e.uploadId === upload.id);
    const program = localDraftConfiguration(this.store, session, upload, extraction);
    log(
      this.store,
      session,
      "isp.configuration_revision_started",
      `${session.fullName} started a draft revision of the ISP data for ${person.fullName}. Staff keep the published version until it is published again.`,
      "isp_program",
      program.id,
    );
    await this.updateIspConfiguration(program.id, input);
    await this.saveIspConfigurationTasks(program.id, input.tasks);
    return program.id;
  }

  async discardIspConfigurationDraft(programId: string, reason: string): Promise<void> {
    const { session, program } = this.ispConfigForEdit(programId);
    const trimmed = (reason ?? "").trim().slice(0, 500);
    if (!trimmed) throw new Error("Give a reason for discarding this draft.");
    const db = this.store.db;
    const wasPublished = db.ispPrograms.some(
      (p) => p.sourceUploadId === program.sourceUploadId && p.status === "approved",
    );
    const person = db.individuals.find((p) => p.id === program.individualId);
    // D49: a draft created by hand on the chart (Issue #80 card), not built
    // from a PCSP. Same guards and record; Activity worded for that origin.
    const manual = !program.sourceUploadId;
    const now = new Date().toISOString();
    // T146: the configuration draft and every other draft program generated
    // from the same PCSP — one discard record (same reason, actor, time) each,
    // and an Activity entry per program. Mirrors discard_isp_configuration_draft().
    const cascade = db.ispPrograms.filter(
      (p) =>
        p.status === "draft" &&
        p.agencyId === program.agencyId &&
        (p.id === program.id || (program.sourceUploadId && p.sourceUploadId === program.sourceUploadId)),
    );
    for (const row of cascade) {
      row.status = "discarded";
      row.discardedBy = session.userId;
      row.discardedByName = session.fullName;
      row.discardedAt = now;
      row.discardReason = trimmed;
      row.updatedAt = now;
      log(
        this.store,
        session,
        "isp.program_discarded",
        `${session.fullName} discarded the draft ISP program "${row.name}" for ${
          person?.fullName ?? "an Individual"
        }${manual ? "" : " with its ISP data configuration"}: ${trimmed}. It was never approved and has left the approval queue.`,
        "isp_program",
        row.id,
      );
    }
    // A manual draft has no ISP data configuration: its one entry is above.
    if (!manual) log(
      this.store,
      session,
      "isp.configuration_discarded",
      `${session.fullName} discarded the draft ${wasPublished ? "revision" : "configuration"} of the ISP data for ${
        person?.fullName ?? "an Individual"
      }: ${trimmed}.${wasPublished ? " Staff keep the published version." : ""}`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
  }

  async acknowledgeIspProgram(programId: string) {
    const session = assertSession(this.store);
    const db = this.store.db;
    const program = db.ispPrograms.find(
      (row) => row.id === programId && row.agencyId === session.agencyId,
    );
    if (!program) throw new Error("ISP data not found.");
    const person = accessibleIndividual(this.store, session, program.individualId);
    if (program.status !== "approved" || !program.approvedAt) {
      throw new Error("Only published ISP data can be acknowledged.");
    }
    db.ispAcknowledgements = db.ispAcknowledgements ?? [];
    if (hasCurrentAcknowledgement(program, db.ispAcknowledgements, session.userId)) return;
    const ack: IspAcknowledgement = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      programId: program.id,
      staffUserId: session.userId,
      staffName: session.fullName,
      acknowledgedAt: new Date().toISOString(),
      publishedAt: program.approvedAt,
    };
    db.ispAcknowledgements.push(ack);
    log(
      this.store,
      session,
      "isp.plan_acknowledged",
      `${session.fullName} acknowledged ${person.fullName}'s ISP data plan and tasks.`,
      "isp_program",
      program.id,
    );
    await persistMeta(this.store);
  }

  async getIspReadiness(programId: string): Promise<IspReadiness> {
    const session = assertSession(this.store);
    const db = this.store.db;
    const program = db.ispPrograms.find(
      (row) => row.id === programId && row.agencyId === session.agencyId,
    );
    if (!program) throw new Error("ISP data not found.");
    const person = accessibleIndividual(this.store, session, program.individualId);
    if (!canConfigureIspData(session) && !hasPermission(session, "acknowledgments.manage")) {
      throw new Error("You do not have permission to view readiness.");
    }
    if (program.status === "draft" && !canConfigureIspData(session)) {
      throw new Error("ISP data not found.");
    }
    return computeReadiness(
      program,
      localAcknowledgingStaff(this.store, person),
      db.ispAcknowledgements ?? [],
    );
  }

  async listPipelinePermissionGrants(): Promise<StaffPermissionGrant[]> {
    const session = assertSession(this.store);
    if (!hasPermission(session, "roles.manage")) {
      throw new Error("Only an administrator can view access grants.");
    }
    const names = new Map(this.store.db.profiles.map((p) => [p.id, p.fullName]));
    return (this.store.db.staffPermissionGrants ?? [])
      .filter((g) => g.agencyId === session.agencyId && isPipelineGrantableKey(g.permissionKey))
      .map((g) => ({ ...g, grantedByName: g.grantedBy ? names.get(g.grantedBy) ?? "" : "" }))
      .sort((a, b) => b.grantedAt.localeCompare(a.grantedAt));
  }

  async setPipelinePermissionGrant(
    staffId: string,
    permissionKey: PipelineGrantableKey,
    granted: boolean,
  ) {
    const session = assertSession(this.store);
    if (!isPipelineGrantableKey(permissionKey)) {
      throw new Error("That permission cannot be granted here.");
    }
    if (!hasPermission(session, "roles.manage")) {
      throw new Error("Only an administrator can change access.");
    }
    const member = this.store.db.memberships.find(
      (m) => m.userId === staffId && m.agencyId === session.agencyId,
    );
    if (!member) throw new Error("Staff member not found in your agency.");
    const staffName = this.store.db.profiles.find((p) => p.id === staffId)?.fullName ?? "a staff member";
    const grants = (this.store.db.staffPermissionGrants ??= []);
    const active = grants.find(
      (g) =>
        g.agencyId === session.agencyId &&
        g.staffId === staffId &&
        g.permissionKey === permissionKey &&
        g.revokedAt === null,
    );
    const label = PIPELINE_GRANT_LABELS[permissionKey].title;
    if (granted && !active) {
      grants.push({
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        staffId,
        permissionKey,
        grantedBy: session.userId,
        grantedAt: new Date().toISOString(),
        revokedAt: null,
        revokedBy: null,
      });
      log(this.store, session, "access.permission_granted", `${session.fullName} granted ${staffName} the permission "${label}".`, "profile", staffId);
    } else if (!granted && active) {
      active.revokedAt = new Date().toISOString();
      active.revokedBy = session.userId;
      log(this.store, session, "access.permission_revoked", `${session.fullName} revoked the permission "${label}" from ${staffName}.`, "profile", staffId);
    }
    await persistMeta(this.store);
  }

  /* ---------------------------------------------------------------- */
  /* T454 / D68 — staff assignment management, on/off. Mirrors          */
  /* list_staff_assignments / add_staff_assignment /                     */
  /* remove_staff_assignment (20261218140000_d68_assignment_on_off).     */
  /* ---------------------------------------------------------------- */

  /** The agency of a current member the caller shares, after the capability check. */
  private assignmentScope(userId: string) {
    const session = assertSession(this.store);
    const today = centralTodayIso();
    const member = this.store.db.memberships.find(
      (m) =>
        m.userId === userId &&
        m.agencyId === session.agencyId &&
        (!m.expiresOn || m.expiresOn >= today),
    );
    if (!member) throw new Error("Staff member not found in your agency.");
    if (!hasPermission(session, "members.manage_assignments")) {
      throw new Error("You don't have permission to manage assignments.");
    }
    normalizeLocalAssignments(this.store.db, today);
    return { session, member, today };
  }

  private assignmentView(session: SessionUser, row: StaffAssignment): StaffAssignmentView {
    const person = row.individualId
      ? this.store.db.individuals.find((p) => p.id === row.individualId && p.agencyId === row.agencyId)
      : undefined;
    const siteId = row.siteId ?? person?.siteId ?? null;
    const site = siteId
      ? this.store.db.sites.find((s) => s.id === siteId && s.agencyId === row.agencyId)
      : undefined;
    const readable = person
      ? canReadIndividual(session, person, this.store.db.assignments, this.store.db.individuals)
      : false;
    return {
      id: row.id,
      agencyId: row.agencyId,
      userId: row.userId,
      kind: row.individualId ? "person" : "house",
      siteId,
      siteName: site?.name ?? null,
      individualId: row.individualId,
      individualName: readable ? person!.fullName : null,
      createdAt: "",
    };
  }

  async listStaffAssignments(userId: string): Promise<StaffAssignmentView[]> {
    const { session } = this.assignmentScope(userId);
    return this.store.db.assignments
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => row.agencyId === session.agencyId && row.userId === userId)
      .sort((a, b) => b.index - a.index)
      .map(({ row }) => this.assignmentView(session, row));
  }

  /** Mirrors list_staff_assignment_options (20261218140000). */
  async listStaffAssignmentOptions(userId: string): Promise<StaffAssignmentOptions> {
    const { session, member } = this.assignmentScope(userId);
    const current = this.store.db.assignments.filter(
      (a) => a.agencyId === session.agencyId && a.userId === userId,
    );
    const sites = this.store.db.sites.filter((s) => s.agencyId === session.agencyId);
    const byName = <T extends { name: string; id: string }>(a: T, b: T) =>
      a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    return {
      houses: sites
        .filter((s) => s.id !== member.siteId && !current.some((a) => !a.individualId && a.siteId === s.id))
        .map((s) => ({ id: s.id, name: s.name }))
        .sort(byName),
      people: this.store.db.individuals
        .filter((p) => p.agencyId === session.agencyId && !current.some((a) => a.individualId === p.id))
        .map((p) => ({
          id: p.id,
          name: p.fullName,
          siteId: p.siteId ?? null,
          siteName: sites.find((s) => s.id === p.siteId)?.name ?? null,
        }))
        .sort(byName),
    };
  }

  async addStaffAssignment(input: AddStaffAssignmentInput): Promise<StaffAssignmentView> {
    const { session, member, today } = this.assignmentScope(input.userId);
    checkAddStaffAssignment(input);
    const mine = this.store.db.assignments.filter(
      (a) => a.agencyId === session.agencyId && a.userId === input.userId,
    );
    let siteId: string;
    let individualId: string | null = null;
    if (input.siteId) {
      const site = this.store.db.sites.find((s) => s.id === input.siteId && s.agencyId === session.agencyId);
      if (!site) throw new Error("House not found.");
      if (member.siteId === site.id) throw new Error("This house is already their home house.");
      if (mine.some((a) => !a.individualId && a.siteId === site.id)) {
        throw new Error("They already have this house.");
      }
      siteId = site.id;
    } else {
      const person = this.store.db.individuals.find(
        (p) => p.id === input.individualId && p.agencyId === session.agencyId,
      );
      if (!person) throw new Error("Person not found.");
      if (mine.some((a) => a.individualId === person.id)) {
        throw new Error("They already have this person.");
      }
      siteId = person.siteId;
      individualId = person.id;
    }
    const row: StaffAssignment = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      userId: input.userId,
      individualId,
      siteId,
      // Internal only (the access mirrors read it): on from today.
      startsOn: today,
      endsOn: null,
    };
    this.store.db.assignments.push(row);
    const siteName = this.store.db.sites.find((s) => s.id === siteId)?.name ?? "a house";
    const staffName = ownerName(this.store, input.userId);
    log(
      this.store,
      session,
      "staff_assignment.added",
      individualId
        ? `${session.fullName} added one person at house "${siteName}" to ${staffName}'s assignments.`
        : `${session.fullName} added house "${siteName}" to ${staffName}'s assignments.`,
      "profile",
      input.userId,
      {
        assignment_id: row.id,
        user_id: row.userId,
        kind: individualId ? "person" : "house",
        site_id: row.siteId,
        individual_id: row.individualId,
      },
    );
    await persistMeta(this.store);
    return this.assignmentView(session, row);
  }

  async removeStaffAssignment(assignmentId: string): Promise<StaffAssignmentView> {
    const session = assertSession(this.store);
    const index = this.store.db.assignments.findIndex(
      (a) => a.id === assignmentId && a.agencyId === session.agencyId,
    );
    if (index < 0) throw new Error("Assignment not found.");
    if (!hasPermission(session, "members.manage_assignments")) {
      throw new Error("You don't have permission to manage assignments.");
    }
    const row = this.store.db.assignments[index];
    const view = this.assignmentView(session, row);
    // Off now: the row leaves the current list, so the access mirrors, the
    // delegation checks and the house-group sync stop counting it at once.
    this.store.db.assignments.splice(index, 1);
    (this.store.db.staffAssignmentHistory ??= []).push({
      id: row.id,
      agencyId: row.agencyId,
      userId: row.userId,
      individualId: row.individualId,
      siteId: row.siteId,
      removedAt: new Date().toISOString(),
      removedBy: session.userId,
      reason: "removed",
    });
    log(
      this.store,
      session,
      "staff_assignment.removed",
      `${session.fullName} removed ${row.individualId ? "one person at house" : "house"} "${
        view.siteName ?? "a house"
      }" from ${ownerName(this.store, row.userId)}'s assignments.`,
      "profile",
      row.userId,
      {
        assignment_id: row.id,
        user_id: row.userId,
        kind: view.kind,
        site_id: row.siteId,
        individual_id: row.individualId,
      },
    );
    await persistMeta(this.store);
    return view;
  }

  async listPhysicianOrders(individualId: string): Promise<PhysicianOrderLine[]> {
    const session = assertSession(this.store);
    accessibleIndividual(this.store, session, individualId);
    ensureDocumentCollections(this.store);
    return this.store.db.physicianOrders!
      .filter((o) => o.agencyId === session.agencyId && o.individualId === individualId)
      .map((o) => ({ ...o }));
  }

  async addPhysicianOrder(input: AddPhysicianOrderInput): Promise<PhysicianOrderLine> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    accessibleIndividual(this.store, session, input.individualId);
    ensureDocumentCollections(this.store);
    if (!(PHYSICIAN_ORDER_CATEGORIES as readonly string[]).includes(input.category)) {
      throw new Error("Choose supply, equipment, diet, clinical, or other.");
    }
    const row = upsertLocalPhysicianOrder(this.store, {
      agencyId: session.agencyId,
      individualId: input.individualId,
      category: input.category satisfies PhysicianOrderCategory,
      description: input.description,
      frequency: input.frequency,
      quantity: input.quantity,
      source: "manual",
      sourceItemId: null,
      signedOn: null,
    });
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "physician_order_added",
      detail: { order_id: row.id, individual_id: row.individualId, category: row.category, description: row.description },
    });
    await persistMeta(this.store);
    return { ...row };
  }

  async discontinuePhysicianOrder(orderId: string, reason?: string): Promise<PhysicianOrderLine> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const row = db.physicianOrders!.find((o) => o.id === orderId && o.agencyId === session.agencyId);
    if (!row) throw new Error("Order not found.");
    accessibleIndividual(this.store, session, row.individualId);
    if (row.status !== "active") throw new Error("This order is already discontinued.");
    row.status = "discontinued";
    row.discontinuedOn = centralTodayIso();
    row.discontinuedReason = reason?.trim().slice(0, 500) || null;
    if (
      row.adaptiveEquipmentId &&
      !db.physicianOrders!.some((o) => o.adaptiveEquipmentId === row.adaptiveEquipmentId && o.status === "active")
    ) {
      const equipment = db.adaptiveEquipment.find((e) => e.id === row.adaptiveEquipmentId);
      if (equipment) equipment.active = false;
    }
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "physician_order_discontinued",
      detail: { order_id: row.id, individual_id: row.individualId, reason: row.discontinuedReason },
    });
    await persistMeta(this.store);
    return { ...row };
  }

  async listPhysicianOrderRequests(individualId: string): Promise<PhysicianOrderRequest[]> {
    const session = assertSession(this.store);
    accessibleIndividual(this.store, session, individualId);
    ensureDocumentCollections(this.store);
    return this.store.db.physicianOrderRequests!
      .filter((r) => r.agencyId === session.agencyId && r.individualId === individualId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((r) => structuredClone(r));
  }

  async latestPhysicianOrderLetterText(): Promise<LetterText | null> {
    const session = assertSession(this.store);
    ensureDocumentCollections(this.store);
    const latest = this.store.db.physicianOrderRequests!
      .filter((r) => r.agencyId === session.agencyId && r.status !== "void")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return latest ? structuredClone(latest.letter) : null;
  }

  /** Shared gate for letter writes: documents.review + the Individual's access. */
  private orderRequestFor(requestId: string) {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const row = this.store.db.physicianOrderRequests!.find(
      (r) => r.id === requestId && r.agencyId === session.agencyId,
    );
    if (!row) throw new Error("Letter not found.");
    accessibleIndividual(this.store, session, row.individualId);
    return { session, row };
  }

  async savePhysicianOrderRequest(input: SaveOrderRequestInput): Promise<PhysicianOrderRequest> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    accessibleIndividual(this.store, session, input.individualId);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    // Same cleaning as private.clean_order_request_items().
    const items = mapLetterItems(itemsToRow(input.items)).map((item) => ({
      ...item,
      description: item.description.trim().slice(0, 500),
    }));
    if (items.length === 0) throw new Error("Add at least one order to the letter.");
    if (items.length > 200) throw new Error("A letter can list at most 200 orders.");
    const now = new Date().toISOString();
    let row: PhysicianOrderRequest;
    if (!input.requestId) {
      if (
        db.physicianOrderRequests!.some(
          (r) =>
            r.individualId === input.individualId &&
            (r.status === "draft" || r.status === "awaiting_signature"),
        )
      ) {
        throw new Error("This Individual already has an open letter.");
      }
      row = {
        id: crypto.randomUUID(),
        agencyId: session.agencyId,
        individualId: input.individualId,
        status: "draft",
        physician: mapLetterPhysician(input.physician),
        letter: mapLetterText(input.letter),
        items,
        printedAt: null,
        signedOn: null,
        signedFileId: null,
        signedByPhysician: null,
        createdAt: now,
        updatedAt: now,
      };
      db.physicianOrderRequests!.push(row);
    } else {
      const found = db.physicianOrderRequests!.find(
        (r) => r.id === input.requestId && r.individualId === input.individualId,
      );
      if (!found) throw new Error("Letter not found.");
      if (found.status !== "draft" && found.status !== "awaiting_signature") {
        throw new Error("A signed or voided letter cannot be edited. Start a new one.");
      }
      found.physician = mapLetterPhysician(input.physician);
      found.letter = mapLetterText(input.letter);
      found.items = items;
      found.status = "draft";
      found.printedAt = null;
      found.updatedAt = now;
      row = found;
    }
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "physician_order_letter_saved",
      detail: { request_id: row.id, individual_id: row.individualId, item_count: items.length },
    });
    await persistMeta(this.store);
    return structuredClone(row);
  }

  async markPhysicianOrderRequestPrinted(requestId: string): Promise<PhysicianOrderRequest> {
    const { session, row } = this.orderRequestFor(requestId);
    if (row.status !== "draft" && row.status !== "awaiting_signature") {
      throw new Error("Only an open letter can be printed for signature.");
    }
    row.status = "awaiting_signature";
    row.printedAt = row.printedAt ?? new Date().toISOString();
    row.updatedAt = new Date().toISOString();
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "physician_order_letter_printed",
      detail: { request_id: row.id, individual_id: row.individualId },
    });
    await persistMeta(this.store);
    return structuredClone(row);
  }

  async recordPhysicianOrderSigned(
    requestId: string,
    signedOn: string,
    signedBy?: string,
  ): Promise<PhysicianOrderRequest> {
    const { session, row } = this.orderRequestFor(requestId);
    if (row.status !== "awaiting_signature") {
      throw new Error("Print the letter before recording the signed copy.");
    }
    if (!isoDateOrNull(signedOn) || signedOn > centralTodayIso()) {
      throw new Error("Use the date the physician signed, not a future date.");
    }
    const renewal = (this.store.db.clinicalRenewals ?? []).find(
      (r) =>
        r.individualId === row.individualId &&
        r.agencyId === row.agencyId &&
        r.kind === "physician_orders",
    );
    // Parity with record_physician_order_signed(): the letter can only
    // close against signed evidence actually filed on this Individual's
    // physician-orders renewal — the filed copy must exist and belong to
    // the same agency and the same Individual. (The hosted RPC also
    // requires the copy to postdate the printing; the demo store keeps
    // no upload timestamp, so that one check is hosted-only.)
    const fileId = renewal?.fileId ?? null;
    if (!fileId) {
      throw new Error("File the signed copy on the physician orders renewal before recording the letter as signed.");
    }
    const file = (this.store.db.chartFiles ?? []).find((f) => f.id === fileId);
    if (!file || file.agencyId !== row.agencyId || file.individualId !== row.individualId) {
      throw new Error("The signed copy on file does not belong to this Individual.");
    }
    if (file.evidenceKind !== "physician_orders") {
      throw new Error("The signed copy is not filed as physician order evidence.");
    }
    for (const item of row.items) {
      upsertLocalPhysicianOrder(this.store, {
        agencyId: row.agencyId,
        individualId: row.individualId,
        category: item.category,
        description: item.description,
        frequency: item.frequency,
        quantity: item.quantity,
        source: "annual_order",
        sourceItemId: null,
        signedOn,
      });
    }
    row.status = "signed";
    row.signedOn = signedOn;
    row.signedFileId = fileId;
    row.signedByPhysician = (signedBy ?? row.physician.name).trim().slice(0, 200) || null;
    row.updatedAt = new Date().toISOString();
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "physician_order_letter_signed",
      detail: { request_id: row.id, individual_id: row.individualId, signed_on: signedOn, file_id: row.signedFileId },
    });
    await persistMeta(this.store);
    return structuredClone(row);
  }

  async voidPhysicianOrderRequest(requestId: string): Promise<PhysicianOrderRequest> {
    const { session, row } = this.orderRequestFor(requestId);
    if (row.status !== "draft" && row.status !== "awaiting_signature") {
      throw new Error("Only an open letter can be voided.");
    }
    row.status = "void";
    row.updatedAt = new Date().toISOString();
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "physician_order_letter_voided",
      detail: { request_id: row.id, individual_id: row.individualId },
    });
    await persistMeta(this.store);
    return structuredClone(row);
  }

  async listOpenPhysicianOrderLetters(): Promise<OpenPhysicianOrderLetter[]> {
    const session = assertSession(this.store);
    ensureDocumentCollections(this.store);
    const followup = Math.max(1, this.rulesForAgency(session.agencyId).orderSignatureFollowupDays);
    return this.store.db.physicianOrderRequests!
      .filter((r) => r.agencyId === session.agencyId && r.status === "awaiting_signature" && r.printedAt)
      // T533: no follow-up is owed for a discharged person's letter.
      .filter((r) => !isDischarged(this.store.db.individuals.find((p) => p.id === r.individualId)))
      .filter((r) => {
        try {
          accessibleIndividual(this.store, session, r.individualId);
          return true;
        } catch {
          return false;
        }
      })
      .sort((a, b) => a.printedAt!.localeCompare(b.printedAt!))
      .map((r) => {
        const printedOn = centralTodayIso(new Date(r.printedAt!));
        return { id: r.id, individualId: r.individualId, printedOn, followUpOn: addDaysIso(printedOn, followup) };
      });
  }

  /**
   * Parity with private.sweep_physician_orders(): due-soon (per reminder
   * band), overdue, and unsigned-letter follow-up notices to everyone who
   * holds documents.review at the Individual's site. Dedupe keys match.
   */
  private queueMedicationOrderReminders(order: MedicationOrder, today: string, thresholds: number[]) {
    const db = this.store.db;
    const person = db.individuals.find((row) => row.id === order.individualId && row.agencyId === order.agencyId);
    if (!person) return;
    const memberships: ReminderMembership[] = db.memberships
      .filter((row) => row.agencyId === order.agencyId)
      .map((row) => ({ userId: row.userId, role: row.roleKey ?? row.role, siteId: row.siteId, expiresOn: row.expiresOn }));
    for (const reminder of medicationOrderReminders(order, { name: person.fullName, siteId: person.siteId }, memberships, today, thresholds)) {
      this.notifyRole(reminder);
    }
  }

  /**
   * D72 (T602/T603) local mirror of the hosted hr_shifts triggers and the
   * shift-reminders pg_cron job: the signed-in person's scheduled /
   * changed / cancelled notices and reminders, plus "starts soon but is a
   * draft" for schedulers. Rules: data/shiftSafeguards.planShiftNotices.
   */
  async sweepShiftNotices(now = new Date()) {
    const session = assertSession(this.store);
    const { createHrStore } = await import("./hrStore");
    const { planShiftNotices } = await import("./shiftSafeguards");
    const fromIso = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    const toIso = new Date(now.getTime() + 60 * 86_400_000).toISOString();
    let shifts: import("./hr").HrShift[];
    try {
      shifts = await createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey })
        .listShifts(fromIso, toIso);
    } catch {
      return;
    }
    const seenKey = `complyrer.shiftNoticeSeen.v1:${session.agencyId}:${session.userId}`;
    let seen: Record<string, string> = {};
    try {
      seen = JSON.parse(globalThis.localStorage?.getItem(seenKey) ?? "{}") as Record<string, string>;
    } catch {
      seen = {};
    }
    const role = session.roleKey;
    const schedulesSites: ReadonlySet<string> | "all" | null =
      role === "administrator" || role === "program_manager"
        ? "all"
        : role === "house_manager" && session.siteId
          ? new Set([session.siteId])
          : null;
    const plan = planShiftNotices({
      userId: session.userId,
      shifts,
      seen,
      siteNameOf: (siteId) => (siteId ? this.store.db.sites.find((site) => site.id === siteId)?.name ?? null : null),
      now,
      schedulesSites,
      windowFromIso: fromIso,
    });
    const before = this.store.db.notifications?.length ?? 0;
    for (const row of plan.notices) {
      this.pushRecognitionNotification({
        agencyId: session.agencyId,
        userId: row.userId,
        roleKey: null,
        type: row.type,
        title: row.title,
        body: row.body,
        deepLink: row.deepLink,
        entityType: "hr_shift",
        entityId: row.entityId,
        dedupeKey: row.dedupeKey,
      });
    }
    try {
      globalThis.localStorage?.setItem(seenKey, JSON.stringify(plan.seen));
    } catch {
      // Storage off: notices still dedupe on their keys.
    }
    if ((this.store.db.notifications?.length ?? 0) !== before) await persistMeta(this.store);
  }

  /**
   * T652 demo mirror of private.sweep_appointment_reminders, for the
   * signed-in person: the visit's scheduler, the home's house manager, or
   * someone on a published shift at the home during the visit.
   */
  async sweepAppointmentReminders(now = new Date()) {
    const session = assertSession(this.store);
    const { appointmentReminderNotice, appointmentSpan, dueReminderKinds } = await import("./appointmentReminders");
    const due = (this.store.db.appointments ?? [])
      .filter((row) => row.agencyId === session.agencyId)
      .map((row) => ({ row, kinds: dueReminderKinds(row, now) }))
      .filter(({ kinds }) => kinds.length > 0);
    if (due.length === 0) return;
    const { createHrStore } = await import("./hrStore");
    const shifts = await createHrStore({ agencyId: session.agencyId, userId: session.userId, roleKey: session.roleKey })
      .listShifts(
        new Date(now.getTime() - 2 * 86_400_000).toISOString(),
        new Date(now.getTime() + 5 * 86_400_000).toISOString(),
      )
      .catch(() => [] as import("./hr").HrShift[]);
    const before = this.store.db.notifications?.length ?? 0;
    for (const { row, kinds } of due) {
      let person: ReturnType<typeof accessibleIndividual>;
      try {
        person = accessibleIndividual(this.store, session, row.individualId);
      } catch {
        continue;
      }
      if (person.status === "discharged") continue;
      const span = appointmentSpan(row);
      const reminded =
        row.createdBy === session.userId ||
        (session.roleKey === "house_manager" && session.siteId === person.siteId) ||
        shifts.some(
          (shift) =>
            shift.staffId === session.userId &&
            shift.siteId === person.siteId &&
            shift.status === "published" &&
            Date.parse(shift.startsAt) < span.endMs &&
            Date.parse(shift.endsAt) > span.startMs,
        );
      if (!reminded) continue;
      for (const kind of kinds) {
        this.pushRecognitionNotification({
          agencyId: session.agencyId,
          userId: session.userId,
          roleKey: null,
          type: "appointment.reminder",
          ...appointmentReminderNotice(row, kind, person.fullName, now),
          deepLink: `/plans/${encodeURIComponent(row.individualId)}#chart-appointments`,
          entityType: "appointment",
          entityId: row.id,
          dedupeKey: `appointment_reminder:${row.id}:${kind}:${Math.floor(span.startMs / 1000)}:${session.userId}`,
        });
      }
    }
    if ((this.store.db.notifications?.length ?? 0) !== before) await persistMeta(this.store);
  }

  async sweepCertificateReminders(today = centralTodayIso()) {
    const session = assertSession(this.store);
    const reminders = latestCertificateReminders(
      session.agencyId,
      this.certificatesOf()
        .filter((cert) => cert.agencyId === session.agencyId && cert.userId === session.userId)
        .map((cert) => ({ ...cert, certificateId: cert.id })),
      this.rulesForAgency(session.agencyId).certificationReminderDays,
      today,
    ).filter((reminder) => reminder.userId === session.userId);
    // This local sweep reads only the signed-in person's own certificates, so
    // it keeps only their notice; HR and Administrator copies are hosted-sweep work.
    for (const reminder of reminders) {
      this.pushRecognitionNotification({
        ...reminder,
        userId: reminder.userId ?? null,
        roleKey: null,
        entityId: reminder.entityId ?? null,
        entityType: reminder.entityType ?? null,
        dedupeKey: reminder.dedupeKey!,
      });
    }
    if (reminders.length) await persistMeta(this.store);
  }

  async sweepPhysicianOrderReminders(today = centralTodayIso()) {
    const session = assertSession(this.store);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const rules = this.rulesForAgency(session.agencyId);
    const followup = Math.max(1, rules.orderSignatureFollowupDays);
    const notify = (
      person: { id: string; fullName: string; siteId: string },
      type: string,
      title: string,
      body: string,
      entityType: string,
      entityId: string,
      dedupe: string,
    ) => {
      for (const userId of this.delegationHoldersAtSite(session.agencyId, person.siteId, "documents.review")) {
        this.pushRecognitionNotification({
          agencyId: session.agencyId,
          userId,
          roleKey: null,
          type,
          title,
          body,
          deepLink: `/plans/${person.id}#annuals-heading`,
          entityType,
          entityId,
          dedupeKey: `${dedupe}:${userId}`,
        });
      }
    };
    for (const renewal of db.clinicalRenewals ?? []) {
      if (renewal.agencyId !== session.agencyId || renewal.kind !== "physician_orders") continue;
      const person = db.individuals.find((p) => p.id === renewal.individualId);
      if (!person) continue;
      const days = daysBetweenIso(today, renewal.nextDueOn);
      if (days < 0) {
        notify(person, "physician_order.overdue", "Physician orders overdue",
          `${person.fullName}: annual physician orders were due ${noticeDate(renewal.nextDueOn)}. Prepare the renewal letter from the chart.`,
          "clinical_renewal", renewal.id, `physician_order.overdue:${renewal.id}:${renewal.nextDueOn}`);
        continue;
      }
      const band = reminderBand(days, rules.orderReminderDays);
      if (band === null) continue;
      notify(person, "physician_order.due_soon", "Physician orders due soon",
        `${person.fullName}: annual physician orders are due ${noticeDate(renewal.nextDueOn)}${days === 0 ? " (today)" : ` (in ${days} days)`}. Prepare the renewal letter from the chart.`,
        "clinical_renewal", renewal.id, `physician_order.due_soon:${renewal.id}:${renewal.nextDueOn}:${band}`);
    }
    for (const letter of db.physicianOrderRequests ?? []) {
      if (letter.agencyId !== session.agencyId || letter.status !== "awaiting_signature" || !letter.printedAt) continue;
      const person = db.individuals.find((p) => p.id === letter.individualId);
      if (!person) continue;
      const waited = daysBetweenIso(centralTodayIso(new Date(letter.printedAt)), today);
      if (waited < followup) continue;
      notify(person, "physician_order.signature_pending", "Signed physician orders not back",
        `${person.fullName}: the renewal letter was printed ${waited} days ago and the signed copy has not been uploaded.`,
        "physician_order_request", letter.id,
        `physician_order.signature_pending:${letter.id}:${Math.floor(waited / followup)}`);
    }
    await persistMeta(this.store);
  }

  async rejectDocumentUpload(uploadId: string, reason?: string): Promise<void> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const upload = db.documentUploads.find(
      (u) => u.id === uploadId && u.agencyId === session.agencyId,
    );
    if (!upload) throw new Error("Upload not found.");
    accessibleIndividual(this.store, session, upload.individualId);
    if (!canTransitionUpload(upload.status, "rejected")) {
      throw new Error("This upload can no longer be rejected.");
    }
    upload.status = "rejected";
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: upload.id,
      actor: session.userId,
      action: "upload_rejected",
      detail: { reason: reason ?? "" },
    });
    await persistMeta(this.store);
  }

  async getAgencyAiSettings(): Promise<LocalAgencyAiSettings> {
    const session = assertSession(this.store);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const existing = db.agencyAiSettings.find(
      (s) => s.agencyId === session.agencyId,
    );
    if (existing) {
      return existing.customModel === undefined
        ? existing
        : { ...existing, model: existing.customModel ?? localDefaultAiModel(db) };
    }
    const row: LocalAgencyAiSettings = {
      agencyId: session.agencyId,
      aiProcessingEnabled: false,
      model: "gemini-2.5-flash",
      serviceAccountVerifiedAt: null,
      vertexProjectId: null,
    };
    db.agencyAiSettings.push(row);
    return row;
  }

  async operatorAiSetup(): Promise<OperatorAiSetup> {
    assertAiOperator(this.store);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const defaultModel = localDefaultAiModel(db);
    const nameOf = (id: string | null | undefined) =>
      id ? db.profiles.find((p) => p.id === id)?.fullName ?? null : null;
    return {
      platform: {
        defaultModel,
        lastCheckAt: null,
        lastCheckOk: null,
        lastCheckModel: null,
        lastCheckError: null,
        vertexProjectId: null,
        vertexLocation: null,
        draftingModel: db.platformAiSettings?.draftingModel ?? DEFAULT_DRAFTING_MODEL,
      },
      agencies: [...db.agencies]
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((agency) => {
          const row = db.agencyAiSettings.find((s) => s.agencyId === agency.id);
          const model = row?.customModel ?? null;
          return {
            agencyId: agency.id,
            name: agency.name,
            agencyCode: agency.agencyCode,
            enabled: Boolean(row?.aiProcessingEnabled),
            model,
            effectiveModel: model ?? defaultModel,
            authorizationConfirmedAt: row?.authorizationConfirmedAt ?? null,
            authorizationConfirmedByName: nameOf(row?.authorizationConfirmedBy),
            updatedAt: row?.updatedAt ?? null,
            updatedByName: nameOf(row?.updatedBy),
            noteDraftingEnabled: row?.noteDraftingEnabled === true,
            monthlyAiCapCents: row?.monthlyAiCapCents ?? DEFAULT_MONTHLY_AI_CAP_CENTS,
            // The demo drafter is not an AI and costs nothing.
            monthSpendMicroUsd: 0,
            monthDrafts: (db.aiNoteDrafts ?? []).filter((d) => d.agencyId === agency.id).length,
            monthDraftsSigned: (db.aiNoteDrafts ?? []).filter((d) => d.agencyId === agency.id && d.noteId).length,
          };
        }),
    };
  }

  async operatorSetAgencyNoteDrafting(input: OperatorNoteDraftingInput): Promise<void> {
    const session = assertAiOperator(this.store);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    if (!db.agencies.some((a) => a.id === input.agencyId)) throw new Error("Agency not found.");
    if (!Number.isFinite(input.monthlyCapCents) || input.monthlyCapCents < 0 || input.monthlyCapCents > 1_000_000) {
      throw new Error("Enter a monthly cap between $0 and $10,000.");
    }
    const row = db.agencyAiSettings.find((s) => s.agencyId === input.agencyId);
    if (input.enabled && !row?.aiProcessingEnabled) {
      throw new Error("Turn AI on for this agency (Google Cloud BAA and agency authorization) before turning on note drafting.");
    }
    const target = row ?? this.ensureLocalAiRow(input.agencyId);
    const from = { enabled: target.noteDraftingEnabled === true, cap: target.monthlyAiCapCents ?? DEFAULT_MONTHLY_AI_CAP_CENTS };
    target.noteDraftingEnabled = input.enabled;
    target.monthlyAiCapCents = Math.round(input.monthlyCapCents);
    target.updatedAt = new Date().toISOString();
    target.updatedBy = session.userId;
    recordAiChange(this.store, session.userId, input.agencyId, {
      note_drafting_enabled: { from: from.enabled, to: input.enabled },
      monthly_ai_cap_cents: { from: from.cap, to: target.monthlyAiCapCents },
    });
    await persistMeta(this.store);
  }

  async operatorSetDraftingModel(model: string): Promise<void> {
    const session = assertAiOperator(this.store);
    const valid = validateAiModel(model);
    if (!valid) throw new Error("Enter the drafting model.");
    const db = this.store.db;
    const from = db.platformAiSettings?.draftingModel ?? DEFAULT_DRAFTING_MODEL;
    db.platformAiSettings = { defaultModel: localDefaultAiModel(db), draftingModel: valid };
    recordAiChange(this.store, session.userId, null, { drafting_model: { from, to: valid } });
    await persistMeta(this.store);
  }

  private ensureLocalAiRow(agencyId: string): LocalAgencyAiSettings {
    const row: LocalAgencyAiSettings = {
      agencyId,
      aiProcessingEnabled: false,
      model: localDefaultAiModel(this.store.db),
      serviceAccountVerifiedAt: null,
      vertexProjectId: null,
    };
    this.store.db.agencyAiSettings.push(row);
    return row;
  }

  async getNoteDraftingStatus(): Promise<NoteDraftingStatus> {
    const session = assertSession(this.store);
    if (!canEnterShiftNotes(session.roleKey)) return { enabled: false, capReached: false, reason: "role" };
    const row = (this.store.db.agencyAiSettings ?? []).find((s) => s.agencyId === session.agencyId);
    // The demo workspace drafts with the deterministic (no-AI) drafter unless
    // the operator turned drafting off for the agency.
    return { enabled: row?.noteDraftingEnabled !== false, capReached: false };
  }

  async draftShiftNote(input: DraftShiftNoteInput): Promise<ShiftNoteDraft> {
    const session = assertSession(this.store);
    if (!canEnterShiftNotes(session.roleKey)) throw new Error(AI_DRAFT_MESSAGES.notAllowed);
    const status = await this.getNoteDraftingStatus();
    if (!status.enabled) throw new Error(AI_DRAFT_MESSAGES.off);
    if (wordCount(input.inputText) < MIN_DRAFT_INPUT_WORDS) throw new Error(AI_DRAFT_MESSAGES.tooShort);
    const person = accessibleIndividual(this.store, session, input.individualId);
    // A discharged person's chart is read-only (mirrors the edge function and ai_reserve_note_draft).
    if (isDischarged(person)) throw new Error(AI_DRAFT_MESSAGES.discharged);
    const db = this.store.db;
    const program = db.ispPrograms.find(
      (row) => row.id === input.programId && row.agencyId === session.agencyId && row.individualId === input.individualId,
    );
    if (!program || !ispProgramVisibleToStaff(program)) {
      throw new Error("Notes can only be drafted against an approved ISP program.");
    }
    const tasks = db.ispProgramTasks
      .filter((task) => task.programId === program.id)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((task) => ({
        id: task.id,
        title: task.title,
        instructions: task.instructions,
        measureTarget: task.measureTarget,
        levels: (db.ispScoringMethods.find((m) => m.id === (task.scoringMethodId || program.scoringMethodId))?.levels ?? [])
          .slice()
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .map((level) => ({ id: level.id, caption: level.caption })),
      }));
    const names = this.localDraftNames(session.agencyId, person);
    const ctx: DraftContext = {
      inputMode: input.inputMode,
      inputText: input.inputText,
      goal: program.goalService ?? "",
      tasks,
      pronoun: pronounFromSexCode(person.profile?.sex),
      names,
    };
    const plan = planDraft(ctx);
    const result = verifyDraft(deterministicRawDraft(plan), plan, ctx);
    const row: LocalAiNoteDraft = {
      id: `aid-${crypto.randomUUID().slice(0, 8)}`,
      agencyId: session.agencyId,
      individualId: person.id,
      programId: program.id,
      staffUserId: session.userId,
      status: "drafted",
      inputMode: input.inputMode,
      result,
      createdAt: new Date().toISOString(),
      noteId: null,
      usedAt: null,
      finalSummary: null,
    };
    db.aiNoteDrafts = [...(db.aiNoteDrafts ?? []), row];
    return { ...result, draftId: row.id, model: LOCAL_DEMO_MODEL };
  }

  /**
   * The drafting scrubber's name list (mirrors collectNames in the
   * draft-shift-note edge function): this person and their cover page, every
   * other individual of the agency with their goes-by name (same house →
   * roommate, else peer), and every staff member.
   */
  private localDraftNames(agencyId: string, person: (typeof this.store.db.individuals)[number]): NameEntry[] {
    const db = this.store.db;
    const roleFor = (row: (typeof db.individuals)[number]) =>
      row.id === person.id ? ("individual" as const) : person.siteId && row.siteId === person.siteId ? ("roommate" as const) : ("peer" as const);
    return [
      { name: person.fullName, role: "individual" as const },
      ...(person.profile?.goesBy ? [{ name: person.profile.goesBy, role: "individual" as const }] : []),
      ...(person.profile?.guardians ?? []).map((g) => ({ name: g.name, role: "family" as const })),
      ...(person.profile?.serviceCoordinator ? [{ name: person.profile.serviceCoordinator, role: "contact" as const }] : []),
      ...(person.profile?.providerContacts ?? []).map((c) => ({ name: c.name, role: "contact" as const })),
      ...db.individuals
        .filter((row) => row.agencyId === agencyId && row.id !== person.id)
        .flatMap((row) => [
          { name: row.fullName, role: roleFor(row) },
          ...(row.profile?.goesBy ? [{ name: row.profile.goesBy, role: roleFor(row) }] : []),
        ]),
      ...db.memberships
        .filter((m) => m.agencyId === agencyId)
        .map((m) => ({ name: db.profiles.find((p) => p.id === m.userId)?.fullName ?? "", role: "staff" as const })),
    ].filter((n) => n.name);
  }

  async checkNoteNames(input: NoteNameCheckInput): Promise<NameRole[]> {
    const session = assertSession(this.store);
    if (!canEnterShiftNotes(session.roleKey)) return [];
    const person = accessibleIndividual(this.store, session, input.individualId);
    return findNames(input.text.slice(0, 8000), this.localDraftNames(session.agencyId, person));
  }

  async operatorSetPlatformAi(defaultModel: string): Promise<void> {
    const session = assertAiOperator(this.store);
    const model = validateAiModel(defaultModel);
    if (!model) throw new Error("Enter the default model.");
    const db = this.store.db;
    const from = localDefaultAiModel(db);
    db.platformAiSettings = { defaultModel: model };
    recordAiChange(this.store, session.userId, null, { default_model: { from, to: model } });
    await persistMeta(this.store);
  }

  async operatorSetAgencyAi(input: OperatorAgencyAiInput): Promise<void> {
    const session = assertAiOperator(this.store);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    if (!db.agencies.some((a) => a.id === input.agencyId)) throw new Error("Agency not found.");
    const model = validateAiModel(input.model);
    let row = db.agencyAiSettings.find((s) => s.agencyId === input.agencyId);
    const wasEnabled = Boolean(row?.aiProcessingEnabled);
    const turningOn = input.enabled && !wasEnabled;
    if (turningOn && !input.authorizationConfirmed) throw new Error(AI_CONFIRM_REQUIRED);
    if (!row) {
      row = {
        agencyId: input.agencyId,
        aiProcessingEnabled: false,
        model: localDefaultAiModel(db),
        serviceAccountVerifiedAt: null,
        vertexProjectId: null,
      };
      db.agencyAiSettings.push(row);
    }
    const fromModel = row.customModel ?? null;
    const now = new Date().toISOString();
    row.aiProcessingEnabled = input.enabled;
    row.customModel = model;
    row.model = model ?? localDefaultAiModel(db);
    row.updatedAt = now;
    row.updatedBy = session.userId;
    if (turningOn) {
      row.authorizationConfirmedAt = now;
      row.authorizationConfirmedBy = session.userId;
    }
    recordAiChange(this.store, session.userId, input.agencyId, {
      enabled: { from: wasEnabled, to: input.enabled },
      model: { from: fromModel, to: model },
      authorization_confirmed: turningOn,
    });
    await persistMeta(this.store);
  }

  async operatorCheckAiConnection(): Promise<AiConnectionCheck> {
    assertAiOperator(this.store);
    // The local demo has no service account and never pretends to reach Google.
    return {
      ok: false,
      error: "This is the local demo: no Google Cloud service account is connected. Check the connection on the hosted app.",
    };
  }

  async setAgencyAiSettings(input: {
    enabled: boolean;
    model: string;
  }): Promise<LocalAgencyAiSettings> {
    const session = assertSession(this.store);
    // Model + enabled flag only — no credential is EVER stored here.
    assertPlatformOperator(session);
    if (!input.model.trim()) throw new Error("A model name is required.");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    let row = db.agencyAiSettings.find((s) => s.agencyId === session.agencyId);
    if (!row) {
      row = {
        agencyId: session.agencyId,
        aiProcessingEnabled: false,
        model: "gemini-2.5-flash",
        serviceAccountVerifiedAt: null,
        vertexProjectId: null,
      };
      db.agencyAiSettings.push(row);
    }
    row.aiProcessingEnabled = input.enabled;
    row.model = input.model.trim();
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: null,
      actor: session.userId,
      action: "ai_settings_changed",
      detail: { enabled: input.enabled, model: row.model },
    });
    await persistMeta(this.store);
    return row;
  }

  async verifyAiServiceAccount(): Promise<{
    ok: boolean;
    projectId?: string;
    error?: string;
  }> {
    // Local/demo has no service account — simulate a successful
    // verification so the settings screen can exercise the flow. Hosted
    // calls the extract-pcsp verify action instead.
    const session = assertSession(this.store);
    assertPlatformOperator(session);
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    let row = db.agencyAiSettings.find((s) => s.agencyId === session.agencyId);
    if (!row) {
      row = {
        agencyId: session.agencyId,
        aiProcessingEnabled: false,
        model: "gemini-2.5-flash",
        serviceAccountVerifiedAt: null,
        vertexProjectId: null,
      };
      db.agencyAiSettings.push(row);
    }
    row.serviceAccountVerifiedAt = new Date().toISOString();
    row.vertexProjectId = "demo-project";
    await persistMeta(this.store);
    return { ok: true, projectId: "demo-project" };
  }

  async addTrackableItem(input: {
    extractionId: string;
    itemType: TrackableItemType;
    title: string;
    detail?: Record<string, unknown>;
    dueDate?: string | null;
    needsHumanCheck?: boolean;
  }): Promise<TrackableItem> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const extraction = db.documentExtractions.find(
      (e) => e.id === input.extractionId && e.agencyId === session.agencyId,
    );
    if (!extraction) throw new Error("Extraction not found.");
    this.assertExtractionAccess(session, extraction.id);
    if (input.dueDate) assertCalendarDate(input.dueDate, "Use a valid due date.");
    if (!input.title.trim()) throw new Error("A title is required.");
    const item: TrackableItem = {
      id: crypto.randomUUID(),
      agencyId: session.agencyId,
      extractionId: input.extractionId,
      itemType: input.itemType,
      title: input.title.trim(),
      detail: input.detail ?? {},
      dueDate: input.dueDate ?? null,
      confidence: null,
      needsHumanCheck: input.needsHumanCheck ?? false,
      status: "proposed",
    };
    db.documentTrackableItems.push(item);
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: extraction.uploadId,
      actor: session.userId,
      action: "item_added",
      detail: { item_id: item.id, title: item.title },
    });
    await persistMeta(this.store);
    return item;
  }

  async removeTrackableItem(itemId: string): Promise<TrackableItem> {
    const session = assertSession(this.store);
    assertCan(session, "documents.review");
    ensureDocumentCollections(this.store);
    const db = this.store.db;
    const item = db.documentTrackableItems.find(
      (i) => i.id === itemId && i.agencyId === session.agencyId,
    );
    if (!item) throw new Error("Trackable item not found.");
    this.assertExtractionAccess(session, item.extractionId);
    if (item.status !== "proposed" && item.status !== "edited") {
      throw new Error("Only proposed or edited items can be removed.");
    }
    item.status = "removed";
    const extraction = db.documentExtractions.find(
      (e) => e.id === item.extractionId,
    );
    logDocumentAudit(this.store, {
      agencyId: session.agencyId,
      uploadId: extraction?.uploadId ?? null,
      actor: session.userId,
      action: "item_removed",
      detail: { item_id: itemId },
    });
    await persistMeta(this.store);
    return item;
  }
}

function weekRangeLabel(weekStart: string): string {
  const MONTHS = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun",
    "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const [y, m, d] = weekStart.split("-").map(Number);
  const end = new Date(Date.UTC(y, m - 1, d));
  end.setUTCDate(end.getUTCDate() + 6);
  const em = end.getUTCMonth() + 1;
  const ed = end.getUTCDate();
  return `${MONTHS[m - 1]} ${d} – ${MONTHS[em - 1]} ${ed}`;
}

/** Sessionless local-demo path used by the site kiosk after a clock-in. */
export async function recordKioskLateClockIn(input: {
  agencyId: string;
  staffId: string;
  siteId: string | null;
  scheduledStart: string;
  punchedAt: string;
  sourceKey: string;
}): Promise<void> {
  await hydrate();
  await new LocalApi(browserStore).noteKioskLateClockIn(input);
}

export function createLocalApi(store?: MemoryStore) {
  return new LocalApi(store);
}

export { browserStore };
