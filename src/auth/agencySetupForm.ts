import { AGENCY_SLUG_PATTERN } from "../data/agencyCode";
import { USERNAME_PATTERN } from "../data/types";
import { isUsStateCode } from "../data/usStates";

/**
 * T647/T648: the agency setup form's rules, said before the form is sent.
 * They match the create-agency function, which stays the authority; checking
 * here means nobody has to send the form to find out what it wants.
 */
export interface AgencySetupValues {
  name: string;
  stateCode: string;
  slug: string;
  adminFullName: string;
  adminUsername: string;
  adminTempPassword: string;
  /** Optional: only its shape is checked. */
  email: string;
}

export type AgencySetupField = keyof AgencySetupValues;

/** Screen order, so the first problem is the one highest on the page. */
export const AGENCY_SETUP_FIELDS: readonly AgencySetupField[] = [
  "name",
  "stateCode",
  "slug",
  "email",
  "adminFullName",
  "adminUsername",
  "adminTempPassword",
];

export function agencySetupProblems(
  values: AgencySetupValues,
): Partial<Record<AgencySetupField, string>> {
  const problems: Partial<Record<AgencySetupField, string>> = {};
  if (!values.name.trim()) problems.name = "Enter the agency name.";
  if (!isUsStateCode(values.stateCode)) problems.stateCode = "Choose your home state.";
  if (!values.slug) problems.slug = "Enter a short name for the provider code.";
  else if (!AGENCY_SLUG_PATTERN.test(values.slug)) {
    problems.slug = "Use 2 to 20 letters or numbers.";
  }
  if (values.email.trim() && !/^\S+@\S+\.\S+$/.test(values.email.trim())) {
    problems.email = "Enter a full email address, like name@agency.com, or leave this blank.";
  }
  if (!values.adminFullName.trim()) {
    problems.adminFullName = "Enter the first administrator’s name.";
  }
  const username = values.adminUsername.trim();
  if (!username) problems.adminUsername = "Enter a username.";
  else if (!USERNAME_PATTERN.test(username)) {
    problems.adminUsername = "Use 3 to 40 letters, numbers or dots. No spaces.";
  }
  if (!values.adminTempPassword) problems.adminTempPassword = "Enter a password.";
  else if (values.adminTempPassword.length < 8) {
    problems.adminTempPassword = "Use at least 8 characters.";
  }
  return problems;
}

/** "Pat Okonkwo" → "pat.okonkwo", never longer than a username may be. */
export function suggestUsername(fullName: string) {
  return fullName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ".")
    .slice(0, 40)
    .replace(/^\.+|\.+$/g, "");
}

export const REVIEW_CONTACT_EMAIL = "hello@complyrer.com";

/** T646: opens an email that already says which agency it is about. */
export function reviewContactHref(agencyCode?: string) {
  const subject = agencyCode ? `Agency review: ${agencyCode}` : "Agency setup question";
  return `mailto:${REVIEW_CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}`;
}
