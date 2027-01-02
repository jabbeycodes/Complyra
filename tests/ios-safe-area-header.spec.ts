import { test, expect, type Page } from "./fixtures";

// Founder report (2026-12-22, iOS TestFlight): "The top of the platform
// looks weird." The page header was pinned one status-bar height DOWN and
// also padded by the same inset inside, so cards scrolled through a clear
// strip above it, under the clock, and the bar was twice as tall as it
// should be. No desktop or plain phone-width run can see this: the inset
// is zero there. These tests give Chromium an iPhone's insets and check
// that at every scroll position the header, and only the header, owns
// everything from the top of the screen to its own bottom edge.
test.use({ viewport: { width: 402, height: 874 } });
test.setTimeout(120_000);

const NOTCH = 62; // iPhone 16 Pro / 17 Pro, portrait
const HOME_BAR = 34;

async function notch(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: NOTCH, bottom: HOME_BAR } });
}

async function signIn(page: Page, code: string, user: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill(code);
  await page.getByLabel("Username").fill(user);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

/** What the header looks like, and any point above its bottom edge that something else owns. */
function readHeader(page: Page, selector: string, y: number) {
  return page.evaluate(
    async ([sel, top]) => {
      window.scrollTo(0, top as number);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      const bar = document.querySelector<HTMLElement>(sel as string)!;
      const box = bar.getBoundingClientRect();
      const leaks: string[] = [];
      for (let py = 1; py < box.bottom - 1; py += 6) {
        for (const px of [3, window.innerWidth / 4, window.innerWidth / 2, window.innerWidth - 4]) {
          const hit = document.elementFromPoint(px, py);
          if (!hit || !bar.contains(hit)) leaks.push(`${Math.round(px)},${py}: ${hit?.className || hit?.tagName}`);
        }
      }
      const controls = [...bar.querySelectorAll<HTMLElement>("button, input, strong")]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const color = getComputedStyle(bar).backgroundColor;
      const alpha = /rgba\(.*,\s*([\d.]+)\)/.exec(color);
      return {
        top: box.top,
        height: box.height,
        leaks,
        firstControl: Math.min(...controls.map((r) => r.top)),
        opacity: alpha ? Number(alpha[1]) : 1,
      };
    },
    [selector, y] as const,
  );
}

async function expectHeaderOwnsTop(page: Page, selector: string, label: string) {
  await expect(page.locator(selector)).toBeVisible();
  for (const y of [0, 40, 190, 420, 5000]) {
    const at = `${label} scrolled to ${y}`;
    const head = await readHeader(page, selector, y);
    expect(head.leaks, `${at}: nothing shows above the header's bottom edge`).toEqual([]);
    expect(head.top, `${at}: header starts at the top of the screen`).toBeCloseTo(0, 0);
    expect(head.firstControl, `${at}: controls sit below the clock`).toBeGreaterThanOrEqual(NOTCH);
    expect(head.height, `${at}: the inset is counted once`).toBeLessThanOrEqual(NOTCH + 100);
    expect(head.opacity, `${at}: content cannot be read through it`).toBeGreaterThanOrEqual(0.94);
  }
}

test("iPhone notch: platform pages never scroll above the header", async ({ page }) => {
  await notch(page);
  await signIn(page, "COMPLYRER-MO", "platform.owner");
  await expect(page.getByRole("heading", { name: "Platform", exact: true })).toBeVisible();
  for (const slug of ["platform", "agencies", "settings", "staff", "roles", "activity"]) {
    await page.goto(`/#/${slug}`);
    await expect(page.locator("main h1").first()).toBeVisible();
    await expectHeaderOwnsTop(page, ".topbar", slug);
  }
});

test("iPhone notch: agency pages and the phone shell never scroll above the header", async ({ page }) => {
  await notch(page);
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  const cedar = page.getByRole("button", { name: /Cedar House/ }).first();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  await cedar.or(home).first().waitFor();
  if (!(await home.isVisible())) await cedar.click();
  await expect(home).toBeVisible();
  await expectHeaderOwnsTop(page, ".msh-header", "phone home");
  for (const slug of ["dashboard", "individuals", "sites", "appointments", "requirements"]) {
    await page.goto(`/#/${slug}`);
    await expect(page.locator("main h1, main h2").first()).toBeVisible();
    await expectHeaderOwnsTop(page, ".topbar", slug);
  }
  // Search opens inside the bar, below the clock.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator(".topbar .global-search input").focus();
  const field = await page.locator(".topbar .global-search").boundingBox();
  expect(field!.y).toBeGreaterThanOrEqual(NOTCH);
});

test("iPhone notch: the pinned balance card stops under the phone header", async ({ page }) => {
  await notch(page);
  await signIn(page, "EVERGREEN-MO", "sarah.mitchell");
  await page.addStyleTag({ content: "main::after, .msh-shell::after { content: ''; display: block; height: 1200px; }" });
  const cedar = page.getByRole("button", { name: /Cedar House/ }).first();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  await cedar.or(home).first().waitFor();
  if (!(await home.isVisible())) await cedar.click();
  await page.getByRole("button", { name: /House Card/ }).first().click();
  const pin = page.locator(".mq-pin").first();
  await expect(pin).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 300));
  const head = (await page.locator(".msh-header").boundingBox())!;
  const card = (await pin.boundingBox())!;
  expect(card.y).toBeGreaterThanOrEqual(head.y + head.height);
});
