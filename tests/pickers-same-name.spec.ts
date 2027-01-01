import { test, expect, reloadWithDemoEdit, type Page } from "./fixtures";
import type { Locator } from "@playwright/test";

/**
 * Two Individuals, and two staff, who share a name in one house. Every list a
 * person is picked from must say which is which, and typing the shared name
 * must offer both and hold the one picked.
 */
test.setTimeout(120_000);
const NAME = "Same Name";
const LABEL = [`${NAME} · born Jan 1, 1978`, `${NAME} · born Feb 2, 1979`];
const STAFF = "Same Staff";
const PEOPLE = [0, 1] as const;

async function start(page: Page, mode: "desktop" | "mobile" = "desktop", username = "sarah.mitchell") {
  if (mode === "mobile") await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((view) => localStorage.setItem("complyrer.viewMode", view), mode);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(mode === "desktop" ? ".topbar" : ".msh-main")).toBeVisible({ timeout: 30_000 });
  await reloadWithDemoEdit(page, (db, names) => {
    const last = (id: number) => (row: { id: string }) => row.id.endsWith(`-000000000${id}`);
    for (const id of [101, 102]) db.individuals.find(last(id)).fullName = names.person;
    for (const id of [203, 204]) db.profiles.find(last(id)).fullName = names.staff;
    // The demo ships with document reading off, which hides the upload form.
    db.agencyAiSettings = [{ agencyId: db.individuals.find(last(101)).agencyId, aiProcessingEnabled: true,
      model: "demo", serviceAccountVerifiedAt: null, vertexProjectId: null }];
  }, { person: NAME, staff: STAFF });
  await expect(page.locator(mode === "desktop" ? ".topbar" : ".msh-main")).toBeVisible({ timeout: 30_000 });
}
/** Opens a page from the sidebar. Some entries also carry a count ("Messages 1 unread"). */
const sidebar = (page: Page, name: string) =>
  page.locator(".sidebar").getByRole("button", { name: new RegExp(`^${name}( \\d+.*)?$`) }).click();

/** The options of the select whose label starts with these words. */
const list = (scope: Page | Locator, label: string) =>
  scope.locator("label").filter({ hasText: new RegExp(`^\\s*${label.replace(/[()]/g, "\\$&")}`) }).locator("select option");

/** The choices that carry the shared name, sorted, as someone reads them. */
async function told(choices: Locator, where: string, after = "") {
  const shared = choices.filter({ hasText: NAME });
  await expect(shared.first(), where).toBeAttached();
  const texts = (await shared.allTextContents()).map((text) => text.replace("✓", "").trim()).sort();
  expect.soft(texts, where).toEqual(LABEL.map((label) => label + after).sort());
}
async function staffTold(choices: Locator, where: string) {
  const shared = choices.filter({ hasText: STAFF });
  await expect(shared.first(), where).toBeAttached();
  const texts = await shared.allTextContents();
  expect.soft(texts.length, where).toBe(2);
  expect.soft(new Set(texts.map((text) => text.trim())).size, `${where}: two different choices`).toBe(2);
}

test("Dashboard: typing the shared name offers both, and picking one holds that one", async ({ page }) => {
  await start(page);
  await sidebar(page, "Dashboard");
  const box = page.getByLabel("Filter by person");
  // Not every option on the page: the filter's own menus have options too.
  const offered = page.locator(".suggestion-option");
  const panel = page.locator("section.compliance-scores");
  for (const nth of PEOPLE) {
    await box.fill(NAME);
    const choices = offered.filter({ hasText: NAME });
    await expect(choices).toHaveText([...LABEL]);
    expect((await choices.first().boundingBox())!.height, "a full-size tap target").toBeGreaterThanOrEqual(48);
    await choices.nth(nth).click();
    await expect(box).toHaveValue(LABEL[nth]);
    await expect(panel).toContainText(`${LABEL[nth]} at Cedar House: only items that belong to this person.`);
    await expect(offered).toHaveCount(0);
  }
  // By keyboard, and typing again starts a new search.
  await box.fill(NAME);
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(box).toHaveValue(LABEL[0]);
  await box.fill("Same");
  await expect(panel).toContainText("does not name exactly one Individual");
});

test("Appointments: the filter and the form both say which one", async ({ page }) => {
  await start(page);
  await sidebar(page, "Appointments");
  await page.getByRole("button", { name: "Add appointment" }).click();
  await told(list(page.locator("form.appointment-form"), "Individual"), "appointment form");
  await page.locator("form.appointment-form").getByRole("button", { name: "Cancel" }).click();
  const filters = page.getByRole("region", { name: "Appointment filters" });
  await filters.getByLabel("From date").fill("2026-01-01");
  await filters.getByLabel("To date").fill("2027-12-31");
  await filters.getByRole("button", { name: /More filters/ }).click();
  const box = filters.getByLabel("Filter by individual");
  const visits = page.locator(".appointment-card");
  await box.fill(NAME);
  const both = await visits.count();
  expect(both).toBeGreaterThan(1);
  const each: number[] = [];
  for (const nth of PEOPLE) {
    await box.fill(NAME);
    await page.getByRole("option", { name: LABEL[nth] }).click();
    await expect(box).toHaveValue(LABEL[nth]);
    each.push(await visits.count());
  }
  expect(each[0] + each[1], "each visit belongs to one of the two").toBe(both);
  expect(Math.min(...each)).toBeGreaterThan(0);
});

test("Desktop forms and filters: each list of Individuals says which one", async ({ page }) => {
  await start(page);
  await sidebar(page, "Document upload");
  await told(list(page.locator(".doc-form"), "Individual"), "Document upload");

  await sidebar(page, "Report Library");
  await told(list(page.getByRole("region", { name: "Print for" }), "Individual for all reports"), "Print for");
  await page.getByLabel("Home for all reports").selectOption({ label: "Cedar House" });
  await told(list(page.locator(".report-card").filter({ hasText: "Clinician monthly packet" }), "Individual"), "a report");

  await sidebar(page, "Delegations");
  await page.getByRole("button", { name: "RN delegation forms" }).click();
  await page.getByRole("button", { name: "New delegation" }).click();
  await page.locator(".delegation-editor select").first().selectOption({ label: "Cedar House" });
  await told(list(page.locator(".delegation-editor"), "Individual"), "New delegation");

  await sidebar(page, "Mileage");
  if (await page.locator("select").filter({ hasText: "Cedar House" }).count())
    await page.locator("select").filter({ hasText: "Cedar House" }).first().selectOption({ label: "Cedar House" });
  await told(page.locator(".mileage-rider"), "Mileage riders");

  await sidebar(page, "Messages");
  await page.getByRole("button", { name: "New conversation" }).first().click();
  await told(list(page, "About an Individual (optional)"), "New conversation");

  await sidebar(page, "Training");
  await page.getByRole("button", { name: "Assign training", exact: true }).click();
  const assign = page.getByRole("dialog", { name: "Assign training" });
  await told(list(assign, "Individual (adds section 6 for this person)"), "Assign training");
  await staffTold(list(assign, "Staff member"), "Assign training, staff");
  await page.keyboard.press("Escape");

  await page.getByLabel("Search people, homes, and requirements").fill(NAME);
  await told(page.locator(".search-results button strong"), "Search");
});

test("Audit center: the Staff member filter lists only that one's requirements", async ({ page }) => {
  await start(page);
  await sidebar(page, "Audit center");
  const filters = page.locator(".audit-filters");
  await filters.getByLabel("Due from").fill("2026-01-01");
  await filters.getByLabel("Due through").fill("2026-12-31");
  const staff = filters.getByLabel("Staff member");
  await staffTold(staff.locator("option"), "Staff member filter");
  const own = [["Acknowledge updated PCSP"], ["Renew medication delegation"]];
  for (const nth of PEOPLE) {
    // By place in the list, so the test does not depend on what the options say.
    await staff.locator("option").filter({ hasText: STAFF }).nth(nth).evaluate((option: HTMLOptionElement) => {
      const select = option.closest("select")!;
      select.selectedIndex = option.index;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await expect.soft(page.getByRole("button", { name: own[nth][0], exact: true })).toBeVisible();
    await expect.soft(page.getByRole("button", { name: own[1 - nth][0], exact: true })).toHaveCount(0);
  }
});

test("Requirements: editing one keeps the person responsible for it", async ({ page }) => {
  await start(page);
  await sidebar(page, "Requirements");
  // The second of the two owns this one; the name alone finds the first.
  await page.getByRole("button", { name: "Renew medication delegation", exact: true }).first().click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const owner = page.getByRole("dialog", { name: "Correct requirement" }).locator("select").first();
  await staffTold(owner.locator("option"), "Responsible person");
  await expect(owner).toHaveValue("00000000-0000-4000-8000-000000000204");
});

test("Desktop staff lists say which one: messages, schedule, reports", async ({ page }) => {
  await start(page);
  await sidebar(page, "Messages");
  await page.getByRole("button", { name: "New conversation" }).first().click();
  await staffTold(page.locator(".message-contact-list label"), "New conversation, staff");

  await sidebar(page, "Scheduling");
  await page.getByLabel("Filter by program site").selectOption("Cedar House");
  await page.getByRole("button", { name: "Add someone" }).first().click();
  await staffTold(page.getByLabel("Who is working").locator("option"), "Schedule");
  await page.keyboard.press("Escape");
  await expect(page.locator(".modal-backdrop")).toHaveCount(0);

  await sidebar(page, "Report Library");
  await staffTold(list(page.locator(".report-card"), "Staff member"), "a staff report");
});

test("Medication orders: the new order picker says which one", async ({ page }) => {
  await start(page, "desktop", "cameron.price");
  await sidebar(page, "Medication orders");
  await page.getByRole("button", { name: "New order", exact: true }).click();
  await told(list(page, "Individual"), "New order", " · Cedar House");
});

test("Phone: the people list and the event report say which one", async ({ page }) => {
  await start(page, "mobile", "alex.morgan");
  await page.getByRole("button", { name: "Find a person" }).click();
  await told(page.locator(".msh-person-row strong"), "Individuals");
  for (const row of await page.locator(".msh-person-row").all())
    expect((await row.boundingBox())!.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.evaluate(() => { location.hash = "#/event-reports"; });
  await page.getByRole("button", { name: "File an incident report" }).click();
  await page.locator("label").filter({ hasText: /^Individual/ }).getByRole("combobox").click();
  await told(page.getByRole("option"), "Event report");
});

test("Audit center: the line about the filters that are on says which staff member", async ({ page }) => {
  await start(page);
  await sidebar(page, "Audit center");
  const filters = page.locator(".audit-filters");
  await filters.getByLabel("Due from").fill("2031-01-01");
  await filters.getByLabel("Due through").fill("2031-01-02");
  const staff = filters.getByLabel("Staff member");
  for (const nth of PEOPLE) {
    const option = staff.locator("option").filter({ hasText: STAFF }).nth(nth);
    const label = (await option.textContent())!.trim();
    await staff.selectOption((await option.getAttribute("value"))!);
    await expect.soft(page.getByText("Showing only:")).toContainText(`Showing only: ${label} · due `);
  }
});

test("Dashboard: Show items on a staff card holds that one of two who share the name", async ({ page }) => {
  await start(page);
  await sidebar(page, "Dashboard");
  const people = page.locator("#dash-people");
  const cards = people.locator("li.dash-person").filter({ hasText: STAFF });
  const box = page.getByLabel("Filter by person");
  const more = people.getByRole("button", { name: /^Show all/ });
  await expect(people.locator("li.dash-person").first()).toBeVisible({ timeout: 30_000 });
  const held: string[] = [];
  for (const nth of PEOPLE) {
    if (await more.isVisible()) await more.click();
    await expect(cards).toHaveCount(2);
    const counts = (await cards.nth(nth).locator(".dash-person-counts").textContent())!;
    await cards.nth(nth).locator(".dash-person-focus").click();
    await expect(people.locator("li.dash-person"), "the other one's card is gone").toHaveCount(1);
    await expect(cards.locator(".dash-person-counts")).toHaveText(counts);
    held.push(await box.inputValue());
    await page.locator(".dash-clear").click();
  }
  expect(new Set(held).size, "the Person box says which one").toBe(2);
});
