/**
 * T658: every phone screen that stands on its own has an address, so a
 * link, a reload and Back/Forward all name the screen being looked at.
 *
 * Run: node --import tsx --test src/features/mobile/phoneRoutes.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { initialPageForHash, PAGE_SLUGS, parseRouteHash, PHONE_VIEW_SLUGS, routeHash } from "../../navigation/routes";
import { shellEntryHash } from "./messageRoute";
import { opensPageFromPhone, restoredShellView } from "./desktopSwitch";
import { desktopRouteForPhoneView, homeAskFor, phoneParentOf, phoneViewAllowed, phoneViewOffered } from "./phoneRoutes";

test("T658: each phone screen's address round-trips and never shadows a desktop page", () => {
  const pageSlugs = new Set(Object.values(PAGE_SLUGS));
  for (const [view, slug] of Object.entries(PHONE_VIEW_SLUGS)) {
    assert.equal(pageSlugs.has(slug), false, `${slug} is not a desktop page`);
    const hash = routeHash({ page: "Overview", shellView: view });
    assert.equal(hash, `#/${slug}`);
    assert.equal(parseRouteHash(hash)?.shellView, view);
  }
  assert.equal(PHONE_VIEW_SLUGS.mar, "medications");
  assert.equal(PHONE_VIEW_SLUGS.timeclock, "time-clock");
  assert.equal(PHONE_VIEW_SLUGS.notifications, "notifications");
  assert.equal(parseRouteHash("#/overview")?.shellView, undefined);
  assert.equal(parseRouteHash("#/hub")?.shellView, undefined, "#/hub is still the full Employee Hub");
});

test("T658: a phone address starts on the landing page and stays in the shell", () => {
  assert.equal(initialPageForHash("#/health"), "Overview");
  assert.equal(
    opensPageFromPhone({ routePage: parseRouteHash("#/health")!.page, landingPage: "Individuals", canPage: () => true }),
    false,
  );
});

test("T658: opening a screen writes its address; Home gives the address back", () => {
  const at = (view: string, currentHash: string) =>
    shellEntryHash({ view, threadId: null, currentHash, homeHash: "#/overview" });
  assert.equal(at("health", "#/overview"), "#/health");
  assert.equal(at("mar", "#/health"), "#/medications");
  assert.equal(at("tasks", "#/messages/t-1"), "#/tasks");
  assert.equal(at("home", "#/health"), "#/overview");
  assert.equal(at("reports", "#/health"), "#/overview", "a screen with no address of its own");
  assert.equal(at("home", "#/requirements"), undefined, "standing over a desktop page: untouched");
});

test("T658: the time clock comes back after a reload like any other screen", () => {
  assert.equal(restoredShellView({ mobileView: "timeclock" }), "timeclock");
});

test("T658: Medications goes back to Health, the time clock to My Hub, the rest to Home", () => {
  assert.equal(phoneParentOf("mar"), "health");
  assert.equal(phoneParentOf("timeclock"), "hub");
  assert.equal(phoneParentOf("health"), "home");
});

test("T658: a link opens only what the person's own tiles offer", () => {
  const dsp = { tiles: ["health", "myHub", "timeClock", "individuals"], canSeeMeds: true };
  assert.equal(phoneViewAllowed("health", dsp), true);
  assert.equal(phoneViewAllowed("mar", dsp), true);
  assert.equal(phoneViewAllowed("housecard", dsp), false);
  assert.equal(phoneViewAllowed("mar", { ...dsp, canSeeMeds: false }), false);
  assert.equal(phoneViewAllowed("mar", { tiles: [], canSeeMeds: true }), false);
  assert.equal(phoneViewAllowed("tasks", { tiles: [], canSeeMeds: false }), true);
  assert.equal(phoneViewAllowed("notifications", { tiles: [], canSeeMeds: false }), true);
  assert.equal(phoneViewAllowed("nowhere", dsp), false);
});

test("each house-scoped screen asks for its home in its own words; the others need none", () => {
  const scoped = ["health", "mar", "isp", "quicklog", "eventreports", "housecard", "people", "qa"];
  const asks = scoped.map(homeAskFor);
  for (const ask of asks) assert.match(ask ?? "", /^Pick a home to /);
  assert.equal(new Set(asks).size, scoped.length);
  for (const view of ["tasks", "notifications", "timeclock", "hub", "home", "sites", "messages", "scheduling", "reports"]) {
    assert.equal(homeAskFor(view), null, view);
  }
  // Every screen with an address is one or the other on purpose.
  const free = new Set(["tasks", "notifications", "timeclock", "hub"]);
  for (const view of Object.keys(PHONE_VIEW_SLUGS)) assert.equal(homeAskFor(view) === null, free.has(view), view);
});

test("QA Review has no address of its own, and is offered only with its tile", () => {
  const qa = { tiles: ["qaReview"], canSeeMeds: false };
  assert.equal(phoneViewOffered("qa", qa), true);
  assert.equal(phoneViewOffered("qa", { tiles: ["health"], canSeeMeds: true }), false);
  assert.equal(phoneViewAllowed("qa", qa), false);
});

test("T658: the same link on a computer opens the matching desktop page", () => {
  const all = { canPage: () => true, landingPage: "Overview" };
  assert.deepEqual(desktopRouteForPhoneView("timeclock", all), { page: "Employee Hub", hubTab: "timeclock" });
  assert.deepEqual(desktopRouteForPhoneView("hub", all), { page: "Employee Hub" });
  assert.deepEqual(desktopRouteForPhoneView("mar", all), { page: "Individuals" });
  assert.deepEqual(desktopRouteForPhoneView("notifications", all), { page: "Overview" });
  assert.deepEqual(
    desktopRouteForPhoneView("housecard", { canPage: (page) => page !== "Sites & programs", landingPage: "Individuals" }),
    { page: "Individuals" },
  );
});

test("T789: Event Reports has its own phone address, beside one report's address", () => {
  assert.equal(parseRouteHash("#/event-reports")?.shellView, "eventreports");
  assert.deepEqual(parseRouteHash("#/event-reports/r-1"), { page: "Event report", reportId: "r-1" });
  assert.equal(phoneViewAllowed("eventreports", { tiles: ["eventReports"], canSeeMeds: false }), true);
  assert.equal(phoneViewAllowed("eventreports", { tiles: ["quickLog"], canSeeMeds: true }), false);
  assert.equal(restoredShellView({ mobileView: "eventreports" }), "eventreports");
  // On a computer the reports are a tab of each home.
  assert.deepEqual(desktopRouteForPhoneView("eventreports", { canPage: () => true, landingPage: "Overview" }), {
    page: "Sites & programs",
  });
});
