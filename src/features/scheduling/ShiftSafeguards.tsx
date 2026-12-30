/**
 * Shared scheduling safeguard surfaces (D72, T585–T590, T602–T604).
 * Rules live in data/shiftSafeguards.ts; these only say them. Every state
 * carries an icon AND words (never color alone), every control is at
 * least 48px tall, and every sentence is short enough to read aloud.
 */
import { useId, useState } from "react";
import { AlertTriangle, BellRing, CalendarCheck2, CalendarClock, CalendarOff, CheckCircle2, CircleSlash, MapPin, ShieldQuestion } from "lucide-react";
import { Modal } from "../../components";
import type { HrShift } from "../../data/hr";
import {
  acknowledgementLine,
  shiftWhen,
  weekPublishLine,
  type PublishHold,
  type WeekPublishState,
} from "../../data/shiftSafeguards";
import { uncoveredCountText, type UncoveredWeek } from "../coverage/publishWeek";
import "./scheduling.css";

/* -------------------------- uncovered hours (T808) ------------------------- */

/** Undefined = not read yet, null = could not be read. */
export type UncoveredRead = UncoveredWeek | null | undefined;

const warnsUncovered = (uncovered: UncoveredRead) => uncovered === null || Boolean(uncovered?.count);

/**
 * What publishing this week leaves uncovered. It warns and never blocks: a
 * week with gaps is still published so staff can see the shifts it has.
 */
export function UncoveredWeekWarning({ id, uncovered }: { id: string; uncovered: UncoveredRead }) {
  if (!warnsUncovered(uncovered)) return null;
  return (
    <p id={id} className="sched-uncovered">
      <AlertTriangle size={18} aria-hidden="true" />
      <span>
        {uncovered ? (
          <>
            <strong>{uncoveredCountText(uncovered)}</strong> These are usual hours still ahead this week with nobody
            scheduled. Publishing does not fill them.
          </>
        ) : (
          "We could not check which shifts are not covered this week. Check Scheduling before you publish."
        )}
      </span>
    </p>
  );
}

/* ---------------------------- week status (T590) --------------------------- */

export function WeekPublishBanner({
  state,
  uncovered,
  busy,
  onPublish,
}: {
  state: WeekPublishState;
  /** T808: named beside the publish control, before it is pressed. */
  uncovered?: UncoveredRead;
  busy?: boolean;
  /**
   * Given when the viewer may publish. With drafts it reads "Review and
   * publish N drafts"; with none it stays as "Publish week" (X7 a: the
   * control never vanishes or goes dead), and the caller answers the
   * click with a notice saying there is nothing to publish.
   */
  onPublish?: () => void;
}) {
  const warningId = useId();
  const tone = state.level === "complete" ? "good" : state.level === "partial" ? "due" : "missing";
  const Icon = state.level === "complete" ? CheckCircle2 : state.level === "partial" ? CalendarClock : AlertTriangle;
  const heading =
    state.level === "complete"
      ? "Week published"
      : state.level === "partial"
        ? "Week partly published"
        : state.level === "none"
          ? "Week not published"
          : "Week is empty";
  return (
    <section className={`sched-week-banner is-${tone}`} aria-label="This week's publish status" data-level={state.level}>
      <Icon size={24} aria-hidden="true" className="sched-week-icon" />
      <div className="sched-week-body">
        <h3>{heading}</h3>
        <p>{weekPublishLine(state)}</p>
        {state.level !== "complete" && state.level !== "empty" && (
          <p className="sched-week-hint">Staff see a shift on their schedule once it is published.</p>
        )}
      </div>
      {onPublish && <UncoveredWeekWarning id={warningId} uncovered={uncovered} />}
      {onPublish && (
        <button
          type="button"
          className={`hub-btn sched-tap${state.drafts > 0 ? " primary" : ""}`}
          disabled={busy}
          aria-describedby={warnsUncovered(uncovered) ? warningId : undefined}
          onClick={onPublish}
        >
          <BellRing size={18} aria-hidden="true" />{" "}
          {state.drafts > 0
            ? `Review and publish ${state.drafts} draft${state.drafts === 1 ? "" : "s"}`
            : "Publish week"}
        </button>
      )}
    </section>
  );
}

/* ----------------------------- holds (T585/T586) --------------------------- */

const HOLD_ICON = {
  not_ready: AlertTriangle,
  unchecked: ShieldQuestion,
  outside: MapPin,
  time_off: CalendarOff,
  overlap: CalendarClock,
  past: CircleSlash,
  unassigned: AlertTriangle,
} as const;

export function HoldList({ holds }: { holds: PublishHold[] }) {
  if (!holds.length) return null;
  return (
    <ul className="sched-holds" aria-label="Why this shift is held back">
      {holds.map((hold) => {
        const Icon = HOLD_ICON[hold.kind];
        return (
          <li key={`${hold.kind}-${hold.text}`} className={`sched-hold is-${hold.kind}`}>
            <Icon size={18} aria-hidden="true" />
            <span>{hold.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The publish review: what publishes now, what is held back and why, and
 * the one written reason that lets an overridable hold publish anyway.
 */
export function PublishReviewDialog<T extends HrShift>({
  clear,
  held,
  describe,
  uncovered,
  checking,
  busy,
  onPublish,
  onClose,
}: {
  clear: T[];
  held: Array<{ shift: T; holds: PublishHold[] }>;
  describe: (shift: T) => string;
  /** T808: what stays uncovered once these are published. */
  uncovered?: UncoveredRead;
  /** Readiness is still loading: nothing can be judged yet. */
  checking?: boolean;
  busy?: boolean;
  onPublish: (input: { overrideIds: string[]; reason: string }) => void;
  onClose: () => void;
}) {
  const overridable = held.filter((row) => row.holds.every((hold) => hold.overridable));
  const [chosen, setChosen] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const warningId = useId();
  const needsReason = chosen.length > 0 && !reason.trim();
  const total = clear.length + chosen.length;
  if (checking) {
    return (
      <Modal title="Publish this week" onClose={onClose} wide>
        <p role="status">Checking each person&rsquo;s readiness before anything is published…</p>
      </Modal>
    );
  }
  return (
    <Modal title="Publish this week" onClose={onClose} wide>
      <div className="sched-review">
        <section aria-label="Ready to publish">
          <h3 className="sched-review-head is-good">
            <CheckCircle2 size={20} aria-hidden="true" /> Ready to publish ({clear.length})
          </h3>
          {clear.length === 0 ? (
            <p className="sched-muted">No draft is clear to publish yet.</p>
          ) : (
            <ul className="sched-review-list">
              {clear.map((shift) => (
                <li key={shift.id}>{describe(shift)}</li>
              ))}
            </ul>
          )}
        </section>
        {held.length > 0 && (
          <section aria-label="Held back">
            <h3 className="sched-review-head is-missing">
              <AlertTriangle size={20} aria-hidden="true" /> Held back ({held.length})
            </h3>
            <p className="sched-muted">
              These stay drafts, so staff cannot see them. Fix the reason. Where there is a box to tick, you can write why the shift should publish anyway.
            </p>
            <ul className="sched-review-list">
              {held.map(({ shift, holds }) => {
                const canOverride = holds.every((hold) => hold.overridable);
                const id = `publish-override-${shift.id}`;
                return (
                  <li key={shift.id} className="sched-review-held">
                    <strong>{describe(shift)}</strong>
                    <HoldList holds={holds} />
                    {canOverride ? (
                      <label className="sched-check" htmlFor={id}>
                        <input
                          id={id}
                          type="checkbox"
                          checked={chosen.includes(shift.id)}
                          onChange={(event) =>
                            setChosen((list) =>
                              event.target.checked ? [...list, shift.id] : list.filter((item) => item !== shift.id),
                            )
                          }
                        />
                        Publish anyway (needs a reason)
                      </label>
                    ) : (
                      <p className="sched-muted">This one cannot be published until it is changed.</p>
                    )}
                  </li>
                );
              })}
            </ul>
            {overridable.length > 0 && (
              <label className="sched-reason">
                Reason for publishing anyway (kept with each shift and in the audit log)
                <textarea rows={2} value={reason} onChange={(event) => setReason(event.target.value)} />
              </label>
            )}
          </section>
        )}
        {needsReason && <p className="form-error" role="alert">Write the reason before publishing the ticked shifts.</p>}
        <UncoveredWeekWarning id={warningId} uncovered={uncovered} />
        <div className="sched-actions">
          <button
            type="button"
            className="hub-btn primary sched-tap"
            disabled={busy || total === 0 || needsReason}
            aria-describedby={warnsUncovered(uncovered) ? warningId : undefined}
            onClick={() => onPublish({ overrideIds: chosen, reason: reason.trim() })}
          >
            <BellRing size={18} aria-hidden="true" /> Publish {total} shift{total === 1 ? "" : "s"} and notify staff
          </button>
          <button type="button" className="hub-btn sched-tap" disabled={busy} onClick={onClose}>
            Not now
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* --------------------------- remove confirm (T588) ------------------------- */

export function ConfirmShiftRemoval({
  description,
  staffName,
  published,
  busy,
  onConfirm,
  onClose,
}: {
  /** "Tue, Dec 22, 7:00 AM to 3:00 PM at Maple House". */
  description: string;
  staffName: string | null;
  published: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Cancel this shift?" onClose={onClose}>
      <div className="sched-confirm">
        <p className="sched-confirm-what">
          <CalendarClock size={20} aria-hidden="true" /> {description}
          {staffName ? ` · ${staffName}` : " · Open shift"}
        </p>
        <p>
          {published && staffName
            ? `${staffName} is told right away that this shift is cancelled. The cancellation is kept in the activity log.`
            : "Nobody has been notified about this shift yet. The cancellation is kept in the activity log."}
        </p>
        <div className="sched-actions">
          <button type="button" className="hub-btn danger sched-tap" disabled={busy} onClick={onConfirm}>
            Yes, cancel the shift
          </button>
          <button type="button" className="hub-btn sched-tap" disabled={busy} onClick={onClose}>
            Keep it
          </button>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------- acknowledgement (T604) -------------------------- */

export function ShiftAckLine({ shift }: { shift: HrShift }) {
  const line = acknowledgementLine(shift);
  if (!line) return null;
  const seen = Boolean(shift.acknowledgedAt);
  return (
    <span className={`sched-ack ${seen ? "is-seen" : "is-unseen"}`}>
      {seen ? <CheckCircle2 size={16} aria-hidden="true" /> : <CalendarClock size={16} aria-hidden="true" />}
      {line}
    </span>
  );
}

/* ---------------------------- next shift (T602) ---------------------------- */

/**
 * The staff member's next shift, said plainly, with "Got it" (T604) and a
 * way to open it. Shown on My Schedule and the phone Home.
 */
export function NextShiftCard({
  shift,
  siteName,
  busy,
  onAcknowledge,
  onOpen,
  now = new Date(),
}: {
  shift: HrShift | null;
  siteName: string | null;
  busy?: boolean;
  onAcknowledge?: () => void;
  onOpen?: () => void;
  now?: Date;
}) {
  if (!shift) {
    return (
      <section className="sched-next is-empty" aria-label="Your next shift">
        <CalendarCheck2 size={24} aria-hidden="true" className="sched-next-icon" />
        <div className="sched-next-body">
          <h3>No upcoming shifts</h3>
          <p>When a manager schedules you, it shows here and you get a notification right away.</p>
        </div>
      </section>
    );
  }
  const started = Date.parse(shift.startsAt) <= now.getTime();
  return (
    <section className="sched-next" aria-label="Your next shift" data-shift-id={shift.id}>
      <CalendarCheck2 size={24} aria-hidden="true" className="sched-next-icon" />
      <div className="sched-next-body">
        <p className="sched-next-eyebrow">{started ? "On now" : "Your next shift"}</p>
        <h3>{shiftWhen(shift.startsAt, shift.endsAt)}</h3>
        <p className="sched-next-site">
          <MapPin size={16} aria-hidden="true" /> {siteName ?? "House not set"}
          {shift.title ? ` · ${shift.title}` : ""}
        </p>
        <ShiftAckLine shift={shift} />
      </div>
      <div className="sched-next-actions">
        {onAcknowledge && !shift.acknowledgedAt && (
          <button type="button" className="hub-btn primary sched-tap" disabled={busy} onClick={onAcknowledge}>
            <CheckCircle2 size={18} aria-hidden="true" /> Got it
          </button>
        )}
        {onOpen && (
          <button type="button" className="hub-btn sched-tap" onClick={onOpen}>
            Open my schedule
          </button>
        )}
      </div>
    </section>
  );
}
