import { test, expect, hubSection, type Page } from "./fixtures";

/**
 * T669–T672 (partner retest of #527, 2026-12-22): on the phone the floating
 * navigation never sits on a form's own actions, pages opened from the phone
 * keep their phone form at any window width, the navigation says where you
 * are, and the header names the house whose schedule is on screen.
 */
const SARAH = "00000000-0000-4000-8000-000000000201";
const WILLOW = "00000000-0000-4000-8000-000000000012";
const PHONE = { width: 390, height: 844 };
const WIDE = { width: 1280, height: 844 };

async function signIn(page: Page, wide = false) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(
    ({ user, site, wide }) => {
      localStorage.setItem(`complyrer.mobileSite.${user}`, site);
      if (wide) localStorage.setItem("complyrer.viewMode", "mobile");
    },
    { user: SARAH, site: WILLOW, wide },
  );
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Today at Willow House" })).toBeVisible({ timeout: 20_000 });
}

const dock = (page: Page) => page.getByRole("navigation", { name: "Mobile" });
const active = (page: Page) => dock(page).locator('[aria-current="page"]');

async function openFromMore(page: Page, name: RegExp) {
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name }).click();
}

/** Scrolls the form past in steps; the action must never be under the nav. */
async function expectNeverCovered(page: Page, action: string) {
  const covered = await page.evaluate(async (label) => {
    const hits: string[] = [];
    let seen = 0;
    const button = [...document.querySelectorAll<HTMLElement>(".phone-form-actions button")].find((el) =>
      el.textContent?.includes(label),
    )!;
    const form = button.closest<HTMLElement>("form, .hub-inline-form")!;
    const start = form.getBoundingClientRect().top + scrollY - innerHeight + 260;
    const end = form.getBoundingClientRect().bottom + scrollY;
    for (let y = Math.max(0, start); y < end; y += 60) {
      scrollTo({ top: y, behavior: "instant" });
      await new Promise((done) => setTimeout(done, 40));
      const nav = document.querySelector(".msh-bottomnav, .msh-bottomnav-remnant")?.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) seen += 1;
      if (nav && box.bottom > nav.top && box.top < nav.bottom) hits.push(`${y}: ${box.top}-${box.bottom} vs ${nav.top}`);
    }
    return { hits, seen };
  }, action);
  expect(covered.seen).toBeGreaterThan(3);
  expect(covered.hits).toEqual([]);
}

for (const [name, size] of [["390px", PHONE], ["phone view on a wide window", WIDE]] as const) {
  test.describe(name, () => {
    test.use({ viewport: size });
    const wide = size === WIDE;

    test("T669/T670: the appointment form keeps its actions clear, in one column", async ({ page }) => {
      await signIn(page, wide);
      await openFromMore(page, /^Appointments/);
      await expect(active(page)).toHaveAttribute("aria-label", "More");
      const list = (await page.locator(".appointments-day").boundingBox())!;
      const calendar = (await page.locator(".appointments-calendar").boundingBox())!;
      expect(calendar.y).toBeGreaterThanOrEqual(list.y + list.height);
      await page.getByRole("button", { name: "Add appointment" }).click();
      // The bar steps aside while a field has focus; leave it to measure both.
      await expect(page.locator("form.appointment-form :focus")).toBeAttached();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expectNeverCovered(page, "Save appointment");
      const save = (await page.getByRole("button", { name: "Save appointment" }).boundingBox())!;
      expect(save.height).toBeGreaterThanOrEqual(48);
    });

    test("T669/T670: Post shift stays clear and the hub names its open section", async ({ page }) => {
      await signIn(page, wide);
      await page.evaluate(() => {
        window.location.hash = "#/hub/open-shifts";
      });
      await page.getByRole("button", { name: "Post coverage" }).click();
      await expect(page.getByRole("heading", { name: "Post coverage" })).toBeVisible();
      // The bar steps aside while a field has focus; leave it to measure both.
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await expect(active(page)).toHaveAttribute("aria-label", "More");
      await expect(hubSection(page)).toHaveText("Open Shifts");
      await expectNeverCovered(page, "Post shift");
    });
  });
}

test.describe("phone navigation", () => {
  test.use({ viewport: PHONE });

  test("T671: the menu's Scheduling, a reload and More all show one screen, marked", async ({ page }) => {
    await signIn(page);
    await openFromMore(page, /^Appointments/);
    await page.getByRole("button", { name: "Open navigation" }).click();
    await page.locator(".sidebar").getByRole("button", { name: "Scheduling", exact: true }).click();
    for (const step of ["menu", "reload"]) {
      if (step === "reload") await page.reload();
      await expect(page).toHaveURL(/#\/scheduling$/);
      await expect(page.locator(".msh-subheader strong")).toHaveText("Scheduling");
      await expect(active(page)).toHaveAttribute("aria-label", "More");
      await page.getByRole("button", { name: "More", exact: true }).click();
      const row = page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^Scheduling/ });
      await expect(row).toHaveAttribute("aria-current", "page");
      await expect(row).toContainText("You are here");
      await page.keyboard.press("Escape");
    }
    // Back steps to the page the menu was opened from.
    await page.goBack();
    await expect(page.locator(".breadcrumb strong")).toHaveText("Appointments");
  });

  test("T671: Notifications marks the bell, not More", async ({ page }) => {
    await signIn(page);
    await page.locator(".msh-bell").click();
    await expect(page.locator(".msh-subheader strong")).toHaveText("Notifications");
    await expect(active(page)).toHaveCount(0);
    await expect(page.locator(".msh-bell")).toHaveAttribute("aria-current", "page");
  });
});

test.describe("schedule header", () => {
  test.use({ viewport: WIDE });

  test("T672: the header names the picked house, and Home keeps its own", async ({ page }) => {
    await signIn(page, true);
    const house = page.locator(".msh-brand-home");
    await openFromMore(page, /^Scheduling/);
    await expect(house).toHaveText("• Willow House");
    await page.getByRole("combobox", { name: "House" }).click();
    await page.getByRole("option", { name: "Cedar House" }).click();
    await expect(house).toHaveText("• Cedar House");
    await page.getByRole("button", { name: "‹ Home", exact: true }).click();
    await expect(house).toHaveText("• Willow House");
    await expect(page.getByRole("heading", { name: "Today at Willow House" })).toBeVisible();
  });
});
