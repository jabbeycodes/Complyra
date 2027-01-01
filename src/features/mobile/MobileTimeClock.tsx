import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { SessionUser } from "../../data/types";
import {
  kioskStartLabel,
  punchStateWindow,
  selfClockView,
  type HrStore,
} from "../../data/hrStore";
import type { HrPunch, HrShift } from "../../data/hr";
import {
  isRemotePunchAvailable,
  punchWaitReason,
  resolvePunchAccess,
  type PunchAccess,
} from "../employeeHub/kioskContracts";
import { PHONE_CLOCK_OFF_MESSAGE } from "../../data/housePhoneClock";
import type { ClockLocationRequirement } from "../../data/geofence";
import {
  CLOCK_LOCATION_EXPLAINER,
  missingLocationNote,
  preparePunchLocation,
  type PositionReader,
} from "../../data/punchLocationCapture";
import { useClockLocationNeeded } from "../employeeHub/useClockLocationNeeded";
import { clockShiftText, shiftForClock } from "./clockShift";
import { centralTodayIso, formatCentralTimeLabeled } from "./mar";

/**
 * Mobile Time Clock — the phone Time Clock tile's home (batches
 * 29–30: the tile used to leave the shell for the desktop Employee
 * Hub and land on My Schedule). Same store, same rules as the
 * desktop Time Clock tab: today's punches from listPunches, the
 * clock button from clockIn/clockOut, and the remote-punch grant
 * gate — without a hub.remote_punch grant there is no button, only
 * the kiosk direction, exactly like the desktop tab.
 */
export default function MobileTimeClock({
  store,
  session,
  sites = [],
  phoneClockAllowed,
  clockLocation,
  readLocation,
  initialGrant,
}: {
  store: HrStore;
  session: SessionUser;
  /** Names the home on the scheduled shift. */
  sites?: ReadonlyArray<{ id: string; name: string }>;
  /** House phone clock: false when the person's home has it turned off. */
  phoneClockAllowed?: () => Promise<boolean>;
  /** D71 GPS clock-in: does the punch need a location? */
  clockLocation?: () => Promise<ClockLocationRequirement>;
  /** Test seam: how the phone's position is read (default: the device). */
  readLocation?: PositionReader;
  /** Test/SSR seed for the punch access check. */
  initialGrant?: Exclude<PunchAccess, "unknown">;
}) {
  const [punches, setPunches] = useState<HrPunch[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The punch just saved: once the reloaded list shows it, its row gets
  // one soft confirm ring, then the mark clears. Keyed on the punch id so
  // a slow reload never rings the previous punch.
  const [ringPunchId, setRingPunchId] = useState<string | null>(null);
  const ringShown = ringPunchId != null && punches.some((p) => p.id === ringPunchId);
  useEffect(() => {
    if (!ringShown) return;
    const timer = window.setTimeout(() => setRingPunchId(null), 1200);
    return () => window.clearTimeout(timer);
  }, [ringShown]);
  const [grant, setGrant] = useState<PunchAccess>(
    () =>
      initialGrant ??
      (phoneClockAllowed || isRemotePunchAvailable(store) ? "unknown" : "allowed"),
  );
  const stamp = centralTodayIso();

  useEffect(() => {
    let cancelled = false;
    if (initialGrant) return;
    resolvePunchAccess(store, session.userId, phoneClockAllowed).then((next) => {
      if (!cancelled) setGrant(next);
    });
    return () => {
      cancelled = true;
    };
  }, [store, session.userId, initialGrant, phoneClockAllowed]);

  // T659: the screen says which shift and home this is, in Central time.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const [schedule, setSchedule] = useState<{ shifts: HrShift[]; failed: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const at = Date.now();
    // From 16 hours back (the longest shift) to a day ahead.
    const from = new Date(at - 16 * 3_600_000).toISOString();
    const to = new Date(at + 24 * 3_600_000).toISOString();
    Promise.resolve()
      .then(() => store.listShifts(from, to))
      .then(
        (shifts) => !cancelled && setSchedule({ shifts, failed: false }),
        () => !cancelled && setSchedule({ shifts: [], failed: true }),
      );
    return () => {
      cancelled = true;
    };
  }, [store, session.userId, stamp]);
  const shift = schedule ? shiftForClock(schedule.shifts, session.userId, now) : null;

  const load = () => {
    setLoading(true);
    setError("");
    // T544: real Central-day instants plus the kiosk lookback, so an
    // evening (or last night's) open clock-in is found and can be closed.
    const window = punchStateWindow();
    store
      .listPunches(session.userId, window.from, window.to)
      .then((rows) => {
        setPunches(rows);
        setLoading(false);
      })
      .catch((err) => {
        setError(
          err instanceof Error ? err.message : "Could not load today's punches.",
        );
        setLoading(false);
      });
  };

  useEffect(load, [store, session.userId, stamp]);

  const view = selfClockView(punches);
  const clockedIn = view.clockedIn;

  const [locating, setLocating] = useState(false);
  // D71: said after a punch that saved without a location.
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const asksLocation = useClockLocationNeeded(clockLocation);

  const waitReason = punchWaitReason({ loading, access: grant, clockedIn });

  const act = async () => {
    setBusy(true);
    setError("");
    setLocationNote(null);
    const kind = clockedIn ? "out" : "in";
    try {
      // D71: read the location at the punch moment, only when a house asks
      // for it. No location never stops the punch; the database decides.
      setLocating(Boolean(clockLocation));
      const prepared = await preparePunchLocation({
        requirement: clockLocation,
        read: readLocation,
      });
      setLocating(false);
      const punch = clockedIn
        ? await store.clockOut(undefined, prepared.location)
        : await store.clockIn(undefined, prepared.location);
      setRingPunchId(punch.id);
      setLocationNote(missingLocationNote(kind, prepared.status, punch));
      load();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : clockedIn
            ? "Could not clock out."
            : "Could not clock in.",
      );
    } finally {
      setLocating(false);
      setBusy(false);
    }
  };

  return (
    <div>
      <p className="msh-clock-now">
        <strong>{formatCentralTimeLabeled(now)}</strong> now
      </p>
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <p className="msh-status-text">
        {loading
          ? "Loading today's punches…"
          : clockedIn
            ? `Clocked in since ${view.sinceIso ? `${kioskStartLabel(view.sinceIso)} Central` : "earlier"}.`
            : "You are clocked out."}
      </p>
      {schedule && (
        <p className="msh-section-note" data-testid="clock-shift">
          {clockShiftText({
            shift,
            homeName: sites.find((site) => site.id === shift?.siteId)?.name ?? null,
            failed: schedule.failed,
          })}
          {!shift && !clockedIn && grant === "allowed" &&
            " You can still clock in if you are working. It saves your time, not a home."}
        </p>
      )}
      {!loading && view.openFromEarlierDay && (
        <p className="msh-empty">
          This clock-in started on an earlier day. Clock out to close it, then
          ask your manager to correct the time if it is wrong.
        </p>
      )}
      {grant === "house_off" ? (
        <p className="msh-empty">{PHONE_CLOCK_OFF_MESSAGE}</p>
      ) : grant === "denied" ? (
        <p className="msh-empty">
          Clock in on the house kiosk laptop. Remote punching from a
          personal device isn't enabled for your account — use the kiosk
          at your work site instead.
        </p>
      ) : (
        <>
          <button
            type="button"
            className="msh-button block"
            disabled={busy || waitReason !== null}
            aria-describedby={waitReason ? "msh-clock-wait-reason" : undefined}
            onClick={() => void act()}
          >
            <Clock size={18} aria-hidden="true" />{" "}
            {locating ? "Checking your location…" : busy ? "Saving…" : clockedIn ? "Clock out" : "Clock in"}
          </button>
          {waitReason && !busy && <p id="msh-clock-wait-reason" className="msh-note" role="status">{waitReason}</p>}
        </>
      )}
      {locationNote ? (
        <p className="msh-note" role="status">
          {locationNote}
        </p>
      ) : (
        asksLocation &&
        (grant === "allowed" || grant === "unknown") && <p className="msh-note">{CLOCK_LOCATION_EXPLAINER}</p>
      )}
      <h4 className="msh-pass-title">Today's punches</h4>
      {loading ? (
        <p className="msh-empty">Loading…</p>
      ) : view.punches.length === 0 ? (
        <p className="msh-empty">No punches today.</p>
      ) : (
        <div className="msh-list">
          {view.punches.map((punch) => (
            <div
              key={punch.id}
              className={
                punch.id === ringPunchId
                  ? "msh-row static cr-confirmed"
                  : "msh-row static"
              }
            >
              <span className="msh-row-main">
                <strong>
                  {punch.kind === "in"
                    ? "Clocked in"
                    : punch.kind === "out"
                      ? "Clocked out"
                      : punch.kind === "break_out"
                        ? "Break started"
                        : punch.kind === "break_in"
                          ? "Back from break"
                          : "Transferred"}
                </strong>
                <small>
                  {view.openFromEarlierDay
                    ? `${kioskStartLabel(punch.punchedAt)} Central`
                    : formatCentralTimeLabeled(punch.punchedAt)}
                </small>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
