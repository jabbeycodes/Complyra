import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Plan } from "../../domain";
import type { ConsentPacket } from "../../data/consentPackets";
import {
  documentDateLabel, documentFileName, earlierNameInTitle, plansForIndividual, signingLinkState, versionsOf,
} from "./documentRecords";
import { printProfileNote } from "../ChartOverview";
import { IDENTITY_DOCUMENTS_ROUTE } from "./documents";

const plan = (over: Partial<Plan>): Plan => ({
  id: "v1", name: "PCSP 2026", person: "Person A", site: "House", version: "v1",
  effective: "2026-12-01", status: "Active", pages: 3, ...over,
});

describe("T572 document dates", () => {
  it("prints a date, or says it is not recorded, never a bare dash or Invalid Date", () => {
    assert.equal(documentDateLabel("2026-12-06"), "Dec 6, 2026");
    assert.equal(documentDateLabel("2026-12-06T22:10:00Z"), "Dec 6, 2026");
    assert.equal(documentDateLabel(""), "Not recorded");
    assert.equal(documentDateLabel("null"), "Not recorded");
    assert.equal(documentDateLabel(null), "Not recorded");
  });
});

describe("T598 chart Documents region", () => {
  it("lists only this Individual's records, newest first", () => {
    const rows = plansForIndividual([
      plan({ id: "a", individualId: "p1", uploadedAt: "2026-11-01T10:00:00Z" }),
      plan({ id: "b", individualId: "p2" }),
      plan({ id: "c", individualId: "p1", uploadedAt: "2026-12-01T10:00:00Z" }),
      plan({ id: "d", person: "Person A" }),
      plan({ id: "e", person: "Person B" }),
    ], "p1", "Person A");
    // d has no upload time, so its effective date (Dec 1) places it.
    assert.deepEqual(rows.map((row) => row.id), ["c", "d", "a"]);
  });

  it("reads each consent packet's private signing link state", () => {
    const packet = (over: Partial<ConsentPacket>) => ({
      status: "sent", sentAt: "2026-12-01T10:00:00Z", openedAt: null, linkExpiresAt: "2026-12-20T10:00:00Z", ...over,
    }) as ConsentPacket;
    const now = new Date("2026-12-10T12:00:00Z");
    assert.equal(signingLinkState(packet({ status: "draft" }), now), null);
    assert.equal(signingLinkState(packet({ status: "generated" }), now), "not_sent");
    assert.equal(signingLinkState(packet({}), now), "sent");
    assert.equal(signingLinkState(packet({ openedAt: "2026-12-02T10:00:00Z" }), now), "opened");
    assert.equal(signingLinkState(packet({ linkExpiresAt: "2026-12-05T10:00:00Z" }), now), "expired");
    assert.equal(signingLinkState(packet({ status: "filed" }), now), "signed");
  });
});

describe("T600 print profile always answers", () => {
  it("says what happened for print, a browser that downloads instead, and download", () => {
    assert.match(printProfileNote("print", "print"), /opened for printing.*Download PDF/);
    assert.match(printProfileNote("print", "download"), /saves PDFs instead of printing.*downloaded/);
    assert.match(printProfileNote("download", "download"), /downloaded/);
  });
});

describe("T599 identity documents route", () => {
  it("tells uploaders identity documents go to the binder, not AI reading", () => {
    assert.match(IDENTITY_DOCUMENTS_ROUTE, /never read by AI/);
    assert.match(IDENTITY_DOCUMENTS_ROUTE, /New Hire Binder/);
  });
});

describe("T675 document identity", () => {
  it("version history never mixes two people's documents with the same title", () => {
    const mine = plan({ id: "v1", name: "Behavior plan", individualId: "p1", effective: "2026-01-01" });
    const rows = [mine,
      plan({ id: "v2", name: "Behavior plan", individualId: "p1", effective: "2026-06-01" }),
      plan({ id: "other", name: "Behavior plan", individualId: "p2", effective: "2026-07-01" })];
    assert.deepEqual(versionsOf(rows, mine).map((row) => row.id), ["v2", "v1"]);
  });

  it("notices a title that kept an earlier name, and only then", () => {
    assert.equal(earlierNameInTitle({ name: "Old Name · PCSP", person: "New Name" }), "Old Name");
    assert.equal(earlierNameInTitle({ name: "Old Name · PCSP 2026", person: "New Name" }), "Old Name");
    assert.equal(earlierNameInTitle({ name: "New Name · PCSP 2026", person: "New Name" }), null);
    assert.equal(earlierNameInTitle({ name: "Behavior support plan", person: "New Name" }), null);
  });

  it("downloads under the title and version", () => {
    assert.equal(documentFileName({ name: "A/B: plan", version: "v2 draft" }), "A-B- plan v2 draft.pdf");
  });
});
