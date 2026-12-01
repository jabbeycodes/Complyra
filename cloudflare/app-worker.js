/**
 * Worker for the app host (secure.complyrer.com).
 *
 * Static assets come from ./dist with single-page-application fallback,
 * served before this script runs (see wrangler.jsonc). The script only sees
 * requests no asset matched. There is no server API on this host: data, auth,
 * storage and edge functions are Supabase, and the demo form opens a mail
 * draft, so /api/* is a JSON 404.
 *
 * Responses built here get security headers from withSecurityHeaders();
 * static files get theirs from dist/_headers (audit S4).
 */
import { MARKETING_CSP, appCsp, withSecurityHeaders } from "./securityHeaders.js";

/** Nothing on this host should ever render an /api response. */
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      return withSecurityHeaders(
        new Response(JSON.stringify({ error: "not_found" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        }),
        API_CSP,
      );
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
      const page = await env.ASSETS.fetch(new Request(url.toString(), request));
      return withSecurityHeaders(page, MARKETING_CSP);
    }

    // No file matched: the SPA fallback (index.html) comes back through this
    // Worker, so _headers may not reach it. SUPABASE_URL is a wrangler var.
    const fallback = await env.ASSETS.fetch(request);
    return withSecurityHeaders(fallback, appCsp(env.SUPABASE_URL));
  },
};
