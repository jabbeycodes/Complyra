/** T622: the bell and its last count stay up while the phone loads. */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import MobileLoading from "./MobileLoading";

before(() => {
  const dom = new JSDOM("", { url: "https://app.test/#/overview" });
  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
});
const render = (unread: number) => renderToStaticMarkup(<MobileLoading agencyName="Example Agency" unread={unread} />);

test("T622: the exact count is spoken, the badge stops at 99+", () => {
  const html = render(161);
  assert.match(html, /aria-label="Notifications, 161 unread"/);
  assert.match(html, />99\+</);
  assert.match(html, /href="#\/notifications"/);
  assert.match(html, /Loading workspace…/);
});

test("T622: no remembered count shows a plain bell, never a zero", () => {
  const html = render(0);
  assert.match(html, /aria-label="Notifications"/);
  assert.doesNotMatch(html, /msh-bell-badge/);
});

test("T622: once the bell is tapped the page says what it is opening", () => {
  window.location.hash = "#/notifications";
  assert.match(render(3), /Opening your notifications…/);
});
