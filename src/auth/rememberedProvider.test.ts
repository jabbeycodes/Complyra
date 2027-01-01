/** T661: after sign-out the form offers the agency this device last used. */
import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { rememberedProviderCode, rememberProviderCode } from "./rememberedProvider";

before(() => {
  const dom = new JSDOM("", { url: "https://app.test/" });
  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
});
afterEach(() => window.localStorage.clear());

test("T661: nothing used yet leaves the field empty", () => {
  assert.equal(rememberedProviderCode(), "");
});
test("T661: the last agency signed in to comes back, and only its code is kept", () => {
  rememberProviderCode("ACME-MO");
  rememberProviderCode("SECOND-IL");
  assert.equal(rememberedProviderCode(), "SECOND-IL");
  assert.equal(window.localStorage.length, 1);
});
test("T661: a blank code never overwrites a real one", () => {
  rememberProviderCode("ACME-MO");
  rememberProviderCode("  ");
  assert.equal(rememberedProviderCode(), "ACME-MO");
});
