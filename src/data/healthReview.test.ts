/**
 * PR #105: a health record that raised an alert waits until someone who
 * oversees care says what they did about it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_DSP_USERNAME, DEMO_NURSE_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";
import { healthEntryNeedsAlert, type HealthTrackKind } from "./healthTrack";
import { HEALTH_REVIEW_FROM, healthReviewState } from "./healthReview";

const login = (username: string) => ({ agencyCode: DEMO_AGENCY_CODE, username, password: DEMO_PASSWORD });
const repo = new URL("../../", import.meta.url);

test("the app and the database use one list of what raises an alert", () => {
  const sql = readFileSync(new URL("supabase/tests/health_record_reviews.sql", repo), "utf8");
  const cases = [...sql.matchAll(/^ \('(\w+)','(\{.*?\})',(true|false),(true|false)\)[,;]$/gm)];
  assert.equal(cases.length, 40);
  for (const [line, kind, details, flagged, alerts] of cases) {
    assert.equal(
      healthEntryNeedsAlert({ kind: kind as HealthTrackKind, details: JSON.parse(details), flaggedAbnormal: flagged === "true" }),
      alerts === "true",
      line,
    );
  }
});

test("the app and the database start asking on the same day", () => {
  const dir = new URL("supabase/migrations/", repo);
  const file = readdirSync(dir).find((name) => name.endsWith("_health_record_reviews.sql"))!;
  assert.ok(readFileSync(new URL(file, dir), "utf8").includes(`timestamptz '${HEALTH_REVIEW_FROM}'`));
});

const fever = { temperatureF: "102" };
const normal = { temperatureF: "98.6" };
const at = (hour: number) => `2027-02-01T${String(hour).padStart(2, "0")}:00:00.000Z`;
const entry = (details: Record<string, string>, createdAt = at(8)) =>
  ({ kind: "vitals" as const, details, flaggedAbnormal: false, createdAt, voidedAt: null });
const was = (details: Record<string, string>, replacedAt: string) =>
  ({ kind: "vitals" as const, details, flaggedAbnormal: false, replacedAt });

test("what waits: an alert nobody has reviewed since it was written", () => {
  assert.equal(healthReviewState(entry(normal), [], []), "none");
  assert.equal(healthReviewState(entry(fever), [], []), "open");
  assert.equal(healthReviewState(entry(fever), [], [{ reviewedAt: at(9) }]), "done");
  assert.equal(healthReviewState(entry(normal), [was(fever, at(9))], []), "open", "corrected to normal still waits");
  assert.equal(healthReviewState(entry(normal), [was(fever, at(10))], [{ reviewedAt: at(9) }]), "done", "reviewed, then corrected to normal");
  assert.equal(healthReviewState(entry(fever), [was(normal, at(10))], [{ reviewedAt: at(9) }]), "open", "a later change that raises an alert waits again");
  assert.equal(healthReviewState(entry(fever, "2026-12-20T08:00:00.000Z"), [], []), "none", "from before this began");
  assert.equal(healthReviewState({ ...entry(fever), voidedAt: at(9) }, [], []), "none");
});

async function demo() {
  const store = new MemoryStore(createEvergreenSeed());
  const api = new LocalApi(store);
  const dsp = await api.signIn(login(DEMO_DSP_USERNAME));
  const workspace = await api.loadWorkspace(dsp);
  const nurse = await api.signIn(login(DEMO_NURSE_USERNAME));
  const shared = (await api.loadWorkspace(nurse)).individuals.find((p) => workspace.individuals.some((q) => q.id === p.id))!;
  await api.signIn(login(DEMO_DSP_USERNAME));
  const saved = await api.addHealthTrackEntry(shared.id, { kind: "vitals", occurredOn: "2027-01-01", details: { timeOfDay: "08:30", ...fever } });
  return { api, store, nurse, person: shared, saved };
}

test("a nurse sees it, says what they did, and it clears", async () => {
  const { api, store, nurse, person, saved } = await demo();
  assert.deepEqual(await api.listHealthEntriesToReview(), [], "a DSP is not given the list");
  await assert.rejects(() => api.reviewHealthTrackEntry(saved.id, "Seen"), /permission/);
  await api.signIn(login(DEMO_NURSE_USERNAME));
  const mine = async () => (await api.listHealthEntriesToReview({ individualId: person.id })).filter((row) => row.id === saved.id);
  assert.equal((await mine()).length, 1);
  await assert.rejects(() => api.reviewHealthTrackEntry(saved.id, "  "), /what was done/);
  await api.reviewHealthTrackEntry(saved.id, " Called the nurse. ");
  assert.equal((await mine()).length, 0);
  const audit = await api.getHealthTrackAudit({ individualId: person.id, kind: "vitals" });
  const review = audit.reviews!.find((row) => row.entryId === saved.id)!;
  assert.equal(review.note, "Called the nurse.");
  assert.equal(review.reviewedByName, nurse.fullName);
  const activity = store.db.audit.filter((row) => row.targetId === saved.id && row.action === "health_track_entry.reviewed");
  assert.equal(activity.length, 1, "the review is in Activity");
  assert.equal(activity[0].actorId, nurse.userId);
  assert.ok(activity[0].detail.startsWith(`${nurse.fullName} reviewed`));
});

test("a normal record and a completed review cannot be signed off", async () => {
  const { api, person, saved } = await demo();
  const normalEntry = await api.addHealthTrackEntry(person.id, {
    kind: "vitals", occurredOn: "2027-01-01", details: { timeOfDay: "09:00", ...normal },
  });
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await assert.rejects(() => api.reviewHealthTrackEntry(normalEntry.id, "Seen"), /does not need review/);
  await api.reviewHealthTrackEntry(saved.id, "Called the nurse.");
  await assert.rejects(() => api.reviewHealthTrackEntry(saved.id, "Seen twice"), /does not need review/);
});

test("a voided record leaves the list and is not reviewed", async () => {
  const { api, person, saved } = await demo();
  await api.signIn(login(DEMO_NURSE_USERNAME));
  await api.voidHealthTrackEntry(saved.id, "Wrong person");
  assert.equal((await api.listHealthEntriesToReview({ individualId: person.id })).some((row) => row.id === saved.id), false);
  await assert.rejects(() => api.reviewHealthTrackEntry(saved.id, "Seen"), /voided/);
});
