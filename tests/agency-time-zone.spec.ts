import { test, expect, type Page } from "./fixtures";

/**
 * Settings shows the clock an agency is on even when no time zone was picked,
 * changing it renames the due times without moving them, and event lists on a
 * phone show dates and times whole, the way due times read.
 */
test.setTimeout(90_000);

async function signIn(page: Page, view: "desktop" | "mobile") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((mode) => localStorage.setItem("complyrer.viewMode", mode), view);
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill("sarah.mitchell");
  await page.getByLabel("Password", { exact: true }).fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByLabel("Password", { exact: true })).toBeHidden({ timeout: 30_000 });
  await expect(page.locator(".msh-shell, .app-shell, .mobile-house-picker").first()).toBeVisible();
}

const zone = (page: Page) => page.getByRole("combobox", { name: /^Time zone/ });
const approvalDue = (page: Page) => page.locator(".ger-fields dt", { hasText: "Approval due" }).locator("+ dd");

async function pickZone(page: Page, label: string) {
  await page.evaluate(() => void (location.hash = "#/settings"));
  await expect(page.locator(".settings-section").first()).toBeVisible({ timeout: 30_000 });
  const closed = page.locator(".settings-section .disclosure-trigger[aria-expanded='false']");
  while ((await closed.count()) > 0) await closed.first().click();
  await zone(page).selectOption({ label });
  await page.getByRole("button", { name: "Save organization details" }).click();
  await expect(page.getByText("Organization details saved.").first()).toBeVisible();
}

async function readDue(page: Page) {
  await page.evaluate(() => void (location.hash = "#/event-reports/ger-showcase-harper-illness"));
  await expect(approvalDue(page)).toBeVisible({ timeout: 30_000 });
  return ((await approvalDue(page).textContent()) ?? "").replaceAll("\u202f", " ").trim();
}

/** The hour and minute a due line names, as minutes of the day. */
const minutes = (due: string) => {
  const [, hour, minute, half] = /(\d{1,2}):(\d{2}) (AM|PM)/.exec(due)!;
  return (Number(hour) % 12) * 60 + Number(minute) + (half === "PM" ? 720 : 0);
};

test("no zone picked shows Central; Mountain names itself an hour earlier; Central again reads as before", async ({ page }) => {
  await signIn(page, "desktop");
  const unset = await readDue(page);
  expect(unset).not.toMatch(/time/);

  await page.evaluate(() => void (location.hash = "#/settings"));
  await expect(zone(page).locator("option:checked")).toHaveText("Central time");
  await expect(page.getByText("Central time is used unless you choose another.")).toBeVisible();

  await pickZone(page, "Mountain time");
  await expect.poll(() => readDue(page)).toContain("Mountain time");
  const mountain = await readDue(page);
  expect((minutes(unset) - minutes(mountain) + 1440) % 1440).toBe(60);
  expect(mountain.split("·").at(-1)).toBe(unset.split("·").at(-1));

  await pickZone(page, "Central time");
  await expect.poll(() => readDue(page)).toBe(unset);
});

for (const width of [320, 390]) {
  test(`event lists at ${width}px keep each date and time whole`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    const whole = async () => {
      const when = page.locator(".ger-when");
      await expect(when.first()).toBeVisible({ timeout: 30_000 });
      const seen = await when.evaluateAll((spans) => spans.map((span) => ({ text: span.textContent ?? "", lines: new Set([...span.getClientRects()].map((r) => Math.round(r.top))).size })));
      for (const { text, lines } of seen) {
        expect(lines, text).toBe(1);
        expect(text).not.toMatch(/\d{4}-\d{2}/);
        if (text.includes(":")) expect(text).toMatch(/\d:\d{2} (AM|PM)$/);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
      return seen.map((row) => row.text).join(" | ");
    };
    await signIn(page, "desktop");
    await page.evaluate(() => void (location.hash = "#/overview"));
    await whole();
    await expect(page.locator(".ger-dashboard-panel").first()).not.toContainText(/\d{4}-\d{2}-\d{2}/);
    if (process.env.SHOTS) await page.locator(".ger-dashboard-panel").first().screenshot({ path: `${process.env.SHOTS}/dashboard-${width}.png` });

    await page.evaluate(() => void (location.hash = "#/event-reports/ger-showcase-harper-illness"));
    await page.getByRole("button", { name: "All event reports at Willow House" }).click();
    expect(await whole()).toMatch(/\d:\d{2} (AM|PM)/);
    if (process.env.SHOTS) await page.locator(".record-list").first().screenshot({ path: `${process.env.SHOTS}/home-${width}.png` });
  });

  test(`the phone's event reports at ${width}px read the same`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await signIn(page, "mobile");
    await page.evaluate(() => void (location.hash = "#/event-reports"));
    const rows = page.locator(".msh-main .msh-list .msh-row");
    const home = page.locator(".msh-main").getByRole("button", { name: /Willow House/ });
    await expect(rows.first().or(home.first()).first()).toBeVisible({ timeout: 30_000 });
    if ((await page.getByRole("heading", { name: /^Pick a home/ }).count()) > 0) await home.first().click();
    const when = page.locator(".msh-main .ger-when");
    await expect(when.first()).toContainText(/\d:\d{2} (AM|PM)$/);
    for (const lines of await when.evaluateAll((spans) => spans.map((span) => new Set([...span.getClientRects()].map((r) => Math.round(r.top))).size))) expect(lines).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) await page.locator(".msh-main").screenshot({ path: `${process.env.SHOTS}/phone-${width}.png` });
  });
}
