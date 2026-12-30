import { test, expect, type Page } from "./fixtures";

/**
 * D71 GPS clock-in with the browser's real location permission: HR pins the
 * house, then a staff member clocks in from a phone with location allowed,
 * refused, not found, and away from the house. Demo sign-ins only.
 */
const HR = "tanya.brooks";
const MANAGER = "james.wilson";
const MANAGER_ID = "00000000-0000-4000-8000-000000000202";
const STAFF = { username: "casey.adams", id: "00000000-0000-4000-8000-000000000206" };
const WILLOW = { id: "00000000-0000-4000-8000-000000000012", name: "Willow House" };
const AT_HOUSE = { latitude: 38.627, longitude: -90.1994, accuracy: 12 };
const AWAY = { latitude: 38.6328, longitude: -90.1994, accuracy: 12 };

async function signIn(page: Page, username: string) {
  await page.goto("/");
  await page.getByLabel("Provider code").fill("EVERGREEN-MO");
  await page.getByLabel("Username").fill(username);
  await page.locator('input[autocomplete="current-password"]').fill("Evergreen!demo1");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByLabel("Provider code")).toBeHidden({ timeout: 15_000 });
  await page
    .getByRole("dialog", { name: "Interactive demo tour" })
    .waitFor({ state: "visible", timeout: 2_000 })
    .catch(() => undefined);
  await page.keyboard.press("Escape");
}

/** HR types the Willow House pin on Settings → Homes, then signs out. */
async function pinTheHouse(page: Page) {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await signIn(page, HR);
  await page.locator(".sidebar").getByRole("button", { name: "Settings", exact: true }).click();
  // Homes starts open for some roles: open it only when it is closed.
  const homes = page.getByRole("button", { name: /^Homes.*Per site/s });
  if ((await homes.getAttribute("aria-expanded")) !== "true") await homes.click();
  await page.getByRole("button", { name: `Set pin for ${WILLOW.name}` }).click();
  const form = page.getByRole("form", { name: `House pin for ${WILLOW.name}` });
  await form.getByLabel("Latitude").fill(String(AT_HOUSE.latitude));
  await form.getByLabel("Longitude").fill(String(AT_HOUSE.longitude));
  await form.getByRole("button", { name: "Save pin" }).click();
  await expect(page.getByText("GPS lock is on")).toBeVisible();
  await page.getByRole("button", { name: "Your profile" }).click();
  await page.getByRole("dialog", { name: "Your profile" }).getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
}

async function openPhoneClock(page: Page, width: number) {
  await page.setViewportSize({ width, height: 780 });
  await page.evaluate(
    ({ user, site }) => {
      localStorage.setItem("complyrer.viewMode", "mobile");
      localStorage.setItem(`complyrer.mobileSite.${user}`, site);
    },
    { user: STAFF.id, site: WILLOW.id },
  );
  await signIn(page, STAFF.username);
  await page.getByRole("navigation", { name: "Mobile" }).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("dialog", { name: "More" }).getByRole("button", { name: /^My Hub/ }).click();
  await page.getByRole("button", { name: /Time clock/i }).first().click();
  await expect(page.getByRole("heading", { name: "Today's punches" })).toBeVisible();
}

/** The phone clock is a per-person permission; the demo grants it here. */
async function allowPhoneClock(page: Page) {
  await page.evaluate((staffId) => {
    const root = JSON.parse(localStorage.getItem("complyrer.hr.v1") ?? "{}");
    for (const agency of Object.values(root) as Record<string, { remoteGrants?: unknown[] }>[]) {
      for (const bucket of Object.values(agency)) {
        (bucket.remoteGrants ??= []).push({
          staffId, permissionKey: "hub.remote_punch", grantedBy: null,
          grantedAt: "2026-09-01T12:00:00.000Z", revokedAt: null, revokedBy: null,
        });
      }
    }
    localStorage.setItem("complyrer.hr.v1", JSON.stringify(root));
  }, STAFF.id);
}

/** The house manager reads the same punch in words, never coordinates. */
async function managerReads(page: Page, attendance: RegExp, exception: RegExp, name: string) {
  await page.getByRole("button", { name: /^Account menu/ }).click();
  await page.getByRole("menuitem", { name: /^Sign out/ }).click();
  await expect(page.getByLabel("Provider code")).toBeVisible();
  await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "desktop"));
  await page.setViewportSize({ width: 1440, height: 1050 });
  await signIn(page, MANAGER);
  // The demo keeps one store per person; the hosted one is shared. Hand the
  // manager the staff member's saved punches, exactly as they were saved.
  await page.evaluate(({ staff, manager }) => {
    const root = JSON.parse(localStorage.getItem("complyrer.hr.v1") ?? "{}");
    for (const agency of Object.values(root) as Record<string, { punches: { staffId: string }[] }>[]) {
      if (agency[staff] && agency[manager]) agency[manager].punches.push(...agency[staff].punches.filter((p) => p.staffId === staff));
    }
    localStorage.setItem("complyrer.hr.v1", JSON.stringify(root));
  }, { staff: STAFF.id, manager: MANAGER_ID });
  await page.reload();
  await page.locator(".sidebar").getByRole("button", { name: "Employee Hub", exact: true }).click();
  await page.getByRole("tab", { name: "Attendance" }).click();
  await expect(page.getByText(attendance)).toBeVisible();
  await page.getByRole("tab", { name: "Exceptions" }).click();
  await expect(page.getByText(exception)).toBeVisible();
  // A question to ask, never something that holds up the timecard.
  await expect(page.getByRole("button", { name: "0 Critical exceptions" })).toBeVisible();
  await expect(page.getByRole("main")).not.toContainText(String(AT_HOUSE.latitude));
  await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/gps-clock-manager-${name}.png` });
}

test.describe("GPS clock-in on the phone", () => {
  test("HR sets the pin from a phone: every control is 48px and nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 780 });
    await page.goto("/");
    await page.evaluate(() => localStorage.setItem("complyrer.viewMode", "mobile"));
    await signIn(page, HR);
    await page.evaluate(() => (location.hash = "#/settings"));
    const homes = page.getByRole("button", { name: /^Homes.*Per site/s });
    if ((await homes.getAttribute("aria-expanded")) !== "true") await homes.click();
    const card = page.locator(".house-gps-pin");
    await card.getByRole("button", { name: `Set pin for ${WILLOW.name}` }).click();
    const form = page.getByRole("form", { name: `House pin for ${WILLOW.name}` });
    await form.getByLabel("Latitude").fill(String(AT_HOUSE.latitude));
    await form.getByLabel("Longitude").fill(String(AT_HOUSE.longitude));
    await expect(form.getByRole("link", { name: "Check this pin on a map" })).toBeVisible();
    const small = () =>
      card.evaluate((root) =>
        [...root.querySelectorAll<HTMLElement>("button, a[href], input, select")].flatMap((el) => {
          const box = (el.matches("[type=checkbox]") ? el.closest("label")! : el).getBoundingClientRect();
          const clipped = box.right > root.getBoundingClientRect().right || el.closest("li")!.getBoundingClientRect().right > root.getBoundingClientRect().right + 0.5;
          return box.width < 47.5 || box.height < 47.5 || clipped ? [`${el.innerText || el.tagName} ${box.width}x${box.height}`] : [];
        }),
      );
    expect(await small()).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // Every radius choice reads in full: measured as text, since a select cuts
    // its label off without overflowing.
    const radius = form.getByLabel("Counts as at the house within");
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 780 });
      const cut = await radius.evaluate((el: HTMLSelectElement) => {
        const style = getComputedStyle(el);
        const pen = document.createElement("canvas").getContext("2d")!;
        pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const arrow = style.appearance === "none" ? 0 : 20; // the browser's own arrow
        const room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - arrow;
        return [...el.options].flatMap((o) => {
          const need = pen.measureText(o.text).width;
          return need > room ? [`${o.text}: needs ${Math.ceil(need)}px, has ${Math.floor(room)}px`] : [];
        });
      });
      expect(cut, `radius choices at ${width}px`).toEqual([]);
      await page.screenshot({ path: `${process.env.WALKTHROUGH_DIR}/gps-pin-form-${width}.png` });
    }
    await page.setViewportSize({ width: 320, height: 780 });
    await form.getByRole("button", { name: "Save pin" }).click();
    await expect(card.getByText("GPS lock is on")).toBeVisible();
    await expect(card.getByRole("link", { name: "Check it on a map" })).toBeVisible();
    expect(await small()).toEqual([]);
  });

  const cases = [
    { name: "allowed, at the house", width: 390, position: AT_HOUSE, saved: true, says: null },
    { name: "refused by the person", width: 320, position: undefined, saved: true, says: /You are clocked in\. Location is off for ComplyRer/ },
    { name: "allowed, but no position found", width: 360, position: null, saved: true, says: /You are clocked in\. This phone could not find where you are/ },
    { name: "allowed, away from the house", width: 390, position: AWAY, saved: false, says: /You look about 0\.4 miles from Willow House/ },
  ];
  for (const c of cases) {
    test(c.name, async ({ page, context }) => {
      test.slow(); // two sign-ins in one journey
      await pinTheHouse(page);
      if (c.position !== undefined) {
        await context.grantPermissions(["geolocation"]);
        await context.setGeolocation(c.position);
      }
      await openPhoneClock(page, c.width);
      const clockIn = page.getByRole("button", { name: "Clock in", exact: true });
      if (!(await clockIn.isVisible())) {
        await allowPhoneClock(page);
        await page.reload();
        const door = page.getByRole("button", { name: /Time clock/i }).first();
        await door.or(clockIn).first().waitFor();
        if (await door.isVisible()) await door.click();
      }
      await expect(page.getByText(/only when you clock in or out/)).toBeVisible();
      for (const target of [clockIn, page.getByRole("button", { name: "‹ My Hub" })]) {
        const box = await target.boundingBox();
        expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(48);
      }
      await clockIn.click();
      if (c.says) await expect(page.getByText(c.says)).toBeVisible();
      await expect(page.getByText(c.saved ? /^Clocked in since/ : "You are clocked out.")).toBeVisible();
      await expect(page.getByRole("main").getByRole("alert")).toHaveCount(c.saved ? 0 : 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: `${process.env.WALKTHROUGH_DIR}/gps-clock-${c.width}-${c.name.replace(/\W+/g, "-")}.png`,
      });
      if (c.name === "refused by the person") {
        await managerReads(page, /^In .*: No location shared$/, /^Clocked in at .*\. The phone did not share a location\.$/, "no-location");
      }
      if (c.name === "allowed, at the house") {
        // Leaving first and clocking out down the road is kept, and flagged.
        await context.setGeolocation(AWAY);
        // The test clock stands still. Two punches at one instant have no order,
        // and the clock-out was read as the first about half the time.
        await page.clock.setFixedTime(new Date("2026-09-12T12:01:00-05:00"));
        await page.getByRole("button", { name: "Clock out", exact: true }).click();
        await expect(page.getByText("You are clocked out.")).toBeVisible();
        await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
        await expect(page.locator(".msh-row", { hasText: "Clocked out" })).toHaveCount(1);
        await managerReads(page, /^Out .*: About 0\.4 miles from Willow House$/, /^Clocked out at .*, about 0\.4 miles from Willow House\.$/, "away-clock-out");
      }
    });
  }
});
