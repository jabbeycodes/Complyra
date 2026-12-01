import { describe, expect, it } from "vitest";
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

describe("dist/_headers", () => {
  const file = renderHeadersFile("https://example.supabase.co");

  it("gives the app its strict CSP", () => {
    expect(cspFor(file, "/")).toBe(appCsp("https://example.supabase.co"));
    expect(cspFor(file, "/assets/index.js")).toBe(appCsp("https://example.supabase.co"));
  });

  // Cloudflare serves /site straight from site.html and matches rules on the
  // request path, so the pretty paths need the marketing CSP too.
  it.each(["/site", "/site.html", "/privacy", "/privacy.html", "/terms", "/terms.html", "/security", "/security.html"])(
    "gives %s the marketing CSP",
    (path) => {
      expect(cspFor(file, path)).toBe(MARKETING_CSP);
    },
  );
});
