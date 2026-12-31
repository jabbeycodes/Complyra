import { test, expect, type Page } from "./fixtures";
// Real clock where a reload matters: the fixtures' fake clock hides the
// browser's navigation entries (same reason as hub-route-reload.spec.ts).
import { test as realClock } from "@playwright/test";

/**
 * T658–T662, T621, T622 at phone width: every phone screen has its own
 * address, Medications goes back to Health, the clock names shift, home and
 * time zone, notices say their day, Settings reads as one short list, and a
 * conversation opens with its latest message in view.
 */
test.setTimeout(180_000);
realClock.setTimeout(180_000);

const PHONE = { width: 390, height: 844 };

async function fillSignIn(page: Page, username: string) {
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
}

async function openPhone(page: Page, username = "sarah.mitchell") {
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await fillSignIn(page, username);
  const picker = page.getByText("Select your home");
  await expect(picker.or(page.locator(".msh-greeting"))).toBeVisible({ timeout: 60_000 });
  if (await picker.isVisible()) await page.getByRole("button", { name: /Cedar House/ }).click();
  await expect(page.locator(".msh-greeting")).toBeVisible();
}

const title = (page: Page) => page.locator(".msh-subheader strong");

realClock("T658: Health, Medications, Tasks and Notifications have addresses that survive reload, Back and a new tab", async ({ page, context }) => {
  await openPhone(page);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.locator(".msh-launcher").getByRole("button", { name: /^Health/ }).click();
  await expect(page).toHaveURL(/#\/health$/);
  expect(await page.evaluate(() => window.scrollY), "a screen opens at its top").toBe(0);
  await page.getByRole("button", { name: /Pass meds and record doses/ }).click();
  await expect(page).toHaveURL(/#\/medications$/);
  await expect(title(page)).toHaveText("Medications");

  await page.reload();
  await expect(title(page)).toHaveText("Medications", { timeout: 30_000 });
  await expect(page).toHaveURL(/#\/medications$/);

  // The button names where it goes, and steps back like the system Back.
  await page.getByRole("button", { name: "‹ Health" }).click();
  await expect(title(page)).toHaveText("Health");
  await expect(page).toHaveURL(/#\/health$/);
  await page.goBack();
  await expect(page.locator(".msh-greeting")).toBeVisible();
  await expect(page).toHaveURL(/#\/overview$/);

  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /Tasks/ }).click();
  await expect(page).toHaveURL(/#\/tasks$/);
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  await page.goBack();
  await expect(title(page)).toHaveText("My Tasks");

  const tab = await context.newPage();
  await tab.setViewportSize(PHONE);
  await tab.goto("/#/medications");
  await expect(title(tab)).toHaveText("Medications", { timeout: 30_000 });
  await tab.getByRole("button", { name: "‹ Health" }).click();
  await expect(title(tab)).toHaveText("Health");
  // A link followed while the shell is already up.
  await tab.evaluate(() => { window.location.hash = "#/time-clock"; });
  await expect(title(tab)).toHaveText("Time clock");
  await tab.getByRole("button", { name: "‹ My Hub" }).click();
  await expect(title(tab)).toHaveText("My Hub");
  await expect(tab).toHaveURL(/#\/my-hub$/);
});

test("T658: Back from a full page opened over the shell returns to the phone screen it left", async ({ page }) => {
  await openPhone(page);
  await page.getByRole("button", { name: /^Notifications/ }).click();
  await expect(page).toHaveURL(/#\/notifications$/);
  await page.getByRole("button", { name: /Sarah|account/i }).first().click();
  await page.getByRole("button", { name: /^Settings/ }).or(page.getByRole("menuitem", { name: /^Settings/ })).first().click();
  await expect(page).toHaveURL(/#\/settings$/);
  await page.goBack();
  await expect(title(page)).toHaveText("Notifications");
  await expect(page.locator(".topbar")).toHaveCount(0);
});

test("T658/T727: a page opened from My Tasks comes back with Back and opens again with Forward", async ({ page }) => {
  await openPhone(page);
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /Tasks/ }).click();
  await expect(page).toHaveURL(/#\/tasks$/);
  // A task about the whole home opens its own details (T837; it was the Overview).
  await page.locator(".msh-main .msh-row", { hasText: "Site-wide" }).first().click();
  await expect(page.getByRole("dialog", { name: "Requirement details" })).toBeVisible();
  await expect(page).toHaveURL(/#\/requirements$/);
  await page.goBack();
  await expect(title(page)).toHaveText("My Tasks");
  await expect(page).toHaveURL(/#\/tasks$/);
  await page.goForward();
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(page.locator(".msh-shell")).toHaveCount(0);
  // A phone address followed over the open page reopens the phone screen.
  await page.evaluate(() => { window.location.hash = "#/health"; });
  await expect(title(page)).toHaveText("Health");
  await expect(page.locator(".topbar")).toHaveCount(0);
});

test("T653/T658: Scheduling and a screen with its own address hand the address to each other", async ({ page }) => {
  await openPhone(page);
  const tile = (name: RegExp) => page.getByRole("dialog", { name: "More" }).getByRole("button", { name });
  const more = page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /More/ });
  await more.click();
  await tile(/^Health/).click();
  await expect(page).toHaveURL(/#\/health$/);
  await more.click();
  await tile(/^Scheduling/).click();
  await expect(title(page)).toHaveText("Scheduling");
  await expect(page).toHaveURL(/#\/scheduling$/);
  await more.click();
  await tile(/^Time Clock/).click();
  await expect(title(page)).toHaveText("Time clock");
  await expect(page).toHaveURL(/#\/time-clock$/);
  await more.click();
  await expect(tile(/^Time Clock/)).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: "Close more menu" }).first().click({ position: { x: 5, y: 5 } });
  await page.goBack();
  await expect(title(page)).toHaveText("Scheduling");
  await expect(page).toHaveURL(/#\/scheduling$/);
  await page.goBack();
  await expect(title(page)).toHaveText("Health");
  await expect(page).toHaveURL(/#\/health$/);
});

test("T658: a phone link opened on a computer opens the matching page", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/#/time-clock");
  await fillSignIn(page, "alex.morgan");
  await expect(page.locator(".hub-page")).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/#\/hub\/timeclock$/);
  await page.evaluate(() => { window.location.hash = "#/health"; });
  await expect(page).toHaveURL(/#\/individuals$/);
});

test("T658: a house link asks for the home first, then opens", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/#/health");
  await fillSignIn(page, "sarah.mitchell");
  await expect(page.getByRole("heading", { name: "Pick a home to see its health records" })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Cedar House/ }).click();
  await expect(title(page)).toHaveText("Health");
  await expect(page).toHaveURL(/#\/health$/);
});

test("T659: the time clock names the shift or says there is none, in Central time", async ({ page }) => {
  await openPhone(page, "alex.morgan");
  await page.getByRole("button", { name: /^Time Clock/ }).first().click();
  await expect(page).toHaveURL(/#\/time-clock$/);
  await expect(page.locator(".msh-clock-now")).toContainText("12:00 PM Central");
  await expect(page.getByTestId("clock-shift")).toHaveText(/^(Your shift: .+ Central|No shift on your schedule today\.)/);
});

test("T660: notices carry a day, can be searched, and state the exact unread count", async ({ page }) => {
  await openPhone(page);
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName(/, \d+ unread$/, { timeout: 20_000 });
  await bell.click();
  const count = /(\d+) unread/.exec((await bell.getAttribute("aria-label"))!)![1];
  await expect(page.locator(".msh-notif-count")).toHaveText(`${count} unread`);
  const rows = page.locator(".msh-notif-day .msh-row");
  await expect(rows.first()).toContainText(/(Today|Yesterday|[A-Z][a-z]{2}, [A-Z][a-z]{2} \d+).*Central/);
  const before = await rows.count();
  await page.getByRole("searchbox", { name: "Search notifications" }).fill("zz-no-such-notice");
  await expect(page.getByText("No notifications match your search.")).toBeVisible();
  await page.getByRole("searchbox", { name: "Search notifications" }).fill("");
  await expect(rows).toHaveCount(before);
  // T652's type choice and this search narrow the same list together.
  const type = page.getByRole("combobox", { name: "Show notification type" });
  await type.click();
  await page.getByRole("option").nth(1).click();
  const ofType = Number(/\((\d+)\)/.exec((await type.textContent())!)![1]);
  expect(await rows.count()).toBeGreaterThan(0);
  expect(await rows.count()).toBeLessThanOrEqual(ofType);
  await page.getByRole("searchbox", { name: "Search notifications" }).fill("zz-no-such-notice");
  await expect(rows).toHaveCount(0);
  await page.getByRole("searchbox", { name: "Search notifications" }).fill("");
  await type.click();
  await page.getByRole("option", { name: /^All types/ }).click();
  await expect(rows).toHaveCount(before);
  await page.getByRole("button", { name: "Unread only" }).click();
  await expect(page.locator(".msh-notif-day .msh-row:not(.msh-row-unread)")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(PHONE.width);
});

test("T661: Settings is in More, opens as a short list with your account first, and never squeezes the home switches", async ({ page }) => {
  await openPhone(page);
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: /More/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: /^Settings/ }).click();
  await expect(page).toHaveURL(/#\/settings$/);
  await expect(page.locator(".settings-jump")).toHaveCount(0);
  await expect(page.locator(".settings-section").first()).toHaveAttribute("aria-label", "Your account");
  await expect(page.locator(".settings-section .disclosure-trigger[aria-expanded='true']")).toHaveCount(0);

  const homes = page.locator("#settings-homes");
  const trigger = homes.locator(".disclosure-trigger");
  const nameFits = async (layout: string) => {
    if ((await trigger.getAttribute("aria-expanded")) === "false") await trigger.click();
    const label = homes.locator(".house-phone-clock-list label > span").first();
    await expect(label).toBeVisible({ timeout: 30_000 });
    // The name on one line and On/Off on the next, not a word each.
    expect((await label.boundingBox())!.height, `${layout}: the home's name is not squeezed`).toBeLessThan(60);
  };
  await nameFits("phone");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.locator(".settings-jump")).toBeVisible();
  await nameFits("desktop");
  // The phone view on a wide window is one narrow column.
  await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "mobile"));
  await page.reload();
  await expect(page.locator(".settings-section").first()).toHaveAttribute("aria-label", "Your account", { timeout: 30_000 });
  await nameFits("phone view, wide window");
  await expect(homes.locator(".house-phone-clock")).toHaveCSS("flex-direction", "column");
});

test("T661: after sign-out the form keeps the agency this device used", async ({ page }) => {
  await openPhone(page);
  await page.getByRole("button", { name: /Sarah|account/i }).first().click();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page.getByLabel("Provider code")).toHaveValue("EVERGREEN-MO", { timeout: 20_000 });
  await expect(page.getByLabel("Username")).toHaveValue("");
});

realClock("T662/T621: a conversation opens, and reloads, with its latest message above the composer", async ({ page }) => {
  await openPhone(page);
  await page.getByRole("button", { name: /^Messages/ }).first().click();
  await expect(page.getByRole("searchbox", { name: "Search conversations and messages" })).toHaveAttribute("placeholder", "Name or message words");
  await page.locator(".msh-list .msh-row").first().click();
  const composer = page.locator(".msh-msg-composer");
  await expect(composer).toBeVisible();
  // Enough messages that the thread is taller than the screen.
  for (let i = 1; i <= 9; i++) {
    await page.getByRole("textbox", { name: "Write a reply" }).fill(`Line ${i}\nsecond line\nthird line`);
    await composer.getByRole("button", { name: /Send/ }).click();
    await expect(page.locator('[id^="msh-message-"]').filter({ hasText: `Line ${i}` })).toBeVisible();
  }
  const check = async (label: string) => {
    const last = page.locator('[id^="msh-message-"]').last();
    await expect(last).toContainText("Line 9", { timeout: 30_000 });
    await expect(async () => {
      const box = (await last.boundingBox())!;
      const top = (await composer.boundingBox())!.y;
      expect(box.y, `${label}: starts on screen`).toBeGreaterThan(0);
      expect(box.y + box.height, `${label}: clear of the composer`).toBeLessThanOrEqual(top + 1);
    }).toPass({ timeout: 5_000 });
  };
  await check("after sending");
  await page.reload();
  await check("after a reload");
});

realClock("T622: a fresh tab shows the bell and its last count while the workspace loads", async ({ page, context }) => {
  await openPhone(page);
  const bell = page.getByRole("button", { name: /^Notifications/ });
  await expect(bell).toHaveAccessibleName(/, \d+ unread$/, { timeout: 20_000 });
  const stored = await page.evaluate(() =>
    Object.keys(localStorage).filter((key) => key.startsWith("complyrer.bellUnread:")).map((key) => localStorage.getItem(key)));
  expect(stored).toHaveLength(1);
  expect(Number(stored[0])).toBeGreaterThan(0);
  const tab = await context.newPage();
  await tab.setViewportSize(PHONE);
  // Record what the header showed from the first paint on.
  await tab.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    new MutationObserver(() => {
      const loading = document.querySelector(".msh-shell .brand-loader");
      const label = document.querySelector(".msh-bell")?.getAttribute("aria-label");
      if (loading) seen.push(label ?? "no bell");
    }).observe(document, { childList: true, subtree: true });
  });
  await tab.goto("/");
  await expect(tab.locator(".msh-greeting")).toBeVisible({ timeout: 30_000 });
  const seen = await tab.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen).not.toContain("no bell");
  expect(seen).toContain(`Notifications, ${stored[0]} unread`);
});
