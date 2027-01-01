import { test, expect, type Page } from "./fixtures";

/**
 * Every control on a phone is at least 48px to the finger (--tap-min), the
 * rule for a reader of 80. The review of #568 named three groups still at
 * 44px: "About this workspace", the Scheduling week chips, and the Settings
 * and Help link lists. (On a phone the closed Settings headings are that
 * list since T661; the chips stay on a computer.) The walk at the end holds the rest of the pages.
 */
test.setTimeout(120_000);
const TAP = 48;

async function signIn(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  const home = page.getByRole("heading", { name: "Today at Cedar House" });
  const picker = page.getByText("Select your home");
  await expect(home.or(picker).first()).toBeVisible({ timeout: 30_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(home).toBeVisible();
}

async function open(page: Page, slug: string) {
  await page.evaluate((to) => (location.hash = `#/${to}`), slug);
  await expect(page.locator(".app-shell.mobile-context .page-shell main")).toBeVisible();
  await expect(page.locator("main h1, main h2").first()).toBeVisible();
}

/** Settings starts closed on a phone (T661): open it all, so all of it is measured. */
async function openEverySetting(page: Page) {
  const closed = page.locator(".settings-section .disclosure-trigger[aria-expanded='false']");
  while ((await closed.count()) > 0) await closed.first().click();
}

const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** Each control in the group is 48px both ways and inside the screen. */
async function expectFingerSized(page: Page, group: string, atLeast: number) {
  const controls = page.locator(group);
  await expect(controls.first()).toBeVisible();
  expect(await controls.count()).toBeGreaterThanOrEqual(atLeast);
  const width = page.viewportSize()!.width;
  for (const control of await controls.all()) {
    const name = await control.innerText();
    const box = (await control.boundingBox())!;
    expect(box.height, `${name}: height`).toBeGreaterThanOrEqual(TAP);
    expect(box.width, `${name}: width`).toBeGreaterThanOrEqual(TAP);
    expect(box.x, `${name}: left edge`).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, `${name}: right edge`).toBeLessThanOrEqual(width);
  }
  expect(await sideways(page)).toBeLessThanOrEqual(0);
}

for (const width of [320, 360, 390]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("About this workspace, the week chips and the Settings and Help lists are 48px", async ({ page }) => {
      await signIn(page);
      await open(page, "settings");
      await expectFingerSized(page, ".settings-section > .disclosure > .disclosure-trigger", 6);
      await expectFingerSized(page, ".demo-strip button", 1);
      await open(page, "help");
      await expectFingerSized(page, ".help-toc a", 6);
      await expectFingerSized(page, ".help-faq button", 3);
      await expectFingerSized(page, ".demo-strip button", 1);
      await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
      await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Scheduling/ }).click();
      await expectFingerSized(page, ".msh-weeknav button", 3);
    });
  });
}

/**
 * Left under 48px across on purpose: seven days, or a chart's weeks, share
 * one phone-wide row. They are held to the full height.
 */
const SHARED_ROW = ".appointments-cell, .dash-trend-column";
const PAGES = [
  "dashboard", "individuals", "appointments", "consents", "sites", "intake", "staff", "requirements",
  "documents", "audit-center", "audit-me", "reports", "activity", "ai-settings", "training",
  "weekly-checklist", "controlled-counts", "mileage", "recognition", "settings", "help",
  "hub/schedule", "hub/binder", "hub/performance", "hub/payroll",
];

const PHONE_SCREENS = [
  ["health", "Health"], ["medications", "Medications"], ["tasks", "My Tasks"], ["notifications", "Notifications"],
  ["time-clock", "Time clock"], ["people", "Individuals"], ["quick-log", "Quick log"], ["isp-data", "ISP Data"],
  ["house-card", "House Card"], ["my-hub", "My Hub"],
] as const;

/** Visible controls whose touch area (own box, label or ::after) is short. */
const small = (page: Page) =>
  page.evaluate(
    ({ tap, sharedRow }) => {
      const found: string[] = [];
      const controls = "button, a[href], input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]";
      for (const el of document.querySelectorAll<HTMLElement>(controls)) {
        const box = el.getBoundingClientRect();
        if (box.width <= 1 || box.height <= 1 || !el.checkVisibility({ visibilityProperty: true })) continue;
        if ((el as HTMLButtonElement).disabled || el.closest("[inert], [aria-hidden=true]")) continue;
        let { width, height } = box;
        if (el.matches("[type=checkbox], [type=radio], [type=file]")) {
          for (const label of (el as HTMLInputElement).labels ?? []) {
            width = Math.max(width, label.getBoundingClientRect().width);
            height = Math.max(height, label.getBoundingClientRect().height);
          }
        }
        const area = getComputedStyle(el, "::after");
        if (area.content !== "none" && area.position === "absolute") {
          width = Math.max(width, parseFloat(area.width) || 0);
          height = Math.max(height, parseFloat(area.height) || 0);
        }
        if (el.matches(sharedRow)) width = tap;
        if (width < tap - 0.5 || height < tap - 0.5) {
          const name = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("type") || "").trim();
          found.push(`${el.tagName.toLowerCase()}.${el.className} "${name.slice(0, 40)}" ${Math.round(width)}x${Math.round(height)}`);
        }
      }
      return [...new Set(found)];
    },
    { tap: TAP, sharedRow: SHARED_ROW },
  );

test.describe("every page", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("no control on a phone page is under 48px, and no page scrolls sideways", async ({ page }) => {
    await signIn(page);
    for (const slug of PAGES) {
      await open(page, slug);
      if (slug === "settings") await openEverySetting(page);
      await expect.soft.poll(() => small(page), { message: slug, timeout: 3_000 }).toEqual([]);
      expect.soft(await sideways(page), slug).toBeLessThanOrEqual(0);
    }
  });

  // T658: the phone's own screens, by the addresses they now have.
  test("no control on a phone screen with its own address is under 48px", async ({ page }) => {
    await signIn(page);
    for (const [slug, title] of PHONE_SCREENS) {
      await page.evaluate((to) => (location.hash = `#/${to}`), slug);
      await expect(page.locator(".msh-subheader strong")).toHaveText(title);
      await expect.soft.poll(() => small(page), { message: slug, timeout: 3_000 }).toEqual([]);
      expect.soft(await sideways(page), slug).toBeLessThanOrEqual(0);
    }
  });

  test("a person's chart: fields, checkbox rows, disclosures and links are 48px", async ({ page }) => {
    await signIn(page);
    await open(page, "individuals");
    const id = await page.evaluate(() => {
      for (const key of Object.keys(localStorage)) {
        try {
          const people = JSON.parse(localStorage[key]).db?.individuals as { id: string; fullName: string }[] | undefined;
          const person = people?.find((row) => row.fullName === "Ellis Hart");
          if (person) return person.id;
        } catch {
          continue;
        }
      }
      return null;
    });
    expect(id).not.toBeNull();
    await open(page, `plans/${id}`);
    await expect(page.locator(".training-lines").first()).toBeAttached();
    await page.evaluate(() => document.querySelectorAll("main details").forEach((el) => ((el as HTMLDetailsElement).open = true)));
    await expect.poll(() => small(page)).toEqual([]);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
});
