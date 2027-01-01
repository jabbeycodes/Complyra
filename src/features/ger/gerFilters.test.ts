import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { GerReport } from "../../data/ger";
import { filterGerReports, gerFiltersActive, NO_GER_FILTERS } from "./gerFilters";

const report = (patch: Partial<GerReport>): GerReport => ({
  id: "r", agencyId: "a", siteId: "s", individualId: "p1", linkedIndividualIds: [], eventDate: "2026-12-20", eventTime: "09:15",
  location: "Kitchen", eventType: "Fall", severity: "Low", description: "Slipped on a wet floor.", immediateActions: "",
  notificationsMade: [], witnesses: "", reporterName: "Staff A", status: "submitted", resolutionStatus: "unaddressed", resolutionDueOn: null, ...patch,
}) as unknown as GerReport;
const names: Record<string, string> = { p1: "Person One", p2: "Person Two" };
const nameOf = (id: string) => names[id] ?? null;
const rows = [
  report({ id: "fall" }),
  report({ id: "med", individualId: "p2", eventType: "Medication issue", severity: "High", eventDate: "2026-12-02", location: "Van", description: "Late dose.", status: "approved" }),
  report({ id: "linked", eventType: "Behavior incident", linkedIndividualIds: ["p2"], eventDate: "2026-11-30", description: "Argument at dinner." }),
  report({ id: "hidden", individualId: "p-elsewhere", eventType: "Illness", eventDate: "2026-12-10", location: "Home", description: "Fever." }),
];
const ids = (patch: Partial<typeof NO_GER_FILTERS>) =>
  filterGerReports(rows, { ...NO_GER_FILTERS, ...patch }, nameOf).map((row) => row.id);

describe("T796 event report search and filters", () => {
  it("no filters lists every report the caller was given, in the order given", () => {
    assert.deepEqual(ids({}), ["fall", "med", "linked", "hidden"]);
    assert.equal(gerFiltersActive(NO_GER_FILTERS), false);
    assert.equal(gerFiltersActive({ ...NO_GER_FILTERS, query: "  " }), false);
    assert.equal(gerFiltersActive({ ...NO_GER_FILTERS, severity: "High" }), true);
  });
  it("every word typed must be found: person, type, place, words, status or date", () => {
    assert.deepEqual(ids({ query: "person one FALL" }), ["fall"]);
    assert.deepEqual(ids({ query: "wet floor" }), ["fall"]);
    assert.deepEqual(ids({ query: "van" }), ["med"]);
    assert.deepEqual(ids({ query: "approved" }), ["med"]);
    assert.deepEqual(ids({ query: "december 2026 high" }), ["med"]);
    assert.deepEqual(ids({ query: "fall van" }), []);
  });
  it("a person finds reports about them and reports they are linked to", () => {
    assert.deepEqual(ids({ query: "person two" }), ["med", "linked"]);
    assert.deepEqual(ids({ individualId: "p2" }), ["med", "linked"]);
  });
  it("type, severity and dates narrow together, both dates included", () => {
    assert.deepEqual(ids({ eventType: "Fall" }), ["fall"]);
    assert.deepEqual(ids({ severity: "Low", eventType: "Behavior incident" }), ["linked"]);
    assert.deepEqual(ids({ from: "2026-12-02", to: "2026-12-10" }), ["med", "hidden"]);
    assert.deepEqual(ids({ from: "2026-12-11" }), ["fall"]);
  });
  it("someone the reader may not name is never found by a guess at who it is", () => {
    assert.deepEqual(ids({ query: "p-elsewhere" }), []);
  });
});
