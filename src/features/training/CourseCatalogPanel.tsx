/**
 * T269 — the training course catalog on the Training page.
 *
 * Everyone sees the published courses, their own assignments and their own
 * completions, and the hours those completions credit toward the agency's
 * in-ratio minimums (the same hours the profile, the readiness items and
 * the medication-administration gate count). Self-paced courses are marked
 * complete by the staff member with a confirmation; in-person and HM-led
 * courses are recorded by whoever led the session (attendance).
 *
 * Grants, each read live by the data layer (20261214090000):
 *   training.manage_courses   — add, edit, publish, archive courses
 *   training.assign_courses   — assign a published course to a staff member
 *   training.record_attendance — record attendance at a session you led
 *                                (HM-led: House Managers only)
 * Every write is Activity-logged by the data layer, which enforces each
 * rule again; this surface only offers what the caller may do.
 */
import { useEffect, useMemo, useState } from "react";
import "./courseCatalog.css";
import { formatDate } from "../../components";
import StatusBadge from "../../components/StatusBadge";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import {
  canAssignTrainingCourses,
  canManageTrainingCourses,
  canRecordCourseAttendance,
} from "../../data/permissions";
import type {
  SaveTrainingCourseInput,
  TrainingCatalog,
  TrainingCourse,
  TrainingCourseDelivery,
} from "../../data/types";
import {
  COURSE_DELIVERY_HELP,
  COURSE_DELIVERY_LABEL,
  COURSE_DELIVERY_TYPES,
  SELF_PACED_ATTESTATION,
  completionHours,
  completionRefusal,
  courseRowsFor,
  formatCreditHours,
  type CourseRow,
} from "./courseCatalog";

type Form =
  | { kind: "edit"; draft: SaveTrainingCourseInput }
  | { kind: "complete"; courseId: string; completedOn: string; confirmed: boolean }
  | { kind: "attendance"; courseId: string; userId: string; completedOn: string }
  | { kind: "assign"; courseId: string; userId: string; dueOn: string }
  | { kind: "archive"; courseId: string }
  | { kind: "void"; completionId: string; reason: string };

const BLANK_COURSE: SaveTrainingCourseInput = {
  title: "",
  description: "",
  category: "General",
  creditHours: 1,
  deliveryType: "self_paced",
};

function rowBadge(row: CourseRow) {
  if (row.state === "completed") return <StatusBadge status="compliant" label="Completed" size="sm" />;
  if (row.state === "overdue") return <StatusBadge status="late" label="Overdue" size="sm" />;
  if (row.state === "assigned") return <StatusBadge status="pending" label="Assigned" size="sm" />;
  return null;
}

function courseMeta(course: TrainingCourse) {
  return `${course.category} · ${formatCreditHours(course.creditHours)} ${
    course.creditHours === 1 ? "hour" : "hours"
  } · ${COURSE_DELIVERY_LABEL[course.deliveryType]}`;
}

export default function CourseCatalogPanel({
  onSaved,
  onChanged,
}: {
  onSaved: (message: string) => void;
  /** Called after any write so the page can reload hours and clearance. */
  onChanged?: () => void | Promise<void>;
}) {
  const { api, session, workspace } = useData();
  const [catalog, setCatalog] = useState<TrainingCatalog | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const today = centralTodayIso();

  async function load() {
    setLoadFailed(false);
    try {
      setCatalog(await api.getTrainingCatalog());
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    if (session) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.userId]);

  const staff = useMemo(
    () =>
      (workspace?.staff ?? [])
        .filter((row) => row.id !== session?.userId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [workspace?.staff, session?.userId],
  );

  if (!session) return null;
  const canManage = canManageTrainingCourses(session);
  const canAssign = canAssignTrainingCourses(session);
  const canAttend = canRecordCourseAttendance(session);

  async function run(action: () => Promise<unknown>, message: string) {
    setBusy(true);
    setError("");
    try {
      await action();
      setForm(null);
      await load();
      await onChanged?.();
      onSaved(message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const rows = catalog
    ? courseRowsFor({ ...catalog, userId: session.userId }, today)
    : [];
  const drafts = (catalog?.courses ?? []).filter((row) => row.status === "draft");
  const archived = (catalog?.courses ?? []).filter((row) => row.status === "archived");
  const earned = completionHours(catalog?.completions);
  const myCompletions = (catalog?.completions ?? [])
    .slice()
    .sort((a, b) => b.completedOn.localeCompare(a.completedOn));

  function attendanceRefusal(course: TrainingCourse): string | null {
    // Who may record attendance for someone else (the staff member is
    // chosen in the form; "someone else" stands in for the check here).
    return completionRefusal({
      course,
      actorUserId: session!.userId,
      actorRoleKey: session!.roleKey,
      actorCanRecordAttendance: canAttend,
      staffUserId: "__someone_else__",
    });
  }

  function courseForm(draft: SaveTrainingCourseInput) {
    return (
      <form
        className="catalog-form"
        aria-label={draft.id ? "Edit course" : "Add a course"}
        onSubmit={(event) => {
          event.preventDefault();
          run(
            () => api.saveTrainingCourse(draft),
            draft.id ? "Course saved." : "Course added as a draft — publish it when it's ready.",
          );
        }}
      >
        <label>
          Title
          <input
            value={draft.title}
            required
            maxLength={160}
            onChange={(e) => setForm({ kind: "edit", draft: { ...draft, title: e.target.value } })}
            placeholder="e.g. Medication administration basics"
          />
        </label>
        <label>
          Description
          <textarea
            value={draft.description}
            maxLength={4000}
            rows={3}
            onChange={(e) => setForm({ kind: "edit", draft: { ...draft, description: e.target.value } })}
            placeholder="What staff learn and how the course runs"
          />
        </label>
        <div className="catalog-form-row">
          <label>
            Category
            <input
              value={draft.category}
              maxLength={80}
              onChange={(e) => setForm({ kind: "edit", draft: { ...draft, category: e.target.value } })}
            />
          </label>
          <label>
            Credit hours
            <input
              type="number"
              min={0.25}
              max={40}
              step={0.25}
              value={draft.creditHours}
              required
              onChange={(e) =>
                setForm({ kind: "edit", draft: { ...draft, creditHours: Number(e.target.value) } })
              }
            />
          </label>
        </div>
        <fieldset className="catalog-delivery">
          <legend>How is it delivered?</legend>
          {COURSE_DELIVERY_TYPES.map((type: TrainingCourseDelivery) => (
            <label key={type} className="catalog-delivery-option">
              <input
                type="radio"
                name="delivery"
                value={type}
                checked={draft.deliveryType === type}
                onChange={() => setForm({ kind: "edit", draft: { ...draft, deliveryType: type } })}
              />
              <span>
                <strong>{COURSE_DELIVERY_LABEL[type]}</strong>
                <span className="muted">{COURSE_DELIVERY_HELP[type]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {draft.id && (
          <p className="muted">
            Completions already recorded keep the hours they were credited; a change applies to new
            completions.
          </p>
        )}
        <div className="catalog-actions">
          <button className="button primary" type="submit" disabled={busy || !draft.title.trim()}>
            {draft.id ? "Save course" : "Add as draft"}
          </button>
          <button className="button" type="button" onClick={() => setForm(null)}>
            Cancel
          </button>
        </div>
      </form>
    );
  }

  function courseActions(course: TrainingCourse, row: CourseRow | null) {
    const showing = form && "courseId" in form && form.courseId === course.id ? form : null;
    const selfPaced = course.deliveryType === "self_paced";
    const canComplete = course.status === "published" && selfPaced && row?.state !== "completed";
    const canRecord = course.status === "published" && !selfPaced && attendanceRefusal(course) === null;
    return (
      <>
        <div className="catalog-actions">
          {canComplete && (
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() =>
                setForm({ kind: "complete", courseId: course.id, completedOn: today, confirmed: false })
              }
            >
              Mark complete
            </button>
          )}
          {canRecord && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                setForm({ kind: "attendance", courseId: course.id, userId: "", completedOn: today })
              }
            >
              Record attendance
            </button>
          )}
          {canAssign && course.status === "published" && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => setForm({ kind: "assign", courseId: course.id, userId: "", dueOn: "" })}
            >
              Assign
            </button>
          )}
          {canManage && course.status !== "archived" && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                setForm({
                  kind: "edit",
                  draft: {
                    id: course.id,
                    title: course.title,
                    description: course.description,
                    category: course.category,
                    creditHours: course.creditHours,
                    deliveryType: course.deliveryType,
                  },
                })
              }
            >
              Edit
            </button>
          )}
          {canManage && course.status === "draft" && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                run(() => api.setTrainingCourseStatus(course.id, "published"), `"${course.title}" published.`)
              }
            >
              Publish
            </button>
          )}
          {canManage && course.status !== "archived" && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => setForm({ kind: "archive", courseId: course.id })}
            >
              Archive
            </button>
          )}
        </div>
        {!selfPaced && course.status === "published" && !canRecord && (
          <p className="muted catalog-note">
            {course.deliveryType === "hm_led"
              ? "Your House Manager records your attendance after leading the session."
              : "The person who leads the session records your attendance."}
          </p>
        )}
        {showing?.kind === "complete" && (
          <form
            className="catalog-form"
            aria-label={`Mark ${course.title} complete`}
            onSubmit={(event) => {
              event.preventDefault();
              run(
                () =>
                  api.recordTrainingCourseCompletion({
                    courseId: course.id,
                    userId: session!.userId,
                    completedOn: showing.completedOn,
                    attestation: SELF_PACED_ATTESTATION,
                  }),
                `${formatCreditHours(course.creditHours)} training hours added for "${course.title}".`,
              );
            }}
          >
            <label>
              Completed on
              <input
                type="date"
                value={showing.completedOn}
                max={today}
                required
                onChange={(e) => setForm({ ...showing, completedOn: e.target.value })}
              />
            </label>
            <label className="catalog-confirm">
              <input
                type="checkbox"
                checked={showing.confirmed}
                onChange={(e) => setForm({ ...showing, confirmed: e.target.checked })}
              />
              <span>{SELF_PACED_ATTESTATION}</span>
            </label>
            <p className="muted">
              This records {formatCreditHours(course.creditHours)} training hours on your file. It can't
              be undone by unticking — a mistaken completion is voided with a reason.
            </p>
            <div className="catalog-actions">
              <button
                className="button primary"
                type="submit"
                disabled={busy || !showing.confirmed || !showing.completedOn}
              >
                Record completion
              </button>
              <button className="button" type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {showing?.kind === "attendance" && (
          <form
            className="catalog-form"
            aria-label={`Record attendance for ${course.title}`}
            onSubmit={(event) => {
              event.preventDefault();
              const name = staff.find((row) => row.id === showing.userId)?.name ?? "the staff member";
              run(
                () =>
                  api.recordTrainingCourseCompletion({
                    courseId: course.id,
                    userId: showing.userId,
                    completedOn: showing.completedOn,
                  }),
                `Attendance recorded: ${formatCreditHours(course.creditHours)} hours for ${name}.`,
              );
            }}
          >
            <label>
              Staff member who attended
              <select
                value={showing.userId}
                required
                onChange={(e) => setForm({ ...showing, userId: e.target.value })}
              >
                <option value="">Choose a staff member</option>
                {staff.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Session date
              <input
                type="date"
                value={showing.completedOn}
                max={today}
                required
                onChange={(e) => setForm({ ...showing, completedOn: e.target.value })}
              />
            </label>
            <p className="muted">
              You are recorded as the person who led this session.
              {course.deliveryType === "hm_led" &&
                ` All ${formatCreditHours(course.creditHours)} hours count as hours with the House Manager.`}
            </p>
            <div className="catalog-actions">
              <button className="button primary" type="submit" disabled={busy || !showing.userId}>
                Record attendance
              </button>
              <button className="button" type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {showing?.kind === "assign" && (
          <form
            className="catalog-form"
            aria-label={`Assign ${course.title}`}
            onSubmit={(event) => {
              event.preventDefault();
              const name = staff.find((row) => row.id === showing.userId)?.name ?? "the staff member";
              run(
                () =>
                  api.assignTrainingCourse({
                    courseId: course.id,
                    userId: showing.userId,
                    dueOn: showing.dueOn || null,
                  }),
                `"${course.title}" assigned to ${name}.`,
              );
            }}
          >
            <label>
              Staff member
              <select
                value={showing.userId}
                required
                onChange={(e) => setForm({ ...showing, userId: e.target.value })}
              >
                <option value="">Choose a staff member</option>
                {staff.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Due by (optional)
              <input
                type="date"
                value={showing.dueOn}
                min={today}
                onChange={(e) => setForm({ ...showing, dueOn: e.target.value })}
              />
            </label>
            <div className="catalog-actions">
              <button className="button primary" type="submit" disabled={busy || !showing.userId}>
                Assign course
              </button>
              <button className="button" type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </form>
        )}
        {showing?.kind === "archive" && (
          <form
            className="catalog-form"
            aria-label={`Archive ${course.title}`}
            onSubmit={(event) => {
              event.preventDefault();
              run(() => api.setTrainingCourseStatus(course.id, "archived"), `"${course.title}" archived.`);
            }}
          >
            <p>
              Archive "{course.title}"? It leaves the catalog and takes no new completions. Hours staff
              already earned from it keep counting, and its history stays on their files.
            </p>
            <div className="catalog-actions">
              <button className="button primary" type="submit" disabled={busy}>
                Archive course
              </button>
              <button className="button" type="button" onClick={() => setForm(null)}>
                Keep it
              </button>
            </div>
          </form>
        )}
      </>
    );
  }

  return (
    <section className="panel course-catalog" id="course-catalog" aria-label="Course catalog">
      <div className="catalog-head">
        <div>
          <h2>Course catalog</h2>
          <p className="muted">
            Earn training hours here. Completed courses count toward the agency's training-hour
            minimums — the same hours that clear in-ratio work and medication actions.
          </p>
        </div>
        {canManage && (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => setForm({ kind: "edit", draft: { ...BLANK_COURSE } })}
          >
            Add course
          </button>
        )}
      </div>
      <p className="catalog-earned" role="status">
        <strong>{formatCreditHours(earned.hoursTotal)}</strong> hours earned from courses
        {earned.hoursWithHm > 0 && <> ({formatCreditHours(earned.hoursWithHm)} with the House Manager)</>}
      </p>
      {error && <p className="form-error">{error}</p>}
      {form?.kind === "edit" && !form.draft.id && courseForm(form.draft)}

      {!catalog && !loadFailed && <p className="muted">Loading the course catalog…</p>}
      {loadFailed && (
        <p className="form-error">
          The course catalog could not be loaded.{" "}
          <button type="button" className="button" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {catalog && rows.length === 0 && drafts.length === 0 && (
        <p className="muted">
          {canManage
            ? "No courses yet. Add your agency's first course, then publish it so staff can earn hours."
            : "No courses are published yet. Ask your administrator or HR to add courses to the catalog."}
        </p>
      )}

      {rows.length > 0 && (
        <ul className="catalog-list">
          {rows.map((row) => (
            <li key={row.course.id} className={`catalog-course catalog-course--${row.state}`}>
              <div className="catalog-course-head">
                <div>
                  <h3>{row.course.title}</h3>
                  <p className="catalog-meta">{courseMeta(row.course)}</p>
                </div>
                <div className="catalog-status">
                  {rowBadge(row)}
                  {row.course.status === "archived" && (
                    <StatusBadge status="expired" label="Archived" size="sm" />
                  )}
                </div>
              </div>
              {row.course.description && <p className="catalog-description">{row.course.description}</p>}
              {row.assignment && row.state !== "completed" && (
                <p className="catalog-note">
                  Assigned by {row.assignment.assignedByName || "your manager"}
                  {row.assignment.dueOn ? ` · due ${formatDate(row.assignment.dueOn)}` : ""}
                </p>
              )}
              {row.completion && (
                <p className="catalog-note">
                  Completed {formatDate(row.completion.completedOn)} ·{" "}
                  {formatCreditHours(row.completion.hoursCredited)} hours credited
                  {row.completion.hoursWithHm > 0 &&
                    ` (${formatCreditHours(row.completion.hoursWithHm)} with the House Manager)`}
                </p>
              )}
              {form?.kind === "edit" && form.draft.id === row.course.id
                ? courseForm(form.draft)
                : courseActions(row.course, row)}
            </li>
          ))}
        </ul>
      )}

      {canManage && drafts.length > 0 && (
        <div className="catalog-drafts">
          <h3>Drafts</h3>
          <p className="muted">Only catalog managers see drafts. Publish one to open it to staff.</p>
          <ul className="catalog-list">
            {drafts.map((course) => (
              <li key={course.id} className="catalog-course catalog-course--draft">
                <div className="catalog-course-head">
                  <div>
                    <h3>{course.title}</h3>
                    <p className="catalog-meta">{courseMeta(course)}</p>
                  </div>
                  <StatusBadge status="pending" label="Draft" size="sm" />
                </div>
                {course.description && <p className="catalog-description">{course.description}</p>}
                {form?.kind === "edit" && form.draft.id === course.id
                  ? courseForm(form.draft)
                  : courseActions(course, null)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {canManage && archived.length > 0 && (
        <details className="catalog-archived">
          <summary>Archived courses ({archived.length})</summary>
          <ul>
            {archived.map((course) => (
              <li key={course.id}>
                <strong>{course.title}</strong> — {courseMeta(course)}
                {course.archivedAt && (
                  <span className="muted"> · archived {formatDate(course.archivedAt.slice(0, 10))}</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {myCompletions.length > 0 && (
        <details className="catalog-history">
          <summary>My course completions ({myCompletions.length})</summary>
          <ul>
            {myCompletions.map((row) => (
              <li key={row.id} className={row.voidedAt ? "catalog-voided" : undefined}>
                <strong>{row.courseTitle}</strong> — {formatDate(row.completedOn)},{" "}
                {formatCreditHours(row.hoursCredited)} hours
                {row.hoursWithHm > 0 && ` (${formatCreditHours(row.hoursWithHm)} with the House Manager)`}
                {row.trainerName ? ` · led by ${row.trainerName}` : " · self-paced"}
                {row.voidedAt ? (
                  <span className="muted"> · voided: {row.voidReason} (not counted)</span>
                ) : (
                  (row.recordedByUserId === session.userId || canManage) &&
                  (form?.kind === "void" && form.completionId === row.id ? (
                    <form
                      className="catalog-form"
                      aria-label={`Void the completion of ${row.courseTitle}`}
                      onSubmit={(event) => {
                        event.preventDefault();
                        run(
                          () => api.voidTrainingCourseCompletion(row.id, form.reason),
                          "Completion voided — its hours no longer count.",
                        );
                      }}
                    >
                      <label>
                        Why is this completion being voided?
                        <input
                          value={form.reason}
                          required
                          onChange={(e) => setForm({ ...form, reason: e.target.value })}
                          placeholder="e.g. Recorded on the wrong course"
                        />
                      </label>
                      <div className="catalog-actions">
                        <button className="button primary" type="submit" disabled={busy || !form.reason.trim()}>
                          Void completion
                        </button>
                        <button className="button" type="button" onClick={() => setForm(null)}>
                          Keep it
                        </button>
                      </div>
                    </form>
                  ) : (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="button catalog-inline"
                        disabled={busy}
                        onClick={() => setForm({ kind: "void", completionId: row.id, reason: "" })}
                      >
                        Void
                      </button>
                    </>
                  ))
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
