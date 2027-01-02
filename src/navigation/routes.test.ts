import { test } from "node:test";
import assert from "node:assert/strict";
import { CANONICAL_PAGE_ORDER } from "../data/status";
import {
  PAGE_SLUGS,
  isStandaloneHash,
  breadcrumbTrail,
  chartBackLabel,
  arrivalLinkHash,
  initialPageForHash,
  parseRouteHash,
  routeHash,
} from "./routes";
import { publicRoute } from "../publicRoutes";

test("every canonical page has a slug that round-trips", () => {
  for (const page of [...CANONICAL_PAGE_ORDER, "Consents", "Help"]) {
    assert.ok(PAGE_SLUGS[page], `${page} has no slug`);
    assert.deepEqual(parseRouteHash(routeHash({ page })), { page, anchor: undefined });
  }
});

test("slugs are unique", () => {
  const slugs = Object.values(PAGE_SLUGS);
  assert.equal(new Set(slugs).size, slugs.length);
});

test("old label bookmarks still open their page", () => {
  assert.deepEqual(parseRouteHash("#Sites%20%26%20programs"), { page: "Sites & programs" });
  assert.deepEqual(parseRouteHash("#Employee%20Hub"), { page: "Employee Hub" });
  assert.deepEqual(parseRouteHash("#Nursing%20delegations"), { page: "Nursing delegations" });
});

test("in-page anchors and unknown hashes are not routes", () => {
  assert.equal(parseRouteHash("#chart-meds"), null);
  assert.equal(parseRouteHash("#help-faq"), null);
  assert.equal(parseRouteHash(""), null);
  assert.equal(parseRouteHash("#Individual%20chart"), null);
  assert.equal(parseRouteHash("#Site%20detail"), null);
  assert.equal(parseRouteHash("#/nowhere"), null);
  // The punch-only kiosk screen owns its own hash; the app router must not.
  assert.equal(parseRouteHash("#/clock/k/abc123"), null);
});

test("chart and site addresses carry their ids", () => {
  const chart = routeHash({ page: "Individual chart", individualId: "ind 1", anchor: "chart-meds" });
  assert.equal(chart, "#/plans/ind%201#chart-meds");
  assert.deepEqual(parseRouteHash(chart), {
    page: "Individual chart",
    individualId: "ind 1",
    anchor: "chart-meds",
  });
  assert.deepEqual(parseRouteHash(routeHash({ page: "Site detail", siteId: "s-9" })), {
    page: "Site detail",
    siteId: "s-9",
  });
});

test("notification deep links resolve to the same pages as before", () => {
  assert.equal(parseRouteHash("#/meds")?.page, "Supply forecast");
  assert.equal(parseRouteHash("#/audit")?.page, "Audit Me");
  assert.equal(parseRouteHash("#/corrective-actions/abc")?.page, "Audit Me");
  assert.equal(parseRouteHash("#/consents")?.page, "Consents");
  assert.equal(parseRouteHash("#/documents/extractions")?.page, "Extraction review");
  assert.equal(parseRouteHash("#/checklists/1")?.page, "Weekly checklist");
});

test("chart back label names the page it came from", () => {
  const sites = [{ id: "s1", name: "Cedar House" }];
  assert.equal(chartBackLabel(null, sites), "Back to individuals");
  assert.equal(chartBackLabel({ page: "Site detail", siteId: "s1" }, sites), "Back to Cedar House");
  assert.equal(chartBackLabel({ page: "Appointments", siteId: null }, sites), "Back to Appointments");
});

test("breadcrumbs follow the drill-down path", () => {
  const base = {
    groupOf: (p: string) => (p === "Training" ? "Evergreen" : null),
    isCategory: false,
    personName: "Ellis Hart",
    siteName: (id: string | null) => (id === "s1" ? "Cedar House" : null),
    detailSiteId: null,
  };
  assert.deepEqual(
    breadcrumbTrail({ ...base, page: "Individual chart", chartFrom: { page: "Site detail", siteId: "s1" } }).map((c) => c.label),
    ["Sites & programs", "Cedar House", "Ellis Hart"],
  );
  assert.deepEqual(
    breadcrumbTrail({ ...base, page: "Individual chart", chartFrom: null }).map((c) => c.label),
    ["Individuals", "Ellis Hart"],
  );
  assert.deepEqual(
    breadcrumbTrail({ ...base, page: "Training", chartFrom: null }).map((c) => c.label),
    ["Evergreen", "Training"],
  );
  assert.deepEqual(
    breadcrumbTrail({ ...base, page: "Site detail", chartFrom: null, detailSiteId: "s1" }).map((c) => c.label),
    ["Sites & programs", "Cedar House"],
  );
});

test("public access links belong to their own screens", () => {
  assert.ok(isStandaloneHash("#/clock/k/abc123"));
  assert.ok(isStandaloneHash(`#/consent-sign/${"a".repeat(64)}`));
  assert.ok(isStandaloneHash(`#/set-password/${"a".repeat(64)}`));
  assert.ok(isStandaloneHash("#/setup"), "the agency setup form has its own public address");
  assert.equal(parseRouteHash("#/setup"), null, "and it is not an in-app page");
  assert.equal(parseRouteHash(`#/consent-sign/${"a".repeat(64)}`), null);
  assert.ok(!isStandaloneHash("#nonexistent-page"));
  assert.ok(!isStandaloneHash("#/overview"));
});

// T263 retest FAIL (2026-12-13): the cover-sheet signing link was missing
// from this list, so a link that arrived while the app was up (pasted into
// a tab on Sign in) was rewritten to #/overview and the candidate never
// reached the sheet.
test("the applicant cover-sheet link belongs to its own screen", () => {
  const link = `#/cover-sheet/${"ab".repeat(32)}`;
  assert.ok(isStandaloneHash(link));
  assert.equal(parseRouteHash(link), null, "it is not an in-app page");
  assert.equal(initialPageForHash(link), initialPageForHash(""), "and it never picks the first page");
  assert.ok(!isStandaloneHash("#/cover-sheets"), "the HR board's name is not the candidate link");
  assert.ok(!isStandaloneHash("#/hub/cover-sheets"), "the HR board stays an in-app page");
});

// T499 (2026-12-18): a consent-signing link that was not exactly 64 hex
// characters fell through to the staff Sign in page. Every consent-sign
// address, whole or not, belongs to the signing page, which explains itself.
test("every consent-signing address, whole or cut short, belongs to the signing page", () => {
  const token = "c0".repeat(32);
  for (const hash of [`#/consent-sign/${token}`, `#/consent-sign/${token.slice(0, 57)}`, "#/consent-sign", "#/consent-sign/", `#/consent-sign/${token}/`]) {
    assert.ok(isStandaloneHash(hash), `${hash} must not be rewritten by the app router`);
    assert.equal(parseRouteHash(hash), null, `${hash} is not an in-app page`);
  }
  assert.ok(!isStandaloneHash("#/consent-signing"), "a different slug is not the signing link");
  assert.ok(!isStandaloneHash("#/consents"), "the consents register stays behind sign-in");
});

test("every account-free page main.tsx serves is exempt from the router", () => {
  const token = "c0".repeat(32);
  const served = [
    `#/employee-activate/${token}`,
    `#/candidate-intake/${token}`,
    "#/candidate-intake", // a cut-short candidate link still opens its page (T13)
    `#/candidate-intake/${token.slice(0, 51)}`,
    `#/cover-sheet/${token}`,
    `#/family-activate/${token}`,
    "#/family-activate", // a cut-short family link still opens the family page
    `#/family-activate/${token.slice(0, 53)}`,
  ];
  for (const hash of served) {
    assert.ok(publicRoute(hash), `${hash} is served by main.tsx`);
    assert.ok(isStandaloneHash(hash), `${hash} must not be rewritten by the app router`);
  }
  // The exemption only stops the rewrite; it never makes an in-app page public.
  for (const hash of ["#/overview", "#/hub", "#/hub/cover-sheets", "#/people", "#/family", "#/cover-sheet", "#/candidate-intakes"]) {
    assert.equal(publicRoute(hash), null, `${hash} is not a public page`);
    assert.ok(!isStandaloneHash(hash), `${hash} stays behind sign-in`);
  }
});

test("a page named like its section appears once in the breadcrumb", () => {
  const trail = breadcrumbTrail({
    page: "Platform", groupOf: () => "Platform", isCategory: false, personName: null,
    chartFrom: null, siteName: () => null, detailSiteId: null,
  });
  assert.deepEqual(trail, [{ label: "Platform" }]);
});

// T171 (partner QA, 2026-12-10): the first paint starts on the page the
// address names, so the visibility gate judges the requested page. The
// page state used to start at "Overview"; for a viewer who cannot open
// the Overview (a DSP) the gate redirected — and rewrote the address —
// before the route was read, so a reload of #/hub came back elsewhere.
test("the first page comes from the loaded address (T171)", () => {
  // Before: every reload started from "Overview", whatever the address.
  assert.equal(initialPageForHash("#/hub"), "Employee Hub");
  assert.equal(initialPageForHash("#Employee%20Hub"), "Employee Hub");
  assert.equal(initialPageForHash("#/training"), "Training");
  // Drill-downs start on their list page and resolve once data loads.
  assert.equal(initialPageForHash("#/plans/abc"), "Individuals");
  assert.equal(initialPageForHash("#/sites/site-1"), "Sites & programs");
  // Not a route: the old start.
  assert.equal(initialPageForHash(""), "Overview");
  assert.equal(initialPageForHash("#chart-meds"), "Overview");
});

// T171 follow-up (CI stabilisation, 2026-12-11): #453 first read EVERY
// reload as a link. At phone width the shell stands over the last desktop
// page's address, so a reload of #/settings forced the desktop layout and
// the phone header never rendered (agency-logo-phone spec, intermittent).
test("a phone reload is read as a link only for a page opened over the shell (T171)", () => {
  // Followed links and typed addresses always count.
  assert.equal(arrivalLinkHash("#/hub", "navigate", false), "#/hub");
  assert.equal(arrivalLinkHash("#/hub", "back_forward", false), "#/hub");
  // A reload of a page opened over the shell comes back to that page.
  assert.equal(arrivalLinkHash("#/hub", "reload", true), "#/hub");
  // A reload of the address the shell stands over comes back to the shell.
  assert.equal(arrivalLinkHash("#/settings", "reload", false), "");
  // No navigation entry: the address counts, as before.
  assert.equal(arrivalLinkHash("#/hub", undefined, false), "#/hub");
});

// T171 tab leg (partner retest, 2026-12-11): the Employee Hub's tab was not
// in the address, so a reload reset an HR seat's Team Schedule to her own
// My Schedule ("No shifts this week").
test("the Employee Hub tab rides in the address (T171)", () => {
  assert.equal(routeHash({ page: "Employee Hub", hubTab: "team-schedule" }), "#/hub/team-schedule");
  assert.deepEqual(parseRouteHash("#/hub/team-schedule"), {
    page: "Employee Hub",
    hubTab: "team-schedule",
    anchor: undefined,
  });
  // No tab: the plain page address, default tab, exactly as before.
  assert.equal(routeHash({ page: "Employee Hub" }), "#/hub");
  assert.deepEqual(parseRouteHash("#/hub"), { page: "Employee Hub", anchor: undefined });
  // A reload of a tab address starts on the hub page.
  assert.equal(initialPageForHash("#/hub/payroll"), "Employee Hub");
  // The older notification links open their tab through the same path.
  assert.equal(parseRouteHash("#/hub/binder")?.hubTab, "binder");
  assert.equal(parseRouteHash("#/hub/candidates")?.hubTab, "candidates");
  // Anything that is not a tab-id shape stays the plain hub page.
  assert.deepEqual(parseRouteHash("#/hub/a/b"), { page: "Employee Hub", anchor: undefined });
  assert.equal(routeHash({ page: "Employee Hub", hubTab: "Bad Tab" }), "#/hub");
  // A hub tab never leaks onto another page's address.
  assert.equal(routeHash({ page: "Settings", hubTab: "payroll" }), "#/settings");
});

test("F-541-1: one PCSP review and one signature sheet each have an address", () => {
  for (const route of [
    { page: "Extraction review", uploadId: "u-1" },
    { page: "Acknowledgments", packetId: "s-1" },
  ]) {
    assert.deepEqual(parseRouteHash(routeHash(route)), route);
  }
  assert.equal(routeHash({ page: "Acknowledgments" }), "#/acknowledgments");
  assert.equal(parseRouteHash("#/documents/extractions")?.uploadId, undefined);
  assert.equal(parseRouteHash("#/acknowledgments/%E0%A4%A"), null);
});

test("T663: an event report has its own address and sits under its home", () => {
  const route = { page: "Event report", reportId: "ger 1/a" };
  assert.equal(routeHash(route), "#/event-reports/ger%201%2Fa");
  assert.deepEqual(parseRouteHash(routeHash(route)), route);
  // T789: without an id it is the phone's Event Reports list, not a report.
  assert.deepEqual(parseRouteHash("#/event-reports"), { page: "Overview", shellView: "eventreports" });
  const base = { page: "Event report", groupOf: () => "Workspace", isCategory: false, personName: null, chartFrom: { page: "Scheduling", siteId: null } };
  assert.deepEqual(breadcrumbTrail({ ...base, siteName: () => "Maple House", detailSiteId: "s1" }), [
    { label: "Sites & programs", page: "Sites & programs" },
    { label: "Maple House", page: "Site detail", siteId: "s1" },
    { label: "Event report (GER)" },
  ]);
  // A home the reader cannot open is not offered as a link.
  assert.deepEqual(
    breadcrumbTrail({ ...base, siteName: () => null, detailSiteId: null }).map((c) => c.label),
    ["Sites & programs", "Event report (GER)"],
  );
});

test("T803: one staff member's assignments have an address on the Staff page", () => {
  assert.equal(routeHash({ page: "Staff", staffId: "s-1" }), "#/staff/s-1/assignments");
  assert.deepEqual(parseRouteHash("#/staff/s-1/assignments"), { page: "Staff", staffId: "s-1" });
  assert.equal(initialPageForHash("#/staff/s-1/assignments"), "Staff");
  assert.equal(routeHash({ page: "Staff" }), "#/staff");
});
