/**
 * T652: when an appointment's reminders go out, to whom, and how.
 *
 * The hosted sweep (private.sweep_appointment_reminders, every 15 minutes)
 * is the authority; this module holds the same windows for the form's
 * words and the local demo. Three days plus one day before is the pair with
 * the best evidence for fewer missed visits; two hours before is for the
 * staff member leaving with the person.
 */
import { zonedWallTimeMs } from "./dueItems";
import { DEFAULT_APPOINTMENT_TIMEZONE, formatClock, type Appointment } from "./appointments";

export type AppointmentReminderKind = "three_days" | "day_before" | "two_hours";

export const APPOINTMENT_REMINDER_OPTIONS: { kind: AppointmentReminderKind; label: string }[] = [
  { kind: "three_days", label: "3 days before" },
  { kind: "day_before", label: "The day before" },
  { kind: "two_hours", label: "2 hours before" },
];

export const DEFAULT_APPOINTMENT_REMINDERS: AppointmentReminderKind[] = ["three_days", "day_before", "two_hours"];

/** Who and how, in the words the form and the card share. */
export const APPOINTMENT_REMINDER_WHO =
  "The house manager, the person who scheduled it, and staff on shift at the home during the visit who can open this chart.";
export const APPOINTMENT_REMINDER_HOW = "In Complyrer notifications (the bell). No text or email is sent.";

/** Known kinds only, in time order. Absent (an older row) = the default. */
export function normalizeReminders(value: unknown): AppointmentReminderKind[] {
  if (!Array.isArray(value)) return [...DEFAULT_APPOINTMENT_REMINDERS];
  return APPOINTMENT_REMINDER_OPTIONS.filter((option) => value.includes(option.kind)).map((option) => option.kind);
}

/** "3 days before, the day before and 2 hours before", or "off". */
export function reminderTimesText(reminders: AppointmentReminderKind[] | undefined): string {
  const labels = APPOINTMENT_REMINDER_OPTIONS
    .filter((option) => normalizeReminders(reminders).includes(option.kind))
    .map((option) => option.label.replace(/^The/, "the"));
  if (labels.length === 0) return "off";
  if (labels.length === 1) return labels[0];
  return `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
}

const HOUR = 3_600_000;
const WINDOWS: Record<AppointmentReminderKind, [opens: number, closes: number]> = {
  three_days: [72 * HOUR, 24 * HOUR],
  day_before: [24 * HOUR, 3 * HOUR],
  two_hours: [2 * HOUR, 0],
};

function instant(date: string, clock: string, timezone: string): number {
  const [hours, minutes] = clock.split(":").map(Number);
  try {
    return zonedWallTimeMs(date, hours * 60 + minutes, timezone);
  } catch {
    return zonedWallTimeMs(date, hours * 60 + minutes, DEFAULT_APPOINTMENT_TIMEZONE);
  }
}

export function appointmentSpan(row: Pick<Appointment, "startsOn" | "startTime" | "endTime" | "timezone">) {
  return {
    startMs: instant(row.startsOn, row.startTime, row.timezone),
    endMs: instant(row.startsOn, row.endTime, row.timezone),
  };
}

/** The reminder kinds whose window is open right now. */
export function dueReminderKinds(row: Appointment, now: Date): AppointmentReminderKind[] {
  if (row.deletedAt || row.completedAt) return [];
  const { startMs } = appointmentSpan(row);
  return normalizeReminders(row.reminders).filter((kind) => {
    const [opens, closes] = WINDOWS[kind];
    return now.getTime() >= startMs - opens && now.getTime() < startMs - closes;
  });
}

function dayInZone(ms: number, timezone: string): string {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);
  try {
    return format(timezone);
  } catch {
    return format(DEFAULT_APPOINTMENT_TIMEZONE);
  }
}

export function appointmentReminderNotice(
  row: Appointment,
  kind: AppointmentReminderKind,
  personName: string,
  now: Date,
): { title: string; body: string } {
  const daysAway = Math.round(
    (Date.parse(`${row.startsOn}T12:00:00Z`) - Date.parse(`${dayInZone(now.getTime(), row.timezone)}T12:00:00Z`)) / 86_400_000,
  );
  const title =
    kind === "two_hours"
      ? "Appointment within 2 hours"
      : daysAway === 0
        ? "Appointment today"
        : daysAway === 1
          ? "Appointment tomorrow"
          : "Appointment coming up";
  const day = new Date(`${row.startsOn}T12:00:00Z`).toLocaleDateString("en-US", {
    timeZone: "UTC", weekday: "short", month: "short", day: "numeric",
  });
  const address = row.visitAddress.trim();
  return {
    title,
    body: `${personName} sees ${row.consultant} on ${day} at ${formatClock(row.startTime)}.${address ? ` Visit at ${address}.` : ""}`,
  };
}
