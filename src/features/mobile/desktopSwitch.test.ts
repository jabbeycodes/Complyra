/**
 * desktopSwitch.test.ts — simulation batch 28: switching from phone
 * view to Desktop view must preserve the current page and house
 * scope instead of landing on whatever the desktop hash last held.
 *
 * Run: node --import tsx --test src/features/mobile/desktopSwitch.test.ts
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { desktopTargetFor, opensPageFromPhone, restoredShellView, scheduleAddress, shellOwnsRoute, staysOpenInMobileView } from "./desktopSwitch";

const allPages = () => true;
const noPages = () => false;

test("site-scoped screens land on the same house's Site detail", () => {
  for (const view of ["home", "mar", "people", "health", "tasks", "quicklog", "housecard", "isp", "notifications"]) {
    assert.deepEqual(
      desktopTargetFor({ view, siteId: "maple", canPage: allPages }),
      { page: "Site detail", siteId: "maple" },
      view,
    );
  }
});

test("without a scoped house, site-scoped screens land on Overview", () => {
  assert.deepEqual(
    desktopTargetFor({ view: "home", siteId: null, canPage: allPages }),
    { page: "Overview", siteId: null },
  );
});

test("screens with a desktop counterpart land on that page", () => {
  assert.deepEqual(
    desktopTargetFor({ view: "messages", siteId: "maple", canPage: allPages }),
    { page: "Messages", siteId: null },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "qa", siteId: "maple", canPage: allPages }),
    { page: "QA Review", siteId: null },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "reports", siteId: "maple", canPage: allPages }),
    { page: "Report Library", siteId: null },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "scheduling", siteId: "maple", canPage: allPages }),
    { page: "Scheduling", siteId: null },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "hub", siteId: "maple", canPage: allPages }),
    { page: "Employee Hub", siteId: null },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "yourshift", siteId: "maple", canPage: allPages }),
    { page: "Employee Hub", siteId: null },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "consents", siteId: "maple", canPage: allPages }),
    { page: "Consents", siteId: null },
  );
});

test("a counterpart the role cannot open falls back to the scoped house", () => {
  assert.deepEqual(
    desktopTargetFor({ view: "scheduling", siteId: "maple", canPage: noPages }),
    { page: "Site detail", siteId: "maple" },
  );
  assert.deepEqual(
    desktopTargetFor({ view: "consents", siteId: null, canPage: noPages }),
    { page: "Overview", siteId: null },
  );
});

test("a link to a page opens that page from the phone, not the home picker", () => {
  const can = (page: string) => page !== "Settings";
  const opens = (routePage: string | null) =>
    opensPageFromPhone({ routePage, landingPage: "Overview", canPage: can });
  assert.equal(opens("Consents"), true);
  assert.equal(opens("Individual chart"), true);
  assert.equal(opens("Site detail"), true);
  // The landing page and the Overview stay in the shell.
  assert.equal(opens("Overview"), false);
  assert.equal(
    opensPageFromPhone({ routePage: "Employee Hub", landingPage: "Employee Hub", canPage: can }),
    false,
  );
  // T653: the phone has its own Scheduling screen for this address.
  assert.equal(opens("Scheduling"), false);
  // A page this person cannot open, or no route at all, stays put.
  assert.equal(opens("Settings"), false);
  assert.equal(opens(null), false);
});

// T592/T618 (PR #520 retest, 2026-12-21): the phone inbox owns the
// conversation addresses, so a message link stays in the shell.
test("a Messages link stays in the phone shell, which owns its address (T592/T618)", () => {
  const can = () => true;
  assert.equal(opensPageFromPhone({ routePage: "Messages", landingPage: "Overview", canPage: can }), false);
  assert.equal(shellOwnsRoute("Messages"), true);
  assert.equal(shellOwnsRoute("Employee Hub"), false);
  assert.equal(shellOwnsRoute(null), false);
});

// T171 shell leg (partner retest, 2026-12-11): a reload on the shell's
// My Hub came back to Home; the screen is in the reloaded entry's state.
test("a reload comes back to the shell screen kept in history state (T171)", () => {
  assert.equal(restoredShellView({ mobileView: "hub" }), "hub");
  assert.equal(restoredShellView({ mobileView: "home" }), "home");
  assert.equal(restoredShellView({ mobileView: "tasks" }), "tasks");
  // No state (a link, a desktop page's entry): the caller's Home.
  assert.equal(restoredShellView(null), null);
  assert.equal(restoredShellView(undefined), null);
  assert.equal(restoredShellView({}), null);
  // Screens that need a person picked in memory fall back to Home.
  assert.equal(restoredShellView({ mobileView: "careplans" }), null);
  assert.equal(restoredShellView({ mobileView: "spending" }), null);
  assert.equal(restoredShellView({ mobileView: "yourshift" }), null);
  // Junk is ignored.
  assert.equal(restoredShellView({ mobileView: "nowhere" }), null);
  assert.equal(restoredShellView({ mobileView: 3 }), null);
  assert.equal(restoredShellView("hub"), null);
});

test("the phone schedule carries its own address and gives it back on leaving (T653)", () => {
  const address = (view: string, currentHash: string, previousView: string | null = null) =>
    scheduleAddress({ view, previousView, currentHash, scheduleHash: "#/scheduling", landingHash: "#/overview" });
  assert.equal(address("scheduling", "#/overview", "home"), "#/scheduling");
  assert.equal(address("scheduling", "#/scheduling"), null);
  assert.equal(address("home", "#/scheduling", "scheduling"), "#/overview");
  // Any other screen's address is left alone.
  assert.equal(address("home", "#/overview", "scheduling"), null);
  assert.equal(address("messages", "#/messages/abc", "scheduling"), null);
  // A schedule link just followed, not opened yet: Home must not take it.
  assert.equal(address("home", "#/scheduling"), null);
  assert.equal(address("home", "#/scheduling", "sites"), null);
});

test("F-541-1: Mobile view keeps the PCSP pages open, and only pages the phone has no screen for", () => {
  for (const page of ["Extraction review", "Acknowledgments", "Documents", "Document upload"]) {
    assert.equal(staysOpenInMobileView(page), true, page);
  }
  for (const page of ["Overview", "Scheduling", "Messages"]) assert.equal(staysOpenInMobileView(page), false, page);
});
