export const intakeFields = [
  { key: "name", label: "Full name" },
  { key: "email", label: "Email address", type: "email" },
  { key: "phone", label: "Phone number", type: "tel" },
  { key: "address", label: "Mailing address" },
  { key: "position", label: "Position applied for" },
  { key: "availability", label: "Employment preferences and availability", multiline: true },
  { key: "education", label: "Education history", multiline: true },
  { key: "employment_history", label: "Employment history", multiline: true },
  { key: "emergency_contacts", label: "Emergency contacts", multiline: true },
  { key: "references", label: "References", multiline: true },
  { key: "resume", label: "CV or résumé", upload: true },
  { key: "education_certificate", label: "High school or education certificate", upload: true },
  { key: "cpr_certificate", label: "CPR or First Aid certificate", upload: true },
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
  fields: FieldSettings;
}
