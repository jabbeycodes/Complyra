/**
 * Worker for the app host (secure.complyrer.com).
 *
 * Static assets come from ./dist with single-page-application fallback,
 * served before this script runs (see wrangler.jsonc). The script only sees
 * requests no asset matched. There is no server API on this host: data, auth,
 * storage and edge functions are Supabase, and the demo form opens a mail
 * draft, so /api/* is a JSON 404.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return new Response(JSON.stringify({ error: "not_found" }), {
        status: 404,
        headers: { "content-type": "application/json" },
      });
    }

    // Pretty URLs for the static legal pages and the copied marketing page.
    const REWRITES = {
      "/site": "/site.html",
      "/privacy": "/privacy.html",
      "/terms": "/terms.html",
      "/security": "/security.html",
    };
    const target = REWRITES[url.pathname];
    if (target) {
      url.pathname = target;
      return env.ASSETS.fetch(new Request(url.toString(), request));
    }

    return env.ASSETS.fetch(request);
  },
};
