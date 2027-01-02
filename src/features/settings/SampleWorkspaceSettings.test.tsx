import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import SampleWorkspaceSettings from "./SampleWorkspaceSettings";

/** The section as it first appears, before anything is pressed. */
const open = (canReset: boolean) =>
  new JSDOM(renderToStaticMarkup(<SampleWorkspaceSettings canReset={canReset} onReset={() => {}} />)).window.document;

for (const canReset of [true, false]) {
  test(`#112: the fictional-records warning is read without opening anything (${canReset ? "can" : "cannot"} reset)`, () => {
    const warning = [...open(canReset).querySelectorAll("strong")].find((el) => el.textContent === "Fictional records only");
    assert.ok(warning, "the warning is there");
    assert.equal(warning.closest("[hidden], .disclosure"), null, "and not inside a closed section");
    assert.match(warning.parentElement!.textContent!, /not set up to store real care data/);
  });
}

test("the workspace reset stays behind its closed section, for those who can reset", () => {
  const button = [...open(true).querySelectorAll("button")].find((el) => /Reset sample workspace/.test(el.textContent!));
  assert.ok(button?.closest("[hidden]"), "the reset starts hidden");
});

test("someone who cannot reset gets no empty section to open", () => {
  assert.equal(open(false).querySelectorAll("button").length, 0);
});
