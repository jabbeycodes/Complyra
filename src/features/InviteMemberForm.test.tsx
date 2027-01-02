import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InviteCreatedView } from "./InviteMemberForm";

describe("employee activation handover", () => {
  it("offers the activation link and sign-in identifiers", () => {
    const link = "https://staff.example.invalid/#/employee-activate/" + "a".repeat(64);
    const html = renderToStaticMarkup(<InviteCreatedView link={link} emailSent={false}
      emailRequested={false} username="test.employee" agencyCode="EXAMPLE-MO" />);
    assert.ok(html.includes(link));
    assert.ok(html.includes("test.employee"));
    assert.ok(html.includes("EXAMPLE-MO"));
    assert.ok(html.includes("Copy activation link"));
    assert.doesNotMatch(html, /temporary password/i);
  });

  it("shows the whole link as text, never a one-line field or a clickable link", () => {
    const link = "https://staff.example.invalid/#/employee-activate/" + "0123456789abcdef".repeat(4);
    const html = renderToStaticMarkup(<InviteCreatedView link={link} emailSent={false}
      emailRequested={false} username="test.employee" agencyCode="EXAMPLE-MO" />);
    assert.ok(html.includes(`<code class="candidate-share-url">${link}</code>`));
    assert.doesNotMatch(html, /<input|<a /);
  });
});
