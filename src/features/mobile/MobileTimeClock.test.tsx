import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import MobileTimeClock from "./MobileTimeClock";
import type { HrStore } from "../../data/hrStore";
import type { SessionUser } from "../../data/types";

const store = { listPunches: async () => [] } as unknown as HrStore;
const session = { userId: "u1", agencyId: "a1", roleKey: "dsp", siteId: "h1" } as SessionUser;

describe("MobileTimeClock house phone clock", () => {
  it("shows the house kiosk message and no button when the home has it off", () => {
    const html = renderToStaticMarkup(
      <MobileTimeClock store={store} session={session} onBack={() => {}} initialGrant="house_off" />,
    );
    assert.ok(html.includes("Phone clock-in is turned off for your home. Use the house kiosk."));
    assert.ok(!html.includes("msh-button block"), "no clock button");
  });

  it("keeps the clock button when phone clock-in is allowed", () => {
    const html = renderToStaticMarkup(
      <MobileTimeClock store={store} session={session} onBack={() => {}} initialGrant="allowed" />,
    );
    assert.ok(html.includes("msh-button block"));
    assert.ok(!html.includes("Phone clock-in is turned off"));
  });
});
