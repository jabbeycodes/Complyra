/**
 * Individuals' profile photos. The database enforces the same rules
 * (20261204120000_individual_photos.sql); this copy decides what to show.
 */
export type PhotoEditors = "managers" | "managers_and_nurses" | "all_care_staff";
export type PhotoConsentMode = "off" | "reminder" | "required";
export type PhotographConsent = "given" | "declined" | "missing" | "unknown";

export interface IndividualPhoto {
  id: string;
  agencyId: string;
  individualId: string;
  storagePath: string;
  takenOn: string;
  uploadedByName: string;
  createdAt: string;
  endedAt: string | null;
  endedByName: string | null;
  endReason: string | null;
}

/** The consent register type that covers identification photographs. */
export const PHOTOGRAPH_CONSENT_TYPE = "photograph";
/** Stored photos are square JPEGs this wide. */
export const PHOTO_SIZE = 640;
export const PHOTO_MAX_SOURCE_BYTES = 25 * 1024 * 1024;

const MANAGERS = ["administrator", "program_manager", "house_manager"];

export function canEditIndividualPhoto(roleKey: string, editors: PhotoEditors): boolean {
  if (MANAGERS.includes(roleKey)) return true;
  if (roleKey === "nurse") return editors !== "managers";
  return roleKey === "dsp" && editors === "all_care_staff";
}

export function photoConsentGate(
  mode: PhotoConsentMode,
  consent: PhotographConsent,
): { allowed: boolean; message: string } {
  if (mode === "off") return { allowed: true, message: "" };
  if (consent === "declined") {
    return { allowed: false, message: "Photograph consent was declined. A photo cannot be added." };
  }
  if (mode === "required" && consent !== "given") {
    return { allowed: false, message: "Record photograph consent before adding a photo." };
  }
  return {
    allowed: true,
    message:
      consent === "missing"
        ? "Photograph consent is not on file. Record it in Rights & consents."
        : "",
  };
}

/** True once `months` full months have passed since the photo was taken. */
export function photoUpdateDue(takenOn: string | null | undefined, months: number, today: string): boolean {
  if (!takenOn || months <= 0) return false;
  const [year, month, day] = takenOn.split("-").map(Number);
  const target = year * 12 + (month - 1) + months;
  const dueYear = Math.floor(target / 12);
  const dueMonth = target % 12;
  const lastDay = new Date(Date.UTC(dueYear, dueMonth + 1, 0)).getUTCDate();
  const due = new Date(Date.UTC(dueYear, dueMonth, Math.min(day, lastDay))).toISOString().slice(0, 10);
  return today >= due;
}

export interface Framing {
  /** 1 fits the short side; larger moves in. */
  zoom: number;
  /** 0–1 across and down the room that is left. */
  x: number;
  y: number;
}

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** The square of the source picture that becomes the photo. */
export function cropRect(width: number, height: number, framing: Framing) {
  const size = Math.min(width, height) / clamp(framing.zoom, 1, 4);
  return {
    sx: (width - size) * clamp(framing.x, 0, 1),
    sy: (height - size) * clamp(framing.y, 0, 1),
    size,
  };
}

/** Width and height after `turns` clockwise quarter turns. */
export function uprightSize(width: number, height: number, turns: number) {
  return turns % 2 ? { width: height, height: width } : { width, height };
}
