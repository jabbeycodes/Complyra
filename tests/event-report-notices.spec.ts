import { test, expect, type Page } from "./fixtures";

/**
 * T663: a notice about an event report (GER) opens that report on its own
 * page, under its home, from any page and on a phone; the tray folds consent
 * notices and scrolls as one list.
 */
async function signIn(page: Page, view: "desktop" | "phone") {
  if (view === "desktop") {
    await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  }
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

const report = (page: Page) => page.locator(".ger-detail");

test("an overdue event notice opens that report under its home, and survives reload", async ({ page }) => {
  await signIn(page, "desktop");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.locator(".sidebar").getByRole("button", { name: "Scheduling", exact: true }).click();
  await page.locator(".notif-bell").click();
  const notice = page
    .locator(".notif-group-main, .notif-row")
    .filter({ hasText: "Event approval overdue" })
    .filter({ hasText: "Harper Soto" })
    .first();
  await expect(notice).toContainText("Event report (GER)");
  await notice.click();

  await expect(page).toHaveURL(/#\/event-reports\/ger-showcase-harper-illness$/);
  await expect(page.getByRole("heading", { level: 1, name: "Event report (GER)" })).toBeVisible();
  await expect(report(page).getByRole("heading", { name: "Illness — Harper Soto" })).toBeFocused();
  await expect(report(page)).toContainText("Overdue:");
  const trail = page.locator(".breadcrumb");
  await expect(trail).toContainText("Sites & programs");
  await expect(trail).toContainText("Willow House");
  await expect(trail).not.toContainText("Scheduling");

  await page.reload();
  await expect(report(page).getByRole("heading", { name: "Illness — Harper Soto" })).toBeVisible({ timeout: 20_000 });
  await expect(trail).toContainText("Willow House");

  await page.getByRole("button", { name: "All event reports at Willow House" }).click();
  await expect(page.getByRole("tab", { name: "Event reports (GER)" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tab", { name: "Event reports (GER)" })).toBeInViewport();
  await page.goBack();
  await expect(report(page).getByRole("heading", { name: "Illness — Harper Soto" })).toBeVisible();
});

test("a report that is gone says so instead of showing an empty page", async ({ page }) => {
  await signIn(page, "desktop");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.goto("/#/event-reports/no-such-report");
  await expect(page.getByText("This event report is not available")).toBeVisible();
});

test("the tray folds consent notices and keeps every row whole", async ({ page }) => {
  await signIn(page, "desktop");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.locator(".notif-bell").click();
  const heads = page.locator(".notif-list > li");
  await expect(heads.filter({ hasText: "Consents need attention" })).toHaveCount(1);
  await expect(heads.filter({ hasText: "Consent needs attention" }).filter({ hasNotText: "Consents need attention" })).toHaveCount(0);
  // One scroll area: the list ends before "Open priorities" begins, and no
  // row runs past the dialog's edge.
  const box = await page.evaluate(() => {
    const list = document.querySelector(".notif-list")!;
    const last = list.lastElementChild!.getBoundingClientRect();
    const title = document.querySelector(".notif-priorities-title")!.getBoundingClientRect();
    const body = document.querySelector(".modal-body")!;
    return { lastBottom: last.bottom, titleTop: title.top, inner: list.scrollHeight - list.clientHeight, wide: body.scrollWidth - body.clientWidth };
  });
  expect(box.lastBottom).toBeLessThanOrEqual(box.titleTop);
  expect(box.inner).toBeLessThanOrEqual(1);
  expect(box.wide).toBeLessThanOrEqual(0);
});

test("on a phone the notice opens the report without sideways scrolling", async ({ page }) => {
  // The sample store writes deadline notices when event reports are read, so
  // the office reads them first; then the same person picks up the phone.
  await signIn(page, "phone");
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await page.locator(".notif-bell").click();
  await expect(page.locator(".notif-list")).toContainText("Event approval overdue");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await page.getByRole("button", { name: /^Notifications/ }).first().click();
  await page.locator(".msh-row").filter({ hasText: "Event approval overdue" }).filter({ hasText: "Harper Soto" }).first().click();
  await expect(page).toHaveURL(/#\/event-reports\/ger-showcase-harper-illness$/);
  await expect(report(page).getByRole("heading", { name: "Illness — Harper Soto" })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("searching reports for GER finds the event report and nothing else", async ({ page }) => {
  await signIn(page, "desktop");
  await page.getByRole("button", { name: "Report Library" }).click();
  await page.getByLabel("Search reports").fill("GER");
  await expect(page.locator(".report-card")).toHaveCount(1);
  const download = page.waitForEvent("download");
  await page.locator(".report-card").getByRole("button", { name: "Download PDF" }).click();
  expect((await download).suggestedFilename()).toMatch(/event-reports.*\.pdf$/);
});
