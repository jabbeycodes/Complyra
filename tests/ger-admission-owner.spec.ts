import { test, expect, type Page } from "./fixtures";

/**
 * T777: from an event report (GER) to the person's ISP admission owner and
 * back, with the assigned person named, told and shown. Same path on a phone.
 */
const REPORT = "/#/event-reports/ger-showcase-harper-illness";

async function openReport(page: Page, view: "desktop" | "phone") {
  if (view === "desktop") {
    await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  }
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar").or(page.getByRole("button", { name: /^Notifications/ })).first()).toBeVisible({ timeout: 20_000 });
  await page.goto(REPORT);
  await expect(page.locator(".ger-detail").getByRole("heading", { name: "Illness — Harper Soto" })).toBeVisible({ timeout: 20_000 });
}

async function handOff(page: Page) {
  const report = page.locator(".ger-detail");
  await expect(report.locator(".ger-handoff")).toContainText("no one named yet");
  const picker = report.getByLabel("Assigned manager");
  await picker.selectOption({ label: "Melissa Grant — Program Manager" });
  await report.getByRole("button", { name: /^Save/ }).first().click();
  await expect(report.locator(".ger-notices")).toContainText(/Assigned by Sarah Mitchell: Melissa Grant told /);

  const chartLink = report.getByRole("link", { name: "Open chart: Harper Soto" });
  await expect(chartLink).toHaveCSS("color", "rgb(36, 30, 24)");
  expect((await chartLink.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  await chartLink.click();
  const card = page.locator("#chart-admission-owner");
  await expect(card).toBeInViewport({ timeout: 20_000 });
  await expect(card.locator(".owner-needed")).toHaveText("Needs an owner");
  await expect(card.locator(".owner-needed")).toHaveCSS("color", "rgb(143, 82, 55)");
  await card.getByLabel("Who is responsible?").selectOption({ label: "Melissa Grant — Program Manager" });
  await card.getByRole("button", { name: "Save owner" }).click();
  await expect(card.locator(".owner-name")).toContainText("Melissa Grant");
  await expect(card).toContainText(/Chosen by Sarah Mitchell\. Told /);
  await expect(card.locator(".owner-reports")).toContainText("Assigned to Melissa Grant");
  return card;
}

test("a manager hands an event report to a program manager and names the admission owner", async ({ page }) => {
  await openReport(page, "desktop");
  const card = await handOff(page);
  await card.locator(".owner-reports a").filter({ hasText: "Illness" }).click();
  await expect(page.locator(".ger-handoff")).toContainText("ISP admission owner: Melissa Grant");
});

test("the same handoff works on a phone with full-size targets", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openReport(page, "phone");
  const card = await handOff(page);
  await card.getByRole("button", { name: "Change owner" }).click();
  for (const target of await card.locator("a, button, select").all()) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  // Scrolled to the end, the last control clears the bottom bar.
  const last = card.locator(".owner-reports a").last();
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(page.locator(".ger-handoff")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
