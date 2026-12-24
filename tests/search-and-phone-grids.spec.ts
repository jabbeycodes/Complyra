import { test, expect, homePickerShown, type Page } from "./fixtures";

/**
 * T742–T744 (partner retest of #533, 2026-12-23): the chart's signature line
 * does not contradict its staff list, the mobile view's grids keep to the
 * column, and search text stays behind when the person moves on.
 */
test.setTimeout(90_000);
const chart = (n: number) => `#/plans/00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`;
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}
async function signInPhone(page: Page) {
  await signIn(page);
  if (await homePickerShown(page)) await page.getByRole("button", { name: /Cedar House/ }).first().click();
  await expect(page.getByRole("heading", { name: "Today at Cedar House" })).toBeVisible();
}

test.describe("desktop", () => {
  test("T742: a chart with assigned staff never says 0/0 assigned staff signed", async ({ page }) => {
    await signIn(page);
    await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
    await go(page, chart(2));
    await expect(page.locator("#chart-staff")).toContainText("items checked", { timeout: 20_000 });
    await expect(page.locator("#chart-pcsp")).toContainText("No staff have been asked to sign it yet");
    await expect(page.locator("main")).not.toContainText("assigned staff signed");
    await go(page, chart(1));
    await expect(page.locator("#chart-pcsp")).toContainText("1 of 4 staff asked to sign has signed");
  });

  test("T744: the top search leaves its text and count behind on a new page or chart", async ({ page }) => {
    await signIn(page);
    const search = page.getByLabel("Search people, homes, and requirements");
    const count = page.locator(".global-search [role=status]");
    await search.fill("cedar", { timeout: 30_000 });
    await expect(count).toHaveText(/\d+ results/);
    await page.locator(".sidebar").getByRole("button", { name: "Staff", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Staff", exact: true })).toBeVisible();
    await expect(search).toHaveValue("");
    await search.click();
    await expect(page.locator(".search-results")).toHaveCount(0);
    await expect(count).toHaveText("");

    await go(page, chart(1));
    await expect(page.locator("#chart-staff")).toBeVisible({ timeout: 20_000 });
    await search.fill("cedar");
    await expect(page.locator(".search-results")).toBeVisible();
    await go(page, chart(2));
    await expect(page.getByRole("heading", { name: "Morgan Pruitt", exact: true })).toBeVisible();
    await expect(page.locator(".search-results")).toHaveCount(0);
    await expect(search).toHaveValue("");
  });

  test("T744: Back does not filter the last list by the next page's search; a picked person still narrows Staff", async ({ page }) => {
    await signIn(page);
    const menu = page.locator(".sidebar");
    await menu.getByRole("button", { name: "Individuals", exact: true }).click({ timeout: 30_000 });
    await expect(page.locator(".person-card").first()).toBeVisible();
    await menu.getByRole("button", { name: "Staff", exact: true }).click();
    await page.getByLabel("Search staff").fill("no such person");
    await expect(page.getByText("No staff match your search")).toBeVisible();
    await page.goBack();
    await expect(page.getByLabel("Search individuals")).toHaveValue("");
    await expect(page.locator(".person-card").first()).toBeVisible();

    await page.getByLabel("Search people, homes, and requirements").fill("wilson");
    await page.locator(".search-results").getByRole("option", { name: /Wilson/ }).first().click();
    await expect(page.getByLabel("Search staff")).toHaveValue(/Wilson/);
    await expect(page.getByText("1 team member", { exact: true })).toBeVisible();
  });
});

for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
  test(`T744: the result count is the first line of the search panel and stays there (${viewport.width}px)`, async ({ page }) => {
    await page.setViewportSize(viewport);
    if (viewport.width === 390) {
      await signInPhone(page);
      await go(page, "#/individuals");
      await page.getByRole("button", { name: "Open search" }).click();
    } else await signIn(page);
    const field = page.getByLabel("Search people, homes, and requirements");
    await field.fill("cedar", { timeout: 30_000 });
    const panel = page.locator(".search-results");
    const shown = panel.locator(".search-count");
    await expect(shown).toHaveText(/^\d+ results shown$/);
    await expect(shown).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".global-search [role=status]")).toHaveText(await shown.innerText());
    await panel.evaluate((el) => Promise.all(el.getAnimations().map((run) => run.finished)));
    const offset = async () => (await shown.boundingBox())!.y - (await panel.boundingBox())!.y;
    expect(await offset()).toBeLessThan(4);
    const rowTop = (await panel.getByRole("option").first().boundingBox())!.y;
    expect(rowTop).toBeGreaterThan((await shown.boundingBox())!.y + (await shown.boundingBox())!.height - 1);
    if (viewport.width === 390) {
      expect(await panel.evaluate((el) => ((el.scrollTop = el.scrollHeight), el.scrollTop))).toBeGreaterThan(0);
      expect(await offset()).toBeLessThan(4);
    }
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/t744-${viewport.width}.png` });
    await field.fill("zzzz");
    await expect(panel).toContainText("No matching records");
    await expect(shown).toHaveCount(0);
  });
}

for (const { name, viewport, pick } of [
  { name: "390px", viewport: { width: 390, height: 844 }, pick: false },
  { name: "Mobile view on a 1280px window", viewport: { width: 1280, height: 800 }, pick: true },
]) {
  test.describe(name, () => {
    test.use({ viewport });
    test("T743: people cards, roles and forms fit the phone column, and so does the menu", async ({ page }) => {
      if (pick) await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "mobile"));
      await page.emulateMedia({ reducedMotion: "reduce" });
      await signInPhone(page);
      const left = Math.max(0, (viewport.width - 760) / 2);
      const right = viewport.width - left;
      for (const [hash, grid, inside] of [
        ["#/individuals", ".people-grid", ".person-card"],
        ["#/roles", ".role-layout", ".role-editor, .role-editor button"],
        ["#/audit-center", ".audit-filters", ".audit-filters select, .audit-filters input"],
        ["#/audit-me", ".cc-grid", ".cc-card"],
        ["#/mileage", ".mileage-form", ".mileage-form input, .mileage-form button"],
      ]) {
        await go(page, hash);
        const found = page.locator(`main ${grid}`).first();
        await expect(found, hash).toBeVisible({ timeout: 20_000 });
        expect(await found.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length), grid).toBe(1);
        const wide = await page.locator(inside).evaluateAll(
          (els, [min, max]) =>
            els
              .map((el) => ({ el, box: el.getBoundingClientRect() }))
              .filter(({ el, box }) => box.width > 0 && (box.left < min - 1 || box.right > max + 1 || (el.matches(".person-card, .role-editor") && el.scrollWidth > el.clientWidth + 1)))
              .map(({ el, box }) => `${el.className} ${Math.round(box.left)}..${Math.round(box.right)}`),
          [left, right],
        );
        expect(wide, hash).toEqual([]);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await page.getByRole("button", { name: "Open navigation" }).click();
      const menu = page.locator(".sidebar");
      await expect.poll(async () => Math.round((await menu.boundingBox())!.x)).toBe(left);
      const box = (await menu.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(right);
    });
  });
}
