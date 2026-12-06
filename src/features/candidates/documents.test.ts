import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  autoFilePlan,
  filingStatus,
  filterCandidateRows,
  identityEligibilitySatisfied,
  IDENTITY_REQUIREMENT_KEY,
  missingRequirements,
} from "./documents";

const keys = (items: { key: string }[]) => items.map((item) => item.key);

describe("missing requirements", () => {
  it("lists required uploads with no stored document, from the link and from requests", () => {
    const missing = missingRequirements({
      fields: { name: "required", resume: "required", cpr_certificate: "optional", education_certificate: "required" },
      requested: { l1ma_certificate: "required", pbs_certificate: "optional" },
      documents: ["education_certificate"],
    });
    assert.deepEqual(keys(missing), ["resume", "l1ma_certificate"]);
    assert.equal(missing[0].label, "CV or résumé");
  });

  it("ignores text fields and optional uploads", () => {
    assert.deepEqual(missingRequirements({ fields: { name: "required", resume: "optional" }, documents: [] }), []);
  });

  it("a later optional request replaces an earlier required one", () => {
    // requested_documents is a merged map, so only the latest mode survives.
    assert.deepEqual(missingRequirements({ requested: { cpi_certificate: "optional" }, documents: [] }), []);
  });

  describe("I-9 identity alternatives", () => {
    const general = { i9_list_a: "required" };

    it("List A alone satisfies the identity requirement", () => {
      assert.ok(identityEligibilitySatisfied(["i9_list_a"]));
      assert.deepEqual(missingRequirements({ requested: general, documents: ["i9_list_a"] }), []);
    });

    it("List B plus List C satisfies the identity requirement", () => {
      assert.ok(identityEligibilitySatisfied(["drivers_license", "social_security_document"]));
      assert.ok(identityEligibilitySatisfied(["identity_document", "social_security_document"]));
      assert.deepEqual(missingRequirements({ requested: general, documents: ["identity_document", "social_security_document"] }), []);
    });

    it("List B alone does not", () => {
      assert.ok(!identityEligibilitySatisfied(["drivers_license"]));
      assert.deepEqual(keys(missingRequirements({ requested: general, documents: ["drivers_license"] })), [IDENTITY_REQUIREMENT_KEY]);
      assert.ok(!identityEligibilitySatisfied(["social_security_document"]));
    });

    it("reports List B and C documents requested by name when absent", () => {
      const missing = missingRequirements({
        requested: { drivers_license: "required", social_security_document: "required" },
        documents: ["i9_list_a"],
      });
      assert.deepEqual(keys(missing), ["social_security_document", "drivers_license"]);
      assert.equal(missing[1].label, "Driver’s license");
    });

    it("applies the shortcut to the general requirement while keeping named requests", () => {
      const missing = missingRequirements({
        requested: { i9_list_a: "required", drivers_license: "required" },
        documents: ["identity_document", "social_security_document"],
      });
      assert.deepEqual(keys(missing), ["drivers_license"]);
    });
  });
});

describe("carry-over filing", () => {
  const record = (items: string[], certificates: string[] = []) =>
    ({ binderItemsWithFiles: new Set(items), certificateNames: certificates });

  it("files résumé and education into their binder items once", () => {
    const plan = autoFilePlan({
      documents: ["resume", "education_certificate", "cpr_certificate", "identity_document"],
      binderDocumentItems: new Set(["resume", "education-record"]),
      binderItemsWithFiles: new Set(["education-record"]),
    });
    assert.deepEqual(plan, [{ key: "resume", itemKey: "resume" }]);
  });

  it("never plans identity or additional documents", () => {
    const plan = autoFilePlan({
      documents: ["identity_document", "i9_list_a", "social_security_document", "additional_documents"],
      binderDocumentItems: new Set(["drivers-license", "identity_document", "additional_documents"]),
      binderItemsWithFiles: new Set(),
    });
    assert.deepEqual(plan, []);
  });

  it("reports per-document status", () => {
    assert.equal(filingStatus("resume", record(["resume"])), "filed");
    assert.equal(filingStatus("resume", record([])), "profile");
    assert.equal(filingStatus("cpr_certificate", record([])), "needs_details");
    assert.equal(filingStatus("cpr_certificate", record([], ["CPR"])), "filed");
    assert.equal(filingStatus("cpi_certificate", record([], ["CPR"])), "needs_details");
    assert.equal(filingStatus("identity_document", record(["resume"])), "profile");
  });
});

describe("HR list search", () => {
  const rows = [
    { id: "1", status: "review", candidate_name: "Ada Lovelace", position: "Direct Support Professional", email: "ada@example.invalid" },
    { id: "2", status: "submitted", candidate_name: "Grace Hopper", position: "House Manager", email: "grace@example.invalid" },
    { id: "3", status: null, candidate_name: null, position: null, email: null },
  ];

  it("matches name, position, or email and narrows by status", () => {
    assert.deepEqual(filterCandidateRows(rows, "", "all").map((row) => row.id), ["1", "2", "3"]);
    assert.deepEqual(filterCandidateRows(rows, "grace", "all").map((row) => row.id), ["2"]);
    assert.deepEqual(filterCandidateRows(rows, "house manager", "all").map((row) => row.id), ["2"]);
    assert.deepEqual(filterCandidateRows(rows, "ADA@EXAMPLE", "all").map((row) => row.id), ["1"]);
    assert.deepEqual(filterCandidateRows(rows, "", "review").map((row) => row.id), ["1"]);
    assert.deepEqual(filterCandidateRows(rows, "grace", "review"), []);
  });
});
