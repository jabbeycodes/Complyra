/**
 * The guide renders every section at its anchor, and the "How is this
 * scored?" link is a real link to the matching section.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HowScoredLink from "./HowScoredLink";
import { ScoresGuideView } from "./ScoresGuidePage";
import { GUIDE_ANCHORS, guideFactsFrom } from "./scoresGuide";
import { ScoreCard } from "../scores/ScoreCards";
import { scoreRollup } from "../scores/scoreModel";

test("the guide renders every anchor, the four questions, and a table of contents", () => {
  const html = renderToStaticMarkup(<ScoresGuideView facts={guideFactsFrom()} onBack={() => {}} />);
  for (const anchor of Object.values(GUIDE_ANCHORS)) {
    assert.ok(html.includes(`id="${anchor}"`), `missing section ${anchor}`);
    assert.ok(html.includes(`href="#${anchor}"`), `missing contents link ${anchor}`);
  }
  for (const heading of ["What it measures", "What counts", "What raises it", "What 100% takes"]) {
    assert.ok(html.includes(heading), heading);
  }
  assert.match(html, /Scores &amp; what they mean/);
  assert.match(html, /standard settings/);
  assert.match(html, /Back to Employee Hub/);
});

test("agency settings are announced as the agency's own", () => {
  const html = renderToStaticMarkup(<ScoresGuideView facts={guideFactsFrom(undefined, undefined, true)} />);
  assert.match(html, /your agency&#x27;s current settings/);
});

test("How is this scored? links to the matching guide section", () => {
  const html = renderToStaticMarkup(<HowScoredLink section="qa-audit" />);
  assert.match(html, /href="#\/scores#scores-qa-audit"/);
  assert.match(html, /How is this scored\?/);
});

test("every Dashboard score card carries its own How is this scored? link", () => {
  for (const kind of ["agency", "dmh", "qa"] as const) {
    const html = renderToStaticMarkup(<ScoreCard pool={scoreRollup(kind, [], "ready")} />);
    assert.ok(html.includes(`href="#/scores#${GUIDE_ANCHORS[kind]}"`), kind);
  }
});
