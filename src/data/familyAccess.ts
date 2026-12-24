/**
 * PHASE 8 — Family / guardian access (founder decision, Joshua 2026-12-06).
 *
 * A family-access viewer is the Individual themself, or a guardian / parent /
 * family member with a recorded relationship. One viewer account, ONE
 * Individual, read-only. The viewer is NOT a staff role: it never holds a
 * membership, so every staff permission check fails closed for it. The
 * enforcement lives in the database (migration
 * 20261206220000_family_viewer_access.sql): viewers read only through
 * viewer_home(), and a restrictive guard on every table refuses them every
 * row and every write. This module only shapes data for the screens.
 */
import type { SessionUser } from "./types";

export const RELATIONSHIP_KINDS = ["self", "legal_guardian", "parent", "sibling", "family_member"] as const;
export type RelationshipKind = (typeof RELATIONSHIP_KINDS)[number];

export const RELATIONSHIP_LABELS: Record<RelationshipKind, string> = {
  self: "The person themself",
  legal_guardian: "Legal guardian",
  parent: "Parent",
  sibling: "Sibling",
  family_member: "Family member",
};

/** The v1 section set, in the order the family view shows it. */
export const FAMILY_VIEW_SECTIONS = [
  "About",
  "Goals",
  "Upcoming appointments",
  "Medicines",
] as const;

/** Roles that give and end family access from the chart. */
export const FAMILY_ACCESS_MANAGER_ROLES = ["administrator", "house_manager"] as const;

export function canManageFamilyAccess(session: Pick<SessionUser, "roleKey"> | null | undefined): boolean {
  return Boolean(session && (FAMILY_ACCESS_MANAGER_ROLES as readonly string[]).includes(session.roleKey));
}

export function isRelationshipKind(value: unknown): value is RelationshipKind {
  return typeof value === "string" && (RELATIONSHIP_KINDS as readonly string[]).includes(value);
}

export type FamilyAccessStatus = "waiting" | "link_expired" | "active" | "ended";

export interface FamilyAccessGrant {
  id: string;
  individualId: string;
  personName: string;
  relationshipKind: RelationshipKind;
  username: string;
  grantedAt: string;
  grantedByName: string;
  activatedAt: string | null;
  revokedAt: string | null;
  revokedByName: string;
  revokeReason: string;
  linkExpiresAt: string | null;
}

/** Demo-store row: the grant plus the fields the server keeps privately. */
export interface LocalFamilyAccessRow extends FamilyAccessGrant {
  agencyId: string;
  viewerUserId: string | null;
  grantedBy: string;
  revokedBy: string | null;
}

export interface FamilyAccessGrantInput {
  individualId: string;
  personName: string;
  relationshipKind: RelationshipKind;
  username: string;
}

/** What staff hand to the family member: a one-time link and the sign-in details. */
export interface FamilyAccessLink {
  relationshipId: string;
  token: string;
  username: string;
  agencyCode: string;
}

export function familyAccessStatus(grant: FamilyAccessGrant, now = Date.now()): FamilyAccessStatus {
  if (grant.revokedAt) return "ended";
  if (grant.activatedAt) return "active";
  if (grant.linkExpiresAt && Date.parse(grant.linkExpiresAt) <= now) return "link_expired";
  return "waiting";
}

export const FAMILY_ACCESS_STATUS_LABELS: Record<FamilyAccessStatus, string> = {
  waiting: "Waiting for them to set a password",
  link_expired: "Link expired",
  active: "Active",
  ended: "Ended",
};

const USERNAME_PATTERN = /^[a-z0-9.]{3,40}$/;

export function validateFamilyAccessGrant(input: FamilyAccessGrantInput): string | null {
  const name = input.personName.trim();
  if (!name || name.length > 200) return "Enter the person's name.";
  if (!isRelationshipKind(input.relationshipKind)) return "Choose how this person is related.";
  if (!USERNAME_PATTERN.test(input.username.trim().toLowerCase())) {
    return "Choose a username with 3–40 letters, numbers, or dots.";
  }
  return null;
}

// ── The family view (viewer_home) ─────────────────────────────────────────

export interface ViewerHome {
  viewer: { name: string; relationshipKind: RelationshipKind };
  agencyName: string;
  profile: {
    fullName: string;
    preferredName: string;
    dateOfBirth: string;
    home: string;
    language: string;
    serviceCoordinator: string;
    planStart: string;
    planEnd: string;
    specializedDiet: string;
    allergies: { allergen: string; reaction: string }[];
  };
  programs: {
    name: string;
    planYear: string;
    effectiveOn: string;
    expiresOn: string;
    goals: string[];
  }[];
  appointments: {
    date: string;
    startTime: string;
    endTime: string;
    provider: string;
    specialty: string;
    reason: string;
    place: string;
  }[];
  medications: {
    name: string;
    strength: string;
    asNeeded: boolean;
    dose: string;
    schedule: string;
    /** Dose times from the order ("08:00", "21:00"); empty for as-needed medicines. */
    times: string[];
    purpose: string;
  }[];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? (value.filter((row) => row && typeof row === "object") as Record<string, unknown>[]) : [];
}

/**
 * Shapes the server's viewer_home() JSON. Only the named fields are copied,
 * so nothing the server might add later reaches the screen by accident.
 */
export function mapViewerHome(raw: unknown): ViewerHome | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const viewer = (row.viewer ?? {}) as Record<string, unknown>;
  const profile = (row.profile ?? {}) as Record<string, unknown>;
  if (!text(profile.fullName)) return null;
  return {
    viewer: {
      name: text(viewer.name),
      relationshipKind: isRelationshipKind(viewer.relationshipKind) ? viewer.relationshipKind : "family_member",
    },
    agencyName: text(row.agencyName),
    profile: {
      fullName: text(profile.fullName),
      preferredName: text(profile.preferredName),
      dateOfBirth: text(profile.dateOfBirth),
      home: text(profile.home),
      language: text(profile.language),
      serviceCoordinator: text(profile.serviceCoordinator),
      planStart: text(profile.planStart),
      planEnd: text(profile.planEnd),
      specializedDiet: text(profile.specializedDiet),
      allergies: list(profile.allergies).map((a) => ({ allergen: text(a.allergen), reaction: text(a.reaction) })),
    },
    programs: list(row.programs).map((p) => ({
      name: text(p.name),
      planYear: text(p.planYear),
      effectiveOn: text(p.effectiveOn),
      expiresOn: text(p.expiresOn),
      goals: Array.isArray(p.goals) ? p.goals.map(text).filter(Boolean) : [],
    })),
    appointments: list(row.appointments).map((a) => ({
      date: text(a.date),
      startTime: text(a.startTime),
      endTime: text(a.endTime),
      provider: text(a.provider),
      specialty: text(a.specialty),
      reason: text(a.reason),
      place: text(a.place),
    })),
    medications: list(row.medications).map((m) => ({
      name: text(m.name),
      strength: text(m.strength),
      asNeeded: m.asNeeded === true,
      dose: text(m.dose),
      schedule: text(m.schedule),
      times: Array.isArray(m.times) ? m.times.map(text).filter((t) => /^\d{1,2}:\d{2}/.test(t)) : [],
      purpose: text(m.purpose),
    })),
  };
}

export function mapFamilyAccessGrant(row: Record<string, unknown>): FamilyAccessGrant {
  return {
    id: text(row.id),
    individualId: text(row.individualId),
    personName: text(row.personName),
    relationshipKind: isRelationshipKind(row.relationshipKind) ? row.relationshipKind : "family_member",
    username: text(row.username),
    grantedAt: text(row.grantedAt),
    grantedByName: text(row.grantedByName),
    activatedAt: row.activatedAt ? text(row.activatedAt) : null,
    revokedAt: row.revokedAt ? text(row.revokedAt) : null,
    revokedByName: text(row.revokedByName),
    revokeReason: text(row.revokeReason),
    linkExpiresAt: row.linkExpiresAt ? text(row.linkExpiresAt) : null,
  };
}

// ── Activation links ──────────────────────────────────────────────────────

/** Every activation token is 32 random bytes, written as 64 hex characters. */
export const FAMILY_TOKEN_LENGTH = 64;
const FAMILY_TOKEN = /^[0-9a-f]{64}$/;
const FAMILY_ROUTE = /^#\/family-activate(?:\/(.*))?$/;

export function familyActivationToken(hash: string): string | undefined {
  const token = familyActivationRoute(hash)?.token;
  return token && FAMILY_TOKEN.test(token) ? token : undefined;
}

/**
 * Any `#/family-activate…` address, whole or not. A link that lost part of
 * its token (cut off when it was copied) still belongs to the family
 * activation page, which explains what went wrong — it must never fall
 * through to the staff sign-in page with no word of explanation.
 */
export function familyActivationRoute(hash: string): { token: string; complete: boolean } | undefined {
  const match = FAMILY_ROUTE.exec(hash);
  if (!match) return undefined;
  let token = match[1] ?? "";
  try {
    token = decodeURIComponent(token);
  } catch {
    // Keep the raw text; it fails the token check below.
  }
  token = token.trim().toLowerCase();
  return { token, complete: FAMILY_TOKEN.test(token) };
}

export function familyActivationUrl(token: string, origin?: string, pathname?: string): string {
  const base = origin ?? globalThis.location?.origin ?? "";
  const path = pathname ?? globalThis.location?.pathname ?? "/";
  return `${base}${path}#/family-activate/${token}`;
}

/** "9:30 AM" from "09:30". */
export function clockLabel(hhmm: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!match) return hhmm;
  const hour = Number(match[1]);
  const suffix = hour >= 12 ? "PM" : "AM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${match[2]} ${suffix}`;
}

/**
 * "at 8:00 AM and 9:00 PM" from ["08:00", "21:00"] — the dose times shown
 * beside a medicine's frequency (F8-2). Same clock style as appointments.
 */
export function medicineTimesLabel(times: readonly string[]): string {
  const labels = [...new Set(times)].sort().map(clockLabel);
  if (labels.length === 0) return "";
  const list = labels.length === 1
    ? labels[0]
    : `${labels.slice(0, -1).join(", ")} and ${labels[labels.length - 1]}`;
  return `at ${list}`;
}
