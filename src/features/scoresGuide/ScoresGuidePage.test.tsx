/**
 * The guide renders every section at its anchor, both entry points show
 * the same copy (T174), and every "How is this scored?" link is a real
 * link to the matching section (T176).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import HowScoredLink from "./HowScoredLink";
import ScoresGuidePage, { ScoresGuideView } from "./ScoresGuidePage";
import { GUIDE_ANCHORS, SCORES_GUIDE_INTRO, guideFactsFrom } from "./scoresGuide";
import { ScoreCard } from "../scores/ScoreCards";
import { scoreRollup } from "../scores/scoreModel";
import MobileHub from "../mobile/MobileHub";
import HouseComplianceDonuts from "../overview/HouseComplianceDonuts";
import QaAuditsPage from "../qa/QaAuditsPage";
import { DataContext } from "../../data/DataProvider";
import type { ComplyraApi } from "../../data/localApi";
import type { SessionUser } from "../../data/types";

function session(overrides: Partial<SessionUser> = {}): SessionUser {
  return {
    userId: "user-1",
    email: "user@example.invalid",
    username: "user",
    fullName: "Test User",
    jobTitle: "Staff",
    role: "dsp",
    roleKey: "dsp",
    agencyId: "agency-1",
    agencyName: "Evergreen Care",
    agencyCode: "EVERGREEN-MO",
    siteId: null,
    mustChangePassword: false,
    expiresOn: null,
    permissions: { "hub.access": true },
    platformAdmin: false,
    agencyStatus: "active",
    ...overrides,
  } as unknown as SessionUser;
}

function withData(user: SessionUser, node: React.ReactElement): string {
  const value = {
    api: {} as unknown as ComplyraApi,
    session: user,
    workspace: null,
    loading: false,
    error: "",
    usingHostedBackend: false,
    loadStalled: false,
    signIn: async () => {},
    changePassword: async () => {},
    signOut: async () => {},
    deleteAccount: async () => {},
    refresh: async () => {},
  };
  return renderToStaticMarkup(
    React.createElement(DataContext.Provider, { value: value as never }, node),
  );
}

/** The guide's own markup, from its root element on (drops the shell around it). */
function guideBody(html: string): string {
  const start = html.indexOf('<div class="scores-guide">');
  assert.ok(start >= 0, "guide not rendered");
  // The back button's label is the one thing allowed to differ per entry point.
  return html.slice(start).replace(/<button type="button" class="scores-guide-back">.*?<\/button>/, "");
}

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
  assert.match(html, /Back to Employee Hub/);
});

test("T174: the #/scores page and the My Hub guide render identical copy", () => {
  const route = renderToStaticMarkup(<ScoresGuidePage onBack={() => {}} />);
  const phone = renderToStaticMarkup(
    React.createElement(MobileHub, {
      api: {} as ComplyraApi,
      session: session(),
      onOpenFullHub: () => {},
      onOpenTimeClock: () => {},
      startSection: "scores",
    }),
  );
  // (i) the same, single intro line on both — the route's copy.
  assert.equal(
    SCORES_GUIDE_INTRO,
    "Hours, minutes and points below are the standard settings. Your agency can change some of them.",
  );
  for (const html of [route, phone]) {
    assert.ok(html.includes(SCORES_GUIDE_INTRO), "intro missing");
    assert.doesNotMatch(html, /agency&#x27;s current settings/);
  }
  // …and every other word of the guide matches too.
  assert.equal(guideBody(phone), guideBody(route));
});

test("training has its own section at #scores-training", () => {
  const html = renderToStaticMarkup(<ScoresGuideView />);
  assert.equal(GUIDE_ANCHORS.training, "scores-training");
  assert.match(html, /<section id="scores-training"[^>]*aria-labelledby="scores-training-title"/);
  assert.match(html, /<h2 id="scores-training-title"[^>]*>.*Training<\/h2>/);
  assert.match(html, /href="#scores-training"/);
  // D55: the section leads with the checklist; hours are recorded, never set as a target.
  assert.match(html, /Your in-home training checklist is what clears you/);
  assert.doesNotMatch(html, /Your agency sets the training hours/);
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

test("T176: the Overview House compliance region links to the House section", () => {
  const sites = [
    { id: "site-1", name: "Willow" },
    { id: "site-2", name: "Maple" },
  ];
  const html = withData(
    session({ role: "manager", roleKey: "house_manager" }),
    <HouseComplianceDonuts sites={sites} allItems={[]} focusSite="All sites" onSite={() => {}} />,
  );
  assert.match(html, /aria-label="House compliance"/);
  assert.match(html, /class="how-scored-link" href="#\/scores#scores-house" data-guide-section="house"/);
  assert.match(html, /How is this scored\?/);
});

test("T176: the QA Review list page links to the QA audit section", () => {
  const html = withData(
    session({ role: "auditor", roleKey: "auditor", permissions: { "qa.audit": true } }),
    <QaAuditsPage />,
  );
  assert.match(html, /QA Review/);
  assert.match(html, /class="how-scored-link" href="#\/scores#scores-qa-audit" data-guide-section="qa-audit"/);
});
