import { test, expect, type Page } from "./fixtures";

async function signIn(page: Page, username = "sarah.mitchell") {
  // These specs drive the desktop layout, including at phone width
  // (mid-test resizes included). Since PR #134 a phone sign-in lands
  // in the mobile shell and a mid-session narrow resize swaps to it;
  // the desktop layout is what a user gets after picking "Desktop
  // view" once — the pick persists (the app reads complyrer.viewMode
  // at boot), so seed it before the app loads.
  await page.addInitScript(() => {
    localStorage.setItem("complyrer.viewMode", "desktop");
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 10_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 3_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

async function closeMobileNav(page: Page) {
  // Only click the close button when the drawer is actually open:
  // at desktop widths .sidebar-close is display:none with an empty
  // box at the sidebar's top-left, and a force click there lands on
  // the brand button and navigates to Overview (the pattern the
  // mobile / page-edge-spacing helpers already guard against).
  const open = page.locator(".sidebar.mobile-open");
  if (await open.count()) {
    await page.locator(".sidebar-close").click();
  }
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const el = document.querySelector(".sidebar");
        if (!el) return true;
        return el.getBoundingClientRect().right <= 4;
      }),
    )
    .toBe(true);
}

async function openNav(page: Page, name: string) {
  const menu = page.getByRole("button", { name: "Open navigation" });
  if (await menu.isVisible()) await menu.click();
  await page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
  const open = page.locator(".sidebar.mobile-open");
  if (await open.isVisible()) await closeMobileNav(page);
}

function shotPath(name: string) {
  return `${process.env.WALKTHROUGH_DIR || "/opt/cursor/artifacts/screenshots"}/${name}`;
}

test("sidebar group is Programs and the header chip says Programs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);

  const programsLabel = page.locator(".sidebar .nav-label").first();
  await expect(programsLabel).toHaveText("Programs");
  await expect(page.locator(".nav-label", { hasText: "WORKSPACE" })).toHaveCount(0);
  await expect(page.locator(".breadcrumb")).toContainText("Programs");
  await expect(page.locator(".breadcrumb")).not.toContainText("Workspace");
  await page.screenshot({ path: shotPath("programs_sidebar_1280.png"), fullPage: false });

  await openNav(page, "Sites & programs");
  await expect(page.getByRole("heading", { name: "Sites & programs" })).toBeVisible();
  await page.screenshot({ path: shotPath("sites_after_1280.png"), fullPage: false });

  await openNav(page, "Mileage");
  await expect(page.getByRole("heading", { level: 1, name: "Mileage" })).toBeVisible();
  await expect(page.locator(".breadcrumb")).toContainText("Care");
  await page.screenshot({ path: shotPath("mileage_after_1280.png"), fullPage: false });

  await openNav(page, "Sites & programs");
  await page
    .locator(".location-card")
    .filter({ hasText: "Cedar House" })
    .getByRole("button", { name: /Open site/ })
    .click();
  // The site title is the h1; the coverage board's h2 ("Cedar House
  // coverage") also matches a bare name lookup.
  await expect(page.getByRole("heading", { name: "Cedar House", exact: true, level: 1 })).toBeVisible();
  await page.screenshot({ path: shotPath("site_detail_after_1280.png"), fullPage: false });
});

test("phone drawer shows Programs, not WORKSPACE", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.addStyleTag({
    content: ".sidebar,.mobile-backdrop{transition:none!important}",
  });
  await page.getByRole("button", { name: "Open navigation" }).click();
  await expect(page.locator(".sidebar.mobile-open .nav-label").first()).toHaveText(
    "Programs",
  );
  await expect(page.locator(".nav-label", { hasText: "WORKSPACE" })).toHaveCount(0);
  await expect(
    page.locator(".sidebar.mobile-open").getByRole("button", { name: "Overview" }),
  ).toBeInViewport();
  await page.screenshot({ path: shotPath("programs_drawer_390.png"), fullPage: false });
  await closeMobileNav(page);
  await page.screenshot({ path: shotPath("overview_programs_390.png"), fullPage: false });
  await openNav(page, "Sites & programs");
  await expect(page.getByRole("heading", { name: "Sites & programs" })).toBeVisible();
  await page.screenshot({ path: shotPath("sites_after_390.png"), fullPage: false });
  await openNav(page, "Mileage");
  await expect(page.getByRole("heading", { level: 1, name: "Mileage" })).toBeVisible();
  await page.screenshot({ path: shotPath("mileage_after_390.png"), fullPage: false });
});

const group = (page: Page, name: string) =>
  page.locator(".sidebar .nav-group-toggle").filter({ hasText: new RegExp(`^${name}`) });
const item = (page: Page, name: string) => page.locator(".sidebar").getByRole("button", { name, exact: true });

test("menu groups open and close, keep the choice, and open for the page you land on", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  for (const name of ["Programs", "Care", "Compliance", "Admin", "Employee hub"]) {
    await expect(group(page, name)).toHaveAttribute("aria-expanded", "true");
    expect((await group(page, name).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  await group(page, "Care").click();
  await expect(item(page, "Mileage")).toHaveCount(0);
  await page.screenshot({ path: shotPath("menu_care_closed_1280.png") });
  await page.reload();
  await expect(group(page, "Care")).toHaveAttribute("aria-expanded", "false", { timeout: 20_000 });
  // An address opens the group its page is in.
  await page.evaluate(() => { window.location.hash = "#/mileage"; });
  await expect(page.getByRole("heading", { level: 1, name: "Mileage" })).toBeVisible();
  await expect(item(page, "Mileage")).toBeVisible();
  await expect(item(page, "Mileage")).toHaveAttribute("aria-current", "page");
});

test("a closed group still shows that work is waiting inside it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  const waiting = await page.locator(".sidebar .nav-item").filter({ hasText: /^Review queue/ }).locator(".nav-count").innerText();
  expect(Number(waiting)).toBeGreaterThan(0);
  await group(page, "Compliance").click();
  await expect(group(page, "Compliance")).toContainText("waiting");
  const sum = Number.parseInt(await group(page, "Compliance").locator(".nav-group-note").innerText(), 10);
  expect(sum).toBeGreaterThanOrEqual(Number(waiting));
});

test("a program manager starts with Admin closed and opens it in one press", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, "melissa.grant");
  await expect(group(page, "Admin")).toHaveAttribute("aria-expanded", "false");
  await expect(item(page, "Staff")).toHaveCount(0);
  await group(page, "Admin").click();
  await item(page, "Staff").click();
  await expect(page.getByRole("heading", { level: 1, name: "Staff" })).toBeVisible();
});

/** How far the menu and the page scroll sideways, and every target in the menu under 48px. */
const menuFit = (page: Page) =>
  page.evaluate(() => {
    const menu = document.querySelector(".sidebar")!;
    return {
      menu: menu.scrollWidth - menu.clientWidth,
      page: document.documentElement.scrollWidth - innerWidth,
      small: [...menu.querySelectorAll("button")]
        .filter((el) => el.getClientRects().length && Math.min(el.offsetWidth, el.offsetHeight) < 48)
        .map((el) => el.textContent),
    };
  });
const fits = { menu: 0, page: 0, small: [] };

for (const width of [390, 320]) {
  test(`the phone menu keeps its groups at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    const openMenu = page.getByRole("button", { name: "Open navigation" });
    await openMenu.click();
    expect(await menuFit(page)).toEqual(fits);
    await group(page, "Care").click();
    await group(page, "Compliance").click();
    await expect(item(page, "Mileage")).toHaveCount(0);
    expect(await menuFit(page)).toEqual(fits);
    // The words are on screen, so a count of work is never read as a count of pages.
    for (const [name, words] of [["Compliance", /^\d+ waiting$/], ["Care", /^\d+ pages$/]] as const) {
      const note = group(page, name).getByText(words);
      const box = (await note.boundingBox())!;
      expect(box.width, `${name} says what its number counts`).toBeGreaterThan(40);
      expect(await note.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
    }
    await page.screenshot({ path: shotPath(`menu_closed_${width}.png`) });

    // Kept after the drawer closes and after a reload, and only in this tab.
    await closeMobileNav(page);
    await page.reload();
    await openMenu.click({ timeout: 20_000 });
    await expect(group(page, "Care")).toHaveAttribute("aria-expanded", "false");
    await expect(group(page, "Programs")).toHaveAttribute("aria-expanded", "true");
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.includes("navGroups")))).toEqual([]);

    // Going to a page inside a closed group opens it.
    await closeMobileNav(page);
    await page.evaluate(() => { window.location.hash = "#/mileage"; });
    await expect(page.getByRole("heading", { level: 1, name: "Mileage" })).toBeVisible();
    await openMenu.click();
    await expect(group(page, "Care")).toHaveAttribute("aria-expanded", "true");
    await expect(item(page, "Mileage")).toHaveAttribute("aria-current", "page");
    await expect(group(page, "Compliance")).toHaveAttribute("aria-expanded", "false");
  });
}

test("opening a house from the Overview opens its closed group and no other (#98)", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await group(page, "Programs").click();
  await group(page, "Care").click();
  await page.getByRole("button", { name: "Compare houses this month" }).click();
  const compare = page.getByRole("region", { name: "Compare houses" });
  await expect(compare.getByText("Houses that need attention are first.")).toBeVisible({ timeout: 15_000 });
  await expect(group(page, "Programs")).toHaveAttribute("aria-expanded", "false");
  await compare.locator(".house-compare-head .text-button").first().click();
  await expect(page.getByRole("region", { name: "House checks" })).toBeVisible();
  await expect(group(page, "Programs")).toHaveAttribute("aria-expanded", "true");
  await expect(item(page, "Sites & programs")).toBeVisible();
  await expect(group(page, "Care")).toHaveAttribute("aria-expanded", "false");
  // Closing a check hands focus back to its tile; the menu does not take it.
  const drills = page.getByRole("region", { name: "House checks" }).getByRole("button", { name: /drills/i });
  await drills.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drills).toBeFocused();
  await page.goBack();
  await expect(item(page, "Overview")).toHaveAttribute("aria-current", "page");
});

test("the keyboard opens and closes a group, and Tab skips what is closed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page);
  await group(page, "Care").focus();
  await page.keyboard.press("Enter");
  await expect(group(page, "Care")).toHaveAttribute("aria-expanded", "false");
  await expect(group(page, "Care")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(group(page, "Compliance")).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await expect(group(page, "Care")).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(item(page, "Training")).toBeFocused();
});
