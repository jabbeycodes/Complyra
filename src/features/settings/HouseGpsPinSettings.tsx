import { useEffect, useState } from "react";
import { useData } from "../../data/DataProvider";
import {
  DEFAULT_GEOFENCE_RADIUS_M,
  GEOFENCE_RADIUS_CHOICES_M,
  GEOFENCE_SET_PIN_PROMPT,
  formatPin,
  pinMapUrl,
  radiusChoiceLabel,
  radiusLabel,
  validateHousePin,
  type HouseGpsPin,
  type HouseGpsPinInput,
} from "../../data/geofence";
import { capturePunchFix, type PositionReader } from "../../data/punchLocationCapture";
import "./settings.css";

/**
 * Settings → Homes: the house pin for GPS clock-in (D71). Once the pin is set
 * and the lock is on, a phone that is away from the house cannot clock in; one
 * that shares no location can, and is flagged for a manager. Offered to
 * holders of timeclock.manage_remote_punch (the same grantable permission as
 * the phone clock switch); the API and the database check again, and every
 * change is in Activity. The kiosk is never affected.
 */
export default function HouseGpsPinSettings({
  onSaved,
  readLocation,
}: {
  onSaved: (message: string) => void;
  /** Test seam: how the device position is read. */
  readLocation?: PositionReader;
}) {
  const { api } = useData();
  const [houses, setHouses] = useState<HouseGpsPin[] | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .listHouseGpsPins()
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

  async function save(house: HouseGpsPin, input: HouseGpsPinInput) {
    await api.setHouseGpsPin(house.siteId, input);
    setHouses((rows) =>
      (rows ?? []).map((row) =>
        row.siteId === house.siteId
          ? {
              ...row,
              latitude: input.latitude,
              longitude: input.longitude,
              radiusM: input.radiusM,
              gpsRequired: input.gpsRequired,
              pinSource: input.latitude == null ? null : input.source,
              pinSetAt: new Date().toISOString(),
            }
          : row,
      ),
    );
    setEditing(null);
    onSaved(
      input.latitude == null
        ? `House pin cleared for ${house.name}.`
        : input.gpsRequired
          ? `House pin saved for ${house.name}. A phone that is away from the house can no longer clock in.`
          : `House pin saved for ${house.name}. The GPS lock is off.`,
    );
  }

  return (
    <div className="settings-row house-gps-pin">
      <span>
        <strong>GPS clock-in: the house pin</strong>
        <small>
          With a pin, a phone that is away from the house cannot clock in. If a
          phone shares no location, the clock-in is kept and flagged for a
          manager. Clock-outs away from the house are kept and flagged too. The
          house kiosk always works.
        </small>
      </span>
      <div className="house-gps-pin-controls">
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        {houses == null ? (
          !error && <p className="muted">Loading…</p>
        ) : houses.length === 0 ? (
          <p className="muted">No homes yet.</p>
        ) : (
          <ul className="house-gps-pin-list" aria-label="House pins for GPS clock-in">
            {houses.map((house) => (
              <li key={house.siteId} className="house-gps-pin-card">
                {editing === house.siteId ? (
                  <HouseGpsPinForm
                    house={house}
                    readLocation={readLocation}
                    onCancel={() => setEditing(null)}
                    onSave={(input) => save(house, input)}
                  />
                ) : (
                  <HouseGpsPinSummary house={house} onChange={() => setEditing(house.siteId)} />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

const SOURCE_WORDS: Record<NonNullable<HouseGpsPin["pinSource"]>, string> = {
  geocoded: "found from the address",
  device: "set by standing at the house",
  manual: "typed in",
};

export function HouseGpsPinSummary({ house, onChange }: { house: HouseGpsPin; onChange: () => void }) {
  const pinned = house.latitude != null && house.longitude != null;
  return (
    <div className="house-gps-pin-summary">
      <div>
        <p className="house-gps-pin-name">{house.name}</p>
        {house.addressLine && <p className="house-gps-pin-line">{house.addressLine}</p>}
        {pinned ? (
          <>
            <p className="house-gps-pin-line">
              Pin: {formatPin(house.latitude as number, house.longitude as number)}
              {house.pinSource ? ` (${SOURCE_WORDS[house.pinSource]})` : ""}.{" "}
              <a href={pinMapUrl(house.latitude as number, house.longitude as number)} target="_blank" rel="noreferrer">
                Check it on a map
              </a>
            </p>
            <p className="house-gps-pin-line">Counts as at the house within {radiusLabel(house.radiusM)}.</p>
            <p className={`house-gps-pin-status ${house.gpsRequired ? "is-on" : "is-off"}`}>
              {house.gpsRequired ? "GPS lock is on" : "GPS lock is off: phone clock-in works anywhere"}
            </p>
          </>
        ) : (
          <p className="house-gps-pin-prompt" role="note">
            {GEOFENCE_SET_PIN_PROMPT}
          </p>
        )}
      </div>
      {house.canChange && (
        <button type="button" className="button" onClick={onChange}>
          {pinned ? `Change pin for ${house.name}` : `Set pin for ${house.name}`}
        </button>
      )}
    </div>
  );
}

function parseCoord(text: string): number | null {
  const t = text.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : Number.NaN;
}

export function HouseGpsPinForm({
  house,
  readLocation,
  onSave,
  onCancel,
}: {
  house: HouseGpsPin;
  readLocation?: PositionReader;
  onSave: (input: HouseGpsPinInput) => Promise<void>;
  onCancel: () => void;
}) {
  const { api } = useData();
  const [lat, setLat] = useState(house.latitude != null ? String(house.latitude) : "");
  const [lng, setLng] = useState(house.longitude != null ? String(house.longitude) : "");
  const [radiusM, setRadiusM] = useState(house.radiusM || DEFAULT_GEOFENCE_RADIUS_M);
  const [gpsRequired, setGpsRequired] = useState(house.gpsRequired);
  const [source, setSource] = useState<HouseGpsPinInput["source"]>(house.pinSource ?? "manual");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"" | "address" | "here" | "save">("");
  const radiusChoices = GEOFENCE_RADIUS_CHOICES_M.includes(radiusM)
    ? GEOFENCE_RADIUS_CHOICES_M
    : [...GEOFENCE_RADIUS_CHOICES_M, radiusM].sort((a, b) => a - b);

  async function findFromAddress() {
    setError("");
    setNote("");
    setBusy("address");
    try {
      const match = await api.geocodeHouseAddress(house.addressLine);
      if (!match) {
        setError(
          "We could not find that address on the map. Stand at the house and use your current location, or type the numbers.",
        );
        return;
      }
      setLat(String(match.lat));
      setLng(String(match.lng));
      setSource("geocoded");
      setNote(`Found: ${match.matchedAddress || house.addressLine}. Check it on the map, then save.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  async function useCurrentLocation() {
    setError("");
    setNote("");
    setBusy("here");
    try {
      const result = await capturePunchFix(readLocation);
      if (result.status === "denied") {
        setError("Location is turned off for ComplyRer on this device. Turn it on, or type the numbers.");
        return;
      }
      if (result.status === "unavailable") {
        setError("This device could not find its location. Try again, or type the numbers.");
        return;
      }
      setLat(result.fix.lat.toFixed(6));
      setLng(result.fix.lng.toFixed(6));
      setSource("device");
      const acc = Math.round(result.fix.accuracyM);
      setNote(
        acc > 50
          ? `This location is only good to about ${acc} meters. For a closer pin, stand inside the house and try again.`
          : "Got your location. Save it if you are at the house.",
      );
    } finally {
      setBusy("");
    }
  }

  async function submit(clear = false) {
    setError("");
    const input: HouseGpsPinInput = clear
      ? { latitude: null, longitude: null, radiusM, gpsRequired, source: "manual" }
      : { latitude: parseCoord(lat), longitude: parseCoord(lng), radiusM, gpsRequired, source };
    try {
      validateHousePin(input);
    } catch (err) {
      setError((err as Error).message);
      return;
    }
    setBusy("save");
    try {
      await onSave(input);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy("");
    }
  }

  const latNum = parseCoord(lat);
  const lngNum = parseCoord(lng);
  const showMap = latNum != null && lngNum != null && Number.isFinite(latNum) && Number.isFinite(lngNum);

  return (
    <form
      className="house-gps-pin-form"
      aria-label={`House pin for ${house.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <p className="house-gps-pin-name">{house.name}</p>
      {house.addressLine && <p className="house-gps-pin-line">{house.addressLine}</p>}
      <div className="house-gps-pin-actions">
        <button
          type="button"
          className="button"
          disabled={busy !== "" || !house.addressLine}
          onClick={() => void findFromAddress()}
        >
          {busy === "address" ? "Looking up…" : "Find from address"}
        </button>
        <button type="button" className="button" disabled={busy !== ""} onClick={() => void useCurrentLocation()}>
          {busy === "here" ? "Finding you…" : "Use my current location"}
        </button>
      </div>
      {note && (
        <p className="house-gps-pin-note" role="status">
          {note}
        </p>
      )}
      <div className="house-gps-pin-fields">
        <label>
          Latitude
          <input
            inputMode="decimal"
            value={lat}
            onChange={(e) => {
              setLat(e.target.value);
              setSource("manual");
            }}
            placeholder="38.62700"
          />
        </label>
        <label>
          Longitude
          <input
            inputMode="decimal"
            value={lng}
            onChange={(e) => {
              setLng(e.target.value);
              setSource("manual");
            }}
            placeholder="-90.19940"
          />
        </label>
      </div>
      {showMap && (
        <p className="house-gps-pin-line">
          <a href={pinMapUrl(latNum as number, lngNum as number)} target="_blank" rel="noreferrer">
            Check this pin on a map
          </a>
        </p>
      )}
      <label className="house-gps-pin-radius">
        Counts as at the house within about
        <select value={radiusM} onChange={(e) => setRadiusM(Number(e.target.value))}>
          {radiusChoices.map((m) => (
            <option key={m} value={m}>
              {radiusChoiceLabel(m)}
            </option>
          ))}
        </select>
      </label>
      <label className="house-gps-pin-lock">
        <input type="checkbox" checked={gpsRequired} onChange={(e) => setGpsRequired(e.target.checked)} />
        <span>
          Lock phone clock-in to this house
          <small>Turn off only if this house should allow phone clock-in from anywhere.</small>
        </span>
      </label>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="house-gps-pin-actions">
        <button type="submit" className="button primary" disabled={busy !== ""}>
          {busy === "save" ? "Saving…" : "Save pin"}
        </button>
        <button type="button" className="button" disabled={busy !== ""} onClick={onCancel}>
          Cancel
        </button>
        {house.latitude != null && (
          <button type="button" className="button" disabled={busy !== ""} onClick={() => void submit(true)}>
            Clear pin
          </button>
        )}
      </div>
    </form>
  );
}
