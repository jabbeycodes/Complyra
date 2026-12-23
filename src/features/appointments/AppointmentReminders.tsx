/**
 * T652: reminder timing, who and how, on the appointment form and card.
 */
import { Bell, BellOff } from "lucide-react";
import {
  APPOINTMENT_REMINDER_HOW,
  APPOINTMENT_REMINDER_OPTIONS,
  APPOINTMENT_REMINDER_WHO,
  normalizeReminders,
  reminderTimesText,
  type AppointmentReminderKind,
} from "../../data/appointmentReminders";
import { APPOINTMENT_NOTICE_WHO } from "../../data/appointmentSafeguards";

export function AppointmentReminderFields({
  value,
  onChange,
}: {
  value: AppointmentReminderKind[] | undefined;
  onChange: (next: AppointmentReminderKind[]) => void;
}) {
  const picked = normalizeReminders(value);
  return (
    <fieldset className="appointment-reminders">
      <legend>Reminders</legend>
      <p className="stack-help"><strong>Told as soon as you save:</strong> {APPOINTMENT_NOTICE_WHO}</p>
      <div className="appointment-reminder-options">
        {APPOINTMENT_REMINDER_OPTIONS.map((option) => (
          <label key={option.kind} className="appointment-reminder-option">
            <input
              type="checkbox"
              checked={picked.includes(option.kind)}
              onChange={(event) =>
                onChange(
                  normalizeReminders(
                    event.target.checked
                      ? [...picked, option.kind]
                      : picked.filter((kind) => kind !== option.kind),
                  ),
                )
              }
            />
            {option.label}
          </label>
        ))}
      </div>
      <p className="stack-help"><strong>Who is reminded:</strong> {APPOINTMENT_REMINDER_WHO}</p>
      <p className="stack-help"><strong>How:</strong> {APPOINTMENT_REMINDER_HOW}</p>
    </fieldset>
  );
}

/** One line on a scheduled visit: when reminders go out, or that they are off. */
export function AppointmentReminderLine({ reminders }: { reminders?: AppointmentReminderKind[] }) {
  const off = normalizeReminders(reminders).length === 0;
  return (
    <p className="appointment-reminder-line">
      {off ? <BellOff size={16} aria-hidden="true" /> : <Bell size={16} aria-hidden="true" />}
      {off ? "Reminders are off" : `Reminders: ${reminderTimesText(reminders)}`}
    </p>
  );
}
