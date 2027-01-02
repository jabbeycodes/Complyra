/**
 * The phone Home hero's three states, as static markup. It leads the page,
 * so an unread or empty day must never show a percent it has not counted.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MobileTrackingHero from "./MobileTrackingHero";
import { buildTrackingSummary, type TrackingCategory } from "./today";

const render = (categories: TrackingCategory[], loading = false) =>
  renderToStaticMarkup(
    <MobileTrackingHero
      tracking={{ loading, summary: buildTrackingSummary(categories), passes: [], medsLeft: null, controlledCount: [] }}
      onOpenCategory={() => {}}
    />,
  );

test("while the day loads it says so and claims no percent", () => {
  const html = render([], true);
  assert.match(html, /role="status"[^>]*>Loading today’s tracking/);
  assert.doesNotMatch(html, /\d%/);
  // The same frame as the loaded card, which is what holds its height.
  assert.match(html, /msh-donut-flex/);
});

test("a day with nothing scheduled reads Nothing due today, never 0%", () => {
  const html = render([]);
  assert.match(html, /Nothing due today/);
  assert.doesNotMatch(html, /\d%/);
});

test("a part-done day prints the percent and each count it comes from", () => {
  const html = render([
    { id: "medications", label: "Medications", color: "#3f5c3b", completed: 2, total: 5 },
    { id: "ispData", label: "ISP Data", color: "#8b5e3c", completed: 1, total: 2 },
  ]);
  assert.match(html, /<strong>43%<\/strong>/);
  assert.match(html, /2 of 5/);
  assert.match(html, /1 of 2/);
  assert.match(html, /aria-label="Today&#x27;s tracking is 43 percent complete: Medications 2 of 5, ISP Data 1 of 2"/);
});
