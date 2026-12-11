/**
 * D41 (founder decision 2026-12-05): the training-hours waiver on a staff
 * member's training profile.
 *
 * - Everyone who can read the profile sees the waiver in force (who, when,
 *   the period, the reason, the shortfall it covers) and the history of
 *   revoked waivers with their revoke reasons. A waived shortfall is never
 *   shown as silently passed.
 * - A House Manager or RN (training.waive_hours) — never for their own
 *   hours — can waive a shortfall for a period with a required reason, and
 *   revoke a waiver with a required reason. Both are Activity-logged by the
 *   data layer (public.waive_training_hours / revoke_training_hours_waiver),
 *   which enforces every rule again; this form only fails fast.
 */
import { useState } from "react";
import "./inHomeSheet.css";
import { formatDate } from "../../components";
import { useData } from "../../data/DataProvider";
import { centralTodayIso } from "../../data/menuRecords";
import { canWaiveTrainingHours } from "../../data/permissions";
import type { StaffTrainingProfile, TrainingHoursWaiver } from "../../data/types";
import { DEFAULT_TRAINING_HOUR_RULES } from "./gate";
import { formatHours } from "./inHomeTemplate";

/** Default end of a new waiver: 30 days from the start. */
function plusDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function waiverPeriod(row: TrainingHoursWaiver): string {
  return `${formatDate(row.periodStart)} – ${formatDate(row.periodEnd)}`;
}

export default function TrainingHoursWaiverPanel({
  profile,
  busy,
  run,
}: {
  profile: StaffTrainingProfile;
  busy: boolean;
  run: (action: () => Promise<unknown>, message: string) => void;
}) {
  const { api, session } = useData();
  const today = centralTodayIso();
  const rules = profile.hourRules ?? DEFAULT_TRAINING_HOUR_RULES;
  const active = profile.hoursWaiver ?? null;
  const history = (profile.hoursWaivers ?? [])
    .filter((row) => row.id !== active?.id)
    .sort((a, b) => b.waivedAt.localeCompare(a.waivedAt));
  const canWaive =
    Boolean(session) && canWaiveTrainingHours(session!) && session!.userId !== profile.userId;
  const [form, setForm] = useState<{ start: string; end: string; reason: string } | null>(null);
  const [revoking, setRevoking] = useState<{ id: string; reason: string } | null>(null);

  const offerWaive = canWaive && Boolean(profile.hoursShort) && !active;
  if (!active && history.length === 0 && !offerWaive) return null;

  return (
    <section className="inhome-waiver" aria-label="Training-hours waiver">
      {active ? (
        <div className="inhome-waiver-active" role="note">
          <strong>Training-hours shortfall waived</strong>
          <ul className="gate-reasons">
            {(profile.gateWaivedNotes ?? []).map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
          <p className="muted">
            Waived by {active.waivedByName} on {formatDate(active.waivedAt.slice(0, 10))} for{" "}
            {waiverPeriod(active)}. At the time: {formatHours(active.hoursTotalAtWaiver)} of{" "}
            {formatHours(active.minHoursAtWaiver)} hours, {formatHours(active.hoursWithHmAtWaiver)} of{" "}
            {formatHours(active.minHmHoursAtWaiver)} with the House Manager. The hours still count toward{" "}
            {formatHours(rules.minHours)} as training is logged.
          </p>
          {canWaive && !revoking && (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => setRevoking({ id: active.id, reason: "" })}
            >
              Revoke waiver
            </button>
          )}
          {revoking && (
            <form
              className="renewal-upload med-discard-confirm"
              aria-label="Revoke the training-hours waiver"
              onSubmit={(event) => {
                event.preventDefault();
                const { id, reason } = revoking;
                run(async () => {
                  await api.revokeTrainingHoursWaiver(id, reason);
                  setRevoking(null);
                }, "Waiver revoked — the hours shortfall applies again.");
              }}
            >
              <p className="med-discard-question">
                <span>
                  Revoke this waiver? The hours shortfall applies again straight away. The revocation is
                  recorded in the Activity log.
                </span>
              </p>
              <label>
                Reason
                <input
                  value={revoking.reason}
                  required
                  onChange={(e) => setRevoking({ ...revoking, reason: e.target.value })}
                  placeholder="e.g. Waived in error"
                />
              </label>
              <div className="chart-actions">
                <button className="button primary" type="submit" disabled={busy || !revoking.reason.trim()}>
                  Confirm revoke
                </button>
                <button className="button" type="button" onClick={() => setRevoking(null)}>
                  Keep waiver
                </button>
              </div>
            </form>
          )}
        </div>
      ) : (
        offerWaive &&
        (form ? (
          <form
            className="renewal-upload med-discard-confirm"
            aria-label="Waive the training-hours shortfall"
            onSubmit={(event) => {
              event.preventDefault();
              const input = {
                userId: profile.userId,
                periodStart: form.start,
                periodEnd: form.end,
                reason: form.reason,
              };
              run(async () => {
                await api.waiveTrainingHours(input);
                setForm(null);
              }, "Training-hours shortfall waived.");
            }}
          >
            <p className="med-discard-question">
              <span>
                Waive {profile.fullName}'s training-hours shortfall ({formatHours(profile.hoursTotal)} of{" "}
                {formatHours(rules.minHours)} hours, {formatHours(profile.hoursWithHm)} of{" "}
                {formatHours(rules.minHmHours)} with the House Manager) for a period? Only the hours are
                waived: every line, signature and overdue item still applies. The waiver and its reason
                show wherever the shortfall would, and are recorded in the Activity log.
              </span>
            </p>
            <label>
              From
              <input
                type="date"
                value={form.start}
                required
                onChange={(e) => setForm({ ...form, start: e.target.value })}
              />
            </label>
            <label>
              Through
              <input
                type="date"
                value={form.end}
                min={form.start}
                required
                onChange={(e) => setForm({ ...form, end: e.target.value })}
              />
            </label>
            <label>
              Reason
              <input
                value={form.reason}
                required
                onChange={(e) => setForm({ ...form, reason: e.target.value })}
                placeholder="e.g. Transferred with 6 years' in-home experience"
              />
            </label>
            <div className="chart-actions">
              <button
                className="button primary"
                type="submit"
                disabled={busy || !form.reason.trim() || !form.start || !form.end}
              >
                Confirm waiver
              </button>
              <button className="button" type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => setForm({ start: today, end: plusDays(today, 30), reason: "" })}
          >
            Waive hours shortfall
          </button>
        ))
      )}

      {history.length > 0 && (
        <details className="inhome-waiver-history">
          <summary>Waiver history ({history.length})</summary>
          <ul>
            {history.map((row) => (
              <li key={row.id}>
                <strong>{waiverPeriod(row)}</strong> — waived by {row.waivedByName}: {row.reason}
                {row.revokedAt ? (
                  <span className="muted">
                    {" "}
                    · revoked by {row.revokedByName} on {formatDate(row.revokedAt.slice(0, 10))}:{" "}
                    {row.revokeReason}
                  </span>
                ) : row.periodEnd < today ? (
                  <span className="muted"> · ended</span>
                ) : row.periodStart > today ? (
                  <span className="muted"> · starts {formatDate(row.periodStart)}</span>
                ) : (
                  <span className="muted"> · not needed (hours met)</span>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
