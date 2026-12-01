/**
 * The interactive demo's consultation packets: a signed one with every
 * field the PDF fills in, a draft staff started, and Ellis's visits left
 * blank for the fill-from-scratch test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEvergreenSeed } from "./seed";
import { signingGaps } from "./consultationForms";
import { todayIso } from "./chart";

test("the demo has one signed packet and one draft, on real appointments", () => {
  const db = createEvergreenSeed();
  const forms = db.consultationForms ?? [];
  const signed = forms.find((row) => row.status === "signed");
  const draft = forms.find((row) => row.status === "draft");
  assert.ok(signed && draft);
  for (const form of [signed, draft]) {
    const appt = db.appointments.find((row) => row.id === form.appointmentId);
    assert.ok(appt, "form belongs to an appointment");
    assert.equal(appt.individualId, form.individualId, "same Individual as its appointment");
  }
  assert.match(signed.providerSignature ?? "", /^data:image\/png;base64,/);
  assert.ok(signed.signedAt && signed.signedOn && signed.providerName);
  assert.deepEqual(
    signingGaps(signed, { consultationSignature: "drawn", consultationRequireFindings: true }),
    [],
    "the signed demo packet passes the default signing rules",
  );
  assert.equal(signed.followUpRequired, true);
  assert.ok(signed.followUpDate);
  const today = todayIso();
  for (const form of [signed, draft]) {
    assert.ok(form.updatedAt.slice(0, 10) <= today, "never saved in the future");
  }
});

test("Ellis's visits stay blank for the fill-from-scratch test", () => {
  const db = createEvergreenSeed();
  const ellis = db.individuals.find((row) => row.fullName === "Ellis Hart");
  assert.ok(ellis);
  assert.equal((db.consultationForms ?? []).filter((row) => row.individualId === ellis.id).length, 0);
});
