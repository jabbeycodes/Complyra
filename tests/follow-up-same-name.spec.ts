import { test, expect, reloadWithDemoEdit, type Page } from "./fixtures";

/**
 * Two Individuals share a name. On the Dashboard's "People to follow up" their
 * cards must say which is which, and "Show items" must narrow to that card's
 * person, in lists that say who it is. The Audit center's line about the filters that are on must too.
 */
test.setTimeout(60_000);
const NAME = "Same Name";
const LABEL = [`${NAME} · born Jan 1, 1978`, `${NAME} · born Feb 2, 1979`];
const PEOPLE = [0, 1] as const;

for (const view of ["desktop", "phone"] as const) {
  test.describe(view, () => {
    if (view === "phone") test.use({ viewport: { width: 390, height: 844 } });

    async function start(page: Page) {
      const ready = page.locator(view === "desktop" ? ".topbar" : ".msh-main");
      await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view === "desktop" ? "desktop" : "mobile");
      await page.goto("/");
      await page.getByLabel("Provider code").fill("EVERGREEN-MO");
      await page.getByLabel("Username").fill("sarah.mitchell");
      await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
      await page.getByRole("button", { name: "Sign in" }).click();
      await expect(ready).toBeVisible({ timeout: 30_000 });
      await reloadWithDemoEdit(page, (db, name) => {
        for (const id of ["101", "102"])
          db.individuals.find((row: { id: string }) => row.id.endsWith(`-000000000${id}`)).fullName = name;
      }, NAME);
      await expect(ready).toBeVisible({ timeout: 30_000 });
    }
    const go = (page: Page, address: string) => page.evaluate((to) => void (location.hash = `#/${to}`), address);

    /** The two cards, with the whole list open. */
    async function followUp(page: Page) {
      await start(page);
      await go(page, "dashboard");
      const list = page.locator("#dash-people");
      const cards = list.locator("li.dash-person").filter({ hasText: NAME });
      const more = list.getByRole("button", { name: /^Show all/ });
      await expect(list.locator("li.dash-person").first()).toBeVisible({ timeout: 30_000 });
      const showAll = async () => {
        if (await more.isVisible()) await more.click();
        await expect(cards).toHaveCount(2);
      };
      await showAll();
      return { list, cards, showAll };
    }

    test("People to follow up: each card says who it is", async ({ page }) => {
      const { cards } = await followUp(page);
      expect((await cards.locator("strong").allTextContents()).sort()).toEqual([...LABEL].sort());
      for (const label of LABEL) {
        const card = cards.filter({ hasText: label });
        await expect(card.locator("button.dash-row")).toHaveAccessibleName(new RegExp(`^${label} `));
        await expect(card.locator(".dash-person-focus")).toHaveAccessibleName(`Show only items for ${label}`);
      }
      expect(await sideways(page)).toBeLessThanOrEqual(0);
    });

    test("People to follow up: Show items narrows to that card's person", async ({ page }) => {
      const { list, cards, showAll } = await followUp(page);
      const panel = page.locator("section.compliance-scores");
      const open = page.locator(".dash-filter-foot p");
      const everything = (await open.textContent())!;
      const seen: string[] = [];
      for (const nth of PEOPLE) {
        const counts = (await cards.nth(nth).locator(".dash-person-counts").textContent())!;
        const total = [...counts.matchAll(/\d+/g)].reduce((sum, [n]) => sum + Number(n), 0);
        const show = cards.nth(nth).locator(".dash-person-focus");
        expect((await show.boundingBox())!.height, "a full-size tap target").toBeGreaterThanOrEqual(48);
        await show.click();

        await expect(list.locator("li.dash-person"), "the other one's card is gone").toHaveCount(1);
        await expect(cards.locator(".dash-person-counts")).toHaveText(counts);
        await expect(open).toHaveText(`1 filter on · ${total} open item${total === 1 ? "" : "s"} shown`);
        const label = (await cards.locator("strong").textContent())!;
        seen.push(label);
        // The tap scrolls to the lists, so their rows have to say who it is too.
        const named = await page.locator("#dash-overdue, #dash-duesoon, #dash-upcoming").locator(".dash-row strong").allTextContents();
        expect(named.length).toBeGreaterThan(0);
        expect([...new Set(named)]).toEqual([label]);
        await expect(panel).toContainText(`${label} at Cedar House: only items that belong to this person.`);
        await expect(page.getByLabel("Filter by person")).toHaveValue(label);
        expect(await sideways(page)).toBeLessThanOrEqual(0);

        // Both ways back show the two of them again.
        await (nth ? page.locator(".dash-clear") : panel.getByRole("button", { name: "Whole house" })).click();
        await expect(open).toHaveText(everything);
        await showAll();
      }
      expect(seen.sort()).toEqual([...LABEL].sort());
    });

    test("Audit center: the filters line says which one is chosen", async ({ page }) => {
      await start(page);
      await go(page, "audit-center");
      const filters = page.locator(".audit-filters");
      await filters.getByLabel("Due from").fill("2031-01-01");
      await filters.getByLabel("Due through").fill("2031-01-02");
      for (const nth of PEOPLE) {
        await filters.getByLabel("Individual").selectOption({ label: LABEL[nth] });
        await expect.soft(page.getByText("Showing only:")).toContainText(`Showing only: ${LABEL[nth]} · due `);
      }
    });
  });
}

const sideways = (page: Page) => page.evaluate(() => document.scrollingElement!.scrollWidth - innerWidth);
