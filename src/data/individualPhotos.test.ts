import { test } from "node:test";
import assert from "node:assert/strict";
import { canEditIndividualPhoto, cropRect, photoConsentGate, photoUpdateDue, uprightSize } from "./individualPhotos";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed } from "./seed";

test("the agency setting decides which roles change photos", () => {
  for (const role of ["administrator", "program_manager", "house_manager"]) {
    assert.ok(canEditIndividualPhoto(role, "managers"), role);
  }
  assert.ok(!canEditIndividualPhoto("nurse", "managers"));
  assert.ok(canEditIndividualPhoto("nurse", "managers_and_nurses"));
  assert.ok(!canEditIndividualPhoto("dsp", "managers_and_nurses"));
  assert.ok(canEditIndividualPhoto("dsp", "all_care_staff"));
  assert.ok(!canEditIndividualPhoto("auditor", "all_care_staff"));
  assert.ok(!canEditIndividualPhoto("hr", "all_care_staff"));
});

test("photograph consent follows the agency setting; a recorded No blocks unless off", () => {
  assert.deepEqual(photoConsentGate("off", "declined"), { allowed: true, message: "" });
  assert.equal(photoConsentGate("reminder", "declined").allowed, false);
  assert.equal(photoConsentGate("required", "declined").allowed, false);
  assert.equal(photoConsentGate("required", "missing").allowed, false);
  assert.equal(photoConsentGate("required", "given").message, "");
  const reminder = photoConsentGate("reminder", "missing");
  assert.ok(reminder.allowed);
  assert.match(reminder.message, /not on file/);
  // An answer that has not loaded is never shown as missing.
  assert.deepEqual(photoConsentGate("reminder", "unknown"), { allowed: true, message: "" });
});

test("a photo is due for an update after the set months; 0 turns it off", () => {
  assert.equal(photoUpdateDue("2026-01-15", 0, "2030-01-01"), false);
  assert.equal(photoUpdateDue("2026-01-15", 12, "2027-01-14"), false);
  assert.equal(photoUpdateDue("2026-01-15", 12, "2027-01-15"), true);
  assert.equal(photoUpdateDue("2026-01-31", 1, "2026-02-28"), true, "month end clamps");
  assert.equal(photoUpdateDue(null, 12, "2027-01-15"), false);
});

test("the crop is a square that never leaves the picture", () => {
  assert.deepEqual(cropRect(400, 200, { zoom: 1, x: 0.5, y: 0.5 }), { sx: 100, sy: 0, size: 200 });
  assert.deepEqual(cropRect(400, 200, { zoom: 2, x: 0, y: 1 }), { sx: 0, sy: 100, size: 100 });
  const r = cropRect(300, 500, { zoom: 9, x: 5, y: -3 });
  assert.ok(r.sx >= 0 && r.sy >= 0 && r.sx + r.size <= 300 && r.sy + r.size <= 500);
});

test("a quarter turn swaps width and height", () => {
  assert.deepEqual(uprightSize(400, 200, 1), { width: 200, height: 400 });
  assert.deepEqual(uprightSize(400, 200, 2), { width: 400, height: 200 });
});

const login = (username: string) => ({ agencyCode: "EVERGREEN-MO", username, password: "Evergreen!demo1" });
const jpeg = () => new Blob([new Uint8Array([255, 216, 255])], { type: "image/jpeg" });

test("adding, replacing and removing a photo keeps one current and a dated record", async () => {
  const api = new LocalApi(new MemoryStore(createEvergreenSeed()));
  const session = await api.signIn(login("sarah.mitchell"));
  const person = (await api.loadWorkspace(session)).individuals[0];
  assert.equal(person.photoUrl, null, "no generated face");
  await api.addIndividualPhoto(person.id, jpeg(), "2026-01-01");
  await api.addIndividualPhoto(person.id, jpeg(), "2026-02-01");
  const shown = (await api.loadWorkspace(session)).individuals.find((row) => row.id === person.id)!;
  assert.match(shown.photoUrl ?? "", /^data:image\/jpeg/);
  assert.equal(shown.photoTakenOn, "2026-02-01");
  const history = await api.listIndividualPhotos(person.id);
  assert.equal(history.filter((row) => !row.endedAt).length, 1);
  await assert.rejects(api.addIndividualPhoto(person.id, jpeg(), "2999-01-01"), /future/);
  const current = history.find((row) => !row.endedAt)!;
  await assert.rejects(api.removeIndividualPhoto(current.id, " "), /Say why/);
  await api.removeIndividualPhoto(current.id, "Wrong person");
  const after = (await api.loadWorkspace(session)).individuals.find((row) => row.id === person.id)!;
  assert.equal(after.photoUrl, null);
});

test("a DSP sees the photo but cannot change it by default", async () => {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  await api.signIn(login("sarah.mitchell"));
  for (const row of store.db.individuals) await api.addIndividualPhoto(row.id, jpeg(), "2026-01-01").catch(() => undefined);
  const dsp = store.db.memberships.find((row) => row.roleKey === "dsp")!;
  const username = store.db.profiles.find((row) => row.id === dsp.userId)!.fullName.toLowerCase().replace(" ", ".");
  const session = await api.signIn(login(username));
  const person = (await api.loadWorkspace(session)).individuals[0];
  assert.ok(person.photoUrl);
  await assert.rejects(api.addIndividualPhoto(person.id, jpeg(), "2026-01-01"), /permission/);
});

test("a recorded No refuses a photo", async () => {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const session = await api.signIn(login("sarah.mitchell"));
  const person = store.db.individuals[0];
  (store.db.consents ??= []).push({
    id: "photo-no", typeId: "photograph", individualId: person.id, agencyId: person.agencyId, covers: "x", giver: "guardian",
    giverName: "Sam Rivera", relationship: "Guardian", signedOn: "2020-01-01", effectiveOn: "2020-01-01", reviewOn: "2099-01-01",
    supersedesId: null, createdBy: session.userId, createdAt: "2020-01-01T00:00:00.000Z", activatedBy: session.userId,
    activatedAt: "2020-01-01T00:00:00.000Z", outcome: "no",
  });
  await assert.rejects(api.addIndividualPhoto(person.id, jpeg(), "2026-01-01"), /declined/);
});
