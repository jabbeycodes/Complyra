import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentRequestSummary, ShareLinkBox } from "./CandidateRecord";
import type { DocumentRequestRow } from "./documentRequests";

const now = Date.parse("2026-12-10T12:00:00Z");
const request: DocumentRequestRow = {
  id: "r1", follow_up: true, application_id: "app-1", candidate_name: "Test Person",
  expires_at: "2026-12-13T12:00:00Z", submitted_at: null, revoked_at: null, opened_at: null,
  request_fields: { drivers_license: "required", i9_documents: "required" }, issued_at: "2026-12-06T20:05:00Z",
};
const render = (row: DocumentRequestRow, showName = true) => renderToStaticMarkup(
  <DocumentRequestSummary row={row} busy={false} now={now} showName={showName} onResend={() => {}} onRevoke={() => {}} />,
);

describe("T569 document request card", () => {
  it("names the person and what is asked for, with state as icon and text", () => {
    const html = render(request);
    assert.match(html, /Document request for Test Person/);
    assert.match(html, /Asks for: Driver’s license, Form I-9 documents/);
    assert.match(html, /<svg[^>]*aria-hidden="true"[^>]*>.*<\/svg> Sent, not opened yet/);
    assert.match(html, /Works until Dec 13, 2026/);
  });

  it("an open request can be sent again and revoked", () => {
    const html = render(request);
    assert.match(html, /Send a new link/);
    assert.match(html, /Revoke link/);
  });

  it("an expired request can be sent again but not revoked", () => {
    const html = render({ ...request, expires_at: "2026-12-09T12:00:00Z" });
    assert.match(html, /Request link expired/);
    assert.match(html, /Send a new link/);
    assert.doesNotMatch(html, /Revoke link/);
  });

  it("a received request offers nothing to send", () => {
    const html = render({ ...request, submitted_at: "2026-12-08T10:00:00Z" });
    assert.match(html, /Documents received/);
    assert.doesNotMatch(html, /Send a new link|Revoke link/);
  });

  it("inside the application the card does not repeat the name", () => {
    assert.match(render(request, false), /<strong>Document request<\/strong>/);
  });
});

describe("T569 one-time link box", () => {
  it("shows the whole link as text, never a one-line field or a clickable link", () => {
    const link = `https://secure.example/#/candidate-intake/${"a1".repeat(32)}`;
    const html = renderToStaticMarkup(
      <ShareLinkBox link={link} label="Document request link for Test Person" emailTo="person@example.invalid"
        onCopy={() => {}} onHide={() => {}} />,
    );
    assert.ok(html.includes(`<code class="candidate-share-url">${link}</code>`));
    assert.doesNotMatch(html, /<input/);
    assert.doesNotMatch(html, new RegExp(`href="${link.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}"`));
    assert.match(html, /mailto:person@example.invalid\?subject=/);
    assert.match(html, /Copy link/);
  });
});
