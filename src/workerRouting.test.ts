import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import worker from "../cloudflare/app-worker.js";
import { MARKETING_FILES } from "../cloudflare/securityHeaders.js";

// Comments in wrangler.jsonc sit on their own lines.
const config = JSON.parse(readFileSync("wrangler.jsonc", "utf8").replace(/^\s*\/\/.*$/gm, ""));
const patterns: string[] = config.assets.run_worker_first ?? [];

/** Cloudflare's rule for these patterns: exact, or a trailing * for any rest. */
const workerFirst = (path: string) =>
  patterns.some((p) => (p.endsWith("*") ? path.startsWith(p.slice(0, -1)) : p === path));

/** Static assets as Cloudflare serves them: /page.html redirects to /page. */
const ASSETS = {
  async fetch(request: Request) {
    const { pathname } = new URL(request.url);
    if (pathname.endsWith(".html")) {
      return new Response(null, { status: 307, headers: { location: pathname.slice(0, -".html".length) } });
    }
    return new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
  },
};

const ask = (path: string) =>
  worker.fetch(new Request(`https://secure.complyrer.com${path}`), { ASSETS, SUPABASE_URL: "https://example.supabase.co" });

// Without this, opening an /api address in a browser gets the app's page with
// a 200, because Cloudflare answers page loads from the static files.
for (const path of ["/api", "/api/anything"]) {
  test(`${path} reaches the Worker first and is a JSON 404`, async () => {
    assert.equal(workerFirst(path), true);
    const response = await ask(path);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "not_found" });
  });
}

// Worker-first here would loop: the Worker asks for /privacy.html, and
// Cloudflare answers that with a redirect back to /privacy.
test("no path the Worker answers first redirects back to itself", async () => {
  for (const path of MARKETING_FILES.filter(workerFirst)) {
    const response = await ask(path);
    assert.notEqual(response.headers.get("location"), path, `${path} redirects to itself`);
  }
});

test("app pages and static files are not sent through the Worker first", () => {
  for (const path of ["/", "/index.html", "/assets/index.js", "/apiary"]) assert.equal(workerFirst(path), false, path);
});
