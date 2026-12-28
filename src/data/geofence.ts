/**
 * D71 — GPS-locked clock-in (Josh, 2026-12-20): "The clock ins must be gps
 * locked one can only sign in when at the house, the program site is usually
 * the actual address".
 *
 * This module is the ONE TypeScript statement of the geofence rules. The
 * hosted database enforces them in private.enforce_punch_geofence
 * (supabase/migrations/20261224200000_d71_gps_clock_lock.sql) — a BEFORE
 * INSERT trigger on hr_punches the client cannot skip; the local (demo) store
 * calls evaluatePunchGeofence directly. Wording, thresholds and the decision
 * must stay identical in both — src/data/geofence.test.ts pins the SQL side.
 *
 * Rules:
 *   - A house is LOCKED when it has a pin (latitude + longitude) and its
 *     gps_required switch is on (default on).
 *   - A phone / web punch is checked against the person's houses: the home
 *     house plus active house-level assignments — or, for a transfer, the
 *     destination house only.
 *   - No locked house → today's behaviour (accept, nothing kept).
 *   - Inside: distance ≤ radius + min(accuracy, radius) for some locked house.
 *   - One of the person's houses is unlocked → accept (they may be at the
 *     house with no pin; it cannot be judged). No distance, house or flag.
 *   - No usable fix (location denied / unavailable, malformed, or accuracy
 *     worse than 500 m) → accepted and flagged no_location, clocking in or out. A phone
 *     that cannot or may not share its location never blocks care work.
 *   - Otherwise, outside: a CLOCK-IN (or transfer) is refused: "You look
 *     about X from {house}. Clock in when you arrive at the house."; a
 *     CLOCK-OUT is accepted and flagged outside_geofence.
 *   - The #495 exception queue shows both flags as location exceptions.
 *   - A mock (simulated) location is flagged mock_location, never blocked.
 *   - Only a location that decided the punch is kept (usable, and every house
 *     locked); an unusable one is not sent.
 *   - The kiosk and punches written for someone else (manager add / edit,
 *     an approved missed-punch report) are exempt.
 *
 * Distance: plain haversine (mean Earth radius 6,371,008.8 m). At house scale
 * the error against an ellipsoid model is centimetres — no PostGIS needed.
 */

import { plainText } from "./plainText";

export const EARTH_RADIUS_M = 6_371_008.8;
export const DEFAULT_GEOFENCE_RADIUS_M = 150;
export const MIN_GEOFENCE_RADIUS_M = 50;
export const MAX_GEOFENCE_RADIUS_M = 1000;
/** Accuracy worse than this counts as no fix at all. */
export const NO_FIX_ACCURACY_M = 500;

/** Radius choices offered on Settings → Homes (meters). */
export const GEOFENCE_RADIUS_CHOICES_M: readonly number[] = [100, 150, 250, 400];

export const GEOFENCE_SET_PIN_PROMPT = "Set the house pin to turn on GPS lock";

export const GEOFENCE_PIN_REFUSED_MESSAGE = "You don't have permission to change the house pin.";

/** Location exception flags (hr_punches.exception_flags), server-stamped. */
export type LocationExceptionFlag = "outside_geofence" | "no_location" | "mock_location";
export const LOCATION_EXCEPTION_FLAGS: readonly LocationExceptionFlag[] = [
  "outside_geofence",
  "no_location",
  "mock_location",
];

/** What the phone reported at the moment of the punch. */
export interface PunchFix {
  lat: number;
  lng: number;
  /** Reported accuracy, meters. */
  accuracyM: number;
  /** The device said the location is simulated (Android mock provider). */
  mock?: boolean;
}

/** One house a punch is checked against (private.clock_geofence_houses). */
export interface GeofenceHouse {
  siteId: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  gpsRequired: boolean;
}

export function isHouseLocked(h: Pick<GeofenceHouse, "latitude" | "longitude" | "gpsRequired">): boolean {
  return h.latitude != null && h.longitude != null && h.gpsRequired;
}

/** A real place on the map (false for NaN and infinities). */
export function isMapPosition(lat: number, lng: number): boolean {
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** Has a usable fix: a place on the map, with accuracy from 0 to 500 m. */
export function hasUsableFix(fix: PunchFix | null | undefined): fix is PunchFix {
  return (
    fix != null && isMapPosition(fix.lat, fix.lng) && fix.accuracyM >= 0 && fix.accuracyM <= NO_FIX_ACCURACY_M
  );
}

function radians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/** Great-circle distance in meters (private.haversine_m). */
export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const a =
    Math.sin(radians(lat2 - lat1) / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lng2 - lng1) / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** SQL round(): half away from zero. */
function roundHalfAway(n: number): number {
  return Math.sign(n) * Math.round(Math.abs(n));
}

/**
 * "900 feet", "0.4 miles", "1 mile", "12 miles" (private.describe_distance).
 * Feet under 1,000 ft, rounded to 50 (at least 50); miles to one decimal
 * under 10; whole miles beyond.
 */
export function describeDistance(meters: number | null | undefined): string {
  if (meters == null || !Number.isFinite(meters)) return "an unknown distance";
  const feet = meters * 3.28084;
  if (feet < 1000) return `${Math.max(50, roundHalfAway(feet / 50) * 50)} feet`;
  const miles = meters / 1609.344;
  if (miles < 9.95) {
    const tenth = roundHalfAway(miles * 10) / 10;
    return tenth === 1 ? "1 mile" : `${tenth.toFixed(1)} miles`;
  }
  return `${roundHalfAway(miles)} miles`;
}

/** The house as a sentence names it: no formatting tags (T728), "the house" when there is no name. */
export function houseWords(name: string | null | undefined): string {
  return plainText(name ?? "").trim() || "the house";
}

/** The plain refusal (private.geofence_outside_message). */
export function geofenceOutsideMessage(meters: number | null | undefined, houseName: string | null | undefined): string {
  return `You look about ${describeDistance(meters)} from ${houseWords(houseName)}. Clock in when you arrive at the house.`;
}

/**
 * Where a phone punch was taken, for a manager: distance and house, never
 * bare coordinates. Null for a punch that carries no location facts (kiosk,
 * manager entry, a house with no pin).
 */
export function punchLocationWords(
  punch: { exceptionFlags?: readonly string[] | null; distanceM?: number | null },
  houseName: string | null | undefined,
): string | null {
  const flags = punch.exceptionFlags ?? [];
  const mock = flags.includes("mock_location") ? " (simulated location)" : "";
  if (flags.includes("no_location")) return `No location shared${mock}`;
  if (punch.distanceM == null) return mock ? "Simulated location" : null;
  return `About ${describeDistance(punch.distanceM)} from ${houseWords(houseName)}${mock}`;
}

/** meters → "about 490 ft" for the radius control. */
const radiusFeet = (meters: number) => Math.round((meters * 3.28084) / 10) * 10;

export function radiusLabel(meters: number): string {
  return `${meters} m (about ${radiusFeet(meters)} ft)`;
}

/** Short enough to read in full in a phone's select; its field says "about". */
export function radiusChoiceLabel(meters: number): string {
  return `${meters} m (${radiusFeet(meters)} ft)`;
}

export function validateGeofenceRadius(meters: number): void {
  if (!Number.isFinite(meters) || meters < MIN_GEOFENCE_RADIUS_M || meters > MAX_GEOFENCE_RADIUS_M) {
    throw new Error("Pick a distance between 50 and 1000 meters.");
  }
}

/** Same checks as public.set_site_gps_pin, before the round trip. */
export function validateHousePin(input: { latitude: number | null; longitude: number | null; radiusM: number }): void {
  const { latitude, longitude } = input;
  if ((latitude == null) !== (longitude == null)) {
    throw new Error("Enter both numbers of the pin, or clear both.");
  }
  if (
    latitude != null &&
    longitude != null &&
    (!Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180)
  ) {
    throw new Error("That pin is not a place on the map. Check the numbers.");
  }
  validateGeofenceRadius(input.radiusM);
}

/** True when a phone punch should ask for a location (every house is locked). */
export function locationRequiredFor(houses: readonly GeofenceHouse[]): boolean {
  return houses.length > 0 && houses.every(isHouseLocked);
}

export type GeofenceDecision =
  | {
      outcome: "accept";
      flags: LocationExceptionFlag[];
      distanceM: number | null;
      geofenceSiteId: string | null;
    }
  | { outcome: "refuse"; message: string; distanceM: number | null; geofenceSiteId: string | null };

/**
 * The decision for a self phone / web punch (private.enforce_punch_geofence).
 * houses: the person's houses (or, for a transfer, the destination only).
 */
export function evaluatePunchGeofence(input: {
  kind: "in" | "out" | "transfer";
  fix: PunchFix | null | undefined;
  houses: readonly GeofenceHouse[];
}): GeofenceDecision {
  const isIn = input.kind === "in" || input.kind === "transfer";
  const fix = hasUsableFix(input.fix) ? input.fix : null;

  let anyLocked = false;
  let anyUnlocked = false;
  let best: { house: GeofenceHouse; d: number | null; inside: boolean } | null = null;
  for (const h of input.houses) {
    if (!isHouseLocked(h)) {
      anyUnlocked = true;
      continue;
    }
    anyLocked = true;
    if (fix) {
      const d = haversineMeters(fix.lat, fix.lng, h.latitude as number, h.longitude as number);
      const inside = d <= h.radiusM + Math.min(fix.accuracyM, h.radiusM);
      if (
        best === null ||
        (inside && !best.inside) ||
        (inside === best.inside && d < (best.d ?? Infinity))
      ) {
        best = { house: h, d, inside };
      }
    } else if (best === null || h.name < best.house.name) {
      best = { house: h, d: null, inside: false };
    }
  }

  if (anyUnlocked || !anyLocked || !best) {
    return { outcome: "accept", flags: [], distanceM: null, geofenceSiteId: null };
  }
  const distanceM = fix && best.d != null ? roundHalfAway(best.d) : null;
  const geofenceSiteId = best.house.siteId;
  if (isIn && fix && !best.inside) {
    return {
      outcome: "refuse",
      message: geofenceOutsideMessage(best.d, best.house.name),
      distanceM,
      geofenceSiteId,
    };
  }
  const flags: LocationExceptionFlag[] = [];
  if (input.fix?.mock) flags.push("mock_location");
  if (!fix) flags.push("no_location");
  else if (!best.inside) flags.push("outside_geofence");
  return { outcome: "accept", flags, distanceM, geofenceSiteId };
}

/** One house's row on Settings → Homes → GPS clock-in. */
export interface HouseGpsPin {
  siteId: string;
  name: string;
  /** street, city, ST zip — what the address lookup searches for. */
  addressLine: string;
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  gpsRequired: boolean;
  pinSource: "geocoded" | "device" | "manual" | null;
  pinSetAt: string | null;
  canChange: boolean;
}

export interface HouseGpsPinInput {
  latitude: number | null;
  longitude: number | null;
  radiusM: number;
  gpsRequired: boolean;
  source: "geocoded" | "device" | "manual";
}

/** What the Time Clock screen needs before a punch. */
export interface ClockLocationRequirement {
  /** Every house the person works at is locked: ask for a fix at the punch. */
  required: boolean;
  /**
   * The houses, for the local (demo) store's mirror of the database check.
   * The hosted API leaves this empty: the database decides.
   */
  houses: GeofenceHouse[];
}

/** The location sent with a self phone / web punch. */
export interface PunchLocationInput {
  fix: PunchFix | null;
  /** Local store only (see ClockLocationRequirement.houses). */
  houses?: GeofenceHouse[];
}

/** "38.62700, -90.19940" */
export function formatPin(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/** A map link to check the pin by eye (opens outside the app). */
export function pinMapUrl(lat: number, lng: number): string {
  return `https://www.openstreetmap.org/?mlat=${lat.toFixed(6)}&mlon=${lng.toFixed(6)}#map=18/${lat.toFixed(6)}/${lng.toFixed(6)}`;
}
