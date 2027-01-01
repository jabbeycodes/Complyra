import { test, expect, type Page } from "./fixtures";

/**
 * An administrator files a Critical event report with blanks. They are told
 * who can approve and close it, and are offered neither. An overdue report
 * says who was notified. Same on a phone-width window.
 */
async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
}

test("the reporter is told who can approve and close, and what is missing", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/event-reports/ger-showcase-harper-illness");
  await page.getByRole("button", { name: /^All event reports at/ }).click();
  await page.getByRole("button", { name: "New report" }).click();
  const form = page.locator(".ger-form");
  await form.getByLabel("Event type").selectOption("Medication issue");
  await form.getByLabel("Severity").selectOption("Critical");
  await form.getByLabel("What happened").fill("Wrong dose given.");
  const answer = (question: string, option: string) => form.getByRole("group", { name: question }).getByRole("radio", { name: option, exact: true }).check();
  await answer("What went wrong?", "Wrong dose");
  await form.getByLabel("Which medicine?").fill("Evening tablet");
  await answer("Any change in how they feel or act?", "No");
  await answer("Was a nurse or doctor told?", "No");
  await answer("Was the guardian or family told?", "No guardian or family");
  await form.getByLabel("Reporting staff name").fill("Sarah Mitchell");
  await form.getByLabel(/Electronic signature/).fill("Sarah Mitchell");
  await expect(form).toContainText("A Critical report needs immediate actions and witnesses before it is approved.");
  await form.getByRole("button", { name: "Save and submit" }).click();

  const report = page.locator(".ger-detail");
  await expect(report).toContainText("You reported this event, so someone else has to approve it.");
  await expect(report).toContainText(/Melissa Grant \(Program Manager\)/);
  await expect(report).toContainText("so someone else has to close it.");
  await expect(report).toContainText("Incomplete: no immediate actions or witnesses");
  await expect(report.getByRole("button", { name: "Approve" })).toHaveCount(0);
  await expect(report.getByRole("button", { name: "Take back to correct" })).toBeVisible();
  await expect(report.getByLabel("Follow-up status").locator('option[value="resolved"]')).toHaveAttribute("disabled", "");
});

test("an overdue report says who was notified, in the list and on the report", async ({ page }) => {
  await signIn(page);
  await page.goto("/#/event-reports/ger-showcase-harper-illness");
  const box = page.locator(".ger-escalation");
  await expect(box).toContainText("Overdue: approval");
  await expect(box).toContainText(/Notified: .*Melissa Grant.*, \w{3} \d+, \d+:\d{2} [AP]M\./);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(box).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole("button", { name: /^All event reports at/ }).click();
  await page.locator(".ger-filters").getByRole("button", { name: "Overdue" }).click();
  await expect(page.locator(".record-row").filter({ hasText: "Harper Soto" })).toContainText(/Overdue: approval\. Notified: /);
});
