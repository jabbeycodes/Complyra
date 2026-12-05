import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HousePhoneClockList } from "./HousePhoneClockSettings";

describe("Settings → Homes phone clock switches", () => {
  const houses = [
    { siteId: "h1", name: "Maple House", enabled: true, canChange: true },
    { siteId: "h2", name: "Oak House", enabled: false, canChange: false },
  ];

  it("lists each home with its switch, locked where the person cannot change it", () => {
    const html = renderToStaticMarkup(
      <HousePhoneClockList houses={houses} busyId={null} onToggle={() => {}} />,
    );
    assert.ok(html.includes("Clock in and out from the phone"));
    assert.ok(html.includes("Maple House") && html.includes("Oak House"));
    const [, maple, oak] = html.split("<li>");
    assert.match(maple, /checked=""/);
    assert.doesNotMatch(maple, /disabled=""/);
    assert.doesNotMatch(oak, /checked=""/);
    assert.match(oak, /disabled=""/);
    assert.ok(oak.includes("Off: staff use the house kiosk"));
  });

  it("says so when there are no homes to show", () => {
    const html = renderToStaticMarkup(
      <HousePhoneClockList houses={[]} busyId={null} onToggle={() => {}} />,
    );
    assert.ok(html.includes("No homes yet"));
  });
});
