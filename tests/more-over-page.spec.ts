import { test, expect, hubSection, openHubSection, type Page } from "./fixtures";

/**
 * Partner and simulator retest of #538 (2026-12-23), in the mobile view.
 * - More, tapped on a full page the shell had opened, left that page: the
 *   address went to the landing page behind the sheet, and the sheet marked
 *   nothing as "You are here".
 * - T754: the Employee Hub's tabs were one sideways row, always cut by the
 *   edge of the screen.
 */
test.setTimeout(120_000);
const SIZES = [
  { name: "390px", viewport: { width: 390, height: 844 }, pick: false },
  { name: "715px", viewport: { width: 715, height: 900 }, pick: false },
  { name: "730px", viewport: { width: 730, height: 900 }, pick: false },
  { name: "Mobile view on a 1280px window", viewport: { width: 1280, height: 800 }, pick: true },
];

async function signIn(page: Page, pick = false) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (pick) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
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
const sheet = (page: Page) => page.getByRole("dialog", { name: "More" });
const more = (page: Page) =>
  page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true });
const pick = async (page: Page, row: string) => {
  await more(page).click();
  await sheet(page).getByRole("button", { name: new RegExp(`^${row}`) }).click();
  await expect(sheet(page)).toHaveCount(0);
};

for (const { name, viewport, pick: picked } of SIZES) {
  test.describe(name, () => {
    test.use({ viewport });

    test("More opens over the page, which stays put and is marked", async ({ page }) => {
      await signIn(page, picked);
      for (const [row, address, title] of [
        ["Scheduling", "#/scheduling", null],
        ["Appointments", "#/appointments", "Appointments"],
        ["Documents", "#/documents", "Documents"],
        ["Binder Board", "#/hub/binder-board", "Employee Hub"],
        ["Checklists", "#/weekly-checklist", "Weekly checklist"],
      ] as const) {
        await pick(page, row);
        const url = new RegExp(`${address}$`);
        await expect(page).toHaveURL(url);
        await more(page).click();
        const here = sheet(page).locator('[aria-current="page"]');
        await expect(here).toHaveCount(1);
        await expect(here).toContainText(row);
        await expect(here).toContainText("You are here");
        await expect(page).toHaveURL(url);
        await sheet(page).getByRole("button", { name: "Close", exact: true }).click();
        await expect(sheet(page)).toHaveCount(0);
        await expect(page).toHaveURL(url);
        await expect(more(page)).toHaveAttribute("aria-current", "page");
        if (title) await expect(page.locator(".breadcrumb strong")).toHaveText(title);
      }
    });

    test("T754: every hub section is named in full and one list away", async ({ page }) => {
      await signIn(page, picked);
      await pick(page, "Binder Board");
      await expect(hubSection(page)).toHaveText("Binder Board");
      await expect(page.locator(".hub-tabs-wrap")).toHaveCount(0);
      // Nothing in the hub scrolls sideways to reach a section.
      const nav = page.getByRole("navigation", { name: "Employee Hub sections" });
      expect(await nav.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      await nav.getByRole("button").click();
      const list = page.getByRole("dialog", { name: "Employee Hub sections" });
      const rows = list.locator("li button");
      expect(await rows.count()).toBeGreaterThan(15);
      const column = Math.min(viewport.width, 760);
      const left = (viewport.width - column) / 2;
      for (const row of await rows.all()) {
        const box = (await row.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(48);
        expect(box.x).toBeGreaterThanOrEqual(left);
        expect(box.x + box.width).toBeLessThanOrEqual(left + column);
        expect(await row.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      }
      await expect(list.locator('[aria-current="location"]')).toContainText("Binder Board");
      await page.keyboard.press("Escape");
      await expect(list).toHaveCount(0);
      await openHubSection(page, "New Hire Binder");
      await expect(page).toHaveURL(/#\/hub\/binder$/);
      await openHubSection(page, "Kiosk");
      await expect(page).toHaveURL(/#\/hub\/kiosk$/);
      expect((await nav.boundingBox())!.height).toBeLessThan(80);
    });
  });
}

// T765: the button names the open section in full. At 320px the longest words
// ("Performance", "Compliance") ran out of their space towards "Sections".
for (const width of [320, 360, 390]) {
  test.describe(`hub sections at ${width}px`, () => {
    test.use({ viewport: { width, height: 844 } });

    test("T765: every section opens from the list and its name is never cut", async ({ page }) => {
      await signIn(page);
      await pick(page, "Binder Board");
      const button = page.getByRole("navigation", { name: "Employee Hub sections" }).getByRole("button");
      const rows = page.getByRole("dialog", { name: "Employee Hub sections" }).locator("li button");
      await button.click();
      await expect(rows.first()).toBeVisible();
      const total = await rows.count();
      expect(total).toBeGreaterThan(15);
      const cut: string[] = [];
      for (let i = 0; i < total; i += 1) {
        if (i > 0) await button.click();
        const row = rows.nth(i);
        await row.scrollIntoViewIfNeeded();
        await expect(row).toBeInViewport({ ratio: 1 });
        await expect(row.locator(".section-picker-name svg")).toBeVisible();
        const name = (await row.locator(".section-picker-name").evaluate((el) => el.childNodes[1].textContent))!;
        await row.click();
        await expect(rows).toHaveCount(0);
        await expect(hubSection(page)).toHaveText(name);
        const seen = await button.evaluate((el) => {
          const label = el.querySelector(".section-picker-current strong")!;
          const text = document.createRange();
          text.selectNodeContents(label);
          const words = text.getBoundingClientRect();
          const all = el.querySelector(".section-picker-all")!.getBoundingClientRect();
          const box = el.getBoundingClientRect();
          return {
            past: Math.round(words.right - label.getBoundingClientRect().right),
            touches: words.right > all.left && words.bottom > all.top,
            outside: words.right > box.right || all.right > box.right || all.left < box.left,
            tap: all.height,
            page: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
        expect(seen.tap).toBeGreaterThanOrEqual(48);
        expect(seen.page).toBeLessThanOrEqual(0);
        if (seen.past > 0 || seen.touches || seen.outside) cut.push(`${name} (${seen.past}px past its space)`);
      }
      expect(cut).toEqual([]);
    });
  });
}

test.describe("rows picked over a page", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("each row opens its own screen, and Back returns to the page", async ({ page }) => {
    await signIn(page);
    await pick(page, "Appointments");
    const screen = page.locator(".msh-subheader strong");
    for (const [row, title] of [
      ["ISP Data", /ISP/],
      ["Health", /Health/],
      ["Quick log", /Quick log/i],
      ["Messages", /Messages/],
      ["Scheduling", /Scheduling/],
      ["My Hub", /My Hub/],
      ["Time Clock", /Time clock/],
      ["House Card", /House Card/i],
      ["Report Library", /Report Library/],
      ["QA Review", /QA Review/],
      ["Switch home", /home/i],
    ] as const) {
      await pick(page, row);
      await expect(screen).toHaveText(title);
      await page.goBack();
      await expect(page).toHaveURL(/#\/appointments$/);
      await expect(page.locator(".breadcrumb strong")).toHaveText("Appointments");
    }
  });

  // T658/T661 (#532) through this sheet: the clock is a screen with its own
  // address, and Settings is a row beside the Staff row, over a page too.
  test("Time Clock, Settings and Staff open from a page, are marked, and Back returns", async ({ page }) => {
    await signIn(page);
    await pick(page, "Appointments");
    for (const [row, address, title] of [
      ["Time Clock", "#/time-clock", page.locator(".msh-subheader strong")],
      ["Settings", "#/settings", page.locator(".breadcrumb strong")],
      ["Staff", "#/staff", page.locator(".breadcrumb strong")],
    ] as const) {
      await pick(page, row);
      await expect(page).toHaveURL(new RegExp(`${address}$`));
      await expect(title).toHaveText(new RegExp(row, "i"));
      await more(page).click();
      const here = sheet(page).locator('[aria-current="page"]');
      await expect(here).toHaveCount(1);
      await expect(here).toContainText(row);
      await expect(here).toContainText("You are here");
      expect((await here.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      await sheet(page).getByRole("button", { name: "Close", exact: true }).click();
      await page.goBack();
      await expect(page).toHaveURL(/#\/appointments$/);
      await expect(page.locator(".breadcrumb strong")).toHaveText("Appointments");
    }
  });

  test("Desktop view keeps the page, and the hub gets its tabs back", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await signIn(page, true);
    await pick(page, "Binder Board");
    await expect(hubSection(page)).toHaveText("Binder Board");
    await pick(page, "Desktop view");
    await expect(page).toHaveURL(/#\/hub\/binder-board$/);
    await expect(page.getByRole("tab", { name: "Binder Board" })).toHaveAttribute("aria-selected", "true");
    await expect(page.locator(".hub-section-nav")).toHaveCount(0);
  });

  test("Sign out works from a page's More", async ({ page }) => {
    await signIn(page);
    await pick(page, "Documents");
    await more(page).click();
    await sheet(page).getByRole("button", { name: /^Sign out/ }).click();
    await expect(page.getByLabel("Provider code")).toBeVisible();
  });
});
