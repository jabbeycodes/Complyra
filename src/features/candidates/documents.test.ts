import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { CERTIFICATE_KINDS } from "../../data/certificates";
import {
  autoFilePlan,
  candidatePipeline,
  candidateRecordState,
  candidateStage,
  candidateStageCounts,
  candidateStageLabels,
  fileExtension,
  filingStatus,
  filingTarget,
  i9ChoiceSummary,
  suggestedRenewalDate,
  filterCandidateRows,
  identityEligibilitySatisfied,
  IDENTITY_REQUIREMENT_KEY,
  missingRequirements,
} from "./documents";
import { documentRequestState, documentRequestStateLabels } from "./documentRequests";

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

  describe("Form I-9 employee choice", () => {
    const i9 = { i9_documents: "required" };

    it("List A alone satisfies the I-9 step", () => {
      assert.ok(identityEligibilitySatisfied(["i9_list_a"]));
      assert.deepEqual(missingRequirements({ requested: i9, documents: ["i9_list_a"] }), []);
    });

    it("List B plus List C satisfies the I-9 step", () => {
      assert.ok(identityEligibilitySatisfied(["identity_document", "social_security_document"]));
      assert.ok(identityEligibilitySatisfied(["drivers_license", "social_security_document"]));
      assert.deepEqual(missingRequirements({ requested: i9, documents: ["identity_document", "social_security_document"] }), []);
    });

    it("List B alone does not", () => {
      assert.ok(!identityEligibilitySatisfied(["identity_document"]));
      const missing = missingRequirements({ requested: i9, documents: ["identity_document"] });
      assert.deepEqual(keys(missing), [IDENTITY_REQUIREMENT_KEY]);
      assert.equal(missing[0].label, "Form I-9 documents (one List A, or one List B and one List C)");
      assert.ok(!identityEligibilitySatisfied(["social_security_document"]));
    });

    it("reports a driving-role license request on its own, apart from the I-9 step", () => {
      const missing = missingRequirements({
        requested: { i9_documents: "required", drivers_license: "required" },
        documents: ["i9_list_a"],
      });
      assert.deepEqual(keys(missing), ["drivers_license"]);
      assert.equal(missing[0].label, "Driver’s license (only for roles that drive)");
      assert.deepEqual(keys(missingRequirements({ requested: { drivers_license: "required" }, documents: [] })), ["drivers_license"]);
    });

    it("reports both when neither the I-9 step nor the license is in", () => {
      assert.deepEqual(keys(missingRequirements({
        requested: { i9_documents: "required", drivers_license: "required" }, documents: ["social_security_document"],
      })), [IDENTITY_REQUIREMENT_KEY, "drivers_license"]);
    });

    it("an optional I-9 step is never reported", () => {
      assert.deepEqual(missingRequirements({ requested: { i9_documents: "optional" }, documents: [] }), []);
    });

    it("never reports List B or C documents by name", () => {
      const missing = missingRequirements({
        requested: { identity_document: "required", social_security_document: "required" }, documents: ["i9_list_a"],
      });
      assert.deepEqual(missing, []);
    });
  });
});

describe("I-9 choice and certificate renewal", () => {
  it("summarizes the employee's recorded choice", () => {
    assert.equal(i9ChoiceSummary("list_a"), "One List A document");
    assert.equal(i9ChoiceSummary("list_b_c"), "One List B document and one List C document");
  });

  it("maps the four certifications to platform kinds with their renewal rules", () => {
    const certificate = (key: string) => {
      const target = filingTarget(key);
      assert.equal(target.kind, "certificate");
      return target as Extract<ReturnType<typeof filingTarget>, { kind: "certificate" }>;
    };
    assert.deepEqual([certificate("cpr_certificate").certName, certificate("cpr_certificate").renewal], ["CPR", { kind: "years", years: 2 }]);
    assert.deepEqual([certificate("l1ma_certificate").certName, certificate("l1ma_certificate").renewal], ["L1MA", { kind: "years", years: 2 }]);
    assert.deepEqual([certificate("cpi_certificate").certName, certificate("cpi_certificate").renewal], ["CPI", { kind: "printed" }]);
    assert.deepEqual([certificate("pbs_certificate").certName, certificate("pbs_certificate").renewal], ["PBS", { kind: "printed" }]);
    for (const key of ["cpr_certificate", "l1ma_certificate", "cpi_certificate", "pbs_certificate"]) {
      assert.ok((CERTIFICATE_KINDS as readonly string[]).includes(certificate(key).certName));
    }
  });

  it("suggests a biennial renewal date and none for printed expiries", () => {
    assert.equal(suggestedRenewalDate("2026-03-15", { kind: "years", years: 2 }), "2028-03-15");
    assert.equal(suggestedRenewalDate("2028-02-29", { kind: "years", years: 2 }), "2030-02-28");
    assert.equal(suggestedRenewalDate("2026-03-15", { kind: "printed" }), null);
    assert.equal(suggestedRenewalDate("", { kind: "years", years: 2 }), null);
  });

  it("labels HEIC files", () => {
    assert.equal(fileExtension("image/heic"), "heic");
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

describe("candidate record pipeline", () => {
  const base = { submitted_at: null, link_sent_at: null, opened_at: null };

  it("derives the stage from link_sent_at, opened_at and submitted_at", () => {
    assert.equal(candidatePipeline(base), "interview_passed");
    assert.equal(candidatePipeline({ ...base, link_sent_at: "2026-12-06T10:00:00Z" }), "link_sent");
    assert.equal(candidatePipeline({ ...base, link_sent_at: "2026-12-06T10:00:00Z", opened_at: "2026-12-06T11:00:00Z" }),
      "packet_in_progress");
    assert.equal(candidatePipeline({
      submitted_at: "2026-12-06T12:00:00Z", link_sent_at: "2026-12-06T10:00:00Z", opened_at: "2026-12-06T11:00:00Z",
    }), null);
  });

  it("shows a dead link as expired or revoked, never a record without one", () => {
    const now = Date.parse("2026-12-06T12:00:00Z");
    const past = "2026-12-06T11:00:00Z";
    const future = "2026-12-10T00:00:00Z";
    assert.equal(candidateRecordState({ ...base, revoked_at: null, expires_at: past }, now), "interview_passed");
    assert.equal(candidateRecordState({ ...base, link_sent_at: past, revoked_at: null, expires_at: future }, now), "link_sent");
    assert.equal(candidateRecordState({ ...base, link_sent_at: past, revoked_at: null, expires_at: past }, now), "expired");
    assert.equal(candidateRecordState({ ...base, link_sent_at: past, opened_at: past, revoked_at: past, expires_at: future }, now),
      "revoked");
    assert.equal(candidateRecordState({ ...base, submitted_at: past, link_sent_at: past, revoked_at: null, expires_at: past }, now),
      null);
  });

  it("finds invited candidates before submission and filters by stage", () => {
    const rows = [
      { id: "a", status: null, pipeline: "interview_passed" as const, candidate_name: "Dana Reyes", position: null, email: null,
        invited_name: "Dana Reyes", invited_email: "dana@example.invalid", invited_position: "Direct Support Professional" },
      { id: "b", status: null, pipeline: "link_sent" as const, candidate_name: "Sam Ortiz", position: "House Manager",
        email: "sam@example.invalid", invited_name: "Sam Ortiz" },
      { id: "c", status: "review", pipeline: null, candidate_name: "Ada Lovelace", position: null, email: null },
    ];
    assert.deepEqual(filterCandidateRows(rows, "dana@example", "all").map((row) => row.id), ["a"]);
    assert.deepEqual(filterCandidateRows(rows, "direct support", "all").map((row) => row.id), ["a"]);
    assert.deepEqual(filterCandidateRows(rows, "", "interview_passed").map((row) => row.id), ["a"]);
    assert.deepEqual(filterCandidateRows(rows, "", "link_sent").map((row) => row.id), ["b"]);
    assert.deepEqual(filterCandidateRows(rows, "", "review").map((row) => row.id), ["c"]);
  });
});

describe("T676 one status per candidate row", () => {
  const now = Date.parse("2026-12-22T12:00:00Z");
  const past = "2026-12-20T12:00:00Z";
  const future = "2026-12-28T12:00:00Z";
  const row = (over: object) => ({
    status: null, pipeline: null, follow_up: false, submitted_at: null, opened_at: null, revoked_at: null,
    expires_at: future, candidate_name: "Test Person", position: null, ...over,
  });
  const rows = [
    row({ pipeline: "interview_passed", expires_at: past }),
    row({ pipeline: "link_sent", link_sent_at: past }),
    row({ pipeline: "link_sent", link_sent_at: past, revoked_at: past }),
    row({ pipeline: "packet_in_progress", link_sent_at: past, opened_at: past, expires_at: past }),
    row({ status: "submitted", submitted_at: past, revoked_at: past }),
    ...[1, 2, 3].map(() => row({ status: "hired", submitted_at: past })),
    row({ follow_up: true, revoked_at: past }),
    row({ revoked_at: past }),
  ];

  it("a revoked link is counted as revoked, not as sent", () => {
    const counts = candidateStageCounts(rows, now);
    assert.equal(counts.link_sent, 1);
    assert.equal(counts.revoked, 2);
    assert.equal(counts.expired, 1);
    assert.equal(counts.hired, 3);
    assert.equal(counts.document_request, 1);
  });

  it("every count equals what its filter shows, and the counts add up to all rows", () => {
    const counts = candidateStageCounts(rows, now);
    const stages = Object.keys(candidateStageLabels) as (keyof typeof candidateStageLabels)[];
    for (const stage of stages) assert.equal(filterCandidateRows(rows, "", stage, now).length, counts[stage], stage);
    assert.equal(stages.reduce((sum, stage) => sum + counts[stage], 0), rows.length);
  });

  it("the card of a candidate record says the same status", () => {
    const record = { submitted_at: null, link_sent_at: past, opened_at: null, revoked_at: past, expires_at: future };
    assert.equal(candidateRecordState(record, now), candidateStage(row({ ...record, pipeline: "link_sent" }), now));
  });

  it("T809: a filter's count is every row whose card carries that filter's words", () => {
    const more = [...rows, row({ follow_up: true, revoked_at: past }), row({ follow_up: true, expires_at: past })];
    const counts = candidateStageCounts(more, now);
    const shown = more.map((entry) => entry.follow_up
      ? documentRequestStateLabels[documentRequestState({ id: "r", ...entry }, now)]
      : candidateStageLabels[candidateStage(entry, now)]);
    for (const stage of ["revoked", "expired"] as const) {
      const label = candidateStageLabels[stage];
      assert.equal(shown.filter((words) => words === label).length, counts[stage], label);
    }
    // A request's own words never repeat a filter's: it is counted under Document requests.
    const filters = Object.values(candidateStageLabels);
    for (const label of Object.values(documentRequestStateLabels)) assert.ok(!filters.includes(label), label);
    assert.equal(counts.document_request, more.filter((entry) => entry.follow_up).length);
  });
});
