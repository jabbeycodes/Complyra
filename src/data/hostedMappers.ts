import { agencyDay } from "./agencyDay";
import { normalizeReminders } from "./appointmentReminders";
import type { Appointment } from "./appointments";
import type {
  DelegationForm,
  IndividualRecord,
  MedicationOrder,
  MedicationReconciliation,
  MedicationReconciliationItem,
} from "./types";
import { blankDelegationForm, DELEGATION_ROSTER_ROWS } from "./types";
import type {
  IndividualProfile,
  ObligationItem,
  ObligationSignature,
  ClinicalRenewal,
  ClinicalEvidenceKind,
} from "./planStack";
import type {
  ChartFile,
  ChartFileKind,
  Medication,
  MedicationDelivery,
  TrainingChecklist,
  TrainingLine,
} from "./chart";
import type {
  AdaptiveEquipment,
  EquipmentMonthLog,
  EmergencyDrill,
  HomeSafetyReport,
  SafetyLine,
} from "./monthlyChecks";
import type { SiteReview, SiteReviewLine } from "./siteReview";
import { normalizeCodeStatus } from "./planStack";
import { normalizeReadinessExclusions } from "./readinessExclusions";

type Row = Record<string, unknown>;

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function strOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function num(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function bool(value: unknown): boolean {
  return value === true;
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  return value.slice(0, 10);
}

function isoDateTime(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function jsonLines<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** Db row -> ObligationItem. */
/*
 * The *_COLUMNS lists are what the workspace load downloads for the mapper
 * below each of them. A mapper that starts to read a column needs it there.
 */
export const OBLIGATION_COLUMNS =
  "id, agency_id, individual_id, kind, mode, title, detail, source_page, document_version_id, enabled, frequency, shift_periods, expires_on, created_from, inventory_state, proposed, delegating_rn_user_id, rn_signed_at, rn_signature_name, rn_signature_mark, discontinued_at, discontinue_file_id, discontinue_title, delegation_form";
export function mapObligation(row: Row): ObligationItem {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    kind: (row.kind as ObligationItem["kind"]) ?? "protocol",
    mode: (row.mode as ObligationItem["mode"]) ?? "required",
    title: str(row.title),
    detail: str(row.detail),
    sourcePage: typeof row.source_page === "number" ? row.source_page : null,
    documentVersionId: strOrNull(row.document_version_id),
    enabled: bool(row.enabled),
    frequency: str(row.frequency) || "On plan update",
    shiftPeriods: stringArray(row.shift_periods),
    expiresOn: isoDate(row.expires_on),
    createdFrom: (row.created_from as ObligationItem["createdFrom"]) ?? "manual",
    inventoryState: (row.inventory_state as ObligationItem["inventoryState"]) ?? "present",
    proposed: bool(row.proposed),
    delegatingRnUserId: strOrNull(row.delegating_rn_user_id),
    rnSignedAt: isoDateTime(row.rn_signed_at),
    rnSignatureName: strOrNull(row.rn_signature_name),
    rnSignatureMark: strOrNull(row.rn_signature_mark),
    discontinuedAt: isoDateTime(row.discontinued_at),
    discontinueFileId: strOrNull(row.discontinue_file_id),
    discontinueTitle: strOrNull(row.discontinue_title),
    // LIFEPATH-P3 (delegation forms): delegation_form jsonb -> DelegationForm.
    delegationForm: mapDelegationForm(row.delegation_form),
  };
}

/** LIFEPATH-P3 (delegation forms): sanitize the delegation_form jsonb column. */
export function mapDelegationForm(value: unknown): DelegationForm | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const form = blankDelegationForm(
    raw.templateVersion === "complyrer_improved" ? "complyrer_improved" : "lifepath_exact",
  );
  form.purpose = str(raw.purpose);
  form.procedures = str(raw.procedures);
  form.observeReportDo = str(raw.observeReportDo);
  form.nonTransferableAcknowledged = Boolean(raw.nonTransferableAcknowledged);
  form.inspectionInterval = str(raw.inspectionInterval) || form.inspectionInterval;
  form.reviewDate = isoDate(raw.reviewDate);
  form.inspectionCadence = strOrNull(raw.inspectionCadence);
  form.rescindReason =
    raw.rescindReason === "health_status_change" || raw.rescindReason === "other"
      ? raw.rescindReason
      : null;
  form.rescindExplanation = str(raw.rescindExplanation);
  const prof = (raw.instructingProfessional ?? {}) as Record<string, unknown>;
  form.instructingProfessional = {
    name: str(prof.name),
    title: str(prof.title),
    signedAt: isoDateTime(prof.signedAt),
    contactNumber: str(prof.contactNumber),
  };
  const rn = (raw.delegatingRn ?? {}) as Record<string, unknown>;
  form.delegatingRn = {
    name: str(rn.name),
    signatureName: strOrNull(rn.signatureName),
    dateSigned: isoDate(rn.dateSigned),
    contactNumber: str(rn.contactNumber),
  };
  const rows = Array.isArray(raw.roster) ? raw.roster : [];
  form.roster = Array.from({ length: DELEGATION_ROSTER_ROWS }, (_, i) => {
    const r = (rows[i] ?? {}) as Record<string, unknown>;
    return {
      printName: str(r.printName),
      title: str(r.title),
      staffUserId: strOrNull(r.staffUserId),
      staffSignature: strOrNull(r.staffSignature),
      signatureName: strOrNull(r.signatureName),
      signedAt: isoDateTime(r.signedAt),
      rescindedDate: isoDate(r.rescindedDate),
      initials: strOrNull(r.initials),
      competency: Array.isArray(r.competency)
        ? (r.competency as unknown[]).filter((c): c is string => typeof c === "string")
        : [],
    };
  });
  return form;
}

/** Partial obligation edits -> db column patch. */
export function obligationPatch(patch: Partial<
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
>): Row {
  const out: Row = {};
  if (patch.title !== undefined) out.title = patch.title;
  if (patch.detail !== undefined) out.detail = patch.detail;
  if (patch.mode !== undefined) out.mode = patch.mode;
  if (patch.enabled !== undefined) out.enabled = patch.enabled;
  if (patch.frequency !== undefined) out.frequency = patch.frequency;
  if (patch.shiftPeriods !== undefined) out.shift_periods = patch.shiftPeriods;
  if (patch.inventoryState !== undefined) out.inventory_state = patch.inventoryState;
  if (patch.proposed !== undefined) out.proposed = patch.proposed;
  return out;
}

export const OBLIGATION_SIGNATURE_COLUMNS =
  "id, agency_id, obligation_id, user_id, staff_name, opened_at, signed_at, signature_name, signature_mark";
export function mapObligationSignature(row: Row): ObligationSignature {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    obligationId: str(row.obligation_id),
    userId: str(row.user_id),
    staffName: str(row.staff_name),
    openedAt: isoDateTime(row.opened_at),
    signedAt: isoDateTime(row.signed_at),
    signatureName: strOrNull(row.signature_name),
    signatureMark: strOrNull(row.signature_mark),
  };
}

export const CLINICAL_RENEWAL_COLUMNS =
  "id, agency_id, individual_id, kind, title, interval_months, last_uploaded_on, next_due_on, last_document_title, last_evidence_kind, file_id";
export function mapClinicalRenewal(row: Row): ClinicalRenewal {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    kind: (row.kind as ClinicalRenewal["kind"]) ?? "annual_physical",
    title: str(row.title),
    intervalMonths: num(row.interval_months, 12),
    lastUploadedOn: isoDate(row.last_uploaded_on),
    nextDueOn: isoDate(row.next_due_on) ?? "",
    lastDocumentTitle: strOrNull(row.last_document_title),
    lastEvidenceKind: (row.last_evidence_kind as ClinicalEvidenceKind) ?? null,
    fileId: strOrNull(row.file_id),
  };
}

export function mapChartFile(row: Row): ChartFile {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    kind: (row.kind as ChartFileKind) ?? "other",
    name: str(row.name),
    mime: str(row.mime) || "application/pdf",
    storagePath: str(row.storage_path),
    renewalId: (row.renewal_id as string | null) ?? null,
    evidenceKind: (row.evidence_kind as string | null) ?? null,
    title: (row.title as string | null) ?? null,
    uploadedOn: row.created_at ? agencyDay(str(row.created_at)) : null,
  };
}

function clock(value: unknown): string {
  const raw = str(value);
  const match = raw.match(/^(\d{1,2}):(\d{2})/);
  if (!match) return raw.slice(0, 5);
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

export function mapAppointment(row: Row): Appointment {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    startsOn: isoDate(row.starts_on) ?? "",
    startTime: clock(row.start_time),
    endTime: clock(row.end_time),
    timezone: str(row.timezone) || "America/Chicago",
    consultant: str(row.consultant),
    specialty: str(row.specialty),
    reason: str(row.reason),
    visitAddress: str(row.visit_address),
    createdBy: str(row.created_by),
    createdByName: str(row.created_by_name),
    createdAt: isoDateTime(row.created_at) ?? "",
    updatedBy: str(row.updated_by),
    updatedByName: str(row.updated_by_name),
    updatedAt: isoDateTime(row.updated_at) ?? "",
    deletedBy: str(row.deleted_by),
    deletedByName: str(row.deleted_by_name),
    deletedAt: isoDateTime(row.deleted_at),
    completedBy: str(row.completed_by),
    completedByName: str(row.completed_by_name),
    completedAt: isoDateTime(row.completed_at),
    visitComments: str(row.visit_comments),
    consultationFileId: strOrNull(row.consultation_file_id),
    reminders: normalizeReminders(row.reminders),
    followUpForFormId: strOrNull(row.follow_up_for_form_id),
  };
}

export function mapConsultationForm(
  row: Row,
): import("./consultationForms").ConsultationForm {
  const followUp = row.follow_up_required;
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    appointmentId: str(row.appointment_id),
    reasonForVisit: str(row.reason_for_visit),
    findings: str(row.findings),
    ordersAndChanges: str(row.orders_and_changes),
    medicationChanges: str(row.medication_changes),
    comments: str(row.comments),
    followUpRequired: typeof followUp === "boolean" ? followUp : null,
    followUpDate: isoDate(row.follow_up_date),
    followUpDetails: str(row.follow_up_details),
    providerName: str(row.provider_name),
    providerSignature: strOrNull(row.provider_signature),
    signedOn: isoDate(row.signed_on),
    status: str(row.status) === "signed" ? "signed" : "draft",
    filledBy: str(row.filled_by),
    filledByName: str(row.filled_by_name),
    signedBy: str(row.signed_by),
    signedByName: str(row.signed_by_name),
    signedAt: isoDateTime(row.signed_at),
    createdAt: isoDateTime(row.created_at) ?? "",
    updatedByName: str(row.updated_by_name),
    updatedAt: isoDateTime(row.updated_at) ?? "",
  };
}

export const MEDICATION_COLUMNS =
  "id, agency_id, individual_id, name, strength, kind, controlled, controlled_since, pills_per_day, remaining_pills, last_delivery_on, last_countdown_on, count_unknown_at, count_unknown_by, count_unknown_reason, source_order_id, prescription_file_id, route, directions";
export function mapMedication(row: Row): Medication {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    name: str(row.name),
    strength: str(row.strength),
    kind: (row.kind as Medication["kind"]) ?? "scheduled",
    controlled: bool(row.controlled),
    controlledSince: strOrNull(row.controlled_since),
    pillsPerDay: num(row.pills_per_day),
    remainingPills: num(row.remaining_pills),
    lastDeliveryOn: isoDate(row.last_delivery_on),
    lastCountdownOn: isoDate(row.last_countdown_on),
    countUnknownAt: strOrNull(row.count_unknown_at),
    countUnknownBy: strOrNull(row.count_unknown_by),
    countUnknownReason: strOrNull(row.count_unknown_reason),
    sourceOrderId: strOrNull(row.source_order_id),
    prescriptionFileId: strOrNull(row.prescription_file_id),
    route: strOrNull(row.route),
    directions: strOrNull(row.directions),
  };
}

export function mapMedicationOrder(row: Row): MedicationOrder {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    medicationName: str(row.medication_name),
    dose: str(row.dose),
    route: str(row.route),
    schedule: str(row.schedule),
    scheduleTimes: stringArray(row.schedule_times),
    isPrn: bool(row.is_prn),
    startDate: isoDate(row.start_date) ?? "",
    endReviewDate: isoDate(row.end_review_date),
    prescriberName: str(row.prescriber_name),
    reason: str(row.reason),
    status: (row.status as MedicationOrder["status"]) ?? "draft",
    medicationId: strOrNull(row.medication_id),
    createdBy: strOrNull(row.created_by),
    createdByName: str(row.created_by_name),
    activatedBy: strOrNull(row.activated_by),
    activatedByName: str(row.activated_by_name),
    activatedAt: isoDateTime(row.activated_at),
    discontinuedBy: strOrNull(row.discontinued_by),
    discontinuedByName: str(row.discontinued_by_name),
    discontinuedAt: isoDateTime(row.discontinued_at),
    discontinueReason: str(row.discontinue_reason),
    allergyOverrideReason: str(row.allergy_override_reason),
    allergyOverrideBy: strOrNull(row.allergy_override_by),
    allergyOverrideByName: str(row.allergy_override_by_name),
    allergyOverrideAt: isoDateTime(row.allergy_override_at),
    allergyOverrideAllergens: stringArray(row.allergy_override_allergens),
    discardedBy: strOrNull(row.discarded_by),
    discardedByName: str(row.discarded_by_name),
    discardedAt: isoDateTime(row.discarded_at),
    discardReason: str(row.discard_reason),
    prescriptionFileId: strOrNull(row.prescription_file_id),
    source: row.source === "pcsp" ? "pcsp" : "manual",
    sourceItemId: strOrNull(row.source_item_id),
    createdAt: isoDateTime(row.created_at) ?? "",
    updatedAt: isoDateTime(row.updated_at) ?? "",
  };
}

export function mapMedicationReconciliation(row: Row): MedicationReconciliation {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    trigger: (row.trigger as MedicationReconciliation["trigger"]) ?? "admission",
    status: (row.status as MedicationReconciliation["status"]) ?? "in_progress",
    startedBy: strOrNull(row.started_by),
    startedByName: str(row.started_by_name),
    startedAt: isoDateTime(row.started_at) ?? "",
    signedOffBy: strOrNull(row.signed_off_by),
    signedOffByName: str(row.signed_off_by_name),
    signedOffAt: isoDateTime(row.signed_off_at),
    signOffNote: str(row.sign_off_note),
    createdAt: isoDateTime(row.created_at) ?? "",
    updatedAt: isoDateTime(row.updated_at) ?? "",
  };
}

export function mapMedicationReconciliationItem(
  row: Row,
): MedicationReconciliationItem {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    reconciliationId: str(row.reconciliation_id),
    orderId: strOrNull(row.order_id),
    medicationId: strOrNull(row.medication_id),
    medicationLabel: str(row.medication_label),
    decision: (row.decision as MedicationReconciliationItem["decision"]) ?? "continue",
    discrepancy: bool(row.discrepancy),
    note: str(row.note),
    createdAt: isoDateTime(row.created_at) ?? "",
    updatedAt: isoDateTime(row.updated_at) ?? "",
  };
}

export function mapMedicationDelivery(row: Row): MedicationDelivery {
  return {
    id: str(row.id),
    medicationId: str(row.medication_id),
    countedOn: isoDate(row.counted_on) ?? "",
    // The table's created_at is the auditable moment the count was
    // recorded — the countdown baseline's effective timestamp.
    countedAt: isoDateTime(row.created_at),
    remainingPills: num(row.remaining_pills),
    pillsPerDay: num(row.pills_per_day),
    recordedBy: str(row.recorded_by),
    expectedPills:
      row.expected_pills === null || row.expected_pills === undefined
        ? null
        : num(row.expected_pills),
    varianceReason: row.variance_reason ? str(row.variance_reason) : null,
  };
}

export const TRAINING_CHECKLIST_COLUMNS =
  "id, agency_id, individual_id, staff_user_id, staff_name, document_version_id, items, staff_signed_at, staff_signature_name, hm_signed_at, hm_signature_name";
export function mapTrainingChecklist(row: Row): TrainingChecklist {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    staffUserId: str(row.staff_user_id),
    staffName: str(row.staff_name),
    documentVersionId: strOrNull(row.document_version_id),
    items: jsonLines<TrainingLine>(row.items).map((line) => ({
      id: str(line.id),
      title: str(line.title),
      initialedAt: line.initialedAt ?? null,
    })),
    staffSignedAt: isoDateTime(row.staff_signed_at),
    staffSignatureName: strOrNull(row.staff_signature_name),
    hmSignedAt: isoDateTime(row.hm_signed_at),
    hmSignatureName: strOrNull(row.hm_signature_name),
  };
}

export function mapAdaptiveEquipment(row: Row): AdaptiveEquipment {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    individualId: str(row.individual_id),
    name: str(row.name),
    source: (row.source as AdaptiveEquipment["source"]) ?? "manual",
    active: bool(row.active),
  };
}

export const EQUIPMENT_MONTH_LOG_COLUMNS =
  "id, equipment_id, month_key, checked_on, initials, checked_by_user_id, comments";
export function mapEquipmentMonthLog(row: Row): EquipmentMonthLog {
  return {
    id: str(row.id),
    equipmentId: str(row.equipment_id),
    monthKey: str(row.month_key),
    checkedOn: isoDate(row.checked_on),
    initials: strOrNull(row.initials),
    checkedByUserId: strOrNull(row.checked_by_user_id),
    comments: str(row.comments),
  };
}

export const EMERGENCY_DRILL_COLUMNS =
  "id, agency_id, site_id, month_key, drill_type, date, time, evac_time, leader_name, participants, awake_or_sleep";
export function mapEmergencyDrill(row: Row): EmergencyDrill {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    siteId: str(row.site_id),
    monthKey: str(row.month_key),
    drillType: (row.drill_type as EmergencyDrill["drillType"]) ?? "fire",
    date: isoDate(row.date),
    time: strOrNull(row.time),
    evacTime: strOrNull(row.evac_time),
    leaderName: strOrNull(row.leader_name),
    participants: str(row.participants),
    awakeOrSleep: (row.awake_or_sleep as EmergencyDrill["awakeOrSleep"]) ?? "",
  };
}

export const HOME_SAFETY_REPORT_COLUMNS = "id, agency_id, site_id, month_key, lines";
export function mapHomeSafetyReport(row: Row): HomeSafetyReport {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    siteId: str(row.site_id),
    monthKey: str(row.month_key),
    lines: jsonLines<SafetyLine>(row.lines).map((line) => ({
      key: line.key,
      dateChecked: line.dateChecked ?? null,
      location: str(line.location),
      temp: str(line.temp),
      extra: str(line.extra),
      checkedBy: line.checkedBy ?? null,
      signature: line.signature ?? null,
    })),
  };
}

export function mapSiteReview(row: Row): SiteReview {
  return {
    id: str(row.id),
    agencyId: str(row.agency_id),
    siteId: str(row.site_id),
    reviewerName: str(row.reviewer_name),
    supportCoordinator: str(row.support_coordinator),
    reviewedOn: isoDate(row.reviewed_on) ?? "",
    providerOwnedControlled:
      row.provider_owned_controlled === null ? null : bool(row.provider_owned_controlled),
    heightenedScrutiny:
      row.heightened_scrutiny === null ? null : bool(row.heightened_scrutiny),
    meetsIndividualNeeds:
      row.meets_individual_needs === null ? null : bool(row.meets_individual_needs),
    part2Verified: bool(row.part2_verified),
    lines: jsonLines<SiteReviewLine>(row.lines).map((line) => ({
      id: str(line.id),
      status: line.status ?? "unchecked",
      comment: str(line.comment),
    })),
    updatedAt: isoDateTime(row.updated_at) ?? new Date().toISOString(),
  };
}

/** Individual profile jsonb -> normalized IndividualProfile for a person. */
export function profileFromRow(
  person: Pick<IndividualRecord, "id" | "fullName" | "dateOfBirth">,
  row: Row | null,
): Partial<IndividualProfile> | null {
  if (!row) return null;
  const stored = (row.profile ?? {}) as Partial<IndividualProfile>;
  return {
    legalName: typeof stored.legalName === "string" ? stored.legalName : person.fullName,
    goesBy: typeof stored.goesBy === "string" ? stored.goesBy : person.fullName.split(" ")[0] ?? person.fullName,
    dmhId: typeof stored.dmhId === "string" ? stored.dmhId : "",
    diagnosis: typeof stored.diagnosis === "string" ? stored.diagnosis : "",
    waiver: typeof stored.waiver === "string" ? stored.waiver : "",
    address: typeof stored.address === "string" ? stored.address : "",
    phone: typeof stored.phone === "string" ? stored.phone : "",
    language: typeof stored.language === "string" ? stored.language : "English",
    implementationStart: typeof stored.implementationStart === "string" ? stored.implementationStart : "",
    implementationEnd: typeof stored.implementationEnd === "string" ? stored.implementationEnd : "",
    serviceCoordinator: typeof stored.serviceCoordinator === "string" ? stored.serviceCoordinator : "",
    guardians: Array.isArray(stored.guardians) ? stored.guardians : [],
    providerContacts: Array.isArray(stored.providerContacts) ? stored.providerContacts : [],
    sex: (stored.sex as IndividualProfile["sex"]) ?? "",
    medicaidStatus: (stored.medicaidStatus as IndividualProfile["medicaidStatus"]) ?? "",
    specializedDiet: typeof stored.specializedDiet === "string" ? stored.specializedDiet : "",
    specializedMedical: typeof stored.specializedMedical === "string" ? stored.specializedMedical : "",
    behaviorSupports: typeof stored.behaviorSupports === "string" ? stored.behaviorSupports : "",
    dailyActivities: typeof stored.dailyActivities === "string" ? stored.dailyActivities : "",
    visitHours: typeof stored.visitHours === "string" ? stored.visitHours : "",
    enrolledOn: typeof stored.enrolledOn === "string" ? stored.enrolledOn : "",
    allergies: Array.isArray(stored.allergies) ? stored.allergies : [],
    allergiesStamp: stored.allergiesStamp ?? null,
    // T521: the D63 Not-applicable records. Dropping them here meant the
    // readiness score never saw an N/A the server had stored.
    readinessExclusions: normalizeReadinessExclusions(stored.readinessExclusions),
    // T520: admission details captured once at intake (data/admission.ts).
    medicaidNumber: typeof stored.medicaidNumber === "string" ? stored.medicaidNumber : "",
    fundingSource: typeof stored.fundingSource === "string" ? stored.fundingSource : "",
    mobility: typeof stored.mobility === "string" ? stored.mobility : "",
    communication: typeof stored.communication === "string" ? stored.communication : "",
    risks: typeof stored.risks === "string" ? stored.risks : "",
    // T689: printed on the emergency sheet.
    codeStatus: normalizeCodeStatus(stored.codeStatus),
    codeStatusNote: typeof stored.codeStatusNote === "string" ? stored.codeStatusNote : "",
  };
}
