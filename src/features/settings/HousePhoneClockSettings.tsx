import { useEffect, useState } from "react";
import { useData } from "../../data/DataProvider";
import type { HousePhoneClock } from "../../data/housePhoneClock";
import "./settings.css";

/**
 * Settings → Homes: per-house "Clock in and out from the phone" switch.
 * On by default. Offered only to holders of timeclock.manage_remote_punch
 * (D64 ripple: HR + administrator by default, grantable per person); the
 * API and the database check again. The kiosk is never affected, and each
 * change is audited.
 */
export default function HousePhoneClockSettings({
  onSaved,
}: {
  onSaved: (message: string) => void;
}) {
  const { api } = useData();
  const [houses, setHouses] = useState<HousePhoneClock[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    api
      .listHousePhoneClock()
      .then((rows) => {
        if (!cancelled) setHouses(rows);
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  async function toggle(house: HousePhoneClock) {
    const enabled = !house.enabled;
    setError("");
    setBusyId(house.siteId);
    try {
      await api.setHousePhoneClock(house.siteId, enabled);
      setHouses((rows) =>
        (rows ?? []).map((row) => (row.siteId === house.siteId ? { ...row, enabled } : row)),
      );
      onSaved(`Phone clock-in turned ${enabled ? "on" : "off"} for ${house.name}.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="settings-row house-phone-clock">
      <span>
        <strong>Clock in and out from the phone</strong>
        <small>
          When a home turns this off, its staff clock in on the house kiosk
          instead. Staff still need phone punching allowed on their own account.
        </small>
      </span>
      <div className="house-phone-clock-controls">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {houses == null ? (
          !error && <p className="muted">Loading…</p>
        ) : (
          <HousePhoneClockList houses={houses} busyId={busyId} onToggle={(h) => void toggle(h)} />
        )}
      </div>
    </div>
  );
}

export function HousePhoneClockList({
  houses,
  busyId,
  onToggle,
}: {
  houses: HousePhoneClock[];
  busyId: string | null;
  onToggle: (house: HousePhoneClock) => void;
}) {
  if (houses.length === 0) return <p className="muted">No homes yet.</p>;
  return (
    <ul className="house-phone-clock-list" aria-label="Clock in and out from the phone">
      {houses.map((house) => (
        <li key={house.siteId}>
          <label>
            <input
              type="checkbox"
              checked={house.enabled}
              disabled={!house.canChange || busyId === house.siteId}
              onChange={() => onToggle(house)}
            />
            <span>
              {house.name}
              <small>{house.enabled ? "On" : "Off: staff use the house kiosk"}</small>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
