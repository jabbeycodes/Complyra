import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  candidateLinkUrl, documentRequestLive, documentRequestResendable, documentRequestState, latestRequestFor,
  requestedDocumentNames, requestsForApplication, requestTime, requestTimeline, type DocumentRequestRow,
} from "./documentRequests";

const now = Date.parse("2026-12-10T12:00:00Z");
const base: DocumentRequestRow = {
  id: "r1", follow_up: true, application_id: "app-1",
  expires_at: "2026-12-13T12:00:00Z", submitted_at: null, revoked_at: null, opened_at: null,
  candidate_name: "Test Person", request_fields: { drivers_license: "required", i9_documents: "required" },
  issued_at: "2026-12-06T20:05:00Z",
};

describe("T569 document request state", () => {
  it("reads waiting, opened, received, revoked and expired in that precedence", () => {
    assert.equal(documentRequestState(base, now), "waiting");
    assert.equal(documentRequestState({ ...base, opened_at: "2026-12-07T10:00:00Z" }, now), "opened");
    assert.equal(documentRequestState({ ...base, submitted_at: "2026-12-08T10:00:00Z", revoked_at: "x" }, now), "received");
    assert.equal(documentRequestState({ ...base, revoked_at: "2026-12-08T10:00:00Z" }, now), "revoked");
    assert.equal(documentRequestState({ ...base, expires_at: "2026-12-09T12:00:00Z" }, now), "expired");
  });

  it("only live requests revoke; every unanswered request can be sent again", () => {
    assert.equal(documentRequestLive("waiting"), true);
    assert.equal(documentRequestLive("opened"), true);
    assert.equal(documentRequestLive("expired"), false);
    assert.equal(documentRequestResendable("expired"), true);
    assert.equal(documentRequestResendable("revoked"), true);
    assert.equal(documentRequestResendable("received"), false);
  });
});

describe("T569 document request wording", () => {
  it("names what was asked for, required first, with optional marked", () => {
    assert.deepEqual(
      requestedDocumentNames({ resume: "optional", i9_documents: "required", drivers_license: "required", x: "hidden" }),
      ["Driver’s license", "Form I-9 documents", "CV or résumé (optional)"],
    );
    assert.deepEqual(requestedDocumentNames(null), []);
  });

  it("prints a date and minute, never seconds", () => {
    const text = requestTime("2026-12-06T20:05:09Z");
    assert.match(text, /^Dec 6, 2026, \d{1,2}:05 (AM|PM)$/);
    assert.equal(requestTime(null), "");
    assert.equal(requestTime("not a date"), "");
  });

  it("says when a request went out and until when it works", () => {
    assert.match(requestTimeline(base, now), /^Sent Dec 6, 2026, .* · Works until Dec 13, 2026, /);
    assert.match(requestTimeline({ ...base, submitted_at: "2026-12-08T10:00:00Z" }, now), / · Received Dec 8, 2026, /);
    assert.match(requestTimeline({ ...base, expires_at: "2026-12-09T12:00:00Z" }, now), / · Expired Dec 9, 2026, /);
  });

  it("builds the full candidate link", () => {
    assert.equal(candidateLinkUrl("https://secure.example", "/", "ab".repeat(32)),
      `https://secure.example/#/candidate-intake/${"ab".repeat(32)}`);
  });
});

describe("T569 requests on an application", () => {
  const rows: DocumentRequestRow[] = [
    { ...base, id: "old", issued_at: "2026-12-01T10:00:00Z", request_fields: { drivers_license: "required" } },
    { ...base, id: "new", issued_at: "2026-12-06T10:00:00Z", request_fields: { i9_documents: "required" } },
    { ...base, id: "other", application_id: "app-2" },
    { ...base, id: "packet", follow_up: false },
  ];

  it("lists one application's requests, newest first, never its own packet link", () => {
    assert.deepEqual(requestsForApplication(rows, "app-1").map((row) => row.id), ["new", "old"]);
  });

  it("finds the newest request asking for a document", () => {
    assert.equal(latestRequestFor(rows, "app-1", "drivers_license")?.id, "old");
    assert.equal(latestRequestFor(rows, "app-1", "i9_documents")?.id, "new");
    assert.equal(latestRequestFor(rows, "app-1", "resume"), null);
  });
});
