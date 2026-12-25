import { test, expect, type Page } from "./fixtures";

/**
 * Partner retest of #547 and #563 (T772 to T776): the signature-sheet button,
 * one house staff count, a person in another home, and the chart's section
 * bar, which showed a slice of the heading passing above it.
 */
test.setTimeout(120_000);
const SHOTS = process.env.WALKTHROUGH_DIR;

async function signIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar, .msh-header").or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
}
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);
async function openEllis(page: Page) {
  await go(page, "#/individuals");
  await page.getByRole("button", { name: /Ellis Hart/ }).first().click();
  await expect(page.locator(".individual-chart .chart-section-nav")).toBeVisible({ timeout: 20_000 });
}
const noSideways = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

/** Everything the chart itself draws between the page header and the end of the section bar. */
const showsAroundBar = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector(".individual-chart .chart-section-nav")!.getBoundingClientRect();
    const header = document.querySelector(".topbar")!.getBoundingClientRect();
    const seen = new Set<string>();
    for (let y = Math.ceil(header.bottom) + 1; y < bar.bottom - 1; y += 2) {
      for (let x = bar.left + 1; x < bar.right - 1; x += 6) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !hit.closest(".chart-section-nav, .topbar")) seen.add(`${hit.tagName} "${hit.textContent?.trim().slice(0, 30)}" at ${Math.round(y)}`);
      }
    }
    return [...seen];
  });

for (const width of [320, 360, 390]) {
  test(`T776: at ${width}px no heading shows around the chart's section bar`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    await openEllis(page);
    const picker = page.locator(".chart-section-nav .section-picker");
    await picker.click();
    const rows = page.locator(".section-picker-row");
    const count = await rows.count();
    expect(count).toBeGreaterThan(8);
    await page.keyboard.press("Escape");
    for (let i = 1; i < count; i += 1) {
      await picker.click();
      const name = await rows.nth(i).locator(".section-picker-name").innerText();
      await rows.nth(i).click();
      await expect(page.locator(".section-picker-current strong")).toHaveText(name);
      const gap = () => page.evaluate(() => {
        const landed = document.activeElement!;
        return landed.closest(".individual-chart") && !landed.closest("nav")
          ? landed.getBoundingClientRect().top - document.querySelector(".chart-section-nav")!.getBoundingClientRect().bottom
          : -1;
      });
      await expect.poll(gap, { message: `${name} lands under the bar` }).toBeGreaterThan(0);
      expect(await showsAroundBar(page), name).toEqual([]);
    }
    // Plain scrolling: a heading passing the bar goes behind it whole.
    for (const index of [4, 8, 12]) {
      await page.locator(".individual-chart h2").nth(index).evaluate((heading) => {
        const header = document.querySelector(".topbar")!.getBoundingClientRect().bottom;
        window.scrollBy({ top: heading.getBoundingClientRect().top - header + 4, behavior: "instant" });
      });
      await expect.poll(() => showsAroundBar(page)).toEqual([]);
    }
    await noSideways(page);
    await page.screenshot({ path: `${SHOTS}/t776-chart-bar-${width}.png` });
  });

  test(`T772, T775: at ${width}px a sheet opens from a full-size button and a person in another home is found`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    const home = page.getByRole("heading", { name: /Today at/ });
    if (!(await home.isVisible())) await page.getByRole("button", { name: /Cedar House/ }).first().click();
    await expect(home).toBeVisible();
    await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "People", exact: true }).click();
    const search = page.getByLabel("Find an Individual by name");
    await expect(page.locator(".msh-people-count")).toContainText("Cedar House");
    await expect(page.locator(".msh-people-more")).toContainText("at your other homes");
    // Someone the desktop list shows and this home does not.
    const elsewhere = await page.evaluate(() => {
      const raw = Object.values(localStorage).find((value) => String(value).includes('"individuals"'))!;
      const { db } = JSON.parse(String(raw));
      const cedar = db.sites.find((site: { name: string }) => site.name === "Cedar House");
      const row = db.individuals.find((person: { agencyId: string; siteId: string; status?: string }) =>
        person.agencyId === cedar.agencyId && person.siteId !== cedar.id && person.status !== "discharged");
      return { name: row.fullName as string, home: db.sites.find((site: { id: string }) => site.id === row.siteId).name as string };
    });
    await expect(page.locator(".msh-people")).not.toContainText(elsewhere.name);
    await search.fill(elsewhere.name);
    const found = page.getByRole("region", { name: "At your other homes" }).getByRole("button");
    await expect(found).toContainText(elsewhere.name);
    await expect(found).toContainText(elsewhere.home);
    expect((await found.boundingBox())!.height).toBeGreaterThanOrEqual(48);
    await noSideways(page);
    await page.screenshot({ path: `${SHOTS}/t775-people-${width}.png` });
    await found.click();
    await expect(page.locator(".individual-chart")).toContainText(elsewhere.name, { timeout: 20_000 });

    await go(page, "#/acknowledgments");
    const open = page.locator(".ack-list").getByRole("button", { name: "Open sheet" }).first();
    await expect(open).toBeVisible();
    const box = (await open.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(48);
    expect(box.width).toBeGreaterThanOrEqual(48);
    // It looks like the button it is, not a small line of text.
    expect(await open.evaluate((el) => getComputedStyle(el).borderTopWidth)).not.toBe("0px");
    await noSideways(page);
    await page.screenshot({ path: `${SHOTS}/t772-sheets-${width}.png` });
    await open.click();
    await expect(page.locator(".ack-count-line")).toBeVisible();
  });
}

test("T773: the house page and its Training tab count someone assigned there from another house", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  const house = await page.evaluate(() => {
    const [key, raw] = Object.entries(localStorage).find(([, value]) => String(value).includes('"memberships"'))!;
    const saved = JSON.parse(String(raw));
    const { db } = saved;
    const cedar = db.sites.find((site: { name: string }) => site.name === "Cedar House");
    const helper = db.memberships.find((row: { agencyId: string; siteId: string | null; roleKey: string }) =>
      row.agencyId === cedar.agencyId && row.roleKey === "dsp" && row.siteId && row.siteId !== cedar.id &&
      !db.assignments.some((a: { userId: string; siteId: string; individualId: string | null }) => a.userId === (row as unknown as { userId: string }).userId && a.siteId === cedar.id && !a.individualId));
    db.assignments.push({ id: "t773-helper", agencyId: cedar.agencyId, userId: helper.userId, siteId: cedar.id, individualId: null, startsOn: "2026-01-01", endsOn: null });
    localStorage.setItem(key, JSON.stringify(saved));
    return { id: cedar.id as string, helper: db.profiles.find((row: { id: string }) => row.id === helper.userId).fullName as string };
  });
  await page.reload();
  await expect(page.locator(".topbar, .msh-header").or(page.getByText("Select your home")).first()).toBeVisible({ timeout: 30_000 });
  await go(page, `#/sites/${house.id}`);
  await page.getByRole("tab", { name: /Training/ }).click();
  const panel = page.getByLabel("Staff training and readiness");
  const staff = page.locator(".site-hero-stat", { hasText: /Staff$/ }).locator("strong");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const count = await staff.innerText();
  await expect(panel).toContainText(new RegExp(`\\d+ of ${count} staff (is|are) ready to work in-ratio at Cedar House\\.`));
  await expect(panel).toContainText(house.helper);
  await expect(panel.locator(".inhome-plan-counts")).toContainText(/Ellis Hart: \d+ of \d+ staff asked to sign ha(s|ve) signed\./);
  expect((await panel.getByRole("button", { name: "Open sheets on the Training page" }).boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await noSideways(page);
  await panel.screenshot({ path: `${SHOTS}/t773-site-training-390.png` });
  await panel.getByRole("button", { name: "Open sheets on the Training page" }).click();
  await expect(page.getByLabel("All staff training status")).toContainText(/\d+ of \d+ staff (is|are) cleared to work in-ratio\./);
});
