import { test, expect, type Page } from "./fixtures";

/**
 * Three small phone faults at 320, 360 and 390px: the mark on an Individual's
 * readiness chip sat on the first letter; the Dashboard's Person field ran
 * into its card's edge; and Add shift cut "Open shift (unassigned)" short.
 */
test.setTimeout(120_000);
const WIDTHS = [[320, 568], [360, 640], [390, 844]] as const;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".msh-main")).toBeVisible({ timeout: 60_000 });
}
const go = (page: Page, address: string) => page.evaluate((to) => void (location.hash = `#/${to}`), address);
const sideways = (page: Page) => page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth);

for (const [width, height] of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height } });

    test("the mark on a readiness chip stands clear of its words", async ({ page }) => {
      await signIn(page);
      await go(page, "individuals");
      const chip = page.locator(".individual-readiness-badge", { hasText: "Items overdue" }).first();
      await expect(chip).toBeVisible({ timeout: 30_000 });
      // Measured on the drawn glyphs: the mark's own box can be narrower than the mark.
      const gap = await chip.evaluate((element) => {
        const drawn = (node: Node) => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect();
        };
        const mark = drawn(element.querySelector("[aria-hidden]")!);
        const words = drawn([...element.childNodes].find((node) => node.nodeType === Node.TEXT_NODE)!);
        return words.left - mark.right;
      });
      expect(gap).toBeGreaterThanOrEqual(3);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("the Dashboard's Person field stops at its card's padding", async ({ page }) => {
      await signIn(page);
      await go(page, "dashboard");
      const field = page.locator(".dash-filter-search");
      await expect(field).toBeVisible({ timeout: 30_000 });
      const edges = await field.evaluate((element) => {
        const card = element.closest(".dash-filters")!.getBoundingClientRect();
        const box = element.getBoundingClientRect();
        return { left: box.left - card.left, right: card.right - box.right, height: box.height };
      });
      expect(edges.right).toBeGreaterThanOrEqual(edges.left - 1);
      expect(edges.height).toBeGreaterThanOrEqual(48);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("Add shift shows \"Open shift (unassigned)\" in full", async ({ page }) => {
      await signIn(page);
      await go(page, "hub/team-schedule");
      await page.getByRole("button", { name: "Add shift", exact: true }).first().click();
      const trigger = page.locator(".hub-shift-form label", { hasText: "Assign to" }).locator(".app-select-trigger");
      const value = trigger.locator(".app-select-value-stack > :not(.app-select-sizer)");
      await expect(value).toHaveText("Open shift (unassigned)");
      expect(await value.evaluate((element) =>
        element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight + 1)).toBe(true);
      expect((await trigger.boundingBox())!.height).toBeGreaterThanOrEqual(48);
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });
  });
}
