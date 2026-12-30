import { plainText } from "./plainText";
import { assertCalendarDate } from "./access";
import { canSeeMeds } from "./chart";
import { normalizeReminders, reminderTimesText, type AppointmentReminderKind } from "./appointmentReminders";

/** IANA zone printed on consultation packets. Missouri agencies default Central. */
export const DEFAULT_APPOINTMENT_TIMEZONE = "America/Chicago";

export const APPOINTMENT_TIMEZONES = [
  "America/Chicago",
  "America/New_York",
  "America/Denver",
  "America/Los_Angeles",
  "America/Phoenix",
  "UTC",
] as const;

export interface Appointment {
  id: string;
  agencyId: string;
  individualId: string;
  startsOn: string;
  startTime: string;
  endTime: string;
  timezone: string;
  consultant: string;
  specialty: string;
  reason: string;
  visitAddress: string;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
  deletedBy: string;
  deletedByName: string;
  deletedAt: string | null;
  completedBy: string;
  completedByName: string;
  completedAt: string | null;
  visitComments: string;
  consultationFileId: string | null;
  /** T652: when reminders go out. Absent on rows saved before reminders. */
  reminders?: AppointmentReminderKind[];
  /**
   * X6: the consultation form whose follow-up this visit was booked for.
   * Staff set it when they book (or link) the follow-up; only this link
   * closes the follow-up. null or absent: an ordinary visit.
   */
  followUpForFormId?: string | null;
}

/** UI and filters use Scheduled vs Completed — never "upcoming". */
export type AppointmentStatus = "scheduled" | "completed";

export type CaseloadAppointment = Appointment & {
  individualName: string;
  siteId: string;
  siteName: string;
  programName: string;
};

export type AppointmentDraft = {
  startsOn: string;
  startTime: string;
  endTime: string;
  timezone: string;
  consultant: string;
  specialty?: string;
  reason?: string;
  visitAddress?: string;
  reminders?: AppointmentReminderKind[];
  /** T687: the scheduler said yes to a second visit at the same time. */
  overlapConfirmed?: boolean;
  /**
   * X6: the consultation form whose follow-up this visit books. Absent:
   * leave the link as it is (an edit that does not touch it); null: clear it.
   */
  followUpForFormId?: string | null;
};

export type HealthActor = {
  userId: string;
  fullName: string;
};

/** Chart viewers (including assigned DSP) can see Health / packets. */
export function canSeeAppointments(roleKey: string) {
  return canSeeMeds(roleKey);
}

/**
 * Create / edit / soft-delete appointments and edit allergies.
 * DSP and auditor cannot. Matches the #45 H1 brief: RN + HM, plus Admin / PM.
 */
export function canManageAppointments(roleKey: string) {
  return [
    "administrator",
    "house_manager",
    "program_manager",
    "nurse",
  ].includes(roleKey);
}

export function canEditAllergies(roleKey: string) {
  return canManageAppointments(roleKey);
}

/** RN/HM/admin complete, and assigned DSP may upload/complete. DSP cannot create. */
export function canCompleteAppointments(roleKey: string) {
  return canManageAppointments(roleKey) || roleKey === "dsp";
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/;

function normalizeClock(value: string) {
  const match = value.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return value.trim();
  return `${match[1].padStart(2, "0")}:${match[2]}`;
}

function parseMinutes(value: string) {
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function validateAppointmentDraft(input: AppointmentDraft): AppointmentDraft {
  assertCalendarDate(input.startsOn, "Enter a valid appointment date.");
  const startTime = normalizeClock(input.startTime);
  const endTime = normalizeClock(input.endTime);
  if (!TIME_RE.test(startTime)) throw new Error("Enter a valid start time.");
  if (!TIME_RE.test(endTime)) throw new Error("Enter a valid end time.");
  if (parseMinutes(endTime) <= parseMinutes(startTime)) {
    throw new Error("End time must be after start time.");
  }
  const timezone = input.timezone.trim() || DEFAULT_APPOINTMENT_TIMEZONE;
  if (timezone.length > 64) throw new Error("Choose a valid timezone.");
  const consultant = input.consultant.trim();
  if (!consultant) throw new Error("Enter the consultant’s name.");
  return {
    startsOn: input.startsOn,
    startTime,
    endTime,
    timezone,
    consultant,
    specialty: input.specialty?.trim() ?? "",
    reason: input.reason?.trim() ?? "",
    visitAddress: input.visitAddress?.trim() ?? "",
    reminders: normalizeReminders(input.reminders),
    // Only present when the caller set or cleared the link, so an edit that
    // leaves it out keeps the follow-up booked.
    ...(input.followUpForFormId === undefined
      ? {}
      : { followUpForFormId: input.followUpForFormId?.trim() || null }),
  };
}

export function formatClock(value: string) {
  const [hoursRaw, minutes] = value.split(":");
  const hours = Number(hoursRaw);
  const suffix = hours >= 12 ? "PM" : "AM";
  const hour12 = hours % 12 || 12;
  return `${hour12}:${minutes} ${suffix}`;
}

function formatLongDate(isoDate: string) {
  const parsed = Date.parse(`${isoDate}T12:00:00`);
  if (!Number.isFinite(parsed)) return isoDate;
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(parsed);
}

export function formatAppointmentWhen(row: Pick<Appointment, "startsOn" | "startTime" | "endTime" | "timezone">) {
  return `${formatLongDate(row.startsOn)} · ${formatClock(row.startTime)}–${formatClock(row.endTime)} · ${row.timezone}`;
}

export function sortAppointments(rows: Appointment[]) {
  return [...rows].sort((a, b) => {
    const byStart = `${a.startsOn}T${a.startTime}`.localeCompare(`${b.startsOn}T${b.startTime}`);
    if (byStart !== 0) return byStart;
    return a.id.localeCompare(b.id);
  });
}

export function isAppointmentRemoved(row: Pick<Appointment, "deletedAt">) {
  return Boolean(row.deletedAt);
}

/** The day on the visit's own clock. A zone that cannot be read is Central, as in the database. */
function visitClockDay(timezone: string, at: Date) {
  const day = (timeZone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  try {
    return day(timezone || DEFAULT_APPOINTMENT_TIMEZONE);
  } catch {
    return day(DEFAULT_APPOINTMENT_TIMEZONE);
  }
}

type VisitDay = Pick<Appointment, "startsOn" | "timezone" | "completedAt">;

/** T797: the visit's day has not come yet, so there is nothing to complete. */
export function visitIsAhead(row: Pick<Appointment, "startsOn" | "timezone">, now = new Date()) {
  return row.startsOn > visitClockDay(row.timezone, now);
}

export function visitAheadText(row: Pick<Appointment, "startsOn">) {
  return `This visit is on ${formatLongDate(row.startsOn)}. It can be completed from that day. If it already happened, its date needs correcting first.`;
}

/** Refuses completing or signing a visit before its day. */
export function assertVisitDayReached(row: Pick<Appointment, "startsOn" | "timezone">, now = new Date()) {
  if (visitIsAhead(row, now)) throw new Error(visitAheadText(row));
}

/** A record completed before its own visit date (saved before T797 was fixed). */
export function completedBeforeVisit(row: VisitDay) {
  return Boolean(row.completedAt) && row.startsOn > visitClockDay(row.timezone, new Date(row.completedAt!));
}

/** Why a completed visit cannot take this date, or null. Leaving the date alone is always fine. */
export function completedVisitDateProblem(row: VisitDay, startsOn: string): string | null {
  if (!row.completedAt || startsOn === row.startsOn) return null;
  const completedOn = visitClockDay(row.timezone, new Date(row.completedAt));
  return startsOn > completedOn
    ? `This visit was completed on ${formatLongDate(completedOn)}, so its date cannot be later than that. Add a new appointment for the next visit.`
    : null;
}

export function appointmentStatus(row: Pick<Appointment, "completedAt" | "deletedAt">): AppointmentStatus {
  return row.completedAt ? "completed" : "scheduled";
}

export function appointmentStatusLabel(status: AppointmentStatus) {
  return status === "completed" ? "Completed" : "Scheduled";
}

export function addCalendarDays(isoDate: string, days: number) {
  const parsed = Date.parse(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return isoDate.slice(0, 10);
  return new Date(parsed + days * 86_400_000).toISOString().slice(0, 10);
}

export function thirtyDayRange(today: string) {
  return { from: today.slice(0, 10), to: addCalendarDays(today, 29) };
}

export function monthStart(isoDate: string) {
  return `${isoDate.slice(0, 7)}-01`;
}

export function shiftMonth(monthIso: string, delta: number) {
  const [year, month] = monthIso.slice(0, 7).split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

export function monthLabel(monthIso: string) {
  const parsed = Date.parse(`${monthStart(monthIso)}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return monthIso;
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(
    parsed,
  );
}

export const WEEKDAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function monthCells(monthIso: string) {
  const start = monthStart(monthIso);
  const [year, month] = start.split("-").map(Number);
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells: { date: string | null }[] = [];
  for (let i = 0; i < firstWeekday; i += 1) cells.push({ date: null });
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push({ date: `${start.slice(0, 8)}${String(day).padStart(2, "0")}` });
  }
  while (cells.length % 7 !== 0) cells.push({ date: null });
  return cells;
}

/**
 * Exclusive Scheduled / Completed chips: selecting the active chip again
 * clears the status constraint (same as both off / both on = all).
 */
export function nextStatusChip(current: AppointmentStatus | "all", clicked: AppointmentStatus) {
  return current === clicked ? "all" : clicked;
}

export function hasActiveCaseloadFilters(
  filters: {
    name?: string;
    individualId?: string;
    from?: string;
    to?: string;
    status?: AppointmentStatus | "all";
    siteId?: string;
    programName?: string;
    createdBy?: string;
  },
  defaults: { from: string; to: string },
) {
  if (filters.status && filters.status !== "all") return true;
  if (filters.individualId) return true;
  if (filters.name?.trim()) return true;
  if (filters.siteId) return true;
  if (filters.programName?.trim()) return true;
  if (filters.createdBy) return true;
  if (filters.from && filters.from !== defaults.from) return true;
  if (filters.to && filters.to !== defaults.to) return true;
  return false;
}

/**
 * Workspace Appointments filters AND together. Callers already scoped `rows`
 * to caseload; this does not widen visibility.
 */
export function filterCaseloadAppointments(
  rows: CaseloadAppointment[],
  filters: {
    name?: string;
    individualId?: string;
    from?: string;
    to?: string;
    status?: AppointmentStatus | "all";
    siteId?: string;
    programName?: string;
    createdBy?: string;
  },
) {
  const name = filters.name?.trim().toLowerCase() ?? "";
  const program = filters.programName?.trim().toLowerCase() ?? "";
  const filtered = rows.filter((row) => {
    if (isAppointmentRemoved(row)) return false;
    if (filters.individualId && row.individualId !== filters.individualId) return false;
    if (name && !row.individualName.toLowerCase().includes(name)) return false;
    if (filters.from && row.startsOn < filters.from) return false;
    if (filters.to && row.startsOn > filters.to) return false;
    if (filters.status && filters.status !== "all" && appointmentStatus(row) !== filters.status) {
      return false;
    }
    if (filters.siteId && row.siteId !== filters.siteId) return false;
    if (program && row.programName.trim().toLowerCase() !== program) return false;
    if (filters.createdBy && row.createdBy !== filters.createdBy) return false;
    return true;
  });
  return sortAppointments(filtered) as CaseloadAppointment[];
}

export function formatAppointmentDate(isoDate: string) {
  return formatLongDate(isoDate);
}

export function caseloadAppointmentsFromWorkspace(
  stacks: { individualId: string; appointments: Appointment[] }[],
  people: { id: string; name: string; siteId: string; site: string }[],
  sites: { id: string; program: string }[] = [],
): CaseloadAppointment[] {
  const byId = new Map(people.map((person) => [person.id, person]));
  const programBySite = new Map(sites.map((site) => [site.id, site.program]));
  const rows: CaseloadAppointment[] = [];
  for (const stack of stacks) {
    const person = byId.get(stack.individualId);
    if (!person) continue;
    for (const appointment of stack.appointments) {
      rows.push({
        ...appointment,
        individualName: person.name,
        siteId: person.siteId,
        siteName: person.site,
        programName: programBySite.get(person.siteId) ?? "",
      });
    }
  }
  return sortAppointments(rows) as CaseloadAppointment[];
}

export function uniqueProgramNames(sites: { program: string }[]) {
  return [...new Set(sites.map((site) => site.program.trim()).filter(Boolean))].sort((a, b) =>
    a.localeCompare(b),
  );
}

const CONSULTATION_NAME_RE = /\.(pdf|png|jpe?g)$/i;

/** Consultation form: PDF or a photo of the signed visit sheet. */
export function assertConsultationUpload(file: File) {
  const mime = (file.type || "").toLowerCase();
  const allowedMime =
    mime === "application/pdf" || mime === "image/png" || mime === "image/jpeg";
  if (allowedMime || CONSULTATION_NAME_RE.test(file.name)) return;
  throw new Error("Upload the consultation form as a PDF, PNG, or JPG.");
}

export function formatCompletedBy(name: string, at: string) {
  return `Completed by ${plainText(name)} · ${formatHealthDateTime(at)}`;
}

/** DSP sees live rows only. RN/HM/admin still see removed appointments. */
export function visibleAppointments(rows: Appointment[], includeRemoved: boolean) {
  const filtered = includeRemoved ? rows : rows.filter((row) => !isAppointmentRemoved(row));
  return sortAppointments(filtered);
}

export function medicaidStatusLabel(value: string) {
  if (value === "yes") return "Yes";
  if (value === "no") return "No";
  if (value === "ida") return "IDA";
  if (value === "cd_only") return "CD only";
  return "";
}

export function actorDisplayName(actor: HealthActor) {
  return actor.fullName.trim() || "Unknown";
}

/** Clinical who/when line. Pinned to Central so demo/hosted stamps match. */
export function formatHealthDateTime(iso: string, timeZone = DEFAULT_APPOINTMENT_TIMEZONE) {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return iso;
  const parts = new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone,
  }).formatToParts(new Date(parsed));
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("month")} ${get("day")}, ${get("year")}, ${get("hour")}:${get("minute")} ${get("dayPeriod")}`;
}

export function formatLoggedBy(name: string, at: string) {
  return `Logged by ${plainText(name)} · ${formatHealthDateTime(at)}`;
}

export function formatUpdatedBy(name: string, at: string) {
  return `Updated by ${plainText(name)} · ${formatHealthDateTime(at)}`;
}

export function formatRemovedBy(name: string, at: string) {
  return `Removed by ${plainText(name)} · ${formatHealthDateTime(at)}`;
}

export function formatGeneratedBy(name: string, at: string) {
  return `Generated by ${plainText(name)} · ${formatHealthDateTime(at)}`;
}

type AppointmentField = keyof AppointmentDraft & keyof Appointment;

const APPOINTMENT_FIELDS: { key: AppointmentField; label: string }[] = [
  { key: "startsOn", label: "Date" },
  { key: "startTime", label: "Start" },
  { key: "endTime", label: "End" },
  { key: "timezone", label: "Timezone" },
  { key: "consultant", label: "Consultant" },
  { key: "specialty", label: "Specialty" },
  { key: "reason", label: "Reason" },
  { key: "visitAddress", label: "Address of visit" },
];

function fieldValue(row: Appointment | AppointmentDraft, key: AppointmentField) {
  const value = row[key];
  return (value ?? "").toString();
}

/** Field-level from → to for AuditEvent.detail. */
export function appointmentChangeDetail(before: Appointment, after: AppointmentDraft) {
  const changes = APPOINTMENT_FIELDS.flatMap(({ key, label }) => {
    const from = fieldValue(before, key);
    const to = fieldValue(after, key);
    if (from === to) return [];
    return [`${label}: ${from || "(blank)"} → ${to || "(blank)"}`];
  });
  const remindersFrom = reminderTimesText(before.reminders);
  const remindersTo = reminderTimesText(after.reminders);
  if (remindersFrom !== remindersTo) changes.push(`Reminders: ${remindersFrom} → ${remindersTo}`);
  if (after.followUpForFormId !== undefined && (after.followUpForFormId ?? null) !== (before.followUpForFormId ?? null)) {
    changes.push(after.followUpForFormId ? "Booked as a follow-up" : "Follow-up link removed");
  }
  return changes.length ? changes.join("; ") : "Appointment updated";
}

export function blankAppointmentStamps(
  actor: HealthActor,
  at: string,
): Pick<
  Appointment,
  | "createdBy"
  | "createdByName"
  | "createdAt"
  | "updatedBy"
  | "updatedByName"
  | "updatedAt"
  | "deletedBy"
  | "deletedByName"
  | "deletedAt"
  | "completedBy"
  | "completedByName"
  | "completedAt"
  | "visitComments"
  | "consultationFileId"
> {
  return {
    createdBy: actor.userId,
    createdByName: actorDisplayName(actor),
    createdAt: at,
    updatedBy: "",
    updatedByName: "",
    updatedAt: at,
    deletedBy: "",
    deletedByName: "",
    deletedAt: null,
    completedBy: "",
    completedByName: "",
    completedAt: null,
    visitComments: "",
    consultationFileId: null,
  };
}

/**
 * T560: the calendar footer count, built as one string ("4 appointments in
 * this range.") so separate text pieces can never render run together.
 */
export function appointmentCountText(count: number): string {
  return `${count} ${count === 1 ? "appointment" : "appointments"} in this range.`;
}

/**
 * T797: the calendar marks every visit in the month it shows, and the count
 * is for From to To, so the line also accounts for marked days outside it.
 */
export function appointmentRangeText(inRange: number, outside: number, month: string): string {
  const more = outside > 0
    ? ` ${outside} more marked in ${month} ${outside === 1 ? "is" : "are"} outside it.`
    : "";
  return `${appointmentCountText(inRange)}${more}`;
}
