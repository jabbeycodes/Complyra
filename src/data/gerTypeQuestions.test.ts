/** T836: the questions an event type adds, what submitting needs, and how the answers read. */
import test from "node:test";
import assert from "node:assert/strict";
import { GER_EVENT_TYPES, buildGerReportRow, gerReportFromRow, gerSubmitErrors, type GerReportDraft } from "./ger";
import { gerDetailRows, gerKeptDetails, gerToldLines, gerUnanswered, gerVisibleAsks } from "./gerTypeQuestions";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed, DEMO_AGENCY_CODE, DEMO_HM_USERNAME } from "./seed";
import { DEMO_PASSWORD } from "./types";

const NO_FALL = { seen: "Yes, it was witnessed", hurt: "No", head: "No", vitals: "No", vitalsWhy: "She refused", nurse: "No", guardian: "No guardian or family" };
const HURT_FALL = {
  seen: "No, they were found", hurt: "Yes", injury: "Bruise", bodyPart: "Left knee", head: "Not sure",
  headChecks: "Looked for bumps, 3:10 PM", headWho: "Casey Staff checked, Pat Nurse told", vitals: "Yes", vitalsReading: "120/80, pulse 72, 3:15 PM",
  nurse: "Yes", nurseWho: "Pat Nurse, 3:20 PM", guardian: "No", guardianWhy: "Left two messages",
};
const keys = (type: Parameters<typeof gerVisibleAsks>[0], details = {}) => gerVisibleAsks(type, details).map((ask) => ask.key);
const missing = (type: Parameters<typeof gerUnanswered>[0], details = {}) => gerUnanswered(type, details).map((ask) => ask.key);

test("a fall asks who saw it, then about injury, head, vital signs and who was told", () => {
  assert.deepEqual(keys("Fall"), ["seen", "hurt", "head", "vitals", "nurse", "guardian"]);
  assert.deepEqual(missing("Fall"), ["seen", "hurt", "head", "vitals", "nurse", "guardian"], "nothing is answered for the reporter");
});

test("an answer brings up only its own follow-up", () => {
  assert.deepEqual(keys("Fall", { hurt: "Yes" }).slice(0, 5), ["seen", "hurt", "injury", "bodyPart", "head"]);
  assert.ok(!keys("Fall", { hurt: "No" }).includes("bodyPart"));
  assert.deepEqual(missing("Fall", HURT_FALL), []);
  assert.deepEqual(missing("Fall", NO_FALL), [], "No is an answer");
  assert.deepEqual(missing("Fall", { ...HURT_FALL, bodyPart: "  ", head: "maybe" }), ["bodyPart", "head"]);
});

test("the types with the same gap ask their own questions; the rest ask none", () => {
  assert.deepEqual(keys("Injury"), ["injury", "bodyPart", "head", "vitals", "nurse", "guardian"]);
  assert.deepEqual(keys("Medication issue"), ["medError", "medicine", "reaction", "nurse", "guardian"]);
  assert.deepEqual(keys("Elopement/Wandering"), ["back", "hurt", "police", "guardian"]);
  const none = GER_EVENT_TYPES.filter((type) => keys(type).length === 0);
  assert.deepEqual(none, ["Illness", "ER/Hospital visit", "Behavior incident", "Property damage", "Other"]);
});

test("answers that no longer apply are not kept", () => {
  assert.deepEqual(gerKeptDetails("Fall", { ...HURT_FALL, hurt: "No", stray: "x", vitalsReading: " 120/80 " }), {
    seen: "No, they were found", hurt: "No", head: "Not sure", headChecks: "Looked for bumps, 3:10 PM", headWho: "Casey Staff checked, Pat Nurse told",
    vitals: "Yes", vitalsReading: "120/80", nurse: "Yes", nurseWho: "Pat Nurse, 3:20 PM",
    guardian: "No", guardianWhy: "Left two messages",
  });
  assert.deepEqual(gerKeptDetails("Other", HURT_FALL), {});
});

test("the report reads back the question and the answer, with who was told in the notifications", () => {
  const rows = gerDetailRows("Fall", HURT_FALL, "submitted");
  assert.deepEqual(rows.slice(0, 2), [["Did anyone see the fall?", "No, they were found"], ["Were they hurt?", "Yes"]]);
  assert.ok(rows.some(([label, value]) => label === "Where on the body?" && value === "Left knee"));
  assert.ok(!rows.some(([label]) => /(nurse or doctor|family) told/.test(label)), "told once, in the notifications");
  assert.deepEqual(gerToldLines("Fall", HURT_FALL), ["Nurse or doctor — Pat Nurse, 3:20 PM", "Guardian or family — not told (Left two messages)"]);
  assert.deepEqual(gerToldLines("Fall", NO_FALL), ["Nurse or doctor — not told", "Guardian or family — no guardian or family"]);
});

test("a report filed before these questions says so once; a half-done draft names each blank", () => {
  assert.deepEqual(gerDetailRows("Fall", undefined, "submitted"), [["Fall questions", "Not recorded"]]);
  assert.deepEqual(gerToldLines("Fall", undefined), []);
  assert.deepEqual(gerDetailRows("Other", undefined, "submitted"), []);
  assert.deepEqual(gerDetailRows("Fall", { hurt: "No" }, "draft"), [["Did anyone see the fall?", "Not answered"], ["Were they hurt?", "No"], ["Did they hit their head?", "Not answered"], ["Were vital signs checked?", "Not answered"]]);
  assert.deepEqual(gerToldLines("Fall", { hurt: "No" }), ["Nurse or doctor — not answered", "Guardian or family — not answered"]);
});

test("a fall report must say whether it was witnessed, and each answer stands on its own", () => {
  const ask = gerVisibleAsks("Fall", {})[0];
  assert.deepEqual([ask.label, ask.options], ["Did anyone see the fall?", ["Yes, it was witnessed", "No, they were found", "No, they told staff"]]);
  for (const seen of ask.options!) assert.deepEqual(missing("Fall", { ...NO_FALL, seen }), []);
  assert.deepEqual(missing("Fall", { ...NO_FALL, seen: "" }), ["seen"]);
});

test("a head strike, or not being sure, asks what was checked and who checked and was told", () => {
  for (const head of ["Yes", "Not sure"]) {
    assert.deepEqual(missing("Fall", { ...NO_FALL, head }), ["headChecks", "headWho"], head);
    assert.deepEqual(missing("Fall", { ...NO_FALL, head, headChecks: "None", headWho: "Nobody yet" }), [], "saying nothing was done is an answer");
    assert.ok(!keys("Injury", { head }).includes("headChecks"), "an Injury report asks what it always did");
  }
  assert.ok(!keys("Fall", { head: "No" }).includes("headChecks"));
});

test("a report filed before a question was added reads Not recorded; a draft can still answer it", () => {
  const before = { hurt: "No", head: "Yes", vitals: "No", vitalsWhy: "She refused", nurse: "No", guardian: "No guardian or family" };
  const said = (status: Parameters<typeof gerDetailRows>[2]) => gerDetailRows("Fall", before, status).filter(([, value]) => /^Not /.test(value));
  for (const status of ["submitted", "approved"] as const) {
    assert.deepEqual(said(status), [
      ["Did anyone see the fall?", "Not recorded"],
      ["What was done to check for a head injury, and when?", "Not recorded"],
      ["Who checked them, and who was told about their head?", "Not recorded"],
    ]);
  }
  for (const status of ["draft", "returned"] as const) assert.deepEqual(said(status).map(([, value]) => value), ["Not answered", "Not answered", "Not answered"]);
});

const draft = (patch: Partial<GerReportDraft> = {}): GerReportDraft => ({
  siteId: "s", individualId: "p", eventDate: "2026-12-01", eventTime: "", location: "", eventType: "Fall", severity: "Low", description: "Slipped.",
  immediateActions: "", reporterName: "R", reporterSignature: "R", reporterDate: "2026-12-01", ...patch,
});

test("submitting names what is unanswered; other types are untouched", () => {
  assert.match(gerSubmitErrors(draft({ typeDetails: { ...NO_FALL, head: "" } }))[0], /^Answer before submitting: Did they hit their head\?$/);
  assert.deepEqual(gerSubmitErrors(draft({ typeDetails: NO_FALL })), []);
  assert.deepEqual(gerSubmitErrors(draft({ eventType: "Other" })), []);
});

test("the database row carries the kept answers and reads them back", () => {
  const row = buildGerReportRow({ agencyId: "a", createdByUserId: "u", draft: draft({ typeDetails: { ...HURT_FALL, stray: "x" } }), status: "draft" });
  assert.deepEqual(row.type_details, HURT_FALL);
  assert.ok(!("type_details" in buildGerReportRow({ agencyId: "a", createdByUserId: "u", draft: draft({ eventType: "Other" }), status: "draft" })), "other types save as before");
  assert.deepEqual(gerReportFromRow({ ...row, id: "g", created_at: "" }).typeDetails, HURT_FALL);
  assert.deepEqual(gerReportFromRow({ id: "g", created_at: "" }).typeDetails, {}, "before the column exists");
});

test("a fall saves as a draft with blanks, is refused until answered, and keeps its answers", async () => {
  const store = new MemoryStore(structuredClone(createEvergreenSeed()));
  const api = new LocalApi(store);
  const hm = await api.signIn({ agencyCode: DEMO_AGENCY_CODE, username: DEMO_HM_USERNAME, password: DEMO_PASSWORD });
  const person = store.db.individuals.find((row) => row.siteId === hm.siteId)!;
  const mine = (typeDetails?: Record<string, string>, eventType: GerReportDraft["eventType"] = "Fall") =>
    draft({ siteId: person.siteId, individualId: person.id, eventType, typeDetails });
  const saved = await api.createGerReport(mine({ hurt: "No" }));
  await assert.rejects(() => api.submitGerReport(saved.id), /Answer before submitting: Did anyone see the fall\? Did they hit their head\?/);
  assert.equal((await api.getGerReport(saved.id))?.status, "draft");
  await api.updateGerReport(saved.id, mine(HURT_FALL));
  assert.equal((await api.submitGerReport(saved.id)).status, "submitted");
  assert.deepEqual((await api.getGerReport(saved.id))?.typeDetails, HURT_FALL);
  const changed = await api.createGerReport(mine(HURT_FALL));
  await api.updateGerReport(changed.id, mine(HURT_FALL, "Other"));
  assert.deepEqual((await api.getGerReport(changed.id))?.typeDetails, {}, "a changed type drops the old answers");
});
