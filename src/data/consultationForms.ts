/**
 * Fillable consultation packets. The packet's write-in sections (reason,
 * findings, orders and changes, follow-up, provider signature and date) as
 * a record saved to the appointment — hosted: public.appointment_consultations.
 *
 * Draft until signed; a signed form is final (the database refuses edits).
 * How the provider signs and whether findings are required come from the
 * agency's rules (health.consultation_signature / _require_findings).
 */
import { assertCalendarDate } from "./access";
import type { Appointment } from "./appointments";
import type { OperatingRules } from "./rules";

export type ConsultationFormStatus = "draft" | "signed";

/** The fields staff or the provider's office fill in. */
export interface ConsultationFormFields {
  reasonForVisit: string;
  findings: string;
  ordersAndChanges: string;
  medicationChanges: string;
  comments: string;
  /** null = not answered yet. */
  followUpRequired: boolean | null;
  followUpDate: string | null;
  followUpDetails: string;
  providerName: string;
  /** PNG data URL of a drawn signature; null when typed or not signed yet. */
  providerSignature: string | null;
  signedOn: string | null;
}

export interface ConsultationForm extends ConsultationFormFields {
  id: string;
  agencyId: string;
  individualId: string;
  appointmentId: string;
  status: ConsultationFormStatus;
  filledBy: string;
  filledByName: string;
  signedBy: string;
  signedByName: string;
  signedAt: string | null;
  createdAt: string;
  updatedByName: string;
  updatedAt: string;
}

export type SaveConsultationFormInput = ConsultationFormFields & {
  appointmentId: string;
  /** "draft" saves; "signed" signs (final). */
  status: ConsultationFormStatus;
};

export type ConsultationRules = Pick<
  OperatingRules,
  "consultationSignature" | "consultationRequireFindings"
>;

const LIMITS: Partial<Record<keyof ConsultationFormFields, number>> = {
  reasonForVisit: 4000,
  findings: 8000,
  ordersAndChanges: 8000,
  medicationChanges: 8000,
  comments: 8000,
  followUpDetails: 4000,
  providerName: 200,
};

const LABELS: Record<string, string> = {
  reasonForVisit: "Reason for visit",
  findings: "Findings",
  ordersAndChanges: "Orders and changes",
  medicationChanges: "Medication changes",
  comments: "Comments",
  followUpDetails: "Follow-up details",
  providerName: "Provider name",
};

export function blankConsultationFields(reason = ""): ConsultationFormFields {
  return {
    reasonForVisit: reason,
    findings: "",
    ordersAndChanges: "",
    medicationChanges: "",
    comments: "",
    followUpRequired: null,
    followUpDate: null,
    followUpDetails: "",
    providerName: "",
    providerSignature: null,
    signedOn: null,
  };
}

/** The editable fields of a saved form (for re-opening a draft). */
export function consultationFieldsOf(form: ConsultationForm): ConsultationFormFields {
  return {
    reasonForVisit: form.reasonForVisit,
    findings: form.findings,
    ordersAndChanges: form.ordersAndChanges,
    medicationChanges: form.medicationChanges,
    comments: form.comments,
    followUpRequired: form.followUpRequired,
    followUpDate: form.followUpDate,
    followUpDetails: form.followUpDetails,
    providerName: form.providerName,
    providerSignature: form.providerSignature,
    signedOn: form.signedOn,
  };
}

/**
 * Trim and check the fields. Drafts only need valid shapes; signing also
 * needs the provider's name, the date, the signature the agency requires,
 * a follow-up answer, and findings when the agency requires them.
 */
export function validateConsultationForm(
  input: SaveConsultationFormInput,
  rules: ConsultationRules,
): SaveConsultationFormInput {
  const text = (value: string) => value.trim();
  const next: SaveConsultationFormInput = {
    ...input,
    reasonForVisit: text(input.reasonForVisit),
    findings: text(input.findings),
    ordersAndChanges: text(input.ordersAndChanges),
    medicationChanges: text(input.medicationChanges),
    comments: text(input.comments),
    followUpDetails: text(input.followUpDetails),
    providerName: text(input.providerName),
    followUpDate: input.followUpRequired ? input.followUpDate || null : null,
    providerSignature: input.providerSignature || null,
    signedOn: input.signedOn || null,
  };
  for (const [key, limit] of Object.entries(LIMITS)) {
    const value = next[key as keyof ConsultationFormFields];
    if (typeof value === "string" && value.length > (limit ?? Infinity)) {
      throw new Error(`${LABELS[key]} is too long.`);
    }
  }
  if (next.followUpDate) assertCalendarDate(next.followUpDate, "Enter a valid follow-up date.");
  if (next.signedOn) assertCalendarDate(next.signedOn, "Enter a valid signature date.");
  if (next.providerSignature && !next.providerSignature.startsWith("data:image/png;base64,")) {
    throw new Error("The signature could not be read. Clear it and sign again.");
  }
  if (next.status === "signed") {
    const missing = signingGaps(next, rules);
    if (missing.length) throw new Error(`Before signing, add: ${missing.join(", ")}.`);
  }
  return next;
}

/** What is still needed before the form can be signed (empty = ready). */
export function signingGaps(
  fields: ConsultationFormFields,
  rules: ConsultationRules,
): string[] {
  const gaps: string[] = [];
  if (rules.consultationRequireFindings && !fields.findings.trim()) gaps.push("findings");
  if (fields.followUpRequired === null) gaps.push("whether follow-up is needed");
  if (fields.followUpRequired && !fields.followUpDate) gaps.push("the follow-up date");
  if (!fields.providerName.trim()) gaps.push("the provider's name");
  if (rules.consultationSignature === "drawn" && !fields.providerSignature) {
    gaps.push("the provider's signature");
  }
  if (!fields.signedOn) gaps.push("the signature date");
  return gaps;
}

export function consultationStatusLabel(form: Pick<ConsultationForm, "status"> | null) {
  if (!form) return "Not started";
  return form.status === "signed" ? "Signed" : "Draft";
}

/** Who/when of a form's field-level change, for the audit trail. */
export function consultationAuditDetail(
  consultant: string,
  individualName: string,
  status: ConsultationFormStatus,
) {
  return status === "signed"
    ? `${consultant} consultation form signed for ${individualName}`
    : `${consultant} consultation form saved as a draft for ${individualName}`;
}

/**
 * A follow-up the provider asked for on a recorded visit. Read from the
 * consultation form (no separate store): the deadline timeline and the
 * Individual's chart (Health · Overview) list the open ones.
 */
export interface AppointmentFollowUp {
  /** The consultation form's id: what a booking links to. */
  id: string;
  appointmentId: string;
  individualId: string;
  consultant: string;
  specialty: string;
  /** The visit the follow-up was recorded on. */
  visitOn: string;
  /** The follow-up date the provider gave. */
  followUpOn: string;
  details: string;
  /**
   * The live appointment staff booked for it (its followUpForFormId is this
   * form), or null while it is still open.
   */
  bookedAppointmentId: string | null;
}

/**
 * Follow-ups on recorded visits: the form says follow-up is required and
 * gives a date, the visit is recorded (form signed, or the appointment
 * completed), and the appointment was not removed. Soonest first.
 *
 * Only an explicit link closes one: a live appointment for the same
 * Individual whose followUpForFormId is this form (staff set it when they
 * book the follow-up, or link a visit already on the calendar). Another
 * visit with the same consultant, however and whenever it was booked, never
 * does. Removing the linked booking (appointments are only soft-deleted)
 * reopens the follow-up; linking another booking closes it again.
 *
 * Open follow-ups only, unless includeBooked asks for the booked ones too
 * (the chart labels each booking with the follow-up it is for).
 */
export function appointmentFollowUps(
  forms: ConsultationForm[],
  appointments: Appointment[],
  options: { includeBooked?: boolean } = {},
): AppointmentFollowUp[] {
  const byId = new Map(appointments.map((row) => [row.id, row]));
  const rows: AppointmentFollowUp[] = [];
  for (const form of forms) {
    if (form.followUpRequired !== true || !form.followUpDate) continue;
    const visit = byId.get(form.appointmentId);
    if (!visit || visit.deletedAt || visit.individualId !== form.individualId) continue;
    if (form.status !== "signed" && !visit.completedAt) continue;
    const booking = appointments.find(
      (row) =>
        row.followUpForFormId === form.id &&
        row.id !== visit.id &&
        row.individualId === visit.individualId &&
        !row.deletedAt,
    );
    if (booking && !options.includeBooked) continue;
    rows.push({
      id: form.id,
      appointmentId: visit.id,
      individualId: visit.individualId,
      consultant: visit.consultant,
      specialty: visit.specialty,
      visitOn: visit.startsOn,
      followUpOn: form.followUpDate,
      details: form.followUpDetails,
      bookedAppointmentId: booking?.id ?? null,
    });
  }
  return rows.sort(
    (a, b) => a.followUpOn.localeCompare(b.followUpOn) || a.id.localeCompare(b.id),
  );
}

const sameConsultant = (a: string, b: string) =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Visits already on the calendar that staff may link to an open follow-up:
 * this Individual's live, not yet completed appointments with the same
 * consultant after the recorded visit, not booked for another follow-up.
 * Offering one is only a choice; nothing links until staff pick it.
 */
export function followUpBookingChoices(
  followUp: Pick<AppointmentFollowUp, "appointmentId" | "individualId" | "consultant" | "visitOn">,
  appointments: Appointment[],
): Appointment[] {
  return appointments
    .filter(
      (row) =>
        row.id !== followUp.appointmentId &&
        row.individualId === followUp.individualId &&
        !row.deletedAt &&
        !row.completedAt &&
        !row.followUpForFormId &&
        row.startsOn > followUp.visitOn &&
        sameConsultant(row.consultant, followUp.consultant),
    )
    .sort((a, b) => `${a.startsOn}T${a.startTime}`.localeCompare(`${b.startsOn}T${b.startTime}`) || a.id.localeCompare(b.id));
}
