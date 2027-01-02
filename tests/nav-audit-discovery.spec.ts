import { writeFileSync, mkdirSync } from "node:fs";
import { test, expect, type Page } from "./fixtures";

/**
 * Navigation audit discovery sweep (not a regression spec): signs in as
 * every demo account, clicks every sidebar item, and opens every known
 * page by direct URL, and checks Back/Forward. Writes what it saw to
 * NAV_AUDIT_OUT as JSON (one file per account).
 */
const OUT = process.env.NAV_AUDIT_OUT;
// Opt-in: ~12 minutes across nine accounts. Run with
// NAV_AUDIT_OUT=<dir> npx playwright test tests/nav-audit-discovery.spec.ts
test.skip(!OUT, "navigation audit sweep runs only when NAV_AUDIT_OUT is set");
const ACCOUNTS = [
  ["EVERGREEN-MO", "sarah.mitchell", "administrator"],
  ["EVERGREEN-MO", "omar.haddad", "administrator-2"],
  ["EVERGREEN-MO", "melissa.grant", "program_manager"],
  ["EVERGREEN-MO", "james.wilson", "house_manager"],
  ["EVERGREEN-MO", "cameron.price", "nurse"],
  ["EVERGREEN-MO", "tanya.brooks", "hr"],
  ["EVERGREEN-MO", "mark.delaney", "auditor"],
  ["EVERGREEN-MO", "alex.morgan", "dsp"],
  ["COMPLYRER-MO", "platform.owner", "platform_owner"],
] as const;

const ALL_PAGES = [
  "Overview", "Scheduling", "Platform", "Individuals", "Appointments", "Consents",
  "Sites & programs", "Intake", "Staff", "Roles & access", "Requirements", "Documents",
  "Document upload", "Review queue", "Extraction review", "Audit center", "Audit Me",
  "QA Review", "Report Library", "Acknowledgments", "Activity log", "AI settings",
  "Training", "Delegations", "Certificates", "Weekly checklist", "Checklist assignments",
  "Supply forecast", "Medication orders", "Mileage", "Employee Hub", "Messages",
  "Recognition", "Settings", "Help", "Individual chart", "Site detail", "House Card",
  "ShiftNotes", "Nursing delegations",
];

async function signIn(page: Page, code: string, user: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill(code);
  await page.getByLabel("Username").fill(user);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape"); // the demo tour, when it opens
}

async function snapshot(page: Page) {
  await page.waitForTimeout(400);
  return page.evaluate(() => ({
    hash: decodeURIComponent(location.hash),
    crumb: document.querySelector(".topbar .breadcrumb strong")?.textContent ?? null,
    active: document.querySelector("nav .nav-item.active span")?.textContent ?? null,
    h1: document.querySelector(".page-shell h1, .page-shell h2")?.textContent?.trim().slice(0, 80) ?? null,
    error: Boolean(document.querySelector(".error-fallback")),
    mainTextLen: (document.querySelector(".page-shell")?.textContent ?? "").length,
  }));
}

for (const [code, user, label] of ACCOUNTS) {
  test(`discover ${label}`, async ({ page }) => {
    test.setTimeout(600_000);
    const consoleErrors: string[] = [];
    page.on("pageerror", (e) => consoleErrors.push(String(e).slice(0, 200)));
    await signIn(page, code, user);
    const landing = await snapshot(page);
    // Admin starts closed for most roles (#53): open every group first.
    for (const closed of await page.locator('.nav-group-toggle[aria-expanded="false"]').all()) await closed.click();
    const sidebar = await page.locator("aside.sidebar nav .nav-item span:first-of-type").allTextContents();
    const groups = await page.locator("aside.sidebar nav .nav-group").evaluateAll((els) =>
      els.map((g) => ({
        title: g.querySelector(".nav-label")?.textContent,
        items: [...g.querySelectorAll(".nav-item > span:first-of-type")].map((s) => s.textContent),
      })),
    );
    const clicks: Record<string, unknown> = {};
    for (const name of sidebar) {
      await page.locator("aside.sidebar nav .nav-item", { hasText: name }).first().click();
      clicks[name] = await snapshot(page);
    }
    // Back-button behaviour after two sidebar clicks.
    let back: unknown = null;
    if (sidebar.length >= 2) {
      await page.locator("aside.sidebar nav .nav-item", { hasText: sidebar[0] }).first().click();
      await page.locator("aside.sidebar nav .nav-item", { hasText: sidebar[1] }).first().click();
      await page.goBack().catch(() => null);
      const url = page.url();
      const inApp = url.startsWith(process.env.NAV_AUDIT_BASE ?? "http://127.0.0.1:5174");
      back = { expected: sidebar[0], url, after: inApp ? await snapshot(page) : null };
      if (inApp) {
        await page.goForward().catch(() => null);
        (back as Record<string, unknown>).forward = { expected: sidebar[1], after: await snapshot(page) };
      } else {
        await page.goto("/");
        await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
      }
    }
    const direct: Record<string, unknown> = {};
    for (const p of ALL_PAGES) {
      await page.goto("about:blank");
      await page.goto(`/#${encodeURIComponent(p)}`);
      await expect(page.locator(".topbar, .login-card").first()).toBeVisible({ timeout: 20_000 });
      direct[p] = await snapshot(page);
    }
    if (OUT) {
      mkdirSync(OUT, { recursive: true });
      writeFileSync(
        `${OUT}/${label}.json`,
        JSON.stringify({ label, landing, groups, clicks, back, direct, consoleErrors }, null, 2),
      );
    }
  });
}
