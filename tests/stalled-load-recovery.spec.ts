import type { AddressInfo } from "node:net";
import { createServer, type ViteDevServer } from "vite";
// Real clock until a test installs its own: the session's expiry is real time.
import { test, expect, type Page } from "@playwright/test";

/**
 * F-621-1: a My Hub reload stopped on "Still loading", "Try again" did
 * nothing, and only signing out and back in got through.
 *
 * The shared e2e build is the in-browser demo store, whose load cannot hang.
 * As in document-request-link.spec.ts, this file serves the same source with a
 * stand-in Supabase address, and leaves one start-up call unanswered.
 */
test.setTimeout(150_000);

const BACKEND = "https://stalled-backend.invalid";
const USER = { id: "u1", email: "person@example.test", aud: "authenticated", role: "authenticated" };
const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

let server: ViteDevServer;
let origin: string;

test.beforeAll(async () => {
  process.env.VITE_SUPABASE_URL = BACKEND;
  process.env.VITE_SUPABASE_ANON_KEY = "stand-in-key";
  server = await createServer({
    // Its own cache: two dev servers must not rewrite one.
    cacheDir: "node_modules/.vite-stalled-load",
    server: { host: "127.0.0.1", port: 0, hmr: false },
    logLevel: "error",
  });
  await server.listen();
  origin = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
});
test.afterAll(async () => { await server?.close(); });

function storedSession(expiresAt: number) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return {
    access_token: `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: USER.id, exp: expiresAt })}.c2ln`,
    refresh_token: "refresh", token_type: "bearer", expires_in: 3600, expires_at: expiresAt, user: USER,
  };
}

/** A signed-in program manager with two homes and none picked. `hang` is never answered the first time. */
async function backend(page: Page, hang: string) {
  let hung = false;
  await page.route(`${BACKEND}/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (path === hang && !hung) { hung = true; return; }
    const json = (body: unknown) => route.fulfill({ headers, json: body });
    if (path === "/auth/v1/user") return json(USER);
    if (path === "/auth/v1/token") return json(storedSession(Math.floor(Date.now() / 1000) + 3600));
    if (path.endsWith("/rpc/password_session_active")) return json(true);
    if (path.endsWith("/rpc/login_context")) {
      return json({
        profile: { id: USER.id, full_name: "Test Person", email: USER.email, username: "test.person" },
        membership: { agency_id: "a1", role: "program_manager", role_key: "program_manager" },
        agency: { id: "a1", name: "Test Agency", agency_code: "TEST-MO", status: "active" },
      });
    }
    if (path.endsWith("/rpc/agency_scorecard")) return json({ score: 100, total: 0, done: 0, overdue: 0, dueSoon: 0, review: 0 });
    if (path.endsWith("/rest/v1/sites")) return json(["Oak", "Elm"].map((name) => ({ id: name, agency_id: "a1", name })));
    return json((request.headers().accept ?? "").includes("vnd.pgrst.object") ? null : []);
  });
}

for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  // Two ways to get stuck: the sign-in client never starts, or only the first load hangs.
  for (const { call, hang, expiresIn } of [
    { call: "the session refresh", hang: "/auth/v1/token", expiresIn: -60 },
    { call: "the sign-in check", hang: "/auth/v1/user", expiresIn: 3600 },
  ]) {
    test(`${size.width}px: My Hub opens from "Try again" after ${call} never answered`, async ({ page }) => {
      await page.setViewportSize(size);
      await backend(page, hang);
      const stored = JSON.stringify(storedSession(Math.floor(Date.now() / 1000) + expiresIn));
      await page.addInitScript((value) => {
        // Once: a reload keeps whatever session the app has by then.
        if (!localStorage.getItem("seeded")) {
          localStorage.setItem("seeded", "1");
          localStorage.setItem("sb-stalled-backend-auth-token", value);
        }
      }, stored);
      await page.clock.install();
      const phone = size.width < 600;
      const address = phone ? "/#/my-hub" : "/#/hub";
      await page.goto(origin + address);
      await expect(page.getByText("Loading workspace…")).toBeVisible({ timeout: 90_000 });
      await page.clock.runFor(31_000);
      await expect(page.getByRole("heading", { name: "Still loading" })).toBeVisible();

      await page.getByRole("button", { name: "Try again" }).click();
      if (phone) {
        await expect(page.locator(".msh-subheader strong")).toHaveText("My Hub", { timeout: 20_000 });
        await expect(page.locator(".msh-main").getByText(/^Your employee hub at/)).toBeVisible();
      } else {
        await expect(page.getByRole("heading", { name: "Employee Hub", level: 1 })).toBeVisible({ timeout: 20_000 });
      }
      await expect(page).toHaveURL(origin + address);
      await expect(page.getByRole("heading", { name: "Still loading" })).toHaveCount(0);
    });
  }
}
