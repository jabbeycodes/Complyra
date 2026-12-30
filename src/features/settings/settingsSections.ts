/** Which parts of Settings a person sees, and whose setting each one is. */
import { hasPermission } from "../../data/permissions";
import type { SessionUser } from "../../data/types";
import { settingsDiscoveryLinks } from "../settingsDiscoveryLinks";

export type SettingsScope = "Whole agency" | "Per site" | "Only you";
export type SettingsSectionId = "organization" | "session" | "access" | "compliance" | "rules" | "hr" | "signatures" | "homes" | "personal";

export interface SettingsSection {
  id: SettingsSectionId;
  title: string;
  hint: string;
  scope: SettingsScope;
}

/**
 * T814: the roles that read the agency-wide settings (each section's own
 * editor still decides who may change it). Anyone else, a DSP or a role this
 * page does not know, gets their own account, plus only the sections a named
 * permission opens. A section left out is never mounted, so it loads nothing.
 */
const AGENCY_SETTINGS_ROLES: readonly string[] = [
  "administrator", "compliance_admin", "program_manager", "house_manager", "nurse", "hr", "auditor",
];

export function readsAgencySettings(session: Pick<SessionUser, "roleKey">): boolean {
  return AGENCY_SETTINGS_ROLES.includes(session.roleKey);
}

const section = (id: SettingsSectionId, title: string, hint: string, scope: SettingsScope): SettingsSection => ({ id, title, hint, scope });

/**
 * T661: on a phone "Your account" leads. Everything else on the page is the
 * agency's, and the one section every person needs was at the very bottom.
 */
export function settingsSections(session: SessionUser, options: { phone?: boolean } = {}): SettingsSection[] {
  const agency = readsAgencySettings(session);
  const all: Array<[boolean, SettingsSection]> = [
    [agency, section("organization", "Organization and branding", "Provider code and logo", "Whole agency")],
    [agency, section("session", "Session security", "Automatic sign-out on shared devices", "Whole agency")],
    [hasPermission(session, "roles.manage") || hasPermission(session, "members.invite"),
      section("access", "People and access", "Roles and new members", "Whole agency")],
    [agency, section("compliance", "Compliance and documentation", "Due dates, templates and consent types", "Whole agency")],
    [session.roleKey === "administrator",
      section("rules", "Agency rules", "Documentation, medication, hours and reminders", "Whole agency")],
    [settingsDiscoveryLinks(session).some((l) => l.area === "hr"),
      section("hr", "HR, scheduling and pay", "Overtime pay, time off and the clock", "Whole agency")],
    [agency, section("signatures", "Signatures", "How staff may sign", "Whole agency")],
    // D64 ripple: the phone clock-in switches live here, so a holder of
    // timeclock.manage_remote_punch (HR by default, or anyone granted it)
    // sees Homes too.
    [["administrator", "program_manager", "house_manager"].includes(session.roleKey)
      || hasPermission(session, "timeclock.manage_remote_punch"),
      section("homes", "Homes", "Shift times and home facts", "Per site")],
    [true, section("personal", "Your account", "Your signature and profile", "Only you")],
  ];
  const shown = all.filter(([show]) => show).map(([, s]) => s);
  if (!options.phone) return shown;
  return [...shown.filter((s) => s.id === "personal"), ...shown.filter((s) => s.id !== "personal")];
}
