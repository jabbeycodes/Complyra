import { test } from "node:test";
import assert from "node:assert/strict";
import { isNativeApp, nativePlatform, publicSiteUrl, showsDemoAccess } from "./native";

test("the website is not treated as a native store app", () => {
  assert.equal(isNativeApp(), false);
  assert.equal(nativePlatform(), "web");
});

test("legal links stay relative on the website and become absolute in the store app", () => {
  assert.equal(publicSiteUrl("/privacy", false), "/privacy");
  assert.equal(publicSiteUrl("/privacy", true), "https://complyrer.com/privacy");
  assert.equal(publicSiteUrl("terms", true), "https://complyrer.com/terms");
});

test("the demo login is shown on the website only", () => {
  assert.equal(showsDemoAccess(false), true);
  assert.equal(showsDemoAccess(true), false);
});
