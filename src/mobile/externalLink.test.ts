import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { handleExternalLinkClick } from "./externalLink";
import { openExternal } from "./native";

const g = globalThis as { Capacitor?: unknown; window?: unknown };
afterEach(() => {
  delete g.Capacitor;
  delete g.window;
});

function click() {
  const event = { defaultPrevented: false, preventDefault() { event.defaultPrevented = true; } };
  return event;
}

test("website: an external link is left to the browser (new tab), nothing intercepts it", () => {
  const opened: string[] = [];
  const event = click();
  const taken = handleExternalLinkClick(event, "https://complyrer.com/#contact", async (url) => {
    opened.push(url);
  });
  assert.equal(taken, false);
  assert.equal(event.defaultPrevented, false, "the real <a target=_blank> navigation proceeds");
  assert.deepEqual(opened, []);
});

test("phone app: an external link opens in the in-app browser, never by navigating the web view", () => {
  g.Capacitor = { isNativePlatform: () => true };
  const opened: string[] = [];
  const event = click();
  const taken = handleExternalLinkClick(event, "https://secure.complyrer.com/privacy", async (url) => {
    opened.push(url);
  });
  assert.equal(taken, true);
  assert.equal(event.defaultPrevented, true, "the web view must not follow the link (that ejects to Safari)");
  assert.deepEqual(opened, ["https://secure.complyrer.com/privacy"]);
});

test("phone app: a click another handler already took is left alone", () => {
  g.Capacitor = { isNativePlatform: () => true };
  const event = click();
  event.preventDefault();
  assert.equal(handleExternalLinkClick(event, "https://complyrer.com/", async () => {
    throw new Error("must not open");
  }), false);
});

test("a failed in-app browser open does not surface as an unhandled rejection", async () => {
  g.Capacitor = { isNativePlatform: () => true };
  const event = click();
  handleExternalLinkClick(event, "https://complyrer.com/", () => Promise.reject(new Error("plugin missing")));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(event.defaultPrevented, true);
});

test("openExternal's website path opens a new tab with no opener", async () => {
  const calls: unknown[][] = [];
  g.window = { open: (...args: unknown[]) => { calls.push(args); return null; } };
  await openExternal("https://complyrer.com/#contact");
  assert.deepEqual(calls, [["https://complyrer.com/#contact", "_blank", "noopener"]]);
});
