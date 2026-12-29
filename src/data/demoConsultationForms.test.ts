/**
 * The interactive demo's consultation packets: a signed one with every
 * field the PDF fills in, a draft staff started, and Ellis's visits left
 * blank for the fill-from-scratch test.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createEvergreenSeed } from "./seed";
import { appointmentFollowUps, signingGaps } from "./consultationForms";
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

test("the demo's signed follow-up is booked by a visit staff linked to it", () => {
  const db = createEvergreenSeed();
  const signed = (db.consultationForms ?? []).find((row) => row.status === "signed")!;
  const booking = db.appointments.find((row) => row.followUpForFormId === signed.id);
  assert.ok(booking, "a demo visit is linked to the signed form");
  assert.equal(booking.individualId, signed.individualId);
  assert.equal(booking.startsOn, signed.followUpDate, "booked for the date the provider gave");
  assert.deepEqual(appointmentFollowUps(db.consultationForms ?? [], db.appointments), []);
});

test("Ellis's visits stay blank for the fill-from-scratch test", () => {
  const db = createEvergreenSeed();
  const ellis = db.individuals.find((row) => row.fullName === "Ellis Hart");
  assert.ok(ellis);
  assert.equal((db.consultationForms ?? []).filter((row) => row.individualId === ellis.id).length, 0);
});
