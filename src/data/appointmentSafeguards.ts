/**
 * T687 / T688 (scheduling D72 sim, 2026-12-22): the safeguards shifts have
 * (shiftSafeguards.ts), for appointments. One pure module for the
 * Appointments page, the chart, the local store and the tests; the hosted
 * database holds the same rules in
 * supabase/migrations/20261222090000_t687_t688_appointment_overlap_notices.sql
 * and 20261223093000_t749_appointment_notice_unstaffed_home.sql.
 *
 *  - Overlap: one Individual cannot be at two visits at once. Saving one
 *    anyway needs an explicit yes, and the database refuses it without one.
 *    Two people from one home at the same time is also said before saving,
 *    because one staff member cannot go to both; that one is advice only.
 *  - Notices: who is told the moment a visit is scheduled, changed or
 *    removed, and in what words. Reminders after that are T652's.
 */
import { appointmentSpan } from "./appointmentReminders";
import { AGENCY_TIMEZONES } from "./agencyIdentity";
import { DEFAULT_APPOINTMENT_TIMEZONE, formatClock, type Appointment, type AppointmentDraft, type CaseloadAppointment } from "./appointments";
import type { HrShift } from "./hr";
import type { Membership, StaffAssignment } from "./types";

type VisitTimes = Pick<Appointment, "startsOn" | "startTime" | "endTime" | "timezone">;

/** " Mountain time" for a time outside Central; Central is the everyday clock and goes unsaid. */
export function zoneSuffix(timezone: string): string {
  if (!timezone || timezone === DEFAULT_APPOINTMENT_TIMEZONE) return "";
  return ` ${AGENCY_TIMEZONES.find((zone) => zone.value === timezone)?.label ?? timezone}`;
}

/** "Tue, Dec 22, 2026, 2:00 PM to 3:00 PM", on the visit's own clock. */
export function appointmentWhen(row: VisitTimes): string {
  const day = new Date(`${row.startsOn}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric", year: "numeric",
  });
  return `${day}, ${formatClock(row.startTime)} to ${formatClock(row.endTime)}${zoneSuffix(row.timezone)}`;
}

/** Null while the form's date or times are still incomplete. */
function visitSpan(row: VisitTimes): { startMs: number; endMs: number } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.startsOn) || !row.startTime || !row.endTime) return null;
  const span = appointmentSpan(row);
  return span.endMs > span.startMs ? span : null;
}

export function visitsOverlap(a: VisitTimes, b: VisitTimes): boolean {
  const first = visitSpan(a);
  const second = visitSpan(b);
  return Boolean(first && second && first.startMs < second.endMs && second.startMs < first.endMs);
}

export interface AppointmentOverlaps {
  /** The same Individual is already at a visit then. */
  samePerson: CaseloadAppointment[];
  /** Someone else from the same home has a visit then. */
  sameHome: CaseloadAppointment[];
}

export function findAppointmentOverlaps(
  candidate: VisitTimes & { id: string | null; individualId: string; siteId: string },
  rows: readonly CaseloadAppointment[],
): AppointmentOverlaps {
  const clashes = candidate.individualId
    ? rows.filter((row) => row.id !== candidate.id && !row.deletedAt && visitsOverlap(row, candidate))
    : [];
  return {
    samePerson: clashes.filter((row) => row.individualId === candidate.individualId),
    sameHome: clashes.filter(
      (row) => row.individualId !== candidate.individualId && row.siteId === candidate.siteId && !row.completedAt,
    ),
  };
}

/** Whether an edit changes when the visit is; private.appointment_guard compares the same four. */
export function visitRetimed(before: VisitTimes, after: VisitTimes): boolean {
  return (
    before.startsOn !== after.startsOn ||
    before.startTime !== after.startTime ||
    before.endTime !== after.endTime ||
    before.timezone !== after.timezone
  );
}

/** The clashes to ask about on save: none when a saved visit keeps its times. */
export function overlapsToConfirm(
  before: VisitTimes | undefined,
  after: VisitTimes,
  overlaps: AppointmentOverlaps,
): AppointmentOverlaps {
  return before && !visitRetimed(before, after) ? { samePerson: [], sameHome: [] } : overlaps;
}

/** One plain sentence per clash: who, with whom, when. */
export function overlapLines(overlaps: AppointmentOverlaps): string[] {
  return [
    ...overlaps.samePerson.map(
      (row) => `${row.individualName} already sees ${row.consultant} on ${appointmentWhen(row)}.`,
    ),
    ...overlaps.sameHome.map(
      (row) =>
        `${row.individualName}, also at ${row.siteName}, sees ${row.consultant} on ${appointmentWhen(row)}. One staff member cannot go to both.`,
    ),
  ];
}

/** An overlap for one Individual that was not confirmed (store or database). */
export class AppointmentOverlapError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AppointmentOverlapError";
  }
}

export function appointmentOverlapRefusal(clash: Pick<Appointment, "consultant"> & VisitTimes): string {
  return `This Individual already has an appointment then: ${clash.consultant} on ${appointmentWhen(clash)}.`;
}

/**
 * Asks before saving over a clash, then saves. The visits on screen can be
 * out of date, so a refusal from the store asks too, in the store's words.
 * Resolves false, with nothing saved, when the scheduler goes back.
 */
export async function saveCheckingOverlap(input: {
  overlaps: AppointmentOverlaps;
  confirm: (options: { title: string; body: string; points: string[]; confirmLabel: string; cancelLabel: string }) => Promise<boolean>;
  save: (overlapConfirmed: boolean) => Promise<unknown>;
}): Promise<boolean> {
  const ask = (points: string[]) =>
    input.confirm({
      title: "Two appointments at the same time",
      body: "Save this one anyway?",
      points,
      confirmLabel: "Save anyway",
      cancelLabel: "Go back and change it",
    });
  const lines = overlapLines(input.overlaps);
  if (lines.length > 0 && !(await ask(lines))) return false;
  // Only a yes about this Individual counts as the overlap confirmation.
  const confirmed = input.overlaps.samePerson.length > 0;
  try {
    await input.save(confirmed);
  } catch (err) {
    if (confirmed || !(err instanceof AppointmentOverlapError)) throw err;
    if (!(await ask([err.message]))) return false;
    await input.save(true);
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Notices on save (T688)                                              */
/* ------------------------------------------------------------------ */

/** Who hears the moment it is saved, in the words the form uses. */
export const APPOINTMENT_NOTICE_WHO =
  "The house manager, the person who scheduled it, and staff on shift at the home during the visit. If no one is on the schedule yet, the staff assigned to the home. If that reaches no one, the program manager and administrator. You are not sent your own change.";

export type AppointmentNoticeType = "appointment.scheduled" | "appointment.changed" | "appointment.cancelled";

type NoticeVisit = VisitTimes & Pick<Appointment, "consultant"> & { visitAddress?: string };

function visitLine(row: NoticeVisit): string {
  const address = row.visitAddress?.trim();
  return `${row.consultant} on ${appointmentWhen(row)}.${address ? ` Visit at ${address}.` : ""}`;
}

/** Whether an edit changes anything the staff going would act on. */
export function appointmentMoved(before: NoticeVisit, after: NoticeVisit | AppointmentDraft): boolean {
  return (
    visitRetimed(before, after) ||
    before.consultant !== after.consultant ||
    (before.visitAddress ?? "").trim() !== (after.visitAddress ?? "").trim()
  );
}

export function appointmentNotice(
  type: AppointmentNoticeType,
  personName: string,
  visit: NoticeVisit,
  before?: NoticeVisit,
): { title: string; body: string } {
  if (type === "appointment.scheduled") {
    return { title: "New appointment", body: `${personName} sees ${visitLine(visit)}` };
  }
  if (type === "appointment.changed") {
    return {
      title: "Appointment changed",
      body: `${personName} now sees ${visitLine(visit)}${before ? ` Before: ${visitLine(before)}` : ""}`,
    };
  }
  return {
    title: "Appointment cancelled",
    body: `${personName} no longer sees ${visit.consultant} on ${appointmentWhen(visit)}.`,
  };
}

/** Added to the notice when it goes to the managers instead of the home. */
export const APPOINTMENT_FALLBACK_LINE = "No one else at the home could be told.";

const FALLBACK_ROLES = ["program_manager", "administrator"];

/** T749: who is told when the home's audience is empty without the person saving. */
export function appointmentFallbackAudience(input: {
  agencyId: string;
  actorId: string;
  memberships: readonly Membership[];
  today: string;
}): string[] {
  const told = input.memberships.filter(
    (member) =>
      member.agencyId === input.agencyId && member.userId !== input.actorId &&
      FALLBACK_ROLES.includes(member.roleKey) && (!member.expiresOn || member.expiresOn >= input.today),
  );
  return [...new Set(told.map((member) => member.userId))];
}

const CARE_ROLES = ["dsp", "nurse", "house_manager"];
const AGENCY_ROLES = ["administrator", "compliance_admin", "degreed_professional_manager", "program_manager"];

/** Mirrors private.appointment_audience for the notice sent on save. */
export function appointmentAudience(input: {
  visit: VisitTimes & Pick<Appointment, "agencyId" | "individualId" | "createdBy">;
  siteId: string;
  memberships: readonly Membership[];
  assignments: readonly StaffAssignment[];
  shifts: readonly Pick<HrShift, "siteId" | "staffId" | "status" | "startsAt" | "endsAt">[];
  today: string;
}): string[] {
  const { visit, siteId, today } = input;
  const span = visitSpan(visit);
  if (!span) return [];
  const onShift = new Set(
    input.shifts
      .filter(
        (shift) =>
          shift.siteId === siteId && shift.staffId && shift.status === "published" &&
          Date.parse(shift.startsAt) < span.endMs && Date.parse(shift.endsAt) > span.startMs,
      )
      .map((shift) => shift.staffId),
  );
  const told = input.memberships.filter((member) => {
    if (member.agencyId !== visit.agencyId || (member.expiresOn && member.expiresOn < today)) return false;
    const mine = input.assignments.filter(
      (row) =>
        row.agencyId === visit.agencyId && row.userId === member.userId &&
        row.startsOn <= today && (!row.endsOn || row.endsOn >= today),
    );
    const house = member.siteId === siteId || mine.some((row) => !row.individualId && row.siteId === siteId);
    const covers = house || mine.some((row) => row.individualId === visit.individualId);
    const care = CARE_ROLES.includes(member.roleKey);
    if (member.siteId !== siteId && !(care && covers) && !AGENCY_ROLES.includes(member.roleKey)) return false;
    return (
      member.userId === visit.createdBy ||
      (member.roleKey === "house_manager" && house) ||
      onShift.has(member.userId) ||
      (onShift.size === 0 && care && covers)
    );
  });
  return [...new Set(told.map((member) => member.userId))];
}
