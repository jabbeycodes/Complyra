import type { AddressInfo } from "node:net";
import { createServer, type ViteDevServer } from "vite";
import { test, expect, type Page } from "./fixtures";

/**
 * T569: what the person on the other end of a document request link sees.
 *
 * The shared e2e build runs in demo mode, where the public page can only say
 * it is unavailable, so the flow had no browser coverage. This file serves the
 * same source with a stand-in Supabase address and answers the one RPC the page
 * calls (candidate_intake_public) with the rules the database enforces: a
 * token opens one request, and closes when it is used. The database half of
 * those rules is pinned in supabase/tests/document_request_links.sql.
 */
test.setTimeout(120_000);

const BACKEND = "https://intake-backend.invalid";
const TOKEN = "1a9f".repeat(16);
const REPLACED = "0b7c".repeat(16); // an earlier link for the same request
const PDF = { name: "card.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n") };

let server: ViteDevServer;
let origin: string;

test.beforeAll(async () => {
  process.env.VITE_SUPABASE_URL = BACKEND;
  process.env.VITE_SUPABASE_ANON_KEY = "stand-in-key";
  server = await createServer({ server: { host: "127.0.0.1", port: 0, hmr: false }, logLevel: "error" });
  await server.listen();
  origin = `http://127.0.0.1:${(server.httpServer!.address() as AddressInfo).port}`;
});
test.afterAll(async () => { await server?.close(); });

type Sent = Record<string, string>;

/** The backend: one live I-9 request. Returns what was sent, and every address called. */
async function serveRequest(page: Page, state: { live: boolean }) {
  const sent: Sent[] = [];
  const called = new Set<string>();
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route(`${BACKEND}/**`, async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    called.add(new URL(request.url()).pathname);
    if (!request.url().endsWith("/rpc/candidate_intake_public")) return route.fulfill({ status: 404, headers, json: null });
    const body = request.postDataJSON() as { p_token: string; p_answers?: Sent };
    if (body.p_token !== TOKEN || !state.live) return route.fulfill({ headers, json: null });
    if (!body.p_answers) {
      return route.fulfill({ headers, json: {
        agency: "Test Agency", followUp: true, consentText: null,
        fields: { i9_documents: "required", drivers_license: "optional" },
      } });
    }
    sent.push(body.p_answers);
    state.live = false;
    return route.fulfill({ headers, json: { submitted: true } });
  });
  return { sent, called };
}

const incomplete = (page: Page) => page.getByText("This link is not complete.");
const closed = (page: Page) => page.getByText("This link has expired, was revoked, or has already been used.");

/** Follow another intake link in the same tab (one app load for the whole file). */
const follow = (page: Page, token: string) =>
  page.evaluate((hash) => { window.location.hash = hash; }, `#/candidate-intake/${token}`);

test("the I-9 link takes the person's own choice of documents, once", async ({ page }) => {
  const { sent, called } = await serveRequest(page, { live: true });
  const form = page.locator("form");

  // A replaced, revoked or expired link says so and shows no form.
  await page.goto(`${origin}/#/candidate-intake/${REPLACED}`);
  await expect(closed(page)).toBeVisible({ timeout: 90_000 });
  await expect(form).toHaveCount(0);

  // The live link: only what was asked for, no application questions, no staff sign-in.
  await follow(page, TOKEN);
  await expect(page.getByRole("heading", { name: "Send documents to Test Agency" })).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Sign in" })).toHaveCount(0);

  // The person picks which documents; the slots follow the choice.
  await page.getByRole("radio", { name: "One List A document" }).check();
  await expect(page.getByLabel("List A document", { exact: true })).toBeVisible();
  await page.getByRole("radio", { name: /One List B document and one List C document/ }).check();
  await expect(page.getByLabel("List A document", { exact: true })).toHaveCount(0);
  await page.getByLabel("List B document (photo identity)").setInputFiles(PDF);
  await page.getByLabel("List C document").last().setInputFiles(PDF);

  // It fits a phone as well as a computer, with a full-size button.
  const submit = page.getByRole("button", { name: "Submit documents" });
  for (const [label, width] of [["desktop", 1440], ["phone", 390]] as const) {
    await page.setViewportSize({ width, height: 900 });
    expect((await submit.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/i9-request-link-${label}.png`, fullPage: true });
  }
  await submit.click();

  await expect(page.getByText("Your documents were submitted. This link is now closed.")).toBeVisible();
  const file = PDF.buffer.toString("base64");
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ i9_documents: "list_b_c", identity_document: file, social_security_document: file });
  expect(sent[0].i9_list_a ?? "").toBe("");
  // The token leaves the address bar, and the page asked the backend for nothing else.
  expect(page.url()).not.toContain(TOKEN);
  expect([...called].sort()).toEqual(["/functions/v1/candidate-branding", "/rest/v1/rpc/candidate_intake_public"]);

  // The same link again shows it is closed.
  await follow(page, REPLACED);
  await follow(page, TOKEN);
  await expect(closed(page)).toBeVisible();
  await expect(form).toHaveCount(0);
});

test("a damaged link explains itself and never lands on staff sign-in (T13)", async ({ page }) => {
  const { called } = await serveRequest(page, { live: true });
  const signIn = page.getByRole("button", { name: "Sign in" });

  // Cut off when it was copied: opened cold, then pasted into the open tab.
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${origin}/#/candidate-intake/${TOKEN.slice(0, 51)}`);
  await expect(incomplete(page)).toBeVisible({ timeout: 90_000 });
  await expect(page.getByText("Open the link from the original message again")).toBeVisible();
  for (const hash of ["#/candidate-intake", "#/candidate-intake/", `#/candidate-intake/${TOKEN}0`]) {
    await page.evaluate((value) => { window.location.hash = value; }, hash);
    await expect(incomplete(page)).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toBe(hash);
  }
  await expect(signIn).toHaveCount(0);
  await expect(page.locator("form")).toHaveCount(0);
  // Nothing about a link that is not whole is asked of the server.
  expect([...called]).toEqual([]);

  // A closed link and a damaged one both fit the narrowest phones.
  for (const [name, token, message] of [["cut-short", TOKEN.slice(0, 51), incomplete], ["closed", REPLACED, closed]] as const) {
    await follow(page, token);
    await expect(message(page)).toBeVisible();
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidate-link-${name}-${width}.png`, fullPage: true });
    }
  }

  // What mail and chat apps do to a whole link does not break it.
  for (const token of [TOKEN.toUpperCase(), `${TOKEN}.`, `${TOKEN}%20`]) {
    await follow(page, REPLACED);
    await expect(closed(page)).toBeVisible();
    await follow(page, token);
    await expect(page.getByRole("heading", { name: "Send documents to Test Agency" })).toBeVisible();
  }
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/candidate-link-open-${width}.png`, fullPage: true });
  }
});

test("a damaged link pasted into a signed-in tab opens the link's page, not Overview (T13)", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const workspace = page.locator(".topbar");
  await expect(workspace).toBeVisible({ timeout: 10_000 });

  for (const hash of ["#/candidate-intake", `#/candidate-intake/${TOKEN.slice(0, 51)}`]) {
    await page.evaluate((value) => { window.location.hash = value; }, hash);
    await expect(incomplete(page)).toBeVisible();
    await expect(workspace).toHaveCount(0);
    expect(await page.evaluate(() => window.location.hash)).toBe(hash);
  }
});
