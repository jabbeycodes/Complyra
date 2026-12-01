import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  blankConsultationFields,
  consultationStatusLabel,
  signingGaps,
  validateConsultationForm,
  type SaveConsultationFormInput,
} from "./consultationForms";
import { DEFAULT_OPERATING_RULES, operatingRulesFrom } from "./rules";

const PNG = "data:image/png;base64,iVBORw0KGgo=";

function ready(overrides: Partial<SaveConsultationFormInput> = {}): SaveConsultationFormInput {
  return {
    ...blankConsultationFields("Annual physical"),
    appointmentId: "appt-1",
    status: "signed",
    findings: "Blood pressure normal.",
    followUpRequired: false,
    providerName: "Dr. Rivera",
    providerSignature: PNG,
    signedOn: "2026-11-30",
    ...overrides,
  };
}

describe("consultation form rules", () => {
  it("starts blank with the appointment's reason", () => {
    const blank = blankConsultationFields("Seizure follow-up");
    assert.equal(blank.reasonForVisit, "Seizure follow-up");
    assert.equal(blank.followUpRequired, null);
    assert.equal(consultationStatusLabel(null), "Not started");
  });

  it("lists what is still needed to sign, in plain words", () => {
    const gaps = signingGaps(blankConsultationFields(), DEFAULT_OPERATING_RULES);
    assert.deepEqual(gaps, [
      "findings",
      "whether follow-up is needed",
      "the provider's name",
      "the provider's signature",
      "the signature date",
    ]);
    assert.deepEqual(signingGaps(ready(), DEFAULT_OPERATING_RULES), []);
  });

  it("needs a follow-up date when follow-up is required", () => {
    assert.deepEqual(signingGaps(ready({ followUpRequired: true }), DEFAULT_OPERATING_RULES), [
      "the follow-up date",
    ]);
  });

  it("follows the agency's signature rule", () => {
    const typed = operatingRulesFrom([
      { key: "health.consultation_signature", value: "typed" } as never,
    ]);
    assert.equal(typed.consultationSignature, "typed");
    assert.deepEqual(signingGaps(ready({ providerSignature: null }), typed), []);
    assert.deepEqual(signingGaps(ready({ providerSignature: null }), DEFAULT_OPERATING_RULES), [
      "the provider's signature",
    ]);
  });

  it("follows the agency's findings rule", () => {
    const optional = operatingRulesFrom([
      { key: "health.consultation_require_findings", value: false } as never,
    ]);
    assert.deepEqual(signingGaps(ready({ findings: "" }), optional), []);
    assert.deepEqual(signingGaps(ready({ findings: " " }), DEFAULT_OPERATING_RULES), ["findings"]);
  });

  it("lets a draft save with gaps but refuses to sign with them", () => {
    const draft = validateConsultationForm(
      { ...blankConsultationFields(), appointmentId: "appt-1", status: "draft", findings: "  noted  " },
      DEFAULT_OPERATING_RULES,
    );
    assert.equal(draft.findings, "noted");
    assert.throws(
      () => validateConsultationForm(ready({ providerName: " " }), DEFAULT_OPERATING_RULES),
      /Before signing, add: the provider's name/,
    );
  });

  it("drops a follow-up date when follow-up is not required", () => {
    const clean = validateConsultationForm(
      ready({ followUpRequired: false, followUpDate: "2027-01-05" }),
      DEFAULT_OPERATING_RULES,
    );
    assert.equal(clean.followUpDate, null);
  });

  it("refuses a signature that is not a PNG and bad dates", () => {
    assert.throws(
      () => validateConsultationForm(ready({ providerSignature: "javascript:x" }), DEFAULT_OPERATING_RULES),
      /signature could not be read/,
    );
    assert.throws(
      () => validateConsultationForm(ready({ signedOn: "2026-02-30" }), DEFAULT_OPERATING_RULES),
      /valid signature date/,
    );
  });

  it("refuses overlong text", () => {
    assert.throws(
      () => validateConsultationForm(ready({ findings: "x".repeat(8001) }), DEFAULT_OPERATING_RULES),
      /Findings is too long/,
    );
  });
});
