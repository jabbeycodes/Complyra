/**
 * Issue #100: an as-needed (PRN) dose carries what staff saw afterwards. The
 * result used to be kept only as an Activity entry for the medicine, so the
 * dose itself, the MAR and the monthly packet all read as if nobody checked.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_ADMIN_USERNAME, DEMO_AGENCY_CODE } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { prnAfterText, prnDoseLines } from "./marMonth";
import { prnFollowupStillOpen } from "./lateness";
import type { PrnDoseLog } from "./types";

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });

async function withDoses(count: number) {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const session = await api.signIn(login(DEMO_ADMIN_USERNAME));
  const med = store.db.medications.find((row) => row.kind === "prn" && row.agencyId === session.agencyId)!;
  med.remainingPills = 20;
  const before = new Set((await api.listPrnDoses(med.individualId)).map((row) => row.id));
  const ids: string[] = [];
  for (let n = 0; n < count; n++) {
    await api.logPrnDose(med.id, { pills: 1, reason: `Headache ${n + 1}` });
    const row = (await api.listPrnDoses(med.individualId)).find((dose) => !before.has(dose.id))!;
    before.add(row.id);
    ids.push(row.id);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const dose = async (id: string) => (await api.listPrnDoses(med.individualId)).find((row) => row.id === id)!;
  return { store, api, session, med, ids, dose };
}

test("the result is kept on the dose it is about, with who wrote it and when", async () => {
  const { api, session, ids, dose } = await withDoses(2);
  await api.recordPrnFollowup(ids[0], { result: "  Calmer after 20 minutes " });
  const first = await dose(ids[0]);
  assert.equal(first.result, "Calmer after 20 minutes");
  assert.equal(first.resultByName, session.fullName);
  assert.ok(first.resultAt);
  assert.equal((await dose(ids[1])).result ?? null, null, "the other dose still waits for its own");
});

test("a result is needed, and one on record is not written over", async () => {
  const { api, ids, dose } = await withDoses(1);
  await assert.rejects(() => api.recordPrnFollowup(ids[0], { result: "  " }), /Record what you saw/);
  await api.recordPrnFollowup(ids[0], { result: "No change" });
  await assert.rejects(() => api.recordPrnFollowup(ids[0], { result: "All better" }), /already on record/);
  assert.equal((await dose(ids[0])).result, "No change");
});

test("someone who reads the MAR only cannot write a result", async () => {
  const { api, store, ids } = await withDoses(1);
  store.db.memberships.find((row) => row.userId === store.db.profiles.find((p) => p.username === DEMO_ADMIN_USERNAME)?.id)!.roleKey = "auditor";
  await assert.rejects(() => api.recordPrnFollowup(ids[0], { result: "Better" }), /cannot/i);
});

test("an older dose's result does not stop the reminder for the newest dose", async () => {
  const { store, api, med, ids, dose } = await withDoses(2);
  const newest = (await dose(ids[1])).givenAt;
  await api.recordPrnFollowup(ids[0], { result: "Better" });
  assert.equal(prnFollowupStillOpen(store.db.audit, med.id, newest), true);
  await api.recordPrnFollowup(ids[1], { result: "Better" });
  assert.equal(prnFollowupStillOpen(store.db.audit, med.id, newest), false);
});

const log = (over: Partial<PrnDoseLog>): PrnDoseLog => ({
  id: "p1", agencyId: "a", individualId: "i", medicationId: "m", givenAt: "2026-11-05T15:00:00Z", givenOn: "2026-11-05",
  pills: 1, reason: "Headache", followUp: null, givenByName: "Test Staff", givenByUserId: null, remainingAfter: 5, ...over,
});

test("what happened after a dose reads the result first, then the follow-up note", () => {
  assert.equal(prnAfterText(log({})), null);
  assert.equal(prnAfterText(log({ followUp: "Check in 30 minutes" })), "Follow-up note: Check in 30 minutes");
  assert.equal(prnAfterText(log({ result: "Better" })), "Better");
  assert.equal(prnAfterText(log({ result: "Better", followUp: "Check in 30 minutes" })), "Better. Follow-up note: Check in 30 minutes");
});

test("the month's PRN list is this month's doses, oldest first", () => {
  const lines = prnDoseLines("2026-11", [
    log({ id: "b", givenOn: "2026-11-20", givenAt: "2026-11-20T15:00:00Z" }),
    log({ id: "x", givenOn: "2026-12-01", givenAt: "2026-12-01T15:00:00Z" }),
    log({ id: "a" }),
  ]);
  assert.deepEqual(lines.map((row) => row.id), ["a", "b"]);
});
