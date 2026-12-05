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

const section = (id: SettingsSectionId, title: string, hint: string, scope: SettingsScope): SettingsSection => ({ id, title, hint, scope });

export function settingsSections(session: SessionUser): SettingsSection[] {
  const all: Array<[boolean, SettingsSection]> = [
    [true, section("organization", "Organization and branding", "Provider code and logo", "Whole agency")],
    [true, section("session", "Session security", "Automatic sign-out on shared devices", "Whole agency")],
    [hasPermission(session, "roles.manage") || hasPermission(session, "members.invite"),
      section("access", "People and access", "Roles and new members", "Whole agency")],
    [true, section("compliance", "Compliance and documentation", "Due dates, templates and consent types", "Whole agency")],
    [session.roleKey === "administrator",
      section("rules", "Agency rules", "Documentation, medication, hours and reminders", "Whole agency")],
    [settingsDiscoveryLinks(session).some((l) => l.area === "hr"),
      section("hr", "HR, scheduling and pay", "Overtime pay, time off and the clock", "Whole agency")],
    [true, section("signatures", "Signatures", "How staff may sign", "Whole agency")],
    [["administrator", "program_manager", "house_manager"].includes(session.roleKey),
      section("homes", "Homes", "Shift times and home facts", "Per site")],
    [true, section("personal", "Your account", "Your signature and profile", "Only you")],
  ];
  return all.filter(([show]) => show).map(([, s]) => s);
}
