import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DataContext, type DataContextValue } from "../data/DataProvider";
import SetPasswordScreen from "./SetPasswordScreen";
import { RESET_LINK_INCOMPLETE } from "../data/passwordRecovery";

function render(token: string) {
  const context = { api: {}, session: null, signOut: async () => {} };
  return renderToStaticMarkup(
    <DataContext.Provider value={context as unknown as DataContextValue}>
      <SetPasswordScreen token={token} />
    </DataContext.Provider>,
  );
}

test("T495: a cut-short link opens a plain explanation, not a form and not Sign in", () => {
  const html = render("ab".repeat(28));
  assert.match(html, /role="alert"/);
  assert.ok(html.includes(RESET_LINK_INCOMPLETE.replaceAll("'", "&#x27;")), html);
  assert.doesNotMatch(html, /New password/);
  assert.doesNotMatch(html, /Provider code/);
});

test("T495: a whole link is checked before the form shows", () => {
  const html = render("ab".repeat(32));
  assert.match(html, /Checking your link/);
  assert.doesNotMatch(html, /New password/);
});
