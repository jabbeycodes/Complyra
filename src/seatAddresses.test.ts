/**
 * Each QA seat signs in at its own address, so a browser's saved login and
 * signed-in session for one seat cannot replace another's. See
 * docs/qa-seat-addresses.md.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { ROLE_TEMPLATES } from "./data/permissions";

const { config, error } = ts.parseConfigFileTextToJson(
  "wrangler.jsonc",
  readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"),
);
const routes: { pattern: string; custom_domain?: boolean }[] = config?.routes ?? [];
const seatHost = (role: string) => `qa-${role.replaceAll("_", "-")}.complyrer.com`;

test("every role has its own test address, and nothing else is published", () => {
  assert.equal(error, undefined);
  assert.deepEqual(
    routes.map((route) => route.pattern).sort(),
    ["secure.complyrer.com", ...ROLE_TEMPLATES.map((role) => seatHost(role.key))].sort(),
  );
});

test("every address is an exact custom domain, so Cloudflare makes its DNS record and certificate", () => {
  for (const route of routes) {
    assert.equal(route.custom_domain, true, route.pattern);
    assert.match(route.pattern, /^[a-z-]+\.complyrer\.com$/);
  }
});
