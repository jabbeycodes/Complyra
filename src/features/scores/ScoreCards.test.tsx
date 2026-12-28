/**
 * Score cards: the donut centre is the score, the basis is shown in
 * words, what is missing is listed with icon + text, and a pool that is
 * still loading never shows a figure (T43).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ScoreCard } from "./ScoreCards";
import { scoreRollup, type ScoreItem } from "./scoreModel";

const item = (id: string, state: ScoreItem["state"], title: string): ScoreItem => ({
  id,
  kind: "dmh",
  siteId: "s1",
  siteName: "House One",
  individualId: null,
  individualName: null,
  title,
  detail: state === "met" ? "In place" : "Not available · QA audit 2026 Q4",
  state,
  due: null,
  source: "qa-audit",
});

test("a ready score card shows the score, its basis and what is missing", () => {
  const pool = scoreRollup("dmh", [
    item("a", "met", "Home is clean and free of odors"),
    item("b", "met", "Evacuation map is in the book"),
    item("c", "missing", "First-aid kit is stocked and in date"),
    item("d", "met", "Emergency contacts are current"),
  ], "ready");
  const html = renderToStaticMarkup(<ScoreCard pool={pool} />);
  assert.match(html, /DMH score/);
  assert.match(html, />75%</);
  assert.match(html, /3 of 4 DMH items in place \(75%\)\. 1 missing or overdue\./);
  assert.match(html, /What&#x27;s missing or due \(1\)/);
  assert.match(html, /First-aid kit is stocked and in date/);
  assert.match(html, /Missing/);
  assert.match(html, /1 needs attention/);
});

test("a loading pool shows no figure and no missing list", () => {
  const pool = scoreRollup("agency", [item("a", "missing", "Weekly checklist")], "loading");
  const html = renderToStaticMarkup(<ScoreCard pool={pool} />);
  assert.match(html, /Loading…/);
  assert.doesNotMatch(html, /%/);
  assert.doesNotMatch(html, /What&#x27;s missing/);
});

test("a house with no finalized QA audit says so instead of a score", () => {
  const pool = scoreRollup("qa", [], "ready");
  const html = renderToStaticMarkup(<ScoreCard pool={pool} />);
  assert.match(html, /Not assessed/);
  assert.match(html, /No finalized QA audit in this scope yet\./);
});
