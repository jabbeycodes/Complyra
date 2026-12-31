import { test, expect, type Page } from "./fixtures";
import { confirmAdmit, fillAdmissionEssentials } from "./admission-intake";

/**
 * Charts opened by name, so with two Individuals of the same name every link,
 * even an address holding the second one's ID, opened the first one's chart.
 */
test.setTimeout(180_000);
const NAME = "Same Name";
const FIRST = { site: "North House", born: "1990-05-05", dob: /May 5, 1990|05\/05\/1990|1990-05-05/ };
const SECOND = { site: "South House", born: "1971-02-03", dob: /Feb(ruary)? 3, 1971|02\/03\/1971|1971-02-03/ };

async function signIn(page: Page) {
  await page.addInitScript(() => {
    if (!localStorage.getItem("complyrer.viewMode")) localStorage.setItem("complyrer.viewMode", "desktop");
  });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
}

const sidebar = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name, exact: true }).click();
const card = (page: Page, site: string) => page.locator("button.person-card").filter({ hasText: NAME }).filter({ hasText: site });

/** The demo's own homes are full, so each person gets a new one. */
async function addHome(page: Page, name: string) {
  await sidebar(page, "Sites & programs");
  await page.getByRole("button", { name: "Add a site" }).click();
  const dialog = page.getByRole("dialog", { name: "Add a program site" });
  await dialog.getByLabel("Site name").fill(name);
  await dialog.getByLabel("Address").fill("1 Example Way");
  await dialog.getByRole("button", { name: "Create site" }).click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
}

async function admit(page: Page, who: typeof FIRST) {
  await sidebar(page, "Individuals");
  await page.getByRole("button", { name: "Add an individual" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Add an individual" });
  await dialog.getByRole("tab", { name: /Add by hand/ }).click();
  await dialog.getByLabel("Legal name").fill(NAME);
  await dialog.getByLabel("Date of birth").fill(who.born);
  await dialog.getByLabel("Program site").selectOption({ label: who.site });
  await fillAdmissionEssentials(dialog);
  await dialog.getByRole("button", { name: "Add Individual", exact: true }).click();
  await confirmAdmit(page);
  await onChart(page, who, "intake");
}

/** The chart on screen is this person's: their date of birth, and not the other's. (Soft: each way in reports for itself.) */
async function onChart(page: Page, who: typeof FIRST, from: string) {
  const chart = page.locator(".individual-chart");
  await expect(chart.getByRole("heading", { level: 1, name: NAME })).toBeVisible({ timeout: 20_000 });
  await expect.soft(chart, from).toContainText(who.dob);
  await expect.soft(chart, from).not.toContainText(who === FIRST ? SECOND.dob : FIRST.dob);
}

/** Admits both, and returns their IDs as the appointment form's Individual list has them. */
async function admitBoth(page: Page) {
  await addHome(page, FIRST.site);
  await addHome(page, SECOND.site);
  await admit(page, FIRST);
  await admit(page, SECOND);
  await sidebar(page, "Appointments");
  await page.getByRole("button", { name: "Add appointment" }).click();
  const options = page.locator("form.appointment-form").getByLabel("Individual").locator("option").filter({ hasText: NAME });
  await expect(options).toHaveCount(2);
  const [first, second] = await options.evaluateAll((all) => all.map((option) => (option as HTMLOptionElement).value));
  return { first, second };
}

test("desktop: intake, the list, an address, a reload, search and the house each open the one chosen", async ({ page }) => {
  await signIn(page);
  const { first, second } = await admitBoth(page);

  for (const [who, id] of [[SECOND, second], [FIRST, first]] as const) {
    await sidebar(page, "Individuals");
    await card(page, who.site).click();
    await onChart(page, who, "the list");
    expect.soft(new URL(page.url()).hash, "the address").toBe(`#/plans/${id}`);
    await page.reload();
    await onChart(page, who, "a reload");
  }
  // Straight from one to the other: the first one's chart does not stay up.
  await page.evaluate((hash) => void (window.location.hash = hash), `#/plans/${second}`);
  await onChart(page, SECOND, "an address");
  await page.goBack();
  await onChart(page, FIRST, "Back");

  await page.getByLabel("Search people, homes, and requirements").fill(NAME);
  await page.locator(".topbar").getByRole("option").or(page.locator(".topbar").getByRole("button"))
    .filter({ hasText: NAME }).filter({ hasText: SECOND.site }).first().click();
  await onChart(page, SECOND, "search");

  // From the house, and Back returns to that house.
  await sidebar(page, "Sites & programs");
  await page.getByRole("article", { name: "South House. Open site." }).click();
  await page.locator("button.site-hero-person").click();
  await onChart(page, SECOND, "the house");
  await page.getByRole("button", { name: /^Back to South House/ }).first().click();
  await expect(page.locator("button.site-hero-person").first()).toBeVisible();
});

test("an appointment, and its notice on the bell, open the one it is for", async ({ page }) => {
  await signIn(page);
  const { second } = await admitBoth(page);
  const form = page.locator("form.appointment-form");
  await form.getByLabel("Individual").selectOption(second);
  await form.getByLabel("Date").fill("2026-09-13");
  await form.getByLabel("Start").fill("14:00");
  await form.getByLabel("End").fill("15:00");
  await form.getByLabel("Consultant").fill("Dr. Second");
  await form.getByRole("button", { name: "Save appointment" }).click();
  await expect(page.getByText(/Saved: Dr\. Second/)).toBeVisible();
  await page.locator(".appointment-card").filter({ hasText: "Dr. Second" }).getByRole("button", { name: NAME }).click();
  await onChart(page, SECOND, "an appointment");
  await page.getByRole("button", { name: "Back to Appointments" }).first().click();
  await expect(page).toHaveURL(/#\/appointments$/);

  // The visit is within a day, so signing in again reminds its scheduler.
  await page.reload();
  await page.getByRole("button", { name: /notifications/i }).first().click();
  await page.getByRole("dialog", { name: "Notifications" }).getByText(new RegExp(`${NAME} sees Dr. Second`)).first().click();
  await onChart(page, SECOND, "a notice");
  await expect(page.getByRole("tab", { name: "Appointments", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#health-panel-appointments").getByRole("heading", { name: "Dr. Second" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to individuals" })).toBeVisible();
});

test("phone: the People list opens the one chosen", async ({ page }) => {
  await signIn(page);
  await admitBoth(page);
  await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("about:blank");
  await page.goto("/");
  await page.getByRole("button", { name: new RegExp(SECOND.site) }).first().click();
  await expect(page.locator(".msh-main")).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => { window.location.hash = "#/people"; });
  await page.locator(".msh-main").getByRole("button").filter({ hasText: NAME }).first().click();
  await onChart(page, SECOND, "the phone");
});

for (const view of ["desktop", "phone"] as const) {
  test(`${view}: New order opens the order form on the chart of the one chosen`, async ({ page }) => {
    await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view === "phone" ? "mobile" : "desktop");
    if (view === "phone") await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await page.getByLabel("Provider code").fill("EVERGREEN-MO");
    await page.getByLabel("Username").fill("cameron.price");
    await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByLabel("Username")).toBeHidden({ timeout: 30_000 });

    const picker = page.getByRole("combobox", { name: "Individual", exact: true });
    const newOrder = page.getByRole("button", { name: "New order", exact: true });
    await page.evaluate(() => { window.location.hash = "#/medication-orders"; });
    await newOrder.click();
    const ids = await picker.locator("option:not([value=''])").evaluateAll((all) => all.slice(0, 2).map((option) => (option as HTMLOptionElement).value));
    expect(ids).toHaveLength(2);
    // Two of the nurse's own people now share a name, and differ by date of birth.
    await page.evaluate(({ ids, name, born }) => {
      const key = Object.keys(localStorage).find((k) => localStorage.getItem(k)!.startsWith('{"db"'))!;
      const store = JSON.parse(localStorage.getItem(key)!);
      for (const row of store.db.individuals) {
        if (ids.includes(row.id)) Object.assign(row, { fullName: name, dateOfBirth: born[ids.indexOf(row.id)] });
      }
      localStorage.setItem(key, JSON.stringify(store));
    }, { ids, name: NAME, born: [FIRST.born, SECOND.born] });
    await page.reload();

    for (const [who, id] of [[SECOND, ids[1]], [FIRST, ids[0]]] as const) {
      await newOrder.click();
      await expect(picker.locator("option").filter({ hasText: NAME })).toHaveCount(2);
      await picker.selectOption(id);
      await page.getByRole("button", { name: "Open order form" }).click();
      await expect(page.getByRole("form", { name: "New medication order" }).getByLabel("Medication name (required)")).toBeFocused();
      expect.soft(new URL(page.url()).hash, "the address").toBe(`#/plans/${id}`);
      await onChart(page, who, "New order");
      await page.getByRole("button", { name: "Back to Medication orders" }).first().click();
      await expect(page).toHaveURL(/#\/medication-orders$/);
    }
  });
}
