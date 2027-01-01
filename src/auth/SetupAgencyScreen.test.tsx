import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import { AgencyCreatedView } from "./SetupAgencyScreen";
import LoginSetupEntry from "./LoginSetupEntry";
import { authModeFromHash } from "./authEntryRoute";

const SENTINEL = "Sentinel!Pass42";

describe("AgencyCreatedView (signup confirmation)", () => {
  for (const status of ["active", "pending"] as const) {
    it(`never renders the chosen password in plain text (status: ${status})`, () => {
      const html = renderToStaticMarkup(
        <AgencyCreatedView
          created={{
            agencyCode: "NORTHSTAR-MO",
            username: "sim.admin",
            fullName: "Sim Admin",
            status,
            tempPassword: SENTINEL,
          }}
          onContinue={() => {}}
        />,
      );
      assert.ok(!html.includes(SENTINEL), "password must not be echoed");
      // Provider code and username are not secrets and stay visible.
      assert.ok(html.includes("NORTHSTAR-MO"));
      assert.ok(html.includes("sim.admin"));
      assert.ok(html.includes("<dt>Password</dt>"));
      assert.ok(html.includes("Show"), "one-time reveal is offered instead");
    });
  }
});

describe("Sign-in screen entry to agency setup (T313)", () => {
  it("renders a real link to the setup route with plain wording", () => {
    const html = renderToStaticMarkup(<LoginSetupEntry />);
    assert.ok(html.includes("New to ComplyRer?"));
    const link = html.match(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/);
    assert.ok(link, "the entry is an <a href>, not a button");
    assert.equal(link[1], "#/setup");
    assert.equal(authModeFromHash(link[1]), "setup");
    assert.match(link[2], /Set up your agency/);
    assert.match(link[0], /class="button full login-outline"/, "full-width house pill (48px tap target)");
  });

  it("is shown on the sign-in screen itself, not only reachable by typed address", () => {
    const source = readFileSync(new URL("./LoginScreen.tsx", import.meta.url), "utf8");
    assert.match(source, /import LoginSetupEntry from "\.\/LoginSetupEntry"/);
    assert.match(source, /\{!recovering && <LoginSetupEntry \/>\}/);
  });
});
