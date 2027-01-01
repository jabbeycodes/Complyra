/**
 * T818: every bell says what it knows. Before the first read lands, or when it
 * fails, the count is unknown; "no unread notifications" is only ever said
 * from a read that answered.
 */
import { before, test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import NotificationBell from "./NotificationBell";
import MobileLoading from "../mobile/MobileLoading";
import { unreadLine } from "../mobile/notices";

before(() => {
  const dom = new JSDOM("", { url: "https://app.test/#/overview" });
  Object.defineProperty(globalThis, "window", { value: dom.window, configurable: true });
});
const bell = (unread: number, unreadState: "loading" | "failed" | "ready") =>
  renderToStaticMarkup(<NotificationBell unread={unread} unreadState={unreadState} onOpen={() => {}} />);

test("desktop bell: loading and failed are not zero", () => {
  assert.match(bell(0, "loading"), /aria-label="Notifications, checking for unread"/);
  assert.match(bell(0, "loading"), /notif-badge is-unknown[^>]*>…</);
  assert.match(bell(0, "failed"), /aria-label="Notifications, unread count could not be loaded"/);
  assert.match(bell(0, "failed"), /notif-badge is-unknown[^>]*>\?</);
});

test("desktop bell: a real zero and a real count read as before", () => {
  assert.match(bell(0, "ready"), /aria-label="Notifications, no unread notifications"/);
  assert.doesNotMatch(bell(0, "ready"), /notif-badge/);
  assert.match(bell(254, "ready"), /aria-label="Notifications, 254 unread"/);
  assert.match(bell(254, "ready"), />99\+</);
});

test("phone: the loading header and the notices page say the same", () => {
  const phone = (unreadState: "loading" | "failed") =>
    renderToStaticMarkup(<MobileLoading agencyName="Example Agency" unread={0} unreadState={unreadState} />);
  assert.match(phone("loading"), /aria-label="Notifications, checking for unread"/);
  assert.match(phone("failed"), /aria-label="Notifications, unread count could not be loaded"/);
  assert.equal(unreadLine(0, "loading"), "Checking for unread…");
  assert.equal(unreadLine(0, "failed"), "Unread count could not be loaded");
  assert.equal(unreadLine(0, "ready"), "Nothing unread");
  assert.equal(unreadLine(254, "ready"), "254 unread");
});
