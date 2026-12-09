import { useEffect, useState } from "react";
import { Clock } from "lucide-react";
import type { SessionUser } from "../../data/types";
import type { HrStore } from "../../data/hrStore";
import type { HrPunch } from "../../data/hr";
import {
  isRemotePunchAvailable,
  resolvePunchAccess,
  type PunchAccess,
} from "../employeeHub/kioskContracts";
import { PHONE_CLOCK_OFF_MESSAGE } from "../../data/housePhoneClock";
import { centralTodayIso, formatCentralTime } from "./mar";
import { agencyDayRange } from "../../data/agencyTime";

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
  onBack,
  phoneClockAllowed,
  initialGrant,
}: {
  store: HrStore;
  session: SessionUser;
  onBack: () => void;
  /** House phone clock: false when the person's home has it turned off. */
  phoneClockAllowed?: () => Promise<boolean>;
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

  const load = () => {
    setLoading(true);
    setError("");
    store
      .listPunches(session.userId, agencyDayRange(stamp).from, agencyDayRange(stamp).to)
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

  const last = punches[punches.length - 1];
  const clockedIn = last?.kind === "in";

  const act = async () => {
    setBusy(true);
    setError("");
    try {
      const punch = clockedIn ? await store.clockOut() : await store.clockIn();
      setRingPunchId(punch.id);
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
      setBusy(false);
    }
  };

  return (
    <div>
      <button type="button" className="msh-text-button" onClick={onBack}>
        ‹ My Hub
      </button>
      <h3 className="msh-pass-title">Time clock</h3>
      {error && (
        <p className="msh-alert" role="alert">
          {error}
        </p>
      )}
      <p className="msh-status-text">
        {loading
          ? "Loading today's punches…"
          : clockedIn
            ? `Clocked in since ${formatCentralTime(last.punchedAt)}.`
            : "You are clocked out."}
      </p>
      {grant === "house_off" ? (
        <p className="msh-empty">{PHONE_CLOCK_OFF_MESSAGE}</p>
      ) : grant === "denied" ? (
        <p className="msh-empty">
          Clock in on the house kiosk laptop. Remote punching from a
          personal device isn't enabled for your account — use the kiosk
          at your work site instead.
        </p>
      ) : (
        <button
          type="button"
          className="msh-button block"
          disabled={busy || loading || grant === "unknown"}
          onClick={() => void act()}
        >
          <Clock size={18} aria-hidden="true" />{" "}
          {busy ? "Saving…" : clockedIn ? "Clock out" : "Clock in"}
        </button>
      )}
      <h4 className="msh-pass-title">Today's punches</h4>
      {loading ? (
        <p className="msh-empty">Loading…</p>
      ) : punches.length === 0 ? (
        <p className="msh-empty">No punches today. Clock in to start your shift.</p>
      ) : (
        <div className="msh-list">
          {punches.map((punch) => (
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
                <small>{formatCentralTime(punch.punchedAt)}</small>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
