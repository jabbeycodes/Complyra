import { plainText } from "../../data/plainText";
/**
 * T269 — catalog course completions on a staff member's training profile:
 * the hours each standing completion credits (and who led it), voided ones
 * kept with their reason, and the way to void a completion recorded in
 * error. T280 / D56: only an HR or administrator seat sees Void, and never on
 * their own completion — enforced again by
 * public.void_training_course_completion and the completions guard trigger
 * (20261216130000), which Activity-logs it. A DSP viewing their own profile
 * sees no Void control at all.
 */
import { useState } from "react";
import "./courseCatalog.css";
import { formatDate } from "../../components";
import { useData } from "../../data/DataProvider";
import { canVoidTrainingCourseCompletion } from "../../data/permissions";
import type { StaffTrainingProfile } from "../../data/types";
import { COURSE_DELIVERY_LABEL, formatCreditHours } from "./courseCatalog";

export default function ProfileCourseCompletions({
  profile,
  busy,
  run,
}: {
  profile: StaffTrainingProfile;
  busy: boolean;
  run: (action: () => Promise<unknown>, message: string) => void;
}) {
  const { api, session } = useData();
  const [voiding, setVoiding] = useState<{ id: string; reason: string } | null>(null);
  const rows = (profile.courseCompletions ?? [])
    .slice()
    .sort((a, b) => b.completedOn.localeCompare(a.completedOn));
  if (!session || rows.length === 0) return null;
  const course = profile.courseHours ?? { hoursTotal: 0, hoursWithHm: 0 };
  return (
    <section className="course-catalog catalog-history" aria-label="Course completions">
      <h3>Course completions</h3>
      <p className="muted">
        {formatCreditHours(course.hoursTotal)} hours from catalog courses
        {course.hoursWithHm > 0 && ` (${formatCreditHours(course.hoursWithHm)} with the House Manager)`}, part
        of the training hours above.
      </p>
      <ul>
        {rows.map((row) => (
          <li key={row.id} className={row.voidedAt ? "catalog-voided" : undefined}>
            <strong>{row.courseTitle}</strong> — {formatDate(row.completedOn)},{" "}
            {formatCreditHours(row.hoursCredited)} hours · {COURSE_DELIVERY_LABEL[row.deliveryType]}
            {row.trainerName ? ` · led by ${plainText(row.trainerName)}` : ""}
            {row.voidedAt ? (
              <span className="muted"> · voided: {row.voidReason} (not counted)</span>
            ) : (
              canVoidTrainingCourseCompletion(session, row) &&
              (voiding?.id === row.id ? (
                <form
                  className="catalog-form"
                  aria-label={`Void the completion of ${row.courseTitle}`}
                  onSubmit={(event) => {
                    event.preventDefault();
                    const { reason } = voiding;
                    run(async () => {
                      await api.voidTrainingCourseCompletion(row.id, reason);
                      setVoiding(null);
                    }, "Completion voided — its hours no longer count.");
                  }}
                >
                  <label>
                    Why is this completion being voided?
                    <input
                      value={voiding.reason}
                      required
                      onChange={(e) => setVoiding({ id: row.id, reason: e.target.value })}
                      placeholder="e.g. Recorded for the wrong staff member"
                    />
                  </label>
                  <div className="catalog-actions">
                    <button className="button primary" type="submit" disabled={busy || !voiding.reason.trim()}>
                      Void completion
                    </button>
                    <button className="button" type="button" onClick={() => setVoiding(null)}>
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
                    onClick={() => setVoiding({ id: row.id, reason: "" })}
                  >
                    Void
                  </button>
                </>
              ))
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
