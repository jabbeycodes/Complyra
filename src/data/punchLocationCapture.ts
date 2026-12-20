/**
 * D71: read the phone's location at the moment of a clock in or out — never
 * in the background, never on a timer. One path for every platform:
 * @capacitor/geolocation (Capacitor 8 line) uses the native location service
 * on iOS / Android and falls back to navigator.geolocation on the web.
 *
 * The decision is the database's (private.enforce_punch_geofence). This only
 * gathers the fix and turns failures into plain words for the Time Clock.
 */
import {
  GEOFENCE_NO_FIX_MESSAGE,
  NO_FIX_ACCURACY_M,
  type ClockLocationRequirement,
  type PunchFix,
  type PunchLocationInput,
} from "./geofence";

export type PunchFixResult =
  | { status: "ok"; fix: PunchFix }
  /** A fix came back, but worse than 500 m: it counts as no fix. */
  | { status: "poor"; fix: PunchFix }
  | { status: "denied" }
  | { status: "unavailable" };

/** Plain words when location is turned off for the app. */
export const LOCATION_DENIED_MESSAGE =
  "Location is turned off for ComplyRer, so this phone cannot clock you in. Turn on location for ComplyRer in your phone's settings, or clock in on the house kiosk, or send a missed-punch report.";

/** The minimal position shape both the plugin and the browser return. */
export interface RawPosition {
  coords: { latitude: number; longitude: number; accuracy: number };
}

export type PositionReader = () => Promise<RawPosition>;

/** How long to wait for a fix before giving up (ms). */
export const PUNCH_FIX_TIMEOUT_MS = 15_000;

async function capacitorReader(): Promise<RawPosition> {
  const { Geolocation } = await import("@capacitor/geolocation");
  return Geolocation.getCurrentPosition({
    enableHighAccuracy: true,
    timeout: PUNCH_FIX_TIMEOUT_MS,
    maximumAge: 0,
  });
}

function isDenied(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  // Browser GeolocationPositionError.PERMISSION_DENIED === 1; the native
  // plugin rejects with a message saying the permission was denied.
  if (e && e.code === 1) return true;
  const text = String(e?.message ?? err ?? "").toLowerCase();
  return text.includes("denied") || text.includes("not authorized") || text.includes("permission");
}

/**
 * The mock-location signal. @capacitor/geolocation 8.x does not expose
 * Android's Location.isMock(); a platform that adds it (or a small native
 * bridge later) is read here without another change.
 */
function reportedMock(pos: RawPosition): boolean {
  const p = pos as unknown as { coords?: { isMock?: unknown; mocked?: unknown }; isMock?: unknown; mocked?: unknown };
  return p.isMock === true || p.mocked === true || p.coords?.isMock === true || p.coords?.mocked === true;
}

/** Read one fix. Never throws. */
export async function capturePunchFix(read: PositionReader = capacitorReader): Promise<PunchFixResult> {
  try {
    const pos = await read();
    const { latitude, longitude, accuracy } = pos.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { status: "unavailable" };
    const fix: PunchFix = {
      lat: latitude,
      lng: longitude,
      accuracyM: Number.isFinite(accuracy) ? Math.max(0, accuracy) : NO_FIX_ACCURACY_M + 1,
      ...(reportedMock(pos) ? { mock: true } : {}),
    };
    return fix.accuracyM > NO_FIX_ACCURACY_M ? { status: "poor", fix } : { status: "ok", fix };
  } catch (err) {
    return isDenied(err) ? { status: "denied" } : { status: "unavailable" };
  }
}

export type PreparedPunchLocation =
  | { ok: true; location: PunchLocationInput | undefined }
  | { ok: false; message: string };

/**
 * Before a self phone / web punch: ask for location only when it decides
 * the punch. A clock-in with no usable fix stops here with plain words (the
 * database would refuse it anyway); a clock-out goes ahead without one and
 * the database flags it for the manager.
 */
export async function preparePunchLocation(input: {
  kind: "in" | "out";
  requirement?: () => Promise<ClockLocationRequirement>;
  read?: PositionReader;
}): Promise<PreparedPunchLocation> {
  if (!input.requirement) return { ok: true, location: undefined };
  let need: ClockLocationRequirement;
  let checkFailed = false;
  try {
    need = await input.requirement();
  } catch {
    // The check failed: try for a fix anyway and let the database decide.
    need = { required: true, houses: [] };
    checkFailed = true;
  }
  if (!need.required) return { ok: true, location: undefined };
  const result = await capturePunchFix(input.read);
  if (result.status === "ok") {
    return { ok: true, location: { fix: result.fix, houses: need.houses } };
  }
  if (input.kind === "out" || checkFailed) {
    return {
      ok: true,
      location: { fix: result.status === "poor" ? result.fix : null, houses: need.houses },
    };
  }
  return {
    ok: false,
    message: result.status === "denied" ? LOCATION_DENIED_MESSAGE : GEOFENCE_NO_FIX_MESSAGE,
  };
}
