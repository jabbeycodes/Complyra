/**
 * siteCounts.test.tsx — T179 (Partner QA 2026-12-11, F-SITE-1): site
 * surfaces read "2 program sites · 0 individuals" / "0 of 3 Individuals"
 * while the individuals existed. Site counts now count the placements at
 * the sites (siteId first) — the same rows the People list shows — and a
 * viewer who cannot read Individual records (no `individuals.view`: the
 * hosted loader and the individuals RLS policy both return none) is told
 * the count is not in their access instead of being shown 0.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SessionUser } from "../../data/types";
import {
  PLACEMENTS_NOT_IN_ACCESS,
  canReadPlacements,
  placementCountLabel,
  placementsAtSites,
  siteCapacityLabel,
} from "../../data/siteCapacity";
import { individualsAtSite } from "../../data/dashboard";
import SitesList from "./SitesList";

const SITES = [
  { id: "site-w", name: "Willow House", address: "1 Willow Ln", program: "ISL", color: "green", manager: "M" },
  { id: "site-m", name: "Maple House", address: "2 Maple Ln", program: "ISL", color: "blue", manager: "M" },
];

// Placements carry the site id; one row's display name drifted from the
// site record (a renamed home) — the placement still counts.
const PEOPLE = [
  { id: "p1", name: "Walter", site: "Willow House", siteId: "site-w" },
  { id: "p2", name: "Henry", site: "Willow (old name)", siteId: "site-w" },
  { id: "p3", name: "Ruth", site: "Maple House", siteId: "site-m" },
  { id: "p4", name: "Elsewhere", site: "Oak House", siteId: "site-o" },
];

function session(permissions: Record<string, boolean>, roleKey = "administrator"): SessionUser {
  return {
    userId: "u1",
    fullName: "Viewer",
    role: roleKey,
    roleKey,
    agencyId: "a1",
    agencyCode: "WILLOW-CREEK",
    permissions,
  } as unknown as SessionUser;
}

function render(viewer: SessionUser, people = PEOPLE) {
  return renderToStaticMarkup(
    <SitesList
      session={viewer}
      sites={SITES}
      individuals={placementsAtSites(people, SITES)}
      requirements={[]}
      siteReviews={[]}
      siteFilter="All sites"
      onSiteFilter={() => {}}
      onOpenSite={() => {}}
      canAddSite={false}
      canAddPerson={false}
    />,
  );
}

test("placements are counted by site id, so a drifted site name still counts", () => {
  const placed = placementsAtSites(PEOPLE, SITES);
  assert.deepEqual(placed.map((p) => p.id), ["p1", "p2", "p3"]);
  assert.equal(individualsAtSite(placed, SITES[0]).length, 2);
  assert.equal(individualsAtSite(placed, SITES[1]).length, 1);
});

test("Sites list: summary equals the sum of the cards equals the People rows", () => {
  const html = render(session({ "individuals.view": true }));
  assert.match(html, /2 program sites · 3 individuals/);
  assert.match(html, /2 of 3 Individuals/);
  assert.match(html, /1 of 3 Individuals/);
  assert.doesNotMatch(html, /0 individuals|0 of 3 Individuals/);
});

test("no individuals.view (HR): 'not in your access', never a false 0", () => {
  const hr = session({}, "hr");
  assert.equal(canReadPlacements(hr), false);
  // The hosted loader hands this viewer no Individual rows.
  const html = render(hr, []);
  assert.ok(html.includes(PLACEMENTS_NOT_IN_ACCESS));
  assert.doesNotMatch(html, /0 individuals/);
  assert.doesNotMatch(html, /0 of 3 Individuals/);
  assert.doesNotMatch(html, /capacity-full/);
});

test("labels", () => {
  assert.equal(placementCountLabel(1, true), "1 individual");
  assert.equal(placementCountLabel(0, true), "0 individuals");
  assert.equal(placementCountLabel(0, false), PLACEMENTS_NOT_IN_ACCESS);
  assert.equal(siteCapacityLabel(2, 3), "2 of 3 Individuals");
  assert.equal(siteCapacityLabel(0, 3, false), `${PLACEMENTS_NOT_IN_ACCESS} (max 3)`);
});
