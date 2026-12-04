export const intakeFields = [
  { key: "name", label: "Full name" },
  { key: "email", label: "Email address", type: "email" },
  { key: "phone", label: "Phone number", type: "tel" },
  { key: "address", label: "Mailing address" },
  { key: "position", label: "Position applied for" },
  { key: "availability", label: "Employment preferences and availability", multiline: true },
  { key: "education", label: "Education history", multiline: true },
  { key: "employment_history", label: "Employment history", multiline: true },
  { key: "emergency_name", label: "Emergency contact name" },
  { key: "emergency_relationship", label: "Emergency contact relationship" },
  { key: "emergency_phone", label: "Emergency contact phone", type: "tel" },
  { key: "emergency_contacts", label: "Additional emergency contacts", multiline: true },
  { key: "references", label: "References", multiline: true },
  { key: "resume", label: "CV or résumé", upload: true },
  { key: "education_certificate", label: "High school or education certificate", upload: true },
  { key: "cpr_certificate", label: "CPR or First Aid certificate", upload: true },
  { key: "identity_document", label: "Government identification", upload: true, postHire: true },
  { key: "social_security_document", label: "Social Security documentation", upload: true, postHire: true },
  { key: "drivers_license", label: "Driver’s license", upload: true, postHire: true },
  { key: "other_document", label: "Other agency-required document", upload: true, postHire: true },
  { key: "consent", label: "Agency consent" },
  { key: "declaration", label: "I certify that the information I provided is accurate." },
  { key: "signature", label: "Electronic signature (type your full name)" },
] as const;

export type FieldKey = typeof intakeFields[number]["key"];
export type FieldMode = "required" | "optional" | "hidden";
export type FieldSettings = Partial<Record<FieldKey, FieldMode>>;
export type Answers = Partial<Record<FieldKey, string>>;

export function candidateIntakeToken(hash: string) {
  return /^#\/candidate-intake\/([0-9a-f]{64})$/.exec(hash)?.[1];
}

export interface PublicIntake {
  agency: string;
  followUp: boolean;
  consentText: string | null;
  fields: FieldSettings;
}
