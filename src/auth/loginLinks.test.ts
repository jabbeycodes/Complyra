import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { BOOK_A_DEMO_URL, LOGIN_SETUP_ENTRY, loginFooterLinks } from "./loginLinks";
import { SETUP_HASH, authModeFromHash } from "./authEntryRoute";

const g = globalThis as { Capacitor?: unknown; window?: unknown };
afterEach(() => {
  delete g.Capacitor;
  delete g.window;
});

test("Book a demo goes to the marketing site's contact form, not the dead /site address", () => {
  assert.equal(BOOK_A_DEMO_URL, "https://complyrer.com/#contact");
  g.window = { location: { origin: "https://secure.complyrer.com" } };
  const demo = loginFooterLinks().find((link) => link.label === "Book a demo");
  assert.equal(demo?.href, "https://complyrer.com/#contact");
  assert.ok(!loginFooterLinks().some((link) => link.href.includes("/site")));
});

test("website sign-in: the legal pages stay on the address the site was opened on", () => {
  g.window = { location: { origin: "https://secure.complyrer.com" } };
  assert.deepEqual(loginFooterLinks(), [
    { label: "Privacy", href: "https://secure.complyrer.com/privacy" },
    { label: "Terms", href: "https://secure.complyrer.com/terms" },
    { label: "Security", href: "https://secure.complyrer.com/security" },
    { label: "Book a demo", href: "https://complyrer.com/#contact" },
  ]);
});

test("phone app sign-in: every footer link is an absolute public address, never the local bundle", () => {
  g.Capacitor = { isNativePlatform: () => true };
  g.window = { location: { origin: "capacitor://localhost" } };
  for (const { href } of loginFooterLinks()) {
    assert.match(href, /^https:\/\/(secure\.)?complyrer\.com\//);
  }
  assert.equal(loginFooterLinks()[0].href, "https://secure.complyrer.com/privacy");
});

test("the agency setup form has its own address; everything else is sign-in", () => {
  assert.equal(SETUP_HASH, "#/setup");
  assert.equal(authModeFromHash("#/setup"), "setup");
  assert.equal(authModeFromHash("#/setup/"), "setup");
  assert.equal(authModeFromHash(""), "signin");
  assert.equal(authModeFromHash("#/overview"), "signin");
  assert.equal(authModeFromHash("#/setup-extra"), "signin");
});

test("T313: the sign-in screen's setup entry is plainly worded and opens the setup form", () => {
  assert.equal(LOGIN_SETUP_ENTRY.prompt, "New to ComplyRer?");
  assert.equal(LOGIN_SETUP_ENTRY.label, "Set up your agency");
  assert.equal(LOGIN_SETUP_ENTRY.href, SETUP_HASH);
  assert.equal(authModeFromHash(LOGIN_SETUP_ENTRY.href), "setup");
});
