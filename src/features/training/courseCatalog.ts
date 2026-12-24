/**
 * T269 — the training course catalog (migration 20261214090000).
 *
 * The catalog FEEDS the existing hours machinery; it is not a second one.
 * A course completion is a record (who, course, date, hours credited,
 * delivery type, who led it) whose hours join the recorded line and session
 * hours — here in TS (buildTrainingProfile) and in SQL
 * (private.training_hours_of, read by public.waive_training_hours). D55
 * (2026-12-14): recorded hours are information only; no verdict reads them.
 *
 * Rules shared by LocalApi, HostedApi (fail-fast) and the RPCs (enforcement):
 *   - credit hours 0.25–40, in quarter hours;
 *   - self-paced: the staff member completes it themselves, with an
 *     attestation; in-person / HM-led: whoever LED the session records
 *     attendance (training.record_attendance), never for themselves; an
 *     HM-led completion needs the recorder to be a House Manager and is the
 *     only kind that credits hours with the House Manager;
 *   - one standing completion per staff member per course (no double
 *     counting); a mistaken one is voided with a reason, never deleted;
 *   - archived courses take no new completions or assignments, and the
 *     completions already recorded keep counting (history is kept).
 *
 * Pure: no I/O; `today` is injectable.
 */
import { centralTodayIso } from "../../data/menuRecords";
import type {
  SaveTrainingCourseInput,
  TrainingCourse,
  TrainingCourseAssignment,
  TrainingCourseCompletion,
  TrainingCourseDelivery,
} from "../../data/types";

export const COURSE_MAX_CREDIT_HOURS = 40;
export const COURSE_COMPLETION_LOOKBACK_DAYS = 366;

export const COURSE_DELIVERY_LABEL: Record<TrainingCourseDelivery, string> = {
  self_paced: "Self-paced",
  in_person: "In person",
  hm_led: "Led by the House Manager",
};

export const COURSE_DELIVERY_HELP: Record<TrainingCourseDelivery, string> = {
  self_paced: "Staff complete it on their own and confirm they finished it.",
  in_person: "The person who leads the session records who attended.",
  hm_led:
    "A House Manager leads it and records attendance; its hours count as hours with the House Manager.",
};

export const COURSE_DELIVERY_TYPES: TrainingCourseDelivery[] = ["self_paced", "in_person", "hm_led"];

/** The statement a staff member confirms when completing a self-paced course. */
export const SELF_PACED_ATTESTATION =
  "I completed the whole course myself and understood the material.";

/** Shared validator for a catalog course (LocalApi, HostedApi; the RPC mirrors it). */
export function validateCourseInput(input: SaveTrainingCourseInput): SaveTrainingCourseInput {
  const title = (input.title ?? "").trim();
  if (!title) throw new Error("Give the course a title.");
  if (title.length > 160) throw new Error("Keep the course title under 160 characters.");
  const description = (input.description ?? "").trim();
  if (description.length > 4000) {
    throw new Error("Keep the course description under 4,000 characters.");
  }
  const category = (input.category ?? "").trim().slice(0, 80) || "General";
  const hours = Number(input.creditHours);
  if (
    !Number.isFinite(hours) ||
    hours <= 0 ||
    hours > COURSE_MAX_CREDIT_HOURS ||
    Math.round(hours * 4) !== hours * 4
  ) {
    throw new Error("Credit hours must be between 0.25 and 40, in quarter hours.");
  }
  if (!COURSE_DELIVERY_TYPES.includes(input.deliveryType)) {
    throw new Error("Choose how the course is delivered.");
  }
  return { id: input.id, title, description, category, creditHours: hours, deliveryType: input.deliveryType };
}

/** Shared check for a completion date (Central days, YYYY-MM-DD). */
export function validateCompletionDate(completedOn: string, today = centralTodayIso()): string {
  const day = (completedOn ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new Error("Choose the day the course was completed.");
  if (day > today) throw new Error("The completion date cannot be in the future.");
  const days = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 86_400_000;
  if (days > COURSE_COMPLETION_LOOKBACK_DAYS) {
    throw new Error("The completion date must be within the last year.");
  }
  return day;
}

/** Completions that still count (voided ones stay for audit only). */
export function activeCompletions(
  completions: readonly TrainingCourseCompletion[] | null | undefined,
): TrainingCourseCompletion[] {
  return (completions ?? []).filter((row) => !row.voidedAt);
}

/** Hours credited by standing completions (HM hours capped at the credit). */
export function completionHours(
  completions: readonly TrainingCourseCompletion[] | null | undefined,
): { hoursTotal: number; hoursWithHm: number } {
  let hoursTotal = 0;
  let hoursWithHm = 0;
  for (const row of activeCompletions(completions)) {
    hoursTotal += Math.max(0, row.hoursCredited);
    hoursWithHm += Math.max(0, Math.min(row.hoursWithHm, row.hoursCredited));
  }
  return { hoursTotal, hoursWithHm };
}

/** The hours a completion of this course credits: [total, with the House Manager]. */
export function creditFor(course: Pick<TrainingCourse, "creditHours" | "deliveryType">): {
  hoursCredited: number;
  hoursWithHm: number;
} {
  return {
    hoursCredited: course.creditHours,
    hoursWithHm: course.deliveryType === "hm_led" ? course.creditHours : 0,
  };
}

export type CompletionRefusal = string | null;

/**
 * Who may record a completion of `course` for `staffUserId` — the shared
 * rule (the RPC is the enforcement of record). Returns the refusal message,
 * or null when allowed. Scope (the training roster) is checked separately.
 */
export function completionRefusal(input: {
  course: Pick<TrainingCourse, "status" | "deliveryType">;
  actorUserId: string;
  actorRoleKey: string;
  actorCanRecordAttendance: boolean;
  staffUserId: string;
}): CompletionRefusal {
  const { course } = input;
  if (course.status === "archived") return "This course is archived — it no longer takes new completions.";
  if (course.status !== "published") return "This course is not published yet.";
  if (course.deliveryType === "self_paced") {
    return input.actorUserId === input.staffUserId
      ? null
      : "A self-paced course is completed by the staff member themselves.";
  }
  if (!input.actorCanRecordAttendance) {
    return "Only the person who led the session can record attendance for this course.";
  }
  if (input.actorUserId === input.staffUserId) {
    return "You can't record your own attendance at a session — the person who led it does.";
  }
  if (course.deliveryType === "hm_led" && input.actorRoleKey !== "house_manager") {
    return "Only a House Manager can record an HM-led course — the hours count as hours with the House Manager.";
  }
  return null;
}

export type CourseRowState = "completed" | "assigned" | "overdue" | "available";

export interface CourseRow {
  course: TrainingCourse;
  state: CourseRowState;
  assignment: TrainingCourseAssignment | null;
  completion: TrainingCourseCompletion | null;
}

/**
 * The catalog as one staff member sees it: every visible course with their
 * standing completion and assignment. Assigned-and-open courses first
 * (overdue first), then available, then completed. Archived courses appear
 * only when the staff member has history on them.
 */
export function courseRowsFor(
  input: {
    courses: readonly TrainingCourse[];
    assignments: readonly TrainingCourseAssignment[];
    completions: readonly TrainingCourseCompletion[];
    userId: string;
  },
  today = centralTodayIso(),
): CourseRow[] {
  const mineCompleted = new Map(
    activeCompletions(input.completions)
      .filter((row) => row.userId === input.userId)
      .map((row) => [row.courseId, row]),
  );
  const mineAssigned = new Map(
    input.assignments.filter((row) => row.userId === input.userId).map((row) => [row.courseId, row]),
  );
  const rows: CourseRow[] = [];
  for (const course of input.courses) {
    const completion = mineCompleted.get(course.id) ?? null;
    const assignment = mineAssigned.get(course.id) ?? null;
    if (course.status === "draft") continue;
    if (course.status === "archived" && !completion && !assignment) continue;
    let state: CourseRowState = "available";
    if (completion) state = "completed";
    else if (assignment) state = assignment.dueOn && assignment.dueOn < today ? "overdue" : "assigned";
    rows.push({ course, state, assignment, completion });
  }
  const order: Record<CourseRowState, number> = { overdue: 0, assigned: 1, available: 2, completed: 3 };
  return rows.sort(
    (a, b) =>
      order[a.state] - order[b.state] ||
      (a.assignment?.dueOn ?? "9999").localeCompare(b.assignment?.dueOn ?? "9999") ||
      a.course.title.localeCompare(b.course.title),
  );
}

/** "3.5" / "4" — hours as a short label. */
export function formatCreditHours(hours: number): string {
  return Number.isInteger(hours) ? String(hours) : hours.toFixed(2).replace(/0$/, "");
}
