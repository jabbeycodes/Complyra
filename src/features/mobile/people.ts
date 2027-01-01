/**
 * The phone Individuals list: what each row says beyond the name.
 *
 * A row's status line comes only from numbers that were read — today's
 * med passes for that Individual (the same passes the Today screen's Up
 * next uses). "Overdue" uses the agency's dose window after the dose time
 * (Operator console · Rules · medication.window_after_minutes), never a
 * fixed number.
 */
import { formatDoseTime } from "./mar";

export interface PersonPass {
  personId: string;
  doseTime: string;
  total: number;
  recorded: number;
}

export type PersonStatusTone = "overdue" | "due" | "done";

export interface PersonStatus {
  tone: PersonStatusTone;
  /** Shown beside the colored marker, so the state never rests on color. */
  text: string;
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * Today's medication status for one Individual, or null when nothing is
 * scheduled for them today (or meds are not tracked for this role).
 */
export function personMedStatus({
  passes,
  personId,
  nowMinutes,
  windowAfterMinutes,
}: {
  passes: PersonPass[];
  personId: string;
  nowMinutes: number;
  windowAfterMinutes: number;
}): PersonStatus | null {
  const own = passes
    .filter((pass) => pass.personId === personId && pass.total > 0)
    .sort((a, b) => minutesOf(a.doseTime) - minutesOf(b.doseTime));
  if (own.length === 0) return null;
  const open = own.filter((pass) => pass.recorded < pass.total);
  if (open.length === 0) return { tone: "done", text: "Today’s meds recorded" };
  const overdue = open.filter(
    (pass) => minutesOf(pass.doseTime) + windowAfterMinutes < nowMinutes,
  );
  if (overdue.length > 0) {
    const first = overdue[0];
    const more = overdue.length > 1 ? ` + ${overdue.length - 1} more` : "";
    return {
      tone: "overdue",
      text: `Meds overdue · ${formatDoseTime(first.doseTime)}${more}`,
    };
  }
  const next = open[0];
  const left = next.total - next.recorded;
  return {
    tone: "due",
    text: `Next meds ${formatDoseTime(next.doseTime)} · ${left} dose${left === 1 ? "" : "s"}`,
  };
}

/** Whole years between a "YYYY-MM-DD" birth date and today; null if unknown. */
export function ageOn(dateOfBirth: string | null | undefined, todayIso: string): number | null {
  const birth = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateOfBirth ?? "");
  const today = /^(\d{4})-(\d{2})-(\d{2})/.exec(todayIso);
  if (!birth || !today) return null;
  let age = Number(today[1]) - Number(birth[1]);
  const beforeBirthday =
    Number(today[2]) < Number(birth[2]) ||
    (today[2] === birth[2] && Number(today[3]) < Number(birth[3]));
  if (beforeBirthday) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

/** "2 Individuals" / "1 Individual". */
export function individualsCountText(count: number): string {
  return `${count} Individual${count === 1 ? "" : "s"}`;
}
