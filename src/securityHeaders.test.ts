import { test } from "node:test";
import assert from "node:assert/strict";
import { MARKETING_CSP, appCsp, renderHeadersFile } from "../cloudflare/securityHeaders.js";

/** The CSP each path in dist/_headers ends up with: later rules detach (!) and replace. */
function cspFor(file: string, path: string): string | undefined {
  let csp: string | undefined;
  let applies = false;
  for (const line of file.split("\n")) {
    if (line.startsWith("/")) {
      const rule = line.trim();
      applies = rule === path || (rule.endsWith("*") && path.startsWith(rule.slice(0, -1)));
    } else if (applies && line.trim() === "! Content-Security-Policy") {
      csp = undefined;
    } else if (applies && line.trim().startsWith("Content-Security-Policy:")) {
      csp = line.trim().slice("Content-Security-Policy:".length).trim();
    }
  }
  return csp;
}

const file = renderHeadersFile("https://example.supabase.co");

test("dist/_headers gives the app its strict CSP", () => {
  assert.equal(cspFor(file, "/"), appCsp("https://example.supabase.co"));
  assert.equal(cspFor(file, "/assets/index.js"), appCsp("https://example.supabase.co"));
});

// Cloudflare serves /site straight from site.html and matches rules on the
// request path, so the pretty paths need the marketing CSP too.
for (const path of ["/site", "/site.html", "/privacy", "/privacy.html", "/terms", "/terms.html", "/security", "/security.html"]) {
  test(`dist/_headers gives ${path} the marketing CSP`, () => {
    assert.equal(cspFor(file, path), MARKETING_CSP);
  });
}

// D71 clock-in reads the phone's location and shift notes can be dictated.
// "=()" blocks both for our own pages, which reads to staff as "denied".
test("our own pages may ask for location and the microphone; nothing else is opened", () => {
  const policy = /^\s+Permissions-Policy: (.*)$/m.exec(file)?.[1].split(", ") ?? [];
  assert.deepEqual(policy, ["camera=()", "microphone=(self)", "geolocation=(self)", "payment=()", "usb=()"]);
});
