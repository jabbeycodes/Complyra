import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DeleteAccountSection } from "./DeleteAccountSection";

const noop = async () => {};

describe("Settings → Your account → Delete my account", () => {
  it("starts as one row with a Delete my account button", () => {
    const html = renderToStaticMarkup(<DeleteAccountSection onDelete={noop} />);
    assert.ok(html.includes("Delete my account"));
    assert.ok(!html.includes("Type DELETE"), "the confirm step is not open yet");
  });

  it("explains what is removed and what is kept before confirming", () => {
    const html = renderToStaticMarkup(<DeleteAccountSection onDelete={noop} initialOpen />);
    assert.ok(html.includes("You will be signed out"));
    assert.ok(html.includes("Records you already signed"));
    assert.ok(html.includes("Type DELETE to confirm"));
    assert.match(html, /<button[^>]*disabled=""[^>]*>Delete my account<\/button>/, "locked until DELETE is typed");
  });

  it("unlocks once DELETE is typed", () => {
    const html = renderToStaticMarkup(
      <DeleteAccountSection onDelete={noop} initialOpen initialTyped="DELETE" />,
    );
    assert.doesNotMatch(html, /<button[^>]*disabled=""[^>]*>Delete my account<\/button>/);
  });
});
