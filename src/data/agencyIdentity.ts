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
  { key: "timezone", column: "timezone", label: "Timezone", type: "text" },
] as const;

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
