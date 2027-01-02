import { test, expect, type Page } from "./fixtures";

/**
 * T781: Settings rows stack by the room the section has, not by the window.
 * The phone layout is also a column of up to 760px on a wider window, where
 * "Save due dates" shrank to a circle with its words outside it and the homes
 * in the phone clock list were cut to one word a line.
 */
test.setTimeout(90_000);

type View = "mobile" | "desktop";
const PHONE_SIZES = [
  { width: 320, height: 844 },
  { width: 390, height: 844 },
  { width: 760, height: 900 },
  { width: 1280, height: 900 },
];

async function goToSettings(page: Page, view: View) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeHidden({ timeout: 30_000 });
  await expect(page.locator(".msh-shell, .app-shell, .mobile-house-picker").first()).toBeVisible();
  await page.evaluate(() => void (location.hash = "#/settings"));
  await expect(page.locator(".settings-section").first()).toBeVisible({ timeout: 30_000 });
}

async function openSettings(page: Page, view: View) {
  await goToSettings(page, view);
  // The phone starts with every section closed (T661): open them all, so all of it is measured.
  const closed = page.locator(".settings-section .disclosure-trigger[aria-expanded='false']");
  while ((await closed.count()) > 0) await closed.first().click();
  await expect(page.getByRole("button", { name: "Save due dates" })).toBeVisible({ timeout: 30_000 });
  await expect(homes(page).getByRole("listitem").first()).toBeVisible();
  await expect(page.locator(".app-shell.mobile-context")).toHaveCount(view === "mobile" ? 1 : 0);
  await page.evaluate(() => document.fonts.ready);
}

const homes = (page: Page) => page.getByRole("list", { name: "Clock in and out from the phone" });

/** Anything in Settings whose content is wider than its own box (words kept only for screen readers sit in a 1px box). */
const spills = (page: Page) =>
  page.evaluate(() => {
    const found = [...document.querySelectorAll<HTMLElement>(".agency-settings *")]
      .filter((el) => el.clientWidth > 1 && !el.matches("input, select, textarea") && el.scrollWidth > el.clientWidth + 1)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className} ${el.scrollWidth}>${el.clientWidth}`);
    const page = document.documentElement;
    if (page.scrollWidth > page.clientWidth) found.push(`page ${page.scrollWidth}>${page.clientWidth}`);
    return found;
  });

/** Buttons whose words reach past the button's own edges. */
const wordsOutside = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".agency-settings .button")]
      .filter((el) => el.getBoundingClientRect().width > 0)
      .filter((el) => {
        const words = document.createRange();
        words.selectNodeContents(el);
        const [text, box] = [words.getBoundingClientRect(), el.getBoundingClientRect()];
        return text.left < box.left || text.right > box.right;
      })
      .map((el) => el.innerText.trim()),
  );

/** How many lines each home's name takes. */
const nameLines = (page: Page) =>
  homes(page).locator("label > span").evaluateAll((spans) =>
    spans.map((span) => {
      const name = document.createRange();
      name.selectNode(span.firstChild!);
      return new Set([...name.getClientRects()].map((line) => Math.round(line.top))).size;
    }),
  );

for (const viewport of PHONE_SIZES) {
  test(`phone layout, ${viewport.width}px window: Settings rows stack and nothing spills`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await openSettings(page, "mobile");

    expect.soft(await spills(page)).toEqual([]);
    expect.soft(await wordsOutside(page)).toEqual([]);

    // Each row's controls start under its words and use the row's width.
    for (const [name, controls] of [
      ["due dates", ".monthly-due-form"],
      ["phone clock homes", ".house-phone-clock-controls"],
      ["signature methods", ".signature-settings-controls"],
    ]) {
      const box = (await page.locator(controls).boundingBox())!;
      const words = (await page.locator(`.settings-row:has(> ${controls}) > span`).boundingBox())!;
      const row = (await page.locator(`.settings-row:has(> ${controls})`).boundingBox())!;
      expect.soft(box.y, `${name}: under its words`).toBeGreaterThanOrEqual(words.y + words.height);
      expect.soft(box.width, `${name}: width of the row`).toBeGreaterThanOrEqual(row.width - 1);
    }
    const save = (await page.getByRole("button", { name: "Save due dates" }).boundingBox())!;
    expect.soft(save.height).toBeGreaterThanOrEqual(48);
    for (const home of await homes(page).locator("label").all()) {
      expect.soft((await home.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    }
    expect.soft(await nameLines(page)).toEqual([1, 1]);
  });
}

for (const width of [1000, 1280]) {
  test(`desktop layout, ${width}px window: homes read on one line and nothing spills`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await openSettings(page, "desktop");
    const list = (await page.locator(".house-phone-clock-controls").boundingBox())!;
    const row = (await page.locator(".house-phone-clock").boundingBox())!;
    expect.soft(list.width, "the homes list has the row's full width").toBeGreaterThanOrEqual(row.width - 1);
    expect.soft(await spills(page)).toEqual([]);
    expect.soft(await wordsOutside(page)).toEqual([]);
    expect.soft(await nameLines(page)).toEqual([1, 1]);
  });
}

for (const { view, width } of [{ view: "mobile", width: 390 }, { view: "desktop", width: 1280 }] as const) {
  test(`#112: Settings says records must be fictional without opening anything (${view} ${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await goToSettings(page, view);
    const section = page.getByRole("region", { name: "Sample workspace" });
    await expect(section.getByText("Fictional records only")).toBeVisible();
    await expect(section.getByText(/not set up to store real care data/)).toBeVisible();
    await expect(section.getByRole("button", { name: "Reset sample workspace" })).toBeHidden();
    await section.scrollIntoViewIfNeeded();
    await section.screenshot({ path: `${process.env.WALKTHROUGH_DIR || "playwright-report/screenshots"}/settings-warning-${width}.png` });
    await section.getByRole("button", { name: /^Advanced/ }).click();
    await expect(section.getByRole("button", { name: "Reset sample workspace" })).toBeVisible();
    expect(await spills(page)).toEqual([]);
  });
}

test("#112: the warning is in view when Settings is opened from the menu with its groups closed (#53)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 844 });
  await goToSettings(page, "desktop");
  await page.evaluate(() => void (location.hash = "#/mileage"));
  await expect(page.getByRole("heading", { level: 1, name: "Mileage" })).toBeVisible();
  const open = page.locator(".sidebar .nav-group-toggle[aria-expanded='true']");
  while ((await open.count()) > 0) await open.first().click();
  await page.locator(".sidebar").getByRole("button", { name: "Settings", exact: true }).click();
  const section = page.getByRole("region", { name: "Sample workspace" });
  await expect(section.getByText("Fictional records only")).toBeVisible();
  await expect(section.getByRole("button", { name: "Reset sample workspace" })).toBeHidden();
  // Settings is in no group, so the menu stays as the reader left it.
  await expect(page.locator(".sidebar .nav-group-toggle").first()).toBeVisible();
  await expect(open).toHaveCount(0);
});
