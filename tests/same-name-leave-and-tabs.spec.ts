import { test, expect, reloadWithDemoEdit, type Page } from "./fixtures";

/**
 * Two people of one name, with the two things main does around every page: a
 * half-typed entry asks before it is left, and a save reaches the other tabs.
 * Both must act on the person picked, by ID.
 */
test.setTimeout(120_000);
const NAME = "Same Name";
const STAFF = "Same Staff";
const SECOND = `${NAME} · born Feb 2, 1979`;
const TASK = "Renew medication delegation";
const chart = (id: number) => `#/plans/00000000-0000-4000-8000-000000000${id}`;
const staffId = (id: number) => `00000000-0000-4000-8000-000000000${id}`;

const sidebar = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
const go = (page: Page, hash: string) => page.evaluate((to) => void (location.hash = to), hash);

async function start(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await reloadWithDemoEdit(page, (db, names) => {
    const last = (id: number) => (row: { id: string }) => row.id.endsWith(`-000000000${id}`);
    for (const id of [101, 102]) db.individuals.find(last(id)).fullName = names.person;
    for (const id of [203, 204]) db.profiles.find(last(id)).fullName = names.staff;
  }, { person: NAME, staff: STAFF });
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
}

/** A second tab of the same sign-in. `kept` is lost if it ever reloads. */
async function secondTab(page: Page) {
  const other = await page.context().newPage();
  await other.clock.setFixedTime(new Date("2026-09-12T17:00:00.000Z"));
  await other.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await other.goto("/");
  await expect(other.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await other.evaluate(() => { document.documentElement.dataset.kept = "yes"; });
  return other;
}
const neverReloaded = (page: Page) => expect(page.locator("html")).toHaveAttribute("data-kept", "yes");

test("searching for the other person of that name asks first, then opens the one picked", async ({ page }) => {
  await start(page);
  await go(page, chart(101));
  const widget = page.locator(".health-track-widget");
  await widget.getByRole("tab", { name: "Weight", exact: true }).click();
  const weight = widget.getByLabel("Weight (lb)");
  await weight.fill("154.5");
  const question = page.getByRole("alertdialog", { name: "Discard this entry?" });
  const pickSecond = async () => {
    await page.getByLabel("Search people, homes, and requirements").fill(NAME);
    await page.locator(".search-results button").filter({ hasText: SECOND }).click();
    await expect(question).toBeVisible();
  };

  await pickSecond();
  await question.getByRole("button", { name: "Keep editing" }).click();
  await expect(page.locator(".modal-backdrop")).toHaveCount(0);
  await expect(weight).toHaveValue("154.5");
  expect(await page.evaluate(() => location.hash)).toBe(chart(101));

  await pickSecond();
  await question.getByRole("button", { name: "Discard entry" }).click();
  await expect(page.locator(".individual-chart")).toContainText("1979-02-02");
  expect(await page.evaluate(() => location.hash)).toBe(chart(102));
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("an allergy saved for one in another tab shows on that one's chart only", async ({ page }) => {
  await start(page);
  await go(page, chart(102));
  const second = await secondTab(page);
  const first = await secondTab(page);
  await go(second, chart(102));
  await go(first, chart(101));
  const card = (tab: Page) => tab.locator(".allergy-card");
  for (const tab of [page, second, first]) await expect(card(tab)).toBeVisible();

  await card(page).getByRole("button", { name: "Edit allergies" }).click();
  const editor = page.getByRole("form", { name: "Edit allergies" });
  await editor.getByRole("button", { name: "Add allergen" }).click();
  await editor.getByLabel("Allergen").last().fill("Testberry");
  // So the absence below is not just a tab that has not heard yet.
  await first.evaluate(() => {
    new BroadcastChannel("complyrer-saved").onmessage = () => { document.documentElement.dataset.heard = "yes"; };
  });
  await editor.getByRole("button", { name: "Save allergies" }).click();
  await expect(card(second)).toContainText("Testberry (active)");
  await expect(first.locator("html")).toHaveAttribute("data-heard", "yes");
  await expect(card(first)).not.toContainText("Testberry");
  // Once the first tab has certainly read again, it still is not there.
  await go(first, chart(102));
  await expect(card(first)).toContainText("Testberry (active)");
  await go(first, chart(101));
  await expect(first.locator(".individual-chart")).toContainText("1978-01-01");
  await expect(card(first)).not.toContainText("Testberry");
  await neverReloaded(second);
  await neverReloaded(first);
});

test("a requirement handed to the other of that name in another tab moves between their Audit center lists", async ({ page }) => {
  await start(page);
  const other = await secondTab(page);
  await sidebar(other, "Audit center");
  const filters = other.locator(".audit-filters");
  await filters.getByLabel("Due from").fill("2026-01-01");
  await filters.getByLabel("Due through").fill("2026-12-31");
  const staff = filters.getByLabel("Staff member");
  const row = other.getByRole("button", { name: TASK, exact: true });
  await staff.selectOption(staffId(204));
  await expect(row).toBeVisible();

  await sidebar(page, "Requirements");
  await page.getByRole("button", { name: TASK, exact: true }).first().click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("dialog", { name: "Correct requirement" });
  await expect(edit.getByLabel("Owner")).toHaveValue(staffId(204));
  await edit.getByLabel("Owner").selectOption(staffId(203));
  await edit.getByRole("button", { name: "Save correction" }).click();
  await expect(edit).toHaveCount(0);

  await expect(row).toHaveCount(0);
  await expect(staff).toHaveValue(staffId(204));
  await staff.selectOption(staffId(203));
  await expect(row).toBeVisible();
  await neverReloaded(other);
});
