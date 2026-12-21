import { test, expect, type Page } from "./fixtures";

/**
 * Messaging journey (sim, 2026-12-21): T592 thread addresses survive
 * reload and Back; T594 search finds a conversation; T593 the phone
 * composer is not under the floating pill.
 */
test.setTimeout(180_000);

async function signInDesktop(page: Page) {
  await page.addInitScript(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.locator(".topbar")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
}

test("T592/T594: a conversation has its own address, survives reload and Back", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signInDesktop(page);
  await page.locator(".sidebar").getByRole("button", { name: /^Messages/ }).click();
  await expect(page).toHaveURL(/#\/messages$/);

  // The demo seed leaves this administrator one unread message.
  const navButton = page.locator(".sidebar").getByRole("button", { name: /^Messages/ });
  await expect(navButton).toHaveAccessibleName("Messages 1");
  const firstRow = page.locator(".message-thread-row").filter({ hasText: "Unread ·" }).first();
  await expect(firstRow).toBeVisible({ timeout: 20_000 });
  const title = (await firstRow.locator("h3").textContent())!.trim();
  await firstRow.click();
  await expect(page).toHaveURL(/#\/messages\/[^/]+$/);
  await expect(page.locator("#thread-heading")).toHaveText(title);
  // T595: the nav badge drops as soon as the thread is read, no reload.
  await expect(navButton).toHaveAccessibleName("Messages", { timeout: 5_000 });
  const threadUrl = page.url();

  await page.reload();
  await expect(page.locator("#thread-heading")).toHaveText(title, { timeout: 30_000 });
  expect(page.url()).toBe(threadUrl);

  await page.goBack();
  await expect(page).toHaveURL(/#\/messages$/);
  await expect(page.locator("#thread-heading")).toHaveCount(0);

  // T594: the search box filters the list to the conversation.
  await page.getByRole("searchbox").fill(title.slice(0, Math.min(6, title.length)));
  await expect(page.locator(".message-thread-row").filter({ hasText: title })).toBeVisible();
  await page.getByRole("searchbox").fill("zz-no-such-words-zz");
  await expect(page.getByText(/Nothing matches/)).toBeVisible();
});

test("T593: the phone composer and Send sit above the floating pill", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("Select your home")).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Cedar House/ }).click();
  await page.getByRole("button", { name: /Messages/ }).first().click();
  const thread = page.locator(".msh-list .msh-row").first();
  await expect(thread).toBeVisible({ timeout: 20_000 });
  await thread.click();

  const send = page.locator(".msh-msg-composer").getByRole("button", { name: /Send/ });
  const box = page.getByRole("textbox", { name: "Write a reply" });
  await expect(send).toBeVisible();
  const pill = page.getByRole("navigation", { name: "Mobile" });
  await expect(pill).toBeVisible();
  const pillTop = (await pill.boundingBox())!.y;
  for (const target of [send, box]) {
    const rect = (await target.boundingBox())!;
    expect(rect.y + rect.height, "above the pill").toBeLessThanOrEqual(pillTop);
  }
  await page.screenshot({ path: "test-results/t593-phone-composer.png" });
});
