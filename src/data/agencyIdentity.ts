export interface AgencyIdentity {
  address: string;
  phone: string;
  email: string;
  providerType: string;
  licenseNumber: string;
  timezone: string;
}

export const agencyIdentityFields = [
  { key: "address", column: "address", label: "Address", type: "text" },
  { key: "phone", column: "phone", label: "Phone", type: "tel" },
  { key: "email", column: "email", label: "Email", type: "email" },
  { key: "providerType", column: "provider_type", label: "Provider type", type: "text" },
  { key: "licenseNumber", column: "license_number", label: "DMH or license number", type: "text" },
  { key: "timezone", column: "timezone", label: "Time zone", type: "text" },
] as const;

/** The US zones, by the names people use. */
export const AGENCY_TIMEZONES = [
  { value: "America/New_York", label: "Eastern time" },
  { value: "America/Chicago", label: "Central time" },
  { value: "America/Denver", label: "Mountain time" },
  { value: "America/Phoenix", label: "Arizona time" },
  { value: "America/Los_Angeles", label: "Pacific time" },
  { value: "America/Anchorage", label: "Alaska time" },
  { value: "Pacific/Honolulu", label: "Hawaii time" },
] as const;

/** "Mountain time". A zone that is not on the list keeps its own name. */
export function agencyTimezoneLabel(timezone: string): string {
  return AGENCY_TIMEZONES.find((zone) => zone.value === timezone)?.label ?? timezone;
}

export function normalizeAgencyIdentity(value: Partial<AgencyIdentity> = {}): AgencyIdentity {
  return Object.fromEntries(agencyIdentityFields.map(({ key }) =>
    [key, String(value[key] ?? "").trim().slice(0, 240)],
  )) as unknown as AgencyIdentity;
}

export function agencyIdentityFromRow(row: Record<string, unknown>): AgencyIdentity {
  return normalizeAgencyIdentity(Object.fromEntries(agencyIdentityFields.map(({ key, column }) =>
    [key, row[column]],
  )));
}
