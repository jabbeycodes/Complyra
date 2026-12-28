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
  NO_FIX_ACCURACY_M,
  isMapPosition,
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

/** Shown by the clock button before the first tap: why, when, and that no is fine. */
export const CLOCK_LOCATION_EXPLAINER =
  "ComplyRer checks where your phone is only when you clock in or out, to confirm you are at the house. If you choose not to share it, you can still clock in and your manager will see that no location was shared.";

/** The minimal position shape both the plugin and the browser return. */
export interface RawPosition {
  coords: { latitude: number; longitude: number; accuracy: number };
}

export type PositionReader = () => Promise<RawPosition>;

/** How long to wait for a fix before giving up (ms). */
export const PUNCH_FIX_TIMEOUT_MS = 15_000;
/**
 * The longest a punch waits in all. The device's own timeout covers finding
 * the position, not the time a permission question sits unanswered, so
 * without this an ignored question would hold up the clock-in for good.
 */
export const PUNCH_FIX_GIVE_UP_MS = 30_000;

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
export async function capturePunchFix(
  read: PositionReader = capacitorReader,
  giveUpMs = PUNCH_FIX_GIVE_UP_MS,
): Promise<PunchFixResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pos = await Promise.race([
      read(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("No answer in time")), giveUpMs);
      }),
    ]);
    const { latitude, longitude, accuracy } = pos.coords;
    // iOS marks a position it does not trust with a negative accuracy.
    if (!isMapPosition(latitude, longitude) || accuracy < 0) return { status: "unavailable" };
    const fix: PunchFix = {
      lat: latitude,
      lng: longitude,
      accuracyM: Number.isFinite(accuracy) ? accuracy : NO_FIX_ACCURACY_M + 1,
      ...(reportedMock(pos) ? { mock: true } : {}),
    };
    return fix.accuracyM > NO_FIX_ACCURACY_M ? { status: "poor", fix } : { status: "ok", fix };
  } catch (err) {
    return isDenied(err) ? { status: "denied" } : { status: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

export interface PreparedPunchLocation {
  /** Undefined when no location was needed, so none was asked for. */
  location: PunchLocationInput | undefined;
  /** How the read went; null when no location was needed. */
  status: PunchFixResult["status"] | null;
}

/**
 * Before a self phone / web punch: ask for location only when it matters.
 * This never stops a punch. Without a usable fix the punch goes ahead and
 * the database flags it for the manager. A poor fix stays on the phone: it
 * counts as no location, so it is not sent.
 */
export async function preparePunchLocation(input: {
  requirement?: () => Promise<ClockLocationRequirement>;
  read?: PositionReader;
}): Promise<PreparedPunchLocation> {
  if (!input.requirement) return { location: undefined, status: null };
  let need: ClockLocationRequirement;
  try {
    need = await input.requirement();
  } catch {
    // The check failed: try for a fix anyway and let the database decide.
    need = { required: true, houses: [] };
  }
  if (!need.required) return { location: undefined, status: null };
  const result = await capturePunchFix(input.read);
  const fix = result.status === "ok" ? result.fix : null;
  return { location: { fix, houses: need.houses }, status: result.status };
}

/**
 * What to tell the person after a punch saved without a location. Read from
 * the saved punch, so it says only what the manager will really see.
 */
export function missingLocationNote(
  kind: "in" | "out",
  status: PreparedPunchLocation["status"],
  saved: { exceptionFlags?: readonly string[] | null },
): string | null {
  if (!saved.exceptionFlags?.includes("no_location")) return null;
  const done = kind === "in" ? "You are clocked in." : "You are clocked out.";
  return status === "denied"
    ? `${done} Location is off for ComplyRer, so your manager will see that no location was shared. To share it next time, turn on location for ComplyRer in your phone's settings.`
    : `${done} This phone could not find where you are, so your manager will see that no location was shared. There is nothing more you need to do.`;
}
