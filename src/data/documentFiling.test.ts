import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LocalApi, MemoryStore } from "./localApi";
import { createEvergreenSeed } from "./seed";
import { filedDocumentAs, hostedDocumentKind, planContentWarning, planExpiry } from "./documentFiling";

describe("T785 what a document is filed as", () => {
  it("only a PCSP gets the PCSP title without being named", () => {
    assert.deepEqual(filedDocumentAs({ kind: "pcsp" }, "Person A"), { title: "Person A · PCSP 2026", kind: "pcsp" });
    assert.throws(() => filedDocumentAs({ kind: "other" }, "Person A"), /Name this document/);
    assert.deepEqual(filedDocumentAs({ kind: "other", title: " Photo consent " }, "Person A"), { title: "Photo consent", kind: "other" });
  });

  it("another kind of document cannot carry a care plan's title", () => {
    for (const title of ["Person A · PCSP 2026", "Person-Centered Support Plan", "person centered plan"]) {
      assert.throws(() => filedDocumentAs({ kind: "other", title }, "Person A"), /says it is a PCSP/, title);
    }
  });

  it("hosted stores the kinds its database knows", () => {
    assert.equal(hostedDocumentKind("pcsp"), "pcsp");
    assert.equal(hostedDocumentKind("physician_orders"), "other");
  });
});

describe("T785 a file that is not the plan it is titled as", () => {
  const plan = { kind: "pcsp" as const, name: "Person A · PCSP 2026" };
  it("names what the file reads like", () => {
    assert.match(planContentWarning(plan, "Consent for Photographs\nI agree that…")!, /reads like a consent form/);
    assert.match(planContentWarning(plan, "Annual Physician Orders 2026")!, /reads like physician orders/);
    assert.match(planContentWarning({ kind: undefined, name: "Person-Centered Plan" }, "AUTHORIZATION to release information")!, /consent form/);
  });
  it("says nothing about a real plan, a file it cannot judge, or another kind of document", () => {
    assert.equal(planContentWarning(plan, "Person-Centered Support Plan. Consent is reviewed yearly."), null);
    assert.equal(planContentWarning(plan, "Consent section of the Individual Support Plan"), null);
    assert.equal(planContentWarning(plan, "Sample plan"), null);
    assert.equal(planContentWarning(plan, ""), null);
    assert.equal(planContentWarning({ kind: "other", name: "Photo consent" }, "Consent for Photographs"), null);
  });
  it("a real plan is not questioned because of how its title is typed or which plan name it uses", () => {
    for (const opening of [
      "Person\u2011Centered Plan. Authorization period 2026",
      "Person\u2013Centered Plan. Consent is reviewed yearly.",
      "Person\u00adCentered Plan. Agency policy applies.",
      "ISP 2026. Authorization dates: 01/01/2026 to 12/31/2026",
      "Plan of Care. Service authorization 12",
      "Individual Plan of Service. Consent",
      "Individualized Habilitation Plan. Waiver authorization",
    ]) {
      assert.equal(planContentWarning(plan, opening), null, opening);
    }
  });
  it("a consent form is still named when it mentions one of those plans after its heading", () => {
    const form = `Consent for Photographs. ${"I agree to photographs at home and in the community. ".repeat(8)}`;
    for (const mention of ["Filed with the ISP.", "See the plan of care.", "See the habilitation plan."]) {
      for (const text of [`${form}${mention}`, `Consent for Photographs. ${mention}`]) {
        assert.match(planContentWarning(plan, text)!, /reads like a consent form/, text);
      }
    }
  });
  it("only a heading counts, not a word deep inside a page", () => {
    assert.equal(planContentWarning(plan, `${"Daily routine and goals. ".repeat(20)} consent`), null);
  });
});

describe("T785 a document's expiry", () => {
  const version = { status: "active" as const, effectiveOn: "2026-02-01", expiresOn: null };
  const cover = { implementationEnd: "2027-01-31" };
  it("is the document's own date first, then the chart's plan end for the current PCSP", () => {
    assert.deepEqual(planExpiry({ ...version, expiresOn: "2026-12-31" }, "pcsp", cover), { expires: "2026-12-31", expiresFrom: "document" });
    assert.deepEqual(planExpiry(version, "pcsp", cover), { expires: "2027-01-31", expiresFrom: "chart" });
  });
  it("is never borrowed for a draft, an old version, another kind, or an unusable range", () => {
    const none = { expires: null };
    assert.deepEqual(planExpiry({ ...version, status: "pending_review" }, "pcsp", cover), none);
    assert.deepEqual(planExpiry({ ...version, status: "archived" }, "pcsp", cover), none);
    assert.deepEqual(planExpiry(version, "other", cover), none);
    assert.deepEqual(planExpiry(version, "pcsp", { implementationEnd: "2026-01-01" }), none);
    assert.deepEqual(planExpiry(version, "pcsp", { implementationEnd: "next year" }), none);
    assert.deepEqual(planExpiry(version, "pcsp", null), none);
  });
});

describe("T785 filing through the store", () => {
  it("a consent form keeps its own name, kind and expiry, and never joins the PCSP's versions", async () => {
    const api = new LocalApi(new MemoryStore(structuredClone(createEvergreenSeed())));
    const session = await api.signIn({ agencyCode: "EVERGREEN-MO", username: "sarah.mitchell", password: "Evergreen!demo1" });
    const person = (await api.loadWorkspace(session)).individuals.find((row) => row.name === "Ellis Hart")!;
    const file = () => new File(["%PDF-1.4 x"], "consent.pdf", { type: "application/pdf" });
    const base = { individualId: person.id, pageCount: 1, effectiveOn: "2026-12-01" };
    await assert.rejects(api.uploadDocument({ ...base, file: file(), kind: "other" }), /Name this document/);
    await api.uploadDocument({ ...base, file: file(), kind: "other", title: "Photo consent", expiresOn: "2027-11-30" });
    const rows = (await api.loadWorkspace(session)).plans.filter((row) => row.individualId === person.id);
    const filed = rows.find((row) => row.name === "Photo consent")!;
    assert.deepEqual([filed.version, filed.kind, filed.expires, filed.expiresFrom], ["v1 draft", "other", "2027-11-30", "document"]);
    // Same title, different kind: refused, not added to the other document's history.
    await assert.rejects(api.uploadDocument({ ...base, file: file(), kind: "policy", title: "Photo consent" }), /already/);
    await assert.rejects(api.uploadDocument({ ...base, file: file(), kind: "pcsp", expiresOn: "2026-11-30" }), /before/);
  });
});
