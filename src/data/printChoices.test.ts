import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  PRINT_CHOICES_KEY_PREFIX, PRINT_CHOICES_MAX_AGE_MS, choosePrint, clearAllPrintChoices, clearPrintFields,
  hasPrintFields, noPrintChoices, printFieldsFor, readPrintChoices, rememberPrint, visiblePrintChoices, writePrintChoices,
} from "./printChoices";

const pm = { agencyId: "agency-1", userId: "manager" };
const sites = [{ id: "cedar" }, { id: "willow" }];
const individuals = [{ id: "a", siteId: "cedar" }, { id: "b", siteId: "cedar" }, { id: "c", siteId: "willow" }];
const scope = { sites, individuals };
const packet = { id: "clinician-packet", scopes: ["site", "individual", "month"] };
const safety = { id: "monthly-safety", scopes: ["site", "month"] };
const compliance = { id: "compliance-report", scopes: ["agency", "site"] };
const today = "2026-12-23";

class FakeStorage {
  [key: string]: unknown;
  getItem(key: string) { return Object.hasOwn(this, key) ? String(this[key]) : null; }
  setItem(key: string, value: string) { this[key] = value; }
  removeItem(key: string) { delete this[key]; }
}
let session: FakeStorage;
beforeEach(() => {
  clearAllPrintChoices();
  session = new FakeStorage();
  Object.defineProperty(globalThis, "window", { value: { sessionStorage: session }, configurable: true });
});

test("T732: a choice made on the chart is what the library opens on, with that person's home", () => {
  rememberPrint(pm, { individualId: "c", monthKey: "2026-08" }, individuals);
  const kept = readPrintChoices(pm);
  assert.deepEqual(printFieldsFor(packet, kept, scope, today),
    { siteId: "willow", individualId: "c", monthKey: "2026-08", from: "2026-12-10", to: "2026-12-23" });
  assert.equal(printFieldsFor(safety, kept, scope, today).siteId, "willow");
});

test("T732: nothing chosen leaves every report on its usual start", () => {
  assert.equal(hasPrintFields(readPrintChoices(pm)), false);
  assert.deepEqual(printFieldsFor(packet, noPrintChoices(), scope, today),
    { siteId: "cedar", individualId: "a", monthKey: "2026-12", from: "2026-12-10", to: "2026-12-23" });
  assert.equal(printFieldsFor(compliance, noPrintChoices(), scope, today).siteId, "");
});

test("T732: a home lets go of a person from another home, and keeps one who lives there", () => {
  const chosen = choosePrint(noPrintChoices(), { individualId: "b" }, individuals);
  assert.equal(choosePrint(chosen, { siteId: "cedar" }, individuals).shared.individualId, "b");
  assert.equal(choosePrint(chosen, { siteId: "willow" }, individuals).shared.individualId, "");
  assert.equal(choosePrint(chosen, { siteId: "" }, individuals).shared.individualId, "");
});

test("T732: one report changed on its own keeps that until the same shared choice moves", () => {
  let state = choosePrint(noPrintChoices(), { monthKey: "2026-08", siteId: "willow" }, individuals);
  state = choosePrint(state, { monthKey: "2026-09" }, individuals, packet.id);
  writePrintChoices(pm, state);
  state = readPrintChoices(pm);
  assert.equal(printFieldsFor(packet, state, scope, today).monthKey, "2026-09");
  assert.equal(printFieldsFor(safety, state, scope, today).monthKey, "2026-08");
  state = choosePrint(state, { siteId: "cedar" }, individuals);
  assert.equal(printFieldsFor(packet, state, scope, today).monthKey, "2026-09");
  state = choosePrint(state, { monthKey: "2026-07" }, individuals);
  assert.equal(printFieldsFor(packet, state, scope, today).monthKey, "2026-07");
});

test("T732: Clear choices lets go of everything chosen but not of the report on screen", () => {
  let state = { ...choosePrint(noPrintChoices(), { individualId: "c" }, individuals), openReport: packet.id };
  state = choosePrint(state, { from: "2026-11-01" }, individuals, "shift-notes-report");
  assert.equal(hasPrintFields(state), true);
  state = clearPrintFields(state);
  assert.equal(hasPrintFields(state), false);
  assert.equal(state.openReport, packet.id);
});

test("T732: choices belong to one person in one agency, end at sign-out and after 12 hours", () => {
  rememberPrint(pm, { individualId: "a" }, individuals);
  assert.equal(readPrintChoices({ ...pm, userId: "nurse" }).shared.individualId, "");
  assert.equal(readPrintChoices({ ...pm, agencyId: "agency-2" }).shared.individualId, "");
  assert.equal(readPrintChoices(pm, Date.now() + PRINT_CHOICES_MAX_AGE_MS + 1000).shared.individualId, "");
  assert.equal(readPrintChoices(pm).shared.individualId, "a");
  session.setItem("someone.else", "stays");
  clearAllPrintChoices();
  assert.equal(readPrintChoices(pm).shared.individualId, "");
  assert.deepEqual(Object.keys(session), ["someone.else"]);
});

test("T732: a person who moved is followed; one no longer visible is dropped", () => {
  const state = choosePrint(noPrintChoices(), { individualId: "a", monthKey: "2026-08" }, individuals);
  assert.equal(visiblePrintChoices(state, { sites, individuals: [{ id: "a", siteId: "willow" }] }).shared.siteId, "willow");
  const gone = visiblePrintChoices(state, { sites: [{ id: "willow" }], individuals: [] }).shared;
  assert.deepEqual([gone.siteId, gone.individualId, gone.monthKey], ["", "", "2026-08"]);
});

test("T732: unreadable or refused storage never breaks the page", () => {
  session.setItem(`${PRINT_CHOICES_KEY_PREFIX}agency-1:manager`, "{not json");
  assert.deepEqual(readPrintChoices(pm), noPrintChoices());
  session.setItem(`${PRINT_CHOICES_KEY_PREFIX}agency-1:manager`,
    JSON.stringify({ savedAt: Date.now(), shared: { monthKey: "soon", siteId: 4 }, own: null }));
  assert.deepEqual(readPrintChoices(pm), noPrintChoices());
  session.setItem = () => { throw new Error("full"); };
  rememberPrint(pm, { individualId: "b" }, individuals);
  assert.equal(readPrintChoices(pm).shared.individualId, "b");
});
