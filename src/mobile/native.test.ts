import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { isNativeApp, nativePlatform, publicAppOrigin, showsDemoAccess } from "./native";

const g = globalThis as { Capacitor?: unknown; window?: unknown };
afterEach(() => {
  delete g.Capacitor;
  delete g.window;
});

test("the website is not treated as a native store app", () => {
  assert.equal(isNativeApp(), false);
  assert.equal(nativePlatform(), "web");
});

test("the printed demo credentials are shown on the website only", () => {
  assert.equal(showsDemoAccess(false), true);
  assert.equal(showsDemoAccess(true), false);
});

test("links shared from the website keep the address it was opened on", () => {
  g.window = { location: { origin: "https://example.test" } };
  assert.equal(publicAppOrigin(), "https://example.test");
});

test("links shared from the phone app use the public site, not the app shell", () => {
  g.Capacitor = { isNativePlatform: () => true };
  g.window = { location: { origin: "https://localhost" } };
  assert.equal(publicAppOrigin(), "https://secure.complyrer.com");
});
