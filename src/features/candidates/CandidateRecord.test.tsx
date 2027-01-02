import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CandidateRecordSummary, type CandidateRecordFields } from "./CandidateRecord";

const now = Date.parse("2026-12-06T12:00:00Z");
const record: CandidateRecordFields = {
  submitted_at: null, link_sent_at: null, opened_at: null, revoked_at: null,
  expires_at: "2026-12-13T12:00:00Z",
  invited_name: "Dana Reyes", invited_email: "dana@example.invalid", invited_position: "Direct Support Professional",
};
const render = (row: CandidateRecordFields) => renderToStaticMarkup(
  <CandidateRecordSummary row={row} busy={false} now={now} onSendLink={() => undefined} onRevokeLink={() => undefined} />);

describe("candidate record row", () => {
  it("shows the invited identity and the Interview passed chip before any link", () => {
    const html = render(record);
    assert.ok(html.includes("Dana Reyes"));
    // It may wrap before "@" (softBreaks), and nowhere mid-word.
    assert.ok(html.includes("dana<wbr/>@example.invalid"));
    assert.ok(html.includes("Direct Support Professional"));
    assert.match(html, /candidate-chip candidate-stage interview_passed[^>]*>.*Interview passed/);
    assert.ok(html.includes("Send application link"));
    assert.doesNotMatch(html, /Application link<|Revoke link|Reissue link/);
  });

  it("offers revoke while the link is live and reissue once it is dead", () => {
    const sent = render({ ...record, link_sent_at: "2026-12-06T10:00:00Z", opened_at: "2026-12-06T11:00:00Z" });
    assert.ok(sent.includes("Packet in progress"));
    assert.ok(sent.includes("Revoke link"));
    assert.doesNotMatch(sent, /Reissue link|Send application link/);

    const expired = render({ ...record, link_sent_at: "2026-12-01T10:00:00Z", expires_at: "2026-12-05T10:00:00Z" });
    assert.ok(expired.includes("Application link expired"));
    assert.ok(expired.includes("Reissue link"));

    const revoked = render({ ...record, link_sent_at: "2026-12-06T10:00:00Z", revoked_at: "2026-12-06T11:00:00Z" });
    assert.ok(revoked.includes("Application link revoked"));
    assert.ok(revoked.includes("Reissue link"));
  });
});
